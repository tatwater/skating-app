import {
  ACCIDENT_OUTCOMES,
  type AccidentOutcome,
  carriedTo,
  type HazardShape,
  type ReshapeClosed,
  reshapeUntil,
  revisionHistory,
  SPOT_CLOSED_WORDS,
  SPOT_MOVES_ONLY_WORDS,
} from '@skating/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  edit,
  favorite,
  HOUR,
  harness,
  heard,
  MINUTE,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  reportOf,
  seedLake,
  seedPerson,
  type T,
  WENT_IN,
} from '../test/accidentFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import schema from './schema';

/**
 * **The spot where someone went through, moved by the person who reported it** (D563; the founder,
 * 2026-12-30: "in case the author needs to make a quick revision when emotions calm down"). It's open as
 * long as any hazard is and closed by the same things done to the spot, never by staff looking after its
 * report. And it tells nobody: an accident's alerts, pushes and emails go with its report.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

type HazardId = Id<'hazards'>;
const AT = OFF_ICE - HOUR;

async function world(outcome?: AccidentOutcome, drawn: Record<string, unknown> = {}) {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedPerson(t, 'Pat');
  const other = await seedPerson(t, 'Sam');
  const mod = await seedPerson(t, 'Mod', {}, { role: 'moderator' });
  await favorite(other, lake);
  const accident = { ...WENT_IN, at: AT, ...(outcome !== undefined ? { outcome } : {}) };
  const reportId = await post(author, lake, {
    accident,
    hazards: [pinArgs({ wentThroughAt: AT, ...drawn })],
  });
  const [spot] = (await reportOf(t, reportId)).hazardIdsCreated;
  if (spot === undefined) throw new Error('no spot');
  const row = async (): Promise<Doc<'hazards'>> => {
    const pin = await t.run((ctx) => ctx.db.get(spot));
    if (pin === null) throw new Error('the spot vanished');
    return pin;
  };
  const { type: _type, ...home } = pinArgs();
  const move = async (east: number, over: object = {}, who: Person = author) =>
    who.as.mutation(api.hazardReshape.reshape, {
      hazardId: spot,
      basedOn: (await row()).reshapedAt ?? null,
      ...home,
      geometry: { type: 'Point', coordinates: [0.5 + east / 111_320, 0.5] },
      ...over,
    });
  const offer = (who = author) => who.as.query(api.hazardReshape.offer, { hazardId: spot });
  return { t, lake, author, other, mod, accident, reportId, spot, row, move, offer };
}
type World = Awaited<ReturnType<typeof world>>;

/** Everything stored, and everything waiting to run. */
async function everything(t: T): Promise<Record<string, unknown[]>> {
  return t.run(async (ctx) => {
    const all: Record<string, unknown[]> = {
      scheduled: await ctx.db.system.query('_scheduled_functions').collect(),
    };
    for (const table of Object.keys(schema.tables) as TableNames[])
      all[table] = await ctx.db.query(table).collect();
    return all;
  });
}
const differs = (a: Record<string, unknown[]>, b: Record<string, unknown[]>): string[] =>
  Object.keys(a).filter((table) => JSON.stringify(a[table]) !== JSON.stringify(b[table]));

const literally = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

