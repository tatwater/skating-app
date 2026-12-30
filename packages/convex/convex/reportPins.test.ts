import { CROSSING_PAST_MESSAGE, STALE_HAZARD_MESSAGE } from '@skating/core';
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
  rowsOf,
  seedLake,
  seedPerson,
  type T,
  WENT_IN,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';

/**
 * **The pins a report made carry its day, and follow it** (founder, 2026-12-28). What must hold through
 * every correction: only the author's own pins, only the ones made in that report, nobody's answer lost,
 * and never a warning that looks more lately seen than anyone has seen it.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const KEY = 'report-1';
const PLAIN = { accident: undefined };
/** The harness ticks its clock a millisecond at each call. */
const JUST_NOW = expect.closeTo(NOW, -2);

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedPerson(t, 'Pat');
  const reader = await seedPerson(t, 'reader');
  return { t, lake, author, reader };
}
const pinOf = async (t: T, id: Id<'hazards'>) => {
  const pin = await t.run((ctx) => ctx.db.get(id));
  if (pin === null) throw new Error('pin vanished');
  return pin;
};
/** When it was first seen, and when it was last. */
const dates = async (t: T, id: Id<'hazards'>) => {
  const { firstReportedAt, lastConfirmedAt } = await pinOf(t, id);
  return [firstReportedAt, lastConfirmedAt];
};
const drop = (person: Person, lake: Id<'waterBodies'>, over = {}, east = 0) =>
  person.as.mutation(api.hazards.create, {
    waterBodyId: lake,
    ...pinArgs(over, east),
  } as never) as Promise<Id<'hazards'>>;
const say = (
  person: Person,
  hazardId: Id<'hazards'>,
  verdict: 'still_there' | 'fully_healed',
  observedAt: number,
) =>
  person.as.mutation(api.hazardConfirmations.confirm, {
    hazardId,
    verdict,
    via: 'app_open_nearby',
    observedAt,
  });
/** A report with one hazard in it, and that hazard. */
async function reported(t: T, author: Person, lake: Id<'waterBodies'>, over = {}, pin = {}) {
  const reportId = await post(author, lake, { ...PLAIN, hazards: [pinArgs(pin)], ...over });
  const [id] = (await reportOf(t, reportId)).hazardIdsCreated;
  if (id === undefined) throw new Error('the report has no pin');
  return { reportId, id };
}

describe('a hazard drawn in a report that isn’t posted yet', () => {
  test('takes the report’s day when it posts, whatever it was dated when drawn', async () => {
    const { t, lake, author } = await world();
    // Drawn before the end time was picked, so dated now; the end was picked, then changed.
    const id = await drop(author, lake, { drawnInReport: KEY });
    const later = await drop(author, lake, { drawnInReport: KEY, seenAt: NOW - HOUR }, 5_000);
    expect(await dates(t, id)).toEqual([JUST_NOW, JUST_NOW]);
    const reportId = await post(author, lake, {
      ...PLAIN,
      idempotencyKey: KEY,
      skateEndTime: NOW - 2 * DAY,
      attachHazardIds: [id, later],
    });
    expect(await dates(t, id)).toEqual([NOW - 2 * DAY, NOW - 2 * DAY]);
    expect(await dates(t, later)).toEqual([NOW - 2 * DAY, NOW - 2 * DAY]);
    expect((await pinOf(t, id)).originReportId).toBe(reportId);
    // And goes on following it once it's up.
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await dates(t, id)).toEqual([NOW - 3 * DAY, NOW - 3 * DAY]);
  });

  test('is what they saw, even where someone else’s pin has taken it in, and theirs never moves', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await drop(reader, lake, { seenAt: NOW - DAY });
    const drawn = await drop(author, lake, { drawnInReport: KEY }, 5);
    expect(await foldTogether(t, theirs, drawn)).toBe(theirs);
    // Nothing else to say: the hazard is the observation.
    const reportId = await post(author, lake, {
      ...PLAIN,
      surfaceTags: [],
      idempotencyKey: KEY,
      skateEndTime: NOW - 4 * HOUR,
      attachHazardIds: [theirs],
    });
    const mine = (await t.run((ctx) => ctx.db.query('hazards').collect())).find(
      (h) => h.mergedIntoHazardId === theirs,
    );
    if (!mine) throw new Error('nothing was folded');
    expect(mine).toMatchObject({ originReportId: reportId, firstReportedAt: NOW - 4 * HOUR });
    expect(await dates(t, theirs)).toEqual([NOW - DAY, NOW - DAY]);
    // The spot reads as lately seen as either of them saw it, and follows when the author corrects theirs.
    const looks = async () =>
      (await reader.as.query(api.hazards.get, { hazardId: theirs }))?.freshness;
    expect(await looks()).toBe('fresh');
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await dates(t, mine._id)).toEqual([NOW - 3 * DAY, NOW - 3 * DAY]);
    expect(await looks()).not.toBe('fresh');
    expect((await pinOf(t, theirs)).originReportId).toBeUndefined();
  });

  test('a report with nothing seen in it is still refused, someone else’s pin sent along or not', async () => {
    const { lake, author, reader } = await world();
    const theirs = await drop(reader, lake);
    const bare = { ...PLAIN, surfaceTags: [], idempotencyKey: KEY, attachHazardIds: [theirs] };
    await expect(post(author, lake, bare)).rejects.toThrow();
  });
});

