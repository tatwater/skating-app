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
  seedClock,
  seedLake,
  seedPerson,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';

/**
 * **What surrounds a report on its lake** (D655): the hazards its author marked there that day and didn't
 * file with it, who else marked the same ones, everyone else's on the lake now, and a recent accident. And
 * that a card says the same of thin ice as the open report does.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const PLAIN = { accident: undefined, observedFrom: 'on_ice' as const };

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  return { t, lake, author: await seedPerson(t, 'Pat'), reader: await seedPerson(t, 'reader') };
}
const around = (who: Person, reportId: string) =>
  who.as.query(api.hazards.aroundReport, { reportId });
const draw = (who: Person, waterBodyId: Id<'waterBodies'>, over: object = {}, east = 0) =>
  who.as.mutation(api.hazards.create, { waterBodyId, ...pinArgs({ ...over }, east) } as never);
const block = (who: Person, blocked: Person) =>
  who.as.mutation(api.blocks.block, { targetUserId: blocked.id });
const cardOf = async (who: Person, lake: Id<'waterBodies'>, reportId: Id<'reports'>) =>
  (await who.as.query(api.reports.recentCardsForBodies, { waterBodyIds: [lake] } as never)).find(
    (card: { reportId: string }) => card.reportId === reportId,
  );

describe('the hazards its author marked apart from it', () => {
  test('are listed, and bring the thin ice warning with no figure, on the card too', async () => {
    const { lake, author, reader } = await world();
    const ridge = await draw(author, lake, { type: 'pressure_ridge', seenAt: OFF_ICE }, 900);
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs({ type: 'wet_crack' })],
    });
    const before = await around(reader, reportId);
    expect(before.also).toMatchObject([
      { id: ridge, type: 'pressure_ridge', firstReportedAt: OFF_ICE, mayTakeBack: false },
    ]);
    expect(before.thinIceMarked).toBe(false);
    expect(await cardOf(reader, lake, reportId)).not.toHaveProperty('thinIceMarked');

    const thin = await draw(author, lake, { seenAt: OFF_ICE - HOUR }, 1800);
    const after = await around(reader, reportId);
    expect(after.also.map((h) => h.id)).toEqual([ridge, thin]);
    expect(after.thinIceMarked).toBe(true);
    const card = await cardOf(reader, lake, reportId);
    expect(card).toMatchObject({ thinIceMarked: true });
    expect(card).not.toHaveProperty('thinIce');
    expect(card).not.toHaveProperty('thickness');
  });

  test('say where they are as the hazards it filed do: how far from a place they aren’t by', async () => {
    const { t, lake, author, reader } = await world();
    await t.run((ctx) =>
      ctx.db.insert('bodyLandmarks', {
        waterBodyId: lake,
        name: 'Fox Point',
        kind: 'bridge',
        point: { lat: 0.5, lng: 0.5 },
        source: 'osm',
        externalIds: [],
        aliases: [],
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await draw(author, lake, { type: 'pressure_ridge', seenAt: OFF_ICE }, 900);
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs({ type: 'wet_crack' }, 900)],
    });
    const [also] = (await around(reader, reportId)).also;
    expect(also?.fromLandmark).toMatchObject({ name: 'Fox Point', way: 'east' });
    const [filed] = await reader.as.query(api.hazards.listForReport, { reportId });
    expect(also?.fromLandmark).toEqual(filed?.fromLandmark);
  });

  test('are on the card by kind: each once, never a way across, nor what a sighting put up', async () => {
    const { t, lake, author, reader } = await world();
    const elsewhere = await seedLake(t, 'Quiet Lake');
    const quiet = await post(author, elsewhere, PLAIN);
    await draw(author, lake, { type: 'open_water', seenAt: OFF_ICE }, 900);
    await draw(author, lake, { type: 'ridge_crossing', seenAt: OFF_ICE }, 1800);
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs({ type: 'wet_crack' })],
      sightings: [
        {
          type: 'open',
          where: { point: { coord: { lng: 0.5 + 2700 / 111_320, lat: 0.5 }, radiusMeters: 75 } },
        },
      ],
    });
    const card = await cardOf(reader, lake, reportId);
    expect(card).toMatchObject({ hazardTypes: ['wet_crack', 'open_water'] });
    expect(card).not.toHaveProperty('thinIceMarked');
    expect(await cardOf(reader, elsewhere, quiet)).not.toHaveProperty('hazardTypes');
  });

  test('name on the card what an answer in another report of theirs put up: this one never says it', async () => {
    const { t, lake, author, reader } = await world();
    const open = (east: number) => ({
      type: 'open',
      where: {
        point: { coord: { lng: 0.5 + east / 111_320, lat: 0.5 }, radiusMeters: 75 },
      },
    });
    const morning = await post(author, lake, { ...PLAIN, sightings: [open(0)] });
    const quiet = await post(author, lake, { ...PLAIN, skateEndTime: OFF_ICE + HOUR });
    expect(await cardOf(reader, lake, quiet)).toMatchObject({ hazardTypes: ['open_water'] });
    const same = await post(author, lake, {
      ...PLAIN,
      skateEndTime: OFF_ICE + 2 * HOUR,
      sightings: [open(0)],
    });
    for (const said of [morning, same])
      expect(await cardOf(reader, lake, said)).not.toHaveProperty('hazardTypes');
    // A pin from before one kept the answer it was made from is known by its words, on its own report alone.
    await t.run(async (ctx) => {
      const [first, ...later] = await ctx.db.query('hazards').collect();
      if (first) await ctx.db.patch(first._id, { fromSighting: undefined });
      for (const pin of later) await ctx.db.delete(pin._id);
    });
    expect(await cardOf(reader, lake, morning)).not.toHaveProperty('hazardTypes');
    expect(await cardOf(reader, lake, quiet)).toHaveProperty('hazardTypes');
  });

  test('come with the lake’s own list, which the phone draws from, as they do on a card', async () => {
    const { lake, author, reader } = await world();
    await draw(author, lake, { type: 'thin_ice', seenAt: OFF_ICE });
    await draw(author, lake, { type: 'open_water', seenAt: OFF_ICE }, 900);
    const reportId = await post(author, lake, PLAIN);
    const { page } = await reader.as.query(api.reports.listByWaterBody, {
      waterBodyId: lake,
      paginationOpts: { numItems: 20, cursor: null },
    } as never);
    expect(page).toMatchObject([
      { _id: reportId, thinIceMarked: true, hazardTypes: ['open_water'] },
    ]);
  });

  test('a card says its report conflicts with another, and nothing where none does (D660)', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    expect(await cardOf(reader, lake, reportId)).not.toHaveProperty('conflicting');
    await t.run((ctx) => ctx.db.patch(reportId, { conflicting: true }));
    expect(await cardOf(reader, lake, reportId)).toMatchObject({ conflicting: true });
    // Settled since: the flag is written false, never taken off the row.
    await t.run((ctx) => ctx.db.patch(reportId, { conflicting: false }));
    expect(await cardOf(reader, lake, reportId)).not.toHaveProperty('conflicting');
  });

  test('one filed with it brings the warning as well, and is never listed twice', async () => {
    const { lake, author, reader } = await world();
    const reportId = await post(author, lake, { ...PLAIN, hazards: [pinArgs()] });
    expect(await around(reader, reportId)).toMatchObject({ also: [], thinIceMarked: true });
    expect(await cardOf(reader, lake, reportId)).toMatchObject({ thinIceMarked: true });
  });

  test('on a report from before hazards were tied to one, are found all the same', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    // Marked that day, and neither row says anything of the other.
    const loose = await draw(author, lake, { seenAt: OFF_ICE });
    expect(await reportOf(t, reportId)).not.toHaveProperty('hazardIdsLeftOut');
    expect((await around(reader, reportId)).also.map((h) => h.id)).toEqual([loose]);
  });

  test('are the lake’s own day, and nobody else’s', async () => {
    const t = harness();
    const lake = await seedLake(t, 'Western Lake');
    await seedClock(t, lake, 'America/Los_Angeles');
    const author = await seedPerson(t, 'Pat');
    const reader = await seedPerson(t, 'reader');
    // Off the ice at 11 PM Pacific on the 15th, which is the 16th in the group email's zone.
    const end = Date.UTC(2027, 0, 16, 7);
    vi.setSystemTime(end);
    const noon = await draw(author, lake, { seenAt: end - 11 * HOUR });
    const dayBefore = await draw(author, lake, { seenAt: end - 24 * HOUR }, 900);
    vi.setSystemTime(NOW);
    // 12:30 AM there, the next day.
    const next = await draw(author, lake, { seenAt: end + 90 * MINUTE }, 1800);
    const reportId = await post(author, lake, { ...PLAIN, skateEndTime: end });
    const ids = (await around(reader, reportId)).also.map((h) => h.id);
    expect(ids).toEqual([noon]);
    expect(ids).not.toContain(dayBefore);
    expect(ids).not.toContain(next);
  });

  test('leave out one they unticked, for the card and its warning as well', async () => {
    const { t, lake, author, reader } = await world();
    const unticked = await draw(author, lake, { seenAt: OFF_ICE });
    const reportId = await post(author, lake, {
      ...PLAIN,
      leaveOutHazardIds: [unticked, unticked],
    });
    expect(await around(reader, reportId)).toMatchObject({
      also: [],
      thinIceMarked: false,
      // Still on the lake, so the line for the rest of it counts it.
      onLake: [unticked],
    });
    expect(await cardOf(reader, lake, reportId)).not.toHaveProperty('thinIceMarked');
    // Which ones is between the author and staff.
    expect((await reportOf(t, reportId)).hazardIdsLeftOut).toEqual([unticked]);
    const served = await reader.as.query(api.reports.get, { reportId });
    expect(served).not.toBeNull();
    expect(JSON.stringify(served)).not.toContain('hazardIdsLeftOut');
    // Added to the report later on, it's the report's.
    await edit(author, reportId, { ...PLAIN, attachHazardIds: [unticked] });
    expect((await around(reader, reportId)).thinIceMarked).toBe(true);
  });

  test('leave out one a moderator hid, and one they took back', async () => {
    const { t, lake, author, reader } = await world();
    const hidden = await draw(author, lake, { seenAt: OFF_ICE });
    const gone = await draw(author, lake, { type: 'open_water', seenAt: OFF_ICE }, 900);
    const reportId = await post(author, lake, PLAIN);
    expect((await around(reader, reportId)).also).toHaveLength(2);
    await t.run((ctx) => ctx.db.patch(hidden, { moderationStatus: 'hidden' }));
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: gone });
    expect(await around(reader, reportId)).toMatchObject({
      also: [],
      thinIceMarked: false,
      onLake: [],
    });
  });

  test('on a lake since joined with another, and anywhere on a lake the report saw a bay of', async () => {
    const { t, lake, author, reader } = await world();
    await seedBay(t, lake, author.id, 'North Cove');
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs({ type: 'wet_crack' })],
    });
    const bay = await t.run((ctx) => ctx.db.query('waterBodySubAreas').first());
    const loose = await draw(author, lake, { seenAt: OFF_ICE }, 1800);
    // The pin is out in the lake, and the report is the bay's.
    await t.run(async (ctx) => {
      if (bay === null) throw new Error('no bay');
      await ctx.db.patch(reportId, { subAreaId: bay._id, subAreaName: 'North Cove' });
      await ctx.db.patch(loose, { subAreaId: undefined, subAreaName: undefined });
    });
    expect((await around(reader, reportId)).also.map((h) => h.id)).toEqual([loose]);

    const joined = await seedLake(t, 'The Whole Lake');
    await t.run(async (ctx) => {
      await ctx.db.patch(lake, { mergedIntoId: joined });
      for (const pin of await ctx.db.query('hazards').collect())
        await ctx.db.patch(pin._id, { waterBodyId: joined });
    });
    const after = await around(reader, reportId);
    expect(after.also.map((h) => h.id)).toEqual([loose]);
    expect(after.onLake).toHaveLength(2);
  });
});

describe('who else marked the same one', () => {
  async function folded() {
    const w = await world();
    const { t, lake, author } = w;
    const other = await seedPerson(t, 'Noreen');
    const theirs = await draw(other, lake, { seenAt: OFF_ICE - HOUR });
    const mine = await draw(author, lake, { seenAt: OFF_ICE }, 5);
    await foldTogether(t, theirs, mine);
    return { ...w, other, theirs, reportId: await post(author, lake, PLAIN) };
  }

  test('is named, and is “you” to them', async () => {
    const { reader, other, theirs, reportId } = await folded();
    const seen = await around(reader, reportId);
    expect(seen.also.map((h) => h.id)).toEqual([theirs]);
    expect(seen.markedToo).toEqual([{ hazardId: theirs, names: ['Noreen'], others: 0 }]);
    expect((await around(other, reportId)).markedToo).toEqual([
      { hazardId: theirs, you: true, names: [], others: 0 },
    ]);
  });

  test.each(['blocked them', 'was blocked by them'])(
    'is named to staff, one who %s included, as the hazard’s own page names them',
    async (how) => {
      const { t, reader, other, theirs, reportId } = await folded();
      await (how === 'blocked them' ? block(reader, other) : block(other, reader));
      await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
      expect((await around(reader, reportId)).markedToo).toEqual([
        { hazardId: theirs, names: ['Noreen'], others: 0 },
      ]);
    },
  );

  test('isn’t named across a block, or once their account is gone, and the hazard stays', async () => {
    const { t, reader, other, theirs, reportId } = await folded();
    const unnamed = [{ hazardId: theirs, names: [], others: 1 }];
    await block(other, reader);
    const seen = await around(reader, reportId);
    expect(seen.also).toHaveLength(1);
    expect(seen.markedToo).toEqual(unnamed);
    const third = await seedPerson(t, 'third');
    await t.run((ctx) => ctx.db.patch(other.id, { deletionRequestedAt: NOW }));
    expect((await around(third, reportId)).markedToo).toEqual(unnamed);
    // One a moderator hid is nobody's mark here.
    await t.run(async (ctx) => {
      for (const pin of await ctx.db.query('hazards').collect())
        if (pin.mergedIntoHazardId !== undefined)
          await ctx.db.patch(pin._id, { moderationStatus: 'hidden' });
    });
    expect((await around(third, reportId)).markedToo).toEqual([]);
  });
});

describe('the rest of the lake’s', () => {
  test('are what its page shows now, and no more', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const onPage = async () =>
      (await reader.as.query(api.hazards.listForBody, { waterBodyId: lake }))
        .map((h) => h._id)
        .sort();
    const counted = async () => [...(await around(reader, reportId)).onLake].sort();
    expect(await counted()).toEqual([]);

    const ridge = await draw(reader, lake, { type: 'pressure_ridge' });
    const crossing = await draw(
      reader,
      lake,
      { type: 'ridge_crossing', crossesHazardId: ridge },
      5,
    );
    const hole = await draw(reader, lake, { type: 'drilled_hole' }, 900);
    const again = await draw(author, lake, { type: 'drilled_hole' }, 905);
    await foldTogether(t, hole, again);
    const healed = await draw(reader, lake, {}, 1800);
    const hidden = await draw(reader, lake, {}, 2700);
    const lastWinter = await draw(reader, lake, {}, 3600);
    await t.run(async (ctx) => {
      await ctx.db.patch(healed, { status: 'archived' });
      await ctx.db.patch(hidden, { moderationStatus: 'hidden' });
      await ctx.db.patch(lastWinter, { firstReportedAt: NOW - 300 * DAY });
    });
    expect(await counted()).toEqual([ridge, crossing, hole].sort());
    expect(await counted()).toEqual(await onPage());

    // The crossing goes with its window, or with its ridge.
    vi.setSystemTime(NOW + 4 * DAY);
    expect(await counted()).toEqual(await onPage());
    expect(await counted()).not.toContain(crossing);
    vi.setSystemTime(NOW);
    await t.run((ctx) => ctx.db.patch(ridge, { status: 'archived' }));
    expect(await counted()).toEqual([hole]);
    expect(await counted()).toEqual(await onPage());
  });

  test('past what’s read, it says so', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const one = await draw(reader, lake);
    await t.run(async (ctx) => {
      const row = await ctx.db.get(one);
      if (row === null) throw new Error('no pin');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < 300; i++) await ctx.db.insert('hazards', rest);
    });
    const seen = await around(reader, reportId);
    expect(seen.onLakeCapped).toBe(true);
    expect(seen.onLake).toHaveLength(300);
  });
});

describe('a recent accident there', () => {
  test('is told on other reports of the lake, and not on its own or another account of it', async () => {
    const { t, lake, author, reader } = await world();
    const before = await post(reader, lake, PLAIN);
    expect(await around(reader, before)).not.toHaveProperty('accident');
    const accident = await post(author, lake, { accident: { who: ['me'], at: OFF_ICE - HOUR } });
    expect((await around(reader, before)).accident).toEqual({
      reportId: accident,
      at: OFF_ICE - HOUR,
      skateEndTime: OFF_ICE,
      timeZone: 'America/New_York',
    });
    expect(await around(reader, accident)).not.toHaveProperty('accident');

    // Somebody who was there tells it too: neither page says it happened twice.
    const witness = await seedPerson(t, 'Noreen');
    const second = await post(witness, lake, {
      accident: { who: ['companion'], at: OFF_ICE - HOUR - 10 * MINUTE },
    });
    expect(await around(reader, accident)).not.toHaveProperty('accident');
    expect(await around(reader, second)).not.toHaveProperty('accident');
    // Another one, hours apart, is another.
    const later = await post(witness, lake, {
      skateEndTime: NOW,
      accident: { who: ['me'], at: NOW - MINUTE },
    });
    expect((await around(reader, accident)).accident?.reportId).toBe(later);
  });

  test('goes after about three days, or with its report, and a block doesn’t keep it back', async () => {
    const { t, lake, author, reader } = await world();
    const plain = await post(reader, lake, PLAIN);
    const accident = await post(author, lake);
    await block(reader, author);
    expect((await around(reader, plain)).accident?.reportId).toBe(accident);
    await t.run((ctx) => ctx.db.patch(accident, { moderationStatus: 'hidden' }));
    expect(await around(reader, plain)).not.toHaveProperty('accident');
    await t.run((ctx) => ctx.db.patch(accident, { moderationStatus: 'visible' }));
    vi.setSystemTime(OFF_ICE + 71 * HOUR);
    expect((await around(reader, plain)).accident?.reportId).toBe(accident);
    vi.setSystemTime(OFF_ICE + 73 * HOUR);
    expect(await around(reader, plain)).not.toHaveProperty('accident');
  });
});

describe('hidden by a moderator, and brought back', () => {
  const moderated = async () => {
    const w = await world();
    const mod = await seedPerson(w.t, 'Mo', {}, { role: 'moderator' });
    const set = (
      targetType: 'hazard' | 'report',
      targetId: string,
      status: 'hidden' | 'removed' | 'visible',
    ) =>
      mod.as.mutation(api.moderation.setModerationStatus, {
        targetType,
        targetId,
        status,
        ...(status === 'visible' ? {} : { reason: 'Spam' }),
      });
    return { ...w, mod, set };
  };

  for (const status of ['hidden', 'removed'] as const) {
    test(`a hazard ${status} leaves the report, its card and the rest of the lake, until it’s restored`, async () => {
      const { lake, author, reader, set } = await moderated();
      const thin = await draw(author, lake, { seenAt: OFF_ICE });
      const reportId = await post(author, lake, PLAIN);
      const said = async () => {
        const page = await around(reader, reportId);
        const card = await cardOf(reader, lake, reportId);
        return {
          also: page.also.map((h) => h.id),
          warns: page.thinIceMarked,
          onLake: page.onLake,
          card: card !== undefined && 'thinIceMarked' in card,
        };
      };
      const up = { also: [thin], warns: true, onLake: [thin], card: true };
      expect(await said()).toEqual(up);
      await set('hazard', thin, status);
      expect(await said()).toEqual({ also: [], warns: false, onLake: [], card: false });
      await set('hazard', thin, 'visible');
      expect(await said()).toEqual(up);
    });

    test(`an accident’s report ${status} leaves its page, the cards and the lake’s line, until it’s restored`, async () => {
      const { lake, author, reader, mod, set } = await moderated();
      const plain = await post(reader, lake, PLAIN);
      const reportId = await post(author, lake, { accident: { who: ['me'], at: OFF_ICE - HOUR } });
      const said = async () => ({
        page: (await reader.as.query(api.reports.get, { reportId })) !== null,
        card: (await cardOf(reader, lake, reportId)) !== undefined,
        strip: (await reader.as.query(api.accidents.forBody, { waterBodyId: lake }))?.reportId,
        beside: (await around(reader, plain)).accident?.reportId,
        // Its own page's read says nothing either, while it's down.
        around: (await around(reader, reportId)).onLake.length > 0,
      });
      const up = { page: true, card: true, strip: reportId, beside: reportId, around: true };
      const down = { page: false, card: false, strip: undefined, beside: undefined, around: false };
      await draw(author, lake, { type: 'open_water', seenAt: OFF_ICE }, 900);
      expect(await said()).toEqual(up);
      const { actionId } = await set('report', reportId, status);
      expect(await said()).toEqual(down);
      await mod.as.mutation(api.undo.run, { actionId });
      expect(await said()).toEqual(up);
      await set('report', reportId, status);
      expect(await said()).toEqual(down);
      await set('report', reportId, 'visible');
      expect(await said()).toEqual(up);
    });
  }
});

describe('who may read it', () => {
  test('whoever can read the report: nobody signed out, and none of a hidden one', async () => {
    const { t, lake, author, reader } = await world();
    await draw(author, lake, { seenAt: OFF_ICE });
    const reportId = await post(author, lake, PLAIN);
    const nothing = { also: [], thinIceMarked: false, markedToo: [], onLake: [] };
    expect(await t.query(api.hazards.aroundReport, { reportId })).toEqual(nothing);
    expect(await around(reader, 'nonsense')).toEqual(nothing);
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    expect(await around(reader, reportId)).toEqual(nothing);
  });

  test('an id that isn’t one is answered with nothing, not refused: the page asks before it knows', async () => {
    const { reader } = await world();
    expect(await around(reader, 'nonsense')).toMatchObject({ also: [], onLake: [] });
  });

  test('somebody its author has a block with still gets every hazard (D3)', async () => {
    const { lake, author, reader } = await world();
    const loose = await draw(author, lake, { seenAt: OFF_ICE });
    const reportId = await post(author, lake, PLAIN);
    for (const [who, whom] of [
      [reader, author],
      [author, reader],
    ] as const)
      await block(who, whom);
    expect(await around(reader, reportId)).toMatchObject({
      also: [{ id: loose }],
      thinIceMarked: true,
    });
  });
});