describe('moving the spot where someone went through', () => {
  test('goes where its author says, at the time it happened, and is no newer than it was', async () => {
    const w = await world();
    expect(await w.offer()).toMatchObject({ open: true, spot: true, crossings: [] });
    const before = await w.row();
    vi.setSystemTime(NOW + HOUR);
    expect(await w.move(120)).toMatchObject({ changed: true });
    const after = await w.row();
    expect(after.bbox.minLng).toBeGreaterThan(before.bbox.minLng);
    for (const kept of [
      'wentThroughAt',
      'firstReportedAt',
      'lastConfirmedAt',
      'createdAt',
      'confirmCount',
      'type',
      'radiusMeters',
      'originReportId',
      'drawnInReport',
      'status',
    ] as const)
      expect(after[kept]).toEqual(before[kept]);
    // A reader has it there, still as where someone went in and when, and that its spot was moved.
    const seen = await w.other.as.query(api.hazards.get, { hazardId: w.spot });
    expect(seen).toMatchObject({
      wentThroughAt: AT,
      geometry: after.geometry,
      movedAt: after.movedAt,
    });
    const [onReport] = await w.other.as.query(api.hazards.listForReport, { reportId: w.reportId });
    expect(onReport?.wentThrough?.coord.lng).toBeCloseTo(0.5 + 120 / 111_320, 6);
  });

  test('changes where it is and nothing else about it', async () => {
    const w = await world();
    const before = await w.row();
    await expect(w.move(50, { radiusMeters: 5 })).rejects.toThrow(literally(SPOT_MOVES_ONLY_WORDS));
    await expect(
      w.move(50, {
        geometryKind: 'line',
        geometry: {
          type: 'LineString',
          coordinates: [
            [0.5, 0.5],
            [0.501, 0.5],
          ],
        },
        radiusMeters: undefined,
      }),
    ).rejects.toThrow(literally(SPOT_MOVES_ONLY_WORDS));
    expect(await w.row()).toEqual(before);
  });

  // The phone's map of where someone went in can draw one as more than a spot.
  test.each([
    ['line', 'LineString'],
    ['polygon', 'Polygon'],
  ] as const)(
    'one drawn as a %s is carried whole, and never redrawn',
    async (geometryKind, type) => {
      const path = [
        [0.5, 0.5],
        [0.5005, 0.5002],
        [0.5009, 0.4999],
      ];
      const bent = path.map(([x = 0, y = 0], i) => [x + (i === 1 ? 0.0002 : 0), y]);
      const shape = (points: number[][]): HazardShape => ({
        geometryKind,
        geometry: {
          type,
          coordinates: type === 'LineString' ? points : [[...points, points[0] as number[]]],
        } as HazardShape['geometry'],
        bufferMeters: 15,
      });
      const drawn = shape(path);
      const w = await world(undefined, { ...drawn, radiusMeters: undefined });
      expect(await w.offer()).toMatchObject({ open: true, spot: true, drawing: drawn });
      const save = (to: HazardShape) => w.move(0, { radiusMeters: undefined, ...to });
      const before = await w.row();
      for (const other of [
        shape(bent),
        shape(path.slice(0, 2).concat([[0.501, 0.501]])),
        { ...drawn, bufferMeters: 4 },
        { ...drawn, ...pinArgs(), type: undefined },
      ]) {
        const { type: _none, ...to } = other as HazardShape & { type?: undefined };
        await expect(save(to)).rejects.toThrow(literally(SPOT_MOVES_ONLY_WORDS));
      }
      expect(await w.row()).toEqual(before);
      const there = carriedTo(drawn, { lat: 0.502, lng: 0.503 });
      expect(await save(there)).toMatchObject({ changed: true });
      const after = await w.row();
      expect(after).toMatchObject({ geometry: there.geometry, bufferMeters: 15 });
      expect(after.movedAt).toBeDefined();
      expect(after.wentThroughAt).toBe(AT);
    },
  );

  test('is its author’s, whoever else asks', async () => {
    const w = await world();
    for (const who of [w.other, w.mod]) {
      expect(await w.offer(who)).toBeNull();
      await expect(w.move(50, {}, who)).rejects.toThrow('Only the person who posted this hazard');
    }
  });
});

describe('what closes it', () => {
  const closed = async (w: World, why: ReshapeClosed) => {
    const before = await w.row();
    expect(await w.offer()).toEqual({ open: false, why, spot: true });
    await expect(w.move(60)).rejects.toThrow(literally(SPOT_CLOSED_WORDS[why]));
    expect(await w.row()).toEqual(before);
  };

  test('not staff reading the report, or anything they do to it', async () => {
    const w = await world('hurt');
    const { mod, reportId } = w;
    const read = () => mod.as.query(api.accidents.forStaff, { reportId });
    await read();
    await w.author.as.mutation(api.accidents.setRescue, { reportId, rescue: 'A crew came out.' });
    const acts = [
      () => mod.as.mutation(api.accidents.clearRescue, { reportId }),
      () =>
        mod.as.mutation(api.accidents.showOutcome, {
          reportId,
          outcome: 'hurt',
          reason: 'The family is glad to say.',
        }),
      () => mod.as.mutation(api.accidents.hideOutcome, { reportId }),
      () => mod.as.mutation(api.accidents.hideFromStrip, { reportId }),
      () =>
        mod.as.mutation(api.moderation.setModerationStatus, {
          targetType: 'report',
          targetId: reportId,
          status: 'hidden',
          reason: 'Checking with the family.',
        }),
    ];
    let east = 0;
    for (const act of acts) {
      await act();
      expect(await w.offer()).toMatchObject({ open: true, spot: true });
      east += 30;
      expect(await w.move(east)).toMatchObject({ changed: true });
    }
    expect((await read())?.spotMoves).toHaveLength(acts.length);
  });

  test('a moderator’s action on the spot itself', async () => {
    const w = await world();
    const set = (status: 'hidden' | 'visible') =>
      w.mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: w.spot,
        status,
        reason: 'Checking where it was.',
      });
    await set('hidden');
    await closed(w, 'off_map');
    await set('visible');
    await closed(w, 'moderated');
  });

  test('someone else’s answer on it', async () => {
    const w = await world();
    await w.other.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: w.spot,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });
    await closed(w, 'answered');
  });

  test('joined with someone else’s mark, and never by one that’s only close to it', async () => {
    const w = await world();
    const theirs = await w.other.as.mutation(api.hazards.create, {
      waterBodyId: w.lake,
      ...pinArgs(),
    } as never);
    expect(await w.offer()).toMatchObject({ open: true, spot: true });
    await foldTogether(w.t, w.spot, theirs as Id<'hazards'>);
    await closed(w, 'joined');
  });

  test('a day, from when it went on the map', async () => {
    const w = await world();
    const until = reshapeUntil((await w.row()).createdAt);
    vi.setSystemTime(until - MINUTE);
    await w.move(20);
    vi.setSystemTime(until);
    await closed(w, 'time');
  });

  test('and once its report no longer says anyone went in, it’s a hazard like any other', async () => {
    const w = await world();
    await edit(w.author, w.reportId, { accident: null });
    const offer = await w.offer();
    expect(offer).toMatchObject({ open: true });
    expect(offer).not.toHaveProperty('spot');
  });
});

