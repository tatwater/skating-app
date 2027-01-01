import {
  answerPinWords,
  type ClosedFor,
  CROSSING_NO_ANSWER_WORDS,
  CROSSING_RIDGE_GONE_WORDS,
  CROSSINGS_CHANGED_WORDS,
  CROSSINGS_FOLLOWED,
  type CrossableHazard,
  closedWords,
  crossingAfter,
  crossingOnto,
  drawnHazardKey,
  HAZARD_OFF_WATER_WORDS,
  HAZARD_VERDICTS,
  LIMITS,
  RESHAPE_CLOSED_WORDS,
  RESHAPE_OVERTAKEN_WORDS,
  type ReshapeClosed,
  reshapeUntil,
  revisionHistory,
  sightingKey,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  edit,
  HOUR,
  harness,
  MINUTE,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  reportOf,
  seedBay,
  seedLake,
  seedPerson,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import { withdrawRefusalWords } from './hazardWithdrawal';
import { MAX_BODY_CLUSTERS } from './lib/recurrence';

/**
 * **An author moving or redrawing a hazard they posted**, and what a crossing does when its ridge moves or
 * comes off the map. The two things that can't go wrong: an edit never makes a hazard look newer than it is
 * (D3), and it never moves a place somebody else has put their word to.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

type HazardId = Id<'hazards'>;
const M = 1 / 111_320;
const spot = (east: number, over: object = {}) => ({
  geometryKind: 'point_radius' as const,
  geometry: { type: 'Point' as const, coordinates: [0.5 + east * M, 0.5] },
  radiusMeters: 40,
  ...over,
});
/** A ridge running east from the middle of the lake, `north` meters up from it. */
const line = (north = 0, length = 400) => ({
  geometryKind: 'line' as const,
  geometry: {
    type: 'LineString' as const,
    coordinates: [
      [0.5, 0.5 + north * M],
      [0.5 + length * M, 0.5 + north * M],
    ],
  },
});
const ridgeArgs = (north = 0) => ({ type: 'pressure_ridge' as const, ...line(north) });
/** A crossing on that ridge, halfway along. */
const crossingArgs = (crossesHazardId: HazardId | undefined, north = 0) => ({
  type: 'ridge_crossing' as const,
  geometryKind: 'point_radius' as const,
  geometry: { type: 'Point' as const, coordinates: [0.5 + 200 * M, 0.5 + north * M] },
  radiusMeters: 8,
  ...(crossesHazardId !== undefined ? { crossesHazardId } : {}),
});

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const [author, other, mod] = [
    await seedPerson(t, 'Pat'),
    await seedPerson(t, 'Sam'),
    await seedPerson(t, 'Mod', {}, { role: 'moderator' }),
  ];
  const draw = (who: Person, args: object) =>
    who.as.mutation(api.hazards.create, { waterBodyId: lake, ...args } as never);
  const row = async (id: HazardId): Promise<Doc<'hazards'>> => {
    const hazard = await t.run((ctx) => ctx.db.get(id));
    if (hazard === null) throw new Error('hazard vanished');
    return hazard;
  };
  const reshape = async (hazardId: HazardId, shape: object, over: object = {}, who = author) =>
    who.as.mutation(api.hazardReshape.reshape, {
      hazardId,
      basedOn: (await row(hazardId)).reshapedAt ?? null,
      ...shape,
      ...over,
    } as never);
  const offer = (hazardId: HazardId, who = author) =>
    who.as.query(api.hazardReshape.offer, { hazardId });
  const onMap = async (who = other) =>
    (await who.as.query(api.hazards.listForBody, { waterBodyId: lake })).map((h) => h._id);
  const vote = (hazardId: HazardId, who: Person, verdict: (typeof HAZARD_VERDICTS)[number]) =>
    who.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict,
      via: 'app_open_nearby',
    } as never);
  return { t, lake, author, other, mod, draw, row, reshape, offer, onMap, vote };
}
type World = Awaited<ReturnType<typeof world>>;

const literally = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
/** Closed for this reason, on the card and at the server alike, and the hazard left where it was. */
async function expectClosed(
  w: World,
  hazardId: HazardId,
  why: ReshapeClosed,
  shape = spot(30),
  about: Pick<ClosedFor, 'onCrossing'> = {},
) {
  const before = await w.row(hazardId);
  expect(await w.offer(hazardId)).toEqual({ open: false, why, ...about });
  await expect(w.reshape(hazardId, shape)).rejects.toThrow(
    literally(closedWords(why, { type: before.type, ...about })),
  );
  expect(await w.row(hazardId)).toEqual(before);
}

/** Everything a redraw may change. All else on the row is somebody's word, or a clock. */
const DRAWING = [
  'geometryKind',
  'geometry',
  'radiusMeters',
  'bufferMeters',
  'bbox',
  'clippedFootprint',
  'subAreaId',
  'subAreaName',
  'crossesHazardId',
  'reshapedAt',
  'movedAt',
  'redrawnAt',
] as const;
const besidesItsDrawing = (hazard: Doc<'hazards'>) =>
  Object.fromEntries(
    Object.entries(hazard).filter(([key]) => !(DRAWING as readonly string[]).includes(key)),
  );

