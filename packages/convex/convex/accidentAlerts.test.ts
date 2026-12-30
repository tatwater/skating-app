import { isSameAccident } from '@skating/core';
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
  heard,
  MINUTE,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  reportOf,
  rowsOf,
  SQUARE,
  seedBay,
  seedClock,
  seedLake,
  seedPerson,
  type T,
  WENT_IN,
} from '../test/accidentFixtures';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { ACCIDENT_ALERTS_PER_AUTHOR } from './accidentAlerts';
import { ACCIDENT_SETTLE_MS, accidentAlertState } from './lib/accidentAlerts';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';

/**
 * **Who hears that someone went through the ice, and once** (D503, `accident_report`):
 *
 * - anyone who favorited the lake or its bay, wherever they live, and anyone who could drive there within
 *   the larger of the two distances they picked, or an hour; one row a person, never the author;
 * - in place of what else the report would have sent them, and never *Great ice reported* to anyone;
 * - about five minutes after posting, if the report still says so; once an accident, whoever wrote it up.
 *
 * Each test posts through `reports.create`, moves the clock the five minutes, runs the decision and the
 * walks the scheduler would, flushes, and reads the bell and the push sender's own read.
 */

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** The decision as it was last scheduled, or as an earlier adding scheduled it, and the walk it starts. */
async function decide(t: T, reportId: Id<'reports'>, scheduledFor?: number) {
  const report = await t.run((ctx) => ctx.db.get(reportId));
  const addedAt = scheduledFor ?? report?.accidentAddedAt ?? Date.now() - ACCIDENT_SETTLE_MS;
  const answer = await t.mutation(internal.accidentAlerts.decide, { reportId, addedAt });
  if (answer === 'sent') await walk(t, reportId);
  return answer;
}
async function walk(t: T, reportId: Id<'reports'>) {
  let cursor: string | undefined;
  let enqueued = 0;
  let pages = 0;
  for (;;) {
    const r = await t.mutation(internal.accidentAlerts.fanOut, {
      reportId,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if ('stopped' in r) return { stopped: r.stopped };
    enqueued += r.enqueued;
    pages++;
    if (r.isDone) return { enqueued, pages };
    cursor = r.cursor;
  }
}
/** Deliver everything queued, now. */
async function flush(t: T) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
}
/** A posted report, five minutes on: every walk run, the alert decided, and all of it delivered. */
async function settled(t: T, reportId: Id<'reports'>) {
  await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId });
  vi.setSystemTime(Date.now() + ACCIDENT_SETTLE_MS);
  const answer = await decide(t, reportId);
  await flush(t);
  expect(await rowsOf(t)).toEqual([]);
  return answer;
}

const ALERT = {
  type: 'accident_report',
  title: 'Someone went through the ice on Example Pond',
  push: true,
};
const NEWS = { type: 'favorite_report', title: 'New report on Example Pond', push: true };
const OFF = { accidentReport: false } as const;

