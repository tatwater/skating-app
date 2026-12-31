/**
 * **Known features and hazard *Unmerge*, server** (B01-7d, S9 — GR44, GR46, GR47, GR49):
 *
 * - **The lane** (GR44): `corpusTasks.listPage` and `item` over `bodyFeatures`, in the frame's shapes —
 *   both tabs newest first, *By body*, a search by a lake's id or name, its rows' facts (the title its
 *   bay's or its lake's, the thumbnail its shape alone, the source from what put it on the map), the
 *   item's *Where it came from*, *Since then* and *Shown with it*, and the count capped at 1,000.
 * - **The demote and `reactivate`** (GR46): the demote records what it cleared (`prev`, its members in
 *   a snapshot) and stamps who and when; `reactivate` puts back only what is still free and refuses
 *   whole when its pattern or pin was promoted again (or the pattern suppressed) since; the round trips
 *   through History, and their refusals.
 * - **The unmerge and its undo** (GR47): `foldedInto`, the unmerge's `prev`, the re-merge with the
 *   entries the unmerge added taken back, and each overtaken case.
 * - **The Hazards tab's two counts** (GR49): a pattern in this season's pass, and the rest waiting.
 * - **D3**: every sentence these write or refuse with holds to the banned stems.
 */

import { NOTIFICATION_PREF_DEFAULTS, passTaskKey, zonedInstant } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NO_SUCH_TAB } from './corpusTasks';
import { foldTogether } from './hazardFold.testing';
import { refreshBodyLibrary } from './lib/bodyLibrary';
import * as featureRule from './lib/corpusRules/knownFeatures';
import {
  FEATURE_DEMOTE_UNRECORDED,
  FEATURE_LAKE_GONE,
  FEATURE_OFF_MAP,
  FEATURE_ON_MAP,
  FEATURE_PATTERN_REPROMOTED,
  FEATURE_PATTERN_SUPPRESSED,
  FEATURE_PIN_REPROMOTED,
} from './lib/corpusRules/knownFeatures';
import {
  KNOWN_FEATURES_COUNT_CAP,
  knownFeaturesPage,
  PAGE_BYTES_RESERVE,
  THUMB_RING_POINTS,
  thumbRingsOf,
} from './lib/corpusViews/knownFeatures';
import { CorpusReader } from './lib/corpusViews/shared';
import * as merge from './lib/hazardMerge';
import {
  REMERGE_HIDDEN,
  REMERGE_HOLDS_OTHERS,
  REMERGE_MERGED_ELSEWHERE,
  REMERGE_MOVED,
  REMERGE_SURVIVOR_MERGED,
} from './lib/hazardMerge';
import { PREDATES } from './lib/undoTypes';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

/** Pinned: 28 Nov 2026, noon in Vermont (season 2026–27). */
const NOW = zonedInstant(2026, 11, 28, 12 * 60, 'America/New_York');
const DAY = 86_400_000;

/** D3 (GR50): nothing here may speak of the ice, its condition, or predict anything. */
const BANNED =
  /\b(safe|safely|skat\w*|ice|thick|thin|solid|good to go|open water|conditions?|clear|cleared|expected|due|forms?|will|predict\w*|forecast\w*|healed?)\b/i;

async function person(t: T, name: string, role: 'member' | 'moderator' | 'admin' = 'moderator') {
  const subject = `clerk_kf_${name}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: `kf${name.toLowerCase().replace(/\W/g, '')}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A square lake around `[lng, lat]`. */
async function lake(t: T, name: string, at: [number, number] = [0.5, 0.5]) {
  const [x, y] = at;
  const r = 0.5;
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [x - r, y - r],
            [x - r, y + r],
            [x + r, y + r],
            [x + r, y - r],
            [x - r, y - r],
          ],
        ],
      },
      bbox: { minLat: y - r, minLng: x - r, maxLat: y + r, maxLng: x + r },
      centroid: { lat: y, lng: x },
      dedupStatus: 'clean',
      createdAt: NOW,
    }),
  );
}

/** A pin by `by`, first reported `at`, on `waterBodyId`. */
async function pin(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  by: Id<'profiles'>,
  at: number,
  over: Partial<Doc<'hazards'>> = {},
) {
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4997, minLng: 0.4997, maxLat: 0.5003, maxLng: 0.5003 },
      createdByUserId: by,
      photoIds: [],
      status: 'archived',
      moderationStatus: 'visible',
      firstReportedAt: at,
      lastConfirmedAt: at,
      confirmCount: 0,
      goneCount: 0,
      createdAt: at,
      ...over,
    }),
  );
}

/** A pattern of `members` on `waterBodyId`, their dates on file (GR41). */
async function pattern(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  members: Id<'hazards'>[],
  reportedAt: number[],
) {
  return t.run((ctx) =>
    ctx.db.insert('hazardRecurrence', {
      waterBodyId,
      family: 'ridge',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4997, minLng: 0.4997, maxLat: 0.5003, maxLng: 0.5003 },
      memberHazardIds: members,
      representativeHazardId: members[0] as Id<'hazards'>,
      seasonsObserved: [2023, 2024, 2025],
      windowSeasons: 4,
      firstReportedDayOfSeasonP25: 200,
      firstReportedDayOfSeasonP75: 230,
      distinctAuthorCount: 2,
      priority: 3,
      publiclyVisible: true,
      computedAt: NOW - 120 * DAY,
      computedForSeason: 2026,
      memberReportedAt: reportedAt,
    }),
  );
}

