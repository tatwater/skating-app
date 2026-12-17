import { join } from 'node:path';
import { removedCountDeltas } from '@skating/convex/libraryCounts';
import { REFRESH_TABLES, TABLE_RULINGS } from '@skating/convex/tableRulings';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseRow } from './json';
import { runRefresh } from './refresh';
import { formatRefresh } from './report';
import { openSnapshot, rowsOf } from './snapshot';
import { readTableNumbers, retryWait, type Source, syncTable } from './source';
import { Stop } from './stop';
import { loadTableNumbers } from './tableNumbers';
import { float, idOf, libraryRow, NUMBERS, row, tempDir, writeSnapshot } from './testing';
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
    // The tables a refresh reads first answer empty unless a test gives them rows.
    const known: Record<string, Value[]> = {
      waterBodies: [],
      waterBodySubAreas: [],
      bodyLibraryRows: [],
      ...tables,
    };
    const pages =
      options.pages?.[table as string] ??
      (table && table in known
        ? [
            {
              truncate: true,
              values: (known[table] ?? []).map((value) => ({ value })),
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
  only: string[] | undefined,
  target: ReadonlyMap<string, number> = TARGET,
  staff: string[] = [],
) {
  const outPath = path();
  const out = await ZipWriter.create(outPath);
  try {
    const report = await runRefresh(source, target, out, { ...(only ? { only } : {}), staff });
    await out.finish();
    return { counts: report.tables, report, outPath };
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
    const { counts, report, outPath } = await refresh(source, [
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
    expect(formatRefresh(report).at(-1)).toBe('4 tables, 4 rows');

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
    await expect(refresh(source, ['adminAreas'])).rejects.toThrow('the source holds no adminAreas');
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
    await expect(runRefresh(source, TARGET, out, { only: ['profiles'] })).rejects.toThrow(Stop);
    await out.abort();
    await expect(openSnapshot(outPath)).rejects.toThrow();
  });
});

describe('people’s drawings on the refresh (D464)', () => {
  const ST = idOf('profiles', 2); // production staff, named with --staff
  const K = idOf('profiles', 3); // a skater on production
  const B1 = idOf('waterBodies', 1); // a catalog body
  const B2 = idOf('waterBodies', 2); // drawn by staff
  const B3 = idOf('waterBodies', 3); // drawn by a skater, since accepted into the corpus
  const BAY1 = idOf('waterBodySubAreas', 1);
  const BAY3 = idOf('waterBodySubAreas', 3);
  type Rows = Parameters<typeof removedCountDeltas>[0] extends Iterable<infer R> ? R : never;
  const b1Library = [libraryRow(1, B1, '*', 'lake'), libraryRow(2, B1, 'VT', 'lake')];
  const b3Library = [libraryRow(3, B3, '*', 'pond'), libraryRow(4, B3, 'VT', 'pond')];

  function production() {
    const total = new Map<string, number>();
    for (const rows of [b1Library, b3Library]) {
      for (const [address, d] of removedCountDeltas([rows as unknown as Rows]))
        total.set(address, (total.get(address) ?? 0) - d);
    }
    return {
      waterBodies: [
        row('waterBodies', 1, { source: 'osm' }),
        row('waterBodies', 2, { source: 'user', createdByUserId: ST, name: 'Staff Pond' }),
        row('waterBodies', 3, {
          source: 'user',
          createdByUserId: K,
          name: 'My Secret Pond',
          reviewStatus: 'accepted',
        }),
      ],
      waterBodySubAreas: [
        row('waterBodySubAreas', 1, { waterBodyId: B1 }),
        row('waterBodySubAreas', 3, { waterBodyId: B3 }),
      ],
      putIns: [
        row('putIns', 1, { waterBodyId: B1, source: 'osm', status: 'visible', subAreaId: BAY3 }),
        row('putIns', 2, { waterBodyId: B3, source: 'official', status: 'visible' }),
        row('putIns', 3, { waterBodyId: B1, source: 'derived', status: 'visible' }),
        row('putIns', 4, {
          waterBodyId: B1,
          source: 'derived',
          status: 'hidden',
          originReportId: idOf('reports', 1),
          subAreaId: BAY1,
        }),
      ],
      corpusTasks: [
        row('corpusTasks', 1, { kind: 'pattern', waterBodyId: B1 }),
        row('corpusTasks', 2, { kind: 'candidate', waterBodyId: B1 }),
        row('corpusTasks', 3, { kind: 'reason', waterBodyId: B3 }),
        row('corpusTasks', 4, { kind: 'reason', waterBodyId: B1, pairedWaterBodyId: B3 }),
      ],
      bodyGeoLinks: [row('bodyGeoLinks', 1, { waterBodyId: B1, neighborId: B3 })],
      bodyLibraryRows: [...b1Library, ...b3Library],
      bodyLibraryCounts: [...total].map(([address, count], i) => {
        const [lane, scope, key] = address.split('\u0001');
        return row('bodyLibraryCounts', i + 1, { lane, scope, key, count: float(`${count}.0`) });
      }),
    };
  }
  const ALL = [
    'waterBodies',
    'waterBodySubAreas',
    'putIns',
    'corpusTasks',
    'bodyGeoLinks',
    'bodyLibraryRows',
    'bodyLibraryCounts',
  ];
  const ids = async (zip: string, t: string) =>
    (await lines(zip, t)).map((l) => parseRow(l, t)._id);

  test('a skater’s drawing stays on production with its bays and rows; staff drawings come', async () => {
    const { source } = fakeSource(production());
    const { outPath, report } = await refresh(source, ALL, TARGET, [ST]);
    expect(await ids(outPath, 'waterBodies')).toEqual([B1, B2]);
    expect((await lines(outPath, 'waterBodies')).join('')).not.toContain('Secret');
    expect(await ids(outPath, 'waterBodySubAreas')).toEqual([BAY1]);
    // The put-in on the dropped body goes; one in its bay keeps its own body and loses the bay; a
    // derived marker goes; a hidden suppression keeps its coordinate and loses the report.
    expect(await ids(outPath, 'putIns')).toEqual([idOf('putIns', 1), idOf('putIns', 4)]);
    const [p1, p4] = (await lines(outPath, 'putIns')).map((l) => parseRow(l, 'p'));
    expect(p1).not.toHaveProperty('subAreaId');
    expect(p4).not.toHaveProperty('originReportId');
    expect(p4?.subAreaId).toBe(BAY1);
    // Pre-season pass tasks never come; a task on the dropped body goes with it.
    expect(await ids(outPath, 'corpusTasks')).toEqual([idOf('corpusTasks', 4)]);
    // The library loses the dropped body's rows and its share of every count.
    expect(
      (await lines(outPath, 'bodyLibraryRows')).map((l) => parseRow(l, 'r').waterBodyId),
    ).toEqual([B1, B1]);
    const counts = new Map<string, string>(
      (await lines(outPath, 'bodyLibraryCounts')).map((l) => {
        const r = parseRow(l, 'c');
        return [`${r.lane}\u0001${r.scope}\u0001${r.key}`, l] as const;
      }),
    );
    const onlyB1 = removedCountDeltas([b1Library as unknown as Rows]);
    expect(counts.size).toBe(onlyB1.size);
    for (const [address, d] of onlyB1) expect(counts.get(address)).toContain(`"count":${-d}.0`);

    expect(report.droppedBodies).toBe(1);
    expect(report.droppedBays).toBe(1);
    expect(report.tables.get('waterBodies')).toMatchObject({ rows: 2, byRule: 1 });
    expect(report.tables.get('putIns')).toMatchObject({
      rows: 2,
      byRule: 1,
      cascaded: 1,
      transformed: 2,
    });
    expect(report.tables.get('corpusTasks')).toMatchObject({ rows: 1, byRule: 2, cascaded: 1 });
    expect(report.libraryCountsAdjusted).toBe(
      removedCountDeltas([b3Library as unknown as Rows]).size,
    );
    // Deeper references to it are production's own state: counted, written as they are.
    expect([...report.dangling]).toEqual([
      ['bodyGeoLinks.neighborId', 1],
      ['corpusTasks.pairedWaterBodyId', 1],
    ]);
    const text = formatRefresh(report);
    expect(text).toContain("people's drawings left off dev: 1 (their bays 1); staff named: 1");
    expect(text).toContain(
      'still naming a dropped drawing, written as production holds it: bodyGeoLinks.neighborId: 1',
    );
    expect(text.find((l) => l.startsWith('putIns'))).toMatch(
      /rows, 1 by rule, 1 with a dropped drawing, 2 changed$/,
    );
    expect(text.join('\n')).not.toContain(K);
  });

  test('without --staff every drawing stays on production', async () => {
    const { source } = fakeSource(production());
    const { outPath, report } = await refresh(source, ALL);
    expect(await ids(outPath, 'waterBodies')).toEqual([B1]);
    expect(report.droppedBodies).toBe(2);
    expect(formatRefresh(report)).toContain(
      "people's drawings left off dev: 2 (their bays 1); staff named: 0",
    );
  });

  test('a table asked for alone reads the bodies and bays it depends on, without writing them', async () => {
    const { source, calls } = fakeSource(production());
    const { outPath, report } = await refresh(source, ['putIns'], TARGET, [ST]);
    expect((await openSnapshot(outPath)).tables.map((t) => t.name)).toEqual(['putIns']);
    expect(report.readForContext).toEqual(['waterBodies', 'waterBodySubAreas']);
    expect(await ids(outPath, 'putIns')).toEqual([idOf('putIns', 1), idOf('putIns', 4)]);
    expect(formatRefresh(report)).toContain(
      'read for what they drop, not written: waterBodies, waterBodySubAreas',
    );
    const asked = calls.map(
      (c) => Object.keys((c.body.selection as Value)[''] as Value).filter((k) => k !== '_other')[0],
    );
    expect(asked).toEqual(['waterBodies', 'waterBodySubAreas', 'putIns']);
    // The counts read the library rows first.
    const counts = await refresh(source, ['bodyLibraryCounts'], TARGET, [ST]);
    expect(counts.report.readForContext).toEqual(['waterBodies', 'bodyLibraryRows']);
    expect(counts.report.libraryCountsAdjusted).toBeGreaterThan(0);
  });

  test('--staff takes profile ids', async () => {
    const { source, calls } = fakeSource(production());
    for (const staff of [['jane'], [ST, idOf('waterBodies', 1)]]) {
      await expect(refresh(source, ALL, TARGET, staff)).rejects.toThrow(
        '--staff takes production profile ids, comma-separated',
      );
    }
    expect(calls).toHaveLength(0);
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

  test('waits only between attempts, and as long as a 429 asks, within a cap', async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
    };
    const { source, calls } = fakeSource({}, { status: [0, 0, 0, 0] });
    await expect(syncTable({ ...source, sleep }, 'regionStats', sink)).rejects.toThrow(
      'a network error',
    );
    expect(calls).toHaveLength(4);
    expect(waits).toEqual([500, 1000, 2000]);
    expect(retryWait(1, '5')).toBe(5000);
    expect(retryWait(1, '3600')).toBe(30_000);
    expect(retryWait(2, 'soon')).toBe(1000);
    // A 429's Retry-After is read from its answer.
    const limited = fakeSource({ regionStats: [] }, { status: [429] });
    const slow = limited.source.fetch as typeof fetch;
    limited.source.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const answer = await slow(url, init);
      if (answer.status !== 429) return answer;
      return new Response(await answer.text(), { status: 429, headers: { 'Retry-After': '7' } });
    }) as typeof fetch;
    waits.length = 0;
    await expect(
      syncTable({ ...limited.source, sleep }, 'regionStats', sink),
    ).resolves.toMatchObject({ exists: true });
    expect(waits).toEqual([7000]);
  });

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
});
