import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  edit,
  HOUR,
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
  type T,
  WENT_IN,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import { HAZARD_MAX_PER_REPORT } from './hazards';
import { pinMarkAt } from './lib/accidentPins';

/**
 * **The mark that someone went through at a pin** (D503, `wentThroughAt`): it says when its report says,
 * shows only while that report is up with the section on it, and otherwise the pin is an ordinary one that
 * nobody has confirmed. The same answer from every read of a hazard.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const AT = OFF_ICE - HOUR;
const MARKED = { wentThroughAt: AT } as const;

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedPerson(t, 'Pat');
  const reader = await seedPerson(t, 'reader');
  return { t, lake, author, reader };
}
const stored = (t: T, id: Id<'hazards'>) => t.run((ctx) => ctx.db.get(id));
const allPins = (t: T) => t.run((ctx) => ctx.db.query('hazards').collect());

type Shown = { wentThroughAt?: number; wentThroughReportId?: string; provisional: boolean };
/** One pin, as each read a reader has gives it. They must agree. */
async function shown(reader: Person, lake: Id<'waterBodies'>, id: Id<'hazards'>): Promise<Shown> {
  const pick = (h: Shown | null | undefined): Shown => {
    if (!h) throw new Error('the pin is not in this read');
    return {
      provisional: h.provisional,
      ...('wentThroughAt' in h ? { wentThroughAt: h.wentThroughAt } : {}),
      ...('wentThroughReportId' in h ? { wentThroughReportId: h.wentThroughReportId } : {}),
    } as Shown;
  };
  const listed = await reader.as.query(api.hazards.listForBody, { waterBodyId: lake });
  const view = await reader.as.query(api.hazards.listInViewport, {
    viewport: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
  });
  const one = await reader.as.query(api.hazards.get, { hazardId: id });
  const reads = [
    pick(listed.find((h) => h._id === id)),
    pick(view.hazards.find((h) => h._id === id)),
    pick(one as unknown as Shown),
  ];
  for (const read of reads) expect(read).toEqual(reads[0]);
  return reads[0] as Shown;
}
const PLAIN: Shown = { provisional: true };
/** No mark, and confirmed anyway: two people each saw it. */
const SEEN_TWICE: Shown = { provisional: false };

const drop = (person: Person, lake: Id<'waterBodies'>, over = {}, east = 0) =>
  person.as.mutation(api.hazards.create, {
    waterBodyId: lake,
    ...pinArgs({ ...MARKED, ...over }, east),
  } as never) as Promise<Id<'hazards'>>;

describe('a pin with no report yet', () => {
  test('keeps its mark, and is confirmed from the start', async () => {
    const { t, lake, author, reader } = await world();
    const id = await drop(author, lake);
    expect(await shown(reader, lake, id)).toEqual({ wentThroughAt: AT, provisional: false });
    const plain = await drop(author, lake, { wentThroughAt: undefined }, 5_000);
    expect(await shown(reader, lake, plain)).toEqual(PLAIN);
    expect((await allPins(t)).length).toBe(2);
    const offered = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId: lake,
      skateEndTime: NOW + HOUR,
    });
    expect(offered.find((h) => h._id === id)).toMatchObject({ wentThroughAt: AT });
    expect(offered.find((h) => h._id === plain)).not.toHaveProperty('wentThroughAt');
  });

  test('a time nothing could mean files the pin without the mark; one in the future is now', () => {
    expect(pinMarkAt(undefined, NOW, NOW)).toBeUndefined();
    expect(pinMarkAt(Number.NaN, NOW, NOW)).toBeUndefined();
    expect(pinMarkAt(Number.POSITIVE_INFINITY, NOW, NOW)).toBeUndefined();
    expect(pinMarkAt(0, NOW, NOW)).toBeUndefined();
    expect(pinMarkAt(NOW - 8 * DAY, NOW, NOW)).toBe(NOW - 8 * DAY);
    expect(pinMarkAt(NOW - 8 * DAY - 1, NOW, NOW)).toBeUndefined();
    expect(pinMarkAt(NOW + DAY, NOW, NOW)).toBe(NOW);
  });

  test('a pin saved on a phone for days is measured from when it was dropped', async () => {
    const { lake, author, reader } = await world();
    const captured = NOW - 20 * DAY;
    const id = await drop(author, lake, { capturedAt: captured, wentThroughAt: captured - HOUR });
    expect((await shown(reader, lake, id)).wentThroughAt).toBe(captured - HOUR);
    const wrong = await drop(author, lake, { wentThroughAt: 1_000 }, 5_000);
    expect(await shown(reader, lake, wrong)).toEqual(PLAIN);
  });

  test('a suggested crossing never takes it', async () => {
    const { t, lake, author } = await world();
    const id = await drop(author, lake, { type: 'ridge_crossing' });
    expect(await stored(t, id)).not.toHaveProperty('wentThroughAt');
  });
});