/** A lake with a three-pin pattern promoted to a feature through the old editor's write. */
/**
 * A feature's member pins are linked and cleared by the job its decision hands them to (B01-7d,
 * `featureMembers.ts`): every page it scheduled, run. Needs the fake timers its blocks turn on.
 */
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** For the blocks that run the members' job: fake timers on, and off again after. */
function withTheMembersJob() {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

async function promotedPattern(t: T) {
  const mod = await person(t, 'Avery Lindqvist');
  const author = await person(t, 'Kim Okafor', 'member');
  const id = await lake(t, 'Shelburne Pond');
  const winters = [NOW - 3 * 365 * DAY, NOW - 2 * 365 * DAY, NOW - 365 * DAY];
  const members = [];
  for (const at of winters) members.push(await pin(t, id, author.id, at));
  const patternId = await pattern(t, id, members, winters);
  const featureId = await mod.as.mutation(api.recurrence.promoteFromRecurrence, {
    recurrenceId: patternId,
    type: 'recurring_pressure_ridge',
    note: 'Reported here in most winters',
    reason: 'three winters running',
  });
  if (vi.isFakeTimers()) await drain(t);
  return { mod, author, id, members, patternId, featureId };
}

const page = (
  who: { as: ReturnType<T['withIdentity']> },
  args: { tab?: string; q?: string; body?: Id<'waterBodies'>; pageSize?: number } = {},
) => who.as.query(api.corpusTasks.listPage, { lane: 'knownFeatures', now: NOW, ...args });

const item = (who: { as: ReturnType<T['withIdentity']> }, id: Id<'bodyFeatures'>) =>
  who.as.query(api.corpusTasks.item, { ref: `feature:${id}`, now: NOW });

async function newestOn(
  t: T,
  targetType: Doc<'moderationActions'>['targetType'],
  targetId: string,
) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', targetType).eq('targetId', targetId))
      .order('desc')
      .collect(),
  );
  const row = rows[0];
  if (!row) throw new Error(`no audit row on ${targetType} ${targetId}`);
  return row;
}

// ── The lane (GR44) ───────────────────────────────────────────────────────────────────────────────