describe('who hears', () => {
  test('a favorite at any distance, and a neighbor, once each; the author never', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan', {}, FAR);
    const near = await seedPerson(t, 'near');
    const both = await seedPerson(t, 'both');
    const neither = await seedPerson(t, 'neither', {}, FAR);
    for (const p of [author, fan, both]) await favorite(p, lake);
    expect(await settled(t, await post(author, lake))).toBe('sent');
    expect(await heard(t, fan)).toEqual([ALERT]);
    expect(await heard(t, near)).toEqual([ALERT]);
    expect(await heard(t, both)).toEqual([ALERT]);
    expect(await heard(t, neither)).toEqual([]);
    expect(await heard(t, author)).toEqual([]);
  });

  test('a bay someone favorited', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan', {}, FAR);
    const otherBay = await seedPerson(t, 'otherBay', {}, FAR);
    const bay = await seedBay(t, lake, author.id);
    const other = await seedBay(t, lake, author.id, 'Sample Bay');
    await fan.as.mutation(api.waterBodyFavorites.toggle, { waterBodyId: lake, subAreaId: bay });
    await otherBay.as.mutation(api.waterBodyFavorites.toggle, {
      waterBodyId: lake,
      subAreaId: other,
    });
    const reportId = await post(author, lake);
    await t.run((ctx) => ctx.db.patch(reportId, { subAreaId: bay, subAreaName: 'Example Bay' }));
    await settled(t, reportId);
    expect(await heard(t, fan)).toEqual([
      { ...ALERT, title: 'Someone went through the ice in Example Bay (Example Pond)' },
    ]);
    expect(await heard(t, otherBay)).toEqual([]);
  });

  test.each([
    [
      'the larger of the two distances they picked',
      { allRadiusMinutes: 30, greatRadiusMinutes: 90 },
      true,
    ],
    ['short of either', { allRadiusMinutes: 30, greatRadiusMinutes: 60 }, false],
    ['one picked, and it reaches', { allRadiusMinutes: 90, greatRadiusMinutes: undefined }, true],
    [
      'neither picked is an hour, which doesn’t',
      { allRadiusMinutes: undefined, greatRadiusMinutes: undefined },
      false,
    ],
  ] as const)('an hour and a half away: %s', async (_, picked, hears) => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near', {}, { ...HOUR_AND_A_HALF, ...picked });
    await settled(t, await post(author, lake));
    expect(await heard(t, near)).toEqual(hears ? [ALERT] : []);
  });

  test('neither distance picked, inside the hour', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(
      t,
      'near',
      {},
      {
        cachedIsochrones: { band60: SQUARE },
        allRadiusMinutes: undefined,
        greatRadiusMinutes: undefined,
      },
    );
    await settled(t, await post(author, lake));
    expect(await heard(t, near)).toEqual([ALERT]);
  });

  test('no home: favorites only', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan', {}, HOMELESS);
    const other = await seedPerson(t, 'other', {}, HOMELESS);
    await favorite(fan, lake);
    await settled(t, await post(author, lake));
    expect(await heard(t, fan)).toEqual([ALERT]);
    expect(await heard(t, other)).toEqual([]);
  });

  test('someone who blocked the author still hears, and a banned account doesn’t', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near');
    const banned = await seedPerson(t, 'banned');
    await near.as.mutation(api.blocks.block, { targetUserId: author.id });
    await t.run((ctx) => ctx.db.patch(banned.id, { status: 'banned' }));
    await settled(t, await post(author, lake));
    expect(await heard(t, near)).toEqual([ALERT]);
    expect(await t.run((ctx) => ctx.db.query('notifications').collect())).toHaveLength(1);
  });

  test('a profile from before the switch hears; one with it off doesn’t', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const before = await seedPerson(t, 'before', { accidentReport: undefined });
    const off = await seedPerson(t, 'off', OFF);
    await settled(t, await post(author, lake));
    expect(await heard(t, before)).toEqual([ALERT]);
    expect(await heard(t, off)).toEqual([]);
  });

  test('a dormant lake tells who favorited it and no neighbor; a removed one tells no one', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan');
    const near = await seedPerson(t, 'near');
    await favorite(fan, lake);
    const one = await post(author, lake);
    await t.run((ctx) =>
      ctx.db.patch(lake, { dormant: { since: NOW, reason: 'moderator' }, removedAt: undefined }),
    );
    expect(await settled(t, one)).toBe('sent');
    expect(await heard(t, fan)).toEqual([ALERT]);
    expect(await heard(t, near)).toEqual([]);
    const two = await post(author, lake, { skateEndTime: OFF_ICE - 2 * DAY });
    await t.run((ctx) => ctx.db.patch(lake, { removedAt: NOW }));
    expect(await decide(t, two)).toBe('skipped');
    expect(await walk(t, two)).toEqual({ stopped: 'body_gone' });
  });

  test('more people than one page holds: every one of them, in several transactions', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    await t.run(async (ctx) => {
      const row = await ctx.db.get(author.id);
      if (!row) throw new Error('profile vanished');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < 450; i++) {
        const userId = await ctx.db.insert('profiles', {
          ...rest,
          clerkUserId: `p${i}`,
          username: `p${i}`,
          // Every other one is out of range and hears by a favorite: the dearest person to look at.
          ...(i % 2 === 0 ? FAR : {}),
        });
        if (i % 2 === 0)
          await ctx.db.insert('waterBodyFavorites', { userId, waterBodyId: lake, createdAt: NOW });
      }
    });
    const reportId = await post(author, lake);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect())
        await ctx.db.delete(row._id);
    });
    expect(await walk(t, reportId)).toEqual({ enqueued: 450, pages: 3 });
    const told = (await rowsOf(t)).map((r) => r.userId);
    expect(new Set(told).size).toBe(450);
  });
});

