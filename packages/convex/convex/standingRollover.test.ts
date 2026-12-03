/**
 * **The standing walk's record** (B01-8h-2, provisional D421–D423, D428): the July pass and a dry run
 * as `standing.runStandingRollover` walks them — its counts, its going-dormant list kept whole in
 * pages, its beat, the dry run's walk over the Bodies library's active lane, and what a dry run may
 * write (its record, and nothing else).
 */

import {
  DORMANT_PAGE_ENTRIES,
  RETENTION_REASONS,
  type RetentionReason,
  STANDING_BEAT_MS,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DOC_MAX, ReadBudget } from './lib/readBudget';
import * as libStanding from './lib/standing';
import schema from './schema';
import {
  ROLLOVER_BODY_ITEM,
  ROLLOVER_PAGE_CEILING,
  rolloverPageSize,
  walkCounts,
  walkSourceOf,
} from './standing';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

/** The season the walks roll into; its retention window starts at the '26/'27 season. */
const SEASON = 2029;
const CUTOFF = seasonStartMs(SEASON - 3);

const POLYGON: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ],
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** What keeps a seeded body active at the rollover, if anything. */
type Keep = RetentionReason | 'none';

/** A listed body, active unless `over` says otherwise. */
async function seedBody(
  t: T,
  name: string,
  areaSqM: number | undefined,
  over: Partial<Doc<'waterBodies'>> = {},
): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: POLYGON,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      states: ['VT', 'NH'],
      createdAt: Date.now(),
      ...(areaSqM !== undefined ? { surfaceAreaSqM: areaSqM } : {}),
      ...over,
    }),
  );
}

let skaterId: Id<'profiles'> | undefined;

async function skater(t: T): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'skater',
      displayName: 'skater',
      username: 'skater',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
        activityDetected: true,
        bountyRequest: true,
        hazardConfirmation: true,
        bountyAnswered: true,
        reportRated: true,
        reportCommented: true,
        contentFlagResolved: true,
        favoriteReport: true,
        nearbyReportDigest: false,
        greatReportNearby: false,
        moderatorDecision: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    } as unknown as Doc<'profiles'>),
  );
}

/** Give a body what keeps it active (one reason each), directly, as the evidence rows store it. */
async function keep(t: T, id: Id<'waterBodies'>, why: Keep): Promise<void> {
  if (why === 'none') return;
  if (why === 'curated') {
    await t.run((ctx) => ctx.db.patch(id, { curatedBoost: 0.3 }));
    return;
  }
  skaterId ??= await skater(t);
  const userId = skaterId;
  await t.run(async (ctx) => {
    if (why === 'activity') {
      await ctx.db.insert('reports', {
        authorId: userId,
        waterBodyId: id,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: CUTOFF + 1,
        reportTime: CUTOFF + 1,
        source: 'native',
        iceTypes: [],
        surfaceTags: [],
        moderationStatus: 'visible',
        photoIds: [],
        hazardIdsCreated: [],
        createdAt: CUTOFF + 1,
        updatedAt: CUTOFF + 1,
      } as unknown as Doc<'reports'>);
    } else if (why === 'favorited') {
      await ctx.db.insert('waterBodyFavorites', {
        userId,
        waterBodyId: id,
        createdAt: Date.now(),
      } as unknown as Doc<'waterBodyFavorites'>);
    } else {
      await ctx.db.insert('putIns', {
        waterBodyId: id,
        coord: { lat: 0.2, lng: 0.2 },
        source: 'official',
        status: 'visible',
        createdAt: Date.now(),
      });
    }
  });
}

/** Every body's Bodies library rows, refreshed now (what a dry run walks). */
async function refreshLibrary(t: T): Promise<void> {
  const ids = await t.run(async (ctx) =>
    (await ctx.db.query('waterBodies').collect()).map((b) => b._id),
  );
  for (const waterBodyId of ids) await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId });
}

const runsOf = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('importRuns').collect()).filter((r) => r.kind === 'standing_rollover'),
  );

/** A run's going-dormant pages, in page order. */
const pagesOf = (t: T, runId: Id<'importRuns'>) =>
  t.run(async (ctx) =>
    (await ctx.db.query('rolloverDormantPages').collect())
      .filter((p) => p.runId === runId)
      .sort((a, b) => a.page - b.page),
  );