describe('Known features’ page (GR44)', () => {
  test('On the map and Demoted, each newest first; By body narrows to one lake; no other tab', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const a = await lake(t, 'Shelburne Pond');
    const b = await lake(t, 'Lake Iroquois', [2, 2]);
    const ids = await t.run(async (ctx) => {
      const out: Id<'bodyFeatures'>[] = [];
      for (const [i, body] of [a, b, a].entries()) {
        out.push(
          await ctx.db.insert('bodyFeatures', {
            waterBodyId: body,
            type: 'spring_current',
            geometryKind: 'point_radius',
            geometry: { type: 'Point', coordinates: body === a ? [0.5, 0.5] : [2, 2] },
            radiusMeters: 20,
            bbox: { minLat: 0, minLng: 0, maxLat: 3, maxLng: 3 },
            addedByUserId: mod.id,
            active: i !== 1,
            createdAt: NOW - (3 - i) * DAY,
          }),
        );
      }
      return out;
    });
    const onMap = await page(mod);
    expect(onMap.rows.map((r) => 'feature' in r && r.feature)).toEqual([ids[2], ids[0]]);
    expect((await page(mod, { tab: 'onMap' })).rows).toHaveLength(2);
    const demoted = await page(mod, { tab: 'demoted' });
    expect(demoted.rows.map((r) => 'feature' in r && r.feature)).toEqual([ids[1]]);
    expect((await page(mod, { body: b })).rows).toEqual([]);
    expect((await page(mod, { body: b, tab: 'demoted' })).rows).toHaveLength(1);
    expect((await page(mod, { body: a })).rows).toHaveLength(2);
    await expect(page(mod, { tab: 'stale' })).rejects.toThrow(NO_SUCH_TAB);
    await expect(
      mod.as.query(api.corpusTasks.listPage, {
        lane: 'knownFeatures',
        order: 'asc',
        now: NOW,
      }),
    ).rejects.toThrow(/one order/);
  });

  test('pages in the frame’s chain: a page read past is pinned to its cursors', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const a = await lake(t, 'Shelburne Pond');
    await t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert('bodyFeatures', {
          waterBodyId: a,
          type: 'delta',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          radiusMeters: 20,
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          addedByUserId: mod.id,
          active: true,
          createdAt: NOW - i * DAY,
        });
      }
    });
    const first = await page(mod, { pageSize: 2 });
    expect(first.rows).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'knownFeatures',
      cursor: first.continueCursor,
      pageSize: 2,
      now: NOW,
    });
    expect(second.rows).toHaveLength(2);
    const firstIds = first.rows.map((r) => 'feature' in r && r.feature);
    for (const r of second.rows) expect(firstIds).not.toContain('feature' in r && r.feature);
  });

  test('a row says what is stored: its bay or its lake, its shape alone, where it came from', async () => {
    const t = harness();
    const { mod, id, featureId } = await promotedPattern(t);
    const pinAt = NOW - 300 * DAY;
    const p = await pin(t, id, mod.id, pinAt, { status: 'active' });
    const fromPin = await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: p,
      type: 'gas_hole',
      reason: 'the same hole every January',
    });
    const drawn = await mod.as.mutation(api.bodyFeatures.create, {
      waterBodyId: id,
      type: 'bridge_narrows',
      geometryKind: 'line',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.4, 0.4],
          [0.6, 0.6],
        ],
      },
      bufferMeters: 10,
      reason: 'the causeway',
    });
    // A bay holding the drawn one: its title is the bay's name.
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: id,
        name: 'North cove',
        searchText: 'North cove',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0.3, 0.3],
              [0.3, 0.7],
              [0.7, 0.7],
              [0.7, 0.3],
              [0.3, 0.3],
            ],
          ],
        },
        bbox: { minLat: 0.3, minLng: 0.3, maxLat: 0.7, maxLng: 0.7 },
        centroid: { lat: 0.5, lng: 0.5 },
        surfaceAreaSqM: 1,
        displayScore: 0,
        minVisibleZoom: 10,
        createdByUserId: mod.id,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await t.run((ctx) => ctx.db.patch(drawn, { subAreaId: bay }));
    const rows = (await page(mod)).rows;
    const byId = (fid: Id<'bodyFeatures'>) =>
      rows.find((r) => 'feature' in r && r.feature === fid) as Extract<
        (typeof rows)[number],
        { lane: 'knownFeatures' }
      >;
    expect(byId(featureId)).toMatchObject({
      title: 'Shelburne Pond',
      lake: 'Shelburne Pond',
      type: 'recurring_pressure_ridge',
      source: { kind: 'pattern', seen: 3, window: 4 },
      active: true,
      demotedAt: null,
      can: {},
      decided: null,
    });
    expect(byId(fromPin).source).toEqual({ kind: 'pin', at: pinAt });
    expect(byId(drawn)).toMatchObject({
      title: 'North cove',
      source: { kind: 'drawn', by: { userId: mod.id, displayName: 'Avery Lindqvist' } },
    });
    // The thumbnail is the shape alone: a point's circle closed, a line one open ring.
    const circle = byId(featureId).thumb[0] ?? [];
    expect(circle).toHaveLength(25);
    expect(circle[0]).toEqual(circle[24]);
    expect(byId(drawn).thumb).toEqual([
      [
        [0.4, 0.4],
        [0.6, 0.6],
      ],
    ]);
    // The lake's name from its library row when it has one (never the lake whole).
    await t.run(async (ctx) => {
      await refreshBodyLibrary(ctx, id, { now: NOW });
      await ctx.db.patch(id, { name: 'Renamed but not yet in the library' });
    });
    const again = (await page(mod)).rows.find((r) => 'feature' in r && r.feature === featureId);
    expect(again).toMatchObject({ lake: 'Shelburne Pond' });
  });

  test('out of room, a row reads no bay, pin or bare lake: its title the lake’s, its month the promotion’s', async () => {
    const t = harness();
    const { mod, id, featureId } = await promotedPattern(t);
    const at = NOW - 300 * DAY;
    const p = await pin(t, id, mod.id, at, { status: 'active' });
    const fromPin = await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: p,
      type: 'gas_hole',
      reason: 'r',
    });
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: id,
        name: 'North cove',
        searchText: 'North cove',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0.3, 0.3],
              [0.3, 0.7],
              [0.7, 0.7],
              [0.3, 0.3],
            ],
          ],
        },
        bbox: { minLat: 0.3, minLng: 0.3, maxLat: 0.7, maxLng: 0.7 },
        centroid: { lat: 0.5, lng: 0.5 },
        surfaceAreaSqM: 1,
        displayScore: 0,
        minVisibleZoom: 10,
        createdByUserId: mod.id,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(fromPin, { subAreaId: bay });
      await refreshBodyLibrary(ctx, id, { now: NOW });
    });
    const rows = (room: boolean) =>
      t.run(async (ctx) => {
        const viewer = await ctx.db.get(mod.id);
        if (!viewer) throw new Error('fixture');
        const remaining = room ? 1 << 24 : PAGE_BYTES_RESERVE - 1;
        const starved = {
          ...ctx,
          meta: {
            ...ctx.meta,
            getTransactionMetrics: async () => ({
              ...(await ctx.meta.getTransactionMetrics()),
              bytesRead: { used: (1 << 24) - remaining, remaining },
            }),
          },
        } as typeof ctx;
        const page = await knownFeaturesPage(new CorpusReader(starved, viewer), {
          tab: 'onMap',
          body: null,
          q: '',
          cursor: null,
          endCursor: null,
          pageSize: 10,
        });
        return page.rows;
      });
    const roomy = (await rows(true)).find((r) => r.feature === fromPin);
    expect(roomy).toMatchObject({ title: 'North cove', source: { kind: 'pin', at } });
    const tight = await rows(false);
    const starvedRow = tight.find((r) => r.feature === fromPin);
    // Its bay and pin unread: the lake's name (from its library row, always read), the promotion's day.
    expect(starvedRow?.title).toBe('Shelburne Pond');
    expect(starvedRow?.source.kind).toBe('pin');
    expect(starvedRow?.source).not.toEqual({ kind: 'pin', at });
    expect(tight.find((r) => r.feature === featureId)?.thumb.length).toBe(1);
  });

  test('a thumbnail ring keeps at most its points, its ends kept; a polygon is closed', () => {
    const ring: [number, number][] = Array.from({ length: 401 }, (_, i) => [
      Math.cos((i / 400) * 2 * Math.PI),
      Math.sin((i / 400) * 2 * Math.PI),
    ]);
    const [thumb] = thumbRingsOf({
      geometryKind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [ring] },
      bufferMeters: 0,
    } as never);
    expect(thumb).toHaveLength(THUMB_RING_POINTS);
    expect(thumb?.[0]).toEqual(ring[0]);
    expect(thumb?.[THUMB_RING_POINTS - 1]).toEqual(ring[400]);
    expect(thumbRingsOf({ geometryKind: 'polygon', geometry: null } as never)).toEqual([]);
  });

  test('a search finds a lake’s features by its id or its name, within the tab', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const a = await lake(t, 'Shelburne Pond');
    const b = await lake(t, 'Lake Iroquois', [2, 2]);
    await t.run(async (ctx) => {
      for (const body of [a, b]) {
        await ctx.db.insert('bodyFeatures', {
          waterBodyId: body,
          type: 'delta',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          radiusMeters: 20,
          bbox: { minLat: 0, minLng: 0, maxLat: 3, maxLng: 3 },
          addedByUserId: mod.id,
          active: true,
          createdAt: NOW,
        });
        await refreshBodyLibrary(ctx, body, { now: NOW });
      }
    });
    const byId = await page(mod, { q: a });
    expect(byId.rows).toHaveLength(1);
    expect(byId.rows[0]).toMatchObject({ lake: 'Shelburne Pond' });
    const byName = await page(mod, { q: 'Iroquois' });
    expect(byName.rows).toHaveLength(1);
    expect(byName.rows[0]).toMatchObject({ lake: 'Lake Iroquois' });
    expect(byName.isDone).toBe(true);
    expect((await page(mod, { q: 'Iroquois', tab: 'demoted' })).rows).toEqual([]);
    // A search's second page is none.
    const later = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'knownFeatures',
      q: 'Iroquois',
      cursor: 'x',
      now: NOW,
    });
    expect(later.rows).toEqual([]);
  });

  test('the count: features on the map and their lakes, capped at 1,000 (a record, never a queue)', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const a = await lake(t, 'Shelburne Pond');
    const b = await lake(t, 'Lake Iroquois', [2, 2]);
    const insert = (n: number, body: Id<'waterBodies'>, active = true) =>
      t.run(async (ctx) => {
        for (let i = 0; i < n; i++) {
          await ctx.db.insert('bodyFeatures', {
            waterBodyId: body,
            type: 'delta',
            geometryKind: 'point_radius',
            geometry: { type: 'Point', coordinates: [0.5, 0.5] },
            radiusMeters: 20,
            bbox: { minLat: 0, minLng: 0, maxLat: 3, maxLng: 3 },
            addedByUserId: mod.id,
            active,
            createdAt: NOW - i,
          });
        }
      });
    const lanes = () => mod.as.query(api.corpusTasks.lanes, { now: NOW });
    expect((await lanes()).lanes.knownFeatures).toEqual({ open: 0, facets: {}, bodies: 0 });
    await insert(2, a);
    await insert(1, b);
    await insert(4, b, false);
    // The bodies they sit on: the board's *3 on 2 bodies* (the demoted on b counted in neither).
    expect((await lanes()).lanes.knownFeatures).toEqual({ open: 3, facets: {}, bodies: 2 });
    await insert(KNOWN_FEATURES_COUNT_CAP - 3, a);
    expect((await lanes()).lanes.knownFeatures).toEqual({ open: 1_000, facets: {}, bodies: 2 });
    await insert(1, a);
    expect((await lanes()).lanes.knownFeatures).toEqual({
      open: 1_000,
      facets: {},
      bodies: 2,
      capped: true,
    });
  });

  test('a member reads nothing of the lane', async () => {
    const t = harness();
    const member = await person(t, 'Kim', 'member');
    await expect(page(member)).rejects.toThrow(/Requires/);
  });
});

