import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { computeBadgeStats, countThumbs, tallyThumbs } from './lib/reputation';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

function harness() {
  const t = convexTest(schema, modules);
  return t;
}

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

async function seedUser(t: ReturnType<typeof convexTest>, subject: string) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: ReturnType<typeof convexTest>) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Shelburne Pond',
      searchText: 'Shelburne Pond',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

type Actor = Awaited<ReturnType<typeof seedUser>>;

async function seedReport(actor: Actor, waterBodyId: Id<'waterBodies'>) {
  return actor.as.mutation(api.reports.create, {
    waterBodyId,
    skateEndTime: Date.now(),
    iceTypes: ['black_ice'],
    skateQuality: 'great',
  }) as Promise<Id<'reports'>>;
}

async function points(t: ReturnType<typeof convexTest>, id: Id<'profiles'>) {
  return (await t.run((ctx) => ctx.db.get(id)))?.reputationPoints ?? 0;
}

/** Make every queued notification due and flush it — the settle window, fast-forwarded. */
async function flushAllDue(t: ReturnType<typeof harness>) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

describe('ratings.rate — helpful', () => {
  test('awards helpful_thumb (+5) to the report author + a report_rated notice', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const before = await points(t, author.id);

    await rater.as.mutation(api.ratings.rate, {
      targetType: 'report',
      targetId: reportId,
      verdict: 'helpful',
    });

    expect(await points(t, author.id)).toBe(before + 5);
    // The notice settles in the queue first (A08 / D169) — nothing lands in the inbox until the flush
    // re-reads the thumb and finds it still helpful.
    expect(await t.run((ctx) => ctx.db.query('notifications').collect())).toHaveLength(0);
    const notes = (await flushAllDue(t)).filter((n) => n.userId === author.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.type).toBe('report_rated');
    expect(notes[0]?.payload).toMatchObject({
      kind: 'thumb',
      targetType: 'report',
      targetId: reportId,
      actorIds: [rater.id],
      count: 1,
    });
  });

  test('a thumb retracted inside the settle window never sends (D169)', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const args = { targetType: 'report' as const, targetId: reportId };

    await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'helpful' });
    await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'unhelpful' });
    expect(await flushAllDue(t)).toHaveLength(0);

    // …and the flip-flop — helpful → unhelpful → helpful — is one row and one notification.
    await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'helpful' });
    await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'unhelpful' });
    await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'helpful' });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(1);
    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.payload).toMatchObject({ actorIds: [rater.id], count: 1 });
  });

  test('several thumbs inside one window coalesce, and a retracted one drops out of the count', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const a = await seedUser(t, 'rater-a');
    const b = await seedUser(t, 'rater-b');
    const c = await seedUser(t, 'rater-c');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const args = { targetType: 'report' as const, targetId: reportId };

    for (const rater of [a, b, c]) {
      await rater.as.mutation(api.ratings.rate, { ...args, verdict: 'helpful' });
    }
    await b.as.mutation(api.ratings.rate, { ...args, verdict: 'unhelpful' });

    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.payload).toMatchObject({ actorIds: [a.id, c.id], count: 2 });
  });

  test('is one-vote-per-rater — a repeat helpful is a no-op', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const before = await points(t, author.id);

    const args = { targetType: 'report' as const, targetId: reportId, verdict: 'helpful' as const };
    const first = await rater.as.mutation(api.ratings.rate, args);
    const second = await rater.as.mutation(api.ratings.rate, args);

    expect(second).toBe(first);
    expect(await points(t, author.id)).toBe(before + 5); // not +10
  });

  test('rejects rating your own content', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    await expect(
      author.as.mutation(api.ratings.rate, {
        targetType: 'report',
        targetId: reportId,
        verdict: 'helpful',
      }),
    ).rejects.toThrow(/your own content/);
  });
});