describe('in place of what else the report would send', () => {
  const THIN = { iceThickness: { readings: [{ method: 'measured', valueCm: 2.54 }] } };

  test('one notice each: no New report, no Great, no thin ice', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const all = await seedPerson(t, 'all', { greatReportNearby: true, thinIceReport: true });
    await favorite(all, lake);
    await settled(t, await post(author, lake));
    expect(await heard(t, all)).toEqual([ALERT]);
  });

  test('it rings where a thin reading would have kept the push back', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan');
    const asked = await seedPerson(t, 'asked', { thinIceReport: true });
    await favorite(fan, lake);
    await settled(t, await post(author, lake, THIN));
    expect(await heard(t, fan)).toEqual([ALERT]);
    expect(await heard(t, asked)).toEqual([ALERT]);
  });

  test('switched off: what an ordinary report sends, and never Great', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan', { ...OFF, greatReportNearby: true });
    const near = await seedPerson(t, 'near', { ...OFF, greatReportNearby: true });
    await favorite(fan, lake);
    await settled(t, await post(author, lake));
    expect(await heard(t, fan)).toEqual([NEWS]);
    expect(await heard(t, near)).toEqual([]);
  });

  test('a great report whose author then adds that someone went through is not announced as great', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near', { ...OFF, greatReportNearby: true });
    const reportId = await post(author, lake, {
      accident: undefined,
      suitability: 'beginner_friendly',
    });
    await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId });
    expect((await rowsOf(t)).map((r) => r.kind)).toEqual(['great']);
    await edit(author, reportId, { accident: WENT_IN });
    await flush(t);
    expect(await heard(t, near)).toEqual([]);
  });

  test('another report in the same notice is still told, without the accident’s', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const other = await seedPerson(t, 'Sam');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const plain = await post(other, lake, { accident: undefined, skateQuality: 'good' });
    const reportId = await post(author, lake);
    const [queued] = (await rowsOf(t)).filter((r) => r.kind === 'favorite');
    expect(queued?.count).toBe(2);
    await settled(t, reportId);
    expect(await heard(t, fan)).toEqual([NEWS, ALERT]);
    const [news] = await t.run((ctx) =>
      ctx.db
        .query('notifications')
        .collect()
        .then((all) => all.filter((n) => n.type === 'favorite_report')),
    );
    expect(news?.payload).toMatchObject({ reportId: plain, count: 1 });
  });

  test('the ordinary notice waits while the alert is undecided, and not past its ten minutes', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan');
    const off = await seedPerson(t, 'off', OFF);
    await favorite(fan, lake);
    await favorite(off, lake);
    await post(author, lake);
    await flush(t);
    // Someone with the switch off isn't kept waiting for an alert they won't get.
    expect(await heard(t, off)).toEqual([NEWS]);
    expect(await heard(t, fan)).toEqual([]);
    const [held] = await rowsOf(t);
    expect(held?.userId).toBe(fan.id);
    expect(held?.flushAfter).toBeGreaterThan(Date.now());
    // The decision never came: the report is still news.
    vi.setSystemTime(NOW + 11 * MINUTE);
    await flush(t);
    expect(await heard(t, fan)).toEqual([NEWS]);
  });

  test('taken down inside the five minutes: neither alert nor New report for who gets these', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const reportId = await post(author, lake);
    await author.as.mutation(api.reports.remove, { reportId });
    expect(await settled(t, reportId)).toBe('gone');
    expect(await heard(t, fan)).toEqual([]);
  });

  test('the digest keeps the report, and marks its lake', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near', { nearbyReportDigest: true });
    const reportId = await post(author, lake);
    await settled(t, reportId);
    const { page } = await near.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
      knows: ['accident_report', 'nearby_report_digest'],
    } as never);
    const digest = page.find((n) => n.type === 'nearby_report_digest');
    expect(digest).toMatchObject({ bodies: [{ wentThrough: true, count: 1 }] });
    expect(page).toHaveLength(2);
    // The section taken out: the mark goes with it.
    await edit(author, reportId, { accident: null });
    const after = await near.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
      knows: ['nearby_report_digest'],
    } as never);
    expect(
      JSON.stringify(after.page.filter((n) => n.type === 'nearby_report_digest')),
    ).not.toContain('wentThrough');
  });

  test('a lake marked by an older report keeps the mark when a newer one leads', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const other = await seedPerson(t, 'Sam');
    const near = await seedPerson(t, 'near', { ...OFF, nearbyReportDigest: true });
    const first = await post(author, lake);
    await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId: first });
    vi.setSystemTime(NOW + MINUTE);
    const second = await post(other, lake, { accident: undefined });
    await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId: second });
    await flush(t);
    const { page } = await near.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
      knows: ['nearby_report_digest'],
    } as never);
    expect(page).toMatchObject([
      { bodies: [{ target: { id: second }, count: 2, wentThrough: true }] },
    ]);
  });

  test('two accidents on one lake: taking one report’s section off leaves the mark the other earns', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const near = await seedPerson(t, 'near', { ...OFF, nearbyReportDigest: true });
    const [pat, sam, kim] = [
      await seedPerson(t, 'Pat'),
      await seedPerson(t, 'Sam'),
      await seedPerson(t, 'Kim'),
    ];
    const ids: Id<'reports'>[] = [];
    for (const [i, author] of [pat, sam, kim].entries()) {
      vi.setSystemTime(NOW + i * MINUTE);
      const id = await post(author, lake, author === kim ? { accident: undefined } : {});
      await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId: id });
      ids.push(id);
    }
    await flush(t);
    const digest = async () => {
      const { page } = await near.as.query(api.notifications.list, {
        paginationOpts: { numItems: 20, cursor: null },
        knows: ['nearby_report_digest'],
      } as never);
      return JSON.stringify(page);
    };
    expect(await digest()).toContain('"wentThrough":true');
    await edit(sam, ids[1] as Id<'reports'>, { accident: null });
    expect(await digest()).toContain('"wentThrough":true');
    await edit(pat, ids[0] as Id<'reports'>, { accident: null });
    expect(await digest()).not.toContain('wentThrough');
  });
});

