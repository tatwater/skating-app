import {
  CROSSING_REACH_M,
  distanceToPolygonMeters,
  type HazardShape,
  hazardFootprint,
  MERGE_GROUP_MAX,
  middleOfDrawing,
  NOTIFICATION_PREF_DEFAULTS,
  onCrossable,
  tellHazardsApart,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { REFILE_TOO_MUCH } from './hazards';
import { drawnShapeOf } from './lib/crossingTies';
import {
  mergeHazards,
  REMERGE_HOLDS_OTHERS,
  REMERGE_TOO_MUCH,
  UNMERGE_TOO_MUCH,
} from './lib/hazardMerge';
import schema from './schema';

/**
 * Hazards folded into one another, however deep and in whatever order they came (D80, D566). Folded straight
 * through `mergeHazards`, whoever decides on a merge: what's under test is what the map draws after one.
 */

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2027, 0, 16, 17);
const M = 1 / 111_320;
/** This many meters east and north of the middle of the lake, whose east shore is 5 km off. */
const pos = (east: number, north = 0): [number, number] => [0.5 + east * M, 0.5 + north * M];

const line = (from: number, to: number, north = 0) => ({
  type: 'pressure_ridge' as const,
  geometryKind: 'line' as const,
  geometry: { type: 'LineString' as const, coordinates: [pos(from, north), pos(to, north)] },
  bufferMeters: 15,
});
const spot = (east: number, north = 0, radiusMeters = 40) => ({
  type: 'open_water' as const,
  geometryKind: 'point_radius' as const,
  geometry: { type: 'Point' as const, coordinates: pos(east, north) },
  radiusMeters,
});

const pond = (maxEast: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      pos(-5000, -5000),
      pos(maxEast, -5000),
      pos(maxEast, 5000),
      pos(-5000, 5000),
      pos(-5000, -5000),
    ],
  ],
});

async function world() {
  const t = convexTest(schema, modules);
  const body = (name: string, polygon: Polygon) =>
    t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name,
        searchText: name,
        type: 'lakePond',
        source: 'osm',
        polygon,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        dedupStatus: 'clean',
        createdAt: NOW,
      }),
    );
  const lake = await body('Shelburne Pond', pond(5000));
  const person = async (subject: string, role: 'member' | 'moderator' = 'member') => {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: subject,
        username: subject,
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
  };
  const mod = await person('mod', 'moderator');
  // One person's: nothing joins those by itself, so each test says what's folded into what.
  const sam = await person('sam');
  const row = async (id: Id<'hazards'>) => (await t.run((ctx) => ctx.db.get(id))) as Doc<'hazards'>;
  const draw = (
    drawing: ReturnType<typeof line> | ReturnType<typeof spot>,
    more: Partial<{ crossesHazardId: Id<'hazards'>; type: 'ridge_crossing' }> = {},
  ) => {
    vi.setSystemTime(Date.now() + 60_000);
    return sam.as.mutation(api.hazards.create, { waterBodyId: lake, ...drawing, ...more });
  };
  /** By a moderator, or by nobody: a merge no person made has no actor. */
  const fold = async (
    survivor: Id<'hazards'>,
    loser: Id<'hazards'>,
    by: { actorId?: Id<'profiles'> } = { actorId: mod.id },
  ) => {
    const [kept, folded] = [await row(survivor), await row(loser)];
    return t.run((ctx) => mergeHazards(ctx, kept, folded, { ...by, reason: 'One of them.' }));
  };
  return {
    t,
    lake,
    mod,
    sam,
    body,
    row,
    draw,
    fold,
    unfold: (id: Id<'hazards'>) =>
      mod.as.mutation(api.hazards.unmerge, { hazardId: id, reason: 'Two of them.' }),
    listed: () => sam.as.query(api.hazards.listForBody, { waterBodyId: lake }),
    /** What's drawn for it: the outline as stored, or its own when none is. */
    drawn: async (id: Id<'hazards'>) => shownOf(await row(id)),
  };
}
type World = Awaited<ReturnType<typeof world>>;