describe('ratings.rate — unhelpful', () => {
  test('writes no points and routes an auto_low_quality flag at the threshold without hiding', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const before = await points(t, author.id);

    // Three distinct downvotes → net-unhelpful 3 crosses the threshold.
    for (const name of ['d1', 'd2', 'd3']) {
      const downvoter = await seedUser(t, name);
      await downvoter.as.mutation(api.ratings.rate, {
        targetType: 'report',
        targetId: reportId,
        verdict: 'unhelpful',
      });
    }

    expect(await points(t, author.id)).toBe(before); // unhelpful never scores
    const flags = await t.run((ctx) =>
      ctx.db
        .query('contentFlags')
        .withIndex('by_target', (q) => q.eq('targetType', 'report').eq('targetId', reportId))
        .collect(),
    );
    const auto = flags.filter((f) => f.reason === 'auto_low_quality');
    expect(auto).toHaveLength(1); // one flag, deduped — not one per downvoter
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.moderationStatus).toBe('visible'); // never hidden by score (D3)
  });

  test('one rater flipping their vote cannot run up the occurrence count', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);

    const downvoters = [];
    // Three crosses the threshold and files the flag; the next two are further people piling on,
    // which is what an occurrence means here.
    for (const name of ['d1', 'd2', 'd3', 'd4', 'd5']) {
      const downvoter = await seedUser(t, name);
      await downvoter.as.mutation(api.ratings.rate, {
        targetType: 'report',
        targetId: reportId,
        verdict: 'unhelpful',
      });
      downvoters.push(downvoter);
    }

    const autoFlag = async () => {
      const flags = await t.run((ctx) =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_target', (q) => q.eq('targetType', 'report').eq('targetId', reportId))
          .collect(),
      );
      return flags.filter((f) => f.reason === 'auto_low_quality')[0];
    };
    expect((await autoFlag())?.occurrences).toBe(3); // filed at d3, then d4 and d5 each counted once

    // Now one of them changes their mind, twice. An identical re-vote already short-circuits, so the
    // way back into the auto-flag path is a *flip* — and `occurrences` is what a moderator reads to
    // decide the D57 lever, so it has to be a fact about the content rather than something a single
    // rater can author about someone else's report.
    const flipper = downvoters[0];
    for (let i = 0; i < 3; i++) {
      await flipper?.as.mutation(api.ratings.rate, {
        targetType: 'report',
        targetId: reportId,
        verdict: 'helpful',
      });
      await flipper?.as.mutation(api.ratings.rate, {
        targetType: 'report',
        targetId: reportId,
        verdict: 'unhelpful',
      });
    }

    expect((await autoFlag())?.occurrences).toBe(3); // unmoved by six round trips
  });

  test('reverses the award when a helpful is changed to unhelpful', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    const before = await points(t, author.id);

    await rater.as.mutation(api.ratings.rate, {
      targetType: 'report',
      targetId: reportId,
      verdict: 'helpful',
    });
    expect(await points(t, author.id)).toBe(before + 5);

    await rater.as.mutation(api.ratings.rate, {
      targetType: 'report',
      targetId: reportId,
      verdict: 'unhelpful',
    });
    expect(await points(t, author.id)).toBe(before); // +5 then −5, honestly reconciled
  });
});

