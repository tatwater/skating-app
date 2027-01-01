import type { HazardType } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { aMinuteLater, inMidwinter } from './clock.testing';
import { foldTogether } from './hazardFold.testing';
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

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  dateOfBirth = Date.UTC(1990, 0, 1),
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth,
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

async function seedHazard(
  author: { as: ReturnType<ReturnType<typeof convexTest>['withIdentity']> },
  waterBodyId: Id<'waterBodies'>,
  type: HazardType = 'open_water',
) {
  return author.as.mutation(api.hazards.create, {
    waterBodyId,
    type,
    geometryKind: 'point_radius' as const,
    geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
    radiusMeters: 40,
  });
}

async function setup() {
  const t = harness();
  const author = await seedUser(t, 'author');
  const waterBodyId = await seedBody(t);
  const hazardId = await seedHazard(author, waterBodyId);
  return { t, author, waterBodyId, hazardId };
}

const VIA = { via: 'app_open_nearby' as const };

/** Make every queued notification due and flush it — the settle window (A08 / D169), fast-forwarded. */
async function flushAllDue(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

describe('hazard_confirmation to the author (A08 §2.2)', () => {
  test('fires on the phase transition — provisional → confirmed — not on every vote', async () => {
    const { t, hazardId, author } = await setup();
    const first = await seedUser(t, 'first');
    const second = await seedUser(t, 'second');

    await first.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    // A second confirmation changes the count, not the phase: no second row.
    await second.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(1);

    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userId: author.id,
      type: 'hazard_confirmation',
      payload: { kind: 'hazard_lifecycle', hazardId, phase: 'confirmed' },
    });
  });

  test('archiving tells the author it healed, once, however the votes arrived', async () => {
    const { t, hazardId, author } = await setup();
    const first = await seedUser(t, 'first');
    const second = await seedUser(t, 'second');
    const vote = (who: typeof first, verdict: 'fully_healed' | 'still_there') =>
      who.as.mutation(api.hazardConfirmations.confirm, { hazardId, verdict, ...VIA });

    await vote(first, 'still_there'); // → confirmed
    await vote(first, 'fully_healed'); // back to provisional — the quiet destination
    await vote(second, 'fully_healed'); // → archived (sticky: the pin stays off the map)
    // Two transitions inside one window coalesce to where the pin ended up.
    const queued = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
    expect(queued).toHaveLength(1);
    expect(queued[0]?.trigger).toMatchObject({ kind: 'hazard_lifecycle', phase: 'archived' });

    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.payload).toMatchObject({ phase: 'archived' });
    expect(notes[0]?.userId).toBe(author.id);
  });

  test('the author’s own vote never notifies them, and a stale phase is dropped at flush', async () => {
    const { t, hazardId, author } = await setup();
    await author.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);

    // A queued `confirmed` whose hazard was archived by the time the flush runs is no longer news.
    const first = await seedUser(t, 'first');
    await first.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    await t.run((ctx) => ctx.db.patch(hazardId, { status: 'archived' }));
    expect(await flushAllDue(t)).toHaveLength(0);
  });

  test('a voter blocked inside the settle window is muted at flush, like a thumb (PR #52 review)', async () => {
    const { t, hazardId, author } = await setup();
    const first = await seedUser(t, 'first');
    await first.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    const queued = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
    expect(queued[0]?.trigger).toMatchObject({ kind: 'hazard_lifecycle', actorIds: [first.id] });

    // The enqueue gate saw no block; the flush must apply the one placed since.
    await author.as.mutation(api.blocks.block, { targetUserId: first.id });
    expect(await flushAllDue(t)).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('a phase moved by several voters inside the window still sends while one is unblocked', async () => {
    const { t, hazardId, author } = await setup();
    const first = await seedUser(t, 'first');
    const second = await seedUser(t, 'second');
    const vote = (who: typeof first, verdict: 'fully_healed' | 'still_there') =>
      who.as.mutation(api.hazardConfirmations.confirm, { hazardId, verdict, ...VIA });
    await vote(first, 'still_there'); // → confirmed, by first
    await vote(first, 'fully_healed'); // back to provisional
    await vote(second, 'fully_healed'); // → archived, by second
    const queued = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
    expect(queued).toHaveLength(1);
    expect(queued[0]?.trigger).toMatchObject({
      phase: 'archived',
      actorIds: [first.id, second.id],
    });

    await author.as.mutation(api.blocks.block, { targetUserId: second.id });
    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.payload).toMatchObject({ phase: 'archived' });
  });
});