describe('which pins follow', () => {
  test('one drawn in it or made from its answers; not one marked on the ice, or drawn for another', async () => {
    const { t, lake, author } = await world();
    const onIce = await drop(author, lake, { seenAt: NOW - 5 * HOUR });
    const forAnother = await drop(
      author,
      lake,
      { seenAt: NOW - 5 * HOUR, drawnInReport: 'other' },
      5_000,
    );
    const { reportId, id } = await reported(
      t,
      author,
      lake,
      {
        observedFrom: 'on_ice',
        attachHazardIds: [onIce, forAnother],
        sightings: [{ type: 'open', where: { sector: 'S' as const } }],
      },
      { type: 'wet_crack' },
    );
    const made = (await reportOf(t, reportId)).hazardIdsCreated.filter(
      (h) => h !== onIce && h !== forAnother,
    );
    expect(made).toContain(id);
    expect(made).toHaveLength(2);
    await edit(author, reportId, {
      observedFrom: 'on_ice',
      sightings: [{ type: 'open', where: { sector: 'S' as const } }],
      skateEndTime: OFF_ICE - DAY,
    });
    for (const pin of made) expect(await dates(t, pin)).toEqual([OFF_ICE - DAY, OFF_ICE - DAY]);
    expect(await dates(t, onIce)).toEqual([NOW - 5 * HOUR, NOW - 5 * HOUR]);
    expect(await dates(t, forAnother)).toEqual([NOW - 5 * HOUR, NOW - 5 * HOUR]);
  });

  test('one put up on its own when the post failed takes the report’s day once it posts', async () => {
    const { t, lake, author } = await world();
    const sightings = [{ type: 'open' as const, where: { sector: 'S' as const } }];
    const [sent] = await author.as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: KEY,
      skateEndTime: NOW - DAY,
      observedFrom: 'on_ice',
      sightings,
    });
    const id = sent?.id as Id<'hazards'>;
    expect(await dates(t, id)).toEqual([NOW - DAY, NOW - DAY]);
    const reportId = await post(author, lake, {
      ...PLAIN,
      observedFrom: 'on_ice',
      sightings,
      idempotencyKey: KEY,
      attachHazardIds: [id],
    });
    expect(await dates(t, id)).toEqual([OFF_ICE, OFF_ICE]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
  });

  test('one drawn while editing it goes by its id', async () => {
    const { t, lake, author } = await world();
    const reportId = await post(author, lake, PLAIN);
    const id = await drop(author, lake, { drawnInReport: reportId });
    await edit(author, reportId, { attachHazardIds: [id] });
    expect(await dates(t, id)).toEqual([OFF_ICE, OFF_ICE]);
  });

  test('nobody else can move it', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await reported(t, author, lake);
    await expect(edit(reader, reportId, { skateEndTime: NOW - DAY })).rejects.toThrow(
      'Only the author',
    );
    // Nor by posting a report under the same name with someone's pin in hand.
    await post(reader, lake, { ...PLAIN, idempotencyKey: reportId, attachHazardIds: [id] });
    expect(await dates(t, id)).toEqual([OFF_ICE, OFF_ICE]);
    expect((await pinOf(t, id)).originReportId).toBe(reportId);
  });
});

