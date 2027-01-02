import {
  describeSightings,
  SIGHTINGS,
  type Sighting,
  sheetFromReport,
  sheetReducer,
  toReportInput,
  WHOLE_LAKE_ALONE_MESSAGE,
  whereCardsFor,
} from '@skating/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  edit,
  harness,
  NOW,
  type Person,
  pinArgs,
  post,
  reportOf,
  seedLake,
  seedPerson,
  type T,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import { reportRedaction } from './lib/contentPurge';
import { postSearchText } from './lib/postSync';

/**
 * **The pin an answer puts on the map** (*Open water*, right there): it stands for the lead the author
 * drew when there is one, and it goes when the answer does, unless it has become somebody else's warning
 * too.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const PLAIN = { accident: undefined, observedFrom: 'on_ice' as const };
/** *Open water*, tapped `east` meters from the middle of the lake. */
const openAt = (east: number) => ({
  type: 'open' as const,
  where: { point: { coord: { lng: 0.5 + east / 111_320, lat: 0.5 }, radiusMeters: 75 } },
});
const lead = (over = {}, east = 0) => pinArgs({ type: 'open_water', ...over }, east);

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  return { t, lake, author: await seedPerson(t, 'Pat'), reader: await seedPerson(t, 'reader') };
}
const onMap = async (reader: Person, lake: Id<'waterBodies'>) =>
  (await reader.as.query(api.hazards.listForBody, { waterBodyId: lake })).map((h) => h._id);
/** A report whose one answer is *Open water* there, and the pin it put up. */
async function answered(t: T, author: Person, lake: Id<'waterBodies'>, over = {}) {
  const reportId = await post(author, lake, { ...PLAIN, sightings: [openAt(0)], ...over });
  const [id] = (await reportOf(t, reportId)).hazardIdsCreated;
  if (id === undefined) throw new Error('the answer put up no pin');
  return { reportId, id };
}

describe('an answer about a lead the author drew', () => {
  test('is that lead: one hazard on the map, posted with it or already up', async () => {
    const { t, lake, author, reader } = await world();
    const drawn = await post(author, lake, {
      ...PLAIN,
      hazards: [lead()],
      sightings: [openAt(20)],
    });
    expect((await reportOf(t, drawn)).hazardIdsCreated).toEqual(await onMap(reader, lake));
    expect(await onMap(reader, lake)).toHaveLength(1);

    const other = await seedLake(t, 'Second Pond');
    const id = await author.as.mutation(api.hazards.create, {
      waterBodyId: other,
      ...lead({ drawnInReport: 'r2' }),
    } as never);
    await post(author, other, {
      ...PLAIN,
      idempotencyKey: 'r2',
      attachHazardIds: [id],
      sightings: [openAt(-20)],
    });
    expect(await onMap(reader, other)).toEqual([id]);
  });

  test('farther off, or of another kind, is a hazard of its own', async () => {
    const { lake, author, reader } = await world();
    await post(author, lake, { ...PLAIN, hazards: [lead()], sightings: [openAt(120)] });
    expect(await onMap(reader, lake)).toHaveLength(2);
    await post(author, lake, { ...PLAIN, hazards: [pinArgs({}, 900)], sightings: [openAt(900)] });
    expect(await onMap(reader, lake)).toHaveLength(4);
  });

  test('added in an edit, it’s the one drawn in the report, though that was folded into someone else’s', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await reader.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...lead({ seenAt: NOW - DAY }),
    } as never);
    const reportId = await post(author, lake, { ...PLAIN, hazards: [lead({}, 5)] });
    const [own] = (await reportOf(t, reportId)).hazardIdsCreated as [Id<'hazards'>];
    await foldTogether(t, theirs, own);
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(10)] });
    expect(await onMap(reader, lake)).toEqual([theirs]);
  });

  test('one they took back, or that others cleared, stands in for nothing', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, { ...PLAIN, hazards: [lead()] });
    const [id] = (await reportOf(t, reportId)).hazardIdsCreated as [Id<'hazards'>];
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: id });
    // The report no longer has it, so nothing counts it.
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(0)] });
    const [fresh, ...rest] = await onMap(reader, lake);
    expect(rest).toEqual([]);
    expect(fresh).not.toBe(id);

    await t.run((ctx) => ctx.db.patch(fresh as Id<'hazards'>, { status: 'archived' }));
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(0), openAt(10)] });
    expect(await onMap(reader, lake)).toHaveLength(1);
  });
});