describe('still_there', () => {
  test('resets the decay clock and counts toward confirmation', async () => {
    const { t, hazardId, waterBodyId } = await setup();
    const skater = await seedUser(t, 'skater');
    // Age the hazard well past fresh.
    await t.run((ctx) =>
      ctx.db.patch(hazardId, { lastConfirmedAt: Date.now() - 100 * 60 * 60 * 1000 }),
    );

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.confirmCount).toBe(1);
    expect(hazard?.goneCount).toBe(0);
    expect(hazard?.status).toBe('active');
    const [view] = await skater.as.query(api.hazards.listForBody, { waterBodyId });
    expect(view?.freshness).toBe('fresh');
  });

  test('invalidates the stale weather multiplier when it advances the decay clock (D56)', async () => {
    const { t, hazardId, waterBodyId } = await setup();
    const skater = await seedUser(t, 'skater');
    // A hazard confirmed a while back, carrying a weather multiplier the cron computed over that OLD
    // "since last confirmed" window. A fresh confirmation advances `lastConfirmedAt`, so that multiplier
    // no longer describes the window it was derived from — leaving it would apply obsolete-window weather
    // to the new epoch and could show the wrong freshness bucket until the next cron pass.
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        lastConfirmedAt: Date.now() - 10 * 60 * 60 * 1000,
        decayMultiplier: 1.9,
        snowHidden: true,
        weatherAdjustedAt: Date.now() - 10 * 60 * 60 * 1000,
      }),
    );

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    // Cleared → the read path fails open to plain base decay (a just-confirmed pin reads fresh anyway),
    // and the dropped stamp lets the decay cron recompute against the new window on its next tick.
    expect(hazard?.decayMultiplier).toBeUndefined();
    expect(hazard?.snowHidden).toBeUndefined();
    expect(hazard?.weatherAdjustedAt).toBeUndefined();
    const [view] = await skater.as.query(api.hazards.listForBody, { waterBodyId });
    expect(view?.freshness).toBe('fresh'); // not the stale 1.9× accelerated bucket
  });

  // The confirm-gate (D54): one independent confirm promotes a soft "can you see it?" into a real
  // warning for subsequent skaters.
  test('promotes a hazard out of provisional', async () => {
    const { t, hazardId, waterBodyId } = await setup();
    const skater = await seedUser(t, 'skater');

    const before = await skater.as.query(api.hazards.listForBody, { waterBodyId });
    expect(before[0]?.provisional).toBe(true);

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });

    const after = await skater.as.query(api.hazards.listForBody, { waterBodyId });
    expect(after[0]?.provisional).toBe(false);
  });
});

describe('healing_unsafe', () => {
  // The whole reason the middle verdict exists — a healing hazard is still a hazard.
  test('keeps the pin up and counts toward nothing', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'healing_unsafe',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.healingState).toBe('healing_unsafe');
    expect(hazard?.status).toBe('active');
    expect(hazard?.confirmCount).toBe(0);
    expect(hazard?.goneCount).toBe(0);
  });

  test('never archives, however many skaters report healing', async () => {
    const { t, hazardId } = await setup();
    for (const name of ['a', 'b', 'c', 'd']) {
      const skater = await seedUser(t, name);
      await skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'healing_unsafe',
        ...VIA,
      });
    }
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ status: 'active' });
  });
});