const shownOf = (h: Doc<'hazards'>) =>
  (h.clippedFootprint as Polygon | MultiPolygon | undefined) ?? hazardFootprint(drawnShapeOf(h));

const cornersOf = (outline: Polygon | MultiPolygon): number[][] =>
  outline.type === 'Polygon' ? outline.coordinates.flat() : outline.coordinates.flat(2);

/**
 * How far outside `outline` the furthest corner of `drawing` is, in meters. Of the ones on the lake: a drawing a
 * hair over the shore is kept whole by itself (`clipFootprintToBody`), and may be cut there with others.
 */
const outside = (drawing: Polygon | MultiPolygon, outline: Polygon | MultiPolygon): number =>
  Math.max(
    0,
    ...cornersOf(drawing)
      .filter(([lng = 0]) => lng <= pos(5000)[0])
      .map(([lng = 0, lat = 0]) => distanceToPolygonMeters({ lat, lng }, outline)),
  );
/** How far east of the middle an outline goes, in whole meters. */
const eastOf = (outline: Polygon | MultiPolygon) =>
  Math.round((Math.max(...cornersOf(outline).map(([lng = 0]) => lng)) - 0.5) / M);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('how big a hazard is said to be', () => {
  /** A stretch of the east shore, `out` meters deep. */
  const shore = (from: number, to: number, out: number) => ({
    type: 'thin_ice' as const,
    geometryKind: 'polygon' as const,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          pos(5000 - out, from),
          pos(5000 + out, from),
          pos(5000 + out, to),
          pos(5000 - out, to),
          pos(5000 - out, from),
        ],
      ],
    },
    bufferMeters: 0,
  });

  test('with a deeper one folded in, every list says an area as wide as both, until it’s taken out', async () => {
    const w = await world();
    const kept = await w.draw(shore(0, 268, 40));
    const inside = await w.draw(shore(50, 200, 25));
    const deeper = await w.draw(shore(0, 268, 60));
    const longer = await w.draw(shore(200, 500, 40));
    /** In the lake's list and on its page, by what was drawn, and in a report's, by what the server made of it. */
    const said = async () => {
      const row = (await w.listed()).find((h) => h._id === kept);
      const page = await w.sam.as.query(api.hazards.get, { hazardId: kept });
      const own = await w.sam.as.query(api.hazards.listOwn, { hazardIds: [kept] });
      const words = [row, page].map((h) => {
        if (!h) throw new Error('it is on the map');
        const { type, clippedFootprint } = h;
        return tellHazardsApart([{ id: 'a', type, shape: drawnShapeOf(h), clippedFootprint }]);
      });
      const all = [...words, tellHazardsApart(own.hazards.map((h) => ({ ...h, id: 'a' })))].map(
        (told) => told.get('a')?.drawn,
      );
      expect(new Set(all).size).toBe(1);
      return all[0];
    };
    const alone = 'A stretch of shore about 875 ft long, reaching about 130 ft out';
    expect(await said()).toBe(alone);
    await w.fold(kept, inside);
    expect(await said()).toBe(alone);
    // 268 m along and 60 out from the shore, which is 901 ft corner to corner: it's the drawing's own, half on
    // land, that was wider.
    await w.fold(kept, deeper);
    expect(await said()).toBe('An area about 915 ft across');
    await w.fold(kept, longer);
    expect(await said()).toBe('An area about 1,650 ft across');
    // In the order nobody would take them out in.
    await w.unfold(deeper);
    expect(await said()).toBe('An area about 1,650 ft across');
    await w.unfold(longer);
    expect(await said()).toBe(alone);
    await w.unfold(inside);
    expect(await said()).toBe(alone);
  });
});