describe('when it is decided', () => {
  test('five minutes after posting, and once', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, lake);
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const { createdAt } = await reportOf(t, reportId);
    const due = scheduled.filter((s) => s.name === 'accidentAlerts:decide');
    expect(due.map((s) => [s.scheduledTime, s.args])).toEqual([
      [createdAt + ACCIDENT_SETTLE_MS, [{ reportId, addedAt: createdAt }]],
    ]);
    vi.setSystemTime(NOW + ACCIDENT_SETTLE_MS);
    expect(await decide(t, reportId)).toBe('sent');
    expect((await reportOf(t, reportId)).accidentAlertedAt).toBe(NOW + ACCIDENT_SETTLE_MS);
    expect(await decide(t, reportId)).toBe('settled');
  });

  test('dropped with the section gone, or the report', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, lake);
    await edit(author, reportId, { accident: null });
    expect(await decide(t, reportId, NOW)).toBe('gone');
    // It never went, so putting the section back that week still tells people.
    await edit(author, reportId, { accident: WENT_IN });
    expect(await decide(t, reportId)).toBe('sent');
    await author.as.mutation(api.reports.remove, { reportId });
    expect(await walk(t, reportId)).toEqual({ stopped: 'report_gone' });
  });

  test('put back inside the five minutes: they start again', async () => {
    const t = harness();
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, await seedLake(t));
    await edit(author, reportId, { accident: null });
    vi.setSystemTime(NOW + 4 * MINUTE);
    await edit(author, reportId, { accident: WENT_IN });
    vi.setSystemTime(NOW + ACCIDENT_SETTLE_MS);
    expect(await decide(t, reportId, NOW)).toBe('later');
    vi.setSystemTime(NOW + 4 * MINUTE + ACCIDENT_SETTLE_MS);
    expect(await decide(t, reportId)).toBe('sent');
  });

  test('one person’s reports send only so many in a day, and the rest are ordinary reports', async () => {
    const t = harness();
    const author = await seedPerson(t, 'Pat');
    const fan = await seedPerson(t, 'fan');
    const answers = [];
    for (let i = 0; i <= ACCIDENT_ALERTS_PER_AUTHOR; i++) {
      const lake = await seedLake(t, `Pond ${i}`);
      await favorite(fan, lake);
      answers.push(await settled(t, await post(author, lake)));
    }
    expect(answers).toEqual([...Array(ACCIDENT_ALERTS_PER_AUTHOR).fill('sent'), 'skipped']);
    expect((await heard(t, fan)).filter((n) => n.type === 'favorite_report')).toHaveLength(1);
    // Someone else's still goes, and theirs do again a day on.
    const later = await seedLake(t, 'Sample Pond');
    expect(await settled(t, await post(await seedPerson(t, 'Sam'), later))).toBe('sent');
    vi.setSystemTime(Date.now() + DAY);
    expect(await settled(t, await post(author, await seedLake(t, 'Far Pond')))).toBe('sent');
  });

  test('taken out after it went, then put back: nothing more', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near');
    const reportId = await post(author, lake);
    await settled(t, reportId);
    await edit(author, reportId, { accident: null });
    await edit(author, reportId, { accident: { who: ['companion'] } });
    expect(await decide(t, reportId)).toBe('settled');
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.filter((s) => s.name === 'accidentAlerts:decide')).toHaveLength(1);
    expect(await heard(t, near)).toEqual([ALERT]);
  });

  test('added by an edit inside the week: sent. Any other edit: nothing', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near');
    const reportId = await post(author, lake, { accident: undefined });
    vi.setSystemTime(NOW + 5 * DAY);
    await edit(author, reportId, { notes: 'Good parking.' });
    const decisions = async () =>
      (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter(
        (s) => s.name === 'accidentAlerts:decide',
      ).length;
    expect(await decisions()).toBe(0);
    await edit(author, reportId, { accident: WENT_IN });
    expect(await decisions()).toBe(1);
    await edit(author, reportId, { accident: { who: ['me'], whyWeak: ['current'] } });
    expect(await decisions()).toBe(1);
    expect(await settled(t, reportId)).toBe('sent');
    expect(await heard(t, near)).toEqual([ALERT]);
  });

  test('an edit to only what they had with them, or to the spot, tells nobody anything', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const reportId = await post(author, lake);
    expect(await settled(t, reportId)).toBe('sent');
    const jobs = async () =>
      (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).map(
        (s) => s.name,
      );
    const [before, told, faned] = [await jobs(), await heard(t, near), await heard(t, fan)];
    await edit(author, reportId, {
      accident: WENT_IN,
      thinIceContext: { gear: ['ice_claws', 'throw_rope'] },
    });
    expect((await reportOf(t, reportId)).thinIceContext).toEqual({
      gear: ['ice_claws', 'throw_rope'],
    });
    // No decision, no walk, no mail to staff: nothing was even lined up.
    expect(await jobs()).toEqual(before);
    expect(await rowsOf(t)).toEqual([]);
    const id = (await author.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ wentThroughAt: OFF_ICE, drawnInReport: reportId }),
    } as never)) as Id<'hazards'>;
    const drawn = await jobs();
    await edit(author, reportId, { accident: WENT_IN, attachHazardIds: [id] });
    expect(await jobs()).toEqual(drawn);
    expect(drawn.filter((name) => /accident|operatorAlerts/i.test(name))).toEqual(
      before.filter((name) => /accident|operatorAlerts/i.test(name)),
    );
    expect(await rowsOf(t)).toEqual([]);
    expect([await heard(t, near), await heard(t, fan)]).toEqual([told, faned]);
  });

  test('added more than a week after the ice: never', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const plain = await post(author, lake, { accident: undefined });
    vi.setSystemTime(OFF_ICE + 7 * DAY + MINUTE);
    await edit(author, plain, { accident: WENT_IN });
    expect((await reportOf(t, plain)).accidentAlertSkippedAt).toBeDefined();
    expect(await decide(t, plain)).toBe('settled');
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.filter((s) => s.name === 'accidentAlerts:decide')).toEqual([]);
  });

  test('posted from a phone that was offline for days: still news inside the week', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const near = await seedPerson(t, 'near');
    const reportId = await post(author, lake, { skateEndTime: NOW - 6 * DAY });
    expect(await settled(t, reportId)).toBe('sent');
    expect(await heard(t, near)).toEqual([ALERT]);
  });

  test('where a report’s alert stands, for the notices that wait on it', () => {
    const at = { createdAt: NOW };
    expect(accidentAlertState(at, NOW)).toBe('waiting');
    expect(accidentAlertState(at, NOW + 10 * MINUTE)).toBe('none');
    expect(accidentAlertState({ ...at, editedAt: NOW + HOUR }, NOW + HOUR)).toBe('waiting');
    expect(accidentAlertState({ ...at, accidentAlertedAt: NOW }, NOW)).toBe('sent');
    expect(accidentAlertState({ ...at, accidentAlertSkippedAt: NOW }, NOW)).toBe('none');
  });
});