describe('an answer taken off in an edit', () => {
  test('takes its pin off the map, and the report no longer has it', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake);
    await edit(author, reportId, { ...PLAIN, sightings: [] });
    expect(await onMap(reader, lake)).toEqual([]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([]);
    const audits = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audits).toMatchObject([{ action: 'author_delete', targetId: id }]);
    // Gone as if never posted, not healed.
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      status: 'active',
      moderationStatus: 'removed',
      authorDeletedAt: expect.any(Number),
    });
  });

  test('changed, it moves the warning: the old spot comes down and the new one goes up', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake);
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(500)] });
    const up = await onMap(reader, lake);
    expect(up).toHaveLength(1);
    expect(up).not.toContain(id);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual(up);
  });

  test('kept, it keeps its pin, whatever else the edit says', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake);
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(0)], skateEndTime: NOW - DAY });
    expect(await onMap(reader, lake)).toEqual([id]);
  });

  test('kept, it keeps its pin though the map calls the spot something else now', async () => {
    const { t, lake, author, reader } = await world();
    const called = (name: string) => {
      const { type, where } = openAt(0);
      return { type, where: { point: { ...where.point, name } } };
    };
    const { reportId, id } = await answered(t, author, lake, {
      sightings: [called('near Apple Island')],
    });
    await edit(author, reportId, { ...PLAIN, sightings: [called('near Pear Island')] });
    expect(await onMap(reader, lake)).toEqual([id]);
  });

  test('leaves a warning at a spot another answer still names', async () => {
    const { t, author, reader } = await world();
    const lake = await seedLake(t, 'Round Pond', { interiorPoint: { lat: 0.5, lng: 0.5 } });
    const middle = { type: 'open' as const, where: { sector: 'middle' as const } };
    const { reportId } = await answered(t, author, lake, { sightings: [middle] });
    await edit(author, reportId, { ...PLAIN, sightings: [middle, openAt(0)] });
    await edit(author, reportId, { ...PLAIN, sightings: [openAt(0)] });
    const up = await onMap(reader, lake);
    expect(up).toHaveLength(1);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual(up);
  });

  test('stays up once somebody else has said it’s there, and the report still has it', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake);
    await reader.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: id,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });
    await edit(author, reportId, { ...PLAIN, sightings: [] });
    expect(await onMap(reader, lake)).toEqual([id]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
  });

  test('stays up once somebody else has marked a crossing on it', async () => {
    // No answer makes a thing people cross today, so one is made of it here: whatever an answer comes to
    // make, it's held to the rule its author's own take-back is.
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake);
    await t.run((ctx) => ctx.db.patch(id, { type: 'pressure_ridge' }));
    const theirs = await reader.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ type: 'ridge_crossing', radiusMeters: 8, crossesHazardId: id }),
    } as never);
    await edit(author, reportId, { ...PLAIN, sightings: [] });
    expect(await onMap(reader, lake)).toEqual(expect.arrayContaining([id, theirs]));
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
  });

  test('never touches one they drew, one a moderator hid, or anyone else’s it was folded into', async () => {
    const { t, lake, author, reader } = await world();
    const theirs = await reader.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...lead({ radiusMeters: 75, seenAt: NOW - DAY }),
    } as never);
    const reportId = await post(author, lake, {
      ...PLAIN,
      hazards: [lead({}, 900)],
      sightings: [openAt(5), openAt(2_000)],
    });
    const pins = await t.run((ctx) => ctx.db.query('hazards').collect());
    const hidden = pins.find((h) => h.bbox.minLng > 0.5 + 1_800 / 111_320);
    if (!hidden) throw new Error('no second answer pin');
    await t.run((ctx) => ctx.db.patch(hidden._id, { moderationStatus: 'hidden' }));
    await edit(author, reportId, { ...PLAIN, sightings: [] });
    const up = await onMap(reader, lake);
    expect(up).toHaveLength(2);
    expect(up).toContain(theirs);
    expect(await t.run((ctx) => ctx.db.get(hidden._id))).toMatchObject({
      moderationStatus: 'hidden',
    });
  });
});