describe('a known feature’s item (GR44)', () => {
  test('from a pattern: where it came from, who promoted it, since then, what it shows', async () => {
    const t = harness();
    const { mod, author, id, members, patternId, featureId } = await promotedPattern(t);
    // A pin that joined the pattern after the promotion (GR41's dates; the write's own clock).
    const later = (await newestOn(t, 'bodyFeature', featureId)).createdAt + DAY;
    const joined = await pin(t, id, author.id, later);
    await t.run(async (ctx) => {
      const row = await ctx.db.get(patternId);
      await ctx.db.patch(patternId, {
        memberHazardIds: [...members, joined],
        memberReportedAt: [...(row?.memberReportedAt ?? []), later],
      });
    });
    const it = (await item(mod, featureId)).item;
    expect(it).toMatchObject({
      lane: 'knownFeatures',
      feature: featureId,
      body: { id, name: 'Shelburne Pond' },
      origin: {
        kind: 'pattern',
        pins: 4,
        people: 2,
        seasons: { first: 2023, last: 2025 },
        firstReported: { p25: 200, p75: 230 },
      },
      promoted: {
        by: { userId: mod.id, displayName: 'Avery Lindqvist' },
        reason: 'three winters running',
      },
      since: { pins: 1, latest: later },
      note: 'Reported here in most winters',
      demoted: null,
      patternInPass: false,
      can: { demoteFeature: null },
    });
    expect(it && 'footprint' in it && it.footprint?.type).toBe('Polygon');
    expect(it && 'rings' in it && it.rings).toEqual([[[0.5, 0.5]]]);
  });

  test('from a pin: the pin’s kind, when and by whom; drawn: none; a junk ref is no item', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const author = await person(t, 'Kim Okafor', 'member');
    const id = await lake(t, 'Shelburne Pond');
    const at = NOW - 300 * DAY;
    const p = await pin(t, id, author.id, at, { status: 'active', type: 'gas_hole' });
    const fromPin = await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: p,
      type: 'gas_hole',
      reason: 'every January',
    });
    expect((await item(mod, fromPin)).item).toMatchObject({
      origin: {
        kind: 'pin',
        type: 'gas_hole',
        at,
        by: { userId: author.id, displayName: 'Kim Okafor' },
      },
      promoted: { reason: 'every January' },
      since: null,
    });
    const drawn = await mod.as.mutation(api.bodyFeatures.create, {
      waterBodyId: id,
      type: 'delta',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 50,
      reason: 'the river mouth',
    });
    expect((await item(mod, drawn)).item).toMatchObject({ origin: null, promoted: null });
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: 'feature:junk', now: NOW })).item,
    ).toBeNull();
  });
});