describe('once an accident', () => {
  /** A second person's report on the same lake, after the first one's alert went. */
  async function second(
    first: Record<string, unknown>,
    then: Record<string, unknown>,
    between: (t: T, id: Id<'reports'>, author: Person) => Promise<unknown> = async () => {},
  ) {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const other = await seedPerson(t, 'Sam');
    const one = await post(author, lake, first);
    vi.setSystemTime(NOW + ACCIDENT_SETTLE_MS);
    expect(await decide(t, one)).toBe('sent');
    await between(t, one, author);
    const two = await post(other, lake, then);
    vi.setSystemTime(NOW + 2 * ACCIDENT_SETTLE_MS);
    const answer = await decide(t, two);
    return { t, one, two, answer, lake, other };
  }
  const at = (ms: number) => ({ accident: { who: ['companion'], at: ms } });

  test('the same afternoon, told by someone else: one alert, and the second is an ordinary report', async () => {
    const { t, two, answer, lake } = await second(at(OFF_ICE - HOUR), at(OFF_ICE));
    expect(answer).toBe('skipped');
    expect(await reportOf(t, two)).not.toHaveProperty('accidentAlertedAt');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const third = await post(await seedPerson(t, 'Lee'), lake, at(OFF_ICE));
    await settled(t, third);
    expect(await heard(t, fan)).toEqual([NEWS]);
  });

  test('two hours apart, or on different days: two', async () => {
    expect((await second(at(OFF_ICE - 2 * HOUR), at(OFF_ICE))).answer).toBe('sent');
    expect((await second({ skateEndTime: OFF_ICE - DAY }, {})).answer).toBe('sent');
  });

  test('with a time unknown, the same day is one: by the lakes’ clock, not UTC’s', async () => {
    // 11:30 PM on Friday in Vermont is already Saturday in UTC.
    const lateFriday = Date.UTC(2027, 0, 16, 4, 30);
    expect((await second({ skateEndTime: lateFriday }, {})).answer).toBe('sent');
    expect((await second({}, at(OFF_ICE - 3 * HOUR))).answer).toBe('skipped');
    expect(isSameAccident({ skateEndTime: lateFriday }, { skateEndTime: OFF_ICE }, 'UTC')).toBe(
      true,
    );
  });

  test('the day is the lake’s own, where its clock is known, and the alert says it in that', async () => {
    const t = harness();
    const lake = await seedLake(t);
    await seedClock(t, lake, 'America/Los_Angeles');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    // 11 PM on Friday there, which is 2 AM on Saturday in Vermont; then Saturday morning.
    const one = await post(await seedPerson(t, 'Pat'), lake, {
      skateEndTime: Date.UTC(2027, 0, 16, 7),
    });
    await settled(t, one);
    const two = await post(await seedPerson(t, 'Sam'), lake, {});
    expect(await settled(t, two)).toBe('sent');
    const { page } = await fan.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
      knows: ['accident_report'],
    } as never);
    expect(page.map((n) => (n as { timeZone?: string }).timeZone)).toEqual([
      'America/Los_Angeles',
      'America/Los_Angeles',
    ]);
  });

  test('a first report since taken down, or with the section since taken out, still counts', async () => {
    const down = await second({}, {}, (_t, reportId, author) =>
      author.as.mutation(api.reports.remove, { reportId }),
    );
    expect(down.answer).toBe('skipped');
    const out = await second({}, {}, (_t, reportId, author) =>
      edit(author, reportId, { accident: null }),
    );
    expect(out.answer).toBe('skipped');
  });

  test('a first report edited since counts for what its alert said', async () => {
    const morning = at(OFF_ICE - 5 * HOUR);
    const gone = (_t: T, id: Id<'reports'>, author: Person) => edit(author, id, { accident: null });
    // Five hours apart: two accidents, though the first no longer says when.
    expect((await second(morning, at(OFF_ICE), gone)).answer).toBe('sent');
    // And moved to the second's hour since, it is still about the morning's.
    const moved = (_t: T, id: Id<'reports'>, author: Person) =>
      edit(author, id, { accident: { who: ['companion'], at: OFF_ICE } });
    expect((await second(morning, at(OFF_ICE), moved)).answer).toBe('sent');
  });

  test('both posted inside the same five minutes: one', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const near = await seedPerson(t, 'near');
    const one = await post(await seedPerson(t, 'Pat'), lake);
    const two = await post(await seedPerson(t, 'Sam'), lake);
    vi.setSystemTime(NOW + ACCIDENT_SETTLE_MS);
    const answers = await Promise.all([decide(t, one), decide(t, two)]);
    expect(answers.sort()).toEqual(['sent', 'skipped']);
    await flush(t);
    expect(await heard(t, near)).toEqual([ALERT]);
  });

  test('another lake’s is another accident', async () => {
    const t = harness();
    const author = await seedPerson(t, 'Pat');
    const one = await post(author, await seedLake(t));
    const two = await post(author, await seedLake(t, 'Sample Pond'));
    expect(await decide(t, one)).toBe('sent');
    expect(await decide(t, two)).toBe('sent');
  });
});

