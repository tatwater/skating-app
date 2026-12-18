import { join } from 'node:path';
import { countAddressOf, removedCountDeltas } from '@skating/convex/libraryCounts';
import { ON_A_DROPPED_ROW, SEED_TABLES } from '@skating/convex/tableRulings';
import { TASK_COUNTED_TABLES, taskCountKeysOf } from '@skating/convex/taskCounts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { runCensus } from './census';
import { tableNumberOf } from './ids';
import { parseRow } from './json';
import { formatCensus, formatSeed } from './report';
import { FOUNDER_CLEARED } from './rules';
import {
  AUDIT_DANGLING,
  danglingMessage,
  incompleteAuditMessage,
  repointRow,
  runSeed,
  type SeedOptions,
  seedFindings,
  settleQuiet,
  staffDrawingsMessage,
  UNRULED_DANGLING,
} from './seed';
import { openSnapshot, rowsOf } from './snapshot';
import { Stop } from './stop';
import {
  drawnReferences,
  float,
  idOf,
  libraryRow,
  NUMBERS,
  referencesAbout,
  row,
  SCHEMA_TABLES,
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
const path = (name = 'z') => join(dir, `${name}${n++}.zip`);

// People.
const F = idOf('profiles', 1); // the founder
const S = idOf('profiles', 2); // a moderator, re-pointed
const K = idOf('profiles', 3); // a skater
const Z = idOf('profiles', 4); // an Inbox-seed profile
const U = idOf('profiles', 5); // another admin, not named
// Groups.
const G1 = idOf('skatingGroups', 1);
const G2 = idOf('skatingGroups', 2);
// Bodies and bays.
const B1 = idOf('waterBodies', 1);
const B2 = idOf('waterBodies', 2);
const B3 = idOf('waterBodies', 3); // a skater's drawing: stays on dev
const B4 = idOf('waterBodies', 4);
const BAY1 = idOf('waterBodySubAreas', 1);
const BAY3 = idOf('waterBodySubAreas', 3);
// Actions.
const A1 = idOf('moderationActions', 1); // a corpus decision by S
const A2 = idOf('moderationActions', 2); // about a report: stays
const A3 = idOf('moderationActions', 3); // via the Inbox seed
const A4 = idOf('moderationActions', 4); // by a seed profile
const A5 = idOf('moderationActions', 5); // a merge by F
const A6 = idOf('moderationActions', 6); // on a real group
const A7 = idOf('moderationActions', 7); // on a test group
const A8 = idOf('moderationActions', 8); // an import run marked failed by S
const SCHEDULED = '10000aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function fixture(overrides: Record<string, (Record<string, unknown> | string)[]> = {}) {
  return {
    profiles: [
      row('profiles', 1, {
        role: 'admin',
        clerkUserId: 'user_founder',
        displayName: 'The Founder',
        termsVersion: 'v1',
        termsAcceptedAt: float('1.0'),
        riskAckAt: 2,
        welcomeStep: 'home',
        emailUnsubscribeSecret: 'secret',
        moderatedByUserId: S,
        travelBase: { coord: { lat: 1.5, lng: float('2.0') }, until: 3, expiryJobId: SCHEDULED },
        reputationPoints: float('2.0'),
      }),
      row('profiles', 2, { role: 'moderator', clerkUserId: 'user_s' }),
      row('profiles', 3, { role: 'member', clerkUserId: 'user_k' }),
      row('profiles', 4, { role: 'member', clerkUserId: 'seed_inbox_1' }),
      row('profiles', 5, { role: 'admin', clerkUserId: 'user_u' }),
    ],
    skatingGroups: [
      row('skatingGroups', 1, { test: false }),
      row('skatingGroups', 2, { test: true }),
    ],
    groupMail: [
      row('groupMail', 1, { groupId: G1, status: 'stored' }),
      row('groupMail', 2, { groupId: G2, status: 'stored' }),
      row('groupMail', 3, { status: 'failed' }),
    ],
    groupMailDays: [
      row('groupMailDays', 1, { groupId: null, count: 1 }),
      row('groupMailDays', 2, { groupId: G1, count: 1 }),
      row('groupMailDays', 3, { groupId: G2, count: 1 }),
    ],
    waterBodies: [
      row('waterBodies', 1, {
        source: 'osm',
        reviewSettled: [{ actionId: A1, at: 1 }],
        area: float('12.0'),
      }),
      row('waterBodies', 2, { source: 'user', createdByUserId: S }),
      row('waterBodies', 3, { source: 'user', createdByUserId: K }),
      row('waterBodies', 4, {
        source: 'osm',
        publicAccess: { verdict: 'open', decidedByUserId: F },
        dormant: { since: 1, reason: 'moderator', byUserId: S },
      }),
    ],
    waterBodySubAreas: [
      row('waterBodySubAreas', 1, { waterBodyId: B1, createdByUserId: F }),
      row('waterBodySubAreas', 3, { waterBodyId: B3, createdByUserId: K }),
    ],
    putIns: [
      row('putIns', 1, { waterBodyId: B1, source: 'osm', status: 'visible' }),
      row('putIns', 2, { waterBodyId: B1, source: 'derived', status: 'visible' }),
      row('putIns', 3, {
        waterBodyId: B1,
        source: 'derived',
        status: 'hidden',
        createdByUserId: S,
      }),
      row('putIns', 4, { waterBodyId: B1, source: 'official', status: 'visible', subAreaId: BAY1 }),
      row('putIns', 5, { waterBodyId: B3, source: 'official', status: 'visible' }),
      row('putIns', 6, { waterBodyId: B1, source: 'official', status: 'visible', subAreaId: BAY3 }),
    ],
    bodyFeatures: [
      row('bodyFeatures', 1, { waterBodyId: B1, addedByUserId: S, subAreaId: BAY1 }),
      row('bodyFeatures', 2, { waterBodyId: B3, addedByUserId: K }),
      row('bodyFeatures', 3, { waterBodyId: B4, addedByUserId: F, subAreaId: BAY3 }),
    ],
    corpusTasks: [
      row('corpusTasks', 1, {
        kind: 'reason',
        waterBodyId: B1,
        decidedByUserId: S,
        decisionActionId: A1,
      }),
      row('corpusTasks', 2, { kind: 'pattern', waterBodyId: B1 }),
      row('corpusTasks', 3, { kind: 'candidate', waterBodyId: B1 }),
    ],
    moderationActions: [
      row('moderationActions', 1, {
        targetType: 'waterbody',
        targetId: B1,
        action: 'restore',
        actorId: S,
        metadata: { by: S, list: [F, { deep: S }], [S]: 'as a key', count: float('2.0') },
      }),
      row('moderationActions', 2, {
        targetType: 'report',
        targetId: 'x',
        action: 'hide',
        actorId: K,
      }),
      row('moderationActions', 3, {
        targetType: 'waterbody',
        targetId: B1,
        action: 'restore',
        via: 'seed-inbox',
      }),
      row('moderationActions', 4, {
        targetType: 'waterbody',
        targetId: B1,
        action: 'restore',
        actorId: Z,
      }),
      row('moderationActions', 5, {
        targetType: 'waterbody',
        targetId: B1,
        action: 'merge_waterbody',
        actorId: F,
      }),
      row('moderationActions', 6, {
        targetType: 'skatingGroup',
        targetId: G1,
        action: 'restore',
        actorId: F,
      }),
      row('moderationActions', 7, {
        targetType: 'skatingGroup',
        targetId: G2,
        action: 'restore',
        actorId: F,
      }),
      row('moderationActions', 8, {
        targetType: 'importRun',
        targetId: idOf('importRuns', 2),
        action: 'mark_failed',
        actorId: S,
      }),
    ],
    auditSnapshots: [
      row('auditSnapshots', 1, {
        actionId: A1,
        payload: { before: { createdByUserId: S, n: float('1.0') } },
      }),
      row('auditSnapshots', 2, { actionId: A5, payload: {} }),
      row('auditSnapshots', 3, { actionId: A2, payload: {} }),
    ],
    auditBodyLinks: [
      row('auditBodyLinks', 1, { actionId: A1, waterBodyId: B1, actor: S }),
      row('auditBodyLinks', 2, { actionId: A2, waterBodyId: B1, actor: K }),
      row('auditBodyLinks', 3, { actionId: A5, waterBodyId: B1, actor: 'machine' }),
    ],
    waterBodyRequests: [
      row('waterBodyRequests', 1, { origin: 'seed', requesterId: F, decidedByUserId: S }),
      row('waterBodyRequests', 2, { origin: 'app', requesterId: K }),
    ],
    importRuns: [
      row('importRuns', 1, {
        campaignId: 'body-summary-refresh-backfill',
        stages: [],
      }),
      row('importRuns', 2, {
        campaignId: 'c1',
        stages: [
          { command: 'pnpm load /Users/someone/data/x.json', bytes: float('2.0') },
          { name: 'no command' },
        ],
        markedFailed: { byUserId: S, actionId: A8 },
      }),
    ],
    // A job mid-phase is a §3.2 condition, so the snapshot holds finished ones (the cursor reset is
    // the refresh's).
    corpusTaskJobRuns: [row('corpusTaskJobRuns', 2, { done: true, cursor: 'abc' })],
    regionStats: [row('regionStats', 1, { share: float('2.0') })],
    reports: [row('reports', 1, { userId: K, text: 'a skater report' })],
    ...overrides,
  };
}