const dormantNow = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('waterBodies').collect())
      .filter((b) => b.dormant?.reason === 'inactive')
      .map((b) => b._id as string)
      .sort(),
  );

/** Sorted largest first, an unknown area last. */
function largestFirst(areas: readonly (number | null)[]): boolean {
  for (let i = 1; i < areas.length; i++) {
    const a = areas[i - 1] ?? -1;
    const b = areas[i] ?? -1;
    if (b > a) return false;
  }
  return true;
}

describe('the July pass (the corpus by id)', () => {
  test('its counts, and its going-dormant pages hold exactly the bodies it made dormant', async () => {
    const t = harness();
    const plan: [string, number | undefined, Keep][] = [
      ['Idle One', 5_000, 'none'],
      ['Idle Two', 900_000, 'none'],
      ['Idle Three', undefined, 'none'],
      ['Idle Four', 42_000, 'none'],
      ['Used', 10_000, 'activity'],
      ['Boosted', 20_000, 'curated'],
      ['Loved', 30_000, 'favorited'],
      ['Launch', 40_000, 'put_in'],
    ];
    const ids = new Map<string, Id<'waterBodies'>>();
    for (const [name, area, why] of plan) {
      const id = await seedBody(t, name, area);
      ids.set(name, id);
      await keep(t, id, why);
    }
    // Not active: a moderator's shelf and a removal. Read, never decided.
    await seedBody(t, 'Shelved', 7_000, { dormant: { since: 1, reason: 'moderator' } });
    await seedBody(t, 'Removed', 8_000, { removedAt: 1, removalReason: 'other' } as never);
    // One whose demotion throws: it fails alone and stays active.
    const poison = await seedBody(t, 'Poison', 60_000);
    // A library row for one of them, so its entry says what it has.
    await t.mutation(internal.bodyLibrary.refreshOne, {
      waterBodyId: ids.get('Idle Two') as never,
    });
    const real = libStanding.demoteBody;
    vi.spyOn(libStanding, 'demoteBody').mockImplementation(async (ctx, body, d, o) => {
      if (body._id === poison) throw new Error('poison');
      return real(ctx, body, d, o);
    });

    const result = await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      apply: true,
    });
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    expect(run.status).toBe('succeeded');
    const retainedBy = { activity: 1, curated: 1, favorited: 1, put_in: 1 };
    expect(new Map(run.counts.map((c) => [c.name, c.value]))).toEqual(
      new Map([
        ['pages', result.pages],
        ['scanned', 11],
        ['active', 9],
        ['demoted', 4],
        ['retained', 4],
        ['failed', 1],
        ['dormantPages', 1],
        ...RETENTION_REASONS.map((r) => [`retainedBy.${r}`, retainedBy[r]] as [string, number]),
      ]),
    );
    expect(result.pages).toBe(Math.ceil(11 / 3));

    const pages = await pagesOf(t, run._id);
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page).toMatchObject({ page: 0, season: SEASON, applied: true, order: 'walk' });
    const entries = page?.entries ?? [];
    expect(entries.length).toBeLessThanOrEqual(DORMANT_PAGE_ENTRIES);
    expect(entries.map((e) => e.waterBodyId as string).sort()).toEqual(await dormantNow(t));
    expect(largestFirst(entries.map((e) => e.areaSqM))).toBe(true);
    // A place, as the list keeps it: name, states, area, and what it has from its library row.
    const two = entries.find((e) => e.name === 'Idle Two');
    expect(two).toMatchObject({ states: ['VT', 'NH'], areaSqM: 900_000 });
    expect(two?.completeHave).toEqual(expect.any(Number));
    expect(two?.completeOf).toEqual(expect.any(Number));
    expect(entries.find((e) => e.name === 'Idle Three')).toMatchObject({
      areaSqM: null,
      completeHave: null,
      completeOf: null,
    });
  });

  test(`a walk past ${DORMANT_PAGE_ENTRIES} entries across continuations: pages numbered without a gap, args carrying a count`, async () => {
    vi.useFakeTimers();
    const t = harness();
    const n = DORMANT_PAGE_ENTRIES + 5;
    await t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('waterBodies', {
          name: `Pond ${i}`,
          searchText: `Pond ${i}`,
          type: 'lakePond' as const,
          source: 'osm' as const,
          polygon: POLYGON,
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.5, lng: 0.5 },
          dedupStatus: 'clean' as const,
          surfaceAreaSqM: 1_000 + i,
          createdAt: Date.now(),
        });
      }
    });
    // One call walks 168 pages of three (504 bodies): its buffer passes 500 inside the call.
    const first = await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      apply: true,
      pagesPerCall: 168,
    });
    expect(first).toMatchObject({ continued: true, pages: 168, dormantPages: 2 });
    // The continuation carries counts and a page count — never an entry.
    const pending = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const cont = pending
      .filter((s) => s.name.includes('runStandingRollover') && s.state.kind === 'pending')
      .map((s) => (s.args[0] as { cont: Record<string, unknown> }).cont);
    expect(cont).toHaveLength(1);
    expect(Object.keys(cont[0] ?? {}).sort()).toEqual(
      [
        'cursor',
        'demoted',
        'dormantPages',
        'failed',
        'pages',
        'retained',
        'retainedBy',
        'runId',
        'scanned',
      ].sort(),
    );
    expect(cont[0]).toMatchObject({ dormantPages: 2, demoted: 504, pages: 168 });
    // Before continuing it beat, with the counts it carries on with.
    const [mid] = await runsOf(t);
    expect(mid?.counts).toEqual(expect.arrayContaining([{ name: 'pages', value: 168 }]));
    expect(mid?.counts).toEqual(expect.arrayContaining([{ name: 'dormantPages', value: 2 }]));

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    expect(run.status).toBe('succeeded');
    const pages = await pagesOf(t, run._id);
    expect(pages.map((p) => p.page)).toEqual(pages.map((_, i) => i));
    expect(pages.length).toBe(3);
    expect(pages[0]?.entries).toHaveLength(DORMANT_PAGE_ENTRIES);
    const listed = pages.flatMap((p) => p.entries.map((e) => e.waterBodyId as string));
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.sort()).toEqual(await dormantNow(t));
    expect(listed).toHaveLength(n);
    expect(run.counts).toEqual(expect.arrayContaining([{ name: 'dormantPages', value: 3 }]));
  }, 300_000);
});