describe('a hazard with others folded in, folded in itself', () => {
  test('a report seen earlier that arrives late keeps every drawing under it on the map', async () => {
    const w = await world();
    const [first, longer, earlier] = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(0, 1000, 5)),
    ];
    await w.fold(first, longer);
    expect(eastOf(await w.drawn(first))).toBe(1515);
    // Until this it took in only what the first had been drawn as, and the ridge went back to 1,000 m.
    await w.fold(earlier, first);
    expect(eastOf(await w.drawn(earlier))).toBe(1515);
    const [listed, ...rest] = await w.listed();
    expect(rest).toEqual([]);
    expect(listed?._id).toBe(earlier);
    expect(Math.round(((listed?.bbox.maxLng ?? 0) - 0.5) / M)).toBe(1515);
    // The lines it's drawn from are the same ones, for whoever marks a crossing on it.
    expect(listed?.foldedDrawings).toHaveLength(2);
  });

  test('taken apart, each is drawn as it was before, wherever in the chain it was', async () => {
    const w = await world();
    const ids = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(-300, 900, 5)),
      await w.draw(line(4500, 5200)),
    ] as [Id<'hazards'>, Id<'hazards'>, Id<'hazards'>, Id<'hazards'>];
    const [a, b, c, d] = ids;
    const alone = new Map<string, Doc<'hazards'>>();
    for (const id of ids) alone.set(id, await w.row(id));
    const asBefore = async (id: Id<'hazards'>) => {
      const { clippedFootprint, bbox } = await w.row(id);
      const before = alone.get(id);
      expect({ clippedFootprint, bbox }).toEqual({
        clippedFootprint: before?.clippedFootprint,
        bbox: before?.bbox,
      });
    };
    await w.fold(a, b, {});
    await w.fold(c, a);
    await w.fold(d, c);
    // The console's map of the first merge shows what the map has for it: the one three links up.
    const merge = await w.t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).find((action) => action.targetId === b),
    );
    const shapes = await w.mod.as.query(api.hazardMerges.shapes, { actionId: merge?._id ?? '' });
    expect(shapes?.kept?.shown).toEqual((await w.row(d)).clippedFootprint);
    // The deepest first: the one left on the map three links up stops warning where only that was.
    await w.unfold(b);
    await asBefore(b);
    const itsOwn = shownOf(alone.get(a) as Doc<'hazards'>);
    expect(outside(itsOwn, await w.drawn(d))).toBeLessThan(0.01);
    const [west, east] = [await w.drawn(d), 1300];
    expect(distanceToPolygonMeters({ lng: pos(east)[0], lat: pos(east)[1] }, west)).toBeGreaterThan(
      200,
    );
    // Then the middle, which comes back with what's still in it.
    await w.unfold(c);
    await asBefore(d);
    expect(outside(itsOwn, await w.drawn(c))).toBeLessThan(0.01);
    await w.unfold(a);
    await asBefore(a);
    await asBefore(c);
    expect((await w.listed()).map((h) => h._id).sort()).toEqual([...ids].sort());
  });

  test('a pin that comes back holds what was folded into it, and its merge back is refused in words', async () => {
    const w = await world();
    const [a, b, c] = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(0, 700)),
    ];
    await w.fold(a, b);
    await w.fold(c, a);
    await w.unfold(a);
    expect(eastOf(await w.drawn(a))).toBe(1515);
    expect(eastOf(await w.drawn(c))).toBe(715);
    const unmerge = await w.t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).find(
        (action) => action.action === 'unmerge_hazards',
      ),
    );
    await expect(
      w.mod.as.mutation(api.undo.run, { actionId: unmerge?._id as never, reason: 'One.' }),
    ).rejects.toThrow(REMERGE_HOLDS_OTHERS);
  });

  test('a pin that went when the one it was in is gone from the record still comes back', async () => {
    const w = await world();
    const [a, b] = [await w.draw(line(0, 1000)), await w.draw(line(0, 1500))];
    await w.fold(a, b);
    await w.t.run((ctx) => ctx.db.delete(a));
    await w.unfold(b);
    expect((await w.listed()).map((h) => h._id)).toEqual([b]);
  });

  test('two that name each other are found once each, and read to an end', async () => {
    const w = await world();
    const [a, b] = [await w.draw(line(0, 1000)), await w.draw(line(0, 1500))];
    await w.t.run(async (ctx) => {
      await ctx.db.patch(a, { mergedIntoHazardId: b });
      await ctx.db.patch(b, { mergedIntoHazardId: a });
    });
    const { foldedPins } = await import('./lib/hazardMerge');
    expect((await w.t.run((ctx) => foldedPins(ctx, a))).map((pin) => pin._id)).toEqual([b]);
    const { foldedAmong } = await import('./lib/crossingShown');
    const rows = [await w.row(a), await w.row(b)] as [Doc<'hazards'>, Doc<'hazards'>];
    expect(foldedAmong(rows)(rows[0]).map((pin) => pin._id)).toEqual([b]);
    expect(await w.listed()).toEqual([]);
  });
});

