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
  seedLake,
  seedPerson,
  type T,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';

/**
 * **What a report says about somebody else's hazard carries the report's day, and follows it.** It may
 * never make that hazard look more lately seen than its author saw it, never take back freshness anyone
 * else gave it, and never touch the day it was first seen.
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
const SEEN = NOW - 6 * DAY;

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const owner = await seedPerson(t, 'owner');
  const author = await seedPerson(t, 'Pat');
  const other = await seedPerson(t, 'other');
  const id = (await owner.as.mutation(api.hazards.create, {
    waterBodyId: lake,
    ...pinArgs({ seenAt: SEEN }),
  } as never)) as Id<'hazards'>;
  return { t, lake, owner, author, other, id };
}
type Verdict = 'still_there' | 'healing_unsafe' | 'fully_healed';
const say = (
  person: Person,
  hazardId: Id<'hazards'>,
  verdict: Verdict,
  observedAt: number,
  fromReport?: string,
) =>
  person.as.mutation(api.hazardConfirmations.confirm, {
    hazardId,
    verdict,
    via: 'report_flow',
    observedAt,
    ...(fromReport !== undefined ? { fromReport } : {}),
  });
const pinOf = async (t: T, id: Id<'hazards'>) => {
  const pin = await t.run((ctx) => ctx.db.get(id));
  if (pin === null) throw new Error('pin vanished');
  return pin;
};
const clock = async (t: T, id: Id<'hazards'>) => (await pinOf(t, id)).lastConfirmedAt;
const votes = (t: T) => t.run((ctx) => ctx.db.query('hazardConfirmations').collect());

describe('an answer given in a report', () => {
  test('goes with the report’s day, back and forward, and the hazard’s own day never moves', async () => {
    const { t, lake, author, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    expect(await clock(t, id)).toBe(OFF_ICE);
    await t.run((ctx) => ctx.db.patch(id, { decayMultiplier: 2, snowHidden: true }));
    await edit(author, reportId, { skateEndTime: OFF_ICE - 3 * DAY });
    const moved = await pinOf(t, id);
    expect(moved).toMatchObject({
      firstReportedAt: SEEN,
      lastConfirmedAt: OFF_ICE - 3 * DAY,
      confirmCount: 1,
      status: 'active',
    });
    // The weather was added up from the old day.
    expect(moved.decayMultiplier).toBeUndefined();
    expect(moved.snowHidden).toBeUndefined();
    await edit(author, reportId, { skateEndTime: OFF_ICE - DAY });
    expect(await clock(t, id)).toBe(OFF_ICE - DAY);
    expect(await votes(t)).toHaveLength(1);
  });

  test('is never later than it was sent, whatever the report comes to say', async () => {
    const { t, lake, author, id } = await world();
    const reportId = await post(author, lake, { ...PLAIN, skateEndTime: NOW - 5 * HOUR });
    await say(author, id, 'still_there', NOW - 5 * HOUR, reportId);
    vi.setSystemTime(NOW + 8 * HOUR);
    await edit(author, reportId, { skateEndTime: NOW + 7 * HOUR });
    expect(await clock(t, id)).toBeCloseTo(NOW, -2);
  });

  test('goes by when it was itself sent, not by when the report went up', async () => {
    const { t, lake, author, id } = await world();
    // Ahead of a report that took hours to go up.
    await say(author, id, 'still_there', NOW - HOUR, KEY);
    vi.setSystemTime(NOW + 8 * HOUR);
    const reportId = await post(author, lake, {
      ...PLAIN,
      idempotencyKey: KEY,
      skateEndTime: NOW - HOUR,
    });
    await edit(author, reportId, { skateEndTime: NOW + 7 * HOUR });
    expect(await clock(t, id)).toBeCloseTo(NOW, -2);

    // And one added days later, in an edit, about a day since the report first went up.
    vi.setSystemTime(NOW + 3 * DAY);
    await edit(author, reportId, { skateEndTime: NOW + 2 * DAY });
    await say(author, id, 'still_there', NOW + 2 * DAY, reportId);
    await edit(author, reportId, { skateEndTime: NOW + 2 * DAY + HOUR });
    expect(await clock(t, id)).toBe(NOW + 2 * DAY + HOUR);
  });

  test('changed to gone, leaves no sighting behind for a day it then turns out not to be', async () => {
    const { t, lake, author, other, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await say(author, id, 'fully_healed', OFF_ICE, reportId);
    // Only what they gave comes back, and the warning stays up.
    expect(await pinOf(t, id)).toMatchObject({ lastConfirmedAt: SEEN, status: 'active' });
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await clock(t, id)).toBe(SEEN);

    // A look somebody else had, or that they gave outside the report, holds.
    await say(other, id, 'still_there', NOW - 2 * DAY);
    await say(author, id, 'still_there', NOW - 4 * DAY, reportId);
    await say(author, id, 'fully_healed', NOW - 4 * DAY, reportId);
    expect(await clock(t, id)).toBe(NOW - 2 * DAY);
  });

  test('changed to gone, still keeps the look they gave before the report', async () => {
    const { t, lake, author, id } = await world();
    await say(author, id, 'still_there', NOW - 3 * DAY);
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await say(author, id, 'fully_healed', OFF_ICE, reportId);
    expect(await clock(t, id)).toBe(NOW - 3 * DAY);
  });

  test('takes back only the freshness it gave: another skater’s look, and the first, hold', async () => {
    const { t, lake, author, other, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await say(other, id, 'still_there', NOW - 2 * DAY);
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await clock(t, id)).toBe(NOW - 2 * DAY);
    // And one that wasn't holding the clock moves nothing.
    await say(other, id, 'still_there', NOW - DAY);
    await edit(author, reportId, { skateEndTime: NOW - 5 * DAY });
    expect(await clock(t, id)).toBe(NOW - DAY);
  });

  test('keeps the look its author had already given, when the report’s day goes back past it', async () => {
    const { t, lake, author, id } = await world();
    await say(author, id, 'still_there', NOW - 3 * DAY);
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    // Answered again in an edit: still the report's one look.
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await edit(author, reportId, { skateEndTime: NOW - 5 * DAY });
    expect(await clock(t, id)).toBe(NOW - 3 * DAY);
  });

  test('sent ahead of its report, then with another day, says the day the report ends up with', async () => {
    const { t, lake, author, id } = await world();
    await say(author, id, 'still_there', NOW - HOUR, KEY);
    await say(author, id, 'still_there', NOW - 2 * DAY, KEY);
    expect(await clock(t, id)).toBe(NOW - 2 * DAY);
    const reportId = await post(author, lake, {
      ...PLAIN,
      idempotencyKey: KEY,
      skateEndTime: NOW - 2 * DAY,
    });
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await clock(t, id)).toBe(NOW - 3 * DAY);
  });

  test('given again in an edit, by its id now, is the same answer and still follows', async () => {
    const { t, lake, author, id } = await world();
    await say(author, id, 'still_there', NOW - HOUR, KEY);
    const reportId = await post(author, lake, {
      ...PLAIN,
      idempotencyKey: KEY,
      skateEndTime: NOW - HOUR,
    });
    await say(author, id, 'still_there', NOW - 2 * DAY, reportId);
    expect(await clock(t, id)).toBe(NOW - 2 * DAY);
    await edit(author, reportId, { skateEndTime: NOW - 3 * DAY });
    expect(await clock(t, id)).toBe(NOW - 3 * DAY);
    expect(await votes(t)).toHaveLength(1);
  });

  test('stops following once they’ve said something since, from anywhere else', async () => {
    const { t, lake, author, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await say(author, id, 'still_there', NOW);
    const after = await clock(t, id);
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await clock(t, id)).toBe(after);
  });

  test('that it’s gone moves too, and leaves the warning’s clock alone', async () => {
    const { t, lake, author, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'fully_healed', OFF_ICE, reportId);
    await edit(author, reportId, { skateEndTime: OFF_ICE - DAY });
    expect((await votes(t))[0]?.createdAt).toBe(OFF_ICE - DAY);
    expect(await pinOf(t, id)).toMatchObject({ lastConfirmedAt: SEEN, goneCount: 1 });
  });

  test('about a hazard since cleared moves nothing on it', async () => {
    const { t, lake, author, id } = await world();
    const reportId = await post(author, lake, PLAIN);
    await say(author, id, 'still_there', OFF_ICE, reportId);
    await t.run((ctx) => ctx.db.patch(id, { status: 'archived' }));
    await edit(author, reportId, { skateEndTime: OFF_ICE - DAY });
    expect(await clock(t, id)).toBe(OFF_ICE);
  });

  test('is its author’s alone: a report under the same name moves nobody else’s', async () => {
    const { t, lake, author, other, id } = await world();
    await say(other, id, 'still_there', NOW - HOUR, KEY);
    const reportId = await post(author, lake, { ...PLAIN, idempotencyKey: KEY });
    await edit(author, reportId, { skateEndTime: NOW - 4 * DAY });
    expect(await clock(t, id)).toBe(NOW - HOUR);
  });

  test('doesn’t tell a reader which report it came from', async () => {
    const { other, id } = await world();
    await say(other, id, 'still_there', NOW - HOUR, KEY);
    const [vote] = await other.as.query(api.hazardConfirmations.listForHazard, { hazardId: id });
    expect(vote).toBeDefined();
    expect(vote).not.toHaveProperty('fromReport');
    expect(vote).not.toHaveProperty('answeredAt');
  });
});