// ── The demote and `reactivate` (GR46) ────────────────────────────────────────────────────────────

describe('the demote records what it cleared (GR46)', () => {
  withTheMembersJob();

  test('its row names the pin and the pattern, its snapshot the members; who and when are stamped', async () => {
    const t = harness();
    const { mod, members, patternId, featureId } = await promotedPattern(t);
    const result = await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'a one-off',
    });
    // Its undo gives back, so it asks no reason.
    expect(result).toMatchObject({
      bodyFeatureId: featureId,
      undoable: true,
      undoNeedsReason: false,
    });
    const row = await newestOn(t, 'bodyFeature', featureId);
    expect(row._id).toBe(result.actionId);
    // The members the job walks are the promotion's list, handed on (B01-7d) — the pin it came from
    // among them, cleared here already.
    expect(row.metadata).toEqual({
      priorActive: true,
      prev: { source: members[0], clusters: [patternId], members: 3 },
    });
    const snapshot = await t.run((ctx) =>
      ctx.db
        .query('auditSnapshots')
        .withIndex('by_action', (q) => q.eq('actionId', row._id))
        .collect(),
    );
    expect(snapshot.map((s) => s.payload)).toEqual([{ members }]);
    const feature = await t.run((ctx) => ctx.db.get(featureId));
    expect(feature).toMatchObject({ active: false, demotedAt: expect.any(Number) });
    expect(feature?.demotedByUserId).toBe(mod.id);
    expect(feature?.linkActionId).toBe(row._id);
    // Until the job runs the other members still point at the feature, off the map.
    expect(
      (await t.run((ctx) => ctx.db.get(members[0] as Id<'hazards'>)))?.promotedToFeatureId,
    ).toBeUndefined();
    expect(
      (await t.run((ctx) => ctx.db.get(members[1] as Id<'hazards'>)))?.promotedToFeatureId,
    ).toBe(featureId);
    await drain(t);
    for (const m of members) {
      expect((await t.run((ctx) => ctx.db.get(m)))?.promotedToFeatureId).toBeUndefined();
    }
    expect((await t.run((ctx) => ctx.db.get(patternId)))?.promotedToFeatureId).toBeUndefined();
    // Off the map twice is refused in words, and a member never demotes.
    await expect(
      mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'again' }),
    ).rejects.toThrow(FEATURE_OFF_MAP);
  });

  test('a member can’t demote; a demote needs a reason', async () => {
    const t = harness();
    const { author, mod, featureId } = await promotedPattern(t);
    await expect(
      author.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'x' }),
    ).rejects.toThrow(/Requires/);
    await expect(
      mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: ' ' }),
    ).rejects.toThrow(/reason is required/);
  });

  test('the demoted row and item say who took it off and why, and offer Reactivate alone', async () => {
    const t = harness();
    const { mod, featureId } = await promotedPattern(t);
    await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'a one-off',
    });
    const [row] = (await page(mod, { tab: 'demoted' })).rows;
    expect(row).toMatchObject({
      active: false,
      demotedAt: expect.any(Number),
      // A row offers no verb: the item's can, read whole, is the only one the web draws.
      can: {},
      // A demoted feature still says where it came from: the promote row, not the cleared link.
      source: { kind: 'pattern', seen: 3, window: 4 },
    });
    expect(row && 'can' in row && 'demoteFeature' in row.can).toBe(false);
    expect((await item(mod, featureId)).item).toMatchObject({
      demoted: {
        by: { userId: mod.id, displayName: 'Avery Lindqvist' },
        reason: 'a one-off',
      },
      origin: { kind: 'pattern', pins: 3 },
      can: { reactivateFeature: null },
    });
  });
});

