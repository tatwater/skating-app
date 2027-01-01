/**
 * **The standing walk's record** (B01-8h-2, D409–D411, D416, D418): the July pass and a dry run as
 * `standing.runStandingRollover` walks them — its counts, its going-dormant list kept whole in pages,
 * its beat, a dry run walking the whole corpus as the July pass does, what a dry run may write (its
 * record, and nothing else), and a walk killed outright whose next try still lists every body.
 */

import {
  DORMANT_PAGE_ENTRIES,
  RETENTION_REASONS,
  type RetentionReason,
  STANDING_BEAT_MS,
  STANDING_STALE_MS,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DOC_MAX, ReadBudget } from './lib/readBudget';
import * as recurringWork from './lib/recurringWork';
import * as libStanding from './lib/standing';
import schema from './schema';
import {
  CARRIED_ITEM,
  DEAD_WALK_ERRORS,
  ROLLOVER_BODY_ITEM,
  ROLLOVER_PAGE_CEILING,
  rolloverPageSize,
  walkCounts,
} from './standing';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

/** The season the walks roll into; its retention window starts at the '26/'27 season. */
const SEASON = 2029;
const CUTOFF = seasonStartMs(SEASON - 3);
const DAY_MS = 86_400_000;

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
        supportEmailReceived: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    } as unknown as Doc<'profiles'>),
  );
}

/** A camera that is a link to its owner's page: it counts until somebody says it's off. */
const linkCam = (
  waterBodyId: Id<'waterBodies'>,
  over: Partial<Doc<'lakeCams'>> = {},
): Omit<Doc<'lakeCams'>, '_id' | '_creationTime'> => ({
  waterBodyId,
  name: 'The marina',
  source: { kind: 'link' },
  pageUrl: 'https://marina.example/webcam',
  permission: { basis: 'link_only', lookedAt: 1 },
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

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
    } else if (why === 'lake_cam') {
      await ctx.db.insert('lakeCams', linkCam(id));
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
      ['Watched', 50_000, 'lake_cam'],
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
    const retainedBy = { activity: 1, curated: 1, favorited: 1, put_in: 1, lake_cam: 1 };
    const counts = new Map(run.counts.map((c) => [c.name, c.value]));
    // What its pages read in all: the cost a dry run is warned with, measured, never zero.
    expect(counts.get('documentsRead')).toBeGreaterThan(12);
    expect(counts.get('bytesRead')).toBeGreaterThan(0);
    counts.delete('documentsRead');
    counts.delete('bytesRead');
    expect(counts).toEqual(
      new Map([
        ['pages', result.pages],
        ['scanned', 12],
        ['active', 10],
        ['demoted', 4],
        ['carried', 0],
        ['retained', 5],
        ['failed', 1],
        ['dormantPages', 1],
        ...RETENTION_REASONS.map((r) => [`retainedBy.${r}`, retainedBy[r]] as [string, number]),
      ]),
    );
    expect(result.pages).toBe(Math.ceil(12 / 3));

    const pages = await pagesOf(t, run._id);
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page).toMatchObject({ page: 0, season: SEASON, applied: true });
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
        'bytesRead',
        'carried',
        'cursor',
        'demoted',
        'documentsRead',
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

describe('the beat (D411)', () => {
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

describe('a dry run (D409): the whole corpus, as the July pass walks it', () => {
  test('it reads every stored body and decides each active one by the same rule, writing none', async () => {
    const t = harness();
    const areas = [3_000, 9_000_000, 50, 7_000, undefined, 120_000];
    for (const [i, a] of areas.entries()) await seedBody(t, `Pond ${i}`, a);
    const kept = await seedBody(t, 'Kept', 500_000);
    await keep(t, kept, 'favorited');
    await seedBody(t, 'Shelved', 1_000, { dormant: { since: 1, reason: 'moderator' } });
    const result = await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      batchSize: 1,
    });
    // Every stored body read — the shelved one too, as the July pass reads it — and nothing applied.
    expect(result).toMatchObject({ scanned: 8, demoted: 6, retained: 1, failed: 0, pages: 8 });
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    expect(run.campaignId).toBe(`standing-rollover-${SEASON}-dry`);
    expect(run.counts).toEqual(expect.arrayContaining([{ name: 'wouldDemote', value: 6 }]));
    const pages = await pagesOf(t, run._id);
    expect(pages.every((p) => !p.applied)).toBe(true);
    for (const p of pages) expect(largestFirst(p.entries.map((e) => e.areaSqM))).toBe(true);
    expect(pages.flatMap((p) => p.entries.map((e) => e.name)).sort()).toEqual(
      areas.map((_, i) => `Pond ${i}`).sort(),
    );
    expect(await dormantNow(t)).toEqual([]);
  });

  /**
   * The ruling's promise — a dry run mimics the real call: over small random worlds (standings,
   * retention reasons, areas, bodies shelved long ago), the dry run's going-dormant set, its counts
   * and its pages' shape are the July pass's over the same world, and the July pass's list is what it
   * really did.
   */
  test('its list and counts are the July pass’s over any world (property)', async () => {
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
            shelved: fc.constantFrom<'no' | 'moderator' | 'inactive'>(
              'no',
              'no',
              'moderator',
              'inactive',
            ),
          }),
          { minLength: 1, maxLength: 7 },
        ),
        async (world) => {
          vi.restoreAllMocks();
          vi.spyOn(console, 'log').mockImplementation(() => {});
          skaterId = undefined;
          const t = harness();
          for (const [i, b] of world.entries()) {
            const id = await seedBody(
              t,
              `Pond ${i}`,
              b.area,
              b.shelved === 'no' ? {} : { dormant: { since: 1, reason: b.shelved } },
            );
            await keep(t, id, b.keep);
          }
          await t.action(internal.standing.runStandingRollover, { season: SEASON });
          const [dryRun] = await runsOf(t);
          if (!dryRun) throw new Error('no dry run');
          const dry = (await pagesOf(t, dryRun._id)).flatMap((p) => p.entries);
          // Dry: the shelved-as-unused bodies are the only `inactive` ones, as before it ran.
          const shelvedBefore = world.filter((b) => b.shelved === 'inactive').length;
          expect((await dormantNow(t)).length).toBe(shelvedBefore);

          await t.action(internal.standing.runStandingRollover, { season: SEASON, apply: true });
          const live = (await runsOf(t)).find((r) => r._id !== dryRun._id);
          if (!live) throw new Error('no July run');
          const july = (await pagesOf(t, live._id)).flatMap((p) => p.entries);
          expect(dry.map((e) => e.waterBodyId as string).sort()).toEqual(
            july.map((e) => e.waterBodyId as string).sort(),
          );
          // The same counts, but for the name the dry run gives its would-be demotions.
          const named = (r: Doc<'importRuns'>) =>
            new Map(
              r.counts
                .filter((c) => c.name !== 'documentsRead' && c.name !== 'bytesRead')
                .map((c) => [c.name === 'wouldDemote' ? 'demoted' : c.name, c.value]),
            );
          expect(named(dryRun)).toEqual(named(live));
          // And the July pass's list is what it really did: this July's demotions, nothing older.
          expect(july).toHaveLength((await dormantNow(t)).length - shelvedBefore);
        },
      ),
      { numRuns: 12 },
    );
  }, 300_000);
});