const options = (extra: Partial<SeedOptions> = {}): SeedOptions => ({
  founder: F,
  repoint: [S],
  target: new Map(),
  ...extra,
});

async function seed(spec = fixture(), opts = options()) {
  const snapshot = await writeSnapshot(path('snap'), { rows: spec });
  const outPath = path('seed');
  const out = await ZipWriter.create(outPath);
  try {
    const report = await runSeed(snapshot, opts, out);
    await out.finish();
    return { report, outPath, snapshot };
  } catch (error) {
    await out.abort();
    throw error;
  }
}

async function tableRows(zip: string, table: string) {
  const s = await openSnapshot(zip);
  const lines: string[] = [];
  for await (const l of rowsOf(s, table)) lines.push(l);
  return lines;
}

describe('the seed', () => {
  test('applies every row rule, cascade, transform and re-point', async () => {
    const { report, outPath } = await seed();
    const ids = async (t: string) => (await tableRows(outPath, t)).map((l) => parseRow(l, t)._id);

    expect(await ids('profiles')).toEqual([F]);
    expect(await ids('skatingGroups')).toEqual([G1]);
    expect(await ids('groupMail')).toEqual([idOf('groupMail', 1), idOf('groupMail', 3)]);
    expect(await ids('groupMailDays')).toEqual([
      idOf('groupMailDays', 1),
      idOf('groupMailDays', 2),
    ]);
    expect(await ids('waterBodies')).toEqual([B1, B2, B4]);
    expect(await ids('waterBodySubAreas')).toEqual([BAY1]);
    expect(await ids('putIns')).toEqual([1, 3, 4, 6].map((k) => idOf('putIns', k)));
    // A feature naming a dropped bay goes with it, even on a body that crosses.
    expect(await ids('bodyFeatures')).toEqual([idOf('bodyFeatures', 1)]);
    expect(await ids('corpusTasks')).toEqual([idOf('corpusTasks', 1)]);
    expect(await ids('moderationActions')).toEqual([A1, A5, A6, A8]);
    for (const left of [A2, A3, A4, A7]) expect(await ids('moderationActions')).not.toContain(left);
    expect(await ids('auditSnapshots')).toEqual([idOf('auditSnapshots', 1)]);
    expect(await ids('auditBodyLinks')).toEqual([
      idOf('auditBodyLinks', 1),
      idOf('auditBodyLinks', 3),
    ]);
    expect(await ids('waterBodyRequests')).toEqual([idOf('waterBodyRequests', 1)]);
    expect(await ids('importRuns')).toEqual([idOf('importRuns', 2)]);
    expect(await ids('reports')).toEqual([]);

    // Rows that change are written with every number as it was; rows that don't, verbatim.
    const [founder] = await tableRows(outPath, 'profiles');
    for (const field of FOUNDER_CLEARED) expect(founder).not.toContain(`"${field}"`);
    expect(founder).not.toContain('expiryJobId');
    expect(founder).toContain('"reputationPoints":2.0');
    expect(founder).toContain('"lng":2.0');
    expect(founder).toContain('"clerkUserId":"user_founder"');
    const [action1] = await tableRows(outPath, 'moderationActions');
    expect(action1).not.toContain(S);
    expect(action1).toContain('"count":2.0');
    expect(parseRow(action1 as string, 'x').metadata).toEqual({
      by: F,
      list: [F, { deep: F }],
      [F]: 'as a key',
      count: 2,
    });
    expect((await tableRows(outPath, 'regionStats'))[0]).toContain('"share":2.0');
    const putIn6 = (await tableRows(outPath, 'putIns'))[3] as string;
    expect(putIn6).not.toContain('subAreaId');
    const [run] = await tableRows(outPath, 'importRuns');
    expect(run).toContain('pnpm load ~/data/x.json');
    expect(run).toContain('"bytes":2.0');
    expect(run).not.toContain(S);
    const jobs = await tableRows(outPath, 'corpusTaskJobRuns');
    expect(jobs.map((l) => parseRow(l, 'j').cursor)).toEqual(['abc']);
    expect((await tableRows(outPath, 'waterBodies')).join('')).not.toContain(S);

    const c = (t: string) => report.tables.get(t);
    expect(c('profiles')).toMatchObject({
      rowsIn: 5,
      rowsOut: 1,
      byRule: 4,
      transformed: 1,
      repointed: 0,
    });
    expect(c('putIns')).toMatchObject({
      rowsIn: 6,
      rowsOut: 4,
      byRule: 1,
      cascaded: 1,
      transformed: 1,
      repointed: 1,
    });
    expect(c('bodyFeatures')).toMatchObject({ cascaded: 2, repointed: 1 });
    expect(c('importRuns')).toMatchObject({ byTransform: 1, transformed: 1, repointed: 1 });
    expect(c('moderationActions')).toMatchObject({ rowsOut: 4, repointed: 5 });
    expect(c('reports')).toMatchObject({ ruling: 'leave', rowsIn: 1, rowsOut: 0 });
    expect(report.droppedBodies).toBe(1);
    expect(report.droppedBays).toBe(1);
    expect(report.seedProfiles).toBe(1);
    expect(report.unknownProfiles.size).toBe(0);
    expect(report.dangling.size).toBe(0);
    expect(formatSeed(report).some((l) => /tables listed/.test(l))).toBe(true);
  });

  test('lists every table with its number, a schema for each, and the README', async () => {
    const { outPath } = await seed();
    const s = await openSnapshot(outPath);
    expect(s.tables.map((t) => t.name)).toEqual(SCHEMA_TABLES);
    expect(s.tables.every((t) => t.number === NUMBERS.get(t.name))).toBe(true);
    expect(s.entries.has('README.md')).toBe(true);
  });

  test('stops on a profile id that is neither the founder’s nor one to re-point, naming only it', async () => {
    const spec = fixture();
    spec.bodyFeatures = [row('bodyFeatures', 9, { waterBodyId: B1, addedByUserId: U })];
    spec.auditSnapshots = [row('auditSnapshots', 9, { actionId: A1, payload: { who: K } })];
    const error = await seed(spec).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Stop);
    const message = (error as Error).message;
    expect(message).toContain(`${U}, admin (bodyFeatures.addedByUserId 1)`);
    expect(message).toContain(`${K}, member (auditSnapshots.payload 1)`);
    expect(message).not.toContain('user_');
    expect(message).not.toContain('Founder');
  });

  test('audit rows about a drawing that stays on dev stay with it, whatever they target', async () => {
    const spec = fixture();
    const BF2 = idOf('bodyFeatures', 2); // on the dropped body B3
    spec.moderationActions = [
      ...(spec.moderationActions ?? []),
      row('moderationActions', 20, {
        targetType: 'waterbody',
        targetId: B3,
        action: 'restore',
        actorId: F,
      }),
      row('moderationActions', 21, {
        targetType: 'waterBodySubArea',
        targetId: BAY3,
        action: 'restore',
        actorId: F,
      }),
      row('moderationActions', 22, {
        targetType: 'bodyFeature',
        targetId: BF2,
        action: 'restore',
        actorId: F,
      }),
    ];
    spec.auditSnapshots = [
      ...(spec.auditSnapshots ?? []),
      row('auditSnapshots', 20, {
        actionId: idOf('moderationActions', 20),
        payload: { name: 'a skater’s pond' },
      }),
    ];
    const { outPath } = await seed(spec);
    const actions = (await tableRows(outPath, 'moderationActions')).map(
      (l) => parseRow(l, 'a')._id,
    );
    expect(actions).toEqual([A1, A5, A6, A8]);
    expect((await tableRows(outPath, 'auditSnapshots')).join('')).not.toContain('pond');
  });

  test('stops on references to rows that did not cross, listing every field and every unknown id in one run', async () => {
    const spec = fixture({
      // A reference the rulings treat never stops: these go with the dropped drawing.
      corpusTasks: [
        row('corpusTasks', 9, { kind: 'reason', waterBodyId: B1, pairedWaterBodyId: B3 }),
        row('corpusTasks', 10, { kind: 'reason', waterBodyId: B4, pairedWaterBodyId: B3 }),
      ],
      bodyGeoLinks: [row('bodyGeoLinks', 1, { waterBodyId: B1, neighborId: B3 })],
      bodyFeatures: [row('bodyFeatures', 9, { waterBodyId: B1, addedByUserId: U })],
      // An action id the rulings excuse only on the refresh is checked here: at the seed its action
      // crosses, unless it is about something else entirely.
      importRuns: [row('importRuns', 2, { campaignId: 'c1', markedFailed: { actionId: A2 } })],
      // One they give no treatment does: a watched site that is a skater's drawing.
      seasonWatchSettings: [
        row('seasonWatchSettings', 1, {
          sentinels: [{ waterBodyId: B3, name: 'x' }],
          pinned: [{ waterBodyId: B3, name: 'x' }],
        }),
      ],
    });
    const error = (await seed(spec).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Stop);
    expect(error.message).toBe(
      [
        "1 profile id(s) in crossing rows are neither the founder's nor one to re-point:",
        `  ${U}, admin (bodyFeatures.addedByUserId 1)`,
        "3 field(s) reference rows that didn't cross:",
        '  importRuns.markedFailed.actionId → moderationActions: 1: see below',
        `  seasonWatchSettings.pinned[].waterBodyId → waterBodies: 1: ${ON_A_DROPPED_ROW['seasonWatchSettings.pinned[].waterBodyId']?.onDev}; or pass --clean-references to census and seed, which takes the entry out of its list, counted, as a refresh does`,
        `  seasonWatchSettings.sentinels[].waterBodyId → waterBodies: 1: ${ON_A_DROPPED_ROW['seasonWatchSettings.sentinels[].waterBodyId']?.onDev}; or pass --clean-references to census and seed, which takes the entry out of its list, counted, as a refresh does`,
        AUDIT_DANGLING,
      ].join('\n'),
    );
  });

  test('every reference a refresh treats stops the seed, named with what to do; --clean-references treats it as a refresh does', async () => {
    const site = (id: string) => ({ waterBodyId: id, name: 'x' });
    const B6 = idOf('waterBodies', 6);
    const L1 = idOf('bodyLandmarks', 1);
    const L3 = idOf('bodyLandmarks', 3);
    const seasonRecord = {
      season: 'winter-2025',
      sentinels: [site(B3), site(B1)],
      opening: { sentinels: [site(B3)] },
      imageryNudgeSites: [site(B3)],
      winter: { frozen: [site(B3)] },
    };
    const spec = fixture({
      // A chain into the skater's drawing: B5 into B6, B6 into B3.
      bodyLandmarks: [
        row('bodyLandmarks', 1, { waterBodyId: B1, mergedIntoId: L3 }),
        row('bodyLandmarks', 3, { waterBodyId: B3 }),
      ],
      // One placed by the merged landmark (dropped only with it), one by the drawing's own.
      corpusPlaceNames: [
        row('corpusPlaceNames', 1, { status: 'placed', landmarkId: L1 }),
        row('corpusPlaceNames', 2, { status: 'placed', landmarkId: L3 }),
      ],
      rolloverDormantPages: [
        row('rolloverDormantPages', 1, {
          runId: idOf('importRuns', 2),
          entries: [{ waterBodyId: B3, name: 'x', states: [] }],
        }),
      ],
      seasonWatchSettings: [
        row('seasonWatchSettings', 1, { sentinels: [site(B3)], pinned: [site(B3)] }),
      ],
      imageryIngestSeasons: [row('imageryIngestSeasons', 1, seasonRecord)],
      imageryIngestSeasonsSuperseded: [
        row('imageryIngestSeasonsSuperseded', 1, {
          ...seasonRecord,
          emailQueue: [{ email: { sentinels: [site(B3)], sites: [site(B3)], frozen: [site(B3)] } }],
        }),
      ],
    });
    spec.waterBodies = [
      ...(spec.waterBodies ?? []),
      row('waterBodies', 5, { source: 'osm', dedupStatus: 'merged', mergedIntoId: B6 }),
      row('waterBodies', 6, { source: 'osm', dedupStatus: 'merged', mergedIntoId: B3 }),
    ];
    // A run whose parent, the summary backfill, doesn't cross.
    spec.importRuns = [
      ...(spec.importRuns ?? []),
      row('importRuns', 3, { campaignId: 'c3', parentRunId: idOf('importRuns', 1) }),
    ];
    const error = (await seed(spec).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Stop);
    const treated = Object.entries(ON_A_DROPPED_ROW).filter(([key, on]) => {
      // The live season's mail queue is a quiet condition: the seed stops on it before this.
      return on.at === 'refresh' && !key.startsWith('imageryIngestSeasons.emailQueue');
    });
    expect(treated).toHaveLength(18);
    for (const [key, on] of treated) {
      const line = error.message.split('\n').find((l) => l.startsWith(`  ${key} → `));
      // Each names its table and field, its count, and what to do: on dev, or the flag.
      expect(line, key).toMatch(/ → \w+: \d+: /);
      expect(line, key).toContain(on.onDev);
      expect(line, key).toContain(
        `or pass --clean-references to census and seed, which ${on.treat === 'drop' ? 'leaves the row on dev too' : 'takes the entry out of its list'}, counted, as a refresh does`,
      );
    }
    // Told to, the seed treats each as a refresh does, and counts it.
    const { report, outPath } = await seed(spec, options({ cleanReferences: true }));
    const ids = async (t: string) => (await tableRows(outPath, t)).map((l) => parseRow(l, t)._id);
    expect(await ids('waterBodies')).toEqual([B1, idOf('waterBodies', 2), B4]);
    expect(await ids('bodyLandmarks')).toEqual([]);
    expect(await ids('corpusPlaceNames')).toEqual([]);
    expect(await ids('importRuns')).toEqual([idOf('importRuns', 2)]);
    const [record] = (await tableRows(outPath, 'imageryIngestSeasonsSuperseded')).map((l) =>
      parseRow(l, 's'),
    );
    expect(record).toMatchObject({
      sentinels: [site(B1)],
      opening: { sentinels: [] },
      imageryNudgeSites: [],
      winter: { frozen: [] },
      emailQueue: [{ email: { sentinels: [], sites: [], frozen: [] } }],
    });
    expect(Object.fromEntries(report.referenceDrops)).toMatchObject({
      'waterBodies.mergedIntoId': 2,
      'bodyLandmarks.mergedIntoId': 1,
      'corpusPlaceNames.landmarkId': 2,
      'importRuns.parentRunId': 1,
    });
    expect(Object.fromEntries(report.referenceCleans)).toMatchObject({
      'rolloverDormantPages.entries[].waterBodyId': 1,
      'seasonWatchSettings.sentinels[].waterBodyId': 1,
      'seasonWatchSettings.pinned[].waterBodyId': 1,
      'imageryIngestSeasons.sentinels[].waterBodyId': 1,
      'imageryIngestSeasonsSuperseded.emailQueue[].email.frozen[].waterBodyId': 1,
    });
    expect(report.dangling.size).toBe(0);
    // The census takes the same flag and then finds nothing.
    const census = await runCensus(await writeSnapshot(path(), { rows: spec }), {
      founder: F,
      repoint: [S],
      cleanReferences: true,
    });
    expect(census.dangling.size).toBe(0);
  });

  test('a field the rulings give no treatment at all says a ruling is owed', () => {
    expect(danglingMessage(new Map([['putIns.lotId → parkingAreas', 2]]))).toEqual([
      `1 field(s) reference rows that didn't cross:\n  putIns.lotId → parkingAreas: 2: ${UNRULED_DANGLING}`,
    ]);
  });

  test('refuses a dev that was not quiet, naming every condition with its count in one stop', async () => {
    const spec = fixture({
      groupMail: [
        row('groupMail', 9, { groupId: G1, status: 'pending' }),
        row('groupMail', 10, { groupId: G1, status: 'pending' }),
      ],
      importRuns: [row('importRuns', 9, { campaignId: 'c', status: 'running' })],
      imageryAttempts: [
        row('imageryAttempts', 1, { verdict: 'cutting' }),
        row('imageryAttempts', 2, { verdict: 'settled' }),
      ],
      imageryIngestSeasons: [
        row('imageryIngestSeasons', 1, { emailQueue: [{ to: 'x' }] }),
        row('imageryIngestSeasons', 2, { emailQueue: [] }),
      ],
      bodyLibraryQueue: [row('bodyLibraryQueue', 1, { waterBodyId: B1 })],
      bodyGeoMarkQueue: [row('bodyGeoMarkQueue', 1, { waterBodyId: B1 })],
      corpusTaskJobRuns: [
        row('corpusTaskJobRuns', 1, { job: 'backfill', done: false, cursor: 'c' }),
        row('corpusTaskJobRuns', 2, { job: 'repair', done: true, cursor: null }),
      ],
    });
    spec.waterBodies = [
      ...(spec.waterBodies ?? []),
      row('waterBodies', 9, { source: 'osm', unmergeActionId: A5 }),
    ];
    const error = (await seed(spec).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Stop);
    const found: [string, number][] = [
      ['groupMail rows pending', 2],
      ['importRuns rows running', 1],
      ['imageryAttempts still cutting', 1],
      ['imagery seasons with mail queued (emailQueue not empty)', 1],
      ['bodyLibraryQueue rows (not drained)', 1],
      ['bodyGeoMarkQueue rows (not drained)', 1],
      ['corpusTaskJobRuns rows mid-phase (done false)', 1],
      ['water bodies locked by an unmerge (unmergeActionId set)', 1],
    ];
    expect(error.message).toBe(
      [
        "dev wasn't quiet when the snapshot was taken (§3.2); settle each, then take it again:",
        ...found.map(([what, n]) => `  ${what}: ${n}; ${settleQuiet(what)}`),
      ].join('\n'),
    );
    // Each says how to settle it.
    for (const [what] of found) expect(settleQuiet(what)).not.toBe('');
    expect(error.message).toContain('would go out again from production');
  });

  test('audit rows about any row the seed drops stay with it: pass tasks, place names, put-ins, runs', async () => {
    const CT2 = idOf('corpusTasks', 2); // a pattern task
    const CT3 = idOf('corpusTasks', 3); // a candidate task
    const PN1 = idOf('corpusPlaceNames', 1); // a place name on the dropped body B3
    const PI2 = idOf('putIns', 2); // a derived, visible put-in
    const RUN1 = idOf('importRuns', 1); // the summary backfill run, dropped by its transform
    const targets = [
      ['corpusTask', CT2],
      ['corpusTask', CT3],
      ['corpusPlaceName', PN1],
      ['putIn', PI2],
      ['importRun', RUN1],
    ] as const;
    const spec = fixture({
      corpusPlaceNames: [row('corpusPlaceNames', 1, { name: 'Mill Pond', waterBodyId: B3 })],
    });
    targets.forEach(([targetType, targetId], i) => {
      const action = idOf('moderationActions', 40 + i);
      spec.moderationActions.push(
        row('moderationActions', 40 + i, { targetType, targetId, action: 'restore', actorId: S }),
      );
      spec.auditSnapshots.push(
        row('auditSnapshots', 40 + i, { actionId: action, payload: { said: `gone ${i}` } }),
      );
      spec.auditBodyLinks.push(
        row('auditBodyLinks', 40 + i, { actionId: action, waterBodyId: B1, actor: S }),
      );
    });
    const { outPath } = await seed(spec);
    const ids = async (t: string) => (await tableRows(outPath, t)).map((l) => parseRow(l, t)._id);
    expect(await ids('moderationActions')).toEqual([A1, A5, A6, A8]);
    expect((await tableRows(outPath, 'auditSnapshots')).join('')).not.toContain('gone');
    expect(await ids('auditBodyLinks')).toEqual([
      idOf('auditBodyLinks', 1),
      idOf('auditBodyLinks', 3),
    ]);
    expect(await ids('corpusPlaceNames')).toEqual([]);
  });

  describe('a chunked audit snapshot', () => {
    // Eight seed and census passes over full fixtures, so each case is its own test: together they
    // ran past the 20 s budget on CI's shared runner.
    const text = JSON.stringify({
      before: { decidedByUserId: S, by: F, note: 'x'.repeat(40) },
      after: { hiddenBy: idOf('profiles', 5) },
    });
    const parts = (cuts: number[], keep = cuts.length + 1, action = A1, from0 = 50) => {
      const edges = [0, ...cuts, text.length];
      return edges.slice(0, -1).flatMap((from, i) =>
        i < keep
          ? [
              row('auditSnapshots', from0 + i, {
                actionId: action,
                part: i,
                payload: { chunk: text.slice(from, edges[i + 1]), of: edges.length - 1 },
              }),
            ]
          : [],
      );
    };
    const chunksOf = async (zip: string) =>
      (await tableRows(zip, 'auditSnapshots')).map(
        (l) => (parseRow(l, 'a').payload as { chunk: string }).chunk,
      );
    const s = text.indexOf(S);
    const f = text.indexOf(F);
    const u = text.indexOf(idOf('profiles', 5));
    const known = { repoint: [S, idOf('profiles', 5)] };
    // A cut through a re-pointed id, one through the founder's, and one right after an id's opening
    // quote: re-pointed whole, each part keeping its length.
    test.each([
      ['through a re-pointed id', [s + 3]],
      ['through the founder’s id', [f + 5]],
      ['right after an id’s opening quote', [s]],
      ['in three places', [s + 3, f + 5, u + 2]],
    ])('is re-pointed whole, across a cut %s', async (_, cuts) => {
      const { report, outPath } = await seed(
        fixture({ auditSnapshots: parts(cuts) }),
        options(known),
      );
      const written = await chunksOf(outPath);
      expect(written.map((c) => c.length)).toEqual(
        [...cuts, text.length].map((e, i, all) => e - (i === 0 ? 0 : (all[i - 1] as number))),
      );
      expect(JSON.parse(written.join(''))).toEqual({
        before: { decidedByUserId: F, by: F, note: 'x'.repeat(40) },
        after: { hiddenBy: F },
      });
      expect(report.chunked.splitRepointed).toBe(
        cuts.filter((c) => c === s || c === s + 3 || c === u + 2).length,
      );
    });

    test('with an id cut across two parts that the founder hasn’t decided is reported, not refused', async () => {
      const census = await runCensus(
        await writeSnapshot(path(), { rows: fixture({ auditSnapshots: parts([u + 2]) }) }),
        { founder: F, repoint: [S] },
      );
      expect(census.unknownProfiles.has(idOf('profiles', 5))).toBe(true);
      expect(census.chunked).toEqual({ incomplete: 0, leftOnDev: 0, splitRepointed: 0 });
    });

    test('missing a part is a finding', async () => {
      // A part missing: a census finding, a stop for the seed, and a way through that leaves the parts
      // on dev, counted, and carries the action and its links, so the decisions naming it stay whole.
      const gappy = () => {
        const spec = fixture({ auditSnapshots: parts([s + 3], 1) });
        spec.auditBodyLinks.push(
          row('auditBodyLinks', 60, { actionId: A1, waterBodyId: B1, actor: S }),
        );
        return spec;
      };
      const found = await runCensus(await writeSnapshot(path(), { rows: gappy() }), {
        founder: F,
        repoint: [S],
      });
      expect(found.chunked).toEqual({ incomplete: 1, leftOnDev: 0, splitRepointed: 0 });
      expect(seedFindings(found)).toBeGreaterThan(0);
      expect(formatCensus(found, F, [S])).toContain(incompleteAuditMessage(found));
      await expect(seed(gappy())).rejects.toThrow(incompleteAuditMessage(found));
      const through = await seed(gappy(), options({ leaveIncompleteAudit: true }));
      expect(through.report.chunked).toEqual({ incomplete: 1, leftOnDev: 1, splitRepointed: 0 });
      const ids = async (t: string) =>
        (await tableRows(through.outPath, t)).map((l) => parseRow(l, t)._id);
      expect(await ids('moderationActions')).toContain(A1);
      expect(await ids('auditSnapshots')).not.toContain(idOf('auditSnapshots', 50));
      expect(await ids('auditBodyLinks')).toContain(idOf('auditBodyLinks', 60));
      expect(formatSeed(through.report)).toContain(
        'chunked audit snapshots: 0 profile id(s) re-pointed across a cut; 1 missing a part (1 left on dev with --leave-incomplete-audit, their actions carried)',
      );
    });
  });

  test('takes the dropped drawings’ rows out of the library’s counts', async () => {
    type Rows = Parameters<typeof removedCountDeltas>[0] extends Iterable<infer R> ? R : never;
    const b1 = [libraryRow(1, B1, '*', 'lake'), libraryRow(2, B1, 'VT', 'lake')];
    const b3 = [libraryRow(3, B3, '*', 'reservoir'), libraryRow(4, B3, 'VT', 'reservoir')];
    const total = new Map<string, number>();
    for (const rows of [b1, b3]) {
      for (const [address, d] of removedCountDeltas([rows as unknown as Rows]))
        total.set(address, (total.get(address) ?? 0) - d);
    }
    const counts = [...total].map(([address, count], i) => {
      const [lane, scope, key] = address.split('\u0001');
      return row('bodyLibraryCounts', i + 1, { lane, scope, key, count: float(`${count}.0`) });
    });
    // A count no dropped body touched stays as written.
    counts.push(
      row('bodyLibraryCounts', 99, { lane: 'catalog', scope: 'NH', key: 'k', count: float('7.0') }),
    );
    const { outPath, report } = await seed(
      fixture({ bodyLibraryRows: [...b1, ...b3], bodyLibraryCounts: counts }),
    );
    const left = new Map<string, string>();
    for (const l of await tableRows(outPath, 'bodyLibraryCounts')) {
      const r = parseRow(l, 'c');
      left.set(countAddressOf(r as { lane: string; scope: string; key: string }), l);
    }
    const onlyB1 = new Map(
      [...removedCountDeltas([b1 as unknown as Rows])].map(([a, d]) => [a, -d] as const),
    );
    for (const [address, n] of onlyB1) expect(left.get(address)).toContain(`"count":${n}.0`);
    expect(left.get('catalog\u0001NH\u0001k')).toContain('"count":7.0');
    expect(left.size).toBe(onlyB1.size + 1);
    // Every count the dropped drawing touched: moved, or dropped where only it was counted.
    const touched = removedCountDeltas([b3 as unknown as Rows]).size;
    expect(report.libraryCountsAdjusted).toBe(touched);
    expect(formatSeed(report)).toContain(
      `library counts adjusted for the dropped bodies: ${touched}`,
    );
    expect(await tableRows(outPath, 'bodyLibraryRows')).toHaveLength(2);
  });

  test('refuses a founder who is not an admin, and a re-point that is not other staff', async () => {
    await expect(seed(fixture(), options({ founder: K }))).rejects.toThrow('founder');
    await expect(seed(fixture(), options({ founder: Z }))).rejects.toThrow('founder');
    const error = (await seed(fixture(), options({ repoint: [S, K] })).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toBe('re-point 2 (as given) isn’t another staff profile in the snapshot');
    await expect(seed(fixture(), options({ repoint: [S, S] }))).rejects.toThrow(
      're-point 2 (as given) repeats re-point 1',
    );
    await expect(seed(fixture(), options({ repoint: [F] }))).rejects.toThrow('re-point');
    await expect(seed(fixture(), options({ repoint: [idOf('profiles', 99)] }))).rejects.toThrow(
      're-point',
    );
  });

  test('re-points the founder’s own Clerk subject when it is given', async () => {
    const { outPath } = await seed(fixture(), options({ founderClerkUserId: 'user_prod' }));
    expect((await tableRows(outPath, 'profiles'))[0]).toContain('"clerkUserId":"user_prod"');
  });

  test('stops when the target uses a table’s number for another table', async () => {
    const target = new Map([['someOtherTable', NUMBERS.get('profiles') as number]]);
    await expect(seed(fixture(), options({ target }))).rejects.toThrow(
      'profiles would take number 10',
    );
    // The same name with the same number is fine.
    const same = new Map([['profiles', NUMBERS.get('profiles') as number]]);
    await expect(seed(fixture(), options({ target: same }))).resolves.toBeTruthy();
  });

  test('stops on a table the schema lacks or a schema table the snapshot lacks', async () => {
    const orphan = await writeSnapshot(path(), {
      tables: [...SCHEMA_TABLES, 'follows'],
      numbers: new Map([...NUMBERS, ['follows', 20_000]]),
    });
    await expect(runSeed(orphan, options(), null)).rejects.toThrow(
      "the snapshot holds tables the schema doesn't: follows. Your checkout may be older than dev: pull main first",
    );
    const missing = await writeSnapshot(path(), {
      tables: SCHEMA_TABLES.filter((t) => t !== 'regionStats'),
    });
    await expect(runSeed(missing, options(), null)).rejects.toThrow(
      'the snapshot lacks schema tables: regionStats. Your checkout may be newer than dev: check out the commit dev runs. A dev deploy is announced before it happens, never made to fix this',
    );
  });

  test('a row that is not JSON stops without repeating it', async () => {
    const spec = fixture({ regionStats: ['{"name":"Jane'] });
    const error = await seed(spec).catch((e: unknown) => e);
    expect((error as Error).message).toBe("regionStats: a line isn't valid JSON");
  });
});