describe('staff are mailed at once', () => {
  const mails = async (t: T) =>
    (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
      .filter((s) => s.name === 'operatorAlerts:broadcastToStaff')
      .map((s) => s.args[0]);

  test('for every one, with how everyone is and none of the author’s own words', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, lake, {
      notes: 'PROSE-A',
      accident: {
        who: ['companion'],
        outcome: 'serious',
        whyNote: 'PROSE-B',
        gotOutNote: 'PROSE-C',
        rescue: 'PROSE-D',
      },
    });
    const [mail, ...more] = await mails(t);
    expect(more).toEqual([]);
    expect(mail).toMatchObject({
      kind: 'accidentReport',
      ref: `report:${reportId}`,
      hud: { subject: 'Accident report, someone badly hurt: Example Pond' },
    });
    expect(JSON.stringify(mail)).not.toContain('PROSE');
  });

  test('added by an edit too, however late, and not again when it is put back', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, lake, { accident: undefined });
    expect(await mails(t)).toEqual([]);
    vi.setSystemTime(OFF_ICE + 9 * DAY);
    await edit(author, reportId, { accident: WENT_IN });
    await edit(author, reportId, { accident: null });
    await edit(author, reportId, { accident: { ...WENT_IN, outcome: 'okay' } });
    const sent = await mails(t);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ hud: { subject: 'Accident report: Example Pond' } });
  });

  test('again when an answer turns to badly hurt, or to died, once each, and no skater hears of it', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const near = await seedPerson(t, 'near');
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, lake, { accident: { ...WENT_IN, outcome: 'hurt' } });
    expect(await decide(t, reportId)).toBe('sent');
    await flush(t);
    const before = await heard(t, near);
    const serious = { ...WENT_IN, outcome: 'serious' as const };
    await edit(author, reportId, { accident: serious });
    await edit(author, reportId, { accident: { ...serious, whyNote: 'PROSE' } });
    const sent = await mails(t);
    expect(sent.map((m) => m.hud.subject)).toEqual([
      'Accident report: Example Pond',
      'Accident report, someone badly hurt: Example Pond',
    ]);
    await edit(author, reportId, { accident: { ...WENT_IN, outcome: 'died' } });
    expect((await mails(t)).at(-1)?.hud.subject).toBe(
      'Accident report, someone died: Example Pond',
    );
    // Changed back and forth, or taken out and put back: staff have been told each of these.
    await edit(author, reportId, { accident: serious });
    await edit(author, reportId, { accident: { ...WENT_IN, outcome: 'hurt' } });
    await edit(author, reportId, { accident: { ...WENT_IN, outcome: 'died' } });
    await edit(author, reportId, { accident: null });
    await edit(author, reportId, { accident: serious });
    expect(await mails(t)).toHaveLength(3);
    await flush(t);
    expect(await heard(t, near)).toEqual(before);
  });

  test('put back worse than it was first posted: staff hear that once', async () => {
    const t = harness();
    const author = await seedPerson(t, 'Pat');
    const reportId = await post(author, await seedLake(t));
    await edit(author, reportId, { accident: null });
    await edit(author, reportId, { accident: { ...WENT_IN, outcome: 'serious' } });
    expect(await mails(t)).toHaveLength(2);
  });

  test('a made-up skater from the dev seed mails and alerts no one', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, `${SEED_CLERK_PREFIX}99`);
    const reportId = await post(author, lake);
    expect(await mails(t)).toEqual([]);
    expect(await reportOf(t, reportId)).not.toHaveProperty('accidentStaffMailed');
  });
});
