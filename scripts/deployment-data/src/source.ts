/**
 * Reads from a deployment over HTTP: one table at a time through Convex's data sync endpoint
 * (`POST /api/v1/data/sync`, the streaming export), the deployment's table numbers through the
 * dashboard's own system query, and a table's row count and the imports running through the CLI's.
 * Reads only: nothing here can write.
 *
 * **A people's table can't be asked for.** `syncTable` checks the table against the refresh set,
 * which comes from the rulings, in the same function that builds the request, and the selection
 * names that one table and excludes everything else. Rows of any other table in an answer stop the
 * run. The key goes only into the `Authorization` header; no error repeats an answer's body.
 *
 * What the endpoint does, as read from the local backend of 2026-12-17 and the rehearsal on cloud
 * deployments of 2026-12-15: each page carries `values` (`{ table, component, value, deleted }`),
 * `truncates` to apply before them, a `status` (`snapshotting`, then `stale` until caught up, then
 * `upToDate`) and a `nextCursor`. A fresh sync's first page truncates every selected table that
 * exists, so a table the source doesn't hold gets neither a truncate nor a row. Values are written
 * as `convex export` writes them (a float `2.0`, an int64 `2`), so they are parsed with their
 * numbers kept.
 */

import { REFRESH_TABLES } from '@skating/convex/tableRulings';
import { stringifyRow } from './json';
import { Stop } from './stop';
import type { TableNumbers } from './tableNumbers';

export interface Source {
  /** The deployment's URL, `https://<name>.convex.cloud` (or a local backend's). */
  url: string;
  /** A deploy key (or a local backend's admin key); never printed. */
  key: string;
  fetch?: typeof fetch;
  /** How a retry waits; a test passes its own. */
  sleep?: (ms: number) => Promise<void>;
}

const TABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
/** A name in a deployment's mapping: its own tables, and system tables such as `_file_storage`. */
const MAPPED_NAME = /^_?[A-Za-z][A-Za-z0-9_]*$/;
const ATTEMPTS = 4;

/** The longest a `Retry-After` is honored, in seconds; a longer one waits this long. */
const RETRY_AFTER_CAP_S = 30;

/** The wait before attempt `next`: the server's `Retry-After` (seconds, capped) or a backoff. */
export function retryWait(next: number, retryAfter: string | null): number {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, RETRY_AFTER_CAP_S) * 1000;
  return 250 * 2 ** next;
}

function sourceUrl(source: Source): string {
  let url: URL;
  try {
    url = new URL(source.url);
  } catch {
    throw new Stop('the source URL isn’t a URL (https://<deployment>.convex.cloud)');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Stop('the source must be an https URL (or a local backend on loopback)');
  }
  return url.origin;
}

async function post(source: Source, path: string, body: unknown, what: string): Promise<unknown> {
  const fetcher = source.fetch ?? fetch;
  const sleep = source.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const origin = sourceUrl(source);
  let lastStatus = 'no answer';
  let wait = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    // Waits only between attempts, never after the last.
    if (attempt > 1) await sleep(wait);
    let response: Response;
    try {
      response = await fetcher(`${origin}${path}`, {
        method: 'POST',
        headers: { Authorization: `Convex ${source.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      lastStatus = 'a network error';
      wait = retryWait(attempt, null);
      continue;
    }
    const text = await response.text();
    if (response.ok) {
      try {
        return JSON.parse(text, keepNumbers);
      } catch {
        throw new Stop(`${what}: the answer isn't JSON`);
      }
    }
    let code = '';
    try {
      const c = (JSON.parse(text) as { code?: unknown }).code;
      if (typeof c === 'string' && /^[A-Za-z]{1,64}$/.test(c)) code = ` ${c}`;
    } catch {
      // A body that isn't JSON says nothing we print.
    }
    lastStatus = `HTTP ${response.status}${code}`;
    if (response.status < 500 && response.status !== 429) break;
    wait = retryWait(attempt, response.status === 429 ? response.headers.get('Retry-After') : null);
  }
  throw new Stop(`${what}: the source refused (${lastStatus})`);
}

type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
const keepNumbers = ((_key: string, value: unknown, context: { source?: string }) =>
  typeof value === 'number' && context.source !== undefined
    ? (JSON as unknown as { rawJSON(t: string): unknown }).rawJSON(context.source)
    : value) as Reviver as unknown as (this: unknown, key: string, value: unknown) => unknown;

/** The deployment's table numbers (`_system/frontend/getTableMapping`, what the dashboard reads). */
export async function readTableNumbers(source: Source): Promise<TableNumbers> {
  const answer = (await post(
    source,
    '/api/query',
    { path: '_system/frontend/getTableMapping', args: {}, format: 'json' },
    'the table numbers',
  )) as { status?: unknown; value?: unknown };
  if (answer.status !== 'success' || answer.value === null || typeof answer.value !== 'object') {
    throw new Stop('the table numbers: the source answered without them');
  }
  const out = new Map<string, number>();
  for (const [number, name] of Object.entries(answer.value as Record<string, unknown>)) {
    const n = Number(number);
    if (
      typeof name !== 'string' ||
      !MAPPED_NAME.test(name) ||
      !Number.isInteger(n) ||
      n <= 0 ||
      out.has(name)
    ) {
      throw new Stop('the table numbers: the answer isn’t a table mapping');
    }
    out.set(name, n);
  }
  return out;
}

/**
 * **How many rows each refresh-set table holds** on a deployment: the system query the Convex CLI
 * itself asks before a large index change (`_system/cli/tableSize:default`), one table at a time.
 * Counts only, and only of the refresh set: the workflow records them before and after a refresh,
 * on dev, with dev's key. A table the deployment doesn't hold answers 0.
 */
export async function readTableSizes(
  source: Source,
  tables: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const table of tables) {
    if (!TABLE_NAME.test(table) || !REFRESH_TABLES.has(table)) {
      throw new Stop(`refused: ${table} is not in the refresh set`);
    }
    const answer = (await post(
      source,
      '/api/query',
      { path: '_system/cli/tableSize:default', args: { tableName: table }, format: 'json' },
      `counting ${table}`,
    )) as { status?: unknown; value?: unknown };
    // Numbers arrive as their own text (`keepNumbers`), so a count is read from it.
    const raw = answer.value as { rawJSON?: unknown } | null | undefined;
    const n = typeof raw?.rawJSON === 'string' ? Number(raw.rawJSON) : Number.NaN;
    if (answer.status !== 'success' || !Number.isSafeInteger(n) || n < 0) {
      throw new Stop(`counting ${table}: the deployment answered without a count`);
    }
    out.set(table, n);
  }
  return out;
}