describe('fully_healed', () => {
  test('archives only at the removal threshold of two independent verdicts', async () => {
    const { t, hazardId } = await setup();
    const first = await seedUser(t, 'first');
    const second = await seedUser(t, 'second');

    await first.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 1,
      status: 'active',
    });

    await second.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 2,
      status: 'archived',
    });
  });

  // The whole reason counts are derived from distinct users, not incremented per vote (D3): a single
  // account casting `fully_healed` twice — even hours apart, past the re-confirm window — must not be
  // able to hit the two-verdict removal threshold and archive a real hazard on its own.
  test('one account cannot archive a hazard by voting fully_healed twice', async () => {
    const { t, hazardId } = await setup();
    const troll = await seedUser(t, 'troll');
    const now = Date.now();

    // First vote: observed 13h ago (outside the 12h re-confirm window), so a naive per-row counter
    // would treat the second vote as fresh.
    await troll.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      observedAt: now - 13 * 60 * 60 * 1000,
      ...VIA,
    });
    await troll.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      observedAt: now,
      ...VIA,
    });

    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 1,
      status: 'active',
    });
    // And only one vote row survives — one skater, one current opinion.
    const rows = await t.run((ctx) =>
      ctx.db
        .query('hazardConfirmations')
        .withIndex('by_hazard', (q) => q.eq('hazardId', hazardId))
        .collect(),
    );
    expect(rows).toHaveLength(1);
  });

  // The offline twin of the abuse above, without any malice: a lost ack after a committed mutation is
  // classified transient and retried on the next flush. Replaying the same confirmation must be a no-op.
  test('replaying a queued fully_healed confirmation does not double-count', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');
    const observedAt = Date.now() - 20 * 60 * 60 * 1000; // old enough to fall outside the window

    for (let i = 0; i < 3; i++) {
      await skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'fully_healed',
        observedAt,
        ...VIA,
      });
    }

    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 1,
      status: 'active',
    });
    // The reputation boost is awarded once, not once per replay.
    const events = await t.run((ctx) => ctx.db.query('pointEvents').collect());
    expect(events).toHaveLength(1);
  });

  // Archived, never deleted — the row survives so it can resurface on a re-report (D15).
  test('archives rather than deleting the row', async () => {
    const { t, hazardId } = await setup();
    for (const name of ['first', 'second']) {
      const skater = await seedUser(t, name);
      await skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'fully_healed',
        ...VIA,
      });
    }
    expect(await t.run((ctx) => ctx.db.get(hazardId))).not.toBeNull();
  });
});