describe('a move tells nobody', () => {
  /** What a move may write: the pin, what it was before, the limit on moving, and the lake's own summary. */
  const MAY_CHANGE = ['hazards', 'contentRevisions', 'personLimits', 'waterBodies'];

  test.each([undefined, ...ACCIDENT_OUTCOMES])(
    'nothing sent, queued or scheduled, whether they said how everyone is or not (%s)',
    async (outcome) => {
      const w = await world(outcome);
      const twice = async (east: number) => {
        const before = await everything(w.t);
        await w.move(east);
        const after = await everything(w.t);
        const changed = differs(before, after);
        expect(MAY_CHANGE).toEqual(expect.arrayContaining(changed));
        expect(changed).toEqual(expect.arrayContaining(['hazards', 'contentRevisions']));
        // By name, so a table added to the list above can't let one through.
        for (const table of [
          'scheduled',
          'notifications',
          'notificationQueue',
          'accidentNotices',
          'reports',
          'groupShares',
        ])
          expect(after[table]).toEqual(before[table]);
      };
      // Before its one alert is decided, and after it has gone out.
      await twice(40);
      const { accidentAddedAt } = await reportOf(w.t, w.reportId);
      vi.setSystemTime(NOW + 5 * MINUTE);
      const answer = await w.t.mutation(internal.accidentAlerts.decide, {
        reportId: w.reportId,
        addedAt: accidentAddedAt as number,
      });
      expect(answer).toBe('sent');
      await w.t.mutation(internal.accidentAlerts.fanOut, { reportId: w.reportId });
      vi.setSystemTime(NOW + 2 * HOUR);
      await w.t.mutation(internal.notifications.flushNotificationQueue, {});
      const told = await heard(w.t, w.other);
      expect(told).toHaveLength(1);
      await twice(80);
      expect(await heard(w.t, w.other)).toEqual(told);
      // Deciding again, as a job run twice would, has nothing new to say either.
      expect(
        await w.t.mutation(internal.accidentAlerts.decide, {
          reportId: w.reportId,
          addedAt: accidentAddedAt as number,
        }),
      ).not.toBe('sent');
    },
  );
});

describe('what staff see of it', () => {
  test('on the report, when it moved, from where to where and how far; and the trace on the spot', async () => {
    const w = await world();
    const told = () => w.mod.as.query(api.accidents.forStaff, { reportId: w.reportId });
    expect((await told())?.spotMoves).toEqual([]);
    vi.setSystemTime(NOW + HOUR);
    await w.move(100);
    vi.setSystemTime(NOW + 2 * HOUR);
    await w.move(300);
    const moves = (await told())?.spotMoves ?? [];
    expect(moves.map((m) => m.at)).toEqual([NOW + HOUR, NOW + 2 * HOUR]);
    expect(moves.map((m) => Math.round(m.meters / 10) * 10)).toEqual([100, 200]);
    expect(moves[0]?.to).toEqual(moves[1]?.from);
    expect(moves[1]?.to.lng).toBeCloseTo(0.5 + 300 / 111_320, 6);
    const target = { targetType: 'hazard' as const, targetId: w.spot };
    const history = await w.mod.as.query(api.contentRevisions.listForTarget, target);
    const steps = revisionHistory(history.revisions as never, history.live as never);
    expect(steps.map((s) => s.changes[0]?.after)).toEqual([
      expect.stringMatching(/\(moved about 330 ft\)$/),
      expect.stringMatching(/\(moved about 655 ft\)$/),
    ]);
    // Never to a reader, or to the author.
    for (const who of [w.author, w.other])
      await expect(
        who.as.query(api.accidents.forStaff, { reportId: w.reportId }),
      ).rejects.toThrow();
  });

  test('not a hazard of the same report that nobody went in at', async () => {
    const w = await world();
    const plain = await w.author.as.mutation(api.hazards.create, {
      waterBodyId: w.lake,
      ...pinArgs({}, 5_000),
    } as never);
    await w.t.run(async (ctx) => {
      await ctx.db.patch(plain as HazardId, { originReportId: w.reportId, movedAt: NOW });
      // What it was before can't be read as a place: left out, never guessed.
      await ctx.db.patch(w.spot, { movedAt: NOW });
      await ctx.db.insert('contentRevisions', {
        targetType: 'hazard',
        targetId: w.spot,
        authorId: w.author.id,
        snapshot: {},
        replacedAt: NOW,
      });
    });
    const told = await w.mod.as.query(api.accidents.forStaff, { reportId: w.reportId });
    expect(told?.spotMoves).toEqual([]);
  });
});
