import { sightingKey } from '@skating/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  edit,
  harness,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  reportOf,
  seedLake,
  seedPerson,
  type T,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';

/**
 * **Whose hazard is whose** (D3): what one skater says is never word of another's hazard unless they said
 * it was that one, and a sighting that isn't has its own mark where it was seen.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const PLAIN = { accident: undefined, observedFrom: 'on_ice' as const };
const at = (east: number) => ({ lng: 0.5 + east / 111_320, lat: 0.5 });
const sighting = (east: number, type: 'open' | 'skim' = 'open') => ({
  type,
  where: { point: { coord: at(east), radiusMeters: 75 } },
});
const lead = (over = {}, east = 0) => pinArgs({ type: 'open_water', ...over }, east);
/** Half a lake of it, drawn as one area: every spot below lies in it or against it. */
const HALF = {
  type: 'open_water' as const,
  geometryKind: 'polygon' as const,
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [0.49, 0.49],
        [0.505, 0.49],
        [0.505, 0.51],
        [0.49, 0.51],
        [0.49, 0.49],
      ],
    ],
  },
};

const create = (who: Person, lake: Id<'waterBodies'>, args: object) =>
  who.as.mutation(api.hazards.create, { waterBodyId: lake, ...args } as never);
/** Its author draws it again, as the editor would: from the drawing that's up. */
async function move(who: Person, hazardId: Id<'hazards'>, args: ReturnType<typeof lead>) {
  const offer = await who.as.query(api.hazardReshape.offer, { hazardId });
  if (!offer?.open) return;
  const { geometryKind, geometry, radiusMeters } = args;
  await who.as.mutation(api.hazardReshape.reshape, {
    hazardId,
    geometryKind,
    geometry,
    radiusMeters,
    basedOn: offer.basedOn,
  } as never);
}
const listed = (reader: Person, lake: Id<'waterBodies'>) =>
  reader.as.query(api.hazards.listForBody, { waterBodyId: lake });

async function world() {
  const t = harness();
  const lake = await seedLake(t, 'Example Pond', { interiorPoint: { lat: 0.5, lng: 0.5 } });
  return {
    t,
    lake,
    owner: await seedPerson(t, 'Owner'),
    author: await seedPerson(t, 'Author'),
    reader: await seedPerson(t, 'Reader'),
  };
}

const ask = (
  who: Person,
  lake: Id<'waterBodies'>,
  sightings: ReturnType<typeof sighting>[],
  over: { own?: string[]; posted?: string } = {},
) =>
  who.as.query(api.sightingMatches.toAskAbout, {
    waterBodyId: lake,
    sightings,
    own: [],
    ...over,
  });

describe('a sighting nobody asked about', () => {
  test('beside half a lake of somebody’s open water is its own, where it was seen', async () => {
    const { t, lake, owner, author, reader } = await world();
    vi.setSystemTime(NOW - 5 * DAY);
    const theirs = await create(owner, lake, { ...HALF, seenAt: NOW - 5 * DAY });
    vi.setSystemTime(NOW);
    const before = await reader.as.query(api.hazards.get, { hazardId: theirs });
    const reportId = await post(author, lake, { ...PLAIN, sightings: [sighting(500)] });
    const [mine] = (await reportOf(t, reportId)).hazardIdsCreated as [Id<'hazards'>];
    expect(mine).not.toBe(theirs);
    expect(await reader.as.query(api.hazards.get, { hazardId: theirs })).toEqual(before);
    const [pin] = (await listed(reader, lake)).filter((h) => h._id === mine);
    expect(pin).toMatchObject({ geometryKind: 'point_radius', firstReportedAt: OFF_ICE });
    expect(pin?.geometry).toMatchObject({ coordinates: [at(500).lng, at(500).lat] });
  });
});

