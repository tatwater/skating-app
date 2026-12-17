import { join } from 'node:path';
import { REFRESH_TABLES, TABLE_RULINGS } from '@skating/convex/tableRulings';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseRow } from './json';
import { runRefresh } from './refresh';
import { formatRefresh } from './report';
import { openSnapshot, rowsOf } from './snapshot';
import { readTableNumbers, readTableSizes, type Source, syncTable } from './source';
import { Stop } from './stop';
import { loadTableNumbers } from './tableNumbers';
import { float, idOf, NUMBERS, row, tempDir, writeSnapshot } from './testing';
import { ZipWriter } from './zip';

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());
const path = () => join(dir, `r${n++}.zip`);

const FLOAT_MARK = /"@@float:(-?[0-9]+\.[0-9]+)@@"/g;
const KEY = 'prod|secret-key-value';

type Value = Record<string, unknown>;
interface Page {
  truncate?: boolean;
  values?: { value: Value; deleted?: boolean; table?: string }[];
  status?: string;
}

/**
 * A stand-in for the data sync endpoint: per table, the pages it answers in turn. Without pages, a
 * table answers one snapshot page of its rows. Records every request.
 */
function fakeSource(
  tables: Record<string, Value[]>,
  options: {
    pages?: Record<string, Page[]>;
    mapping?: unknown;
    status?: number[];
    body?: string;
  } = {},
) {
  const calls: { url: string; auth: string | null; body: Value }[] = [];
  const statuses = [...(options.status ?? [])];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Value;
    const headers = new Headers(init?.headers);
    calls.push({ url: String(url), auth: headers.get('Authorization'), body });
    const forced = statuses.shift();
    if (forced === 0) throw new TypeError(`fetch failed to ${String(url)} with ${KEY}`);
    if (forced !== undefined && forced !== 200) {
      return new Response(
        options.body ?? JSON.stringify({ code: 'Unauthorized', message: `bad key ${KEY}` }),
        {
          status: forced,
        },
      );
    }
    if (String(url).endsWith('/api/query')) {
      return new Response(
        JSON.stringify(options.mapping ?? { status: 'success', value: { '10001': 'regionStats' } }),
      );
    }
    const selection = body.selection as { '': Record<string, unknown> };
    const [table] = Object.keys(selection['']).filter((k) => k !== '_other');
    const cursor = typeof body.cursor === 'string' ? Number(body.cursor) : 0;
    const pages =
      options.pages?.[table as string] ??
      (table && table in tables
        ? [
            {
              truncate: true,
              values: (tables[table] ?? []).map((value) => ({ value })),
              status: 'upToDate',
            },
          ]
        : [{ status: 'upToDate' }]);
    const page = pages[cursor] as Page;
    const answer = {
      truncates: page.truncate ? [{ component: null, table }] : [],
      values: (page.values ?? []).map((v) => ({
        component: '',
        table: v.table ?? table,
        ts: 1,
        deleted: v.deleted ?? false,
        value: v.value,
      })),
      status: { type: page.status ?? 'snapshotting' },
      syncId: 's',
      pagination: { hasMore: cursor + 1 < pages.length, nextCursor: String(cursor + 1) },
    };
    return new Response(JSON.stringify(answer).replace(FLOAT_MARK, '$1'));
  }) as typeof fetch;
  const source: Source = { url: 'https://example.convex.cloud', key: KEY, fetch: fetcher };
  return { source, calls };
}

const TARGET = new Map(NUMBERS);

async function refresh(
  source: Source,
  only: string[],
  target: ReadonlyMap<string, number> = TARGET,
) {
  const outPath = path();
  const out = await ZipWriter.create(outPath);
  try {
    const counts = await runRefresh(source, target, out, only);
    await out.finish();
    return { counts, outPath };
  } catch (error) {
    await out.abort();
    throw error;
  }
}

async function lines(zip: string, table: string) {
  const out: string[] = [];
  for await (const l of rowsOf(await openSnapshot(zip), table)) out.push(l);
  return out;
}