describe('a pin that belongs to a report', () => {
  const pinOf = async (t: T, reportId: Id<'reports'>) => {
    const pin = (await allPins(t)).find((h) => h.originReportId === reportId);
    if (!pin) throw new Error('the report has no pin');
    return pin._id;
  };

  test('says when the report says, whatever the pin was sent with', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      accident: { ...WENT_IN, at: AT },
      hazards: [pinArgs({ wentThroughAt: AT - 5 * HOUR }), pinArgs({}, 5_000)],
    });
    const marks = (await allPins(t)).map((h) => h.wentThroughAt);
    expect(marks).toEqual([AT, undefined]);
    expect(await shown(reader, lake, await pinOf(t, reportId))).toEqual({
      wentThroughAt: AT,
      wentThroughReportId: reportId,
      provisional: false,
    });
  });

  test('with no time given, it is when they came off the ice', async () => {
    const { t, lake, author } = await world();
    const reportId = await post(author, lake, { hazards: [pinArgs(MARKED)] });
    expect((await stored(t, await pinOf(t, reportId)))?.wentThroughAt).toBe(OFF_ICE);
  });

  test('sent marked on a report without the section, it is an ordinary pin', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      accident: undefined,
      hazards: [pinArgs(MARKED)],
    });
    expect(await shown(reader, lake, await pinOf(t, reportId))).toEqual(PLAIN);
  });

  test('dropped first and taken into the report later, it takes the report’s time', async () => {
    const { t, lake, author, reader } = await world();
    const id = await drop(author, lake);
    const reportId = await post(author, lake, {
      skateEndTime: NOW,
      accident: { ...WENT_IN, at: AT + 30 * 60_000 },
      attachHazardIds: [id],
    });
    expect((await stored(t, id))?.originReportId).toBe(reportId);
    expect((await shown(reader, lake, id)).wentThroughAt).toBe(AT + 30 * 60_000);
  });

  test('an edited time moves the mark; the section taken out clears it, and put back doesn’t restore it', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      accident: { ...WENT_IN, at: AT },
      hazards: [pinArgs(MARKED), pinArgs({}, 5_000)],
    });
    const id = await pinOf(t, reportId);
    await edit(author, reportId, { accident: { ...WENT_IN, at: AT - HOUR } });
    expect((await shown(reader, lake, id)).wentThroughAt).toBe(AT - HOUR);
    // An older app's edit says nothing about it, and moves nothing.
    await edit(author, reportId, {});
    expect((await shown(reader, lake, id)).wentThroughAt).toBe(AT - HOUR);
    await edit(author, reportId, { accident: null });
    expect(await shown(reader, lake, id)).toEqual(PLAIN);
    expect((await allPins(t)).every((h) => h.wentThroughAt === undefined)).toBe(true);
  });

  test('hidden with its report, and back with it', async () => {
    const { t, lake, author, reader } = await world();
    const mod = await seedPerson(t, 'mod', {}, { role: 'moderator' });
    const reportId = await post(author, lake, { hazards: [pinArgs(MARKED)] });
    const id = await pinOf(t, reportId);
    const set = (status: string) =>
      mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'report',
        targetId: reportId,
        status,
        reason: 'Checking this one.',
      } as never);
    await set('hidden');
    // The pin is a warning of its own, so it stays; what it says of a person doesn't.
    expect(await shown(reader, lake, id)).toEqual(PLAIN);
    await set('visible');
    expect((await shown(reader, lake, id)).wentThroughAt).toBe(OFF_ICE);
    await author.as.mutation(api.reports.remove, { reportId });
    expect(await shown(reader, lake, id)).toEqual(PLAIN);
  });
});