describe('a walk killed outright (D418): the next try lists every body this July made dormant', () => {
  test('the dead row closed by the next check, the bodies it demoted listed again, nothing older', async () => {
    // Inside the season's own window, as the real July pass runs.
    const JULY = 2027;
    const T0 = Date.UTC(JULY, 6, 2, 3, 5);
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    const idle: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 8; i++) idle.push(await seedBody(t, `Idle ${i}`, 1_000 * (i + 1)));
    const used = await seedBody(t, 'Used', 50_000);
    await keep(t, used, 'favorited');
    // Shelved as unused last season: not this July's doing, so never on this July's list.
    const old = await seedBody(t, 'Shelved last year', 2_000, {
      dormant: { since: Date.UTC(JULY - 1, 6, 3), reason: 'inactive' },
    });

    // The first try: it demotes every idle body, then dies before it keeps a page — what a killed
    // action leaves: the bodies dormant, the row `running` with its last beat, no list.
    await t.action(internal.standing.runStandingRollover, { season: JULY, apply: true });
    const [first] = await runsOf(t);
    if (!first) throw new Error('no run');
    await t.run(async (ctx) => {
      for (const p of await ctx.db.query('rolloverDormantPages').collect()) {
        await ctx.db.delete(p._id);
      }
      await ctx.db.patch(first._id, {
        status: 'running',
        finishedAt: undefined,
        progressAt: T0,
        counts: [],
      });
      // Two of its bodies were brought back by a report meanwhile (then lost it): decided afresh.
      for (const id of idle.slice(0, 2)) await ctx.db.patch(id, { dormant: undefined });
    });

    // Six hours and more of silence: the next check closes it and starts the pass again.
    vi.setSystemTime(T0 + STANDING_STALE_MS + DAY_MS);
    const tick = await t.mutation(internal.standing.maybeRunStandingRollover, {});
    expect(tick).toMatchObject({ ran: true, season: JULY });
    expect(await t.run((ctx) => ctx.db.get(first._id))).toMatchObject({
      status: 'failed',
      error: DEAD_WALK_ERRORS.restarted,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const second = (await runsOf(t)).find((r) => r._id !== first._id);
    if (!second) throw new Error('no second try');
    expect(second.status).toBe('succeeded');
    const listed = (await pagesOf(t, second._id)).flatMap((p) => p.entries);
    expect(listed.map((e) => e.waterBodyId as string).sort()).toEqual(
      idle.map((id) => id as string).sort(),
    );
    expect(listed.map((e) => e.waterBodyId)).not.toContain(old);
    expect(second.counts).toEqual(
      expect.arrayContaining([
        { name: 'demoted', value: 8 },
        { name: 'carried', value: 6 },
        { name: 'retained', value: 1 },
      ]),
    );
  }, 120_000);

  test('a carried body is read only with room under the ceiling: a page without it is retried smaller', async () => {
    const JULY = 2027;
    const T0 = Date.UTC(JULY, 6, 2, 3, 5);
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 4; i++) {
      ids.push(
        await seedBody(t, `Carried ${i}`, 1_000 * (i + 1), {
          dormant: { since: T0, reason: 'inactive' },
        }),
      );
    }
    // The first carried body finds no room: its page throws and is read again smaller.
    const affords = vi.spyOn(recurringWork, 'affords');
    affords.mockImplementationOnce(async (_ctx, item) => item !== CARRIED_ITEM);
    await t.action(internal.standing.runStandingRollover, {
      season: JULY,
      apply: true,
      carrySince: T0,
    });
    expect(affords.mock.calls.some(([, item]) => item === CARRIED_ITEM)).toBe(true);
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    const listed = (await pagesOf(t, run._id)).flatMap((p) => p.entries.map((e) => e.waterBodyId));
    expect([...listed].sort()).toEqual([...ids].sort());
    expect(run.counts).toEqual(expect.arrayContaining([{ name: 'carried', value: 4 }]));
  });

  test('a continuation of a run closed meanwhile walks no further', async () => {
    vi.useFakeTimers();
    const t = harness();
    for (let i = 0; i < 6; i++) await seedBody(t, `Pond ${i}`, 1_000);
    const first = await t.action(internal.standing.runStandingRollover, {
      season: SEASON,
      apply: true,
      batchSize: 1,
      pagesPerCall: 2,
    });
    expect(first).toMatchObject({ continued: true, pages: 2 });
    const [run] = await runsOf(t);
    if (!run) throw new Error('no run');
    // Marked failed (or closed as dead) between its invocations.
    await t.run((ctx) => ctx.db.patch(run._id, { status: 'failed', finishedAt: Date.now() }));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [after] = await runsOf(t);
    expect(after?.status).toBe('failed');
    expect(after?.counts).toEqual(expect.arrayContaining([{ name: 'pages', value: 2 }]));
    expect((await dormantNow(t)).length).toBe(2);
  }, 120_000);
});