describe('what everyone else said', () => {
  test('stays, in its order, and the newest sighting still dates the warning', async () => {
    const { t, lake, author, reader } = await world();
    const second = await seedPerson(t, 'second');
    const { reportId, id } = await reported(t, author, lake);
    await say(reader, id, 'still_there', NOW - HOUR);
    await say(second, id, 'fully_healed', NOW);
    const votes = () => t.run((ctx) => ctx.db.query('hazardConfirmations').collect());
    const before = await votes();
    const counts = { confirmCount: 1, goneCount: 1, status: 'active' };
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await pinOf(t, id)).toMatchObject({
      firstReportedAt: NOW - 4 * DAY,
      lastConfirmedAt: NOW - HOUR,
      ...counts,
    });
    // Moved past their look, it is as lately seen as its author now says, and no later.
    await edit(author, reportId, { skateEndTime: NOW - 10 * 60_000 });
    expect(await dates(t, id)).toEqual([NOW - 10 * 60_000, NOW - 10 * 60_000]);
    // And back again: their look was there all along.
    await edit(author, reportId, { skateEndTime: NOW - 2 * DAY });
    expect(await pinOf(t, id)).toMatchObject({ lastConfirmedAt: NOW - HOUR, ...counts });
    expect(await votes()).toEqual(before);
  });

  test('someone who saw it and later didn’t still did', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await reported(t, author, lake);
    await say(reader, id, 'still_there', NOW - HOUR);
    await say(reader, id, 'fully_healed', NOW);
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await dates(t, id)).toEqual([NOW - 3 * DAY, NOW - HOUR]);
  });
});

describe('a pin something has happened to', () => {
  test('folded pins keep their own days: the report’s moves, the one in it doesn’t', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await reported(t, author, lake, { skateEndTime: NOW - 2 * DAY });
    // Seen since, so it was folded into the report's.
    expect(await foldTogether(t, id, await drop(reader, lake, {}, 5))).toBe(id);
    const theirs = (await t.run((ctx) => ctx.db.query('hazards').collect())).find(
      (h) => h._id !== id,
    );
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await dates(t, id)).toEqual([NOW - 3 * DAY, NOW - 3 * DAY]);
    expect(theirs).toBeDefined();
    expect(await dates(t, theirs?._id as Id<'hazards'>)).toEqual([JUST_NOW, JUST_NOW]);
    // The spot itself is as lately seen as the newer of the two.
    const view = await reader.as.query(api.hazards.get, { hazardId: id });
    expect(view?.freshness).toBe('fresh');
  });

  test('taken back by its author, or cleared by others: left as it was', async () => {
    const { t, lake, author, reader } = await world();
    const second = await seedPerson(t, 'second');
    const { reportId, id } = await reported(t, author, lake, {
      hazards: [pinArgs(), pinArgs({}, 5_000)],
    });
    const cleared = (await reportOf(t, reportId)).hazardIdsCreated[1] as Id<'hazards'>;
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: id });
    await say(reader, cleared, 'fully_healed', NOW);
    await say(second, cleared, 'fully_healed', NOW);
    const before = [await pinOf(t, id), await pinOf(t, cleared)];
    expect(before[0]?.authorDeletedAt).toBeDefined();
    expect(before[1]?.status).toBe('archived');
    // Neither is up, so neither holds the edit to a hazard's week.
    await edit(author, reportId, { skateEndTime: NOW - 20 * DAY });
    expect([await pinOf(t, id), await pinOf(t, cleared)]).toEqual(before);
  });

  test('hidden by a moderator: it follows unseen, stays hidden, and comes back with the right day', async () => {
    const { t, lake, author } = await world();
    const { reportId, id } = await reported(t, author, lake);
    await t.run((ctx) => ctx.db.patch(id, { moderationStatus: 'hidden' }));
    await edit(author, reportId, { skateEndTime: NOW - 2 * DAY });
    expect(await pinOf(t, id)).toMatchObject({
      moderationStatus: 'hidden',
      firstReportedAt: NOW - 2 * DAY,
      lastConfirmedAt: NOW - 2 * DAY,
    });
  });

  test('made permanent by a moderator: the sighting moves, the feature is a moderator’s and doesn’t', async () => {
    const { t, lake, author } = await world();
    const mod = await seedPerson(t, 'mod', {}, { role: 'moderator' });
    const { reportId, id } = await reported(t, author, lake, {}, { type: 'pressure_ridge' });
    const featureId = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: lake,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: pinArgs().geometry,
        radiusMeters: 40,
        bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
        promotedFromHazardId: id,
        active: true,
        addedByUserId: mod.id,
        createdAt: NOW,
      }),
    );
    await t.run((ctx) => ctx.db.patch(id, { promotedToFeatureId: featureId }));
    const feature = await t.run((ctx) => ctx.db.get(featureId));
    await edit(author, reportId, { skateEndTime: NOW - 2 * DAY });
    expect(await pinOf(t, id)).toMatchObject({
      promotedToFeatureId: featureId,
      firstReportedAt: NOW - 2 * DAY,
    });
    expect(await t.run((ctx) => ctx.db.get(featureId))).toEqual(feature);
  });

  test('moved, it drops the weather added up from the old day; not moved, it keeps it', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await reported(t, author, lake);
    const weather = { decayMultiplier: 1.6, snowHidden: true, weatherAdjustedAt: NOW };
    const wet = () => t.run((ctx) => ctx.db.patch(id, weather));
    await wet();
    const untouched = await pinOf(t, id);
    await edit(author, reportId, { notes: 'Just the words.' });
    expect(await pinOf(t, id)).toEqual(untouched);
    await edit(author, reportId, { skateEndTime: NOW - DAY });
    expect(await pinOf(t, id)).not.toHaveProperty('decayMultiplier');
    // Somebody has seen it since, so its fading is measured from there either way.
    await say(reader, id, 'still_there', NOW - HOUR);
    await wet();
    await edit(author, reportId, { skateEndTime: NOW - 2 * DAY });
    expect(await pinOf(t, id)).toMatchObject({ ...weather, lastConfirmedAt: NOW - HOUR });
  });
});