describe('is that the one you mean?', () => {
  test('is asked of one that covers the spot, the smallest of them, once each', async () => {
    const { lake, owner, author } = await world();
    const half = await create(owner, lake, HALF);
    expect(await ask(author, lake, [sighting(0)])).toEqual([
      { sighting: sightingKey(sighting(0)), hazardId: half },
    ]);
    const small = await create(owner, lake, lead({}, 10));
    expect(await ask(author, lake, [sighting(0), sighting(0), sighting(-400)])).toEqual([
      { sighting: sightingKey(sighting(0)), hazardId: small },
      { sighting: sightingKey(sighting(-400)), hazardId: half },
    ]);
  });

  test('not of another kind, a far one, one gone, or last winter’s; nor of a sighting that makes no pin', async () => {
    const { t, lake, owner, author } = await world();
    const theirs = await create(owner, lake, lead());
    expect(await ask(author, lake, [sighting(0, 'skim'), sighting(900)])).toEqual([]);
    expect(await ask(author, lake, [{ type: 'open' } as never])).toEqual([]);
    for (const gone of [
      { moderationStatus: 'hidden' as const },
      { status: 'archived' as const },
      { firstReportedAt: NOW - 400 * DAY },
    ]) {
      const was = await t.run((ctx) => ctx.db.get(theirs));
      await t.run((ctx) => ctx.db.patch(theirs, gone));
      expect(await ask(author, lake, [sighting(0)])).toEqual([]);
      await t.run((ctx) => ctx.db.replace(theirs, was as never));
    }
    expect(await ask(author, lake, [sighting(0)])).toHaveLength(1);
    // Only of someone who can answer.
    expect(
      await t.query(api.sightingMatches.toAskAbout, {
        waterBodyId: lake,
        sightings: [sighting(0)],
        own: [],
      }),
    ).toEqual([]);
  });

  test('stops looking on a crowded lake, and what it didn’t ask about has its own mark', async () => {
    const { t, lake, owner, author, reader } = await world();
    const half = await create(owner, lake, HALF);
    const near = await create(owner, lake, lead({ radiusMeters: 10 }, 60));
    // Each near enough to be looked at, and none of them it.
    const crowd = (n: number) =>
      t.run(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(near)) as Doc<'hazards'>;
        for (let i = 0; i < n; i++) await ctx.db.insert('hazards', row);
      });
    await crowd(28);
    expect(await ask(author, lake, [sighting(0)])).toMatchObject([{ hazardId: half }]);
    await crowd(1);
    expect(await ask(author, lake, [sighting(0)])).toEqual([]);
    const count = (await listed(reader, lake)).length;
    await post(author, lake, { ...PLAIN, sightings: [sighting(0)] });
    expect(await listed(reader, lake)).toHaveLength(count + 1);
  });

  test('not where they drew it in this report, nor of what an edited one said already', async () => {
    const { lake, owner, author } = await world();
    await create(owner, lake, HALF);
    const drawn = await create(author, lake, lead({ drawnInReport: 'r1' }, 5));
    expect(await ask(author, lake, [sighting(0)], { own: [drawn, 'nonsense'] })).toEqual([]);

    const reportId = await post(author, lake, { ...PLAIN, sightings: [sighting(-300)] });
    const now = [sighting(-300), sighting(-600)];
    expect(await ask(author, lake, now, { posted: reportId })).toMatchObject([
      { sighting: sightingKey(sighting(-600)) },
    ]);
    // One that names nothing is a new report's draft key.
    expect(await ask(author, lake, now, { posted: 'r2' })).toHaveLength(2);
    // Nor is somebody else's report theirs to be told about.
    const others = await post(owner, lake, { ...PLAIN, sightings: [sighting(-300)] });
    expect(await ask(author, lake, now, { posted: others })).toHaveLength(2);
  });

  test('*yes* puts up no second pin, and is word of theirs only as the confirmation it comes with', async () => {
    const { t, lake, owner, author, reader } = await world();
    const theirs = await create(owner, lake, { ...HALF, seenAt: NOW - 2 * DAY });
    const before = await reader.as.query(api.hazards.get, { hazardId: theirs });
    const sameAs = [{ sighting: sightingKey(sighting(0)), hazardId: theirs }];
    const reportId = await post(author, lake, { ...PLAIN, sightings: [sighting(0)], sameAs });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    expect(await reader.as.query(api.hazards.get, { hazardId: theirs })).toEqual(before);
    await author.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: theirs,
      verdict: 'still_there',
      via: 'report_flow',
      observedAt: OFF_ICE,
    });
    // On the day it was seen, not the day it was posted.
    expect(await reader.as.query(api.hazards.get, { hazardId: theirs })).toMatchObject({
      lastConfirmedAt: OFF_ICE,
    });
  });

  test('*yes* about one that isn’t up here, or couldn’t be it, still leaves a warning where it was seen', async () => {
    const { t, lake, owner, author, reader } = await world();
    const elsewhere = await seedLake(t, 'Second Pond');
    const far = await create(owner, lake, lead({}, 900));
    const other = await create(owner, lake, pinArgs({}, 0));
    const away = await create(owner, elsewhere, lead());
    const cleared = await create(owner, lake, lead());
    await t.run((ctx) => ctx.db.patch(cleared, { status: 'archived' }));
    // Answered before the season turned over, and posted after: off the map since.
    const lastWinter = await create(owner, lake, lead());
    await t.run((ctx) => ctx.db.patch(lastWinter, { firstReportedAt: NOW - 400 * DAY }));
    const said = [far, other, away, cleared, lastWinter, 'nonsense'];
    for (const [i, hazardId] of said.entries()) {
      const east = -1000 * (i + 1);
      const spot =
        hazardId === far ? sighting(800) : sighting(hazardId === 'nonsense' ? east : i / 10);
      const count = (await listed(reader, lake)).length;
      await post(author, lake, {
        ...PLAIN,
        sightings: [spot],
        sameAs: [{ sighting: sightingKey(spot), hazardId }],
      });
      expect(await listed(reader, lake)).toHaveLength(count + 1);
    }
  });

  test('goes by where a hazard stands now, once its author has moved it', async () => {
    const { lake, owner, author, reader } = await world();
    const theirs = await create(owner, lake, lead());
    const sameAs = [{ sighting: sightingKey(sighting(0)), hazardId: theirs }];
    expect(await ask(author, lake, [sighting(0)])).toHaveLength(1);
    await move(owner, theirs, lead({}, 700));
    expect(await ask(author, lake, [sighting(0)])).toEqual([]);
    expect(await ask(author, lake, [sighting(700)])).toMatchObject([{ hazardId: theirs }]);
    // Asked before it moved, and answered after: where they saw it still gets a warning.
    await post(author, lake, { ...PLAIN, sightings: [sighting(0)], sameAs });
    expect(await listed(reader, lake)).toHaveLength(2);
    // And the one that moved gets no word from somebody who never saw it there.
    const answer = (east: number) =>
      author.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: theirs,
        verdict: 'still_there',
        via: 'report_flow',
        sightings: [sighting(east)],
      });
    const says = () => reader.as.query(api.hazards.get, { hazardId: theirs });
    const before = await says();
    await expect(answer(0)).rejects.toThrow('isn’t on the map where you saw it anymore');
    // Nor from a sighting that makes no hazard, which was never asked about.
    await expect(answer(1e7)).rejects.toThrow('isn’t on the map where you saw it anymore');
    expect(await says()).toEqual(before);
    await answer(700);
    expect(await says()).toMatchObject({ confirmCount: 1 });
  });

  test('holds for one added in an edit, and for a Post’s pins filed ahead of it', async () => {
    const { lake, owner, author, reader } = await world();
    const theirs = await create(owner, lake, lead());
    const sameAs = [{ sighting: sightingKey(sighting(0)), hazardId: theirs }];
    const reportId = await post(author, lake, PLAIN);
    await edit(author, reportId, { ...PLAIN, sightings: [sighting(0)], sameAs });
    expect(await listed(reader, lake)).toHaveLength(1);

    const file = (over: object) =>
      author.as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [sighting(0)],
        ...over,
      });
    expect(await file({ sameAs })).toEqual([{ key: expect.any(String) }]);
    expect(await listed(reader, lake)).toHaveLength(1);
    expect(await file({ idempotencyKey: 'r2' })).toEqual([
      { key: expect.any(String), id: expect.any(String) },
    ]);
    expect(await listed(reader, lake)).toHaveLength(2);
  });
});