describe('ratings.summaryForTarget', () => {
  test('returns tallies and the viewer’s own verdict', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const reportId = await seedReport(author, waterBodyId);
    await rater.as.mutation(api.ratings.rate, {
      targetType: 'report',
      targetId: reportId,
      verdict: 'helpful',
    });

    const mine = await rater.as.query(api.ratings.summaryForTarget, {
      targetType: 'report',
      targetId: reportId,
    });
    // How many didn't is for no client.
    expect(mine).toEqual({ helpful: 1, mine: 'helpful', blockedByYou: false });

    const theirs = await author.as.query(api.ratings.summaryForTarget, {
      targetType: 'report',
      targetId: reportId,
    });
    expect(theirs.mine).toBeNull();
  });

  test.each(['report', 'hazard'] as const)(
    'says when the viewer blocked the author of a %s, and never when the author blocked them',
    async (targetType) => {
      const t = harness();
      const author = await seedUser(t, 'author');
      const blocker = await seedUser(t, 'blocker');
      const blocked = await seedUser(t, 'blocked');
      const waterBodyId = await seedBody(t);
      const targetId =
        targetType === 'report'
          ? await seedReport(author, waterBodyId)
          : await author.as.mutation(api.hazards.create, {
              waterBodyId,
              type: 'open_water',
              geometryKind: 'point_radius',
              geometry: { type: 'Point', coordinates: [0.5, 0.5] },
              radiusMeters: 40,
            });
      await t.run(async (ctx) => {
        const createdAt = Date.now();
        await ctx.db.insert('blocks', { blockerId: blocker.id, blockedId: author.id, createdAt });
        await ctx.db.insert('blocks', { blockerId: author.id, blockedId: blocked.id, createdAt });
      });
      const read = (who: Pick<typeof author.as, 'query'>) =>
        who.query(api.ratings.summaryForTarget, { targetType, targetId });
      expect((await read(blocker.as)).blockedByYou).toBe(true);
      // What the blocked person is told is what anybody is.
      expect(await read(blocked.as)).toEqual(await read(author.as));
      expect((await read(blocked.as)).blockedByYou).toBe(false);
      expect((await read(t)).blockedByYou).toBe(false);
    },
  );
});