describe('reactivate puts back only what is still free (GR46)', () => {
  withTheMembersJob();

  test('every link back; its reason optional; its own undo demotes again and asks why', async () => {
    const t = harness();
    const { mod, members, patternId, featureId } = await promotedPattern(t);
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'oops' });
    await drain(t);
    const result = await mod.as.mutation(api.bodyFeatures.reactivate, {
      bodyFeatureId: featureId,
    });
    await drain(t);
    expect(result).toMatchObject({
      bodyFeatureId: featureId,
      undoable: true,
      undoNeedsReason: true,
    });
    const feature = await t.run((ctx) => ctx.db.get(featureId));
    expect(feature).toMatchObject({ active: true });
    expect(feature?.demotedAt).toBeUndefined();
    expect(feature?.demotedByUserId).toBeUndefined();
    for (const m of members) {
      expect((await t.run((ctx) => ctx.db.get(m)))?.promotedToFeatureId).toBe(featureId);
    }
    expect(await t.run((ctx) => ctx.db.get(patternId))).toMatchObject({
      promotedToFeatureId: featureId,
      publiclyVisible: false,
    });
    const row = await newestOn(t, 'bodyFeature', featureId);
    expect(row).toMatchObject({
      action: 'reactivate_body_feature',
      reason: 'Put back on the map',
      metadata: { restored: { source: true, clusters: 1, members: 3 } },
    });
    await expect(
      mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId }),
    ).rejects.toThrow(FEATURE_ON_MAP);
    // Its undo takes it off again: a reason asked, the demote recording anew.
    await expect(mod.as.mutation(api.undo.run, { actionId: row._id })).rejects.toThrow(
      /needs a reason/,
    );
    await mod.as.mutation(api.undo.run, { actionId: row._id, reason: 'no after all' });
    const again = await newestOn(t, 'bodyFeature', featureId);
    expect(again).toMatchObject({ action: 'demote_body_feature', undoesActionId: row._id });
    expect((again.metadata as { prev: unknown }).prev).toEqual({
      source: members[0],
      clusters: [patternId],
      members: 3,
    });
  });

  test('a member promoted to another feature since keeps its new link; the rest come back', async () => {
    const t = harness();
    const { mod, members, featureId } = await promotedPattern(t);
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'oops' });
    await drain(t);
    const taken = members[2] as Id<'hazards'>;
    const other = await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: taken,
      type: 'gas_hole',
      reason: 'its own thing',
    });
    await mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId, reason: 'r' });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(taken)))?.promotedToFeatureId).toBe(other);
    expect(
      (await t.run((ctx) => ctx.db.get(members[1] as Id<'hazards'>)))?.promotedToFeatureId,
    ).toBe(featureId);
    expect((await newestOn(t, 'bodyFeature', featureId)).metadata).toMatchObject({
      // Every member the demote's job walked, handed back; the job keeps a taken one's new link.
      restored: { source: true, clusters: 1, members: 3 },
    });
  });

  test('refused whole when its pattern or pin was promoted again, or its pattern suppressed, since', async () => {
    for (const [take, words] of [
      ['pattern', FEATURE_PATTERN_REPROMOTED],
      ['pin', FEATURE_PIN_REPROMOTED],
      ['suppress', FEATURE_PATTERN_SUPPRESSED],
      ['lake', FEATURE_LAKE_GONE],
    ] as const) {
      const t = harness();
      const { mod, members, patternId, featureId, id } = await promotedPattern(t);
      await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'r' });
      await drain(t);
      if (take === 'pattern') {
        await mod.as.mutation(api.recurrence.promoteFromRecurrence, {
          recurrenceId: patternId,
          type: 'delta',
          reason: 'again',
        });
      } else if (take === 'pin') {
        await mod.as.mutation(api.bodyFeatures.promote, {
          hazardId: members[0] as Id<'hazards'>,
          type: 'gas_hole',
          reason: 'again',
        });
      } else if (take === 'suppress') {
        await mod.as.mutation(api.recurrence.suppress, { recurrenceId: patternId, reason: 'r' });
      } else {
        await t.run((ctx) => ctx.db.patch(id, { dedupStatus: 'merged' }));
      }
      await drain(t);
      const before = await t.run((ctx) => ctx.db.query('hazards').collect());
      await expect(
        mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId }),
      ).rejects.toThrow(words);
      // Nothing was written: the feature stays off, every pin as it was.
      expect((await t.run((ctx) => ctx.db.get(featureId)))?.active).toBe(false);
      expect(await t.run((ctx) => ctx.db.query('hazards').collect())).toEqual(before);
      // The item says so in its can, and History's undo of the demote refuses in the same words.
      expect((await item(mod, featureId)).item).toMatchObject({
        can: { reactivateFeature: words },
      });
      // Its list row offers nothing, so it can't read *Reactivate* as allowed where the item refuses.
      const [row] = (await page(mod, { tab: 'demoted' })).rows;
      expect(row && 'can' in row && row.can).toEqual({});
      const demote = (await t.run((ctx) => ctx.db.query('moderationActions').collect())).find(
        (r) => r.action === 'demote_body_feature',
      );
      await expect(
        mod.as.mutation(api.undo.run, { actionId: demote?._id as Id<'moderationActions'> }),
      ).rejects.toThrow(/Something changed this since|demote that one first|unsuppress|merged/);
    }
  });

  test('a demote from before what it cleared was recorded refuses, in words, both ways back', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const id = await lake(t, 'Shelburne Pond');
    const featureId = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: id,
        type: 'delta',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 20,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        addedByUserId: mod.id,
        active: false,
        createdAt: NOW,
      }),
    );
    const old = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: mod.id,
        action: 'demote_body_feature',
        targetType: 'bodyFeature',
        targetId: featureId,
        reason: 'before B01-7d',
        metadata: { priorActive: true },
        createdAt: NOW,
      }),
    );
    await expect(
      mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId }),
    ).rejects.toThrow(FEATURE_DEMOTE_UNRECORDED);
    await expect(mod.as.mutation(api.undo.run, { actionId: old })).rejects.toThrow(PREDATES);
    expect((await item(mod, featureId)).item).toMatchObject({
      can: { reactivateFeature: FEATURE_DEMOTE_UNRECORDED },
    });
    expect((await page(mod, { tab: 'demoted' })).rows[0]).toMatchObject({ can: {} });
  });

  test('History: promote ↔ demote ↔ reactivate, every link back each way', async () => {
    const t = harness();
    const { mod, members, patternId, featureId } = await promotedPattern(t);
    const promote = await newestOn(t, 'bodyFeature', featureId);
    await mod.as.mutation(api.undo.run, { actionId: promote._id, reason: 'not yet' });
    await drain(t);
    const demote = await newestOn(t, 'bodyFeature', featureId);
    expect(demote.action).toBe('demote_body_feature');
    for (const m of members) {
      expect((await t.run((ctx) => ctx.db.get(m)))?.promotedToFeatureId).toBeUndefined();
    }
    await mod.as.mutation(api.undo.run, { actionId: demote._id });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(featureId)))?.active).toBe(true);
    for (const m of members) {
      expect((await t.run((ctx) => ctx.db.get(m)))?.promotedToFeatureId).toBe(featureId);
    }
    expect((await t.run((ctx) => ctx.db.get(patternId)))?.promotedToFeatureId).toBe(featureId);
    // The demote is undone: offered no more.
    await expect(mod.as.mutation(api.undo.run, { actionId: demote._id })).rejects.toThrow(
      /already been undone/,
    );
  });
});