describe('open water on the whole lake (D695)', () => {
  const ASHORE = { ...PLAIN, observedFrom: 'shore' as const };
  const whole = { type: 'open' as const, where: { extent: 'whole' as const } };

  test('is kept as it was said, by a report and by an edit of it, and puts nothing on the map', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, { ...ASHORE, sightings: [whole] });
    expect((await reportOf(t, reportId)).sightings).toEqual([whole]);
    await edit(author, reportId, { ...ASHORE, sightings: [whole] });
    const report = await reportOf(t, reportId);
    expect(report.sightings).toEqual([whole]);
    expect(describeSightings(report)).toEqual(['Open water, the whole lake']);
    expect(report.hazardIdsCreated).toEqual([]);
    expect(await onMap(reader, lake)).toEqual([]);
  });

  test('from the ice it’s refused, as every sighting of all of a lake is (D210)', async () => {
    const { lake, author } = await world();
    await expect(post(author, lake, { ...PLAIN, sightings: [whole] })).rejects.toThrow();
  });

  const stillThere = (who: Person, hazardId: Id<'hazards'>) =>
    who.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });

  test('said in an edit in place of a spot, the spot’s own hazard comes off, and so does the skim ice’s', async () => {
    const { t, lake, author, reader } = await world();
    const skim = { type: 'skim' as const, where: openAt(900).where };
    // The one they drew is first.
    const { reportId, id: drawn } = await answered(t, author, lake, {
      ...ASHORE,
      sightings: [openAt(0), skim],
      hazards: [lead({}, 400)],
    });
    const before = await onMap(reader, lake);
    expect(before).toHaveLength(3);
    await edit(author, reportId, { ...ASHORE, sightings: [whole] });
    expect(await onMap(reader, lake)).toEqual([drawn]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([drawn]);
    // Said there again later, it's a new warning, and there's one of it.
    await edit(author, reportId, { ...ASHORE, sightings: [openAt(0)] });
    const again = (await onMap(reader, lake)).filter((id) => id !== drawn);
    expect(again).toHaveLength(1);
    expect(before).not.toContain(again[0]);
  });

  test('one somebody else has confirmed stays, and said there again it’s that one and not a second', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake, ASHORE);
    await stillThere(reader, id);
    await edit(author, reportId, { ...ASHORE, sightings: [whole] });
    expect(await onMap(reader, lake)).toEqual([id]);
    expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
    await edit(author, reportId, { ...ASHORE, sightings: [openAt(0)] });
    expect(await onMap(reader, lake)).toEqual([id]);
  });

  /** The report as the edit sheet of either app opens it, and the answers it sends once `press` is done. */
  async function throughTheSheet(
    t: T,
    author: Person,
    reportId: Id<'reports'>,
    press: (cards: () => ReturnType<typeof whereCardsFor>) => void,
  ) {
    const report = await reportOf(t, reportId);
    let state = sheetFromReport({ ...report, accident: null }, NOW);
    press(() =>
      whereCardsFor(
        state,
        'sightings',
        (action) => {
          state = sheetReducer(state, action);
        },
        { label: (type) => type },
      ),
    );
    const { waterBodyId: _body, ...content } = toReportInput(state);
    await author.as.mutation(api.reports.update, { ...content, reportId } as never);
    return content.sightings;
  }

  test.each(['open', 'skim'] as const)(
    'a second place left empty isn’t the whole lake: the %s spot’s hazard stays',
    async (type) => {
      const { t, lake, author, reader } = await world();
      const spot = { type, where: openAt(0).where };
      const { reportId, id } = await answered(t, author, lake, { ...ASHORE, sightings: [spot] });
      const sent = await throughTheSheet(t, author, reportId, (cards) =>
        cards()[0]?.onAnotherPlace?.(),
      );
      // The sheet leaves it out (D724), and the server does for an app from before that still sends it.
      expect(sent).toEqual([spot]);
      await edit(author, reportId, { ...ASHORE, sightings: [spot, { type }] });
      expect((await reportOf(t, reportId)).sightings).toEqual([spot]);
      expect(await onMap(reader, lake)).toEqual([id]);
      expect((await reportOf(t, reportId)).hazardIdsCreated).toEqual([id]);
      // Nor does the next edit of it.
      await throughTheSheet(t, author, reportId, () => {});
      expect(await onMap(reader, lake)).toEqual([id]);
      // Pressed on the sheet, the whole lake is sent as what it is.
      if (type === 'skim') return;
      const all = await throughTheSheet(t, author, reportId, (cards) =>
        cards()[0]?.onChange({ extent: 'whole' }),
      );
      expect(all).toEqual([whole]);
      expect(await onMap(reader, lake)).toEqual([]);
    },
  );

  test('beside anything else seen there it’s refused, in words for its author, and nothing changes', async () => {
    const { t, lake, author, reader } = await world();
    const refused = { data: { code: 'invalid_report', message: WHOLE_LAKE_ALONE_MESSAGE } };
    for (const other of [{ type: 'frozen' as const }, openAt(0)])
      await expect(
        post(author, lake, { ...ASHORE, sightings: [whole, other] }),
      ).rejects.toMatchObject(refused);
    expect(await onMap(reader, lake)).toEqual([]);
    const { reportId, id } = await answered(t, author, lake, ASHORE);
    await expect(
      edit(author, reportId, { ...ASHORE, sightings: [whole, { type: 'snow_covered' }] }),
    ).rejects.toMatchObject(refused);
    expect((await reportOf(t, reportId)).sightings).toEqual([openAt(0)]);
    expect(await onMap(reader, lake)).toEqual([id]);
  });

  test('said there again once its hazard has been moved, that place has a warning of its own', async () => {
    const { t, lake, author, reader } = await world();
    const { reportId, id } = await answered(t, author, lake, ASHORE);
    await stillThere(reader, id);
    await edit(author, reportId, { ...ASHORE, sightings: [whole] });
    // Moved while the report said the whole lake, as `noteMovedSighting` writes it.
    await t.run(async (ctx) => {
      const pin = await ctx.db.get(id);
      await ctx.db.patch(id, { movedAt: NOW });
      await ctx.db.patch(reportId, { movedSightings: [pin?.fromSighting as string] });
    });
    await edit(author, reportId, { ...ASHORE, sightings: [openAt(0)] });
    // It says the place again, and not where a hazard was moved from.
    expect((await reportOf(t, reportId)).movedSightings ?? []).toEqual([]);
    const up = await onMap(reader, lake);
    expect(up).toHaveLength(2);
    expect(up).toContain(id);
  });

  test('a hazard drawn in the same report is the report’s own, and goes up', async () => {
    const { t, lake, author, reader } = await world();
    const drew = await post(author, lake, {
      ...ASHORE,
      sightings: [whole],
      hazards: [lead({}, 400)],
    });
    const [drawn] = (await reportOf(t, drew)).hazardIdsCreated;
    expect(await onMap(reader, lake)).toEqual([drawn]);
  });
});