describe('an answer that it’s gone leaves the clock alone', () => {
  const HOUR = 60 * 60 * 1000;
  type Said = 'still_there' | 'healing_unsafe' | 'fully_healed' | 'never_existed';

  /** A pin first seen four days ago and last seen two days ago, with weather already worked out for it. */
  async function aged() {
    const { t, author, hazardId, waterBodyId } = await setup();
    const now = Date.now();
    const seen = now - 48 * HOUR;
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        firstReportedAt: now - 96 * HOUR,
        lastConfirmedAt: now - 96 * HOUR,
      }),
    );
    const other = await seedUser(t, 'other');
    const say = (who: { as: typeof author.as }, verdict: Said, observedAt = now) =>
      who.as.mutation(api.hazardConfirmations.confirm, { hazardId, verdict, observedAt, ...VIA });
    await say(other, 'still_there', seen);
    await t.run((ctx) => ctx.db.patch(hazardId, { decayMultiplier: 1.4, weatherAdjustedAt: now }));
    const pin = async () => {
      const row = await t.run((ctx) => ctx.db.get(hazardId));
      if (row === null) throw new Error('hazard vanished');
      return row;
    };
    return { t, author, other, hazardId, waterBodyId, now, seen, say, pin };
  }

  test.each(['fully_healed', 'never_existed'] as const)(
    '%s, whoever says it: the fading it had carries on',
    async (verdict) => {
      const { t, author, say, pin, seen, waterBodyId } = await aged();
      const freshness = async () =>
        (await author.as.query(api.hazards.listForBody, { waterBodyId }))[0]?.freshness;
      const before = await freshness();
      expect(before).not.toBe('fresh');
      await say(author, verdict);
      expect(await pin()).toMatchObject({ lastConfirmedAt: seen, goneCount: 0, status: 'active' });
      await say(await seedUser(t, 'visitor'), verdict);
      expect(await pin()).toMatchObject({
        lastConfirmedAt: seen,
        goneCount: 1,
        status: 'active',
        decayMultiplier: 1.4,
      });
      expect(await freshness()).toBe(before);
      // Two independent answers still take it off the map, exactly as before.
      await say(await seedUser(t, 'second'), verdict);
      expect((await pin()).status).toBe('archived');
    },
  );

  test('says whose the later sightings are, on the list as on the page', async () => {
    inMidwinter();
    const { t, author, hazardId, waterBodyId } = await setup();
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        firstReportedAt: now - 96 * HOUR,
        lastConfirmedAt: now - 96 * HOUR,
      }),
    );
    const other = await seedUser(t, 'other');
    const say = (who: { as: typeof author.as }, verdict: Said, observedAt = now) =>
      who.as.mutation(api.hazardConfirmations.confirm, { hazardId, verdict, observedAt, ...VIA });
    // Both read it off the one rule, so neither can say what the other doesn't.
    const same = async () => {
      const [row] = await author.as.query(api.hazards.listForBody, { waterBodyId });
      const page = await author.as.query(api.hazards.get, { hazardId });
      const whose = (h: typeof row | typeof page) => [h?.seenAgainByReporter, h?.seenByAnother];
      expect(whose(row)).toEqual(whose(page));
      return whose(page);
    };
    expect(await same()).toEqual([undefined, undefined]);
    await say(author, 'still_there', now - 2 * HOUR);
    expect(await same()).toEqual([true, undefined]);
    // “It's healing” counts for nobody, and it is still somebody else having looked.
    await say(other, 'healing_unsafe', now - HOUR);
    expect(await same()).toEqual([undefined, 'last']);
    // Gone, they say now. They saw it an hour ago all the same.
    await say(other, 'fully_healed');
    expect(await same()).toEqual([undefined, 'last']);
    await say(author, 'still_there');
    expect(await same()).toEqual([true, 'before']);
    // Somebody stands behind it: the count says so.
    await say(other, 'still_there');
    expect(await same()).toEqual([undefined, undefined]);
  });

  test('gives a date that nobody’s answer holds any more to nobody', async () => {
    const { t, author, hazardId } = await setup();
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        firstReportedAt: now - 24 * HOUR,
        lastConfirmedAt: now - 24 * HOUR,
      }),
    );
    await author.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: now,
      ...VIA,
    });
    const whose = async () =>
      (await author.as.query(api.hazards.get, { hazardId }))?.seenAgainByReporter;
    expect(await whose()).toBe(true);
    // Somebody's “gone” from before those left the clock alone had refreshed it (D518).
    await t.run((ctx) => ctx.db.patch(hazardId, { lastConfirmedAt: now + HOUR }));
    expect(await whose()).toBeUndefined();
  });

  test('counts a sighting from earlier the day it’s dated, with nothing newer on the clock', async () => {
    const { t, author, hazardId } = await setup();
    const other = await seedUser(t, 'other');
    const first = (await t.run((ctx) => ctx.db.get(hazardId)))?.firstReportedAt ?? 0;
    const say = (verdict: Said, observedAt: number) =>
      other.as.mutation(api.hazardConfirmations.confirm, { hazardId, verdict, observedAt, ...VIA });
    const shown = () => author.as.query(api.hazards.get, { hazardId });
    // Only ever said to be gone: nobody else has seen it, and nothing here says what they said.
    await say('fully_healed', first - 2 * HOUR);
    expect(await shown()).not.toHaveProperty('seenByAnother');
    await say('still_there', first - HOUR);
    await say('fully_healed', first);
    const page = await shown();
    expect(page).toMatchObject({ lastConfirmedAt: first, seenByAnother: 'before' });
    expect(page).not.toHaveProperty('seenAgainByReporter');
  });

  test('and once a pin is folded into it, by whose pin that was', async () => {
    inMidwinter();
    const { t, author, hazardId, waterBodyId } = await setup();
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        firstReportedAt: now - 96 * HOUR,
        lastConfirmedAt: now - 96 * HOUR,
      }),
    );
    const said = async () =>
      (await author.as.query(api.hazards.get, { hazardId }))?.seenAgainByReporter;
    // Their own second pin moves what the page dates it by, though the row's own clock hasn't moved.
    await foldTogether(t, hazardId, await seedHazard(author, waterBodyId));
    expect(await said()).toBe(true);
    await foldTogether(t, hazardId, await seedHazard(await seedUser(t, 'other'), waterBodyId));
    expect(await said()).toBeUndefined();
  });

  test('one who saw it and then says it’s gone doesn’t take their own sighting back', async () => {
    const { say, other, pin, seen, now, t, author, hazardId } = await aged();
    await say(other, 'fully_healed');
    expect(await pin()).toMatchObject({ lastConfirmedAt: seen, confirmCount: 0, goneCount: 1 });
    // Said again, a different way: the sighting is still there under it.
    await say(other, 'never_existed');
    expect((await pin()).lastConfirmedAt).toBe(seen);
    // What it was before is the clock's, not the drawer's.
    const [shown] = await author.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(shown).toMatchObject({ verdict: 'never_existed' });
    expect(shown).not.toHaveProperty('stillThereAt');
    const [anonymous] = await t.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(anonymous).not.toHaveProperty('stillThereAt');
    // Seen again: a sighting now, like any other.
    await say(other, 'healing_unsafe', now);
    expect((await pin()).lastConfirmedAt).toBe(now);
  });

  test('a "still there" sent up late counts for the clock under the newer "gone"', async () => {
    const { t, say, pin, now } = await aged();
    const visitor = await seedUser(t, 'visitor');
    await say(visitor, 'fully_healed', now - HOUR);
    await say(visitor, 'still_there', now - 10 * HOUR);
    expect(await pin()).toMatchObject({ lastConfirmedAt: now - 10 * HOUR, goneCount: 1 });
    // One about an earlier look still takes nothing away.
    await say(visitor, 'healing_unsafe', now - 30 * HOUR);
    expect((await pin()).lastConfirmedAt).toBe(now - 10 * HOUR);
  });

  test('a vote from before both were kept never sets the warning back', async () => {
    const { say, other, pin, seen, t } = await aged();
    await say(other, 'fully_healed');
    // As the old code left it: the answer replaced, the sighting under it gone.
    await t.run(async (ctx) => {
      for (const vote of await ctx.db.query('hazardConfirmations').collect())
        await ctx.db.patch(vote._id, { stillThereAt: undefined });
    });
    await say(await seedUser(t, 'visitor'), 'never_existed');
    expect((await pin()).lastConfirmedAt).toBe(seen);
  });
});

