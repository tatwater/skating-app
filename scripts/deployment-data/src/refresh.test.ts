import { join } from 'node:path';
import { removedCountDeltas } from '@skating/convex/libraryCounts';
import { REFRESH_TABLES, RULE_CONSTANTS, TABLE_RULINGS } from '@skating/convex/tableRulings';
import { TASK_COUNTED_TABLES, taskCountKeysOf } from '@skating/convex/taskCounts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { tableNumberOf } from './ids';
import { parseRow } from './json';
import { runRefresh } from './refresh';
import { formatRefresh } from './report';
import { openSnapshot, rowsOf } from './snapshot';
import {
  readImportsInProgress,
  readTableNumbers,
  readTableSizes,
  retryWait,
  type Source,
  syncTable,
} from './source';
import { Stop } from './stop';
import { loadTableNumbers } from './tableNumbers';
import {
  drawnReferences,
  float,
  idOf,
  libraryRow,
  NUMBERS,
  referencesAbout,
  row,
  taskCountRows,
  tempDir,
  writeSnapshot,
} from './testing';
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
    // Pre-season pass tasks never come; a task on the dropped body goes with it, and so does a pair
    // whose second body is the dropped one. A link to it as a neighbor goes too.
    expect(await ids(outPath, 'corpusTasks')).toEqual([]);
    expect(await ids(outPath, 'bodyGeoLinks')).toEqual([]);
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
    expect(report.tables.get('corpusTasks')).toMatchObject({ rows: 0, byRule: 2, cascaded: 2 });
    expect(report.libraryCountsAdjusted).toBe(
      removedCountDeltas([b3Library as unknown as Rows]).size,
    );
    expect([...report.referenceDrops]).toEqual([
      ['bodyGeoLinks.neighborId', 1],
      ['corpusTasks.pairedWaterBodyId', 1],
    ]);
    const text = formatRefresh(report);
    expect(text).toContain("people's drawings left off dev: 1 (their bays 1); staff named: 1");
    expect(text).toContain('dropped for naming a dropped row: bodyGeoLinks.neighborId: 1');
    expect(text.find((l) => l.startsWith('putIns'))).toMatch(
      /rows, 1 by rule, 1 with a dropped row, 2 changed$/,
    );
    expect(text.join('\n')).not.toContain(K);
  });

  test('nothing that crosses names a row that didn’t: a reference to one drops its row, or is cleaned', async () => {
    const prod = production();
    const box = { minLat: 1, minLng: 2, maxLat: 3, maxLng: 4 };
    const tasks = [
      // Open tasks, each counted in its lane and tab: the pair with the dropped body goes.
      row('corpusTasks', 5, {
        kind: 'reason',
        lane: 'duplicates',
        facet: 'suspected',
        status: 'open',
        waterBodyId: B1,
        pairedWaterBodyId: B3,
      }),
      row('corpusTasks', 6, {
        kind: 'reason',
        lane: 'duplicates',
        facet: 'suspected',
        status: 'open',
        waterBodyId: B1,
        pairedWaterBodyId: B2,
      }),
      // A pass task never comes, and its count goes with it.
      row('corpusTasks', 7, {
        kind: 'pattern',
        lane: 'recurrence',
        facet: 'twoOrMore',
        status: 'open',
        waterBodyId: B1,
      }),
    ];
    const names = [
      row('corpusPlaceNames', 1, {
        status: 'open',
        candidateBodyIds: [B3],
        candidateLabels: ['x'],
      }),
      row('corpusPlaceNames', 2, {
        status: 'open',
        candidateBodyIds: [B3, B1],
        candidateLabels: ['x', 'y'],
      }),
      row('corpusPlaceNames', 3, {
        status: 'placed',
        candidateBodyIds: [B3],
        candidateLabels: ['x'],
      }),
    ];
    const counts = [
      row('corpusTaskCounts', 1, { key: 'open:duplicates', count: float('2.0') }),
      row('corpusTaskCounts', 2, { key: 'open:duplicates:suspected', count: float('2.0') }),
      row('corpusTaskCounts', 3, { key: 'open:recurrence', count: float('1.0') }),
      row('corpusTaskCounts', 4, { key: 'open:placeNames', count: float('2.0') }),
      row('corpusTaskCounts', 5, { key: 'open:classConflicts', count: float('4.0') }),
    ];
    const { source } = fakeSource({
      ...prod,
      waterBodies: [
        row('waterBodies', 1, {
          source: 'osm',
          dedupStatus: 'near_certain',
          duplicateCandidateIds: [B3],
          dedupEvidence: [{ otherId: B3, reason: 'create-overlap' }],
        }),
        ...prod.waterBodies.slice(1),
      ],
      corpusTasks: tasks,
      corpusPlaceNames: names,
      corpusTaskCounts: counts,
      bodyLandmarks: [],
      bodyGeoFacts: [
        row('bodyGeoFacts', 1, {
          waterBodyId: B1,
          neighbors: [
            { waterBodyId: B3, name: 'x', ring: [] },
            { waterBodyId: B2, name: 'y', ring: [] },
          ],
        }),
      ],
      bodyGeoMarkQueue: [row('bodyGeoMarkQueue', 1, { all: [{ ...box, skip: B3 }] })],
      // A hold on a derived marker, which never comes.
      lotLinkHolds: [
        row('lotLinkHolds', 1, {
          parkingAreaId: idOf('parkingAreas', 1),
          putInId: idOf('putIns', 3),
        }),
      ],
    });
    const asked = [
      'waterBodies',
      'corpusTasks',
      'corpusPlaceNames',
      'corpusTaskCounts',
      'bodyGeoFacts',
      'bodyGeoMarkQueue',
      'lotLinkHolds',
    ];
    const { outPath, report } = await refresh(source, asked, TARGET, [ST]);
    // A place name's landmark, a hold's put-in and a landmark's bay are read for what they drop.
    expect(report.readForContext).toEqual(['waterBodySubAreas', 'bodyLandmarks', 'putIns']);
    const [b1] = (await lines(outPath, 'waterBodies')).map((l) => parseRow(l, 'b'));
    expect(b1).not.toHaveProperty('duplicateCandidateIds');
    expect(b1).not.toHaveProperty('dedupEvidence');
    // Left with no partner, it is unflagged as clearDuplicateFlag leaves a body.
    expect(b1?.dedupStatus).toBe('clean');
    expect(await ids(outPath, 'corpusTasks')).toEqual([idOf('corpusTasks', 6)]);
    const placeNames = (await lines(outPath, 'corpusPlaceNames')).map((l) => parseRow(l, 'p'));
    // Left with no candidate, a place name loses the list and its labels and stays, open or not, as
    // the corpus loader leaves one: its count in the queue is untouched.
    expect(placeNames).toMatchObject([
      { status: 'open' },
      { candidateBodyIds: [B1], candidateLabels: ['y'] },
      { status: 'placed' },
    ]);
    for (const i of [0, 2]) {
      expect(placeNames[i]).not.toHaveProperty('candidateBodyIds');
      expect(placeNames[i]).not.toHaveProperty('candidateLabels');
    }
    const facts = parseRow((await lines(outPath, 'bodyGeoFacts'))[0] as string, 'f');
    expect((facts.neighbors as Value[]).map((n) => n.waterBodyId)).toEqual([B2]);
    // The box about the dropped drawing goes whole: it is the drawing's padded extent.
    expect(parseRow((await lines(outPath, 'bodyGeoMarkQueue'))[0] as string, 'q').all).toEqual([]);
    expect(await ids(outPath, 'lotLinkHolds')).toEqual([]);
    // The queue's counts lose what the dropped tasks and the dropped place name stood in, written as
    // the export writes a float; a count nothing dropped from is written as it came.
    expect(await lines(outPath, 'corpusTaskCounts')).toEqual([
      expect.stringContaining('"key":"open:duplicates","count":1.0'),
      expect.stringContaining('"key":"open:duplicates:suspected","count":1.0'),
      expect.stringContaining('"key":"open:recurrence","count":0.0'),
      expect.stringContaining('"key":"open:placeNames","count":2.0'),
      expect.stringContaining('"key":"open:classConflicts","count":4.0'),
    ]);
    expect(report.taskCountsAdjusted).toBe(3);
    expect([...report.referenceDrops].sort()).toEqual([
      ['corpusTasks.pairedWaterBodyId', 1],
      ['lotLinkHolds.putInId', 1],
    ]);
    expect([...report.referenceCleans].sort()).toEqual([
      ['bodyGeoFacts.neighbors[].waterBodyId', 1],
      ['bodyGeoMarkQueue.all[].skip', 1],
      ['corpusPlaceNames.candidateBodyIds[]', 3],
      ['waterBodies.dedupEvidence[].otherId', 1],
      ['waterBodies.duplicateCandidateIds[]', 1],
    ]);
    const text = formatRefresh(report);
    expect(text).toContain('Corpus queue counts adjusted for the dropped tasks: 3');
    expect(text).toContain('cleaned of a dropped row: bodyGeoFacts.neighbors[].waterBodyId: 1');
  });

  test('no row a person makes on production stops a refresh: merges, rosters and records are treated, counted', async () => {
    const prod = production();
    const site = (id: string) => ({ waterBodyId: id, name: 'x' });
    const B5 = idOf('waterBodies', 5);
    const { source } = fakeSource({
      ...prod,
      waterBodies: [
        ...prod.waterBodies,
        // A chain into the dropped drawing, read before the body it is merged into: the own-drops
        // pass goes again until nothing new drops, so both stay behind.
        row('waterBodies', 4, { source: 'osm', dedupStatus: 'merged', mergedIntoId: B5 }),
        row('waterBodies', 5, { source: 'osm', dedupStatus: 'merged', mergedIntoId: B3 }),
      ],
      seasonWatchSettings: [
        row('seasonWatchSettings', 1, {
          sentinels: [site(B3), site(B1)],
          pinned: [site(B3)],
        }),
      ],
      imageryIngestSeasons: [
        row('imageryIngestSeasons', 1, {
          season: 'winter-2026',
          sentinels: [site(B3)],
          winter: { frozen: [site(B3), site(B1)], reported: 2 },
          emailQueue: [{ email: { sites: [site(B3)] } }],
        }),
      ],
      bodyLandmarks: [
        row('bodyLandmarks', 1, { waterBodyId: B1, mergedIntoId: idOf('bodyLandmarks', 2) }),
        row('bodyLandmarks', 2, { waterBodyId: B3 }),
      ],
      corpusPlaceNames: [
        row('corpusPlaceNames', 1, { status: 'placed', landmarkId: idOf('bodyLandmarks', 1) }),
      ],
      // A run whose parent is the dropped summary backfill, and one whose parent crosses.
      importRuns: [
        row('importRuns', 1, { campaignId: RULE_CONSTANTS.summaryBackfillCampaign }),
        row('importRuns', 2, { campaignId: 'c', parentRunId: idOf('importRuns', 1) }),
        row('importRuns', 3, { campaignId: 'c' }),
        row('importRuns', 4, { campaignId: 'c', parentRunId: idOf('importRuns', 3) }),
      ],
    });
    const asked = [
      'waterBodies',
      'seasonWatchSettings',
      'imageryIngestSeasons',
      'bodyLandmarks',
      'corpusPlaceNames',
      'importRuns',
    ];
    const { outPath, report } = await refresh(source, asked, TARGET, [ST]);
    expect(await ids(outPath, 'waterBodies')).toEqual([B1, idOf('waterBodies', 2)]);
    expect(await ids(outPath, 'importRuns')).toEqual([
      idOf('importRuns', 3),
      idOf('importRuns', 4),
    ]);
    const [settings] = (await lines(outPath, 'seasonWatchSettings')).map((l) => parseRow(l, 's'));
    expect(settings).toMatchObject({ sentinels: [site(B1)], pinned: [] });
    const [season] = (await lines(outPath, 'imageryIngestSeasons')).map((l) => parseRow(l, 's'));
    expect(season).toMatchObject({
      sentinels: [],
      winter: { frozen: [site(B1)], reported: 2 },
      emailQueue: [{ email: { sites: [] } }],
    });
    expect(await ids(outPath, 'bodyLandmarks')).toEqual([]);
    expect(await ids(outPath, 'corpusPlaceNames')).toEqual([]);
    expect(Object.fromEntries(report.referenceDrops)).toEqual({
      'waterBodies.mergedIntoId': 2,
      'bodyLandmarks.mergedIntoId': 1,
      'corpusPlaceNames.landmarkId': 1,
      'importRuns.parentRunId': 1,
    });
    expect(Object.fromEntries(report.referenceCleans)).toEqual({
      'seasonWatchSettings.sentinels[].waterBodyId': 1,
      'seasonWatchSettings.pinned[].waterBodyId': 1,
      'imageryIngestSeasons.sentinels[].waterBodyId': 1,
      'imageryIngestSeasons.winter.frozen[].waterBodyId': 1,
      'imageryIngestSeasons.emailQueue[].email.sites[].waterBodyId': 1,
    });
    expect(formatRefresh(report)).toContain(
      'cleaned of a dropped row: seasonWatchSettings.sentinels[].waterBodyId: 1',
    );
    // Read only for what it drops, a table records none of its findings: putIns alone reads
    // waterBodies for context, and counts nothing of it.
    const alone = await refresh(source, ['putIns'], TARGET, [ST]);
    expect(alone.report.readForContext).toEqual(['waterBodies', 'waterBodySubAreas']);
    expect(alone.report.referenceDrops.size + alone.report.referenceCleans.size).toBe(0);
  });

  test('with --staff none every drawing stays on production', async () => {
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

  test('--staff takes profile ids, checked against the profiles table', async () => {
    const { source, calls } = fakeSource(production());
    for (const staff of [['jane'], [ST, idOf('waterBodies', 1)], [idOf('waterBodies', 1)]]) {
      await expect(refresh(source, ALL, TARGET, staff)).rejects.toThrow(
        '--staff takes production profile ids, comma-separated (or none): each must be an id from the profiles table',
      );
    }
    const noProfiles = new Map([...TARGET].filter(([t]) => t !== 'profiles'));
    await expect(refresh(source, ALL, noProfiles, [ST])).rejects.toThrow(
      'the target’s table list has no profiles',
    );
    expect(calls).toHaveLength(0);
  });
});

