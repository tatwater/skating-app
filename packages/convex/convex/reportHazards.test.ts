import { CROSSING_REPORT_TOO_OLD_MESSAGE, STALE_HAZARD_MESSAGE, sightingKey } from '@skating/core';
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
  seedBay,
  seedLake,
  seedPerson,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import { HAZARD_MAX_PER_REPORT } from './hazards';

/**
 * **The hazards a report filed**: listed on its page and in its sheet, and one drawn while editing it is
 * the report's as soon as it's on the map.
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
const listed = (who: Person, reportId: string) =>
  who.as.query(api.hazards.listForReport, { reportId });
const own = async (who: Person, hazardIds: string[]) =>
  (await who.as.query(api.hazards.listOwn, { hazardIds })).hazards;
const draw = (who: Person, waterBodyId: Id<'waterBodies'>, over: object = {}, east = 0) =>
  who.as.mutation(api.hazards.create, { waterBodyId, ...pinArgs({ ...over }, east) } as never);

describe('a report’s hazards', () => {
  test('are named with their place and day, to anyone who can read it', async () => {
    const { t, lake, author, reader } = await world();
    await seedBay(t, lake, author.id, 'North Cove');
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs(), pinArgs({ type: 'pressure_ridge' }, 900)],
    });
    const seen = {
      placeLine: 'North Cove',
      firstReportedAt: OFF_ICE,
      createdAt: expect.any(Number),
      retired: false,
      expired: false,
    };
    expect(await listed(reader, reportId)).toMatchObject([
      { type: 'thin_ice', ...seen, mayTakeBack: false },
      { type: 'pressure_ridge', ...seen, mayTakeBack: false },
    ]);
    // With what tells one from another of its kind: where its middle is, and how it was drawn.
    for (const h of await listed(reader, reportId)) {
      const row = await t.run((ctx) => ctx.db.get(h.id));
      expect(h.geometryKind).toBe(row?.geometryKind);
      expect(h.extentMeters).toBe(2 * (row?.radiusMeters ?? 0));
      expect(h.coord.lat).toBeCloseTo(((row?.bbox.minLat ?? 0) + (row?.bbox.maxLat ?? 0)) / 2, 9);
    }
    expect((await listed(author, reportId)).map((h) => h.mayTakeBack)).toEqual([true, true]);
  });

  test('say how much shore one follows and how far out, for one drawn as a stretch of it', async () => {
    const { lake, author, reader } = await world();
    const [east, out] = [268 / 111_320, 25 / 111_320];
    // Its middle on the lake's south shore, or the same drawing out in the middle of it.
    const band = (lat: number) =>
      pinArgs({
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0.5, lat - out],
              [0.5 + east, lat - out],
              [0.5 + east, lat + out],
              [0.5, lat + out],
              [0.5, lat - out],
            ],
          ],
        },
        radiusMeters: undefined,
        bufferMeters: 0,
      });
    const hazards = [band(0), band(0.5), pinArgs({}, 900)];
    const reportId = await post(author, lake, { ...PLAIN, hazards });
    const rows = await listed(reader, reportId);
    const south = rows.find((h) => h.coord.lat < 0.01);
    const [stretch, ...others] = [south, ...rows.filter((h) => h !== south)];
    expect(others).toHaveLength(2);
    expect(stretch?.shore).toEqual({ alongMeters: expect.any(Number), outMeters: 25 });
    expect(stretch?.shore?.alongMeters).toBeCloseTo(268, -1);
    for (const h of others) expect(h).not.toHaveProperty('shore');
  });

  test('come with what their author wrote on them, and with nothing nobody did', async () => {
    const { t, lake, author, reader } = await world();
    const open = { type: 'open' as const, where: { sector: 'N' as const } };
    const reportId = await post(author, lake, {
      accident: undefined,
      observedFrom: 'shore',
      sightings: [open],
      hazards: [
        pinArgs({ description: 'Creaks by the big rock.' }),
        // One from before a pin said which answer it was made from.
        pinArgs({ type: 'pressure_ridge', description: 'Seen, not skated: Pressure ridge' }, 900),
        pinArgs({ type: 'open_water', description: 'Seen, not skated: Still open' }, 1800),
      ],
    });
    const ids = (await reportOf(t, reportId)).hazardIdsCreated as Id<'hazards'>[];
    // One made from the answer, whose words are the app's: the report says that already.
    await t.run((ctx) =>
      ctx.db.patch(ids[2] as Id<'hazards'>, { fromSighting: sightingKey(open) }),
    );
    const words = async () => {
      const rows = await listed(reader, reportId);
      return [rows.find((h) => h.type === 'thin_ice'), ...rows].map((h) => h?.words)[0];
    };
    expect(await words()).toBe('Creaks by the big rock.');
    for (const h of await listed(reader, reportId))
      if (h.type !== 'thin_ice') expect(h).not.toHaveProperty('words');

    // Folded into somebody else's, it's still what this report's author wrote.
    const theirs = await draw(reader, lake, { description: 'Thin all along here.' });
    await t.run((ctx) => ctx.db.patch(theirs, { firstReportedAt: OFF_ICE - DAY }));
    expect(await foldTogether(t, theirs, ids[0] as Id<'hazards'>)).toBe(theirs);
    expect(await words()).toBe('Creaks by the big rock.');
    // So it is when two of the report's own are one by now, and the newer says nothing.
    expect(await foldTogether(t, theirs, ids[2] as Id<'hazards'>)).toBe(theirs);
    await t.run((ctx) => ctx.db.patch(ids[2] as Id<'hazards'>, { createdAt: NOW + DAY }));
    const both = (await listed(reader, reportId)).filter((h) => h.id === theirs);
    expect(both).toMatchObject([{ words: 'Creaks by the big rock.' }]);
    // And somebody who has left took their words with them.
    await t.run((ctx) => ctx.db.patch(ids[0] as Id<'hazards'>, { description: undefined }));
    expect(await words()).toBeUndefined();
  });

  test('are kept from anyone who can’t read the report, and a mistyped link is none', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, { ...PLAIN, hazards: [pinArgs()] });
    expect(await t.query(api.hazards.listForReport, { reportId })).toEqual([]);
    expect(await listed(reader, 'nonsense')).toEqual([]);
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    expect(await listed(reader, reportId)).toEqual([]);
  });

  test('are told to staff on a hidden report too, and to nobody else that way', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = (await post(author, lake, {
      ...PLAIN,
      hazards: [pinArgs({ description: 'Soft by the inlet' })],
    })) as Id<'reports'>;
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    const asStaff = (who: Person) => who.as.query(api.hazards.listForReportAsStaff, { reportId });
    await expect(asStaff(reader)).rejects.toThrow();
    await expect(asStaff(author)).rejects.toThrow();
    await expect(t.query(api.hazards.listForReportAsStaff, { reportId })).rejects.toThrow();
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    expect(await asStaff(reader)).toMatchObject([
      { type: 'thin_ice', words: 'Soft by the inlet', retired: false },
    ]);
  });

  test('leave out one taken down, and still say one that was cleared or has aged off', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [
        pinArgs(),
        pinArgs({ type: 'open_water' }, 900),
        pinArgs({ type: 'ridge_crossing' }, 1800),
      ],
    });
    const [hidden, cleared] = (await reportOf(t, reportId)).hazardIdsCreated as [
      Id<'hazards'>,
      Id<'hazards'>,
    ];
    await t.run(async (ctx) => {
      await ctx.db.patch(hidden, { moderationStatus: 'hidden' });
      await ctx.db.patch(cleared, { status: 'archived' });
      for (const { _id } of await ctx.db.query('hazards').collect())
        await ctx.db.patch(_id, { movedAt: NOW, redrawnAt: NOW });
    });
    expect((await listed(reader, reportId)).map((h) => h.movedAt)).toEqual([undefined, NOW]);
    vi.setSystemTime(NOW + 5 * DAY);
    const rows = await listed(reader, reportId);
    expect(rows).toMatchObject([
      { type: 'open_water', retired: true, expired: false },
      { type: 'ridge_crossing', retired: false, expired: true },
    ]);
    // Neither is on the map, so neither says it was moved there.
    expect(rows.map((h) => h.movedAt ?? h.redrawnAt)).toEqual([undefined, undefined]);
  });

  test('one folded into someone else’s is theirs now, on the day this author saw it, once', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await draw(reader, lake, { seenAt: NOW - DAY });
    const reportId = await post(author, lake, { ...PLAIN, hazards: [pinArgs({}, 5)] });
    const [own] = (await reportOf(t, reportId)).hazardIdsCreated as [Id<'hazards'>];
    expect(await foldTogether(t, theirs, own)).toBe(theirs);
    expect(await listed(author, reportId)).toMatchObject([
      { id: theirs, firstReportedAt: OFF_ICE, mayTakeBack: false },
    ]);
    // Moved by whoever's it is, which on this report would read as its author.
    await t.run((ctx) => ctx.db.patch(theirs, { movedAt: NOW, redrawnAt: NOW }));
    const [row] = await listed(author, reportId);
    expect([row?.movedAt, row?.redrawnAt]).toEqual([undefined, undefined]);
    // Theirs on the same list, older or newer than this one, never lends it their day.
    for (const createdAt of [NOW - DAY, NOW + DAY]) {
      const { hazardIdsCreated } = await reportOf(t, reportId);
      await t.run(async (ctx) => {
        await ctx.db.patch(theirs, { createdAt });
        await ctx.db.patch(reportId, { hazardIdsCreated: [...hazardIdsCreated, theirs] });
      });
      expect(await listed(author, reportId)).toMatchObject([
        { id: theirs, firstReportedAt: OFF_ICE },
      ]);
    }
    // Hidden, it's gone from here too.
    await t.run((ctx) => ctx.db.patch(theirs, { moderationStatus: 'hidden' }));
    expect(await listed(author, reportId)).toEqual([]);
  });

  test('the spot someone went through can’t be taken back on its own', async () => {
    const { lake, author } = await world();
    const reportId = await post(author, lake, {
      hazards: [pinArgs({ wentThroughAt: OFF_ICE })],
    });
    expect(await listed(author, reportId)).toMatchObject([{ mayTakeBack: false }]);
  });

  test('says which one is where someone went through, for as long as the report says so', async () => {
    const { t, lake, author, reader } = await world();
    await seedBay(t, lake, author.id, 'North Cove');
    const reportId = await post(author, lake, {
      hazards: [pinArgs({ wentThroughAt: OFF_ICE }), pinArgs({ type: 'pressure_ridge' }, 900)],
    });
    const spots = async () => (await listed(reader, reportId)).map((h) => h.wentThrough);
    const [spot, other] = await spots();
    expect(spot?.placeLine).toBe('North Cove');
    expect(spot?.coord.lat).toBeCloseTo(0.5, 5);
    expect(spot?.coord.lng).toBeCloseTo(0.5, 5);
    expect(other).toBeUndefined();
    await edit(author, reportId, { accident: null });
    expect(await spots()).toEqual([undefined, undefined]);
  });

  test('says so when that spot is drawn by another pin now, its own place and theirs to open', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      hazards: [pinArgs({ wentThroughAt: OFF_ICE }), pinArgs({}, 200)],
    });
    const [marked, plain] = (await reportOf(t, reportId)).hazardIdsCreated;
    await t.run(async (ctx) => {
      if (marked === undefined || plain === undefined) throw new Error('two pins');
      // The later of the two is read first, and stands for both.
      await ctx.db.patch(plain, { createdAt: NOW + 1 });
      await ctx.db.patch(marked, { mergedIntoHazardId: plain });
    });
    const [only, ...rest] = await listed(reader, reportId);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ id: plain, wentThrough: { coord: expect.any(Object) } });
    expect(only?.wentThrough?.coord.lng).toBeCloseTo(0.5, 5);
  });
});

describe('the hazards a draft has put up', () => {
  test('are the caller’s own, whatever ids the draft holds', async () => {
    const { t, lake, author, reader } = await world();
    const mine = await draw(author, lake);
    const theirs = await draw(reader, lake, { type: 'open_water' }, 900);
    expect(await own(author, ['nonsense', theirs, mine, mine])).toMatchObject([
      { id: mine, mayTakeBack: true },
    ]);
    expect(await t.query(api.hazards.listOwn, { hazardIds: [mine] })).toEqual({
      hazards: [],
      takenBack: [],
    });
    // Drawn on top of someone else's it's their own, unless the two were folded together.
    const onTop = await draw(author, lake, { type: 'open_water' }, 905);
    expect(await own(author, [onTop])).toMatchObject([{ id: onTop, mayTakeBack: true }]);
    await foldTogether(t, theirs, onTop);
    expect(await own(author, [theirs])).toMatchObject([{ id: theirs, mayTakeBack: false }]);
    const past = [...Array(HAZARD_MAX_PER_REPORT).fill('nonsense'), mine];
    expect(await own(author, past)).toEqual([]);
  });
});

describe('two a draft has put up that are one hazard by now', () => {
  test('are listed once, on the day of the later one', async () => {
    const { t, lake, author, reader } = await world();
    const older = await draw(author, lake, { seenAt: NOW - 2 * DAY });
    const other = await draw(author, lake, { type: 'open_water' }, 900);
    vi.setSystemTime(NOW + 1000);
    const newer = await draw(author, lake, { seenAt: NOW - DAY }, 1800);
    const theirs = await draw(reader, lake, {}, 2700);
    await t.run(async (ctx) => {
      for (const id of [older, newer]) await ctx.db.patch(id, { mergedIntoHazardId: theirs });
    });
    expect(await own(author, [newer, older, other])).toMatchObject([
      { id: other },
      { id: theirs, firstReportedAt: NOW - DAY },
    ]);
  });
});

describe('one its author has taken back since, from its own page', () => {
  test('is named to them for the draft to let go of, and nobody else’s is', async () => {
    const { lake, author, reader } = await world();
    const gone = await draw(author, lake);
    const kept = await draw(author, lake, {}, 900);
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: gone });
    const hazardIds = [gone, kept];
    const mine = await author.as.query(api.hazards.listOwn, { hazardIds });
    expect(mine.takenBack).toEqual([gone]);
    expect(mine.hazards.map((h) => h.id)).toEqual([kept]);
    expect(await reader.as.query(api.hazards.listOwn, { hazardIds })).toEqual({
      hazards: [],
      takenBack: [],
    });
  });
});

describe('a hazard drawn while editing a report', () => {
  test('is the report’s at once, seen when the report says, and moves with it', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    // Whatever day the unsaved edit has on it, the one that's up is what the hazard goes by.
    const id = await draw(author, lake, { drawnInReport: reportId, seenAt: NOW - 3 * DAY });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
    expect(await listed(reader, reportId)).toMatchObject([{ id, firstReportedAt: OFF_ICE }]);

    await edit(author, reportId, {
      ...PLAIN,
      skateEndTime: OFF_ICE - DAY,
      attachHazardIds: [id],
    });
    expect(await listed(reader, reportId)).toMatchObject([{ id, firstReportedAt: OFF_ICE - DAY }]);

    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: id });
    expect(await listed(reader, reportId)).toEqual([]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
  });

  test('can go on a report older than a week, where a new hazard couldn’t be dated', async () => {
    const { lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    vi.setSystemTime(NOW + 10 * DAY);
    const id = await draw(author, lake, { drawnInReport: reportId, seenAt: OFF_ICE });
    expect(await listed(reader, reportId)).toMatchObject([{ id, firstReportedAt: OFF_ICE }]);
    await expect(
      draw(author, lake, { drawnInReport: 'its-key', seenAt: OFF_ICE }, 900),
    ).rejects.toThrow(STALE_HAZARD_MESSAGE);
    // A crossing that would be off the map already isn't put on it.
    await expect(
      draw(author, lake, { type: 'ridge_crossing', drawnInReport: reportId }, 900),
    ).rejects.toThrow(CROSSING_REPORT_TOO_OLD_MESSAGE);
  });

  test('has the room of one an answer in the same edit takes back', async () => {
    const { t, lake, author, reader } = await world();
    const open = {
      type: 'open' as const,
      where: { point: { coord: { lng: 0.5, lat: 0.52 }, radiusMeters: 75 } },
    };
    const reportId = await post(author, lake, { ...PLAIN, sightings: [open] });
    for (let i = 1; i < HAZARD_MAX_PER_REPORT; i++)
      await draw(author, lake, { drawnInReport: reportId }, i * 900);
    const last = await draw(author, lake, { seenAt: OFF_ICE }, -900);
    await edit(author, reportId, { ...PLAIN, sightings: [], attachHazardIds: [last] });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toHaveLength(HAZARD_MAX_PER_REPORT);
    expect((await listed(reader, reportId)).map((h) => h.id)).toContain(last);
  });

  test('folded into someone else’s, it’s still listed, and the report doesn’t take theirs', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await draw(reader, lake, { seenAt: OFF_ICE });
    const reportId = await post(author, lake, PLAIN);
    const drawn = await draw(author, lake, { drawnInReport: reportId }, 5);
    expect(await foldTogether(t, theirs, drawn)).toBe(theirs);
    expect((await reportOf(t, reportId)).hazardIdsCreated).not.toContain(theirs);
    expect(await listed(author, reportId)).toMatchObject([{ id: theirs, mayTakeBack: false }]);
  });

  test('never joins somebody else’s report, a hidden one, or one on another lake', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const other = await seedLake(t, 'Second Pond');
    await draw(reader, lake, { drawnInReport: reportId });
    await draw(author, other, { drawnInReport: reportId });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    await draw(author, lake, { type: 'open_water', drawnInReport: reportId }, 900);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    const pins = await t.run((ctx) => ctx.db.query('hazards').collect());
    expect(pins).toHaveLength(3);
    expect(pins.every((pin) => pin.originReportId === undefined)).toBe(true);
  });

  test('past what one report can hold, isn’t put up at all', async () => {
    const { lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    for (let i = 0; i < HAZARD_MAX_PER_REPORT; i++)
      await draw(author, lake, { drawnInReport: reportId }, i * 900);
    expect(await listed(reader, reportId)).toHaveLength(HAZARD_MAX_PER_REPORT);
    await expect(draw(author, lake, { drawnInReport: reportId }, -900)).rejects.toThrow(
      'Too many hazards for one report',
    );
    expect(await reader.as.query(api.hazards.listForBody, { waterBodyId: lake })).toHaveLength(
      HAZARD_MAX_PER_REPORT,
    );
  });
});