describe('what’s too much to draw as one', () => {
  test('as many as fit are one, and one more stays a hazard of its own with nothing changed', async () => {
    const w = await world();
    const ids: Id<'hazards'>[] = [];
    // A chain as deep as a group can be: each seen earlier than the last.
    for (let i = 0; i < MERGE_GROUP_MAX; i++) ids.push(await w.draw(spot(i * 30)));
    for (let i = 1; i < ids.length; i++)
      expect(await w.fold(ids[i] as Id<'hazards'>, ids[i - 1] as Id<'hazards'>)).toBe(true);
    const top = ids.at(-1) as Id<'hazards'>;
    const all = await w.drawn(top);
    for (const id of ids)
      expect(outside(hazardFootprint(drawnShapeOf(await w.row(id))), all)).toBeLessThan(0.01);
    // A link to the first of them still finds the one that's up.
    expect(await w.sam.as.query(api.hazards.get, { hazardId: ids[0] as never })).toMatchObject({
      _id: top,
    });

    const oneMore = await w.draw(spot(600));
    const before = [await w.row(top), await w.row(oneMore)];
    expect(await w.fold(top, oneMore)).toBe(false);
    expect(await w.fold(oneMore, top)).toBe(false);
    expect([await w.row(top), await w.row(oneMore)]).toEqual(before);
    expect(await w.listed()).toHaveLength(2);
  }, 60_000);

  test('too much detail isn’t joined, however few they are', async () => {
    const w = await world();
    const ragged = (north: number) => ({
      ...line(0, 0),
      geometry: {
        type: 'LineString' as const,
        coordinates: Array.from({ length: 100 }, (_, i) =>
          pos(i * 9, north + 30 * Math.sin(i * 1.3 + north)),
        ),
      },
    });
    const [a, b, c] = [await w.draw(ragged(0)), await w.draw(ragged(20)), await w.draw(ragged(40))];
    expect(await w.fold(a, b)).toBe(true);
    expect(await w.fold(a, c)).toBe(false);
    expect((await w.row(c)).mergedIntoHazardId).toBeUndefined();
  }, 60_000);

  test('a merge put back that no longer fits is refused in words, and the pair stays as it was', async () => {
    const w = await world();
    const kept = await w.draw(spot(0));
    const apart = await w.draw(spot(10));
    await w.fold(kept, apart);
    await w.unfold(apart);
    for (let i = 1; i < MERGE_GROUP_MAX; i++) await w.fold(kept, await w.draw(spot(i * 20)));
    const before = [await w.row(kept), await w.row(apart)];
    const unmerge = await w.t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).find(
        (action) => action.action === 'unmerge_hazards',
      ),
    );
    await expect(
      w.mod.as.mutation(api.undo.run, { actionId: unmerge?._id as never, reason: 'One.' }),
    ).rejects.toThrow(REMERGE_TOO_MUCH);
    expect([await w.row(kept), await w.row(apart)]).toEqual(before);
  }, 60_000);

  test('a group already bigger than that keeps its outline when one is taken out', async () => {
    const w = await world();
    const kept = await w.draw(spot(0));
    for (let i = 1; i < MERGE_GROUP_MAX; i++) await w.fold(kept, await w.draw(spot(i * 20)));
    const older = [await w.draw(spot(700)), await w.draw(spot(720))] as const;
    await w.t.run(async (ctx) => {
      for (const id of older) await ctx.db.patch(id, { mergedIntoHazardId: kept });
    });
    const before = await w.drawn(kept);
    await w.unfold(older[0]);
    expect(await w.drawn(kept)).toEqual(before);
    expect((await w.listed()).map((h) => h._id).sort()).toEqual([kept, older[0]].sort());
  }, 60_000);

  test('a group inside another that’s bigger than that isn’t taken out with part of it unwarned', async () => {
    const w = await world();
    const [top, nested] = [await w.draw(spot(0)), await w.draw(spot(30))];
    const inside: Id<'hazards'>[] = [];
    for (let i = 0; i < MERGE_GROUP_MAX; i++) inside.push(await w.draw(spot(60 + i * 20)));
    // As the app once left them: the outline of the one inside made without what was folded into it.
    await w.t.run(async (ctx) => {
      for (const id of inside) await ctx.db.patch(id, { mergedIntoHazardId: nested });
      await ctx.db.patch(nested, { mergedIntoHazardId: top });
    });
    const all = () => w.t.run((ctx) => ctx.db.query('hazards').collect());
    const before = await all();
    await expect(w.unfold(nested)).rejects.toThrow(UNMERGE_TOO_MUCH);
    expect(await all()).toEqual(before);
    // Each inside it comes out by itself, and once what's left can be drawn, it does whole.
    await w.unfold(inside[0] as Id<'hazards'>);
    await w.unfold(nested);
    const outline = await w.drawn(nested);
    for (const id of [nested, ...inside.slice(1)])
      expect(outside(hazardFootprint(drawnShapeOf(await w.row(id))), outline)).toBeLessThan(0.01);
  }, 60_000);
});