describe('the beat (provisional D423)', () => {
  test('once a minute by the clock and at a continuation, never once a page', async () => {
    const T0 = Date.UTC(2029, 0, 10, 12);
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    for (let i = 0; i < 9; i++) await seedBody(t, `Pond ${i}`, 1_000 * (i + 1));
    // Each body's decision takes 20 seconds of the walk's clock, and notes the run's last beat as it
    // starts — so what each page saw is the beat history.
    const seen: { at: number; progressAt: number; pages: number | undefined }[] = [];
    const real = libStanding.lastActivityAt;
    vi.spyOn(libStanding, 'lastActivityAt').mockImplementation(async (ctx, id) => {
      const run = await ctx.db.query('importRuns').first();
      seen.push({
        at: Date.now(),
        progressAt: run?.progressAt ?? -1,
        pages: run?.counts.find((c) => c.name === 'pages')?.value,
      });
      vi.setSystemTime(Date.now() + 20_000);
      return real(ctx, id);
    });
    await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      apply: true,
      batchSize: 1,
    });
    expect(seen).toHaveLength(9);
    // The start's own beat for the first three pages; one a minute on; one a minute after that.
    const beats = [...new Set(seen.map((s) => s.progressAt))];
    expect(beats).toHaveLength(3);
    expect(seen.map((s) => beats.indexOf(s.progressAt))).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    for (let i = 1; i < beats.length; i++) {
      const gap = (beats[i] ?? 0) - (beats[i - 1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(STANDING_BEAT_MS);
      expect(gap).toBeLessThan(STANDING_BEAT_MS + 20_000);
    }
    expect((beats[0] ?? 0) - T0).toBeLessThan(1_000);
    // A beat carries the walk's counts so far.
    expect(seen.map((s) => s.pages)).toEqual([undefined, undefined, undefined, 3, 3, 3, 6, 6, 6]);
  });

  test('a continuation beats before it hands on, whatever the clock', async () => {
    vi.useFakeTimers({ now: Date.UTC(2029, 0, 10, 12) });
    const t = harness();
    for (let i = 0; i < 4; i++) await seedBody(t, `Pond ${i}`, 1_000);
    const before = (await t.run((ctx) => ctx.db.query('importRuns').collect())).length;
    expect(before).toBe(0);
    await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      apply: true,
      batchSize: 1,
      pagesPerCall: 2,
    });
    const [run] = await runsOf(t);
    expect(run?.counts).toEqual(
      expect.arrayContaining([
        { name: 'pages', value: 2 },
        { name: 'scanned', value: 2 },
        { name: 'demoted', value: 2 },
        { name: 'dormantPages', value: 1 },
      ]),
    );
  });
});