describe('a place said only in words', () => {
  const barn = { type: 'open' as const, where: { words: '  off the   red barn ' } };

  test('is taken from the ice, kept as it was said, and puts nothing on the map', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, {
      ...PLAIN,
      sightings: [barn, { type: 'frozen', where: { words: 'past the culvert' } }],
      iceTypes: [{ type: 'black_ice', where: { words: 'by the old pier' } }],
    });
    const report = await reportOf(t, reportId);
    expect(report.sightings).toEqual([
      { type: 'open', where: { words: 'off the red barn' } },
      { type: 'frozen', where: { words: 'past the culvert' } },
    ]);
    expect(report.iceTypes).toEqual([{ type: 'black_ice', where: { words: 'by the old pier' } }]);
    expect(report.hazardIdsCreated).toEqual([]);
    expect(await onMap(reader, lake)).toEqual([]);
  });

  test('the whole lake from the ice is still refused, and blank words are no place', async () => {
    const { lake, author } = await world();
    for (const where of [undefined, { words: '   ' }, { words: 'x'.repeat(500) }]) {
      await expect(
        post(author, lake, {
          ...PLAIN,
          sightings: [{ type: 'open', ...(where ? { where } : {}) }],
        }),
      ).rejects.toThrow();
    }
  });

  test('marked in an edit, it goes up; its words beside the spot are the report’s alone', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, { ...PLAIN, sightings: [barn] });
    const marked = (words: string) => ({
      type: 'open' as const,
      where: { ...openAt(0).where, words },
    });
    await edit(author, reportId, { ...PLAIN, sightings: [marked('off the red barn')] });
    const up = await onMap(reader, lake);
    expect(up).toHaveLength(1);
    const hazard = await t.run((ctx) => ctx.db.get(up[0] as Id<'hazards'>));
    expect(hazard?.description).toBe('Seen, not skated: Open water, at one spot');
    // Said better, it's the same water: the warning up there isn't taken down and put back.
    await edit(author, reportId, {
      ...PLAIN,
      sightings: [marked('off the red barn, by the stream')],
    });
    expect(await onMap(reader, lake)).toEqual(up);
    expect((await reportOf(t, reportId)).sightings?.[0]?.where?.words).toBe(
      'off the red barn, by the stream',
    );
  });

  test('it can be searched for, and goes when its author’s writing does', async () => {
    const { t, lake, author } = await world();
    const reportId = await post(author, lake, {
      ...PLAIN,
      sightings: [
        { type: 'frozen', where: { words: 'zebra cove' } },
        { ...openAt(0), where: { ...openAt(0).where, words: 'quagga cut' } },
      ],
      iceTypes: [{ type: 'black_ice', where: { words: 'walrus ledge', extent: 'patches' } }],
      iceThickness: {
        readings: [{ method: 'measured', valueCm: 12, where: { words: 'otter slip' } }],
      },
    });
    const report = await reportOf(t, reportId);
    const text = await t.run((ctx) => postSearchText(ctx, {}, [report]));
    for (const said of ['zebra cove', 'quagga cut', 'walrus ledge', 'otter slip'])
      expect(text).toContain(said);

    const cleared = { ...report, ...reportRedaction(report) };
    expect(JSON.stringify(cleared)).not.toMatch(/zebra|quagga|walrus|otter/);
    // What's left never says more than they did: one cove frozen over isn't the lake (D210).
    expect(describeSightings(cleared)).toEqual([
      'Frozen over, part of the lake',
      'Open water, at one spot',
    ]);
    expect(cleared.iceTypes).toEqual([
      { type: 'black_ice', where: { words: '', extent: 'patches' } },
    ]);
    expect(cleared.iceThickness?.readings[0]).toMatchObject({ valueCm: 12, where: { words: '' } });
    expect(reportRedaction(cleared)).toBeNull();
  });
});