describe('drawings left on dev', () => {
  const drawn = () => {
    const spec = fixture();
    spec.waterBodies = [
      ...(spec.waterBodies ?? []),
      row('waterBodies', 10, { source: 'user', createdByUserId: U }),
      row('waterBodies', 11, { source: 'user', createdByUserId: U }),
      row('waterBodies', 12, { source: 'user', createdByUserId: Z }),
      row('waterBodies', 13, { source: 'user', createdByUserId: idOf('profiles', 99) }),
    ];
    return spec;
  };

  test('are counted by the drawer’s role; staff who aren’t carried stop the seed and fail the census', async () => {
    const snapshot = await writeSnapshot(path(), { rows: drawn() });
    const report = await runCensus(snapshot, { founder: F, repoint: [S] });
    expect([...report.droppedByRole].sort()).toEqual([
      ['absent', 1],
      ['admin', 2],
      ['member', 1],
      ['seed', 1],
    ]);
    expect(report.staffDrawings).toEqual({ drawings: 2, people: 1 });
    const lines = formatCensus(report, F, [S]);
    expect(lines).toContain(
      "drawings left on dev, by the drawer's role there: absent 1, admin 2, member 1, seed 1",
    );
    expect(lines).toContain(staffDrawingsMessage(report));
    expect(lines.join('\n')).not.toContain(U);
    expect(lines.at(-1)).toMatch(/1 uncarried staff drawer\(s\)$/);

    const error = (await seed(drawn()).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Stop);
    expect(error.message).toBe(staffDrawingsMessage(report));
    expect(error.message).toContain('--repoint');
    expect(error.message).toContain('--leave-staff-drawings');
  });

  test('carried, or accepted as lost, they no longer stop it', async () => {
    const carried = await runCensus(await writeSnapshot(path(), { rows: drawn() }), {
      founder: F,
      repoint: [S, U],
    });
    expect(carried.staffDrawings).toEqual({ drawings: 0, people: 0 });
    const left = await seed(drawn(), options({ leaveStaffDrawings: true }));
    expect(left.report.staffDrawingsLeft).toBe(true);
    expect(formatSeed(left.report)).toContain(
      "drawings left on dev, by the drawer's role there: absent 1, admin 2, member 1, seed 1",
    );
    const census = await runCensus(await writeSnapshot(path(), { rows: drawn() }), {
      founder: F,
      repoint: [S],
      leaveStaffDrawings: true,
    });
    expect(formatCensus(census, F, [S])).toContain(
      'accepted as lost (--leave-staff-drawings): 2 drawing(s) by uncarried staff',
    );
  });
});