describe('the refresh', () => {
  test('reads only the tables asked for, through the refresh transforms, with numbers as written', async () => {
    const { source, calls } = fakeSource({
      regionStats: [
        row('regionStats', 1, { share: float('2.0') }),
        row('regionStats', 2, { share: 3 }),
      ],
      importRuns: [
        row('importRuns', 1, { campaignId: 'body-summary-refresh-backfill', stages: [] }),
        row('importRuns', 2, { stages: [{ command: 'run /home/someone/x' }], at: float('1.0') }),
      ],
      corpusTaskJobRuns: [row('corpusTaskJobRuns', 1, { done: false, cursor: 'c' })],
      putIns: [],
    });
    const { counts, outPath } = await refresh(source, [
      'regionStats',
      'importRuns',
      'corpusTaskJobRuns',
      'putIns',
    ]);
    const s = await openSnapshot(outPath);
    expect(s.tables).toEqual(
      ['corpusTaskJobRuns', 'importRuns', 'putIns', 'regionStats'].map((name) => ({
        name,
        number: NUMBERS.get(name),
      })),
    );
    expect(await lines(outPath, 'regionStats')).toEqual([
      expect.stringContaining('"share":2.0'),
      expect.stringContaining('"share":3}'),
    ]);
    const runs = await lines(outPath, 'importRuns');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toContain('run ~/x');
    expect(runs[0]).toContain('"at":1.0');
    expect(
      parseRow((await lines(outPath, 'corpusTaskJobRuns'))[0] as string, 'x').cursor,
    ).toBeNull();
    expect(counts.get('importRuns')).toMatchObject({
      rows: 1,
      dropped: 1,
      transformed: 1,
      numberFrom: 'rows',
    });
    expect(counts.get('putIns')).toMatchObject({
      rows: 0,
      numberFrom: 'target',
      number: NUMBERS.get('putIns'),
    });
    expect(formatRefresh(counts).at(-1)).toBe('4 tables, 4 rows');

    // One selection per request, naming one table and excluding every other; the key only in the header.
    for (const c of calls) {
      expect(c.auth).toBe(`Convex ${KEY}`);
      expect(JSON.stringify(c.body)).not.toContain(KEY);
      const sel = c.body.selection as Record<string, Record<string, unknown>>;
      expect(sel._other).toBe('excluded');
      expect(sel['']?._other).toBe('excluded');
      expect(Object.keys(sel[''] ?? {})).toHaveLength(2);
    }
  });

  test('a people’s table is refused at the request, before anything is fetched', async () => {
    const { source, calls } = fakeSource({ profiles: [row('profiles', 1)] });
    for (const t of [
      'profiles',
      'reports',
      'moderationActions',
      'consentRecords',
      '_storage',
      'regionStats"',
    ]) {
      expect(REFRESH_TABLES.has(t)).toBe(false);
      await expect(refresh(source, [t])).rejects.toThrow(`refused: ${t} is not in the refresh set`);
      const sink = { emit: () => undefined, retract: () => undefined, reset: () => undefined };
      await expect(syncTable(source, t, sink)).rejects.toThrow('refused');
    }
    expect(calls).toHaveLength(0);
    // Every table the refresh may ask for is a carry or one of the four rebuilds the plan names.
    for (const t of REFRESH_TABLES) {
      const r = TABLE_RULINGS[t as keyof typeof TABLE_RULINGS];
      expect(r.ruling === 'carry' || r.ruling === 'rebuild').toBe(true);
    }
  });

  test('an answer naming another table stops', async () => {
    const { source } = fakeSource(
      {},
      {
        pages: {
          regionStats: [
            {
              truncate: true,
              values: [{ value: row('profiles', 1), table: 'profiles' }],
              status: 'upToDate',
            },
          ],
        },
      },
    );
    await expect(refresh(source, ['regionStats'])).rejects.toThrow(
      'the source answered for another table',
    );
  });

  test('changes that arrive while it reads replace and delete rows, and a truncate starts over', async () => {
    const r1 = row('regionStats', 1, { v: 1 });
    const r2 = row('regionStats', 2, { v: 1 });
    const r3 = row('regionStats', 3, { v: 1 });
    const { source } = fakeSource(
      {},
      {
        pages: {
          regionStats: [
            { truncate: true, values: [{ value: r1 }, { value: r2 }], status: 'snapshotting' },
            { values: [{ value: r3 }], status: 'snapshotting' },
            { values: [{ value: { ...r1, v: 2 } }, { value: r2, deleted: true }], status: 'stale' },
            { values: [{ value: { ...r1, v: 3 } }], status: 'upToDate' },
          ],
          putIns: [
            { truncate: true, values: [{ value: row('putIns', 1) }], status: 'snapshotting' },
            { truncate: true, values: [{ value: row('putIns', 2) }], status: 'upToDate' },
          ],
        },
      },
    );
    const { outPath, counts } = await refresh(source, ['regionStats', 'putIns']);
    const rows = (await lines(outPath, 'regionStats')).map((l) => parseRow(l, 'x'));
    expect(rows.map((r) => [r._id, r.v])).toEqual([
      [r3._id, 1],
      [r1._id, 3],
    ]);
    expect(counts.get('regionStats')).toMatchObject({ rows: 2, pages: 4 });
    expect((await lines(outPath, 'putIns')).map((l) => parseRow(l, 'x')._id)).toEqual([
      idOf('putIns', 2),
    ]);
  });

  test('without the mapping, a dev export’s own list gives the target’s numbers, empty tables included', async () => {
    // The safe source when `tables` is refused: `convex export` of dev, whose _tables lists every
    // table with its number. The refresh calls no mapping itself.
    const devExport = await writeSnapshot(path());
    const { source, calls } = fakeSource({ regionStats: [row('regionStats', 1)], putIns: [] });
    const { counts } = await refresh(
      source,
      ['putIns', 'regionStats'],
      await loadTableNumbers(devExport),
    );
    expect(counts.get('putIns')).toMatchObject({
      rows: 0,
      numberFrom: 'target',
      number: NUMBERS.get('putIns'),
    });
    expect(calls.every((c) => c.url.endsWith('/api/v1/data/sync'))).toBe(true);
    // An empty table the list lacks stops, named, before any row is written.
    const partial = new Map([...NUMBERS].filter(([t]) => t !== 'putIns'));
    await expect(refresh(source, ['putIns'], partial)).rejects.toThrow('the target has no putIns');
  });

  test('a table the target lacks, or the source lacks, stops naming it', async () => {
    const { source } = fakeSource({ regionStats: [] });
    const noTarget = new Map([...TARGET].filter(([t]) => t !== 'regionStats'));
    await expect(refresh(source, ['regionStats'], noTarget)).rejects.toThrow(
      'the target has no regionStats',
    );
    await expect(refresh(source, ['putIns'])).rejects.toThrow('the source holds no putIns');
  });

  test('a number the target uses for another table stops, naming both', async () => {
    const { source } = fakeSource({ regionStats: [row('regionStats', 1)] });
    const target = new Map(TARGET);
    target.set('regionStats', 99_000);
    target.set('putIns', NUMBERS.get('regionStats') as number);
    await expect(refresh(source, ['regionStats'], target)).rejects.toThrow(
      `regionStats would take number ${NUMBERS.get('regionStats')}, which the target uses for putIns`,
    );
  });

  test('rows of one table with two numbers stop', async () => {
    const { source } = fakeSource({ regionStats: [row('regionStats', 1), row('putIns', 1)] });
    await expect(refresh(source, ['regionStats'])).rejects.toThrow('more than one table number');
  });

  test('a run that stops leaves no output', async () => {
    const { source } = fakeSource({ regionStats: [] });
    const outPath = path();
    const out = await ZipWriter.create(outPath);
    await expect(runRefresh(source, TARGET, out, ['profiles'])).rejects.toThrow(Stop);
    await out.abort();
    await expect(openSnapshot(outPath)).rejects.toThrow();
  });
});