/**
 * **A second place of the same thing with no place on it is dropped before anything reads it** (D724): an app
 * from before the sheet took it off still sends one, and read as it is it would be all of the lake.
 */
describe('one more place of the same thing, sent with no place', () => {
  const ASHORE = { ...PLAIN, observedFrom: 'shore' as const };
  const TOLD = { ...PLAIN, observedFrom: 'secondhand' as const };
  const bare = { type: 'open' as const };

  test('beside open water at a spot in an edit, the spot’s hazard stays and the report has the one', async () => {
    for (const over of [PLAIN, ASHORE, TOLD]) {
      const { t, lake, author, reader } = await world();
      const { reportId, id } = await answered(t, author, lake, over);
      for (const sightings of [
        [openAt(0), bare],
        [bare, openAt(0)],
      ]) {
        await edit(author, reportId, { ...over, sightings });
        expect(await onMap(reader, lake)).toEqual([id]);
        const report = await reportOf(t, reportId);
        expect(report.sightings).toEqual([openAt(0)]);
        expect(report.hazardIdsCreated).toEqual([id]);
      }
      // And the spot moved in the same edit: its own hazard goes, and the new place has one.
      await edit(author, reportId, { ...over, sightings: [openAt(500), bare] });
      const up = await onMap(reader, lake);
      expect(up).toHaveLength(1);
      expect(up).not.toContain(id);
    }
  });

  test('is posted once, whatever was seen and from wherever', async () => {
    const { t, lake, author } = await world();
    const where = openAt(0).where;
    for (const over of [PLAIN, ASHORE, TOLD])
      for (const type of SIGHTINGS as readonly Sighting[]) {
        const reportId = await post(author, lake, {
          ...over,
          sightings: [{ type, where }, { type }],
          iceTypes: [{ type: 'black_ice' }, { type: 'black_ice', where }],
          surfaceTags: [{ type: 'smooth', where }, { type: 'smooth' }, { type: 'rough' }],
        });
        const report = await reportOf(t, reportId);
        expect(report.sightings).toEqual([{ type, where }]);
        expect(report.iceTypes).toEqual([{ type: 'black_ice', where }]);
        expect(report.surfaceTags).toEqual([{ type: 'smooth', where }, { type: 'rough' }]);
      }
  });

  test('doesn’t make open water on the whole lake one of two, in a post or an edit', async () => {
    const whole = { type: 'open' as const, where: { extent: 'whole' as const } };
    const { t, lake, author, reader } = await world();
    const { reportId } = await answered(t, author, lake, ASHORE);
    await edit(author, reportId, { ...ASHORE, sightings: [whole, bare] });
    expect((await reportOf(t, reportId)).sightings).toEqual([whole]);
    // Changed to the whole lake, the spot's own hazard comes off (D695).
    expect(await onMap(reader, lake)).toEqual([]);
    const posted = await post(author, lake, { ...ASHORE, sightings: [bare, whole] });
    expect((await reportOf(t, posted)).sightings).toEqual([whole]);
  });

  test('files no pin and isn’t refused when the pins are sent on their own', async () => {
    const { lake, author, reader } = await world();
    const file = (sightings: { type: 'open' }[]) =>
      author.as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'k1',
        observedFrom: 'on_ice',
        sightings,
      });
    const settled = await file([openAt(0), bare]);
    expect(settled).toHaveLength(1);
    expect(await onMap(reader, lake)).toEqual([settled[0]?.id]);
    // The same pin a later app's send, without the empty one, asks for.
    expect(await file([openAt(0)])).toEqual(settled);
  });

  test('alone from the ice it’s still refused: that one is all of the lake (D210)', async () => {
    const { lake, author } = await world();
    await expect(post(author, lake, { ...PLAIN, sightings: [bare, bare] })).rejects.toThrow();
  });
});

describe('a thickness from off the ice (D728)', () => {
  const iceThickness = {
    readings: [
      { method: 'measured' as const, valueCm: 12, supportable: true },
      { method: 'told' as const, supportable: false },
      { method: 'estimated' as const, supportable: true },
    ],
    scope: 'everywhere_tested' as const,
  };

  test('is kept without that it held anyone, by a report and by an edit, and is never refused', async () => {
    const { t, lake, author } = await world();
    const kept = {
      readings: [
        { method: 'measured', valueCm: 12 },
        { method: 'told', supportable: false },
      ],
    };
    const reportId = await post(author, lake, { ...PLAIN, iceThickness });
    expect((await reportOf(t, reportId)).iceThickness).toEqual(iceThickness);
    for (const observedFrom of ['shore', 'secondhand'] as const) {
      const posted = await post(author, lake, { ...PLAIN, observedFrom, iceThickness });
      expect((await reportOf(t, posted)).iceThickness).toEqual(kept);
      await edit(author, reportId, { ...PLAIN, observedFrom, iceThickness });
      expect((await reportOf(t, reportId)).iceThickness).toEqual(kept);
    }
  });
});