describe('moving a hazard you posted', () => {
  test('puts it where you say, keeps where it was, and tells skaters only that it moved and when', async () => {
    const w = await world();
    const id = await w.draw(w.author, { ...pinArgs(), seenAt: NOW - 5 * HOUR });
    expect(await w.offer(id)).toEqual({
      open: true,
      until: reshapeUntil((await w.row(id)).createdAt),
      drawing: spot(0),
      basedOn: null,
      crossings: [],
    });
    vi.setSystemTime(NOW + HOUR);
    const before = await w.row(id);
    expect(await w.reshape(id, spot(100, { radiusMeters: 25 }))).toEqual({
      changed: true,
      crossings: { moved: 0, removed: 0 },
    });
    const after = await w.row(id);
    expect(after).toMatchObject({
      ...spot(100, { radiusMeters: 25 }),
      reshapedAt: expect.any(Number),
    });
    expect(after.bbox.minLng).toBeGreaterThan(before.bbox.minLng);

    // A skater's copy says when it was moved and nothing of where it was; a moderator's says how far.
    expect([before.movedAt, before.redrawnAt]).toEqual([undefined, undefined]);
    expect([after.movedAt, after.redrawnAt]).toEqual([after.reshapedAt, after.reshapedAt]);
    const seen = await w.other.as.query(api.hazards.get, { hazardId: id });
    expect(seen).toMatchObject({ movedAt: after.movedAt, redrawnAt: after.redrawnAt });
    expect(seen).not.toHaveProperty('reshapedAt');
    const listed = await w.other.as.query(api.hazards.listForBody, { waterBodyId: w.lake });
    expect(listed[0]).not.toHaveProperty('reshapedAt');
    const target = { targetType: 'hazard' as const, targetId: id };
    const history = await w.mod.as.query(api.contentRevisions.listForTarget, target);
    expect(history.editedAt).toBe(after.reshapedAt);
    expect(after.reshapedAt).toBeGreaterThanOrEqual(NOW + HOUR);
    const steps = revisionHistory(history.revisions as never, history.live as never);
    expect(steps[0]?.changes.map((change) => change.after)).toEqual([
      expect.stringMatching(/\(moved about 330 ft\)$/),
      'about 82 ft',
    ]);
    await expect(w.other.as.query(api.contentRevisions.listForTarget, target)).rejects.toThrow();
  });

  test('redrawn in place is a new drawing and not a move, and off the map it says neither', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const served = async () => {
      const seen = await w.other.as.query(api.hazards.get, { hazardId: id });
      return { movedAt: seen?.movedAt, redrawnAt: seen?.redrawnAt };
    };
    expect(await served()).toEqual({});
    const { lastConfirmedAt } = await w.row(id);
    vi.setSystemTime(NOW + HOUR);
    await w.reshape(id, spot(0, { radiusMeters: 90 }));
    expect(await served()).toEqual({ redrawnAt: NOW + HOUR });
    vi.setSystemTime(NOW + 2 * HOUR);
    await w.reshape(id, spot(60, { radiusMeters: 90 }));
    vi.setSystemTime(NOW + 3 * HOUR);
    await w.reshape(id, spot(60));
    expect(await served()).toEqual({ movedAt: NOW + 2 * HOUR, redrawnAt: NOW + 3 * HOUR });
    // Seen and confirmed go by their own clocks, whatever was moved since.
    expect((await w.row(id)).lastConfirmedAt).toBe(lastConfirmedAt);
    await w.t.run((ctx) => ctx.db.patch(id, { status: 'archived' }));
    expect(await served()).toEqual({});
  });

  test('an area that only comes out further from where it began is redrawn, though its middle went', async () => {
    const w = await world();
    const band = (outMeters: number) => ({
      geometryKind: 'polygon' as const,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0.5, 0.5],
            [0.5 + 300 * M, 0.5],
            [0.5 + 300 * M, 0.5 + outMeters * M],
            [0.5, 0.5 + outMeters * M],
            [0.5, 0.5],
          ],
        ],
      },
    });
    const id = await w.draw(w.author, { ...pinArgs(), radiusMeters: undefined, ...band(20) });
    vi.setSystemTime(NOW + HOUR);
    await w.reshape(id, band(80));
    const seen = await w.other.as.query(api.hazards.get, { hazardId: id });
    expect([seen?.movedAt, seen?.redrawnAt]).toEqual([undefined, NOW + HOUR]);
  });

  test('one walked onto other ice a half at a time has moved by the time none of it is where it was', async () => {
    const w = await world();
    // Never quite the same length: carried whole, any of these would be a move by itself.
    const crack = (from: number) => ({
      geometryKind: 'line' as const,
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.5 + from * M, 0.5],
          [0.5 + (from + 200 + from / 9) * M, 0.5],
        ],
      },
    });
    const id = await w.draw(w.author, {
      ...pinArgs({ type: 'pressure_ridge' }),
      radiusMeters: undefined,
      ...crack(0),
    });
    const moved = async (hours: number, from: number) => {
      vi.setSystemTime(NOW + hours * HOUR);
      await w.reshape(id, crack(from));
      return (await w.other.as.query(api.hazards.get, { hazardId: id }))?.movedAt;
    };
    expect(await moved(1, 90)).toBeUndefined();
    expect(await moved(2, 180)).toBe(NOW + 2 * HOUR);
    // From there it's judged by where that move left it.
    expect(await moved(3, 270)).toBe(NOW + 2 * HOUR);
    expect(await moved(4, 360)).toBe(NOW + 4 * HOUR);
  });

  test('every map and list has it at the new place, and nobody has seen it there but its author', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const count = () => w.t.run((ctx) => ctx.db.query('hazardConfirmations').collect());
    const votes = await count();
    await w.reshape(id, line(300));
    const row = await w.row(id);
    const drawn = { geometryKind: 'line', geometry: line(300).geometry, bbox: row.bbox };
    expect(row.bbox.minLat).toBeGreaterThan(0.5 + 200 * M);
    const view = await w.other.as.query(api.hazards.get, { hazardId: id });
    const [listed] = await w.other.as.query(api.hazards.listForBody, { waterBodyId: w.lake });
    const region = await w.other.as.query(api.hazards.listInViewport, {
      viewport: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
    });
    for (const at of [view, listed, region.hazards.find((h) => h._id === id)]) {
      expect(at).toMatchObject({ ...drawn, confirmCount: 0, goneCount: 0 });
      expect(at).not.toHaveProperty('radiusMeters');
    }
    // Out of the view it was in, by the box the map asks with.
    const old = { minLat: 0.4999, minLng: 0.4999, maxLat: 0.5001, maxLng: 0.5001 };
    const there = await w.other.as.query(api.hazards.listInViewport, { viewport: old });
    expect(there.hazards).toEqual([]);
    expect(await count()).toEqual(votes);
  });

  test('from a spot to a line and back leaves nothing of the old drawing behind', async () => {
    const w = await world();
    const id = await w.draw(w.author, { ...pinArgs({ type: 'open_water' }) });
    const kinds = await w.offer(id);
    expect(kinds).toMatchObject({ open: true });
    const area = {
      geometryKind: 'polygon' as const,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0.5, 0.5],
            [0.501, 0.5],
            [0.501, 0.501],
            [0.5, 0.5],
          ],
        ],
      },
    };
    await w.reshape(id, area);
    const drawn = await w.row(id);
    expect(drawn.geometryKind).toBe('polygon');
    expect(drawn).not.toHaveProperty('radiusMeters');
    await w.reshape(id, spot(0));
    expect(await w.row(id)).toMatchObject(spot(0));
  });

  test('takes the name of the bay it’s in now', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await seedBay(w.t, w.lake, w.author.id, 'North Cove');
    await w.reshape(id, spot(10));
    expect((await w.row(id)).subAreaName).toBe('North Cove');
  });

  test('holds the new drawing to the rules a new hazard is held to', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const before = await w.row(id);
    await expect(
      w.reshape(id, spot(0, { geometry: { type: 'Point', coordinates: [3, 3] } })),
    ).rejects.toThrow(literally(HAZARD_OFF_WATER_WORDS));
    await expect(w.reshape(id, spot(0, { radiusMeters: 1e6 }))).rejects.toThrow(
      'Invalid hazard geometry',
    );
    // A kind keeps the shapes it can be drawn as (D51).
    await expect(w.reshape(id, { ...spot(0), geometryKind: 'polygon' })).rejects.toThrow();
    expect(await w.row(id)).toEqual(before);
  });

  test('nothing moved is nothing changed, and a save sent twice is one', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const none = { changed: false, crossings: { moved: 0, removed: 0 } };
    expect(await w.reshape(id, spot(0))).toEqual(none);
    await w.reshape(id, spot(50));
    // Its answer never came back, so it's sent again as it was: somebody has answered since, even.
    await w.vote(id, w.other, 'still_there');
    expect(await w.reshape(id, spot(50), { basedOn: null })).toEqual(none);
    expect(await w.t.run((ctx) => ctx.db.query('contentRevisions').collect())).toHaveLength(1);
  });

  test('a stretch of shore keeps the margin it’s stored with, none included', async () => {
    const w = await world();
    const band = (east: number) => ({
      geometryKind: 'polygon' as const,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [300, 0],
            [300, 12],
            [0, 12],
            [0, 0],
          ].map(([e = 0, n = 0]) => [0.5 + (e + east) * M, 0.5 + n * M]),
        ],
      },
    });
    for (const [bufferMeters, north] of [
      [0, 0],
      [10, 1],
    ] as const) {
      const at = (east: number) => ({ ...band(east + north * 2000), bufferMeters });
      const id = await w.draw(w.author, { type: 'thin_ice', ...at(0) });
      expect(await w.offer(id)).toMatchObject({ open: true, drawing: at(0) });
      expect(await w.reshape(id, at(0))).toMatchObject({ changed: false });
      expect(await w.reshape(id, at(40))).toMatchObject({ changed: true });
      expect(await w.row(id)).toMatchObject(at(40));
    }
  });

  test('one that came with a report is changed the same way, and its place words go', async () => {
    const w = await world();
    const reportId = await post(w.author, w.lake, {
      accident: undefined,
      hazards: [
        pinArgs({
          description: 'Seen, not skated: Open water, north end',
          type: 'open_water',
        }),
        pinArgs({ description: 'By the big rock' }, 900),
      ],
    });
    const [said, wrote] = (await reportOf(w.t, reportId)).hazardIdsCreated as [HazardId, HazardId];
    await w.t.run((ctx) => ctx.db.patch(said, { fromSighting: 'open_water:N' }));
    // Only its size: it's still where the answer said.
    await w.reshape(said, spot(0, { radiusMeters: 25 }));
    expect((await w.row(said)).description).toBe('Seen, not skated: Open water, north end');
    await w.reshape(said, spot(-300));
    await w.reshape(wrote, spot(700));
    expect((await w.row(said)).description).toBe('Seen, not skated: Open water');
    expect((await w.row(wrote)).description).toBe('By the big rock');
    expect((await w.row(said)).originReportId).toBe(reportId);
  });

  test('the report whose answer put it up stops saying where it was, till that answer is changed', async () => {
    const w = await world();
    const open = { type: 'open' as const, where: { sector: 'N' as const } };
    const key = sightingKey(open);
    const reportId = await post(w.author, w.lake, {
      accident: undefined,
      observedFrom: 'shore',
      sightings: [open],
      hazards: [pinArgs({ type: 'open_water' })],
    });
    const [id] = (await reportOf(w.t, reportId)).hazardIdsCreated as [HazardId];
    await w.t.run((ctx) => ctx.db.patch(id, { fromSighting: key }));
    const moved = async () => (await reportOf(w.t, reportId)).movedSightings;
    const listed = () => w.other.as.query(api.hazards.listForReport, { reportId });

    vi.setSystemTime(NOW + MINUTE);
    await w.reshape(id, spot(0, { radiusMeters: 25 }));
    expect(await moved()).toBeUndefined();
    expect((await listed())[0]).toMatchObject({ redrawnAt: NOW + MINUTE });
    expect((await listed())[0]).not.toHaveProperty('movedAt');

    vi.setSystemTime(NOW + 2 * MINUTE);
    await w.reshape(id, spot(300));
    await w.reshape(id, spot(600));
    expect(await moved()).toEqual([key]);
    // The report's own list says so as the hazard's page does, and nothing once it's off the map.
    expect((await listed())[0]?.movedAt).toBeGreaterThanOrEqual(NOW + 2 * MINUTE);

    await edit(w.author, reportId, { observedFrom: 'shore', sightings: [open] });
    expect(await moved()).toEqual([key]);
    await edit(w.author, reportId, {
      observedFrom: 'shore',
      sightings: [{ type: 'open', where: { sector: 'S' } }],
    });
    expect(await moved()).toEqual([]);

    await w.t.run((ctx) => ctx.db.patch(id, { status: 'archived' }));
    expect((await listed())[0]).not.toHaveProperty('movedAt');
  });
});