describe('the author cannot move their own hazard', () => {
  // One person must not be able to both plant a pin and promote it into a warning for everyone else
  // on that ice (D54).
  test('their confirm refreshes the clock but does not count', async () => {
    const { t, author, hazardId } = await setup();
    await t.run((ctx) =>
      ctx.db.patch(hazardId, { lastConfirmedAt: Date.now() - 100 * 60 * 60 * 1000 }),
    );

    await author.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.confirmCount).toBe(0);
    expect(hazard?.lastConfirmedAt).toBeGreaterThan(Date.now() - 60_000);
  });

  test('cannot self-archive their own hazard', async () => {
    const { t, author, hazardId } = await setup();
    for (let i = 0; i < 5; i++) {
      await author.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'fully_healed',
        ...VIA,
      });
    }
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 0,
      status: 'active',
    });
  });
});

describe('re-confirmation within the window', () => {
  // Otherwise a skater doing laps could archive a hazard single-handedly by tapping twice.
  test('replaces the vote instead of stacking it', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });

    const votes = await t.run((ctx) => ctx.db.query('hazardConfirmations').collect());
    expect(votes).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      goneCount: 1,
      status: 'active',
    });
  });

  test('unwinds the prior verdict when a skater changes their mind', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.goneCount).toBe(0); // the healed vote was withdrawn
    expect(hazard?.confirmCount).toBe(1);
  });
});

describe('gating', () => {
  test('requires authentication', async () => {
    const { t, hazardId } = await setup();
    await expect(
      t.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'still_there',
        ...VIA,
      }),
    ).rejects.toThrow(/Not authenticated/);
  });

  test('rejects minors — a confirmation moves public safety content', async () => {
    const { t, hazardId } = await setup();
    const minor = await seedUser(t, 'minor', Date.UTC(2015, 0, 1));
    await expect(
      minor.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'still_there',
        ...VIA,
      }),
    ).rejects.toThrow(/under 18/);
  });

  test('refuses to confirm a moderator-hidden hazard', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');
    await t.run((ctx) => ctx.db.patch(hazardId, { moderationStatus: 'hidden' }));

    await expect(
      skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'still_there',
        ...VIA,
      }),
    ).rejects.toThrow(/not found/i);
  });

  // A device with a fast clock (or a client trying to freeze a pin as permanently fresh) must not be
  // able to push lastConfirmedAt into the future.
  test('clamps a future observedAt to now', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');
    const wayAhead = Date.now() + 10 * 24 * 60 * 60 * 1000;

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: wayAhead,
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.lastConfirmedAt).toBeLessThan(wayAhead);
  });

  test('honors an offline observedAt from earlier in the day', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');
    // The hazard was first reported yesterday; the skater observed it this morning while offline and
    // is only flushing now. `observedAt` must stamp the morning, not the flush.
    const firstReportedAt = Date.now() - 24 * 60 * 60 * 1000;
    await t.run((ctx) =>
      ctx.db.patch(hazardId, { firstReportedAt, lastConfirmedAt: firstReportedAt }),
    );
    const earlier = Date.now() - 3 * 60 * 60 * 1000;

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: earlier,
      ...VIA,
    });

    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ lastConfirmedAt: earlier });
  });

  test('what someone saw earlier never replaces their own newer answer', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');
    const now = Date.now();
    const say = (verdict: 'still_there' | 'fully_healed', observedAt: number) =>
      skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict,
        observedAt,
        ...VIA,
      });
    const held = async () =>
      (await t.run((ctx) => ctx.db.query('hazardConfirmations').collect())).map((v) => [
        v.verdict,
        v.createdAt,
      ]);
    await say('still_there', now - 1_000);
    // Thursday's skate, written up on Saturday.
    await say('fully_healed', now - 2 * 24 * 60 * 60 * 1000);
    expect(await held()).toEqual([['still_there', now - 1_000]]);
    await say('fully_healed', now);
    expect(await held()).toEqual([['fully_healed', now]]);
  });

  test('a late offline confirmation never ages a hazard a newer online vote already refreshed', async () => {
    const { t, hazardId } = await setup();
    const online = await seedUser(t, 'online');
    const offline = await seedUser(t, 'offline');
    aMinuteLater();
    const now = Date.now();

    // Online skater confirms it "still here" at 10:00, refreshing the clock.
    await online.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: now,
      ...VIA,
    });
    // A different skater's 06:00 observation flushes at 10:05. It must not drag the clock backward and
    // fade a pin that was verified minutes ago.
    await offline.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: now - 4 * 60 * 60 * 1000,
      ...VIA,
    });

    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ lastConfirmedAt: now });
  });
});