describe('a dry run changes nothing but its record', () => {
  test('across beats and continuations: only its run row, its pages and its scheduled continuations change', async () => {
    vi.useFakeTimers();
    const t = harness();
    for (let i = 0; i < 5; i++) await seedBody(t, `Pond ${i}`, 1_000 * (i + 1));
    const used = await seedBody(t, 'Used', 77_000);
    await keep(t, used, 'activity');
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

describe('half a transaction (D416)', () => {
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
      carried: 1,
      retained: 2,
      failed: 1,
      dormantPages: 1,
      documentsRead: 120,
      bytesRead: 4_096,
      retainedBy: { activity: 1, curated: 0, favorited: 1, put_in: 0, lake_cam: 0 },
    };
    expect(walkCounts(tally, false)).toEqual([
      { name: 'pages', value: 4 },
      { name: 'scanned', value: 11 },
      { name: 'active', value: 6 },
      { name: 'wouldDemote', value: 3 },
      { name: 'carried', value: 1 },
      { name: 'retained', value: 2 },
      { name: 'failed', value: 1 },
      { name: 'dormantPages', value: 1 },
      { name: 'documentsRead', value: 120 },
      { name: 'bytesRead', value: 4_096 },
      { name: 'retainedBy.activity', value: 1 },
      { name: 'retainedBy.curated', value: 0 },
      { name: 'retainedBy.favorited', value: 1 },
      { name: 'retainedBy.put_in', value: 0 },
      { name: 'retainedBy.lake_cam', value: 0 },
    ]);
    expect(walkCounts(tally, true)[3]).toEqual({ name: 'demoted', value: 3 });
  });
});