describe('a hazard an answer put up, moved, and then taken off the map', () => {
  const [north, south] = [
    { type: 'open' as const, where: { sector: 'N' as const } },
    { type: 'open' as const, where: { sector: 'S' as const } },
  ];
  const key = sightingKey(north);
  async function reported() {
    const w = await world();
    const reportId = await post(w.author, w.lake, {
      accident: undefined,
      observedFrom: 'shore',
      sightings: [north],
    });
    const [id] = (await reportOf(w.t, reportId)).hazardIdsCreated as [HazardId];
    expect((await w.row(id)).fromSighting).toBe(key);
    const takeBack = () => w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: id });
    const says = (sightings: unknown[]) =>
      edit(w.author, reportId, { observedFrom: 'shore', sightings } as never);
    return { ...w, reportId, id, takeBack, says };
  }

  test('is said by its report, to its author alone, till the answer is changed', async () => {
    const w = await reported();
    await w.reshape(w.id, spot(300));
    expect((await reportOf(w.t, w.reportId)).movedThenTakenBack).toBeUndefined();
    await w.takeBack();
    await w.takeBack();
    const read = (reader: typeof w.author) =>
      reader.as.query(api.reports.get, { reportId: w.reportId });
    expect((await read(w.author))?.movedThenTakenBack).toEqual([key]);
    // Nobody else is told. Where it was put first is still said to nobody: only that it's part of the lake.
    const others = await read(w.other);
    expect(others).not.toHaveProperty('movedThenTakenBack');
    for (const one of [await read(w.author), others]) expect(one?.movedSightings).toEqual([key]);
    expect((await reportOf(w.t, w.reportId)).hazardIdsCreated).toEqual([]);

    await w.says([north]);
    expect((await reportOf(w.t, w.reportId)).movedThenTakenBack).toEqual([key]);
    await w.says([south]);
    expect((await reportOf(w.t, w.reportId)).movedThenTakenBack).toEqual([]);
  });

  test('isn’t said of one that was never moved, or that its report has stopped saying', async () => {
    const left = await reported();
    await left.takeBack();
    expect(await reportOf(left.t, left.reportId)).not.toHaveProperty('movedThenTakenBack');

    // Nor of an older one of the same answer, when it's the newer that was moved and is still up.
    const two = await reported();
    await two.t.run((ctx) => ctx.db.patch(two.reportId, { movedSightings: [key] }));
    await two.takeBack();
    expect(await reportOf(two.t, two.reportId)).not.toHaveProperty('movedThenTakenBack');

    // Taking the answer off takes the pin with it, and there's nothing left to say it of.
    const dropped = await reported();
    await dropped.reshape(dropped.id, spot(300));
    await dropped.says([south]);
    expect((await dropped.row(dropped.id)).authorDeletedAt).toBeDefined();
    const after = await reportOf(dropped.t, dropped.reportId);
    expect(after.movedThenTakenBack ?? []).toEqual([]);
  });

  test('is said of one filed with the form as well, to its author alone, and by every edit after', async () => {
    const w = await world();
    const reportId = await post(w.author, w.lake, {
      accident: undefined,
      observedFrom: 'shore',
      hazards: [
        pinArgs({ type: 'pressure_ridge', description: 'By the big rock' }),
        pinArgs({ type: 'open_water' }, 900),
      ],
    });
    const [moved, left] = (await reportOf(w.t, reportId)).hazardIdsCreated as [HazardId, HazardId];
    // One an answer put up, from before those said which.
    const old = await w.draw(
      w.author,
      pinArgs({ description: answerPinWords('Open water') }, 1200),
    );
    await w.t.run(async (ctx) => {
      await ctx.db.patch(old, { originReportId: reportId, movedAt: Date.now() });
      await ctx.db.patch(reportId, { hazardIdsCreated: [moved, left, old] });
    });
    await w.reshape(moved, spot(300));
    for (const hazardId of [moved, moved, left, old])
      await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    const read = (reader: typeof w.author) => reader.as.query(api.reports.get, { reportId });
    const key = drawnHazardKey('pressure_ridge');
    expect((await read(w.author))?.movedThenTakenBack).toEqual([key]);
    // Nothing anybody else is sent says there was a move, what it was of, or where either place was.
    const theirs = {
      report: await read(w.other),
      hazards: await w.other.as.query(api.hazards.listForReport, { reportId }),
      around: await w.other.as.query(api.hazards.aroundReport, { reportId }),
    };
    expect(theirs.report).not.toHaveProperty('movedThenTakenBack');
    expect(theirs.report?.hazardIdsCreated).toEqual([]);
    expect(theirs.hazards).toEqual([]);
    // Nor what its author marked there that day, apart from it or not.
    expect(theirs.around).toMatchObject({ also: [], markedToo: [], onLake: [] });
    expect(JSON.stringify(theirs)).not.toMatch(/drawn:|pressure_ridge|big rock/);

    await edit(w.author, reportId, { observedFrom: 'shore', sightings: [south] });
    expect((await reportOf(w.t, reportId)).movedThenTakenBack).toEqual([key]);
  });

  test('isn’t said of a crossing that only went where its ridge did', async () => {
    const w = await world();
    const reportId = await post(w.author, w.lake, { accident: undefined, hazards: [ridgeArgs()] });
    const [ridge] = (await reportOf(w.t, reportId)).hazardIdsCreated as [HazardId];
    const crossing = await w.draw(w.author, crossingArgs(ridge));
    await w.t.run(async (ctx) => {
      await ctx.db.patch(crossing, { originReportId: reportId });
      await ctx.db.patch(reportId, { hazardIdsCreated: [ridge, crossing] });
    });
    await w.reshape(ridge, line(40));
    expect((await w.t.run((ctx) => ctx.db.get(crossing)))?.movedAt).toBeDefined();
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: ridge });
    const after = await reportOf(w.t, reportId);
    expect(after.hazardIdsCreated).toEqual([]);
    expect(after.movedThenTakenBack).toEqual([drawnHazardKey('pressure_ridge')]);
  });

  test('is said of one that isn’t on the report’s own list of them, too', async () => {
    const w = await reported();
    await w.reshape(w.id, spot(300));
    await w.t.run((ctx) => ctx.db.patch(w.reportId, { hazardIdsCreated: [] }));
    await w.takeBack();
    expect((await reportOf(w.t, w.reportId)).movedThenTakenBack).toEqual([key]);
  });
});

describe('an edit is no newer than the hazard it changes (D3)', () => {
  test('whatever is drawn, and whenever, only its drawing changes', async () => {
    const meters = fc.integer({ min: -4000, max: 4000 });
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 6 * 24 }),
        fc.array(
          fc.tuple(meters, fc.integer({ min: 5, max: 200 }), fc.integer({ min: 1, max: 400 })),
          {
            minLength: 1,
            maxLength: 3,
          },
        ),
        async (hoursOld, edits) => {
          vi.setSystemTime(NOW);
          const w = await world();
          const id = await w.draw(w.author, { ...pinArgs(), seenAt: NOW - hoursOld * HOUR });
          await w.t.run((ctx) =>
            ctx.db.patch(id, { decayMultiplier: 1.4, weatherAdjustedAt: NOW }),
          );
          const before = await w.row(id);
          let at = NOW;
          for (const [east, radiusMeters, minutes] of edits) {
            at += minutes * MINUTE;
            vi.setSystemTime(at);
            await w.reshape(id, spot(east, { radiusMeters }));
          }
          expect(besidesItsDrawing(await w.row(id))).toEqual(besidesItsDrawing(before));
          const seen = await w.other.as.query(api.hazards.get, { hazardId: id });
          expect(seen).toMatchObject({
            firstReportedAt: NOW - hoursOld * HOUR,
            lastConfirmedAt: NOW - hoursOld * HOUR,
            createdAt: before.createdAt,
          });
        },
      ),
      { numRuns: 25 },
    );
  });

  test('fades as it would have if nobody had touched it', async () => {
    const w = await world();
    const seenAt = NOW - 6 * DAY;
    const [moved, left] = [
      await w.draw(w.author, { ...pinArgs(), seenAt }),
      await w.draw(w.author, { ...pinArgs({}, 9000), seenAt }),
    ];
    await w.reshape(moved, spot(4000));
    const read = async (hazardId: HazardId) =>
      (await w.other.as.query(api.hazards.get, { hazardId }))?.freshness;
    expect(await read(moved)).toEqual(await read(left));
  });

  test('never lifts the lake’s card, which counts what was reported', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const card = async () => {
      const lake = await w.t.run((ctx) => ctx.db.get(w.lake));
      const { updatedAt: _written, ...rest } = lake?.summary ?? { updatedAt: 0 };
      return rest;
    };
    const before = await card();
    expect(before).toMatchObject({ topHazardTypes: ['thin_ice'], recentReportCount: 0 });
    vi.setSystemTime(NOW + 3 * HOUR);
    await w.reshape(id, spot(100));
    expect(await card()).toEqual(before);
  });
});

describe('nobody is told', () => {
  test('not by an edit: beyond the hazards’ own rows it writes their history and today’s count', async () => {
    const w = await world();
    // Everything in the database, by table, and everything scheduled.
    const all = () =>
      w.t.run(async (ctx) => {
        const out: Record<string, string> = {};
        for (const table of Object.keys(TABLES))
          out[table] = JSON.stringify(await ctx.db.query(table as 'hazards').collect());
        const jobs = await ctx.db.system.query('_scheduled_functions').collect();
        return { ...out, _scheduled_functions: JSON.stringify(jobs) };
      });
    const wrote = async (act: () => Promise<unknown>) => {
      const before: Record<string, string> = await all();
      await act();
      const after: Record<string, string> = await all();
      return Object.keys(after)
        .filter((table) => after[table] !== before[table])
        .sort();
    };
    const drawn: HazardId[] = [];
    // Posting one tells nobody either, a crossing included.
    const told = async (act: () => Promise<unknown>) =>
      (await wrote(act)).filter((table) => TELLS.includes(table));
    expect(await told(async () => drawn.push(await w.draw(w.author, ridgeArgs())))).toEqual([]);
    const [ridge] = drawn as [HazardId];
    expect(await told(() => w.draw(w.author, crossingArgs(ridge)))).toEqual([]);
    expect(await wrote(() => w.reshape(ridge, line(40)))).toEqual([
      'contentRevisions',
      'hazards',
      'personLimits',
    ]);
  });
});