describe('side effects', () => {
  test('records a boost-only point event for the reputation signal (D50)', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });

    const events = await t.run((ctx) => ctx.db.query('pointEvents').collect());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ reason: 'hazard_confirmed', delta: 1, userId: skater.id });
  });

  test('lists confirmations newest-first for the detail drawer', async () => {
    const { t, hazardId } = await setup();
    const a = await seedUser(t, 'a');
    const b = await seedUser(t, 'b');
    await a.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      observedAt: Date.now() - 60_000,
      ...VIA,
    });
    await b.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'healing_unsafe',
      ...VIA,
    });

    const votes = await a.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(votes.map((v) => v.verdict)).toEqual(['healing_unsafe', 'still_there']);
  });
});

/**
 * D64 — the passage-marker inversion, end to end through the mutation. The unit rules are property-
 * tested in core; these are the ones that only exist once a real vote row hits a real hazard.
 */
describe('suggested crossings (D64)', () => {
  test('one "ridge closed" vote shows as disputed instead of changing nothing', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await seedHazard(author, waterBodyId, 'ridge_crossing');
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    // Closing still takes two — removing on one vote would let any single skater delete a
    // contribution — but the first vote is no longer invisible to the next person standing there.
    expect(hazard?.healingState).toBe('disputed');
    expect(hazard?.status).toBe('active');
  });

  test('the same vote on a danger stays silent — discounting a live warning is the unsafe direction', async () => {
    const { t, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });

    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.healingState).toBe('none');
  });

  test('a crossing stays provisional on one confirmation, where a hazard would not', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const crossingId = await seedHazard(author, waterBodyId, 'ridge_crossing');
    const hazardId = await seedHazard(author, waterBodyId, 'open_water');
    const skater = await seedUser(t, 'skater');

    for (const id of [crossingId, hazardId]) {
      await skater.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: id,
        verdict: 'still_there',
        ...VIA,
      });
    }

    const views = await skater.as.query(api.hazards.listForBody, { waterBodyId });
    const crossing = views.find((v) => v._id === crossingId);
    const hazard = views.find((v) => v._id === hazardId);
    expect(crossing?.provisional).toBe(true); // needs two
    expect(hazard?.provisional).toBe(false); // needs one
  });

  test('expires off the map after its own window, while a hazard of the same age still draws', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const crossingId = await seedHazard(author, waterBodyId, 'ridge_crossing');
    const hazardId = await seedHazard(author, waterBodyId, 'open_water');
    const longAgo = Date.now() - 100 * 60 * 60 * 1000; // past 72h either way
    await t.run(async (ctx) => {
      await ctx.db.patch(crossingId, { lastConfirmedAt: longAgo });
      await ctx.db.patch(hazardId, { lastConfirmedAt: longAgo });
    });

    const views = await t.query(api.hazards.listForBody, { waterBodyId });
    // The crossing is gone from the layer the map, the list and the on-ice evaluator all read; the
    // danger is still there, stale, behind "show older" — which is the whole asymmetry.
    expect(views.map((v) => v._id)).toEqual([hazardId]);

    // Hidden, not deleted: a permalink still resolves and can say why it aged out.
    const permalink = await t.query(api.hazards.get, { hazardId: crossingId });
    expect(permalink?.expired).toBe(true);
  });

  test('a confirmation brings an expiring crossing back', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const crossingId = await seedHazard(author, waterBodyId, 'ridge_crossing');
    await t.run((ctx) =>
      ctx.db.patch(crossingId, { lastConfirmedAt: Date.now() - 100 * 60 * 60 * 1000 }),
    );
    const skater = await seedUser(t, 'skater');

    await skater.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: crossingId,
      verdict: 'still_there',
      ...VIA,
    });

    const views = await t.query(api.hazards.listForBody, { waterBodyId });
    expect(views.map((v) => v._id)).toEqual([crossingId]);
  });
});

