/**
 * **Reading the group archive** (B08 §9, D447): the messages a deployment has archived from the
 * skating groups, one JSON line each, in the order they arrived. It reads the table, never the mail
 * provider: the key that can read received mail has full account access and stays on Convex.
 *
 * - The read is the CLI's `run --inline-query`, which Convex evaluates as a query, so it can't write.
 *   It runs as every command here does: from an empty folder, on the deployment named, proven first
 *   ({@link proveDeployment}).
 * - It is paged, {@link GROUP_MAIL_PAGE_ROWS} rows a query. A row is about 100 KB at most, so a page
 *   is about 4 MB, inside one execution's read limit.
 * - The lines go to `<out>.partial`, readable by its owner alone, moved into place only when the last
 *   page has been written. An output that exists and a partial left by an earlier run are refused
 *   first; a run that fails removes its own partial.
 * - **People's words go to the file and nowhere else.** What is returned to print is counts by status
 *   and by group, and an answer that can't be read is refused without quoting it.
 */

import { link, open, rm, stat, unlink } from 'node:fs/promises';
import {
  type CliRunner,
  failure,
  inCliFolder,
  proveDeployment,
  refuseIgnored,
  runCli,
} from './preflight';
import { Stop } from './stop';
import type { Tier } from './variables';

/** The rows one query reads. */
export const GROUP_MAIL_PAGE_ROWS = 40;

/** What a message no group matched is counted under. */
export const NO_GROUP = 'no group';

/**
 * A `--since` date (`YYYY-MM-DD`) as the UTC midnight it starts at, or null when none was given. Only
 * the number this returns ever reaches the query, never the text typed.
 */
export function sinceMs(value: string | undefined): number | null {
  if (value === undefined) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00.000Z`) : Number.NaN;
  // Round-tripped, so a day the month doesn't have is refused wherever the parser would roll it over.
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== value) {
    throw new Stop('--since is a date like 2026-07-01 (it starts at midnight UTC)');
  }
  return at;
}

/** One page's query: `since` and `cursor` go in as JSON, and nothing else varies. */
export function groupMailQuery(since: number | null, cursor: string | null): string {
  const range = since === null ? '' : `, (q) => q.gte("receivedAt", ${JSON.stringify(since)})`;
  return `const r = await ctx.db.query("groupMail").withIndex("by_received"${range}).order("asc").paginate({ numItems: ${GROUP_MAIL_PAGE_ROWS}, cursor: ${JSON.stringify(cursor)} });
const page = [];
for (const m of r.page) {
  const group = m.groupId === undefined ? null : await ctx.db.get(m.groupId);
  page.push({ receivedAt: m.receivedAt, status: m.status, group: group === null ? null : group.name, fromName: m.fromName, fromEmail: m.fromEmail, subject: m.subject, text: m.text, textCut: m.textCut, headers: m.headers });
}
return { page, done: r.isDone, cursor: r.continueCursor };`;
}

/** A row as the query gives it: a field the archive doesn't hold for it is absent. */
interface Line {
  receivedAt: number;
  status: string;
  group: string | null;
}

const isLine = (m: unknown): m is Line => {
  if (m === null || typeof m !== 'object') return false;
  const { receivedAt, status, group } = m as Record<string, unknown>;
  return (
    typeof receivedAt === 'number' &&
    typeof status === 'string' &&
    (group === null || typeof group === 'string')
  );
};

/** The CLI's answer as a page; anything else stops without a word of it (it holds people's mail). */
export function parseGroupMailPage(stdout: string): {
  page: Line[];
  done: boolean;
  cursor: string;
} {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    answer = null;
  }
  const { page, done, cursor } = (answer ?? {}) as Record<string, unknown>;
  if (
    !Array.isArray(page) ||
    !page.every(isLine) ||
    typeof done !== 'boolean' ||
    typeof cursor !== 'string'
  ) {
    throw new Stop('the CLI’s answer isn’t a page of the archive; nothing of it is shown');
  }
  return { page, done, cursor };
}

export interface GroupMailRead {
  type: string;
  name: string;
  rows: number;
  byStatus: Map<string, number>;
  byGroup: Map<string, number>;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const count = (counts: Map<string, number>, key: string) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

/**
 * Writes every archived message received at or after `since` (null: all of them) to `out` (already
 * refused inside the repository), oldest first, and returns the counts.
 */
export async function readGroupMail(
  deployment: string,
  tier: Tier,
  out: string,
  since: number | null,
  run: CliRunner = runCli,
): Promise<GroupMailRead> {
  const partial = `${out}.partial`;
  if (await exists(out)) throw new Stop(`refused: ${out} already exists`);
  const left = `refused: ${partial} is left from an earlier run; delete it once you've checked no other run is writing it`;
  if (await exists(partial)) throw new Stop(left);
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    const read: GroupMailRead = { ...proven, rows: 0, byStatus: new Map(), byGroup: new Map() };
    const file = await open(partial, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new Stop(left);
      throw error;
    });
    try {
      try {
        for (let cursor: string | null = null; ; ) {
          const answered = await run(
            ['run', '--deployment', deployment, '--inline-query', groupMailQuery(since, cursor)],
            dir,
          );
          refuseIgnored(answered.stderr);
          if (answered.code !== 0) throw failure('convex run', answered.code, answered.stderr);
          const { page, done, cursor: next } = parseGroupMailPage(answered.stdout);
          for (const m of page) {
            await file.write(`${JSON.stringify(m)}\n`);
            read.rows++;
            count(read.byStatus, m.status);
            count(read.byGroup, m.group ?? NO_GROUP);
          }
          if (done) break;
          if (next === cursor) throw new Stop('the archive’s pages stopped moving on');
          cursor = next;
        }
      } finally {
        await file.close();
      }
      await link(partial, out).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new Stop(`refused: ${out} appeared while reading`);
        throw error;
      });
      await unlink(partial);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return read;
  });
}

/** The printed report: counts only. A group's name is ours (the console's list), never a person's. */
export function formatGroupMail(read: GroupMailRead): string[] {
  const lines = (counts: Map<string, number>) =>
    [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([what, n]) => `  ${what}: ${n}`);
  return [
    `read the group archive of ${read.type} deployment ${read.name}: ${read.rows} messages`,
    'by status',
    ...lines(read.byStatus),
    'by group',
    ...lines(read.byGroup),
  ];
}