describe('a hazard put on the map from the ice, in a report finished later', () => {
  test('was seen by the time it went up, however long they skated after', async () => {
    const { t, lake, author } = await world();
    const drawn = await drop(author, lake, { drawnInReport: KEY });
    const spot = await drop(author, lake, { wentThroughAt: NOW }, 5_000);
    vi.setSystemTime(NOW + 4 * HOUR);
    const reportId = await post(author, lake, {
      accident: WENT_IN,
      idempotencyKey: KEY,
      skateEndTime: NOW + 4 * HOUR,
      attachHazardIds: [drawn, spot],
    });
    for (const id of [drawn, spot]) expect(await dates(t, id)).toEqual([JUST_NOW, JUST_NOW]);
    expect((await pinOf(t, spot)).wentThroughAt).toEqual(JUST_NOW);
    // Earlier than that, it goes along as any other does.
    await edit(author, reportId, { accident: WENT_IN, skateEndTime: NOW - HOUR });
    for (const id of [drawn, spot]) expect(await dates(t, id)).toEqual([NOW - HOUR, NOW - HOUR]);
  });
});

describe('a hazard drawn in a report before its author lost hazard posting', () => {
  test('stays on the map, and the report posts without it', async () => {
    const { t, lake, author } = await world();
    const drawn = await drop(author, lake, { drawnInReport: KEY });
    await t.run((ctx) => ctx.db.patch(author.id, { canPostHazards: false }));
    const reportId = await post(author, lake, {
      ...PLAIN,
      idempotencyKey: KEY,
      attachHazardIds: [drawn],
    });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    expect((await pinOf(t, drawn)).originReportId).toBeUndefined();
  });

  test('nor is the report held up by one that was folded into someone else’s pin', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await drop(reader, lake, { seenAt: NOW - DAY });
    const drawn = await drop(author, lake, { drawnInReport: KEY }, 5);
    expect(await foldTogether(t, theirs, drawn)).toBe(theirs);
    await t.run((ctx) => ctx.db.patch(author.id, { canPostHazards: false }));
    const sent = { ...PLAIN, idempotencyKey: KEY };
    const reportId = await post(author, lake, { ...sent, attachHazardIds: [theirs] });
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    for (const h of await t.run((ctx) => ctx.db.query('hazards').collect()))
      expect(h.originReportId).toBeUndefined();
  });

  test('and one they chose from the map, not drawn in it, is still refused', async () => {
    const { t, lake, author } = await world();
    const chosen = await drop(author, lake);
    await t.run((ctx) => ctx.db.patch(author.id, { canPostHazards: false }));
    const sent = { ...PLAIN, idempotencyKey: KEY, attachHazardIds: [chosen] };
    await expect(post(author, lake, sent)).rejects.toThrow();
  });
});