describe('ratings.takeBack (D665)', () => {
  type T = ReturnType<typeof harness>;
  const occurrences = async (t: T, targetId: string) =>
    (
      await t.run((ctx) =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_target', (q) => q.eq('targetType', 'report').eq('targetId', targetId))
          .collect(),
      )
    )
      .filter((f) => f.reason === 'auto_low_quality')
      .map((f) => [f.status, f.occurrences]);
  const netPoints = (t: T, id: Id<'profiles'>) =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query('pointEvents')
          .withIndex('by_user', (q) => q.eq('userId', id))
          .collect()
      ).reduce((sum, e) => sum + e.delta, 0),
    );

  async function scene() {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const reportId = await seedReport(author, await seedBody(t));
    const target = { targetType: 'report' as const, targetId: reportId };
    const summary = (who = rater) => who.as.query(api.ratings.summaryForTarget, target);
    const rate = (who: Actor, verdict: 'helpful' | 'unhelpful') =>
      who.as.mutation(api.ratings.rate, { ...target, verdict });
    const takeBack = (who: Actor, verdict: 'helpful' | 'unhelpful') =>
      who.as.mutation(api.ratings.takeBack, { ...target, verdict });
    return { t, author, rater, reportId, summary, rate, takeBack };
  }

  test('the count, the points and a notice not yet sent all go', async () => {
    const { t, author, rater, summary, rate, takeBack } = await scene();
    const before = await points(t, author.id);
    await rate(rater, 'helpful');
    expect(await summary()).toMatchObject({ helpful: 1, mine: 'helpful' });
    expect(await takeBack(rater, 'helpful')).toBe(true);
    expect(await summary()).toMatchObject({ helpful: 0, mine: null });
    expect(await points(t, author.id)).toBe(before);
    expect(await netPoints(t, author.id)).toBe(before);
    expect(await flushAllDue(t)).toHaveLength(0);
  });

  test('twice, or from a tab that is behind, takes nothing more', async () => {
    const { t, author, rater, summary, rate, takeBack } = await scene();
    const before = await points(t, author.id);
    await rate(rater, 'helpful');
    await Promise.all([takeBack(rater, 'helpful'), takeBack(rater, 'helpful')]);
    expect(await takeBack(rater, 'helpful')).toBe(false);
    expect(await points(t, author.id)).toBe(before);
    // The other tab still shows Helpful, and this one has said Not helpful since.
    await rate(rater, 'unhelpful');
    expect(await takeBack(rater, 'helpful')).toBe(false);
    expect(await summary()).toMatchObject({ helpful: 0, mine: 'unhelpful' });
    expect(await points(t, author.id)).toBe(before);
  });

  test('only ever your own', async () => {
    const { t, author, rater, summary, rate, takeBack } = await scene();
    await rate(rater, 'helpful');
    const had = await points(t, author.id);
    const other = await seedUser(t, 'other');
    expect(await takeBack(other, 'helpful')).toBe(false);
    expect(await takeBack(author, 'helpful')).toBe(false);
    expect(await summary()).toMatchObject({ helpful: 1 });
    expect(await points(t, author.id)).toBe(had);
  });

  test('a notice already sent stays, and giving it again sends no second one', async () => {
    const { t, rater, rate, takeBack } = await scene();
    await rate(rater, 'helpful');
    expect(await flushAllDue(t)).toHaveLength(1);
    await takeBack(rater, 'helpful');
    await rate(rater, 'helpful');
    expect(await flushAllDue(t)).toHaveLength(1);
  });

  test('others in the same notice are still told of', async () => {
    const { t, rater, rate, takeBack } = await scene();
    const other = await seedUser(t, 'other');
    await rate(rater, 'helpful');
    await rate(other, 'helpful');
    await takeBack(rater, 'helpful');
    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.payload).toMatchObject({ actorIds: [other.id], count: 1 });
  });

  test('works with a block made since, and after the thing was hidden or its author left', async () => {
    const { t, author, rater, reportId, rate, takeBack } = await scene();
    const before = await points(t, author.id);
    await rate(rater, 'unhelpful');
    await t.run((ctx) =>
      ctx.db.insert('blocks', {
        blockerId: author.id,
        blockedId: rater.id,
        createdAt: Date.now(),
      }),
    );
    expect(await takeBack(rater, 'unhelpful')).toBe(true);
    // A thumbs-up still counts across a block, and still comes back.
    await rate(rater, 'helpful');
    await t.run(async (ctx) => {
      await ctx.db.patch(reportId, { moderationStatus: 'removed' });
      await ctx.db.patch(author.id, { reputationPoints: 0, status: 'deleted' });
    });
    expect(await takeBack(rater, 'helpful')).toBe(true);
    expect(await points(t, author.id)).toBe(0); // never below
    expect(await netPoints(t, author.id)).toBe(before);
  });

  test('on a hazard, the badges it had counted to are worked out again', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const hazards: Id<'hazards'>[] = [];
    for (let i = 0; i < 5; i++)
      hazards.push(
        await author.as.mutation(api.hazards.create, {
          waterBodyId,
          type: 'open_water',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.1 + i * 0.2, 0.5] },
          radiusMeters: 40,
        }),
      );
    for (const targetId of hazards)
      await rater.as.mutation(api.ratings.rate, {
        targetType: 'hazard',
        targetId,
        verdict: 'helpful',
      });
    await t.run((ctx) => ctx.db.patch(rater.id, { badges: ['watchdog'] }));
    await rater.as.mutation(api.ratings.takeBack, {
      targetType: 'hazard',
      targetId: hazards[0] as string,
      verdict: 'helpful',
    });
    // In a write of its own, after this one.
    await vi.waitFor(async () =>
      expect((await t.run((ctx) => ctx.db.get(rater.id)))?.badges).toEqual([]),
    );
  });

  test('a thumbs-down on and off can’t run up what a moderator reads, nor clear the flag', async () => {
    const { t, reportId, rate, takeBack } = await scene();
    const down: Actor[] = [];
    for (const name of ['d1', 'd2', 'd3', 'd4', 'd5']) {
      const actor = await seedUser(t, name);
      await rate(actor, 'unhelpful');
      down.push(actor);
    }
    // Filed at the third, and the two after it counted once each.
    expect(await occurrences(t, reportId)).toEqual([['open', 3]]);
    const [first, , filer, fourth] = down as [Actor, Actor, Actor, Actor, Actor];
    for (const actor of [fourth, filer]) {
      for (let i = 0; i < 3; i++) {
        await takeBack(actor, 'unhelpful');
        await rate(actor, 'unhelpful');
      }
    }
    expect(await occurrences(t, reportId)).toEqual([['open', 3]]);
    await takeBack(fourth, 'unhelpful');
    expect(await occurrences(t, reportId)).toEqual([['open', 2]]);
    for (const actor of [first, filer]) await takeBack(actor, 'unhelpful');
    // Under the line now, and still a moderator's question: nobody presses it away.
    expect(await occurrences(t, reportId)).toEqual([['open', 2]]);
  });

  test('on and off, or back and forth, leaves the ledger no longer than one press does', async () => {
    const { t, author, rater, reportId, rate, takeBack } = await scene();
    const rows = () =>
      t.run((ctx) =>
        ctx.db
          .query('pointEvents')
          .withIndex('by_ref', (q) => q.eq('refId', reportId))
          .collect(),
      );
    const other = await seedUser(t, 'other');
    await rate(other, 'helpful');
    const before = await points(t, author.id);
    const had = await rows();
    for (let i = 0; i < 5; i++) {
      await rate(rater, 'helpful');
      await (i % 2 ? takeBack(rater, 'helpful') : rate(rater, 'unhelpful'));
    }
    expect(await rows()).toHaveLength(had.length);
    expect(await points(t, author.id)).toBe(before);
    expect(await netPoints(t, author.id)).toBe(before);
  });

  test('a thumb from before, switched once with a negative row, still comes out even', async () => {
    const { t, author, rater, reportId, rate, takeBack } = await scene();
    const before = await points(t, author.id);
    await rate(rater, 'helpful');
    await t.run(async (ctx) => {
      for (const delta of [-5, 5])
        await ctx.db.insert('pointEvents', {
          userId: author.id,
          delta,
          reason: 'helpful_thumb',
          refId: reportId,
          createdAt: Date.now(),
        });
    });
    await takeBack(rater, 'helpful');
    expect(await points(t, author.id)).toBe(before);
    expect(await netPoints(t, author.id)).toBe(before);
    // And one whose award isn't in the ledger at all goes by a negative row.
    await rate(rater, 'helpful');
    await t.run(async (ctx) => {
      for (const row of await ctx.db
        .query('pointEvents')
        .withIndex('by_ref', (q) => q.eq('refId', reportId))
        .collect())
        await ctx.db.delete(row._id);
    });
    await takeBack(rater, 'helpful');
    expect(await points(t, author.id)).toBe(before);
  });

  test('a thumbs-down from before its flag was kept with it counts once more at most', async () => {
    const { t, reportId, rate, takeBack } = await scene();
    const down: Actor[] = [];
    for (const name of ['d1', 'd2', 'd3', 'd4']) {
      const actor = await seedUser(t, name);
      await rate(actor, 'unhelpful');
      down.push(actor);
    }
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('reportRatings').collect())
        await ctx.db.patch(row._id, { countedFlagId: undefined });
    });
    const fourth = down[3] as Actor;
    expect(await occurrences(t, reportId)).toEqual([['open', 2]]);
    for (let i = 0; i < 4; i++) {
      await takeBack(fourth, 'unhelpful');
      await rate(fourth, 'unhelpful');
    }
    expect(await occurrences(t, reportId)).toEqual([['open', 3]]);
  });

  test('a fulfilled bounty stays fulfilled', async () => {
    const { t, author, rater, reportId } = await scene();
    const bountyId = await t.run(async (ctx) => {
      const report = await ctx.db.get(reportId);
      if (!report) throw new Error('unreachable');
      return ctx.db.insert('bounties', {
        requesterId: rater.id,
        waterBodyId: report.waterBodyId,
        windowHours: 48,
        rewardPoints: 10,
        status: 'open',
        fulfillingReportIds: [reportId],
        createdAt: Date.now() - 1000,
        expiresAt: Date.now() + 86_400_000,
      });
    });
    const args = { targetType: 'report' as const, targetId: reportId, verdict: 'helpful' as const };
    await rater.as.mutation(api.ratings.rate, { ...args, bountyId });
    expect((await t.run((ctx) => ctx.db.get(bountyId)))?.status).toBe('fulfilled');
    await rater.as.mutation(api.ratings.takeBack, args);
    expect((await t.run((ctx) => ctx.db.get(bountyId)))?.status).toBe('fulfilled');
    expect((await t.run((ctx) => ctx.db.get(author.id)))?.bountyPoints).toBe(10);
  });
});