describe('when a hazard can’t be changed anymore', () => {
  test.each(HAZARD_VERDICTS)('another skater answered %s', async (verdict) => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.t.run((ctx) =>
      ctx.db.insert('hazardConfirmations', {
        hazardId: id,
        userId: w.other.id,
        verdict,
        via: 'app_open_nearby',
        createdAt: NOW,
      }),
    );
    await expectClosed(w, id, 'answered');
  });

  test('not when it’s only their own answer on it', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.t.run((ctx) =>
      ctx.db.insert('hazardConfirmations', {
        hazardId: id,
        userId: w.author.id,
        verdict: 'still_there',
        via: 'app_open_nearby',
        createdAt: NOW,
      }),
    );
    expect(await w.offer(id)).toMatchObject({ open: true });
  });

  test('another skater marked where they got across it, until they take that back', async () => {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const theirs = await w.draw(w.other, crossingArgs(ridge));
    await expectClosed(w, ridge, 'crossed', line(20) as never);
    // It never says who.
    expect(JSON.stringify(await w.offer(ridge))).not.toContain(w.other.id);
    await w.other.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: theirs });
    expect(await w.offer(ridge)).toMatchObject({ open: true });
  });

  test('somebody answered on the author’s own crossing on it, which would move too', async () => {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const crossing = await w.draw(w.author, crossingArgs(ridge));
    await w.vote(crossing, w.other, 'still_there');
    // Said of the crossing: nobody else has answered on the ridge, and its page says so.
    await expectClosed(w, ridge, 'answered', line(20) as never, { onCrossing: true });
    await expectClosed(w, crossing, 'answered', spot(210) as never);
    await w.vote(ridge, w.other, 'still_there');
    await expectClosed(w, ridge, 'answered', line(20) as never);
  });

  test('a moderator ruled on the author’s own crossing on it', async () => {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const crossing = await w.draw(w.author, crossingArgs(ridge));
    await w.t.run((ctx) => ctx.db.patch(crossing, { noMergeWith: [crossing] }));
    await expectClosed(w, ridge, 'moderated', line(20) as never, { onCrossing: true });
  });

  test('a crossing somebody called dicey: its lines go with it when its ridge comes off the map', async () => {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const crossing = await w.draw(w.author, crossingArgs(ridge));
    await w.vote(crossing, w.other, 'healing_unsafe');
    const stays = () => w.author.as.query(api.hazardWithdrawal.offer, { hazardId: crossing });
    expect(await stays()).toEqual({ open: false, why: 'confirmed', said: 'healing_unsafe' });
    await w.t.run((ctx) => ctx.db.patch(ridge, { moderationStatus: 'removed' }));
    expect(await w.onMap()).toEqual([]);
    expect(await stays()).toBeNull();
    expect(await w.offer(crossing)).toEqual({ open: false, why: 'off_map' });
  });

  test('it was joined with another mark, and not for having somebody else’s close by', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const theirs = await w.draw(w.other, pinArgs({}, 5));
    // Two marks a few feet apart are two hazards, and moving one takes nothing from the other (D548).
    expect(await w.offer(id)).toMatchObject({ open: true });
    await w.t.run((ctx) => ctx.db.patch(theirs, { mergedIntoHazardId: id }));
    await expectClosed(w, id, 'joined');
  });

  const ruled: [string, (w: World, id: HazardId) => Promise<unknown>][] = [
    [
      'made it a feature of the lake',
      async (w, id) => {
        const featureId = await w.t.run((ctx) =>
          ctx.db.insert('bodyFeatures', {
            waterBodyId: w.lake,
            type: 'spring_current',
            geometryKind: 'point_radius',
            geometry: { type: 'Point', coordinates: [0.5, 0.5] },
            radiusMeters: 40,
            bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
            addedByUserId: w.mod.id,
            active: true,
            createdAt: NOW,
          } as never),
        );
        await w.t.run((ctx) => ctx.db.patch(id, { promotedToFeatureId: featureId }));
      },
    ],
    [
      'took it out of a merge',
      (w, id) => w.t.run((ctx) => ctx.db.patch(id, { noMergeWith: [id] })),
    ],
    [
      'hid it and put it back',
      (w, id) =>
        w.t.run((ctx) =>
          ctx.db.insert('moderationActions', {
            targetType: 'hazard',
            targetId: id,
            action: 'restore',
            actorId: w.mod.id,
            reason: 'fine as it is',
            createdAt: NOW,
          } as never),
        ),
    ],
    [
      'answered a flag on it',
      (w, id) =>
        w.t.run((ctx) =>
          ctx.db.insert('contentFlags', {
            targetType: 'hazard',
            targetId: id,
            flaggerId: w.other.id,
            reason: 'other',
            status: 'dismissed',
            resolvedByUserId: w.mod.id,
            createdAt: NOW,
          } as never),
        ),
    ],
  ];
  test.each(ruled)('a moderator %s', async (_what, rule) => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await rule(w, id);
    await expectClosed(w, id, 'moderated');
  });

  test('not for a flag nobody has looked at, which would tell them they’d been flagged', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        targetType: 'hazard',
        targetId: id,
        flaggerId: w.other.id,
        reason: 'other',
        status: 'open',
        createdAt: NOW,
      } as never),
    );
    expect(await w.offer(id)).toMatchObject({ open: true });
  });

  test('it’s been up for a day, whenever its author says they saw it', async () => {
    const w = await world();
    const id = await w.draw(w.author, { ...pinArgs(), seenAt: NOW - 6 * DAY });
    const until = reshapeUntil((await w.row(id)).createdAt);
    vi.setSystemTime(until - MINUTE);
    expect(await w.offer(id)).toMatchObject({ open: true, until });
    await w.reshape(id, spot(20));
    // Changing it doesn't buy more time.
    vi.setSystemTime(until);
    await expectClosed(w, id, 'time');
  });

  test('it’s off the map: taken back, hidden, cleared, or a crossing past its three days', async () => {
    const w = await world();
    const taken = await w.draw(w.author, pinArgs());
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: taken });
    await expectClosed(w, taken, 'off_map');
    // Not even back to where it already was: it isn't there.
    await expect(w.reshape(taken, spot(0))).rejects.toThrow(
      literally(RESHAPE_CLOSED_WORDS.off_map),
    );
    const id = await w.draw(w.author, pinArgs({}, 900));
    await w.t.run((ctx) => ctx.db.patch(id, { status: 'archived' }));
    await expectClosed(w, id, 'off_map');
    await w.t.run((ctx) => ctx.db.patch(id, { status: 'active', moderationStatus: 'hidden' }));
    await expectClosed(w, id, 'off_map');
    const crossing = await w.draw(w.author, {
      ...crossingArgs(undefined),
      seenAt: NOW - 70 * HOUR,
    });
    vi.setSystemTime(NOW + 3 * HOUR);
    await expectClosed(w, crossing, 'off_map');
  });

  test('more crossings are marked on it than could follow', async () => {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const { _id, _creationTime, ...crossing } = await w.row(
      await w.draw(w.author, crossingArgs(ridge)),
    );
    await w.t.run(async (ctx) => {
      for (let i = 0; i < CROSSINGS_FOLLOWED; i++) await ctx.db.insert('hazards', crossing);
    });
    await expectClosed(w, ridge, 'crowded', line(20) as never);
  });
});

describe('who can change it', () => {
  test('only the person who posted it, moderators included, and nobody else is told why', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    for (const who of [w.other, w.mod]) {
      expect(await w.offer(id, who)).toBeNull();
      await expect(w.reshape(id, spot(30), {}, who)).rejects.toThrow(
        'Only the person who posted this hazard can change it.',
      );
    }
    expect(await w.t.query(api.hazardReshape.offer, { hazardId: id })).toBeNull();
    await expect(
      w.t.mutation(api.hazardReshape.reshape, { hazardId: id, basedOn: null, ...spot(30) }),
    ).rejects.toThrow();
    // One that isn't there is answered as one that isn't theirs.
    await w.t.run((ctx) => ctx.db.delete(id));
    expect(await w.offer(id)).toBeNull();
    await expect(
      w.author.as.mutation(api.hazardReshape.reshape, { hazardId: id, basedOn: null, ...spot(30) }),
    ).rejects.toThrow('Only the person who posted this hazard can change it.');
  });

  test('not someone who can’t post hazards now, or who’s under 18', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.t.run((ctx) => ctx.db.patch(w.author.id, { canPostHazards: false }));
    expect(await w.offer(id)).toBeNull();
    await expect(w.reshape(id, spot(30))).rejects.toThrow();
    await w.t.run((ctx) =>
      ctx.db.patch(w.author.id, { canPostHazards: true, dateOfBirth: Date.UTC(2015, 0, 1) }),
    );
    expect(await w.offer(id)).toBeNull();
    await expect(w.reshape(id, spot(30))).rejects.toThrow('Users under 18 cannot post hazards');
  });

  test('not on a lake that isn’t listed anymore', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.t.run((ctx) => ctx.db.patch(w.lake, { dedupStatus: 'merged' } as never));
    await expect(w.reshape(id, spot(30))).rejects.toThrow('Water body not found');
  });

  test('so many times a day', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    for (let i = 1; i <= LIMITS.hazardReshape.max; i++) await w.reshape(id, spot(i));
    await expect(w.reshape(id, spot(200))).rejects.toThrow(/redrawn a lot of hazards today/);
  });
});

describe('two things at once', () => {
  test('an answer that lands while they’re drawing wins', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    const opened = await w.offer(id);
    expect(opened).toMatchObject({ open: true, basedOn: null });
    await w.vote(id, w.other, 'still_there');
    await expectClosed(w, id, 'answered');
  });

  test('two editors open on one hazard: the second is asked to look again', async () => {
    const w = await world();
    const id = await w.draw(w.author, pinArgs());
    await w.reshape(id, spot(50));
    await expect(w.reshape(id, spot(80), { basedOn: null })).rejects.toThrow(
      literally(RESHAPE_OVERTAKEN_WORDS),
    );
    // Within one millisecond too: the stamp always moves.
    const first = (await w.row(id)).reshapedAt as number;
    await w.reshape(id, spot(60));
    expect((await w.row(id)).reshapedAt).toBe(first + 1);
    await expect(w.reshape(id, spot(90), { basedOn: first })).rejects.toThrow(
      literally(RESHAPE_OVERTAKEN_WORDS),
    );
  });
});