describe('a day refused for a hazard', () => {
  test('changes nothing else the edit said: not the lot, the words, the pins or the history', async () => {
    const { t, lake, author } = await world();
    const lot = await t.run(async (ctx) => {
      const parkingAreaId = await ctx.db.insert('parkingAreas', {
        coord: { lat: 0.5, lng: 0.5 },
        name: 'Church lot',
        amenities: [],
        source: 'osm',
        status: 'visible',
        createdAt: NOW,
      });
      await ctx.db.insert('parkingAreaBodies', {
        parkingAreaId,
        waterBodyId: lake,
        inferred: false,
        createdAt: NOW,
      });
      return parkingAreaId;
    });
    const { reportId } = await reported(t, author, lake, { parkingAreaId: lot });
    const onIce = await drop(author, lake, {}, 5_000);
    const before = await reportOf(t, reportId);
    expect(before.parkingAreaId).toBe(lot);
    const said = { parkingAreaId: null, notes: 'Other words.', attachHazardIds: [onIce] };
    await expect(edit(author, reportId, { ...said, skateEndTime: NOW - 8 * DAY })).rejects.toThrow(
      STALE_HAZARD_MESSAGE,
    );
    expect(await reportOf(t, reportId)).toEqual(before);
    expect((await pinOf(t, onIce)).originReportId).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query('contentRevisions').collect())).toEqual([]);
    // The same edit on a day the hazard can have lands whole.
    await edit(author, reportId, { ...said, skateEndTime: NOW - DAY });
    expect((await reportOf(t, reportId)).parkingAreaId).toBeUndefined();
    expect((await pinOf(t, onIce)).originReportId).toBe(reportId);
  });
});

describe('the days it may move to', () => {
  test('none in the future, and none older than a report could be the day this one was posted', async () => {
    const { t, lake, author } = await world();
    const { reportId, id } = await reported(t, author, lake);
    await expect(edit(author, reportId, { skateEndTime: NOW + DAY })).rejects.toThrow();
    await expect(edit(author, reportId, { skateEndTime: NOW - 8 * DAY })).rejects.toThrow(
      STALE_HAZARD_MESSAGE,
    );
    expect((await reportOf(t, reportId)).skateEndTime).toBe(OFF_ICE);
    expect(await dates(t, id)).toEqual([OFF_ICE, OFF_ICE]);
    // A phone's clock a few minutes fast is let through by the report, and dates nothing in the future.
    await edit(author, reportId, { skateEndTime: NOW + 60_000 });
    expect(await dates(t, id)).toEqual([JUST_NOW, JUST_NOW]);
    // Weeks on it can still be put right, within the week it had then.
    vi.setSystemTime(NOW + 30 * DAY);
    await edit(author, reportId, { skateEndTime: NOW - 6 * DAY });
    expect(await dates(t, id)).toEqual([NOW - 6 * DAY, NOW - 6 * DAY]);
    await edit(author, reportId, { skateEndTime: NOW - 6 * DAY, notes: 'A word.' });
  });

  test('a report with no hazard of its own is held to none of it', async () => {
    const { t, lake, author } = await world();
    const onIce = await drop(author, lake);
    const reportId = await post(author, lake, { ...PLAIN, attachHazardIds: [onIce] });
    await edit(author, reportId, { skateEndTime: NOW - 20 * DAY });
    expect(await dates(t, onIce)).toEqual([JUST_NOW, JUST_NOW]);
  });

  test('a crossing is never taken off the map by its day, unless someone has crossed since', async () => {
    const { t, lake, author, reader } = await world();
    const crossing = { type: 'ridge_crossing' };
    const drawn = await drop(author, lake, { ...crossing, drawnInReport: KEY });
    const send = (skateEndTime: number) =>
      post(author, lake, {
        ...PLAIN,
        idempotencyKey: KEY,
        skateEndTime,
        attachHazardIds: [drawn],
      });
    await expect(send(NOW - 4 * DAY)).rejects.toThrow(CROSSING_PAST_MESSAGE);
    expect(await dates(t, drawn)).toEqual([JUST_NOW, JUST_NOW]);
    const reportId = await send(NOW - 2 * DAY);
    await expect(edit(author, reportId, { skateEndTime: NOW - 4 * DAY })).rejects.toThrow(
      CROSSING_PAST_MESSAGE,
    );
    await say(reader, drawn, 'still_there', NOW - HOUR);
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await dates(t, drawn)).toEqual([NOW - 4 * DAY, NOW - HOUR]);
    // Off the map already, it holds nothing back.
    vi.setSystemTime(NOW + 4 * DAY);
    await edit(author, reportId, { skateEndTime: NOW - 5 * DAY });
    expect(await dates(t, drawn)).toEqual([NOW - 5 * DAY, NOW - HOUR]);
  });
});

