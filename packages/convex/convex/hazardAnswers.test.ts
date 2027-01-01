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
import { foldTogether } from './hazardFold.testing';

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

  test('says whose sighting each one was, to nobody it can’t be said to, and not on its author’s own', async () => {
    const { t, lake, owner, author, reader, draw } = await world();
    const theirs = await draw(0);
    const mine = (await author.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ seenAt: NOW - 6 * DAY }, 900),
    } as never)) as Id<'hazards'>;
    const reportId = await post(author, lake, PLAIN);
    await say(author, theirs, 'still_there', reportId);
    // Nobody answers about their own through the app; one there by another way is still theirs.
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query('hazardConfirmations').collect();
      if (row === undefined) throw new Error('no answer');
      const { _id, _creationTime, ...answer } = row;
      await ctx.db.insert('hazardConfirmations', { ...answer, hazardId: mine });
    });
    const by = async (who: Person) => {
      const seen = await who.as.query(api.hazardAnswers.inReport, { reportId });
      return [theirs, mine].map((id) => {
        const one = seen.find((h) => h.id === id);
        expect(one).toBeDefined();
        return one?.seenBy;
      });
    };
    expect(await by(reader)).toEqual([{ name: 'owner' }, undefined]);
    expect(await by(author)).toEqual([{ name: 'owner' }, undefined]);
    expect(await by(owner)).toEqual([{ own: true }, undefined]);
    // Across a block either way, as the hazard's own page has it: the hazard stays, and the name doesn't.
    const other = await seedPerson(t, 'other');
    await t.run(async (ctx) => {
      await ctx.db.insert('blocks', { blockerId: reader.id, blockedId: owner.id, createdAt: NOW });
      await ctx.db.insert('blocks', { blockerId: owner.id, blockedId: other.id, createdAt: NOW });
    });
    expect(await by(reader)).toEqual([{ name: null }, undefined]);
    expect(await by(other)).toEqual([{ name: null }, undefined]);
    expect(await by(author)).toEqual([{ name: 'owner' }, undefined]);
    // Staff are told, whoever did the blocking, as the hazard's own page tells them.
    await t.run(async (ctx) => {
      for (const { id } of [reader, other]) await ctx.db.patch(id, { role: 'moderator' });
    });
    for (const who of [reader, other])
      expect(await by(who)).toEqual([{ name: 'owner' }, undefined]);
    await t.run((ctx) => ctx.db.patch(owner.id, { deletionRequestedAt: NOW }));
    expect(await by(author)).toEqual([{ name: null }, undefined]);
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

  test.each(['the reader', 'the author'])(
    'says nothing of them across a block by %s, and staff are still told',
    async (who) => {
      const { t, lake, author, reader, draw } = await world();
      const lead = await draw(0);
      const reportId = await post(author, lake, PLAIN);
      await say(author, lead, 'still_there', reportId);
      const read = async (person: Person) =>
        (await person.as.query(api.hazardAnswers.inReport, { reportId })).map((h) => h.id);
      const [blockerId, blockedId] =
        who === 'the reader' ? [reader.id, author.id] : [author.id, reader.id];
      await t.run((ctx) => ctx.db.insert('blocks', { blockerId, blockedId, createdAt: NOW }));
      expect(await read(reader)).toEqual([]);
      expect(await read(author)).toEqual([lead]);
      expect(await read(await seedPerson(t, 'other'))).toEqual([lead]);
      await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
      expect(await read(reader)).toEqual([lead]);
    },
  );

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

  describe('answered about again since, somewhere else', () => {
    const NOW_LATER = NOW + 2 * DAY;
    const again = async (
      first: Parameters<typeof say>[2],
      second: Parameters<typeof say>[2],
      name?: (id: Id<'reports'>) => string,
    ) => {
      vi.setSystemTime(NOW);
      const w = await world();
      const lead = await w.draw(0);
      const reportId = await post(w.author, w.lake, { ...PLAIN, idempotencyKey: KEY });
      await say(w.author, lead, first, name?.(reportId) ?? KEY);
      vi.setSystemTime(NOW_LATER);
      await w.author.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: lead,
        verdict: second,
        via: 'app_open_nearby',
      });
      const read = (who: Person) => who.as.query(api.hazardAnswers.inReport, { reportId });
      return { ...w, lead, reportId, read };
    };

    test.each([
      ['its key', undefined],
      ['its id', (id: Id<'reports'>) => id],
    ] as const)(
      'the report still lists the hazard, and when that was (sent by %s)',
      async (_, name) => {
        const w = await again('still_there', 'healing_unsafe', name);
        for (const who of [w.author, w.reader])
          expect(await w.read(who)).toEqual([
            expect.objectContaining({ id: w.lead, verdict: 'still_there', againAt: NOW_LATER }),
          ]);
        // The hazard itself has the one answer, the later.
        const mine = await w.author.as.query(api.hazardAnswers.mine, { hazardIds: [w.lead] });
        expect(mine).toEqual([{ hazardId: w.lead, verdict: 'healing_unsafe', at: NOW_LATER }]);
      },
    );

    test('nobody else is told of it when either answer says it’s gone', async () => {
      for (const [first, second] of [
        ['still_there', 'fully_healed'],
        ['fully_healed', 'still_there'],
        ['never_existed', 'never_existed'],
      ] as const) {
        const w = await again(first, second);
        expect(await w.read(w.reader)).toEqual([]);
        expect(await w.read(w.author)).toEqual([
          expect.objectContaining({ id: w.lead, verdict: first, againAt: NOW_LATER }),
        ]);
        // Nor does the report's own row carry it to them.
        const served = await w.reader.as.query(api.reports.get, { reportId: w.reportId });
        expect(served).not.toBeNull();
        expect(served).not.toHaveProperty('answeredAgain');
      }
    });

    test('answered in the report again, it’s the report’s answer once more, and said once', async () => {
      const w = await again('still_there', 'healing_unsafe');
      await w.author.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: w.lead,
        verdict: 'still_there',
        via: 'report_flow',
        observedAt: NOW_LATER,
        fromReport: w.reportId,
      });
      const [only, ...more] = await w.read(w.reader);
      expect(more).toEqual([]);
      expect(only).toMatchObject({ id: w.lead, verdict: 'still_there' });
      expect(only).not.toHaveProperty('againAt');
    });

    test('one written up after a newer look says the newer one stands, and the look is untouched', async () => {
      const w = await world();
      const lead = await w.draw(0);
      await w.author.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: lead,
        verdict: 'healing_unsafe',
        via: 'app_open_nearby',
      });
      const reportId = await post(w.author, w.lake, { ...PLAIN, idempotencyKey: KEY });
      await say(w.author, lead, 'still_there', KEY);
      const [mine] = await w.author.as.query(api.hazardAnswers.mine, { hazardIds: [lead] });
      expect(mine?.verdict).toBe('healing_unsafe');
      expect(await w.reader.as.query(api.hazardAnswers.inReport, { reportId })).toEqual([
        expect.objectContaining({ id: lead, verdict: 'still_there', againAt: mine?.at }),
      ]);
    });

    test('one folded into another since goes by what they say of that one', async () => {
      for (const later of ['fully_healed', 'healing_unsafe'] as const) {
        vi.setSystemTime(NOW);
        const w = await world();
        const [kept, lead] = [await w.draw(0, { seenAt: NOW - 6.5 * DAY }), await w.draw(5)];
        const reportId = await post(w.author, w.lake, { ...PLAIN, idempotencyKey: KEY });
        await say(w.author, lead, 'still_there', KEY);
        expect(await foldTogether(w.t, kept, lead)).toBe(kept);
        const read = (who: Person) => who.as.query(api.hazardAnswers.inReport, { reportId });
        // Nothing more said, and the answer stands on the one it's part of.
        const [stands] = await read(w.reader);
        expect(stands).toMatchObject({ id: kept, verdict: 'still_there' });
        expect(stands).not.toHaveProperty('againAt');
        vi.setSystemTime(NOW_LATER);
        await w.author.as.mutation(api.hazardConfirmations.confirm, {
          hazardId: kept,
          verdict: later,
          via: 'app_open_nearby',
        });
        const told = [expect.objectContaining({ id: kept, againAt: NOW_LATER })];
        expect(await read(w.author)).toEqual(told);
        expect(await read(w.reader)).toEqual(later === 'fully_healed' ? [] : told);
      }
    });

    test('nobody can leave word on somebody else’s report', async () => {
      const w = await world();
      const lead = await w.draw(0);
      const reportId = await post(w.author, w.lake, PLAIN);
      await say(w.reader, lead, 'still_there', reportId);
      vi.setSystemTime(NOW_LATER);
      await w.reader.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: lead,
        verdict: 'fully_healed',
        via: 'app_open_nearby',
      });
      expect((await w.t.run((ctx) => ctx.db.get(reportId)))?.answeredAgain).toBeUndefined();
    });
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