describe('a pin dropped while editing a posted report', () => {
  const hazardIdsOf = async (t: T, id: Id<'reports'>) => (await reportOf(t, id)).hazardIdsCreated;

  test('joins it, takes its time, and keeps the type it was filed as', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      accident: { ...WENT_IN, at: AT },
      hazards: [pinArgs({}, 5_000)],
    });
    const [had] = await hazardIdsOf(t, reportId);
    // Put up hours before the report said when: the report's word wins, about the time alone.
    const id = await drop(author, lake, { type: 'thawed_rotten', wentThroughAt: AT - 9 * HOUR });
    await edit(author, reportId, { attachHazardIds: [id] });
    expect(await hazardIdsOf(t, reportId)).toEqual([had, id]);
    expect(await stored(t, id)).toMatchObject({
      originReportId: reportId,
      type: 'thawed_rotten',
      wentThroughAt: AT,
    });
    expect(await shown(reader, lake, id)).toEqual({
      wentThroughAt: AT,
      wentThroughReportId: reportId,
      provisional: false,
    });
    // Sent again, or not at all, it changes nothing.
    await edit(author, reportId, { attachHazardIds: [id, had, id] });
    await edit(author, reportId, {});
    expect(await hazardIdsOf(t, reportId)).toEqual([had, id]);
    await edit(author, reportId, { accident: null });
    expect(await shown(reader, lake, id)).toEqual(PLAIN);
  });

  test('sent with the edit that adds the section, it takes that section’s time', async () => {
    const { t, lake, author } = await world();
    const reportId = await post(author, lake, { accident: undefined });
    const id = await drop(author, lake);
    await edit(author, reportId, { accident: WENT_IN, attachHazardIds: [id] });
    expect((await stored(t, id))?.wentThroughAt).toBe(OFF_ICE);
  });

  test('someone else’s, another lake’s, another report’s and a hidden one are left as they are', async () => {
    const { t, lake, author, reader } = await world();
    const other = await seedLake(t, 'Sample Pond');
    const reportId = await post(author, lake);
    const theirs = await drop(reader, lake, {}, 1_000);
    const elsewhere = await drop(author, other);
    const taken = await drop(author, lake, {}, 2_000);
    const first = await post(author, lake, { attachHazardIds: [taken] });
    const hidden = await drop(author, lake, {}, 3_000);
    await t.run((ctx) => ctx.db.patch(hidden, { moderationStatus: 'hidden' }));
    await edit(author, reportId, { attachHazardIds: [theirs, elsewhere, taken, hidden] });
    expect(await hazardIdsOf(t, reportId)).toEqual([]);
    expect((await stored(t, theirs))?.originReportId).toBeUndefined();
    expect((await stored(t, elsewhere))?.originReportId).toBeUndefined();
    expect((await stored(t, taken))?.originReportId).toBe(first);
    expect((await stored(t, hidden))?.originReportId).toBeUndefined();
  });

  test('the cap counts what the report has, and an author who can’t post hazards is refused', async () => {
    const { t, lake, author } = await world();
    const full = Array.from({ length: HAZARD_MAX_PER_REPORT }, (_, i) => pinArgs({}, i * 1_000));
    const reportId = await post(author, lake, { hazards: full });
    const had = await hazardIdsOf(t, reportId);
    expect(had).toHaveLength(HAZARD_MAX_PER_REPORT);
    const id = await drop(author, lake, {}, -1_000);
    const add = (ids: Id<'hazards'>[]) => edit(author, reportId, { attachHazardIds: ids });
    await expect(add([id])).rejects.toThrow('Too many hazards for one report');
    await expect(add(Array(200).fill(id))).rejects.toThrow('Too many hazards for one report');
    // The ones it has are no more hazards, so they are never refused.
    await add(had);
    expect(await hazardIdsOf(t, reportId)).toEqual(had);
    const plain = await post(author, lake);
    await t.run((ctx) => ctx.db.patch(author.id, { canPostHazards: false }));
    await expect(edit(author, plain, { attachHazardIds: [id] })).rejects.toThrow();
    await add(had);
    expect((await stored(t, id))?.originReportId).toBeUndefined();
  });
});