describe('a crossing on a ridge folded in more than once (D546)', () => {
  /** A ridge whose far end is drawn only by the pin two links down. */
  const nested = async () => {
    const w = await world();
    const [near, far, top] = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(0, 1000, 5)),
    ];
    await w.fold(near, far);
    await w.fold(top, near);
    const cross = (east: number) =>
      w.draw({ ...spot(east, 0, 8) }, { type: 'ridge_crossing', crossesHazardId: top });
    return { ...w, near, far, top, cross };
  };

  test('marked out on that end, it’s that line’s, and up with the ridge', async () => {
    const w = await nested();
    const crossing = await w.cross(1450);
    expect((await w.row(crossing)).crossesHazardId).toBe(w.far);
    expect((await w.listed()).map((h) => h._id).sort()).toEqual([w.top, crossing].sort());
    // Parted, it goes with the line it's on.
    await w.unfold(w.near);
    await w.unfold(w.far);
    expect(await w.sam.as.query(api.hazards.get, { hazardId: crossing })).toMatchObject({
      crossesHazardId: w.far,
    });
  });

  test('isn’t tied through a pin that was taken down, which would take it down too', async () => {
    const w = await nested();
    await w.t.run((ctx) => ctx.db.patch(w.near, { moderationStatus: 'hidden' }));
    const crossing = await w.cross(1450);
    expect((await w.row(crossing)).crossesHazardId).toBe(w.top);
    expect((await w.listed()).map((h) => h._id).sort()).toEqual([w.top, crossing].sort());
  });
});