describe('the spot where someone went through', () => {
  const AT = OFF_ICE - HOUR;
  const marked = pinArgs({ wentThroughAt: AT });

  test('is dated by when it happened, else by when they came off the ice, and follows both', async () => {
    const { t, lake, author } = await world();
    const { reportId, id } = await reported(t, author, lake, {
      accident: { ...WENT_IN, at: AT },
      hazards: [marked, pinArgs({}, 5_000)],
    });
    const other = (await reportOf(t, reportId)).hazardIdsCreated[1] as Id<'hazards'>;
    expect(await dates(t, id)).toEqual([AT, AT]);
    // Any other hazard in the same report is the report's day's.
    expect(await dates(t, other)).toEqual([OFF_ICE, OFF_ICE]);
    await edit(author, reportId, { accident: { ...WENT_IN, at: AT - HOUR } });
    expect(await dates(t, id)).toEqual([AT - HOUR, AT - HOUR]);
    expect(await dates(t, other)).toEqual([OFF_ICE, OFF_ICE]);
    await edit(author, reportId, { accident: WENT_IN, skateEndTime: OFF_ICE - DAY });
    expect(await pinOf(t, id)).toMatchObject({
      wentThroughAt: OFF_ICE - DAY,
      firstReportedAt: OFF_ICE - DAY,
      lastConfirmedAt: OFF_ICE - DAY,
    });
  });

  test('put on the map first, it takes the time once the report says one', async () => {
    const { t, lake, author } = await world();
    // Before the sheet had an end time: dated now.
    const id = await drop(author, lake, { capturedAt: NOW, wentThroughAt: NOW });
    const reportId = await post(author, lake, {
      accident: { ...WENT_IN, at: AT },
      attachHazardIds: [id],
    });
    expect(await dates(t, id)).toEqual([AT, AT]);
    // The section taken out, it is an ordinary hazard from that report, and still follows it.
    await edit(author, reportId, { accident: null });
    expect(await pinOf(t, id)).not.toHaveProperty('wentThroughAt');
    expect(await dates(t, id)).toEqual([OFF_ICE, OFF_ICE]);
    await edit(author, reportId, { accident: null, skateEndTime: OFF_ICE - DAY });
    expect(await dates(t, id)).toEqual([OFF_ICE - DAY, OFF_ICE - DAY]);
  });

  test('on a report with no such section, a marked pin from the ice is left alone', async () => {
    const { t, lake, author } = await world();
    const id = await drop(author, lake, { capturedAt: AT, wentThroughAt: AT });
    const reportId = await post(author, lake, { ...PLAIN, attachHazardIds: [id] });
    await edit(author, reportId, { skateEndTime: OFF_ICE - DAY });
    expect(await pinOf(t, id)).toMatchObject({ wentThroughAt: AT, firstReportedAt: AT });
  });

  test.each([undefined, 'died'] as const)(
    'a time put right tells nobody anything new (how they are: %s)',
    async (outcome) => {
      const { t, lake, author } = await world();
      const accident = { ...WENT_IN, ...(outcome !== undefined ? { outcome } : {}) };
      const { reportId, id } = await reported(t, author, lake, {
        accident: { ...accident, at: AT },
        hazards: [marked],
      });
      const sends = async () => ({
        // All but the ones that follow the time and tell nobody: the notice taken down again, and the
        // weather looked up for the new hour.
        jobs: (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
          .filter(
            (job) =>
              job.name !== 'accidents:endNotice' && job.name !== 'conditions:autofillConditions',
          )
          .map((job) => [job.name, job.scheduledTime]),
        rows: await rowsOf(t),
        bell: await t.run((ctx) => ctx.db.query('notifications').collect()),
        alertedAt: (await reportOf(t, reportId)).accidentAlertedAt,
      });
      const before = await sends();
      expect(before.jobs.length).toBeGreaterThan(0);
      vi.setSystemTime(NOW + HOUR);
      await edit(author, reportId, { accident: { ...accident, at: AT - HOUR } });
      await edit(author, reportId, {
        accident: { ...accident, at: AT - 2 * HOUR },
        skateEndTime: OFF_ICE - HOUR,
      });
      expect(await dates(t, id)).toEqual([AT - 2 * HOUR, AT - 2 * HOUR]);
      expect(await sends()).toEqual(before);
    },
  );
});
