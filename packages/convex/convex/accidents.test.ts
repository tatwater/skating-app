import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  edit,
  FAR,
  favorite,
  HOMELESS,
  HOUR,
  HOUR_AND_A_HALF,
  harness,
  NOW,
  OFF_ICE,
  type Person,
  post,
  reportOf,
  seedBay,
  seedClock,
  seedLake,
  seedPerson,
  type T,
  WENT_IN,
} from '../test/accidentFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ACCIDENT_NOTICES_READ } from './lib/accidentNotices';

/**
 * **The strip above Latest, a lake's line, and the levers on one report** (D503): which accident reports
 * lead, for whom and until when; who may say who helped; and what staff can take back.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const strip = async (person: Person) =>
  (await person.as.query(api.accidents.strip, {})).map((card) => card.reportId);
const line = (person: Person, waterBodyId: Id<'waterBodies'>) =>
  person.as.query(api.accidents.forBody, { waterBodyId });
const notices = (t: T) => t.run((ctx) => ctx.db.query('accidentNotices').collect());
const audits = (t: T) => t.run((ctx) => ctx.db.query('moderationActions').collect());
const at = (ms: number) => ({ skateEndTime: ms + HOUR, accident: { who: ['me'], at: ms } });

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedPerson(t, 'Pat');
  const reader = await seedPerson(t, 'reader');
  const mod = await seedPerson(t, 'mod', {}, { role: 'moderator' });
  return { t, lake, author, reader, mod };
}

describe('the strip', () => {
  test('two lakes at most, one card each, the newest accident first', async () => {
    const { t, lake, author, reader } = await world();
    const second = await seedLake(t, 'Sample Pond');
    const third = await seedLake(t, 'Third Pond');
    const older = await post(author, lake, at(NOW - 30 * HOUR));
    await post(author, third, at(NOW - 40 * HOUR));
    const newest = await post(author, second, at(NOW - 5 * HOUR));
    expect(await strip(reader)).toEqual([newest, older]);
    // A later accident on the first lake takes that lake's one card.
    const again = await post(author, lake, at(NOW - 3 * HOUR));
    expect(await strip(reader)).toEqual([again, newest]);
    const [card] = await reader.as.query(api.accidents.strip, {});
    expect(card).toMatchObject({ bodyName: 'Example Pond', wentThrough: true });
  });

  test('a lake someone favorited or could drive to, or any at all with no home', async () => {
    const { t, lake, author } = await world();
    const id = await post(author, lake);
    const far = await seedPerson(t, 'far', {}, FAR);
    const fan = await seedPerson(t, 'fan', {}, FAR);
    await favorite(fan, lake);
    const farthestBand = await seedPerson(
      t,
      'ring',
      {},
      { ...HOUR_AND_A_HALF, allRadiusMinutes: 30 },
    );
    const homeless = await seedPerson(t, 'homeless', {}, HOMELESS);
    expect(await strip(far)).toEqual([]);
    expect(await strip(fan)).toEqual([id]);
    expect(await strip(farthestBand)).toEqual([id]);
    expect(await strip(homeless)).toEqual([id]);
  });

  test('measured from the bay when the report has one', async () => {
    const { t, lake, author } = await world();
    const bay = await seedBay(t, lake, author.id);
    const id = await post(author, lake);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { subAreaId: bay });
      await ctx.db.patch(bay, { representativePoint: { lat: 40, lng: 40 } });
    });
    const there = await seedPerson(t, 'there', {}, { ...FAR, homeCoord: { lat: 40, lng: 40 } });
    expect(await strip(there)).toEqual([id]);
  });

  test('a dormant lake shows to who favorited it; a removed one to nobody', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake);
    await t.run((ctx) => ctx.db.patch(lake, { dormant: { since: NOW, reason: 'moderator' } }));
    expect(await strip(reader)).toEqual([]);
    await t.run((ctx) =>
      ctx.db.insert('waterBodyFavorites', { userId: reader.id, waterBodyId: lake, createdAt: NOW }),
    );
    expect(await strip(reader)).toEqual([id]);
    await t.run((ctx) => ctx.db.patch(lake, { removedAt: NOW }));
    expect(await strip(reader)).toEqual([]);
  });

  test('72 hours from the ice, or a day from posting if that is later', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake);
    vi.setSystemTime(OFF_ICE + 72 * HOUR - 1_000);
    expect(await strip(reader)).toEqual([id]);
    expect(await line(reader, lake)).not.toBeNull();
    vi.setSystemTime(OFF_ICE + 72 * HOUR);
    expect(await strip(reader)).toEqual([]);
    expect(await line(reader, lake)).toBeNull();
    // Written up on a phone with no signal, six days on: it still gets its day.
    const late = await post(author, await seedLake(t, 'Sample Pond'), {
      skateEndTime: Date.now() - 6 * DAY,
    });
    vi.setSystemTime(Date.now() + DAY - 60_000);
    expect(await strip(reader)).toEqual([late]);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await strip(reader)).toEqual([]);
  });

  test('a write as it runs out, so a page left open is told; an end since moved waits for its own', async () => {
    const { t, lake, author } = await world();
    const id = await post(author, lake, { skateEndTime: OFF_ICE - 6 * HOUR });
    const [row] = await notices(t);
    const first = row?.expiresAt as number;
    await edit(author, id, { accident: WENT_IN, skateEndTime: OFF_ICE });
    const second = (await notices(t))[0]?.expiresAt as number;
    expect(second).toBe(first + 6 * HOUR);
    const due = (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
      .filter((s) => s.name === 'accidents:endNotice')
      .map((s) => s.scheduledTime);
    expect(due).toEqual([first, second]);
    const end = () =>
      t.mutation(internal.accidents.endNotice, { id: row?._id as Id<'accidentNotices'> });
    vi.setSystemTime(first);
    await end();
    expect((await notices(t))[0]).not.toHaveProperty('endedAt');
    vi.setSystemTime(second);
    await end();
    expect((await notices(t))[0]).toMatchObject({ endedAt: second });
    // One cleared away by then has nothing to say.
    await t.run((ctx) => ctx.db.delete(row?._id as Id<'accidentNotices'>));
    await end();
    expect(await notices(t)).toEqual([]);
  });

  test('added by an edit it starts then; an edited skate time moves its end; more than a week on, nothing', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake, { accident: undefined });
    expect(await notices(t)).toEqual([]);
    vi.setSystemTime(OFF_ICE + 5 * DAY);
    await edit(author, id, { accident: WENT_IN });
    expect(await strip(reader)).toEqual([id]);
    const [row] = await notices(t);
    expect(row?.expiresAt).toBe(OFF_ICE + 6 * DAY);
    await edit(author, id, { accident: WENT_IN, skateEndTime: OFF_ICE + 4 * DAY });
    expect((await notices(t)).map((n) => n.expiresAt)).toEqual([OFF_ICE + 7 * DAY]);

    const old = await post(author, lake, { accident: undefined, skateEndTime: Date.now() });
    vi.setSystemTime(Date.now() + 8 * DAY);
    await edit(author, old, { accident: WENT_IN, skateEndTime: Date.now() - 8 * DAY });
    expect((await notices(t)).filter((n) => n.reportId === old)).toEqual([]);
  });

  test('the section taken out leaves it; put back, it carries on and starts no second day', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake);
    const [before] = await notices(t);
    await edit(author, id, { accident: null });
    expect(await strip(reader)).toEqual([]);
    vi.setSystemTime(NOW + 2 * DAY);
    await edit(author, id, { accident: WENT_IN });
    expect(await notices(t)).toEqual([before]);
    expect(await strip(reader)).toEqual([id]);
  });

  test('a blocked author, an open flag on it or its post, and a taken-down report stay out', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake);
    await reader.as.mutation(api.blocks.block, { targetUserId: author.id });
    expect(await strip(reader)).toEqual([]);
    expect(await strip(mod)).toEqual([id]);
    // Its lake's line names nobody, so it still says what happened there.
    expect(await line(reader, lake)).toMatchObject({ reportId: id });
    const { postId } = await reportOf(t, id);
    for (const [targetType, targetId] of [
      ['report', id],
      ['post', postId as string],
    ] as const) {
      const flagId = await t.run((ctx) =>
        ctx.db.insert('contentFlags', {
          targetType,
          targetId,
          flaggerId: reader.id,
          reason: 'spam',
          status: 'open',
          createdAt: NOW,
        } as never),
      );
      expect(await strip(mod)).toEqual([]);
      expect(await line(reader, lake)).toBeNull();
      await t.run((ctx) => ctx.db.delete(flagId as Id<'contentFlags'>));
    }
    expect(await strip(mod)).toEqual([id]);
    await author.as.mutation(api.reports.remove, { reportId: id });
    expect(await strip(mod)).toEqual([]);
    expect(await line(mod, lake)).toBeNull();
  });

  test('signed out, or signed in with no profile yet: empty', async () => {
    const { t, lake, author } = await world();
    await post(author, lake);
    expect(await t.query(api.accidents.strip, {})).toEqual([]);
    expect(await t.query(api.accidents.forBody, { waterBodyId: lake })).toBeNull();
    const stranger = t.withIdentity({ subject: 'nobody yet' });
    expect(await stranger.query(api.accidents.strip, {})).toEqual([]);
  });

  test('reads a bounded number of rows, and clears old ones as it writes', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake);
    await t.run(async (ctx) => {
      const rest = async (expiresAt: number, n: number) => {
        for (let i = 0; i < n; i++)
          await ctx.db.insert('accidentNotices', { reportId: id, expiresAt, createdAt: NOW });
      };
      await rest(NOW + 9 * DAY, ACCIDENT_NOTICES_READ + 20);
      await rest(NOW - 15 * DAY, 25);
      await rest(NOW - 13 * DAY, 3);
    });
    expect(await strip(reader)).toEqual([id]);
    await post(author, await seedLake(t, 'Sample Pond'));
    const left = (await notices(t)).filter((n) => n.expiresAt < NOW);
    expect(left.filter((n) => n.expiresAt === NOW - 15 * DAY)).toHaveLength(5);
    expect(left.filter((n) => n.expiresAt === NOW - 13 * DAY)).toHaveLength(3);
  });
});

describe('a lake’s line', () => {
  test('the newest one, when it was, and the zone to say it in', async () => {
    const { t, lake, author, reader } = await world();
    expect(await line(reader, lake)).toBeNull();
    const unsure = await post(author, lake, { skateEndTime: NOW - 30 * HOUR });
    expect(await line(reader, lake)).toEqual({
      reportId: unsure,
      skateEndTime: NOW - 30 * HOUR,
      timeZone: 'America/New_York',
    });
    // A western lake's late evening is told as that evening.
    await seedClock(t, lake, 'America/Los_Angeles');
    expect(await line(reader, lake)).toMatchObject({ timeZone: 'America/Los_Angeles' });
    const known = await post(author, lake, at(NOW - 5 * HOUR));
    expect(await line(reader, lake)).toMatchObject({ reportId: known, at: NOW - 5 * HOUR });
    // By a lake since merged into this one, and by nothing that isn't a lake any more.
    const merged = await seedLake(t, 'Old Pond', { dedupStatus: 'merged', mergedIntoId: lake });
    expect(await line(reader, merged)).toMatchObject({ reportId: known });
    const gone = await seedLake(t, 'Gone Pond');
    await t.run((ctx) => ctx.db.delete(gone));
    expect(await line(reader, gone)).toBeNull();
  });
});

describe('who helped', () => {
  const say = (person: Person, reportId: Id<'reports'>, rescue: string | null) =>
    person.as.mutation(api.accidents.setRescue, { reportId, rescue });

  test('added weeks later, dated, and not an edit of the report', async () => {
    const { t, lake, author } = await world();
    const id = await post(author, lake, { accident: { ...WENT_IN, outcome: 'okay' } });
    vi.setSystemTime(NOW + 40 * DAY);
    await say(author, id, '  The Example Town crew.  ');
    const report = await reportOf(t, id);
    expect(report.accident).toEqual({
      ...WENT_IN,
      outcome: 'okay',
      rescue: { text: 'The Example Town crew.', updatedAt: NOW + 40 * DAY },
    });
    expect(report.editedAt).toBeUndefined();
    // The same words again are no change, so they keep their date and leave no version behind.
    vi.setSystemTime(NOW + 41 * DAY);
    await say(author, id, 'The Example Town crew.');
    expect((await reportOf(t, id)).accident?.rescue?.updatedAt).toBe(NOW + 40 * DAY);
    await say(author, id, null);
    expect((await reportOf(t, id)).accident).toEqual({ ...WENT_IN, outcome: 'okay' });
    const kept = await t.run((ctx) => ctx.db.query('contentRevisions').collect());
    expect(kept.map((r) => r.snapshot.accident?.rescue?.text)).toEqual([
      undefined,
      'The Example Town crew.',
    ]);
  });

  test('refused: someone else, no section, too long, taken down, or not signed in', async () => {
    const { t, lake, author, reader } = await world();
    const id = await post(author, lake);
    await expect(say(reader, id, 'Me')).rejects.toThrow('Only the author can say who helped');
    await expect(say(author, id, 'x'.repeat(501))).rejects.toThrow(/501 characters/);
    await expect(
      t.mutation(api.accidents.setRescue, { reportId: id, rescue: 'A crew' }),
    ).rejects.toThrow();
    const plain = await post(author, lake, { accident: undefined });
    await expect(say(author, plain, 'A crew')).rejects.toThrow(
      'This report doesn’t say anyone went through',
    );
    await author.as.mutation(api.reports.remove, { reportId: id });
    await expect(say(author, id, 'A crew')).rejects.toThrow('can no longer be edited');
    await t.run((ctx) => ctx.db.delete(id));
    await expect(say(author, id, 'A crew')).rejects.toThrow('Report not found');
  });
});

describe('what happened, for staff', () => {
  const told = (person: Person, reportId: Id<'reports'>) =>
    person.as.query(api.accidents.forStaff, { reportId });

  test('every answer, on a hidden report too, and never for a reader or the author', async () => {
    const { t, lake, author, reader, mod } = await world();
    const accident = { ...WENT_IN, outcome: 'serious' };
    const id = await post(author, lake, { accident });
    for (const person of [reader, author]) await expect(told(person, id)).rejects.toThrow();
    expect(await told(mod, id)).toEqual({
      accident,
      skateEndTime: OFF_ICE,
      timeZone: null,
      inStrip: true,
      spotMoves: [],
    });
    await t.run((ctx) => ctx.db.patch(id, { moderationStatus: 'hidden' }));
    expect(await told(mod, id)).toMatchObject({ accident, inStrip: false });
  });

  test('says when it’s out of the strip: taken out, run out, or never in it', async () => {
    const { t, lake, author, mod } = await world();
    const id = await post(author, lake);
    await mod.as.mutation(api.accidents.hideFromStrip, { reportId: id });
    expect(await told(mod, id)).toMatchObject({ inStrip: false });
    const other = await post(author, await seedLake(t, 'Sample Pond'));
    vi.setSystemTime(NOW + 30 * DAY);
    expect(await told(mod, other)).toMatchObject({ inStrip: false });
  });

  test('nothing on a report that says nobody went in', async () => {
    const { lake, author, mod } = await world();
    const id = await post(author, lake, { accident: undefined });
    expect(await told(mod, id)).toBeNull();
  });
});

describe('the two levers on a report’s words and place', () => {
  test('clearing the words about who helped: gone from the report, and from the audit row', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake, {
      accident: { ...WENT_IN, whyNote: 'Snow.', rescue: 'A NEIGHBOR' },
    });
    await expect(reader.as.mutation(api.accidents.clearRescue, { reportId: id })).rejects.toThrow();
    await mod.as.mutation(api.accidents.clearRescue, { reportId: id, reason: '  They asked.  ' });
    expect((await reportOf(t, id)).accident).toEqual({ ...WENT_IN, whyNote: 'Snow.' });
    const [row] = await audits(t);
    expect(row).toMatchObject({
      action: 'clear_rescue_words',
      actorId: mod.id,
      targetType: 'report',
      targetId: id,
    });
    expect(JSON.stringify(row)).toContain('They asked.');
    expect(JSON.stringify(await audits(t))).not.toContain('NEIGHBOR');
    expect(await t.run((ctx) => ctx.db.query('contentRevisions').collect())).toEqual([]);
    await expect(mod.as.mutation(api.accidents.clearRescue, { reportId: id })).rejects.toThrow(
      'There are no words about who helped to clear',
    );
  });

  test('taking it out of the strip: out for everyone and for good, and the report stays up', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake);
    await expect(
      reader.as.mutation(api.accidents.hideFromStrip, { reportId: id }),
    ).rejects.toThrow();
    await mod.as.mutation(api.accidents.hideFromStrip, { reportId: id });
    expect(await strip(reader)).toEqual([]);
    expect(await line(reader, lake)).toBeNull();
    expect((await reportOf(t, id)).moderationStatus).toBe('visible');
    expect(await audits(t)).toMatchObject([{ action: 'hide_from_strip', targetId: id }]);
    await expect(mod.as.mutation(api.accidents.hideFromStrip, { reportId: id })).rejects.toThrow(
      'This report isn’t in the strip above Latest',
    );
    // Taking the section out and putting it back is not a way around it.
    await edit(author, id, { accident: null });
    await edit(author, id, { accident: WENT_IN });
    expect(await strip(reader)).toEqual([]);
  });
});

describe('letting readers see how everyone is', () => {
  const HURT = { ...WENT_IN, outcome: 'hurt' as const };
  const show = (person: Person, reportId: Id<'reports'>, more = {}) =>
    person.as.mutation(api.accidents.showOutcome, {
      reportId,
      outcome: 'hurt',
      reason: 'People keep asking, and the family is glad to say.',
      ...more,
    });
  const read = async (person: Person, reportId: Id<'reports'>) =>
    (await person.as.query(api.reports.get, { reportId }))?.accident;

  test('a moderator shows it on the report, and takes it off again, each on the record', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake, { accident: HURT });
    expect(await read(reader, id)).toEqual(WENT_IN);
    await show(mod, id);
    expect(await read(reader, id)).toEqual({ ...HURT, outcomeShown: true });
    await expect(show(mod, id)).rejects.toThrow('The report already shows it');
    await mod.as.mutation(api.accidents.hideOutcome, { reportId: id });
    expect(await read(reader, id)).toEqual(WENT_IN);
    expect(await read(author, id)).toEqual(HURT);
    await expect(mod.as.mutation(api.accidents.hideOutcome, { reportId: id })).rejects.toThrow(
      'The report isn’t showing it',
    );
    const rows = await audits(t);
    expect(rows).toMatchObject([
      { action: 'show_accident_outcome', actorId: mod.id, targetType: 'report', targetId: id },
      { action: 'hide_accident_outcome', actorId: mod.id, targetType: 'report', targetId: id },
    ]);
    expect(JSON.stringify(rows[0])).toContain('the family is glad to say');
    expect(JSON.stringify(rows)).not.toContain('"hurt"');
  });

  test('nobody else can, the author included, and it takes a reason', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake, { accident: HURT });
    for (const person of [author, reader]) {
      await expect(show(person, id)).rejects.toThrow();
      await expect(
        person.as.mutation(api.accidents.hideOutcome, { reportId: id }),
      ).rejects.toThrow();
    }
    await expect(show(mod, id, { reason: '  ' })).rejects.toThrow('Say why sharing it helps');
    expect(await audits(t)).toEqual([]);
    // Nor can a report be posted or edited with it already on.
    const forged = { ...HURT, outcomeShown: true };
    await expect(post(author, lake, { accident: forged })).rejects.toThrow();
    await expect(edit(author, id, { accident: forged })).rejects.toThrow();
  });

  test('an answer changed since it was read is refused, and one changed later comes off by itself', async () => {
    const { t, lake, author, reader, mod } = await world();
    const id = await post(author, lake, { accident: { ...HURT, outcome: 'died' } });
    await expect(show(mod, id)).rejects.toThrow('They’ve changed their answer');
    await edit(author, id, { accident: HURT });
    await show(mod, id);
    // Their other words can change under it, and so can who helped.
    await edit(author, id, { accident: { ...HURT, whyNote: 'Snow.' } });
    await author.as.mutation(api.accidents.setRescue, { reportId: id, rescue: 'A crew.' });
    await edit(author, id, { notes: 'From an older app, which knows nothing of it.' });
    expect(await read(reader, id)).toMatchObject({ outcome: 'hurt', outcomeShown: true });
    await edit(author, id, { accident: { ...HURT, outcome: 'serious' } });
    expect(await read(reader, id)).toEqual(WENT_IN);
    await edit(author, id, { accident: HURT });
    expect(await read(reader, id)).toEqual(WENT_IN);
    expect((await reportOf(t, id)).accident).not.toHaveProperty('outcomeShown');
  });
});

describe('the section across an edit', () => {
  const section = {
    ...WENT_IN,
    at: OFF_ICE - 20 * HOUR,
    outcome: 'hurt',
    whyNote: 'Snow.',
    rescue: 'A crew.',
  };

  test('an older app’s edit, which says nothing about it, keeps every word', async () => {
    const { t, lake, author } = await world();
    const id = await post(author, lake, { accident: section });
    const before = (await reportOf(t, id)).accident;
    vi.setSystemTime(NOW + HOUR);
    await edit(author, id, { notes: 'Good parking.' });
    expect((await reportOf(t, id)).accident).toEqual(before);
  });

  test('… and one that moves the skate away from its time drops the time alone, and is never refused', async () => {
    const { t, lake, author } = await world();
    const id = await post(author, lake, { accident: section });
    vi.setSystemTime(NOW + DAY);
    await edit(author, id, { skateEndTime: OFF_ICE + 20 * HOUR });
    const kept = (await reportOf(t, id)).accident as NonNullable<Doc<'reports'>['accident']>;
    expect(kept).not.toHaveProperty('at');
    expect(kept).toMatchObject({ who: ['me'], outcome: 'hurt', whyNote: 'Snow.' });
    const plain = await post(author, lake, {
      accident: { ...WENT_IN, whyNote: 'Snow.' },
      skateEndTime: NOW,
    });
    await edit(author, plain, { skateEndTime: OFF_ICE });
    expect((await reportOf(t, plain)).accident).toEqual({ ...WENT_IN, whyNote: 'Snow.' });
  });
});