describe('the repairs that draw a group again', () => {
  /** The lake they were filed under is nowhere near, and the one they're on ends 1,200 m east. */
  const onAnotherLake = async (w: Awaited<ReturnType<typeof world>>) => {
    await w.t.run((ctx) =>
      ctx.db.patch(w.lake, {
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [3, 3],
              [3.1, 3],
              [3.1, 3.1],
              [3, 3],
            ],
          ],
        },
        bbox: { minLat: 3, minLng: 3, maxLat: 3.1, maxLng: 3.1 },
        centroid: { lat: 3.05, lng: 3.05 },
      }),
    );
    const [[west, south], [east, north]] = [pos(-5000, -5000), pos(1200, 5000)];
    await w.t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          name: 'Long Pond',
          type: 'lakePond',
          source: 'osm',
          externalId: 'way/long-pond',
          osmId: 'way/long-pond',
          polygon: pond(1200),
          bbox: { minLat: south, minLng: west, maxLat: north, maxLng: east },
          centroid: { lat: 0.5, lng: 0.5 },
          surfaceAreaSqM: 6.2e7,
          states: ['VT'],
        },
      ],
    });
    return (await w.t.run((ctx) => ctx.db.query('waterBodies').order('desc').first()))
      ?._id as Id<'waterBodies'>;
  };

  test('moved to the lake it’s on, every pin under it goes, each cut to that shore', async () => {
    const w = await world();
    const [a, b, c] = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(0, 800)),
    ];
    await w.fold(a, b);
    await w.fold(c, a);
    const near = await onAnotherLake(w);
    const moved = await w.t.mutation(internal.hazards.refileToFootprintBody, {
      hazardId: c,
      apply: true,
    });
    expect(moved).toMatchObject({ moved: true, now: near });
    for (const id of [a, b, c]) expect((await w.row(id)).waterBodyId).toBe(near);
    expect(eastOf(await w.drawn(c))).toBe(1200);
    expect(eastOf(await w.drawn(b))).toBe(1200);
    // Each under it is its own drawing's, not a group's: it's drawn with what it holds when it comes out.
    expect(eastOf(await w.drawn(a))).toBe(1015);
    await w.unfold(a);
    expect(eastOf(await w.drawn(a))).toBe(1200);
    expect(eastOf(await w.drawn(c))).toBe(815);
  });

  test('one that can’t be drawn on the other lake isn’t moved, and says so', async () => {
    const w = await world();
    const kept = await w.draw(spot(0));
    for (let i = 1; i < MERGE_GROUP_MAX; i++) await w.fold(kept, await w.draw(spot(i * 20)));
    const older = await w.draw(spot(700));
    await w.t.run((ctx) => ctx.db.patch(older, { mergedIntoHazardId: kept }));
    await onAnotherLake(w);
    const all = () => w.t.run((ctx) => ctx.db.query('hazards').collect());
    const before = await all();
    const refile = () =>
      w.t.mutation(internal.hazards.refileToFootprintBody, { hazardId: kept, apply: true });
    await expect(refile()).rejects.toThrow(REFILE_TOO_MUCH);
    expect(await all()).toEqual(before);
    await w.unfold(older);
    expect(await refile()).toMatchObject({ moved: true });
  }, 60_000);

  test('hazards.redrawFolded puts back what an older merge left out, and leaves the rest', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const w = await world();
    const [a, b, c, d, e] = [
      await w.draw(line(0, 1000)),
      await w.draw(line(0, 1500)),
      await w.draw(line(0, 800)),
      await w.draw(line(0, 900, 2000)),
      await w.draw(line(0, 950, 2000)),
    ];
    await w.fold(a, b);
    await w.fold(c, a);
    await w.fold(d, e);
    const right = await w.row(c);
    const other = await w.row(d);
    // As a merge before this left it: its own drawing, and the one folded straight into it.
    await w.t.run((ctx) => ctx.db.patch(c, { clippedFootprint: undefined, bbox: right.bbox }));
    expect(eastOf(await w.drawn(c))).toBe(815);
    const said = vi.spyOn(console, 'log').mockImplementation(() => {});
    const run = async () => {
      await w.t.mutation(internal.hazards.redrawFolded, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      return said.mock.lastCall?.[0];
    };
    expect(await run()).toBe('hazards.redrawFolded: finished, 1 drawn again, 0 too big to');
    expect((await w.row(c)).clippedFootprint).toEqual(right.clippedFootprint);
    expect(await w.row(d)).toEqual(other);
    // One that's past what can be drawn keeps the outline it has, and is counted.
    const more = Array.from({ length: MERGE_GROUP_MAX }, (_, i) => line(0, 1000 + i));
    for (const shape of more) {
      const id = await w.draw(shape);
      await w.t.run((ctx) => ctx.db.patch(id, { mergedIntoHazardId: a, status: 'archived' }));
    }
    expect(await run()).toMatch(/finished, 0 drawn again, [1-9]\d* too big to$/);
    expect((await w.row(c)).clippedFootprint).toEqual(right.clippedFootprint);
    said.mockRestore();
  });
});