// ── Hazard *Unmerge* (GR47) ───────────────────────────────────────────────────────────────────────

describe('a lit hazard’s folded pins and their unmerge (GR47)', () => {
  const eastOf = (meters: number) => ({
    type: 'Point' as const,
    coordinates: [0.5 + meters / 111_320, 0.5],
  });

  /** Two skaters' pins a few meters apart on one lake, the second folded into the first. */
  async function merged() {
    const t = harness();
    const waterBodyId = await lake(t, 'Shelburne Pond');
    const alex = await person(t, 'Alex Marsh', 'member');
    const sam = await person(t, 'Sam Ortiz', 'member');
    const mod = await person(t, 'Avery Lindqvist');
    const args = {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      radiusMeters: 40,
    };
    const first = await alex.as.mutation(api.hazards.create, { ...args, geometry: eastOf(0) });
    const second = await sam.as.mutation(api.hazards.create, { ...args, geometry: eastOf(5) });
    await foldTogether(t, first, second);
    const loser = (await t.run((ctx) => ctx.db.query('hazards').collect())).find(
      (h) => h.mergedIntoHazardId !== undefined,
    );
    if (!loser) throw new Error('the pins did not merge');
    return { t, waterBodyId, alex, sam, mod, first, loser, args };
  }

  test('foldedInto names each folded pin, who reported it and the merge that folded it', async () => {
    const { mod, sam, first, loser, alex } = await merged();
    const folded = await mod.as.query(api.hazards.foldedInto, { hazardId: first });
    expect(folded).toEqual({
      capped: false,
      pins: [
        {
          hazard: loser._id,
          type: 'open_water',
          reportedAt: loser.firstReportedAt,
          reportedBy: { userId: sam.id, displayName: 'Sam Ortiz' },
          merge: { actionId: expect.any(String), at: expect.any(Number), by: null },
        },
      ],
    });
    expect(await mod.as.query(api.hazards.foldedInto, { hazardId: loser._id })).toEqual({
      pins: [],
      capped: false,
    });
    await expect(alex.as.query(api.hazards.foldedInto, { hazardId: first })).rejects.toThrow(
      /Requires/,
    );
  });

  test('foldedInto reads at most twenty, and says it stopped', async () => {
    const t = harness();
    const id = await lake(t, 'Shelburne Pond');
    const mod = await person(t, 'Avery Lindqvist');
    const survivor = await pin(t, id, mod.id, NOW - DAY, { status: 'active' });
    for (let i = 0; i < 21; i++) {
      await pin(t, id, mod.id, NOW - DAY + i, { mergedIntoHazardId: survivor });
    }
    const folded = await mod.as.query(api.hazards.foldedInto, { hazardId: survivor });
    expect(folded.pins).toHaveLength(20);
    expect(folded.capped).toBe(true);
    expect(folded.pins[0]?.merge).toBeNull();
  });

  test('the unmerge answers its row and records prev; its undo merges exactly back', async () => {
    const { t, mod, first, loser, waterBodyId, alex } = await merged();
    const before = await t.run((ctx) => ctx.db.get(first));
    const result = await mod.as.mutation(api.hazards.unmerge, {
      hazardId: loser._id,
      reason: 'two ridges',
    });
    expect(result).toMatchObject({ hazardId: loser._id, undoable: true, undoNeedsReason: true });
    const row = await newestOn(t, 'hazard', loser._id);
    expect(row._id).toBe(result.actionId);
    expect(row.metadata).toEqual({
      survivorId: first,
      prev: { loserNoMergeWith: [], survivorNoMergeWith: [], waterBodyId },
    });
    expect((await t.run((ctx) => ctx.db.get(loser._id)))?.noMergeWith).toEqual([first]);
    expect(await alex.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(2);
    await mod.as.mutation(api.undo.run, { actionId: row._id, reason: 'one ridge' });
    const again = await t.run((ctx) => ctx.db.get(loser._id));
    expect(again?.mergedIntoHazardId).toBe(first);
    // The entries the unmerge added are gone; the survivor's footprint is the union again.
    expect(again?.noMergeWith).toEqual([]);
    const survivor = await t.run((ctx) => ctx.db.get(first));
    expect(survivor?.noMergeWith).toEqual([]);
    expect(survivor?.clippedFootprint).toEqual(before?.clippedFootprint);
    // An earlier unmerge's own entry stays: the re-merge takes back one entry, its own.
    await t.run((ctx) => ctx.db.patch(loser._id, { noMergeWith: [first] }));
    await mod.as.mutation(api.hazards.unmerge, { hazardId: loser._id, reason: 'apart again' });
    expect((await t.run((ctx) => ctx.db.get(loser._id)))?.noMergeWith).toEqual([first, first]);
    const second = await newestOn(t, 'hazard', loser._id);
    await mod.as.mutation(api.undo.run, { actionId: second._id, reason: 'together' });
    expect((await t.run((ctx) => ctx.db.get(loser._id)))?.noMergeWith).toEqual([first]);
  });

  test('the re-merge refuses a pin merged elsewhere, hidden, moved, holding others — or a survivor merged', async () => {
    for (const change of ['elsewhere', 'hidden', 'moved', 'holds', 'survivor'] as const) {
      const { t, mod, first, loser, waterBodyId, alex, args } = await merged();
      await mod.as.mutation(api.hazards.unmerge, { hazardId: loser._id, reason: 'two' });
      const row = await newestOn(t, 'hazard', loser._id);
      const third = await alex.as.mutation(api.hazards.create, {
        ...args,
        geometry: { type: 'Point', coordinates: [0.9, 0.9] },
      });
      const other = await lake(t, 'Lake Iroquois', [2, 2]);
      const words = {
        elsewhere: REMERGE_MERGED_ELSEWHERE,
        hidden: REMERGE_HIDDEN,
        moved: REMERGE_MOVED,
        holds: REMERGE_HOLDS_OTHERS,
        survivor: REMERGE_SURVIVOR_MERGED,
      }[change];
      await t.run(async (ctx) => {
        if (change === 'elsewhere') await ctx.db.patch(loser._id, { mergedIntoHazardId: third });
        if (change === 'hidden') await ctx.db.patch(first, { moderationStatus: 'hidden' });
        if (change === 'moved') await ctx.db.patch(loser._id, { waterBodyId: other });
        if (change === 'holds') await ctx.db.patch(third, { mergedIntoHazardId: loser._id });
        if (change === 'survivor') await ctx.db.patch(first, { mergedIntoHazardId: third });
      });
      // History's own refusal (the undo engine's) or the re-merge's: never a half-done merge.
      await expect(
        mod.as.mutation(api.undo.run, { actionId: row._id, reason: 'r' }),
      ).rejects.toThrow(new RegExp(`${words.replace(/[.;]/g, '.')}|Something changed`));
      expect((await t.run((ctx) => ctx.db.get(loser._id)))?.noMergeWith).toContain(first);
      void waterBodyId;
      // The rule, asked directly, says the change's own words.
      const refused = await t.run(async (ctx) => {
        const l = await ctx.db.get(loser._id);
        const s = await ctx.db.get(first);
        const prev = merge.unmergePrevOf(row);
        if (prev === null) throw new Error('no prev');
        return merge.remergeRefusal(ctx, l, s, prev);
      });
      expect(refused).toBe(words);
    }
  });

  test('an unmerge from before it recorded prev refuses its undo in words', async () => {
    const { t, mod, loser } = await merged();
    await mod.as.mutation(api.hazards.unmerge, { hazardId: loser._id, reason: 'two' });
    const row = await newestOn(t, 'hazard', loser._id);
    await t.run((ctx) =>
      ctx.db.patch(row._id, { metadata: { survivorId: loser.mergedIntoHazardId } }),
    );
    await expect(mod.as.mutation(api.undo.run, { actionId: row._id, reason: 'r' })).rejects.toThrow(
      PREDATES,
    );
  });

  test('History’s undo of an automatic merge is the unmerge, and its undo the re-merge', async () => {
    const { t, mod, first, loser } = await merged();
    const automatic = await newestOn(t, 'hazard', loser._id);
    expect(automatic).toMatchObject({ action: 'merge_hazards' });
    expect(automatic.actorId).toBeUndefined();
    await mod.as.mutation(api.undo.run, { actionId: automatic._id });
    const unmerge = await newestOn(t, 'hazard', loser._id);
    expect(unmerge).toMatchObject({ action: 'unmerge_hazards', undoesActionId: automatic._id });
    await mod.as.mutation(api.undo.run, { actionId: unmerge._id, reason: 'one' });
    expect((await t.run((ctx) => ctx.db.get(loser._id)))?.mergedIntoHazardId).toBe(first);
    expect(await newestOn(t, 'hazard', loser._id)).toMatchObject({
      action: 'merge_hazards',
      actorId: mod.id,
      undoesActionId: unmerge._id,
    });
  });
});

// ── The Hazards tab's two counts (GR49) ───────────────────────────────────────────────────────────

describe('where a lake’s patterns wait (GR49)', () => {
  test('in this season’s pass (its open pattern tasks), and the rest waiting for next July', async () => {
    const t = harness();
    const mod = await person(t, 'Avery Lindqvist');
    const id = await lake(t, 'Shelburne Pond');
    const p = await pin(t, id, mod.id, NOW - 365 * DAY);
    const patterns: Id<'hazardRecurrence'>[] = [];
    for (let i = 0; i < 3; i++) patterns.push(await pattern(t, id, [p], [NOW - 365 * DAY]));
    const suppressed = await pattern(t, id, [p], [NOW - 365 * DAY]);
    await t.run(async (ctx) => {
      await ctx.db.patch(suppressed, { suppressedAt: NOW });
      const subjectId = patterns[0] as string;
      await ctx.db.insert('corpusTasks', {
        key: passTaskKey('pattern', 2026, subjectId),
        kind: 'pattern',
        lane: 'recurrence',
        facet: 'twoOrMore',
        status: 'open',
        rankKey: -1,
        filedAt: NOW,
        waterBodyId: id,
        subjectId,
        season: 2026,
        refreshedAt: NOW,
      });
    });
    expect(await mod.as.query(api.recurrence.waitingCountForBody, { waterBodyId: id })).toEqual({
      inPass: 1,
      waiting: 2,
      capped: false,
    });
  });
});

// ── D3 (GR50) ─────────────────────────────────────────────────────────────────────────────────────

describe('every word these write or refuse with (D3, GR50)', () => {
  test('carries no banned stem: nothing about the ice, its state or what is to come', () => {
    const said = [
      ...(Object.values(featureRule) as unknown[]).filter(
        (v): v is string => typeof v === 'string',
      ),
      ...(Object.values(merge) as unknown[]).filter((v): v is string => typeof v === 'string'),
      'Put back on the map',
    ];
    expect(said.length).toBeGreaterThan(12);
    for (const words of said) expect(words, words).not.toMatch(BANNED);
  });

  test('the stems catch what they are for', () => {
    for (const bad of ['the ice is safe', 'will form here', 'clear of hazards', 'skateable']) {
      expect(bad).toMatch(BANNED);
    }
  });
});