describe('the census', () => {
  test('groups every crossing profile reference by profile, and names only the unknown', async () => {
    const spec = fixture({
      seasonWatchSettings: [
        row('seasonWatchSettings', 1, { sentinels: [{ waterBodyId: B3, name: 'x' }], pinned: [] }),
      ],
    });
    spec.bodyFeatures = [row('bodyFeatures', 9, { waterBodyId: B1, addedByUserId: U })];
    spec.groupMail = [row('groupMail', 9, { groupId: G1, status: 'pending' })];
    const snapshot = await writeSnapshot(path(), { rows: spec });
    const report = await runCensus(snapshot, { founder: F, repoint: [S] });
    const lines = formatCensus(report, F, [S]);
    const text = lines.join('\n');
    expect(lines[0]).toMatch(/^the founder: \d+ reference\(s\)$/);
    expect(text).toContain('re-point 1 (as given)');
    expect(text).toContain(`${U}, admin on dev: the founder's call: 1 reference(s)`);
    expect(text).toContain(
      'dangling after the filter: seasonWatchSettings.sentinels[].waterBodyId → waterBodies: 1',
    );
    expect(text).toContain(
      `not quiet (§3.2): groupMail rows pending: 1; ${settleQuiet('groupMail rows pending')}`,
    );
    expect(text).not.toContain(F);
    expect(text).not.toContain(S);
    expect(lines.at(-1)).toBe(
      'census: 1 unknown profile id(s), 1 dangling field(s), 1 condition(s) not quiet, 0 uncarried staff drawer(s)',
    );

    const clean = await runCensus(await writeSnapshot(path(), { rows: fixture() }), {
      founder: F,
      repoint: [S],
    });
    expect(formatCensus(clean, F, [S]).at(-1)).toBe(
      'census clean: the seed would run with these ids',
    );
    const none = await runCensus(
      await writeSnapshot(path(), { rows: { profiles: fixture().profiles } }),
      {
        founder: F,
        repoint: [],
      },
    );
    // The founder's own row loses the one profile field it holds to the scrub.
    expect(formatCensus(none, F, [])[0]).toBe('no profile reference in a crossing row');
  });
});