describe('a dry run (provisional D421): the library’s active lane, largest first', () => {
  test('its list is largest first across every page, and it decides by the same rule', async () => {
    const t = harness();
    const areas = [3_000, 9_000_000, 50, 7_000, undefined, 120_000];
    for (const [i, a] of areas.entries()) await seedBody(t, `Pond ${i}`, a);
    const kept = await seedBody(t, 'Kept', 500_000);
    await keep(t, kept, 'favorited');
    await refreshLibrary(t);
    const result = await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      batchSize: 1,
    });
    // The lane's rows read (seven active), and nothing applied.
    expect(result).toMatchObject({ scanned: 7, demoted: 6, retained: 1, failed: 0 });
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    expect(run.campaignId).toBe(`standing-rollover-${SEASON}-dry`);
    const pages = await pagesOf(t, run._id);
    expect(pages.every((p) => p.order === 'areaDesc' && !p.applied)).toBe(true);
    const listed = pages.flatMap((p) => p.entries.map((e) => e.areaSqM));
    expect(listed).toEqual([9_000_000, 120_000, 7_000, 3_000, 50, null]);
    expect(await dormantNow(t)).toEqual([]);
  });

  test('the source is one function: the July pass walks the corpus, a dry run the library', () => {
    expect(walkSourceOf(true)).toBe('corpus');
    expect(walkSourceOf(false)).toBe('library');
  });

  /**
   * The property the founder's question rests on: over small random worlds — standings, retention
   * reasons, areas, and a library row left stale — a dry run's going-dormant set is the July pass's
   * whenever the library is fresh, and never names a body the July pass would keep (a stale row can
   * only hide one from it).
   */
  test('its set is the July pass’s over the same world whenever the library is fresh (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            area: fc.option(fc.integer({ min: 1, max: 5_000_000 }), { nil: undefined }),
            keep: fc.constantFrom<Keep>(
              'none',
              'none',
              'activity',
              'curated',
              'favorited',
              'put_in',
            ),
            shelved: fc.boolean(),
            // Brought back after its row was written, so its row still says shelved.
            staleActive: fc.boolean(),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (world) => {
          vi.restoreAllMocks();
          vi.spyOn(console, 'log').mockImplementation(() => {});
          skaterId = undefined;
          const t = harness();
          const ids: Id<'waterBodies'>[] = [];
          for (const [i, b] of world.entries()) {
            const id = await seedBody(
              t,
              `Pond ${i}`,
              b.area,
              b.shelved
                ? { dormant: { since: 1, reason: 'moderator' } }
                : b.staleActive
                  ? { dormant: { since: 1, reason: 'inactive' } }
                  : {},
            );
            ids.push(id);
            await keep(t, id, b.keep);
          }
          await refreshLibrary(t);
          const stale = ids.filter((_, i) => world[i]?.staleActive && !world[i]?.shelved);
          for (const id of stale) await t.run((ctx) => ctx.db.patch(id, { dormant: undefined }));

          await t.action(internal.standing.runStandingRollover, { season: SEASON });
          const [dryRun] = await runsOf(t);
          if (!dryRun) throw new Error('no dry run');
          const dryPages = await pagesOf(t, dryRun._id);
          const dry = dryPages.flatMap((p) => p.entries);
          expect(largestFirst(dry.map((e) => e.areaSqM))).toBe(true);

          await t.action(internal.standing.runStandingRollover, { season: SEASON, apply: true });
          const live = (await runsOf(t)).find((r) => r._id !== dryRun._id);
          if (!live) throw new Error('no July run');
          const july = (await pagesOf(t, live._id)).flatMap((p) => p.entries);
          const drySet = dry.map((e) => e.waterBodyId as string).sort();
          const julySet = july.map((e) => e.waterBodyId as string).sort();
          if (stale.length === 0) expect(drySet).toEqual(julySet);
          else for (const id of drySet) expect(julySet).toContain(id);
          // And the July pass's list is what it really did.
          expect(julySet).toEqual(await dormantNow(t));
        },
      ),
      { numRuns: 12 },
    );
  }, 300_000);
});