describe('the reference closure on the refresh (property)', () => {
  const ST = idOf('profiles', 2);
  const K = idOf('profiles', 3);
  /** Every id-shaped string anywhere in a value. */
  function idsIn(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') {
      if (tableNumberOf(value) !== null) out.push(value);
    } else if (Array.isArray(value)) {
      for (const v of value) idsIn(v, out);
    } else if (value !== null && typeof value === 'object') {
      for (const v of Object.values(value)) idsIn(v, out);
    }
    return out;
  }
  const WRITTEN = [
    'waterBodies',
    'waterBodySubAreas',
    'putIns',
    'lotLinkHolds',
    'bodyNameLists',
    'bodyGeoLinks',
    'bodyGeoFacts',
    'bodyGeoMarkQueue',
    'corpusTasks',
    'corpusPlaceNames',
    'corpusTaskCounts',
  ];

  test('whatever production holds, nothing that crosses names a row that did not, and the queue’s counts stay true', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            drawnBy: fc.constantFrom(null, ST, K),
            bays: fc.nat(2),
            putIns: fc.array(fc.constantFrom('osm', 'derived'), { maxLength: 2 }),
            hold: fc.option(fc.nat(7), { nil: null }),
            pass: fc.boolean(),
            refs: drawnReferences,
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (drawn) => {
          const rows: Record<string, Record<string, unknown>[]> = Object.fromEntries(
            WRITTEN.map((t) => [t, []]),
          );
          const push = (more: Record<string, Record<string, unknown>[]>) => {
            for (const [t, r] of Object.entries(more)) rows[t]?.push(...r);
          };
          const bodies = drawn.map((_, i) => idOf('waterBodies', 100 + i));
          const putIns: string[] = [];
          drawn.forEach((b, i) => {
            const n = 100 + i * 10;
            const about = referencesAbout(bodies, i, b.refs, n);
            rows.waterBodies?.push(
              row('waterBodies', 100 + i, {
                ...(b.drawnBy ? { source: 'user', createdByUserId: b.drawnBy } : { source: 'osm' }),
                ...about.body,
              }),
            );
            push(about.rows);
            const bays: string[] = [];
            for (let j = 0; j < b.bays; j++) {
              bays.push(idOf('waterBodySubAreas', n + j));
              rows.waterBodySubAreas?.push(
                row('waterBodySubAreas', n + j, { waterBodyId: bodies[i] }),
              );
            }
            rows.bodyNameLists?.push(
              row('bodyNameLists', n, {
                waterBodyId: bodies[i],
                capped: false,
                landmarks: [],
                bays: bays.map((id) => ({ id, names: ['Bay'] })),
              }),
            );
            b.putIns.forEach((source, j) => {
              putIns.push(idOf('putIns', n + j));
              rows.putIns?.push(
                row('putIns', n + j, { waterBodyId: bodies[i], source, status: 'visible' }),
              );
            });
            if (b.hold !== null && putIns.length > 0) {
              rows.lotLinkHolds?.push(
                row('lotLinkHolds', n, {
                  parkingAreaId: idOf('parkingAreas', 1),
                  putInId: putIns[b.hold % putIns.length],
                }),
              );
            }
            if (b.pass) {
              rows.corpusTasks?.push(
                row('corpusTasks', n + 1, {
                  kind: 'pattern',
                  lane: 'recurrence',
                  facet: 'twoOrMore',
                  status: 'open',
                  waterBodyId: bodies[i],
                }),
              );
            }
          });
          rows.corpusTaskCounts = taskCountRows(
            rows.corpusTasks ?? [],
            rows.corpusPlaceNames ?? [],
          );
          const { source } = fakeSource({ ...rows, bodyLandmarks: [] });
          const { outPath } = await refresh(source, WRITTEN, TARGET, [ST]);

          const out: Record<string, Record<string, unknown>[]> = {};
          const present = new Set<string>();
          for (const t of WRITTEN) {
            out[t] = (await lines(outPath, t)).map((l) => parseRow(l, t));
            for (const r of out[t] ?? []) present.add(r._id as string);
          }
          // Every id in a crossing row that names a row of the refreshed tables names one that crossed.
          const written = new Set(WRITTEN.map((t) => NUMBERS.get(t)));
          for (const r of Object.values(out).flat()) {
            for (const id of idsIn(r)) {
              if (written.has(tableNumberOf(id) as number)) {
                expect(present.has(id), `${id} in ${r._id}`).toBe(true);
              }
            }
            expect(JSON.stringify(r)).not.toContain(K);
          }
          // Each Corpus queue count is the tally of the open tasks and place names that crossed.
          const tally = new Map<string, number>();
          for (const t of TASK_COUNTED_TABLES) {
            for (const r of out[t] ?? []) {
              for (const k of taskCountKeysOf(t, r as never)) tally.set(k, (tally.get(k) ?? 0) + 1);
            }
          }
          for (const c of out.corpusTaskCounts ?? []) {
            expect(c.count, c.key as string).toBe(tally.get(c.key as string) ?? 0);
          }
          expect(out.waterBodies).toHaveLength(drawn.filter((b) => b.drawnBy !== K).length);
        },
      ),
      { numRuns: 25 },
    );
  }, 90_000);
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

  test('the imports running come from the list the CLI itself checks; a state it doesn’t know stops', async () => {
    const list = (value: unknown) => fakeSource({}, { mapping: { status: 'success', value } });
    const at = (state: string) => ({ _id: 'x', _creationTime: 1, state: { state } });
    expect(await readImportsInProgress(list([]).source)).toBe(0);
    // Uploaded or waiting to be confirmed writes nothing until the CLI that uploaded it confirms it.
    const settled = list([
      at('completed'),
      at('failed'),
      at('uploaded'),
      at('waiting_for_confirmation'),
    ]);
    expect(await readImportsInProgress(settled.source)).toBe(0);
    expect(settled.calls[0]?.body).toEqual({
      path: '_system/cli/queryImport:list',
      args: {},
      format: 'json',
    });
    expect(settled.calls[0]?.auth).toBe(`Convex ${KEY}`);
    expect(
      await readImportsInProgress(
        list([at('in_progress'), at('completed'), at('in_progress')]).source,
      ),
    ).toBe(2);
    // Whether one is running can't be told: never read as none.
    for (const value of [
      [at('paused')],
      [{ state: 'in_progress' }],
      [null],
      [{}],
      { state: { state: 'in_progress' } },
      null,
    ]) {
      await expect(
        readImportsInProgress(list(value).source),
        JSON.stringify(value),
      ).rejects.toThrow(Stop);
    }
    // An error in place of the list is how a key without deployment:backups:view is answered (HTTP
    // 200): the stop names that, and never repeats the answer's words.
    const refusedAnswer = {
      status: 'error',
      errorMessage: 'You do not have permission to perform this operation (a-private-detail)',
    };
    const refused = readImportsInProgress(fakeSource({}, { mapping: refusedAnswer }).source);
    await expect(refused).rejects.toThrow(
      'the imports: the deployment answered with an error in place of its list of imports. A deploy key without deployment:backups:view is answered this way',
    );
    await refused.catch((e: unknown) => expect(String(e)).not.toContain('a-private-detail'));
    await expect(
      readImportsInProgress(fakeSource({}, { mapping: { status: 'success', value: null } }).source),
    ).rejects.toThrow('the imports: the deployment answered without its list of imports');
    await expect(readImportsInProgress(fakeSource({}, { status: [401] }).source)).rejects.toThrow(
      'the imports: the source refused (HTTP 401 Unauthorized)',
    );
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