/** Something one skater does that says nothing of anyone else's hazard. */
type Act =
  | { do: 'pin'; east: number; type: 'open_water' | 'thin_ice'; agoDays: number }
  | { do: 'area'; agoDays: number }
  | { do: 'report'; east: number; type: 'open' | 'skim'; drawn?: number }
  | { do: 'part'; type: 'open' | 'skim'; part: 'bay' | 'middle' | 'W' }
  | { do: 'edit'; east: number }
  | { do: 'file'; east: number }
  | { do: 'withdraw' }
  | { do: 'move'; east: number }
  | { do: 'confirmOwn'; verdict: 'still_there' | 'healing_unsafe' };

const east = fc.integer({ min: -60, max: 60 }).map((n) => n * 10);
const seen = fc.constantFrom('open' as const, 'skim' as const);
const act: fc.Arbitrary<Act> = fc.oneof(
  fc.record({
    do: fc.constant('pin' as const),
    east,
    type: fc.constantFrom('open_water' as const, 'thin_ice' as const),
    agoDays: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({ do: fc.constant('area' as const), agoDays: fc.integer({ min: 0, max: 5 }) }),
  fc.record(
    { do: fc.constant('report' as const), east, type: seen, drawn: east },
    { requiredKeys: ['do', 'east', 'type'] },
  ),
  fc.record({
    do: fc.constant('part' as const),
    type: seen,
    part: fc.constantFrom('bay' as const, 'middle' as const, 'W' as const),
  }),
  fc.record({ do: fc.constant('edit' as const), east }),
  fc.record({ do: fc.constant('file' as const), east }),
  fc.record({ do: fc.constant('withdraw' as const) }),
  fc.record({ do: fc.constant('move' as const), east }),
  fc.record({
    do: fc.constant('confirmOwn' as const),
    verdict: fc.constantFrom('still_there' as const, 'healing_unsafe' as const),
  }),
);

/** Each act, by one person, with what they've put up so far. */
async function perform(
  t: T,
  who: Person,
  lake: Id<'waterBodies'>,
  bay: Id<'waterBodySubAreas'>,
  acts: readonly Act[],
) {
  const mine: Id<'hazards'>[] = [];
  let last: { id: Id<'reports'>; sightings: ReturnType<typeof sighting>[] } | null = null;
  const took = async (id: Id<'reports'>) =>
    mine.push(...((await reportOf(t, id)).hazardIdsCreated as Id<'hazards'>[]));
  for (const [i, a] of acts.entries()) {
    // Each a minute after the last: nothing here is a test of how many one person may post at once.
    vi.setSystemTime(NOW + i * 60_000);
    if (a.do === 'pin')
      mine.push(
        await create(who, lake, pinArgs({ type: a.type, seenAt: NOW - a.agoDays * DAY }, a.east)),
      );
    if (a.do === 'area')
      mine.push(await create(who, lake, { ...HALF, seenAt: NOW - a.agoDays * DAY }));
    if (a.do === 'report') {
      const sightings = [sighting(a.east, a.type)];
      const hazards = a.drawn === undefined ? [] : [lead({}, a.drawn)];
      last = { id: await post(who, lake, { ...PLAIN, sightings, hazards }), sightings };
      await took(last.id);
    }
    if (a.do === 'part') {
      const where = a.part === 'bay' ? { subAreaId: bay } : { sector: a.part };
      await took(await post(who, lake, { ...PLAIN, sightings: [{ type: a.type, where }] }));
    }
    if (a.do === 'edit' && last !== null) {
      const sightings: ReturnType<typeof sighting>[] = [...last.sightings, sighting(a.east)];
      await edit(who, last.id, { ...PLAIN, sightings });
      last = { id: last.id, sightings };
      await took(last.id);
    }
    if (a.do === 'file')
      await who.as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: `file-${i}`,
        observedFrom: 'on_ice',
        sightings: [sighting(a.east)],
      });
    if (a.do === 'withdraw') {
      const id = mine.pop();
      // One already taken back is refused, which changes nothing either.
      if (id !== undefined)
        await who.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: id }).catch(() => {});
    }
    if (a.do === 'move') {
      const id = mine.at(-1);
      if (id !== undefined) await move(who, id, lead({}, a.east));
    }
    if (a.do === 'confirmOwn') {
      const id = mine.at(-1);
      if (id !== undefined)
        await who.as
          .mutation(api.hazardConfirmations.confirm, {
            hazardId: id,
            verdict: a.verdict,
            via: 'report_flow',
          })
          .catch(() => {});
    }
  }
  vi.setSystemTime(NOW + acts.length * 60_000);
}