/** A thumbs-down between two people with a block between them: theirs, and nobody's count (D730). */
describe('across a block', () => {
  type Verdict = 'helpful' | 'unhelpful';

  /** Two reports alike but that the second one's author has blocked `rater`, or been blocked by them. */
  async function scene(by: 'the author' | 'the rater' = 'the author') {
    const t = harness();
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const [plainAuthor, author] = [await seedUser(t, 'plain'), await seedUser(t, 'author')];
    const target = async (who: Actor) => ({
      targetType: 'report' as const,
      targetId: (await seedReport(who, waterBodyId)) as string,
    });
    const [plain, blocked] = [await target(plainAuthor), await target(author)];
    const [blockerId, blockedId] =
      by === 'the author' ? [author.id, rater.id] : [rater.id, author.id];
    const block = () =>
      t.run((ctx) => ctx.db.insert('blocks', { blockerId, blockedId, createdAt: Date.now() }));
    const unblock = () =>
      t.run(async (ctx) => {
        for (const row of await ctx.db.query('blocks').collect()) await ctx.db.delete(row._id);
      });
    await block();
    type Target = typeof plain;
    const rate = (who: Actor, on: Target, verdict: Verdict) =>
      who.as.mutation(api.ratings.rate, { ...on, verdict });
    const takeBack = (who: Actor, on: Target, verdict: Verdict) =>
      who.as.mutation(api.ratings.takeBack, { ...on, verdict });
    const read = (who: Pick<Actor['as'], 'query'>, on: Target) =>
      who.query(api.ratings.summaryForTarget, on);
    /** What counts of it, for everybody. */
    const tally = (on: Target) => t.run((ctx) => tallyThumbs(ctx, on.targetType, on.targetId));
    const rows = () => t.run((ctx) => ctx.db.query('reportRatings').collect());
    const flags = () => t.run((ctx) => ctx.db.query('contentFlags').collect());
    return {
      t,
      rater,
      author,
      plainAuthor,
      plain,
      blocked,
      block,
      unblock,
      rate,
      takeBack,
      read,
      tally,
      rows,
      flags,
    };
  }

  test.each(['the author', 'the rater'] as const)(
    'by %s, it’s shown as the person’s own and is in nobody else’s count',
    async (by) => {
      const { t, rater, author, blocked, rate, read, tally } = await scene(by);
      expect(await rate(rater, blocked, 'unhelpful')).toEqual(expect.any(String));
      expect(await read(rater.as, blocked)).toMatchObject({
        helpful: 0,
        mine: 'unhelpful',
      });
      expect(await tally(blocked)).toMatchObject({ helpful: 0, unhelpful: 0 });
      for (const who of [author.as, (await seedUser(t, 'third')).as, t])
        expect(await read(who, blocked)).toMatchObject({ helpful: 0, mine: null });
    },
  );

  test('says nothing of itself in anything a client is sent', async () => {
    const { t, rater, blocked, rate, read, rows } = await scene();
    await rate(rater, blocked, 'unhelpful');
    expect((await rows()).map((row) => row.uncounted)).toEqual([true]);
    const { reportRatings } = await t.query(internal.dataExport.collect, { userId: rater.id });
    expect(reportRatings).toEqual([expect.objectContaining({ verdict: 'unhelpful' })]);
    for (const sent of [await read(rater.as, blocked), reportRatings])
      expect(JSON.stringify(sent)).not.toContain('uncounted');
  });

  test('a thumbs-up still counts, and a thumbs-down after it takes it away as it would anywhere', async () => {
    const { t, rater, author, blocked, rate, read, tally, rows } = await scene();
    const before = await points(t, author.id);
    await rate(rater, blocked, 'helpful');
    expect(await points(t, author.id)).toBe(before + 5);
    expect(await read(author.as, blocked)).toMatchObject({ helpful: 1 });
    await rate(rater, blocked, 'unhelpful');
    expect(await points(t, author.id)).toBe(before);
    expect(await tally(blocked)).toMatchObject({ helpful: 0, unhelpful: 0 });
    // And back: the one that counts carries no mark.
    await rate(rater, blocked, 'helpful');
    expect(await points(t, author.id)).toBe(before + 5);
    expect((await rows()).map((row) => row.uncounted)).toEqual([undefined]);
  });

  test('asks nothing of a moderator and tells the author nothing', async () => {
    const { t, rater, author, blocked, rate, takeBack, flags } = await scene();
    for (const name of ['d1', 'd2']) await rate(await seedUser(t, name), blocked, 'unhelpful');
    await rate(rater, blocked, 'unhelpful');
    expect(await flags()).toEqual([]);
    expect((await flushAllDue(t)).filter((n) => n.userId === author.id)).toEqual([]);
    // The third who counts is the one it's filed over.
    const third = await seedUser(t, 'd3');
    await rate(third, blocked, 'unhelpful');
    expect((await flags()).map((flag) => [flag.flaggerId, flag.occurrences])).toEqual([
      [third.id, 1],
    ]);
    // And with one filed, it's no one more.
    await takeBack(rater, blocked, 'unhelpful');
    await rate(rater, blocked, 'unhelpful');
    expect((await flags()).map((flag) => flag.occurrences)).toEqual([1]);
  });

  test('one that had counted on a flag, given again across a block, is taken off it', async () => {
    const { t, rater, blocked, block, unblock, rate, takeBack, flags } = await scene();
    await unblock();
    for (const name of ['d1', 'd2', 'd3', 'd4'])
      await rate(await seedUser(t, name), blocked, 'unhelpful');
    await rate(rater, blocked, 'unhelpful');
    const occurrences = async () => (await flags()).map((flag) => flag.occurrences);
    expect(await occurrences()).toEqual([3]);
    await rate(rater, blocked, 'helpful');
    await block();
    await rate(rater, blocked, 'unhelpful');
    expect(await occurrences()).toEqual([2]);
    // Once: taking it back takes nobody else's.
    await takeBack(rater, blocked, 'unhelpful');
    expect(await occurrences()).toEqual([2]);
    await unblock();
    await rate(rater, blocked, 'unhelpful');
    expect(await occurrences()).toEqual([3]);
  });

  test('on somebody’s hazard, it’s in the rater’s own badge as any is, and in nothing of its author’s', async () => {
    const t = harness();
    const rater = await seedUser(t, 'rater');
    const waterBodyId = await seedBody(t);
    const stats = (who: Actor) => t.run((ctx) => computeBadgeStats(ctx, who.id));
    for (const [name, blocks] of [
      ['plain', false],
      ['author', true],
    ] as const) {
      const author = await seedUser(t, name);
      const targetId = await author.as.mutation(api.hazards.create, {
        waterBodyId,
        type: 'open_water',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 40,
      });
      if (blocks)
        await t.run((ctx) =>
          ctx.db.insert('blocks', { blockerId: author.id, blockedId: rater.id, createdAt: 1 }),
        );
      const own = async () => (await stats(rater)).othersHazardsActedOn;
      const [theirs, score, before] = [
        await stats(author),
        await points(t, author.id),
        await own(),
      ];
      const press = { targetType: 'hazard' as const, targetId, verdict: 'unhelpful' as const };
      await rater.as.mutation(api.ratings.rate, press);
      expect(await own()).toBe(before + 1);
      expect(await stats(author)).toEqual(theirs);
      expect(await points(t, author.id)).toBe(score);
      const { unhelpful } = await t.run((ctx) => tallyThumbs(ctx, 'hazard', targetId));
      expect(unhelpful).toBe(blocks ? 0 : 1);
    }
  });

  test('whether it counts is settled when it’s pressed', async () => {
    const { rater, blocked, block, unblock, rate, takeBack, tally } = await scene();
    const counted = async () => (await tally(blocked)).unhelpful;
    await unblock();
    await rate(rater, blocked, 'unhelpful');
    await block();
    // From before the block: still counted, and pressing the same one again changes nothing.
    await rate(rater, blocked, 'unhelpful');
    expect(await counted()).toBe(1);
    await takeBack(rater, blocked, 'unhelpful');
    await rate(rater, blocked, 'unhelpful');
    expect(await counted()).toBe(0);
    // Lifted: left as it was, until it's given again.
    await unblock();
    expect(await counted()).toBe(0);
    await takeBack(rater, blocked, 'unhelpful');
    await rate(rater, blocked, 'unhelpful');
    expect(await counted()).toBe(1);
  });

  test('pressed again with the block lifted, it’s a person who counts, once', async () => {
    const { t, rater, blocked, unblock, rate, tally, flags } = await scene();
    await rate(rater, blocked, 'unhelpful');
    for (const name of ['d1', 'd2', 'd3'])
      await rate(await seedUser(t, name), blocked, 'unhelpful');
    await unblock();
    // The phone sends the same answer again, where the web takes it back first.
    for (let i = 0; i < 2; i++) await rate(rater, blocked, 'unhelpful');
    expect(await tally(blocked)).toMatchObject({ unhelpful: 4 });
    expect((await flags()).map((flag) => flag.occurrences)).toEqual([2]);
  });

  test('whatever is pressed, in any order, reads as it does on anybody’s report', async () => {
    const press = fc.tuple(
      fc.constantFrom('rate' as const, 'takeBack' as const),
      fc.constantFrom<Verdict>('helpful', 'unhelpful'),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(press, { minLength: 1, maxLength: 8 }),
        fc.nat({ max: 2 }),
        async (presses, others) => {
          const { t, rater, author, plainAuthor, plain, blocked, read, tally, rate, takeBack } =
            await scene();
          for (let i = 0; i < others; i++) {
            const other = await seedUser(t, `other${i}`);
            for (const on of [plain, blocked]) await rate(other, on, 'unhelpful');
          }
          const before = [await points(t, plainAuthor.id), await points(t, author.id)];
          for (const [what, verdict] of presses) {
            const send = what === 'rate' ? rate : takeBack;
            const answers = [
              await send(rater, plain, verdict),
              await send(rater, blocked, verdict),
            ];
            expect(typeof answers[1]).toBe(typeof answers[0]);
            if (what === 'takeBack') expect(answers[1]).toBe(answers[0]);
            const mine = await read(rater.as, blocked);
            expect(mine).toEqual(await read(rater.as, plain));
            const helped = mine.mine === 'helpful' ? 1 : 0;
            expect(await tally(blocked)).toMatchObject({ helpful: helped, unhelpful: others });
            expect([await points(t, plainAuthor.id), await points(t, author.id)]).toEqual(
              before.map((p) => p + 5 * helped),
            );
          }
        },
      ),
      { numRuns: 15 },
    );
  }, 60_000);
});

describe('countThumbs', () => {
  const thumb = (uncounted: fc.Arbitrary<true | undefined>) =>
    fc.record({ verdict: fc.constantFrom('helpful' as const, 'unhelpful' as const), uncounted });
  test('is the same with any number of uncounted ones among them, wherever they fall', () => {
    fc.assert(
      fc.property(fc.array(thumb(fc.constantFrom(true as const, undefined))), (thumbs) => {
        const counted = thumbs.filter((each) => each.uncounted === undefined);
        const { helpful, unhelpful } = countThumbs(thumbs);
        expect(countThumbs(counted)).toEqual({ helpful, unhelpful });
        expect(helpful + unhelpful).toBe(counted.length);
        expect(helpful).toBe(counted.filter((each) => each.verdict === 'helpful').length);
      }),
    );
  });
});