/** Import states that write nothing now: done, or waiting for the CLI that uploaded it to confirm. */
const NOT_WRITING = new Set(['uploaded', 'waiting_for_confirmation', 'completed', 'failed']);

/**
 * **How many snapshot imports are running** on a deployment: the list `convex import` itself reads
 * before it starts one, to warn of another in progress (`_system/cli/queryImport:list`), counting
 * those `in_progress` as the CLI does. An import `uploaded` or `waiting_for_confirmation` writes
 * nothing until the CLI that uploaded it confirms it, and one `completed` or `failed` is done. A state
 * this reader doesn't know, or an answer that isn't the list, stops: whether one is running can't be
 * told.
 *
 * The list needs the key's `deployment:backups:view` (Convex's ViewBackups). A key without it is
 * answered HTTP 200 with an error status in place of the list, so that answer's stop names the
 * likely cause; the answer's own words are never printed.
 */
export async function readImportsInProgress(source: Source): Promise<number> {
  const answer = (await post(
    source,
    '/api/query',
    { path: '_system/cli/queryImport:list', args: {}, format: 'json' },
    'the imports',
  )) as { status?: unknown; value?: unknown };
  if (answer.status === 'error') {
    throw new Stop(
      'the imports: the deployment answered with an error in place of its list of imports. A deploy key without deployment:backups:view is answered this way: a key’s permissions can’t be changed, so make a new key with it, put it where this one is kept, and delete the old one (docs/deploy-settings.md, step 5.1)',
    );
  }
  if (answer.status !== 'success' || !Array.isArray(answer.value)) {
    throw new Stop('the imports: the deployment answered without its list of imports');
  }
  let running = 0;
  for (const item of answer.value as { state?: { state?: unknown } }[]) {
    const state = item?.state?.state;
    if (state === 'in_progress') running++;
    else if (typeof state !== 'string' || !NOT_WRITING.has(state)) {
      throw new Stop('the imports: an import is in a state this reader doesn’t know');
    }
  }
  return running;
}

export interface SyncedTable {
  /** Whether the source holds the table at all (a truncate or a row named it). */
  exists: boolean;
  rows: number;
  pages: number;
}

/**
 * Reads one table of the refresh set whole, calling `emit` with each live row's id and its text (as
 * the export would write it) in arrival order, `retract` for a row a later page deleted or replaced,
 * and `reset` when the source truncates the table mid-read.
 */
export async function syncTable(
  source: Source,
  table: string,
  sink: {
    emit: (id: string, text: string) => Promise<void> | void;
    retract: (id: string) => void;
    reset: () => Promise<void> | void;
  },
): Promise<SyncedTable> {
  // The allowlist, checked here, at the request: only a table the rulings put in the refresh set.
  if (!TABLE_NAME.test(table) || !REFRESH_TABLES.has(table)) {
    throw new Stop(`refused: ${table} is not in the refresh set`);
  }
  const selection = {
    _other: 'excluded',
    '': { _other: 'excluded', [table]: { _other: 'included' } },
  };
  let cursor: unknown = null;
  let exists = false;
  let pages = 0;
  const live = new Set<string>();
  for (;;) {
    const page = (await post(
      source,
      '/api/v1/data/sync',
      cursor === null ? { selection } : { cursor, selection },
      `reading ${table}`,
    )) as {
      values?: { table?: unknown; component?: unknown; deleted?: unknown; value?: unknown }[];
      truncates?: { table?: unknown; component?: unknown }[];
      status?: { type?: unknown };
      pagination?: { nextCursor?: unknown };
    };
    pages++;
    for (const t of page.truncates ?? []) {
      if (t.table !== table || (t.component ?? '') !== '') {
        throw new Stop(`reading ${table}: the source answered for another table`);
      }
      exists = true;
      live.clear();
      await sink.reset();
    }
    for (const v of page.values ?? []) {
      if (v.table !== table || (v.component ?? '') !== '') {
        throw new Stop(`reading ${table}: the source answered for another table`);
      }
      const value = v.value as { _id?: unknown } | undefined;
      const id = value?._id;
      if (typeof id !== 'string') throw new Stop(`reading ${table}: a row without an id`);
      exists = true;
      if (live.has(id)) sink.retract(id);
      if (v.deleted === true) {
        live.delete(id);
        continue;
      }
      live.add(id);
      await sink.emit(id, stringifyRow(value));
    }
    const status = page.status?.type;
    if (status === 'upToDate') break;
    if (status !== 'snapshotting' && status !== 'stale') {
      throw new Stop(`reading ${table}: the source's sync status isn't one this reader knows`);
    }
    cursor = page.pagination?.nextCursor;
    if (typeof cursor !== 'string' || cursor === '') {
      throw new Stop(`reading ${table}: the source gave no cursor`);
    }
  }
  return { exists, rows: live.size, pages };
}