describe('a pin whose answer was lost', () => {
  test('is found by its key, by its author alone, as the pin the map draws', async () => {
    const { t, lake, author, reader } = await world();
    const id = await drop(author, lake, { idempotencyKey: 'key-1' });
    const ask = (as: { query: T['query'] }, ...idempotencyKeys: string[]) =>
      as.query(api.hazards.filedUnder, { idempotencyKeys });
    expect(await ask(author.as, 'key-1', 'key-2')).toEqual([
      { idempotencyKey: 'key-1', hazardId: id },
    ]);
    expect(await ask(reader.as, 'key-1')).toEqual([]);
    expect(await ask(t, 'key-1')).toEqual([]);
    expect(await ask(t.withIdentity({ subject: 'newcomer' }), 'key-1')).toEqual([]);
    const first = await drop(reader, await seedLake(t, 'Sample Pond'), {});
    const under = await t.run(async (ctx) => {
      await ctx.db.patch(id, { mergedIntoHazardId: first });
      return ctx.db.get(id);
    });
    expect(under?.mergedIntoHazardId).toBe(first);
    expect(await ask(author.as, 'key-1')).toEqual([{ idempotencyKey: 'key-1', hazardId: first }]);
  });
});

describe('two pins folded into one', () => {
  const survivorAndLoser = async (t: T): Promise<[Doc<'hazards'>, Doc<'hazards'>]> => {
    const pins = await allPins(t);
    const loser = pins.find((h) => h.mergedIntoHazardId !== undefined);
    const survivor = pins.find((h) => h._id === loser?.mergedIntoHazardId);
    if (!loser || !survivor) throw new Error('nothing was folded');
    return [survivor, loser];
  };

  /** The report's own pin and one already up, folded as the app once did by itself. */
  const foldReports = async (t: T, first: Id<'hazards'>, reportId: Id<'reports'>) => {
    const [own] = (await reportOf(t, reportId)).hazardIdsCreated;
    await foldTogether(t, first, own as Id<'hazards'>);
  };

  test('the survivor shows the mark of the one folded into it, and an unmerge gives it back', async () => {
    const { t, lake, author, reader } = await world();
    const mod = await seedPerson(t, 'mod', {}, { role: 'moderator' });
    const first = await drop(reader, lake, { wentThroughAt: undefined, seenAt: AT });
    const reportId = await post(author, lake, { hazards: [pinArgs(MARKED, 5)] });
    await foldReports(t, first, reportId);
    const [survivor, loser] = await survivorAndLoser(t);
    expect(survivor._id).toBe(first);
    expect(await shown(reader, lake, first)).toEqual({
      wentThroughAt: OFF_ICE,
      wentThroughReportId: reportId,
      provisional: false,
    });
    await mod.as.mutation(api.hazards.unmerge, { hazardId: loser._id, reason: 'Two spots.' });
    // Two spots, so the one who saw the other is no witness to this one.
    expect(await shown(reader, lake, first)).toEqual({ provisional: true });
    expect((await shown(reader, lake, loser._id)).wentThroughAt).toBe(OFF_ICE);
  });

  test('two marks: the newest shows, and the other is still there when that report goes', async () => {
    const { t, lake, reader } = await world();
    const sam = await seedPerson(t, 'Sam');
    const first = await drop(reader, lake, { wentThroughAt: AT - DAY, seenAt: AT - DAY });
    const reportId = await post(sam, lake, { hazards: [pinArgs(MARKED, 5)] });
    await foldReports(t, first, reportId);
    expect((await shown(reader, lake, first)).wentThroughAt).toBe(OFF_ICE);
    await sam.as.mutation(api.reports.remove, { reportId });
    expect(await shown(reader, lake, first)).toEqual({
      wentThroughAt: AT - DAY,
      provisional: false,
    });
  });

  test('a report’s pin seen before one already posted takes it in, and leaves it on the map when the report goes', async () => {
    const { t, lake, reader } = await world();
    const sam = await seedPerson(t, 'Sam');
    const first = await drop(reader, lake, { wentThroughAt: AT });
    const reportId = await post(sam, lake, { hazards: [pinArgs(MARKED, 5)] });
    await foldReports(t, first, reportId);
    const [survivor, loser] = await survivorAndLoser(t);
    expect(loser._id).toBe(first);
    expect(survivor).toMatchObject({ originReportId: reportId, firstReportedAt: OFF_ICE });
    expect((await shown(reader, lake, survivor._id)).wentThroughAt).toBe(OFF_ICE);
    // The link to the one posted first still opens the hazard.
    expect((await reader.as.query(api.hazards.get, { hazardId: first }))?._id).toBe(survivor._id);
    await sam.as.mutation(api.reports.remove, { reportId });
    expect(await shown(reader, lake, survivor._id)).toEqual({
      wentThroughAt: AT,
      provisional: false,
    });
  });

  test('a marked pin folded into a stranger’s before the report was written follows the report', async () => {
    const { t, lake, author, reader } = await world();
    const first = await drop(reader, lake, { wentThroughAt: undefined });
    // The phone is handed the survivor's id, and sends that with the report.
    expect(await foldTogether(t, first, await drop(author, lake, {}, 5))).toBe(first);
    const reportId = await post(author, lake, { attachHazardIds: [first] });
    const [, loser] = await survivorAndLoser(t);
    expect(loser).toMatchObject({ originReportId: reportId, wentThroughAt: OFF_ICE });
    expect((await stored(t, first))?.originReportId).toBeUndefined();
    expect(await shown(reader, lake, first)).toMatchObject({ wentThroughReportId: reportId });
    await edit(author, reportId, { accident: null });
    expect(await shown(reader, lake, first)).toEqual(SEEN_TWICE);
  });

  test('a marked pin folded into the report’s own is the report’s too, on an edit or a create', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, { hazards: [pinArgs()] });
    const [own] = (await reportOf(t, reportId)).hazardIdsCreated;
    // As one person's two were folded before each was kept (D527).
    const second = await drop(author, lake, {}, 5);
    await t.run((ctx) => ctx.db.patch(second, { mergedIntoHazardId: own }));
    await edit(author, reportId, { accident: WENT_IN, attachHazardIds: [own] });
    const [survivor, loser] = await survivorAndLoser(t);
    expect(survivor._id).toBe(own);
    expect(loser).toMatchObject({ originReportId: reportId, wentThroughAt: OFF_ICE });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([own]);
    await edit(author, reportId, { accident: null });
    expect((await shown(reader, lake, survivor._id)).wentThroughAt).toBeUndefined();
  });

  test('a folded pin on another lake is left alone, on a create or an edit', async () => {
    const { t, lake, author, reader } = await world();
    const elsewhere = await seedLake(t, 'Sample Pond');
    const first = await drop(reader, elsewhere, { wentThroughAt: undefined });
    expect(await foldTogether(t, first, await drop(author, elsewhere, {}, 5))).toBe(first);
    const reportId = await post(author, lake, { attachHazardIds: [first] });
    await edit(author, reportId, { accident: WENT_IN, attachHazardIds: [first] });
    const [, loser] = await survivorAndLoser(t);
    expect(loser.originReportId).toBeUndefined();
    expect(loser.wentThroughAt).toBe(AT);
    await edit(author, reportId, { accident: null });
    expect(await shown(reader, elsewhere, first)).toMatchObject({ wentThroughAt: AT });
    expect(await shown(reader, elsewhere, first)).not.toHaveProperty('wentThroughReportId');
  });

  test('a bay’s list keeps the mark of a pin folded in from outside it', async () => {
    const { t, lake, author, reader } = await world();
    const bay = await seedBay(t, lake, reader.id);
    const first = await drop(reader, lake, { wentThroughAt: undefined });
    await foldTogether(t, first, await drop(author, lake, {}, 5));
    const [, loser] = await survivorAndLoser(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(first, { subAreaId: bay });
      await ctx.db.patch(loser._id, { subAreaId: undefined });
    });
    const listed = await reader.as.query(api.hazards.listForBody, {
      waterBodyId: lake,
      subAreaId: bay,
    });
    expect(listed).toMatchObject([{ _id: first, wentThroughAt: AT, provisional: false }]);
  });
});