test('no order of folding and parting ever leaves out a member’s ice, or a crossing without its ridge', async () => {
  const drawings = fc.array(
    fc.oneof(
      fc
        .tuple(
          fc.integer({ min: -400, max: 400 }),
          fc.integer({ min: 100, max: 900 }),
          fc.integer({ min: -40, max: 40 }),
        )
        .map(([from, long, north]) => line(from, from + long, north)),
      // Some of them over the shore.
      fc.integer({ min: 4500, max: 4980 }).map((from) => line(from, from + 200)),
    ),
    { minLength: 3, maxLength: 6 },
  );
  const steps = fc.array(
    fc.record({ part: fc.boolean(), a: fc.nat(5), b: fc.nat(5), swap: fc.boolean() }),
    { minLength: 4, maxLength: 12 },
  );
  await fc.assert(
    fc.asyncProperty(drawings, steps, async (shapes, order) => {
      vi.setSystemTime(NOW);
      const w = await world();
      const ids: Id<'hazards'>[] = [];
      const crossings: Id<'hazards'>[] = [];
      for (const shape of shapes) {
        const id = await w.draw(shape);
        ids.push(id);
        const [[from = 0] = []] = shape.geometry.coordinates as number[][];
        const middle = Math.round((from - 0.5) / M) + 40;
        const north = Math.round(((shape.geometry.coordinates[0]?.[1] ?? 0.5) - 0.5) / M);
        if (middle < 4900)
          crossings.push(
            await w.draw(
              { ...spot(middle, north, 8) },
              { type: 'ridge_crossing', crossesHazardId: id },
            ),
          );
      }
      const alone = await Promise.all(ids.map(w.row));
      for (const step of order) {
        const id = ids[step.a % ids.length] as Id<'hazards'>;
        if (step.part) {
          if ((await w.row(id)).mergedIntoHazardId === undefined) continue;
          await w.unfold(id);
        } else {
          const other = ids[step.b % ids.length] as Id<'hazards'>;
          const [x, y] = [await topOf(w, id), await topOf(w, other)];
          if (x === y) continue;
          expect(await (step.swap ? w.fold(y, x) : w.fold(x, y))).toBe(true);
        }
        await holdsTogether(w, ids, alone, crossings);
      }
    }),
    { numRuns: 30 },
  );
}, 120_000);

const topOf = async (w: World, id: Id<'hazards'>): Promise<Id<'hazards'>> => {
  const next = (await w.row(id)).mergedIntoHazardId;
  return next === undefined ? id : topOf(w, next);
};

async function holdsTogether(
  w: World,
  ids: readonly Id<'hazards'>[],
  alone: readonly Doc<'hazards'>[],
  crossings: readonly Id<'hazards'>[],
) {
  const holds = new Set<string>();
  for (const [i, id] of ids.entries()) {
    const top = await topOf(w, id);
    if (top !== id) holds.add(top);
    // Everything it warned about by itself is in what's drawn for it now.
    expect(outside(shownOf(alone[i] as Doc<'hazards'>), await w.drawn(top))).toBeLessThan(0.05);
  }
  for (const [i, id] of ids.entries()) {
    const now = await w.row(id);
    if (now.mergedIntoHazardId !== undefined || holds.has(id)) continue;
    // By itself again, it's drawn exactly as it was.
    expect(now.clippedFootprint).toEqual(alone[i]?.clippedFootprint);
    expect(now.bbox).toEqual(alone[i]?.bbox);
  }
  const listed = await w.listed();
  const ridges = listed
    .filter((h) => h.type === 'pressure_ridge')
    .flatMap((h) =>
      [drawnShapeOf(h), ...(h.foldedDrawings ?? [])].map((shape) => ({
        id: h._id,
        type: h.type,
        shape: shape as HazardShape & { geometry: never },
      })),
    );
  for (const id of crossings) {
    const shown = listed.find((h) => h._id === id);
    // Its ridge is always up here, so it always is too, and on a line that's drawn.
    expect(shown).toBeDefined();
    if (shown)
      expect(
        onCrossable(middleOfDrawing(drawnShapeOf(shown)), ridges as never, CROSSING_REACH_M),
      ).not.toBeNull();
  }
}
