import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  harness,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  seedLake,
  seedPerson,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const KEY = 'report-1';

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const owner = await seedPerson(t, 'owner');
  const draw = async (east: number, over: object = {}) =>
    (await owner.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ seenAt: NOW - 6 * DAY, ...over }, east),
    } as never)) as Id<'hazards'>;
  return {
    t,
    lake,
    owner,
    author: await seedPerson(t, 'Pat'),
    reader: await seedPerson(t, 'reader'),
    draw,
  };
}
const say = (
  person: Person,
  hazardId: Id<'hazards'>,
  verdict: 'still_there' | 'healing_unsafe' | 'fully_healed' | 'never_existed',
  fromReport?: string,
) =>
  person.as.mutation(api.hazardConfirmations.confirm, {
    hazardId,
    verdict,
    via: 'report_flow',
    observedAt: OFF_ICE,
    ...(fromReport !== undefined ? { fromReport } : {}),
  });
const PLAIN = { accident: undefined };

describe('inReport', () => {
  test('lists what a report answered, by its key or its id, with what tells each hazard apart', async () => {
    const { lake, author, reader, draw } = await world();
    const [lead, ridge, untouched] = [
      await draw(0),
      await draw(900, { type: 'pressure_ridge' }),
      await draw(1800),
    ];
    // One went ahead of the report, under its key; the other was given in an edit.
    await say(author, lead, 'still_there', KEY);
    const reportId = await post(author, lake, { ...PLAIN, idempotencyKey: KEY });
    await say(author, ridge, 'healing_unsafe', reportId);
    const seen = await reader.as.query(api.hazardAnswers.inReport, { reportId });
    expect(seen).toHaveLength(2);
    expect(seen).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: lead,
          verdict: 'still_there',
          coord: expect.any(Object),
          geometryKind: 'point_radius',
          extentMeters: expect.any(Number),
          retired: false,
        }),
        expect.objectContaining({ id: ridge, verdict: 'healing_unsafe' }),
      ]),
    );
    expect(seen.some((h) => h.id === untouched)).toBe(false);
  });

  test('one that says it’s gone is told to its author and to nobody else', async () => {
    const { lake, author, reader, draw } = await world();
    const [healed, never] = [await draw(0), await draw(900)];
    const reportId = await post(author, lake, PLAIN);
    await say(author, healed, 'fully_healed', reportId);
    await say(author, never, 'never_existed', reportId);
    expect(await reader.as.query(api.hazardAnswers.inReport, { reportId })).toEqual([]);
    const own = await author.as.query(api.hazardAnswers.inReport, { reportId });
    expect(own.map((h) => h.verdict).sort()).toEqual(['fully_healed', 'never_existed']);
  });

  test('says nothing of a private profile’s answers to anyone but them', async () => {
    const { t, lake, author, reader, draw } = await world();
    const lead = await draw(0);
    const reportId = await post(author, lake, PLAIN);
    await say(author, lead, 'still_there', reportId);
    await t.run((ctx) => ctx.db.patch(author.id, { profileVisibility: 'private' }));
    // The hazard's page counts them and doesn't name them, so a report under their name can't either.
    expect(await reader.as.query(api.hazardAnswers.inReport, { reportId })).toEqual([]);
    const own = await author.as.query(api.hazardAnswers.inReport, { reportId });
    expect(own.map((h) => h.id)).toEqual([lead]);
  });

  test('is nobody else’s answer under this report’s name, and none to someone signed out', async () => {
    const { t, lake, author, reader, draw } = await world();
    const lead = await draw(0);
    const reportId = await post(author, lake, PLAIN);
    // The key is the sender's word.
    await say(reader, lead, 'still_there', reportId);
    expect(await author.as.query(api.hazardAnswers.inReport, { reportId })).toEqual([]);
    await say(author, lead, 'still_there', reportId);
    expect(await t.query(api.hazardAnswers.inReport, { reportId })).toEqual([]);
    expect(await author.as.query(api.hazardAnswers.inReport, { reportId: 'nonsense' })).toEqual([]);
  });

  test('outlives the report: deleting it leaves the hazard’s answer as it was', async () => {
    const { t, lake, author, draw } = await world();
    const lead = await draw(0);
    const reportId = await post(author, lake, PLAIN);
    await say(author, lead, 'still_there', reportId);
    await author.as.mutation(api.reports.remove, { reportId });
    const votes = await t.run((ctx) => ctx.db.query('hazardConfirmations').collect());
    expect(votes).toMatchObject([{ hazardId: lead, verdict: 'still_there' }]);
    expect((await t.run((ctx) => ctx.db.get(lead)))?.confirmCount).toBe(1);
  });
});

describe('mine', () => {
  test('is the caller’s own answer on each, wherever they gave it', async () => {
    const { author, reader, draw, t } = await world();
    const [a, b] = [await draw(0), await draw(900)];
    await say(author, a, 'healing_unsafe');
    await say(reader, b, 'still_there');
    const ask = { hazardIds: [a, b, 'nonsense'] };
    expect(await author.as.query(api.hazardAnswers.mine, ask)).toEqual([
      { hazardId: a, verdict: 'healing_unsafe', at: OFF_ICE },
    ]);
    expect(await t.query(api.hazardAnswers.mine, ask)).toEqual([]);
  });
});