describe('a crossing is its ridge’s', () => {
  /** A ridge of the author's with a crossing on it by `who`. */
  async function crossed(who: 'author' | 'other' = 'author') {
    const w = await world();
    const ridge = await w.draw(w.author, ridgeArgs());
    const crossing = await w.draw(w[who], crossingArgs(ridge));
    return { ...w, ridge, crossing };
  }

  test('it’s tied to the ridge it was marked on, and only to something people cross', async () => {
    const w = await crossed();
    expect((await w.row(w.crossing)).crossesHazardId).toBe(w.ridge);
    const water = await w.draw(w.author, pinArgs({ type: 'open_water' }, -3000));
    const tieOf = async (args: object) =>
      (await w.row(await w.draw(w.author, args))).crossesHazardId;
    expect(await tieOf(crossingArgs(water))).toBeUndefined();
    // Too far off to be on it: a crossing of its own.
    expect(await tieOf(crossingArgs(w.ridge, 300))).toBeUndefined();
    expect(await tieOf(crossingArgs(undefined))).toBeUndefined();
    // Nothing but a crossing is tied to anything.
    expect(await tieOf({ ...pinArgs({}, 3000), crossesHazardId: w.ridge })).toBeUndefined();
  });

  test('it can’t be marked on a ridge that came off the map while they were at it', async () => {
    const w = await crossed();
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.ridge });
    await expect(w.draw(w.other, crossingArgs(w.ridge))).rejects.toThrow(
      literally(CROSSING_RIDGE_GONE_WORDS),
    );
    // Put well away from where it was, it's no crossing of that one.
    await w.draw(w.other, crossingArgs(w.ridge, 300));
    const elsewhere = await seedLake(w.t, 'Other Pond');
    const theirs = await w.other.as.mutation(api.hazards.create, {
      waterBodyId: elsewhere,
      ...ridgeArgs(),
    } as never);
    await expect(w.draw(w.author, crossingArgs(theirs))).rejects.toThrow(
      literally(CROSSING_RIDGE_GONE_WORDS),
    );
  });

  test('a ridge folded into another hands its crossings on', async () => {
    const w = await crossed('other');
    const survivor = await w.draw(w.other, { ...ridgeArgs(3), dismissedDuplicateOf: w.ridge });
    await w.t.run((ctx) => ctx.db.patch(w.ridge, { mergedIntoHazardId: survivor }));
    expect(await w.onMap()).toContain(w.crossing);
    // Named as it's drawn now, in the list and in the editor.
    const listed = await w.other.as.query(api.hazards.listForBody, { waterBodyId: w.lake });
    expect(listed.find((h) => h._id === w.crossing)?.crossesHazardId).toBe(survivor);
    expect(await w.offer(w.crossing, w.other)).toMatchObject({ crossesHazardId: survivor });
    // The next one is tied to whichever's line it stands on.
    const next = await w.draw(w.author, crossingArgs(survivor));
    expect((await w.row(next)).crossesHazardId).toBe(w.ridge);
    const nearer = await w.draw(w.author, crossingArgs(w.ridge, 3));
    expect((await w.row(nearer)).crossesHazardId).toBe(survivor);
    await w.t.run((ctx) => ctx.db.patch(survivor, { status: 'archived' }));
    expect(await w.onMap()).toEqual([]);
  });

  describe('on a ridge drawn as two people’s', () => {
    /** One of 1,000 m, then one of 1,200 m along it by somebody else, folded together whichever is older. */
    async function folded(older: 'first' | 'second' = 'first') {
      const w = await world();
      const first = await w.draw(w.author, { type: 'pressure_ridge', ...line(0, 1000) });
      const early = older === 'first' ? {} : { seenAt: NOW - HOUR };
      const second = await w.draw(w.other, { type: 'pressure_ridge', ...line(3, 1200), ...early });
      const [ridge, under] = older === 'first' ? [first, second] : [second, first];
      expect(await foldTogether(w.t, first, second)).toBe(ridge);
      expect((await w.row(under)).mergedIntoHazardId).toBe(ridge);
      return { ...w, first, second, ridge, under };
    }
    /** A crossing `east` meters along them. */
    const at = (east: number, crossesHazardId: HazardId, north = 0) => ({
      ...crossingArgs(crossesHazardId),
      geometry: { type: 'Point' as const, coordinates: [0.5 + east * M, 0.5 + north * M] },
    });
    const takeDown = (w: World, contentId: HazardId) =>
      w.mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: contentId,
        status: 'removed',
        reason: 'Not there.',
      } as never);

    test.each(['first', 'second'] as const)(
      'a crossing past the end of one is still the ridge’s, and leaves with it (the %s is older)',
      async (older) => {
        const w = await folded(older);
        const crossing = await w.draw(w.author, at(1180, w.ridge));
        expect((await w.row(crossing)).crossesHazardId).toBe(w.second);
        const listed = await w.other.as.query(api.hazards.listForBody, { waterBodyId: w.lake });
        expect(listed.find((h) => h._id === crossing)?.crossesHazardId).toBe(w.ridge);
        expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, crossing]));
        await takeDown(w, w.ridge);
        expect(await w.onMap()).toEqual([]);
        expect(await w.author.as.query(api.hazards.get, { hazardId: crossing })).toMatchObject({
          expired: true,
          ridgeGone: true,
        });
      },
    );

    test('the lake’s list has both drawings, for the editor to put one on either', async () => {
      const w = await folded();
      const listed = await w.author.as.query(api.hazards.listForBody, { waterBodyId: w.lake });
      const under = await w.row(w.under);
      expect(listed.map((h) => h._id)).toEqual([w.ridge]);
      expect(listed[0]?.foldedDrawings).toEqual([
        { geometryKind: 'line', geometry: under.geometry, bufferMeters: under.bufferMeters },
      ]);
      // Whose it was isn't said, and one nobody crosses doesn't carry any.
      expect(JSON.stringify(listed)).not.toContain(w.under);
    });

    test('past the end of both it’s nobody’s ridge’s', async () => {
      const w = await folded();
      const crossing = await w.draw(w.author, at(1320, w.ridge));
      expect((await w.row(crossing)).crossesHazardId).toBeUndefined();
    });

    test('one tied before its ridge was folded in goes with what it was folded into', async () => {
      const w = await world();
      const first = await w.draw(w.author, { type: 'pressure_ridge', ...line(0, 1000) });
      const crossing = await w.draw(w.author, at(400, first));
      const older = await w.draw(w.other, {
        type: 'pressure_ridge',
        ...line(3, 1200),
        seenAt: NOW - HOUR,
      });
      await foldTogether(w.t, first, older);
      expect((await w.row(first)).mergedIntoHazardId).toBe(older);
      expect(await w.onMap()).toEqual(expect.arrayContaining([older, crossing]));
      await takeDown(w, older);
      expect(await w.onMap()).toEqual([]);
    });

    test('parted again, each keeps the crossings on its own line', async () => {
      const w = await folded();
      const onFirst = await w.draw(w.author, at(500, w.ridge));
      const onSecond = await w.draw(w.author, at(1180, w.ridge));
      await w.mod.as.mutation(api.hazards.unmerge, { hazardId: w.under, reason: 'Two of them.' });
      expect(await w.onMap()).toEqual(
        expect.arrayContaining([w.first, w.second, onFirst, onSecond]),
      );
      // Another skater's crossing still keeps the second one's author from taking it back.
      await expect(
        w.other.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.second }),
      ).rejects.toThrow(literally(withdrawRefusalWords({ why: 'crossed' }, 'pressure_ridge')));
      await takeDown(w, w.first);
      expect((await w.onMap()).sort()).toEqual([w.second, onSecond].sort());
      await takeDown(w, w.second);
      expect(await w.onMap()).toEqual([]);
    });

    test('a save sent twice is still one, by whichever name the ridge goes', async () => {
      const w = await folded();
      const { type: _kind, crossesHazardId: _tie, ...there } = at(1180, w.ridge);
      const crossing = await w.draw(w.author, at(500, w.ridge));
      const save = () => w.reshape(crossing, there, { crossesHazardId: w.ridge, basedOn: null });
      expect(await save()).toMatchObject({ changed: true });
      expect((await w.row(crossing)).crossesHazardId).toBe(w.second);
      const saved = await w.row(crossing);
      expect(await save()).toMatchObject({ changed: false });
      expect(await w.row(crossing)).toEqual(saved);
    });

    test('the map, the page and the lake’s card agree when a pin folded in is itself hidden', async () => {
      const w = await folded();
      const crossing = await w.draw(w.author, at(1180, w.ridge));
      await w.t.run((ctx) => ctx.db.patch(w.under, { moderationStatus: 'hidden' }));
      expect(await w.onMap()).toEqual([w.ridge]);
      expect(await w.other.as.query(api.hazards.get, { hazardId: crossing })).toMatchObject({
        ridgeGone: true,
      });
      const { recomputeBodySummary } = await import('./lib/bodySummary');
      await w.t.run((ctx) => recomputeBodySummary(ctx as never, w.lake));
      const card = (await w.t.run((ctx) => ctx.db.get(w.lake)))?.summary?.topHazardTypes;
      expect(card).toEqual(['pressure_ridge']);
      // The outline still has that end, so one marked there now is the ridge's.
      const next = await w.draw(w.author, at(1180, w.ridge));
      expect((await w.row(next)).crossesHazardId).toBe(w.ridge);
    });

    test('whatever a moderator does, no crossing is up without a ridge drawn under it', async () => {
      const acts = {
        part: (w: Awaited<ReturnType<typeof folded>>) =>
          w.mod.as.mutation(api.hazards.unmerge, { hazardId: w.under, reason: 'Two of them.' }),
        removeRidge: (w) => takeDown(w, w.ridge),
        removeUnder: (w) => takeDown(w, w.under),
        joinAgain: async (w) => {
          const { remergeHazards } = await import('./lib/hazardMerge');
          await w.t.run(async (ctx) => {
            const row = (await ctx.db.query('moderationActions').collect()).find(
              (each) => each.action === 'unmerge_hazards',
            );
            if (row) await remergeHazards(ctx as never, row, { actorId: w.mod.id, reason: 'One.' });
          });
        },
      } satisfies Record<string, (w: Awaited<ReturnType<typeof folded>>) => Promise<unknown>>;
      const names = Object.keys(acts) as (keyof typeof acts)[];
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('first' as const, 'second' as const),
          fc.array(
            fc.tuple(fc.integer({ min: -90, max: 1290 }), fc.integer({ min: -30, max: 30 })),
            {
              minLength: 1,
              maxLength: 4,
            },
          ),
          fc.shuffledSubarray(names, { minLength: 1 }),
          async (older, places, order) => {
            vi.setSystemTime(NOW);
            const w = await folded(older);
            for (const [east, north] of places) {
              const id = await w.draw(w.author, at(east, w.ridge, north));
              expect((await w.row(id)).crossesHazardId).toBeDefined();
            }
            for (const name of order) {
              await acts[name](w).catch((error: unknown) => {
                if (!(error instanceof ConvexError)) throw error;
              });
              const listed = await w.other.as.query(api.hazards.listForBody, {
                waterBodyId: w.lake,
              });
              const drawings = listed
                .filter((h) => h.type === 'pressure_ridge')
                .flatMap((h) =>
                  [h, ...(h.foldedDrawings ?? [])].map(({ geometryKind, geometry }) => ({
                    id: h._id,
                    type: h.type,
                    shape: { geometryKind, geometry } as CrossableHazard['shape'],
                  })),
                );
              for (const crossing of listed.filter((h) => h.type === 'ridge_crossing')) {
                const [lng, lat] = (
                  crossing.geometry as unknown as { coordinates: [number, number] }
                ).coordinates;
                expect(crossingOnto({ lat, lng }, drawings)).not.toBeNull();
                expect(listed.map((h) => h._id)).toContain(crossing.crossesHazardId);
              }
            }
          },
        ),
        { numRuns: 25 },
      );
    }, 60_000);
  });

  const gone: [string, Partial<Doc<'hazards'>>][] = [
    ['hidden', { moderationStatus: 'hidden' }],
    ['removed by a moderator', { moderationStatus: 'removed' }],
    ['cleared', { status: 'archived' }],
  ];
  test.each(gone)(
    'with its ridge %s it’s nowhere, and back when that’s undone',
    async (_, gone) => {
      const w = await crossed('other');
      const before = await w.row(w.ridge);
      const summary = async () => {
        const { recomputeBodySummary } = await import('./lib/bodySummary');
        await w.t.run((ctx) => recomputeBodySummary(ctx as never, w.lake));
        return (await w.t.run((ctx) => ctx.db.get(w.lake)))?.summary?.topHazardTypes ?? [];
      };
      expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, w.crossing]));
      expect(await summary()).toContain('ridge_crossing');
      await w.t.run((ctx) => ctx.db.patch(w.ridge, gone));
      expect(await w.onMap()).toEqual([]);
      expect(await summary()).toEqual([]);
      expect(await w.offer(w.crossing, w.other)).toEqual({ open: false, why: 'off_map' });
      const alone = await w.author.as.query(api.hazards.get, { hazardId: w.crossing });
      expect(alone).toMatchObject({ expired: true, ridgeGone: true });
      // Nothing was written on it, so nothing has to be put back.
      await w.t.run((ctx) =>
        ctx.db.patch(w.ridge, { moderationStatus: before.moderationStatus, status: before.status }),
      );
      expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, w.crossing]));
      const back = await w.author.as.query(api.hazards.get, { hazardId: w.crossing });
      expect(back?.expired).toBe(false);
      expect(back).not.toHaveProperty('ridgeGone');
    },
  );

  test('with its ridge erased it’s nowhere, and says why where it’s linked', async () => {
    const w = await crossed('other');
    await w.t.run((ctx) => ctx.db.delete(w.ridge));
    expect(await w.onMap()).toEqual([]);
    expect(await w.author.as.query(api.hazards.get, { hazardId: w.crossing })).toMatchObject({
      ridgeGone: true,
    });
  });

  test('a ridge that only fades is still drawn, and so is its crossing, until its own time', async () => {
    const w = await crossed('other');
    vi.setSystemTime(NOW + 71 * HOUR);
    expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, w.crossing]));
    vi.setSystemTime(NOW + 73 * HOUR);
    expect(await w.onMap()).toEqual([w.ridge]);
  });

  test('take the ridge back and your crossing goes with it', async () => {
    const w = await crossed();
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.ridge });
    expect((await w.row(w.crossing)).authorDeletedAt).toBeDefined();
    expect(await w.onMap()).toEqual([]);
  });

  describe('a ridge another skater marked a crossing on is theirs too', () => {
    const takeBack = (w: World, hazardId: HazardId) =>
      w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    const refused = literally(withdrawRefusalWords({ why: 'crossed' }, 'pressure_ridge'));
    const offered = (w: World, hazardId: HazardId) =>
      w.author.as.query(api.hazardWithdrawal.offer, { hazardId });

    test('it can’t be taken back, and nothing of either is changed', async () => {
      const w = await crossed();
      const theirs = await w.draw(w.other, crossingArgs(w.ridge, 1));
      const before = await Promise.all([w.ridge, w.crossing, theirs].map(w.row));
      expect(await offered(w, w.ridge)).toEqual({ open: false, why: 'crossed' });
      await expect(takeBack(w, w.ridge)).rejects.toThrow(refused);
      expect(await Promise.all([w.ridge, w.crossing, theirs].map(w.row))).toEqual(before);
      expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, w.crossing, theirs]));
      // The author's own crossing is still theirs to take back.
      expect(await offered(w, w.crossing)).toEqual({ open: true, crossings: 0 });
      await takeBack(w, w.crossing);
      expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, theirs]));
    });

    test('one marked while its author was being asked wins', async () => {
      const w = await crossed();
      expect(await offered(w, w.ridge)).toEqual({ open: true, crossings: 1 });
      const theirs = await w.draw(w.other, crossingArgs(w.ridge, 1));
      await expect(takeBack(w, w.ridge)).rejects.toThrow(refused);
      expect(await w.onMap()).toContain(theirs);
    });

    test('past its time it still says the ridge was there; taken back, or taken down, it doesn’t', async () => {
      const w = await crossed('other');
      const why = async () => {
        const offer = await offered(w, w.ridge);
        return offer?.open === false ? offer.why : null;
      };
      vi.setSystemTime(NOW + 73 * HOUR);
      expect(await why()).toBe('crossed');
      const put = (moderationStatus: 'visible' | 'hidden' | 'removed') =>
        w.t.run((ctx) => ctx.db.patch(w.crossing, { moderationStatus }));
      await put('hidden');
      expect(await why()).toBe('crossed');
      await put('removed');
      expect(await why()).toBeNull();
      await put('visible');
      await w.other.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.crossing });
      expect(await why()).toBeNull();
      await takeBack(w, w.ridge);
      expect(await w.onMap()).toEqual([]);
    });

    test('a moderator can still take it down, and what’s marked on it goes with it', async () => {
      const w = await crossed('other');
      await w.mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: w.ridge,
        status: 'removed',
        reason: 'made up',
      });
      expect(await w.onMap()).toEqual([]);
      expect((await w.row(w.crossing)).moderationStatus).toBe('visible');
    });

    test('nothing its author does takes the other skater’s crossing off the map', async () => {
      const acts = {
        takeBack: (w: World & { ridge: HazardId; own: HazardId }) => takeBack(w, w.ridge),
        takeBackOwn: (w) => takeBack(w, w.own),
        move: (w) => w.reshape(w.ridge, line(300)),
        moveOwn: (w) => {
          const { type: _, ...drawn } = crossingArgs(w.ridge, 90);
          return w.reshape(w.own, drawn);
        },
        clear: (w) => w.vote(w.ridge, w.author, 'fully_healed'),
        deny: (w) => w.vote(w.ridge, w.author, 'never_existed'),
        denyTheirs: (w) => w.vote(w.theirs, w.author, 'never_existed'),
        redate: (w) =>
          edit(w.author, w.reportId, { accident: undefined, skateEndTime: OFF_ICE - 2 * DAY }),
        removeReport: (w) =>
          w.author.as.mutation(api.reports.remove, { reportId: w.reportId } as never),
        drawAgain: (w) => w.draw(w.author, ridgeArgs(3)),
      } satisfies Record<
        string,
        (
          w: World & {
            ridge: HazardId;
            own: HazardId;
            theirs: HazardId;
            reportId: Id<'reports'>;
          },
        ) => Promise<unknown>
      >;
      const names = Object.keys(acts) as (keyof typeof acts)[];
      await fc.assert(
        fc.asyncProperty(fc.shuffledSubarray(names, { minLength: 1 }), async (order) => {
          vi.setSystemTime(NOW);
          const w = await world();
          const reportId = await post(w.author, w.lake, {
            accident: undefined,
            hazards: [ridgeArgs()],
          });
          const [ridge] = (await reportOf(w.t, reportId)).hazardIdsCreated;
          if (ridge === undefined) throw new Error('no ridge');
          const own = await w.draw(w.author, crossingArgs(ridge));
          const theirs = await w.draw(w.other, crossingArgs(ridge, 1));
          const before = await w.row(theirs);
          for (const name of order) {
            try {
              await acts[name]({ ...w, ridge, own, theirs, reportId });
            } catch (error) {
              // Told no is one way to be held to it. Anything else is a bug in the test.
              if (!(error instanceof ConvexError)) throw error;
            }
            expect(await w.onMap()).toContain(theirs);
          }
          const after = await w.row(theirs);
          expect(after.geometry).toEqual(before.geometry);
          expect([after.moderationStatus, after.status, after.authorDeletedAt]).toEqual([
            'visible',
            'active',
            undefined,
          ]);
        }),
        { numRuns: 25 },
      );
    }, 60_000);
  });

  test('taking one back says how many of its author’s crossings go with it, to them alone', async () => {
    const w = await crossed();
    const on = async (hazardId: HazardId, who = w.author) => {
      const offer = await who.as.query(api.hazardWithdrawal.offer, { hazardId });
      return offer?.open ? offer.crossings : null;
    };
    expect(await on(w.ridge)).toBe(1);
    await w.draw(w.author, crossingArgs(w.ridge, 1));
    expect(await on(w.ridge)).toBe(2);
    expect(await on(w.ridge, w.other)).toBeNull();
    // Nothing stands on a crossing, and nothing's said of one that's off the map or past its time.
    expect(await on(w.crossing)).toBe(0);
    vi.setSystemTime(NOW + 73 * HOUR);
    expect(await on(w.ridge)).toBe(0);
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.ridge });
    expect(await on(w.ridge)).toBe(0);
  });

  test('with more of them than can be checked, it stays up until some are taken back', async () => {
    const w = await crossed();
    const extra = await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(w.crossing)) as Doc<'hazards'>;
      const ids = [];
      for (let i = 0; i < CROSSINGS_FOLLOWED; i++)
        ids.push(await ctx.db.insert('hazards', { ...row, lastConfirmedAt: NOW - 73 * HOUR }));
      return ids;
    });
    const takeBack = (hazardId: HazardId) =>
      w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    const offer = () => w.author.as.query(api.hazardWithdrawal.offer, { hazardId: w.ridge });
    expect(await offer()).toEqual({ open: false, why: 'crowded' });
    await expect(takeBack(w.ridge)).rejects.toThrow(
      'You marked more crossings on this one than can be checked at once, so it stays on the map. Take some of them back first.',
    );
    await takeBack(extra[0] as HazardId);
    // Only the one that's still in its time is said to go with it.
    expect(await offer()).toEqual({ open: true, crossings: 1 });
  });

  test('takes as many as can follow it at once, on a lake with a long record', async () => {
    // Inside Convex's limits for one write, which the harness holds it to.
    const w = await crossed();
    await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(w.crossing)) as Doc<'hazards'>;
      for (let i = 1; i < CROSSINGS_FOLLOWED; i++) await ctx.db.insert('hazards', row);
      const elsewhere = await ctx.db.insert('hazards', { ...row, crossesHazardId: undefined });
      for (let i = 0; i < MAX_BODY_CLUSTERS; i++)
        await ctx.db.insert('hazardRecurrence', {
          waterBodyId: w.lake,
          family: 'ridge',
          geometryKind: 'point_radius',
          geometry: row.geometry,
          radiusMeters: 30,
          bbox: row.bbox,
          memberHazardIds: Array.from({ length: 20 }, () => elsewhere),
          representativeHazardId: elsewhere,
          seasonsObserved: [2025, 2026],
          windowSeasons: 4,
          distinctAuthorCount: 2,
          firstReportedDayOfSeasonP25: 40,
          firstReportedDayOfSeasonP75: 60,
          priority: 1,
          publiclyVisible: false,
          computedAt: NOW,
          computedForSeason: 2026,
        });
    });
    expect(await w.reshape(w.ridge, line(40))).toMatchObject({
      crossings: { moved: CROSSINGS_FOLLOWED, removed: 0 },
    });
    expect(await w.reshape(w.ridge, line(0))).toMatchObject({
      crossings: { moved: CROSSINGS_FOLLOWED, removed: 0 },
    });
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.ridge });
    const left = await w.t.run((ctx) =>
      ctx.db
        .query('hazards')
        .withIndex('by_crosses', (q) => q.eq('crossesHazardId', w.ridge))
        .filter((q) => q.eq(q.field('authorDeletedAt'), undefined))
        .collect(),
    );
    expect(left).toEqual([]);
  }, 60_000);

  test('and on a lake with as many bays as any has, their outlines read once for all of it', async () => {
    const w = await crossed();
    const rim = Array.from({ length: 2_500 }, (_, i) => {
      const turn = (2 * Math.PI * i) / 2_500;
      return [0.5 + 0.4 * Math.cos(turn), 0.5 + 0.4 * Math.sin(turn)];
    });
    const polygon = { type: 'Polygon' as const, coordinates: [[...rim, rim[0] as number[]]] };
    await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(w.crossing)) as Doc<'hazards'>;
      for (let i = 1; i < CROSSINGS_FOLLOWED; i++) await ctx.db.insert('hazards', row);
    });
    for (let i = 0; i < 14; i++) {
      const bay = await seedBay(w.t, w.lake, w.author.id, `Bay ${i}`);
      await w.t.run((ctx) => ctx.db.patch(bay, { polygon, surfaceAreaSqM: 1e8 + i }));
    }
    expect(await w.reshape(w.ridge, line(40))).toMatchObject({
      crossings: { moved: CROSSINGS_FOLLOWED, removed: 0 },
    });
    expect(await w.row(w.ridge)).toMatchObject({ subAreaName: 'Bay 0' });
    expect(await w.row(w.crossing)).toMatchObject({ subAreaName: 'Bay 0' });
  }, 60_000);

  // What another skater has done, what its author can still do to each, and why not (D613).
  const ANY = HAZARD_VERDICTS;
  test.each([
    ['nobody else has', [], null, null],
    ['marked a crossing on it', ['cross'], 'crossed', null],
    ...ANY.map((v) => [`answered ${v} on the ridge`, ['ridge', v], v, null] as const),
    ...ANY.map((v) => [`answered ${v} on its author’s crossing`, ['own', v], 'own', v] as const),
  ] as const)(
    '%s: which of the two can be moved, and taken back',
    async (_, did, ridgeSays, own) => {
      const w = await crossed();
      const [act, verdict] = did;
      if (act === 'cross') await w.draw(w.other, crossingArgs(w.ridge, 1));
      if (act === 'ridge') await w.vote(w.ridge, w.other, verdict);
      if (act === 'own') await w.vote(w.crossing, w.other, verdict);
      const moves = async (id: HazardId) => (await w.offer(id))?.open;
      const back = (hazardId: HazardId) =>
        w.author.as.query(api.hazardWithdrawal.offer, { hazardId });
      const saysThere = (v: unknown) => v === 'still_there' || v === 'healing_unsafe';

      expect(await moves(w.ridge)).toBe(act === undefined);
      expect(await moves(w.crossing)).toBe(act !== 'own');

      const held =
        ridgeSays === 'crossed'
          ? { why: 'crossed' as const }
          : act === 'own'
            ? { why: 'crossing_answered' as const, said: verdict }
            : saysThere(ridgeSays)
              ? { why: 'confirmed' as const, said: verdict }
              : null;
      expect(await back(w.crossing)).toEqual(
        saysThere(own)
          ? { open: false, why: 'confirmed', said: own }
          : { open: true, crossings: 0 },
      );
      const take = () => w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.ridge });
      // Off the map already, one that's held isn't said to stay on it.
      const up = (await w.row(w.ridge)).status === 'active';
      if (held !== null) {
        expect(await back(w.ridge)).toEqual({ open: false, ...held });
        await expect(take()).rejects.toThrow(
          literally(withdrawRefusalWords(held, 'pressure_ridge')),
        );
        expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge]));
        expect((await w.row(w.ridge)).authorDeletedAt).toBeUndefined();
      } else {
        expect(await back(w.ridge)).toEqual({ open: true, crossings: up ? 1 : 0 });
        await take();
        expect(await w.onMap()).toEqual([]);
        expect((await w.row(w.crossing)).authorDeletedAt).toBeDefined();
      }
    },
  );

  test('an answer on a crossing holds its ridge up until that crossing’s taken back, never against a moderator', async () => {
    const w = await crossed();
    await w.vote(w.crossing, w.other, 'fully_healed');
    const take = (hazardId: HazardId) =>
      w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    await expect(take(w.ridge)).rejects.toThrow(
      'Another skater answered “Ridge closed here” on the crossing you marked on this one, so it stays on the map. You can still say what you see now.',
    );
    await w.vote(w.ridge, w.author, 'healing_unsafe');
    // They're told of that one, and can take it back itself: "closed" isn't a word it has to stay up for.
    await take(w.crossing);
    await take(w.ridge);
    expect(await w.onMap()).toEqual([]);

    const again = await crossed();
    await again.vote(again.crossing, again.other, 'still_there');
    await again.mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: again.ridge,
      status: 'removed',
      reason: 'Not there.',
    } as never);
    expect(await again.onMap()).toEqual([]);
  });

  test('a report lists its crossing as off the map, and isn’t offered it as one to add', async () => {
    const w = await crossed('other');
    const reportId = await post(w.other, w.lake, { accident: undefined });
    await w.t.run((ctx) => ctx.db.patch(reportId, { hazardIdsCreated: [w.crossing] }));
    const list = () => w.author.as.query(api.hazards.listForReport, { reportId });
    expect((await list())[0]).not.toHaveProperty('ridgeGone');
    const offered = async () =>
      (
        await w.other.as.query(api.hazards.listBundleCandidates, {
          waterBodyId: w.lake,
          skateEndTime: NOW + HOUR,
        } as never)
      ).map((h: { _id: string }) => h._id);
    await w.t.run((ctx) => ctx.db.patch(w.crossing, { originReportId: undefined }));
    expect(await offered()).toEqual([w.crossing]);
    await w.t.run((ctx) => ctx.db.patch(w.ridge, { status: 'archived' }));
    expect((await list())[0]).toMatchObject({ ridgeGone: true });
    expect(await offered()).toEqual([]);
  });

  describe('redrawing the ridge', () => {
    const where = async (w: World, id: HazardId) =>
      (
        ((await w.row(id)).geometry as { coordinates: number[] }).coordinates as [number, number]
      ).map((deg) => Math.round((deg - 0.5) / M));

    test('takes your crossing onto the new line, no newer than it was, and keeps where it was', async () => {
      const w = await crossed();
      expect(await w.offer(w.ridge)).toMatchObject({
        open: true,
        crossings: [
          { lat: expect.closeTo(0.5, 6), lng: expect.closeTo(0.5 + 200 * M, 6), radiusMeters: 8 },
        ],
      });
      const before = await w.row(w.crossing);
      vi.setSystemTime(NOW + HOUR);
      expect(await w.reshape(w.ridge, line(60))).toEqual({
        changed: true,
        crossings: { moved: 1, removed: 0 },
      });
      expect(await where(w, w.crossing)).toEqual([200, 60]);
      const after = await w.row(w.crossing);
      expect(besidesItsDrawing(after)).toEqual(besidesItsDrawing(before));
      expect(after.radiusMeters).toBe(8);
      expect(after.crossesHazardId).toBe(w.ridge);
      const history = await w.mod.as.query(api.contentRevisions.listForTarget, {
        targetType: 'hazard',
        targetId: w.crossing,
      });
      expect(history.revisions).toHaveLength(1);
    });

    test('waits for its author to have seen what becomes of one marked or moved since', async () => {
      const w = await crossed();
      const told = async () => {
        const offer = await w.offer(w.ridge);
        if (offer?.open !== true) throw new Error('closed');
        return offer.crossings.map(({ lat, lng }) => ({ lat, lng }));
      };
      const opened = await told();
      const second = await w.draw(w.author, {
        ...crossingArgs(w.ridge),
        geometry: { type: 'Point' as const, coordinates: [0.5 + 350 * M, 0.5] },
      });
      const before = await w.row(w.ridge);
      const words = literally(CROSSINGS_CHANGED_WORDS);
      await expect(w.reshape(w.ridge, line(300), { crossings: opened })).rejects.toThrow(words);
      expect(await w.row(w.ridge)).toEqual(before);
      const both = await told();
      await w.reshape(second, {
        geometryKind: 'point_radius',
        geometry: { type: 'Point' as const, coordinates: [0.5 + 300 * M, 0.5] },
        radiusMeters: 8,
      });
      await expect(w.reshape(w.ridge, line(300), { crossings: both })).rejects.toThrow(words);
      // Told of them as they are, the same save goes through.
      expect(await w.reshape(w.ridge, line(300), { crossings: await told() })).toMatchObject({
        crossings: { moved: 0, removed: 2 },
      });
    });

    test('and doesn’t mind one that has gone since', async () => {
      const w = await crossed();
      const offer = await w.offer(w.ridge);
      await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: w.crossing });
      expect(
        await w.reshape(w.ridge, line(300), {
          crossings:
            offer?.open === true ? offer.crossings.map(({ lat, lng }) => ({ lat, lng })) : [],
        }),
      ).toEqual({ changed: true, crossings: { moved: 0, removed: 0 } });
    });

    test('leaves one alone that’s still on it', async () => {
      const w = await crossed();
      const before = await w.row(w.crossing);
      expect(await w.reshape(w.ridge, line(0, 800))).toMatchObject({
        crossings: { moved: 0, removed: 0 },
      });
      expect(await w.row(w.crossing)).toEqual(before);
    });

    test('nor one on a slanting ridge, when only the ridge’s width changes', async () => {
      const w = await world();
      const slant = {
        geometryKind: 'line' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [0.5, 0.5],
            [0.5 + 371 * M, 0.5 + 137 * M],
          ],
        },
      };
      const ridge = await w.draw(w.author, { type: 'pressure_ridge', ...slant });
      // As the map puts one there: the nearest place on the line, worked out in degrees.
      const { nearestOn } = await import('@skating/core');
      const at = nearestOn(
        { lat: 0.5 + 60 * M, lng: 0.5 + 190 * M },
        { shape: { geometryKind: 'line', geometry: slant.geometry } },
      ) as { lat: number; lng: number };
      const crossing = await w.draw(w.author, {
        ...crossingArgs(ridge),
        geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
      });
      const before = await w.row(crossing);
      expect(await w.reshape(ridge, slant, { bufferMeters: 30 })).toEqual({
        changed: true,
        crossings: { moved: 0, removed: 0 },
      });
      expect(await w.row(crossing)).toEqual(before);
    });

    test('takes it off where the new line crosses a point of land and it would be on it, as the form says', async () => {
      const w = await crossed();
      // Land 160 m across comes down from the north to 20 m above the first line, right over the crossing.
      const [west, east, tip] = [0.5 + 120 * M, 0.5 + 280 * M, 0.5 + 20 * M];
      const polygon = {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [east, 1],
            [east, tip],
            [west, tip],
            [west, 1],
            [0, 1],
            [0, 0],
          ],
        ],
      };
      await w.t.run((ctx) => ctx.db.patch(w.lake, { polygon }));
      const beside = await w.draw(w.author, {
        ...crossingArgs(w.ridge),
        geometry: { type: 'Point' as const, coordinates: [0.5 + 50 * M, 0.5] },
      });
      const offer = await w.offer(w.ridge);
      if (offer?.open !== true) throw new Error('closed');
      const says = offer.crossings.map((mark) =>
        crossingAfter(mark, { type: 'pressure_ridge', shape: line(80) }, polygon),
      );
      expect(says.map((goes) => (goes.how === 'off' ? goes.why : goes.how)).sort()).toEqual([
        'along',
        'ashore',
      ]);
      expect(await w.reshape(w.ridge, line(80))).toMatchObject({
        crossings: { moved: 1, removed: 1 },
      });
      expect((await w.row(w.crossing)).authorDeletedAt).toBeDefined();
      expect(await where(w, beside)).toEqual([50, 80]);
    });

    test('takes it off the map when the line goes too far to be what they crossed', async () => {
      const w = await crossed();
      expect(await w.reshape(w.ridge, line(500))).toMatchObject({
        crossings: { moved: 0, removed: 1 },
      });
      expect((await w.row(w.crossing)).authorDeletedAt).toBeDefined();
      expect(await w.onMap()).toEqual([w.ridge]);
    });

    test('one past its time goes too, so it can’t come back off the line, and isn’t counted', async () => {
      const w = await world();
      const ridge = await w.draw(w.author, ridgeArgs());
      const crossing = await w.draw(w.author, {
        ...crossingArgs(ridge),
        seenAt: NOW - 71 * HOUR,
      });
      vi.setSystemTime(NOW + 2 * HOUR);
      expect(await w.offer(ridge)).toMatchObject({ crossings: [] });
      const none = { crossings: { moved: 0, removed: 0 } };
      expect(await w.reshape(ridge, line(50))).toMatchObject(none);
      expect(await where(w, crossing)).toEqual([200, 50]);
      expect(await w.reshape(ridge, line(500))).toMatchObject(none);
      expect((await w.row(crossing)).authorDeletedAt).toBeDefined();
    });

    test('however it’s redrawn, no crossing of theirs is left standing off it', async () => {
      const meters = fc.integer({ min: -400, max: 400 });
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.tuple(meters, meters), { minLength: 2, maxLength: 5 }),
          async (points) => {
            const coordinates = points.map(([e, n]) => [0.5 + e * M, 0.5 + n * M]);
            fc.pre(new Set(coordinates.map(String)).size > 1);
            vi.setSystemTime(NOW);
            const w = await crossed();
            await w.reshape(w.ridge, {
              geometryKind: 'line',
              geometry: { type: 'LineString', coordinates },
            });
            const crossing = await w.row(w.crossing);
            if (crossing.authorDeletedAt !== undefined) {
              expect(await w.onMap()).toEqual([w.ridge]);
              return;
            }
            const { onCrossable } = await import('@skating/core');
            const [lng, lat] = (crossing.geometry as never as { coordinates: [number, number] })
              .coordinates;
            const ridge = await w.row(w.ridge);
            expect(
              onCrossable({ lat, lng }, [{ id: 'r', type: ridge.type, shape: ridge as never }], 1),
            ).not.toBeNull();
          },
        ),
        { numRuns: 25 },
      );
    });
  });

  test('a crossing you move goes to the ridge you put it on, or stands by itself', async () => {
    const w = await crossed();
    const second = await w.draw(w.author, ridgeArgs(600));
    const at = (north: number) => {
      const { type: _kind, crossesHazardId: _ridge, ...shape } = crossingArgs(undefined, north);
      return shape;
    };
    expect(await w.offer(w.crossing)).toMatchObject({ crossesHazardId: w.ridge });
    // Along the one it's on, the tie holds without being sent.
    await w.reshape(w.crossing, at(10));
    expect((await w.row(w.crossing)).crossesHazardId).toBe(w.ridge);
    await w.reshape(w.crossing, at(600), { crossesHazardId: second });
    expect((await w.row(w.crossing)).crossesHazardId).toBe(second);
    await w.reshape(w.crossing, at(300));
    expect(await w.row(w.crossing)).not.toHaveProperty('crossesHazardId');
  });

  test('one marked by itself can be put on the ridge it stands on, without moving', async () => {
    const w = await crossed();
    const { type: _kind, ...shape } = crossingArgs(undefined);
    await w.t.run((ctx) => ctx.db.patch(w.crossing, { crossesHazardId: undefined }));
    const before = await w.row(w.crossing);
    const save = () => w.reshape(w.crossing, shape, { crossesHazardId: w.ridge });
    expect(await save()).toEqual({ changed: true, crossings: { moved: 0, removed: 0 } });
    expect(await w.row(w.crossing)).toEqual({
      ...before,
      crossesHazardId: w.ridge,
      reshapedAt: expect.any(Number),
    });
    // Nothing was redrawn, so there's nothing to look over, and twice is once.
    const history = await w.mod.as.query(api.contentRevisions.listForTarget, {
      targetType: 'hazard',
      targetId: w.crossing,
    });
    expect(history.revisions).toEqual([]);
    expect(await save()).toMatchObject({ changed: false });
  });

  test('a second window doesn’t undo which ridge it was put on', async () => {
    const w = await crossed();
    const { type: _kind, ...shape } = crossingArgs(undefined);
    await w.t.run((ctx) => ctx.db.patch(w.crossing, { crossesHazardId: undefined }));
    await w.reshape(w.crossing, shape, { crossesHazardId: w.ridge });
    const tied = await w.row(w.crossing);
    const second = await w.draw(w.author, ridgeArgs(60));
    await expect(
      w.reshape(w.crossing, shape, { crossesHazardId: second, basedOn: null }),
    ).rejects.toThrow(literally(RESHAPE_OVERTAKEN_WORDS));
    expect(await w.row(w.crossing)).toEqual(tied);
  });

  test('off the map with its ridge it takes no answer, from anyone, until the ridge is back', async () => {
    const w = await crossed('other');
    const before = await w.row(w.crossing);
    await w.t.run((ctx) => ctx.db.patch(w.ridge, { moderationStatus: 'hidden' }));
    // A minute on, so an answer that got in would show on its clock.
    vi.setSystemTime(NOW + MINUTE);
    const told = () =>
      w.t.run(async (ctx) => (await ctx.db.query('notificationQueue').collect()).length);
    const tellsBefore = await told();
    for (const verdict of HAZARD_VERDICTS)
      await expect(w.vote(w.crossing, w.author, verdict)).rejects.toThrow(
        literally(CROSSING_NO_ANSWER_WORDS),
      );
    expect(await w.row(w.crossing)).toEqual(before);
    expect(await told()).toBe(tellsBefore);
    await w.t.run((ctx) => ctx.db.patch(w.ridge, { moderationStatus: 'visible' }));
    await w.vote(w.crossing, w.author, 'still_there');
    expect((await w.row(w.crossing)).lastConfirmedAt).toBeGreaterThanOrEqual(NOW + MINUTE);
  });

  test('one only past its own time still does: getting across it brings it back', async () => {
    const w = await crossed('other');
    vi.setSystemTime(NOW + 73 * HOUR);
    expect(await w.onMap()).toEqual([w.ridge]);
    await w.vote(w.crossing, w.author, 'still_there');
    expect(await w.onMap()).toEqual(expect.arrayContaining([w.ridge, w.crossing]));
  });
});

/** Where a notice, a mail or a job for later would be written. */
const TELLS = ['notificationQueue', 'notifications', '_scheduled_functions'];
/** Every table there is, so a write to one nobody thought of is seen. */
const TABLES = (await import('./schema')).default.tables;