describe('the re-point walk (property)', () => {
  const profilesNumber = NUMBERS.get('profiles') as number;
  const staff = [S, U, idOf('profiles', 6), idOf('profiles', 7)];
  const others = [K, Z, idOf('reports', 1), idOf('waterBodies', 1), 'machine', 'free text'];
  const anyId = fc.constantFrom(F, ...staff, ...others);
  // An `any` value: nested objects, arrays, keys that may be ids, numbers and ids.
  const anyValue = fc.letrec((tie) => ({
    value: fc.oneof(
      { depthSize: 'small' },
      anyId,
      fc.integer(),
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(fc.oneof(anyId, fc.string({ maxLength: 3 })), tie('value'), { maxKeys: 3 }),
    ),
  })).value;

  test('after the walk no id to re-point is left anywhere, and nothing else changed', () => {
    fc.assert(
      fc.property(
        fc.subarray(staff, { minLength: 0 }),
        fc.record({ a: anyId, list: fc.array(fc.record({ b: anyId })), meta: anyValue }),
        (repoint, data) => {
          const row: Record<string, unknown> = structuredClone(data);
          const seen: string[] = [];
          const ctx = { founder: F, repoint: new Set(repoint) };
          const plan = { profileFields: ['a', 'list[].b'], anyFields: ['meta'] };
          const would = repointRow(row, plan, 't', profilesNumber, ctx, () => undefined, false);
          expect(row).toEqual(data); // a dry run changes nothing
          const did = repointRow(
            row,
            plan,
            't',
            profilesNumber,
            ctx,
            (_f, _id, kind) => seen.push(kind),
            true,
          );
          expect(did).toBe(would);
          const text = JSON.stringify(row);
          for (const id of repoint) expect(text).not.toContain(id);
          // Undo the re-point on the original: every other string is where it was.
          const strip = (s: string) => (repoint.includes(s) ? F : s);
          const expected = JSON.parse(
            JSON.stringify(data, (_k, v) => {
              if (typeof v === 'string') return strip(v);
              if (v && typeof v === 'object' && !Array.isArray(v)) {
                return Object.fromEntries(Object.entries(v).map(([k, x]) => [strip(k), x]));
              }
              return v;
            }),
          );
          expect(row).toEqual(expected);
          // Every profile id reached was classified, and only profile ids were.
          const unknown = seen.filter((k) => k === 'unknown').length;
          const staffLeft = staff.filter((s) => !repoint.includes(s));
          if (
            !staffLeft.some((s) => JSON.stringify(data).includes(s)) &&
            !JSON.stringify(data).includes(K) &&
            !JSON.stringify(data).includes(Z)
          ) {
            expect(unknown).toBe(0);
          }
        },
      ),
    );
  });

  test('a string that is not a profile id is never touched', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const row: Record<string, unknown> = { a: s, meta: { [s]: s } };
        repointRow(
          row,
          { profileFields: ['a'], anyFields: ['meta'] },
          't',
          profilesNumber,
          { founder: F, repoint: new Set([S]) },
          () => undefined,
          true,
        );
        return s === S || (row.a === s && (row.meta as Record<string, unknown>)[s] === s);
      }),
    );
  });
});