/** D65 — the verdict for "this pin was never real", and what it tells a moderator. */
describe('never_existed (D65)', () => {
  test('two of them archive the pin and file one moderation flag', async () => {
    const { t, hazardId } = await setup();
    const a = await seedUser(t, 'a');
    const b = await seedUser(t, 'b');

    await a.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'never_existed',
      ...VIA,
    });
    // One vote is not a pattern, and not a removal.
    expect((await t.run((ctx) => ctx.db.query('contentFlags').collect())).length).toBe(0);
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.status).toBe('active');

    await b.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'never_existed',
      ...VIA,
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.status).toBe('archived'); // never a hard delete (D15)
    const flags = await t.run((ctx) => ctx.db.query('contentFlags').collect());
    expect(flags).toHaveLength(1);
    expect(flags[0]?.targetType).toBe('hazard');
    expect(flags[0]?.reason).toBe('unsafe_false_report');
  });

  test('pools with fully_healed — two people agreeing nothing is there is two votes', async () => {
    const { t, hazardId } = await setup();
    const a = await seedUser(t, 'a');
    const b = await seedUser(t, 'b');

    await a.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    await b.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'never_existed',
      ...VIA,
    });

    const archived = await t.run((ctx) => ctx.db.get(hazardId));
    expect(archived?.status).toBe('archived');
    // The vote that archived it records when it left the lake, once: a later vote never moves it.
    expect(archived?.leftLakeAt).toEqual(expect.any(Number));
    const c = await seedUser(t, 'c');
    await c.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'fully_healed',
      ...VIA,
    });
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.leftLakeAt).toBe(archived?.leftLakeAt);
    // …but only one of them is a claim about the report, and a mixed pair is not the pattern the
    // flag exists to surface.
    expect((await t.run((ctx) => ctx.db.query('contentFlags').collect())).length).toBe(0);
  });

  test('one skater voting twice reaches neither the archive nor the flag', async () => {
    const { t, hazardId } = await setup();
    const a = await seedUser(t, 'a');

    await a.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'never_existed',
      ...VIA,
    });
    await a.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'never_existed',
      ...VIA,
    });

    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.status).toBe('active');
    expect((await t.run((ctx) => ctx.db.query('contentFlags').collect())).length).toBe(0);
  });
});

/** D65 — a confirmation names the person, unless they asked not to be findable. */
describe('named confirmers (D65)', () => {
  test('names a public confirmer and counts a private one without naming them', async () => {
    const { t, hazardId } = await setup();
    const open = await seedUser(t, 'open');
    const shy = await seedUser(t, 'shy');
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query('profiles')
        .filter((q) => q.eq(q.field('clerkUserId'), 'shy'))
        .unique();
      if (profile) await ctx.db.patch(profile._id, { profileVisibility: 'private' });
    });

    for (const who of [open, shy]) {
      await who.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'still_there',
        ...VIA,
      });
    }

    const rows = await t
      .withIdentity({ subject: 'reader' })
      .query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(rows).toHaveLength(2);
    const named = rows.filter((r) => r.displayName !== undefined);
    expect(named).toHaveLength(1);
    expect(named[0]?.displayName).toBe('open');
  });

  /**
   * The author's own vote is real — it refreshed the clock and a moderator should see it — but it is
   * *not* a confirmation: `confirmCount` excludes it by construction (D54). A client that names every
   * `still_there` voter would otherwise print more names than the count above them, and print the
   * reporter as their own corroborator one line under "reported by" them.
   */
  test('flags the author’s own vote so the drawer can leave them out of the confirmers', async () => {
    const { t, author, hazardId } = await setup();
    const skater = await seedUser(t, 'skater');

    for (const who of [author, skater]) {
      await who.as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict: 'still_there',
        ...VIA,
      });
    }

    const rows = await t
      .withIdentity({ subject: 'reader' })
      .query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(rows.filter((r) => r.isAuthor)).toHaveLength(1);
    expect(rows.find((r) => r.isAuthor)?.displayName).toBe('author');

    // What the drawer actually renders from: never more names than the count they sit under.
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    const confirmerNames = rows
      .filter((r) => r.verdict === 'still_there' && !r.isAuthor && r.displayName !== undefined)
      .map((r) => r.displayName);
    expect(hazard?.confirmCount).toBe(1);
    expect(confirmerNames).toEqual(['skater']);
    expect(confirmerNames.length).toBeLessThanOrEqual(hazard?.confirmCount ?? 0);
  });
});