describe('the source', () => {
  const sink = { emit: () => undefined, retract: () => undefined, reset: () => undefined };

  test('a refusal says its status and code, never its body or the key', async () => {
    const { source, calls } = fakeSource({}, { status: [401] });
    const error = (await syncTable(source, 'regionStats', sink).catch((e: unknown) => e)) as Error;
    expect(error.message).toBe('reading regionStats: the source refused (HTTP 401 Unauthorized)');
    expect(error.message).not.toContain('secret');
    expect(calls).toHaveLength(1);
    const odd = fakeSource({}, { status: [403], body: `<html>${KEY} jane@example.com</html>` });
    const e2 = (await syncTable(odd.source, 'regionStats', sink).catch((e: unknown) => e)) as Error;
    expect(e2.message).toBe('reading regionStats: the source refused (HTTP 403)');
    const long = fakeSource(
      {},
      { status: [400], body: JSON.stringify({ code: `${KEY} with spaces` }) },
    );
    const e3 = (await syncTable(long.source, 'regionStats', sink).catch(
      (e: unknown) => e,
    )) as Error;
    expect(e3.message).toBe('reading regionStats: the source refused (HTTP 400)');
  });

  test('a server error or a dropped connection is tried again, a few times', async () => {
    const { source, calls } = fakeSource({ regionStats: [] }, { status: [503, 0] });
    await expect(syncTable(source, 'regionStats', sink)).resolves.toMatchObject({
      exists: true,
      rows: 0,
    });
    expect(calls).toHaveLength(3);
    const down = fakeSource({}, { status: [0, 0, 0, 0] });
    const error = (await syncTable(down.source, 'regionStats', sink).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toBe('reading regionStats: the source refused (a network error)');
    expect(error.message).not.toContain('secret');
  }, 30_000);

  test('a URL that is not one stops at once, before any request', async () => {
    const { source, calls } = fakeSource({ regionStats: [] });
    await expect(
      syncTable({ ...source, url: 'prod.convex.cloud' }, 'regionStats', sink),
    ).rejects.toThrow('the source URL isn’t a URL');
    expect(calls).toHaveLength(0);
  });

  test('only https, or http on loopback', async () => {
    const { source, calls } = fakeSource({ regionStats: [] });
    await expect(
      syncTable({ ...source, url: 'http://example.com' }, 'regionStats', sink),
    ).rejects.toThrow('https');
    await expect(
      syncTable({ ...source, url: 'http://127.0.0.1:3210' }, 'regionStats', sink),
    ).resolves.toBeTruthy();
    expect(calls[0]?.url).toBe('http://127.0.0.1:3210/api/v1/data/sync');
  });

  test('an answer it does not understand stops', async () => {
    const cases: Page[][] = [
      [{ truncate: true, status: 'weird' }],
      [{ truncate: true, values: [{ value: { noId: 1 } }], status: 'upToDate' }],
    ];
    for (const pages of cases) {
      const { source } = fakeSource({}, { pages: { regionStats: pages } });
      await expect(syncTable(source, 'regionStats', sink)).rejects.toThrow(Stop);
    }
    const notJson = fakeSource({}, { status: [200] });
    notJson.source.fetch = (async () => new Response('<html>')) as typeof fetch;
    await expect(syncTable(notJson.source, 'regionStats', sink)).rejects.toThrow(
      "the answer isn't JSON",
    );
    const noCursor = fakeSource({});
    noCursor.source.fetch = (async () =>
      new Response(
        JSON.stringify({ truncates: [], values: [], status: { type: 'stale' }, pagination: {} }),
      )) as typeof fetch;
    await expect(syncTable(noCursor.source, 'regionStats', sink)).rejects.toThrow('no cursor');
  });

  test('a key the mapping refuses stops with the status alone', async () => {
    const { source } = fakeSource({}, { status: [403] });
    const error = (await readTableNumbers(source).catch((e: unknown) => e)) as Error;
    expect(error.message).toBe('the table numbers: the source refused (HTTP 403 Unauthorized)');
    expect(error.message).not.toContain('secret');
  });

  test('table numbers come from the deployment’s own mapping', async () => {
    const { source, calls } = fakeSource(
      {},
      {
        mapping: {
          status: 'success',
          value: { '540': '_file_storage', '10001': 'a', '10002': 'b' },
        },
      },
    );
    // System tables are listed too: a number one holds is taken on the target.
    expect([...(await readTableNumbers(source))]).toEqual([
      ['_file_storage', 540],
      ['a', 10_001],
      ['b', 10_002],
    ]);
    expect(calls[0]?.body).toEqual({
      path: '_system/frontend/getTableMapping',
      args: {},
      format: 'json',
    });
    for (const mapping of [
      { status: 'error', errorMessage: 'no' },
      { status: 'success', value: null },
      { status: 'success', value: { x: 'a' } },
      { status: 'success', value: { '10001': 'a b' } },
      { status: 'success', value: { '10001': 'a', '10002': 'a' } },
    ]) {
      await expect(readTableNumbers(fakeSource({}, { mapping }).source)).rejects.toThrow(Stop);
    }
  });

  test('a table’s count comes from the CLI’s own size query, refresh-set tables only', async () => {
    const calls: Value[] = [];
    const sizes: Record<string, unknown> = { regionStats: 3, weatherDays: 0 };
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { args: { tableName: string } };
      calls.push(body);
      return new Response(
        JSON.stringify({ status: 'success', value: sizes[body.args.tableName] ?? 'x' }),
      );
    }) as typeof fetch;
    const source: Source = { url: 'https://example.convex.cloud', key: KEY, fetch: fetcher };
    expect([...(await readTableSizes(source, ['regionStats', 'weatherDays']))]).toEqual([
      ['regionStats', 3],
      ['weatherDays', 0],
    ]);
    expect(calls[0]).toEqual({
      path: '_system/cli/tableSize:default',
      args: { tableName: 'regionStats' },
      format: 'json',
    });
    // Never a people's table, and never a name that isn't one.
    await expect(readTableSizes(source, ['profiles'])).rejects.toThrow(
      'refused: profiles is not in the refresh set',
    );
    await expect(readTableSizes(source, ['bad name'])).rejects.toThrow('refused');
    expect(calls).toHaveLength(2);
    // An answer that isn't a count stops the run.
    sizes.regionStats = -1;
    await expect(readTableSizes(source, ['regionStats'])).rejects.toThrow(
      'counting regionStats: the deployment answered without a count',
    );
    const refused = fakeSource({}, { status: [401] });
    await expect(readTableSizes(refused.source, ['regionStats'])).rejects.toThrow(
      'counting regionStats: the source refused (HTTP 401 Unauthorized)',
    );
  });
});