describe('the reference closure (property)', () => {
  /** Every id-shaped string anywhere in a value, keys included. */
  function idsIn(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') {
      if (tableNumberOf(value) !== null) out.push(value);
    } else if (Array.isArray(value)) {
      for (const v of value) idsIn(v, out);
    } else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        idsIn(k, out);
        idsIn(v, out);
      }
    }
    return out;
  }

  test('whatever skaters drew and whatever the audit trail is about, nothing that crosses names a row that did not', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            drawnBy: fc.constantFrom(null, F, S, K),
            bays: fc.nat(2),
            putIns: fc.array(fc.constantFrom('osm', 'derived', 'hidden'), { maxLength: 2 }),
            features: fc.nat(2),
            placeName: fc.boolean(),
            tasks: fc.array(fc.constantFrom('reason', 'pattern', 'candidate'), { maxLength: 2 }),
            refs: drawnReferences,
            // An audit row about this body whose snapshot copies another.
            mentions: fc.option(fc.nat(7), { nil: null }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (bodies) => {
          const spec = fixture();
          // The fixture's own bodies stay (its audit rows are about them); the rest is generated.
          for (const t of [
            'waterBodySubAreas',
            'putIns',
            'bodyFeatures',
            'corpusTasks',
            'corpusPlaceNames',
            'auditBodyLinks',
            'bodyGeoLinks',
            'bodyGeoFacts',
          ])
            spec[t as keyof typeof spec] = [];
          const rows = spec as unknown as Record<string, Record<string, unknown>[]>;
          let k = 100;
          const bays: string[] = [];
          // Each row an audit row can be about gets one, with its body link and its snapshot.
          const audited = (
            targetType: string,
            targetId: string,
            body: string,
            more: Record<string, unknown> = {},
          ) => {
            const n = ++k;
            const action = idOf('moderationActions', n);
            rows.moderationActions?.push(
              row('moderationActions', n, { targetType, targetId, action: 'restore', actorId: S }),
            );
            rows.auditBodyLinks?.push(
              row('auditBodyLinks', n, { actionId: action, waterBodyId: body, actor: S }),
            );
            rows.auditSnapshots?.push(
              row('auditSnapshots', n, {
                actionId: action,
                payload: { about: targetId, by: S, ...more },
              }),
            );
          };
          const add = (table: string, targetType: string, body: string, fields: object) => {
            const n = ++k;
            rows[table]?.push(row(table, n, fields as Record<string, unknown>));
            audited(targetType, idOf(table, n), body);
            return idOf(table, n);
          };
          const bodyIds = bodies.map((_, i) => idOf('waterBodies', 100 + i));
          bodies.forEach((b, i) => {
            const body = idOf('waterBodies', 100 + i);
            const about = referencesAbout(bodyIds, i, b.refs, 1000 + i * 10);
            rows.waterBodies?.push(
              row('waterBodies', 100 + i, {
                ...(b.drawnBy ? { source: 'user', createdByUserId: b.drawnBy } : { source: 'osm' }),
                ...about.body,
              }),
            );
            // The mark queue is drained before a snapshot (the seed refuses one that isn't).
            for (const [t, r] of Object.entries(about.rows)) {
              if (t !== 'bodyGeoMarkQueue') rows[t]?.push(...r);
            }
            audited('waterbody', body, body);
            if (b.mentions !== null) {
              const other = bodyIds[b.mentions % bodyIds.length] as string;
              audited('waterbody', body, body, { other, otherName: 'A copied name' });
            }
            for (let j = 0; j < b.bays; j++) {
              bays.push(
                add('waterBodySubAreas', 'waterBodySubArea', body, {
                  waterBodyId: body,
                  createdByUserId: F,
                }),
              );
            }
            b.putIns.forEach((kind, j) => {
              // A put-in may name any bay, even another body's.
              const bay = bays[(k + j) % Math.max(bays.length, 1)];
              add('putIns', 'putIn', body, {
                waterBodyId: body,
                source: kind === 'osm' ? 'osm' : 'derived',
                status: kind === 'hidden' ? 'hidden' : 'visible',
                ...(kind === 'osm' ? {} : { originReportId: idOf('reports', 1) }),
                ...(bay ? { subAreaId: bay } : {}),
              });
            });
            for (let j = 0; j < b.features; j++) {
              add('bodyFeatures', 'bodyFeature', body, { waterBodyId: body, addedByUserId: F });
            }
            if (b.placeName) {
              add('corpusPlaceNames', 'corpusPlaceName', body, {
                name: `Pond ${i}`,
                waterBodyId: body,
              });
            }
            for (const kind of b.tasks)
              add('corpusTasks', 'corpusTask', body, { kind, waterBodyId: body });
          });
          rows.corpusTaskCounts = taskCountRows(
            rows.corpusTasks ?? [],
            rows.corpusPlaceNames ?? [],
          );
          const { outPath } = await seed(spec, options());
          const out = await openSnapshot(outPath);
          const present = new Set<string>();
          const written: Record<string, unknown>[] = [];
          for (const t of out.tables) {
            for await (const l of rowsOf(out, t.name)) {
              const r = parseRow(l, t.name);
              present.add(r._id as string);
              written.push(r);
            }
          }
          // Every id anywhere in a crossing row, an audit row's string target included, names a row
          // that crossed; and no skater is named anywhere.
          for (const r of written) {
            for (const id of idsIn(r)) expect(present.has(id), `${id} in ${r._id}`).toBe(true);
            expect(JSON.stringify(r)).not.toContain(K);
          }
          // Each Corpus queue count is the tally of the open tasks and place names that crossed.
          const tally = new Map<string, number>();
          for (const t of TASK_COUNTED_TABLES) {
            for await (const l of rowsOf(out, t)) {
              for (const key of taskCountKeysOf(t, parseRow(l, t) as never)) {
                tally.set(key, (tally.get(key) ?? 0) + 1);
              }
            }
          }
          for await (const l of rowsOf(out, 'corpusTaskCounts')) {
            const c = parseRow(l, 'c');
            expect(c.count, c.key as string).toBe(tally.get(c.key as string) ?? 0);
          }
          // A skater's drawing never crosses; staff and catalog bodies always do (the fixture's own
          // three of four among them).
          const kept = bodies.filter((b) => b.drawnBy !== K).length + 3;
          let bodiesOut = 0;
          for await (const _ of rowsOf(out, 'waterBodies')) bodiesOut++;
          expect(bodiesOut).toBe(kept);
        },
      ),
      { numRuns: 12 },
    );
  }, 90_000);
});

describe('seed tables', () => {
  test('every crossing table’s ids carry its own number', async () => {
    const { outPath } = await seed();
    const out = await openSnapshot(outPath);
    for (const t of SCHEMA_TABLES.filter((x) => SEED_TABLES.has(x))) {
      for await (const l of rowsOf(out, t)) {
        expect(tableNumberOf(parseRow(l, t)._id as string)).toBe(NUMBERS.get(t));
      }
    }
  });
});