/**
 * Corroboration credit reads the **cluster**, not the row (A05c / D80, §2.2).
 *
 * Two pins folded into one split this gate otherwise: a ridge drawn by two people and confirmed by a
 * third clears the bar on neither pin alone. Everyone who *drew* it is credited, since drawing it is no
 * weaker than a confirm tap.
 */
describe('corroboration credit across a cluster', () => {
  const eastOf = (meters: number) => ({
    type: 'Point' as const,
    coordinates: [0.5 + meters / 111_320, 0.5],
  });

  async function clusteredPair() {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await seedHazard(alex, waterBodyId);
    const second = await sam.as.mutation(api.hazards.create, {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: eastOf(30),
      radiusMeters: 40,
    });
    await foldTogether(t, first, second);
    return { t, alex, sam, waterBodyId, first, second };
  }

  const creditsFor = (t: ReturnType<typeof harness>, userId: Id<'profiles'>) =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query('pointEvents')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect()
      ).filter((e) => e.reason === 'hazard_corroborated'),
    );

  test('credits every reporter in the cluster, on a bar no single pin reached', async () => {
    const { t, alex, sam, first } = await clusteredPair();
    const kim = await seedUser(t, 'kim');

    await kim.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: first,
      verdict: 'still_there',
      ...VIA,
    });

    // One confirm tap, and the row it landed on has a `confirmCount` of 1 — below the bar of 2. What
    // clears the bar is the cluster: kim confirmed, and sam drew the same ridge.
    expect(await t.run(async (ctx) => (await ctx.db.get(first))?.confirmCount)).toBe(1);
    expect(await creditsFor(t, alex.id)).toHaveLength(1);
    // Sam is credited too, and for *their own* pin — the award is keyed per row, so it can never be
    // farmed by drawing the same ridge twice.
    const samCredits = await creditsFor(t, sam.id);
    expect(samCredits).toHaveLength(1);
    expect(samCredits[0]?.refId).not.toBe(first);
  });

  // Reputation is paid for *sightings*, not for pins. One skater who marks the same ridge twice
  // authored two members of one cluster, and awarding per row would hand them the credit twice for one
  // observation — which feeds the D50 trust class, so it is reputation inflation with a visible ring
  // on the end of it.
  test('pays one reporter once, however many of the cluster’s pins are theirs', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const waterBodyId = await seedBody(t);
    const first = await seedHazard(alex, waterBodyId);
    // Alex again, 30 m east: same ridge, second pin, one person.
    const second = await alex.as.mutation(api.hazards.create, {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: eastOf(30),
      radiusMeters: 40,
    });
    await foldTogether(t, first, second);
    for (const who of ['kim', 'dana']) {
      const peer = await seedUser(t, who);
      await peer.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: first,
        verdict: 'still_there',
        ...VIA,
      });
    }

    // Two peers cleared the bar for the cluster, and alex is credited for the ridge — once.
    expect(await creditsFor(t, alex.id)).toHaveLength(1);
  });

  // The other half of the same rule: two *different* people drawing the ridge is two independent
  // sightings, and paying both is the entire reason a cluster is better evidence than a pin.
  test('still pays two different reporters, because that is two sightings', async () => {
    const { t, alex, sam, first } = await clusteredPair();
    const kim = await seedUser(t, 'kim');
    await kim.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: first,
      verdict: 'still_there',
      ...VIA,
    });
    expect(await creditsFor(t, alex.id)).toHaveLength(1);
    expect(await creditsFor(t, sam.id)).toHaveLength(1);
  });

  test('never awards twice, however many more confirmations arrive', async () => {
    const { t, alex, first } = await clusteredPair();
    for (const who of ['kim', 'dana', 'reese']) {
      const user = await seedUser(t, who);
      await user.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: first,
        verdict: 'still_there',
        ...VIA,
      });
    }
    expect(await creditsFor(t, alex.id)).toHaveLength(1);
  });

  test('a lone pin still needs its own two confirmations, exactly as before A05c', async () => {
    const { t, author, hazardId } = await setup();
    const kim = await seedUser(t, 'kim');
    await kim.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    // One witness, no cluster to borrow a second from.
    expect(await creditsFor(t, author.id)).toHaveLength(0);

    const dana = await seedUser(t, 'dana');
    await dana.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      ...VIA,
    });
    expect(await creditsFor(t, author.id)).toHaveLength(1);
  });
});