describe('a dry run changes nothing but its record', () => {
  test('across beats and continuations: only its run row, its pages and its scheduled continuations change', async () => {
    vi.useFakeTimers();
    const t = harness();
    for (let i = 0; i < 5; i++) await seedBody(t, `Pond ${i}`, 1_000 * (i + 1));
    const used = await seedBody(t, 'Used', 77_000);
    await keep(t, used, 'activity');
    await refreshLibrary(t);
    const tables = Object.keys(schema.tables) as (keyof typeof schema.tables)[];
    const RECORD = new Set<string>(['importRuns', 'rolloverDormantPages']);
    const snapshot = () =>
      t.run(async (ctx) => {
        const out: Record<string, unknown[]> = {};
        for (const table of tables) out[table] = await ctx.db.query(table).collect();
        return out;
      });
    const before = await snapshot();
    await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      batchSize: 1,
      pagesPerCall: 2,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const after = await snapshot();
    const changed = tables.filter(
      (table) => JSON.stringify(before[table]) !== JSON.stringify(after[table]),
    );
    expect(changed.sort()).toEqual([...RECORD].sort());
    for (const table of tables) {
      if (!RECORD.has(table)) expect(after[table], table).toEqual(before[table]);
    }
    const [run] = await runsOf(t);
    expect(run).toMatchObject({ status: 'succeeded', notes: ['dry run — nothing written'] });
    expect(run?.counts).toEqual(expect.arrayContaining([{ name: 'wouldDemote', value: 5 }]));
    // Its continuations ran and were the only functions it scheduled.
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.length).toBeGreaterThan(0);
    expect(scheduled.every((s) => s.name.includes('runStandingRollover'))).toBe(true);
  }, 120_000);
});

describe('half a transaction (provisional D428)', () => {
  test('a page reads three rows at their worst, and its worst fits under the ceiling', () => {
    expect(rolloverPageSize(new ReadBudget(ROLLOVER_PAGE_CEILING.bytesRead), 100)).toBe(3);
    expect(rolloverPageSize(new ReadBudget(ROLLOVER_PAGE_CEILING.bytesRead), 1)).toBe(1);
    // Three worst rows, one body at its whole limits and the reserve: inside the ceiling.
    const { limits, reserve } = ROLLOVER_BODY_ITEM;
    expect(3 * DOC_MAX + limits.bytesRead + reserve.bytesRead).toBeLessThanOrEqual(
      ROLLOVER_PAGE_CEILING.bytesRead,
    );
    // The ceiling is about half of each of Convex's limits.
    expect(ROLLOVER_PAGE_CEILING).toEqual({
      bytesRead: 8 * 2 ** 20,
      documentsRead: 16_000,
      databaseQueries: 2_048,
      documentsWritten: 8_000,
    });
    // Three bodies at their whole limits stay under it on every other axis.
    for (const k of ['documentsRead', 'databaseQueries', 'documentsWritten'] as const) {
      expect(3 * limits[k] + reserve[k], k).toBeLessThanOrEqual(ROLLOVER_PAGE_CEILING[k]);
    }
  });

  test('a run’s counts are one shape, beat and finish', () => {
    const tally = {
      pages: 4,
      scanned: 11,
      demoted: 3,
      retained: 2,
      failed: 1,
      dormantPages: 1,
      retainedBy: { activity: 1, curated: 0, favorited: 1, put_in: 0 },
    };
    expect(walkCounts(tally, false)).toEqual([
      { name: 'pages', value: 4 },
      { name: 'scanned', value: 11 },
      { name: 'active', value: 6 },
      { name: 'wouldDemote', value: 3 },
      { name: 'retained', value: 2 },
      { name: 'failed', value: 1 },
      { name: 'dormantPages', value: 1 },
      { name: 'retainedBy.activity', value: 1 },
      { name: 'retainedBy.curated', value: 0 },
      { name: 'retainedBy.favorited', value: 1 },
      { name: 'retainedBy.put_in', value: 0 },
    ]);
    expect(walkCounts(tally, true)[3]).toEqual({ name: 'demoted', value: 3 });
  });
});