describe('the rule', () => {
  test('no un-asked act of one skater changes what another’s hazard says (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(act, { minLength: 1, maxLength: 5 }), async (acts) => {
        vi.setSystemTime(NOW);
        const { t, lake, owner, author, reader } = await world();
        const bay = await t.run((ctx) =>
          ctx.db.insert('waterBodySubAreas', {
            waterBodyId: lake,
            name: 'Example Bay',
            searchText: 'Example Bay',
            polygon: HALF.geometry,
            bbox: { minLat: 0.49, minLng: 0.49, maxLat: 0.51, maxLng: 0.505 },
            centroid: { lat: 0.5, lng: 0.497 },
            surfaceAreaSqM: 1e6,
            displayScore: 1,
            minVisibleZoom: 10,
            createdByUserId: owner.id,
            createdAt: NOW,
            updatedAt: NOW,
          }),
        );
        const theirs = [
          await create(owner, lake, { ...HALF, seenAt: NOW - 4 * DAY }),
          await create(owner, lake, lead({ seenAt: NOW - 2 * DAY })),
          await create(owner, lake, pinArgs({ seenAt: NOW - 3 * DAY }, 200)),
        ];
        // Each read at one moment, before and after, so only what somebody did can tell them apart.
        const after = NOW + acts.length * 60_000;
        const says = async () => {
          vi.setSystemTime(after);
          const list = await listed(reader, lake);
          return Promise.all(
            theirs.map(async (id) => ({
              page: await reader.as.query(api.hazards.get, { hazardId: id }),
              row: list.find((h) => h._id === id),
            })),
          );
        };
        const before = await says();
        expect(before.every((h) => h.page && h.row)).toBe(true);
        vi.setSystemTime(NOW);
        await perform(t, author, lake, bay, acts);
        expect(await says()).toEqual(before);
      }),
      { numRuns: 40 },
    );
  }, 120_000);
});
