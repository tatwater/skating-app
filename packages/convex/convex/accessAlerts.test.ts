/**
 * Access alerts (A06d Workstream 3 / D73).
 *
 * Two properties carry this module and both are about what it refuses to inherit from hazards: the
 * decay is weather-blind (a locked gate does not thaw), and a moderator's pin is exempt from an expiry
 * sweep that structurally cannot see it.
 */

import {
  ACCESS_ALERT_STATUSES,
  ACCESS_ALERT_TTL_MS,
  ACCESS_NOTE_NEEDED,
  ACCESS_REPORT_REASONS,
  currentSeason,
  partOfDay,
  seasonEndMs,
  seasonOf,
} from '@skating/core';
import type { FunctionArgs } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ALERT_ALREADY_PINNED, ALERT_NOT_PINNED } from './accessAlerts';
import { MAX_ACCESS_ROWS_PER_BODY } from './lib/accessLimits';
import { OWN_CONTENT_REFUSAL } from './lib/ownContent';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedBody(t: ReturnType<typeof convexTest>): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Test Lake',
      searchText: 'Test Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
      externalId: 'way/1',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-72.01, 43.99],
            [-71.99, 43.99],
            [-71.99, 44.01],
            [-72.01, 44.01],
            [-72.01, 43.99],
          ],
        ],
      },
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44, lng: -72 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  ) as Promise<Id<'waterBodies'>>;
}

async function seedPutIn(t: ReturnType<typeof convexTest>, waterBodyId: Id<'waterBodies'>) {
  return t.run((ctx) =>
    ctx.db.insert('putIns', {
      waterBodyId,
      coord: { lat: 44.01, lng: -72 },
      source: 'osm' as const,
      status: 'visible' as const,
      createdAt: Date.now(),
    }),
  ) as Promise<Id<'putIns'>>;
}

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
  dateOfBirth = Date.UTC(1990, 0, 1),
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth,
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function setup() {
  const t = convexTest(schema, modules);
  const waterBodyId = await seedBody(t);
  const putInId = await seedPutIn(t, waterBodyId);
  const author = await seedUser(t, 'author');
  return { t, waterBodyId, putInId, author };
}

const ALERT = { targetType: 'put_in' as const, reason: 'gate_locked' as const };

describe('accessAlerts.create', () => {
  test('files an alert against the put-in and denormalizes its body', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      note: 'Chain across the road at the town line',
    });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.waterBodyId).toBe(waterBodyId);
    expect(row?.status).toBe('active');
    expect(row?.season).toBe(seasonOf(row?.createdAt ?? 0));
    expect(row?.expiresAt).toBe(
      Math.min((row?.createdAt ?? 0) + ACCESS_ALERT_TTL_MS, seasonEndMs(row?.season ?? 0)),
    );
  });

  test('a condition rides the same row with its Report as provenance, and never blocks the launch (A10 / D197)', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const reportId = await t.run((ctx) =>
      ctx.db.insert('reports', {
        authorId: author.id,
        waterBodyId,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: Date.now() - 3_600_000,
        reportTime: Date.now(),
        source: 'native',
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        hazardIdsCreated: [],
        moderationStatus: 'visible',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    const id = await author.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in',
      putInId,
      reason: 'plank_needed',
      reportId,
      idempotencyKey: 'flush-1',
    });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({ reason: 'plank_needed', reportId, idempotencyKey: 'flush-1' });

    // Live and listed beside the launch — but the launch is not blocked by a plank.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(access.alerts.map((a) => a.reason)).toEqual(['plank_needed']);
    expect(access.blockedIds).toEqual([]);
    await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const blocked = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(blocked.blockedIds).toEqual([putInId]);

    // A replayed flush returns the row it already filed; another author's replay is refused.
    const again = await author.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in',
      putInId,
      reason: 'plank_needed',
      idempotencyKey: 'flush-1',
    });
    expect(again).toBe(id);
    const other = await seedUser(t, 'other');
    await expect(
      other.as.mutation(api.accessAlerts.create, {
        targetType: 'put_in',
        putInId,
        reason: 'plank_needed',
        idempotencyKey: 'flush-1',
      }),
    ).rejects.toThrow(/Idempotency key/);
    // Provenance has to be the author's own Report, on this body.
    await expect(
      other.as.mutation(api.accessAlerts.create, {
        targetType: 'put_in',
        putInId,
        reason: 'icy_lot',
        reportId,
      }),
    ).rejects.toThrow(/Not your report/);
  });

  test('one that says nothing by itself is refused without its note (D620)', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const say = (reason: 'other' | 'other_condition' | 'gate_locked', note?: string) =>
      author.as.mutation(api.accessAlerts.create, {
        targetType: 'put_in',
        putInId,
        reason,
        ...(note !== undefined ? { note } : {}),
      });
    await expect(say('other')).rejects.toThrow(ACCESS_NOTE_NEEDED);
    await expect(say('other', '  ')).rejects.toThrow(ACCESS_NOTE_NEEDED);
    await expect(say('other_condition')).rejects.toThrow(ACCESS_NOTE_NEEDED);
    expect(await t.run((ctx) => ctx.db.query('accessAlerts').collect())).toEqual([]);

    // Where to park is no reason to send anybody to another launch; a problem is.
    await say('other_condition', ' Park on the left. ');
    const noted = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(noted.alerts).toMatchObject([{ reason: 'other_condition', note: 'Park on the left.' }]);
    expect(noted.blockedIds).toEqual([]);
    await say('other', 'A tree is down across the ramp.');
    const blocked = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(blocked.blockedIds).toEqual([putInId]);
  });

  test('minors are read-only here, as everywhere else that moves public content', async () => {
    const { t, putInId } = await setup();
    const minor = await seedUser(t, 'kid', 'member', Date.now() - 15 * 365 * DAY_MS);
    await expect(minor.as.mutation(api.accessAlerts.create, { ...ALERT, putInId })).rejects.toThrow(
      /under 18/,
    );
  });

  test('a future observation is clamped rather than trusted', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      observedAt: Date.now() + 30 * DAY_MS,
    });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.createdAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test('refuses a target that does not exist or has been hidden', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    await t.run((ctx) => ctx.db.patch(putInId, { status: 'hidden' as const }));
    await expect(
      author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId }),
    ).rejects.toThrow(/Put-in not found/);
    expect(waterBodyId).toBeDefined();
  });

  /** A lot with no body would file an alert nothing could ever read. */
  test('refuses a parking alert on a lot associated with no body', async () => {
    const { t, author } = await setup();
    const parkingAreaId = await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 44.02, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        createdAt: Date.now(),
      }),
    );
    await expect(
      author.as.mutation(api.accessAlerts.create, {
        targetType: 'parking_area',
        parkingAreaId,
        reason: 'not_plowed',
      }),
    ).rejects.toThrow(/not associated/);
  });
});

describe('accessAlerts.vote', () => {
  test('a confirmation resets the clock from the observation', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 15, 12) });
    try {
      const { t, putInId, author } = await setup();
      const voter = await seedUser(t, 'voter-1');
      const createdAt = Date.now() + 1_000;
      vi.setSystemTime(createdAt);
      const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
      const before = await t.run((ctx) => ctx.db.get(id));
      const observedAt = createdAt + 60_000;
      vi.setSystemTime(observedAt + 60_000); // arrived after the observation
      await voter.as.mutation(api.accessAlerts.vote, {
        accessAlertId: id,
        verdict: 'still_blocked',
        observedAt,
      });

      const after = await t.run((ctx) => ctx.db.get(id));
      expect(after?.confirmCount).toBe(1);
      expect(after?.lastConfirmedAt).toBe(observedAt);
      expect(after?.expiresAt).toBe((before?.expiresAt ?? 0) + 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  test('two denials resolve it; one does not', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });

    const first = await seedUser(t, 'voter-1');
    await first.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'open' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('active');

    const second = await seedUser(t, 'voter-2');
    await second.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'open' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('resolved');
  });

  /** The offline-replay property: one row per user per alert, counts derived not incremented. */
  test('the same skater voting twice counts once, and a replay is idempotent', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const voter = await seedUser(t, 'voter-1');

    await voter.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'still_blocked' });
    await voter.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'still_blocked' });

    expect((await t.run((ctx) => ctx.db.get(id)))?.confirmCount).toBe(1);
    expect(await t.run((ctx) => ctx.db.query('accessAlertVotes').collect())).toHaveLength(1);
  });

  test('changing your mind moves the counts both ways', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const a = await seedUser(t, 'voter-a');
    const b = await seedUser(t, 'voter-b');

    await a.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'open' });
    await b.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'open' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('resolved');

    await a.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'still_blocked' });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(after?.status).toBe('active');
    expect(after?.denyCount).toBe(1);
  });

  test('a retracted alert is closed to votes', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await author.as.mutation(api.accessAlerts.retract, { accessAlertId: id });
    const voter = await seedUser(t, 'voter-1');
    await expect(
      voter.as.mutation(api.accessAlerts.vote, { accessAlertId: id, verdict: 'still_blocked' }),
    ).rejects.toThrow(/no longer open to votes/);
  });
});

describe('accessAlerts.retract (D65 applied to access)', () => {
  test('the author can withdraw their own claim', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await author.as.mutation(api.accessAlerts.retract, { accessAlertId: id });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('retracted');
  });

  test('a stranger cannot, and a moderator can — with an audit row', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });

    const stranger = await seedUser(t, 'stranger');
    await expect(
      stranger.as.mutation(api.accessAlerts.retract, { accessAlertId: id }),
    ).rejects.toThrow(/Only the author or a moderator/);

    const mod = await seedUser(t, 'mod', 'moderator');
    await mod.as.mutation(api.accessAlerts.retract, { accessAlertId: id, reason: 'Wrong lake' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('retracted');
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions.map((a) => a.action)).toContain('retract_access_alert');
  });

  /** Retraction is never a delete: the row is what makes a pattern of bad claims visible. */
  test('the row survives retraction', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await author.as.mutation(api.accessAlerts.retract, { accessAlertId: id });
    expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull();
  });
});

describe('accessAlerts.setOfficial — the founder exemption', () => {
  test('a member cannot pin', async () => {
    const { putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await expect(
      author.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: id,
        official: true,
        reason: 'x',
      }),
    ).rejects.toThrow();
  });

  test('a moderator cannot pin or release their own alert; another moderator can (D269)', async () => {
    const { t, putInId } = await setup();
    const mod = await seedUser(t, 'own-mod', 'moderator');
    const other = await seedUser(t, 'other-mod', 'moderator');
    const id = await mod.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const pin = (who: typeof mod, official: boolean) =>
      who.as.mutation(api.accessAlerts.setOfficial, { accessAlertId: id, official, reason: 'x' });
    await expect(pin(mod, true)).rejects.toThrow(OWN_CONTENT_REFUSAL);
    await pin(other, true);
    await expect(pin(mod, false)).rejects.toThrow(OWN_CONTENT_REFUSAL);
  });

  test('a pin of a pinned alert, or a release of one that isn’t pinned, changes nothing: refused, nothing written', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const mod = await seedUser(t, 'mod', 'moderator');
    const rows = async () =>
      (await t.run((ctx) => ctx.db.query('moderationActions').collect())).length;
    const pin = (official: boolean) =>
      mod.as.mutation(api.accessAlerts.setOfficial, { accessAlertId: id, official, reason: 'x' });
    await expect(pin(false)).rejects.toThrow(ALERT_NOT_PINNED);
    await pin(true);
    const before = await rows();
    await expect(pin(true)).rejects.toThrow(ALERT_ALREADY_PINNED);
    expect(await rows()).toBe(before);
  });

  test('pinning clears the expiry entirely, and audits', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const mod = await seedUser(t, 'mod', 'moderator');

    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: id,
      official: true,
      reason: 'State forest road closed indefinitely',
    });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.status).toBe('official');
    expect(row?.expiresAt).toBeUndefined();
    expect(row?.pinnedByUserId).toBeDefined();
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions.map((a) => a.action)).toContain('pin_access_alert');
  });

  test('releasing restarts the clock from now, not from the original assertion', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const mod = await seedUser(t, 'mod', 'moderator');
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: id,
      official: true,
      reason: 'pin',
    });
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: id,
      official: false,
      reason: 'reopened',
    });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.status).toBe('active');
    expect(row?.pinnedByUserId).toBeUndefined();
    // An alert a moderator vouched for until today is not simultaneously thirty days stale.
    expect(row?.expiresAt).toBeGreaterThan(Date.now());
  });

  test('a reason is required, because pinning is the one way a claim outlives its season', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const mod = await seedUser(t, 'mod', 'moderator');
    await expect(
      mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: id,
        official: true,
        reason: '   ',
      }),
    ).rejects.toThrow(/reason is required/);
  });
});

describe('accessAlerts.expireLapsedAlerts', () => {
  test('sweeps a lapsed alert', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await t.run((ctx) => ctx.db.patch(id, { expiresAt: Date.now() - 1 }));

    const result = await t.mutation(internal.accessAlerts.expireLapsedAlerts, {});
    expect(result.expired).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('expired');
  });

  /**
   * The trap this schema was shaped around. Convex indexes on optional fields are not sparse, so an
   * absent `expiresAt` sorts *first* — a bare `lte(now)` range would sweep exactly the rows that are
   * exempt. `official` being a status keeps them in a different prefix entirely.
   */
  test('the sweep structurally cannot reach a pinned alert with no expiry', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const mod = await seedUser(t, 'mod', 'moderator');
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: id,
      official: true,
      reason: 'indefinite',
    });

    const result = await t.mutation(internal.accessAlerts.expireLapsedAlerts, {});
    expect(result.expired).toBe(0);
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('official');
  });

  /** No annual job: every write clamps to `min(TTL, season end)`, so a rollover is just a batch. */
  test('a previous season lapses through the same sweep, counted apart', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const row = await t.run((ctx) => ctx.db.get(id));
    await t.run((ctx) =>
      ctx.db.patch(id, { season: (row?.season ?? 2027) - 1, expiresAt: Date.now() - 1 }),
    );

    const result = await t.mutation(internal.accessAlerts.expireLapsedAlerts, {});
    expect(result.expired).toBe(1);
    expect(result.seasonExpired).toBe(1);
  });
});

describe('accessAlerts.listForBody', () => {
  test('official pins sort first, and dead alerts never appear', async () => {
    const { t, putInId, waterBodyId, author } = await setup();
    const community = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const pinned = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      reason: 'road_closed',
    });
    const retracted = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      reason: 'lot_full',
    });

    const mod = await seedUser(t, 'mod', 'moderator');
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: pinned,
      official: true,
      reason: 'pin',
    });
    await author.as.mutation(api.accessAlerts.retract, { accessAlertId: retracted });

    const alerts = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(alerts.map((a) => a.id)).toEqual([pinned, community]);
    expect(alerts[0]?.official).toBe(true);
  });

  /**
   * The sweep's schedule must never be a visible behavior: an alert past its expiry stops annotating
   * the moment it passes, not the moment the cron next runs.
   */
  test('an alert past its expiry is already gone before the cron reaches it', async () => {
    const { t, putInId, waterBodyId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await t.run((ctx) => ctx.db.patch(id, { expiresAt: Date.now() - 1 }));

    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId })).toEqual([]);
    // …and the row is still `active`, so this is the read being honest rather than the cron being fast.
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('active');
  });
});

describe('the order findings are listed in (D757)', () => {
  test('an answer to one of several seen at the same moment leaves them where they were', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const skater = await seedUser(t, 'skater');
    const observedAt = Date.now() - DAY_MS;
    const ids: Id<'accessAlerts'>[] = [];
    for (const reason of ['gate_locked', 'not_plowed', 'icy_lot'] as const)
      ids.push(
        await author.as.mutation(api.accessAlerts.create, {
          targetType: 'put_in',
          putInId,
          reason,
          observedAt,
        }),
      );
    const order = async () =>
      (await t.query(api.accessAlerts.listForBody, { waterBodyId })).map((alert) => alert.id);
    expect(await order()).toEqual(ids);
    for (const id of [...ids].reverse()) {
      await skater.as.mutation(api.accessAlerts.vote, {
        accessAlertId: id,
        verdict: 'still_blocked',
      });
      expect(await order()).toEqual(ids);
    }
  });
});

describe('an alert on a shared lot (D72 amendment)', () => {
  /**
   * A trailhead serving three ponds is the normal case here, and a gate is locked for everybody who
   * parks there. The alert is filed against **one** body — fanning out a row per body would make one
   * locked gate look like three — so the read has to pull it back through the lot's associations, or
   * two of the three lakes are silently unwarned.
   */
  test('shows on every lake the parking area serves, not just the one it was filed against', async () => {
    const { t, waterBodyId, author } = await setup();
    const second = await seedBody(t);

    const parkingAreaId = await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 44.02, lng: -72 },
        name: 'Trailhead Lot',
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        createdAt: Date.now(),
      }),
    );
    for (const body of [waterBodyId, second]) {
      await t.run((ctx) =>
        ctx.db.insert('parkingAreaBodies', {
          parkingAreaId,
          waterBodyId: body,
          inferred: false,
          createdAt: Date.now(),
        }),
      );
    }

    await author.as.mutation(api.accessAlerts.create, {
      targetType: 'parking_area',
      parkingAreaId,
      reason: 'gate_locked',
    });

    const onFirst = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    const onSecond = await t.query(api.accessAlerts.listForBody, { waterBodyId: second });
    expect(onFirst).toHaveLength(1);
    expect(onSecond).toHaveLength(1);
    expect(onFirst[0]?.id).toBe(onSecond[0]?.id);
  });

  /** Deduped: an alert reachable both directly and through a lot must not render twice. */
  test('an alert reachable by both paths appears once', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const parkingAreaId = await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 44.02, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        createdAt: Date.now(),
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('parkingAreaBodies', {
        parkingAreaId,
        waterBodyId,
        inferred: true,
        createdAt: Date.now(),
      }),
    );
    await author.as.mutation(api.accessAlerts.create, {
      targetType: 'parking_area',
      parkingAreaId,
      reason: 'not_plowed',
    });
    await author.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in',
      putInId,
      reason: 'gate_locked',
    });

    const alerts = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(alerts).toHaveLength(2);
    expect(new Set(alerts.map((a) => a.id)).size).toBe(2);
  });
});

/**
 * Flagging an access alert (A06d correction 8) — and the half that is easy to ship without.
 *
 * Adding `accessAlert` to `FLAG_TARGET_TYPES` makes *filing* work on its own, so the feature looks
 * finished from the reporting side while the moderator queue renders every one of these as
 * "(deleted)" with no author and no note: `resolveFlagTarget`'s switch had no case and fell through
 * to its not-found branch. A flag nobody can read is a flag nobody can action.
 */
describe('a flagged alert is triageable, not a hole in the queue', () => {
  test('the queue resolves the alert to its author and its words', async () => {
    const { t, putInId, author } = await setup();
    const flagger = await seedUser(t, 'flagger');
    const mod = await seedUser(t, 'mod', 'moderator');

    const accessAlertId = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      note: 'Gate is wide open, this is nonsense',
    });
    await flagger.as.mutation(api.contentFlags.flag, {
      targetType: 'accessAlert',
      targetId: accessAlertId,
      reason: 'spam',
    });

    const { priority, standard } = await mod.as.query(api.moderation.listFlags, {});
    const row = [...priority, ...standard].find((f) => f.targetId === accessAlertId);
    expect(row?.target.exists).toBe(true);
    expect(row?.target.summary).toBe('Gate is wide open, this is nonsense');
    expect(row?.target.author?.username).toBe('author');
  });

  /** An alert with no note still has to say what it claims — the reason is the claim. */
  test('an alert with no note falls back to its reason rather than to nothing', async () => {
    const { t, putInId, author } = await setup();
    const flagger = await seedUser(t, 'flagger');
    const mod = await seedUser(t, 'mod', 'moderator');

    const accessAlertId = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await flagger.as.mutation(api.contentFlags.flag, {
      targetType: 'accessAlert',
      targetId: accessAlertId,
      reason: 'spam',
    });

    const { priority, standard } = await mod.as.query(api.moderation.listFlags, {});
    const row = [...priority, ...standard].find((f) => f.targetId === accessAlertId);
    expect(row?.target.summary).toBe('Access alert: gate_locked');
  });

  /**
   * The takedown verb, and why it is retraction rather than a hide.
   *
   * An access alert carries no `moderationStatus` axis, so `setModerationStatus` cannot touch it —
   * which is what made it, briefly, the one flaggable thing in the app a moderator could not act on.
   * `retract` is the right verb anyway: a bogus "gate locked" was never true, which is exactly what
   * D65's verdict says.
   */
  test('a moderator retracts the alert a flag was about', async () => {
    const { t, putInId, author } = await setup();
    const mod = await seedUser(t, 'mod', 'moderator');
    const accessAlertId = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });

    await mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'gate is open' });

    expect((await t.run((ctx) => ctx.db.get(accessAlertId)))?.status).toBe('retracted');
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions.some((a) => a.action === 'retract_access_alert')).toBe(true);
  });
});

/**
 * The PR #43 security finding: **an alert may name exactly one target.**
 *
 * `targetType` selects which id is validated, and the original code persisted the other one
 * unchecked — so a `put_in` alert could smuggle the `parkingAreaId` of a lot on a lake the author has
 * never seen, and `loadLiveAlertsForBody`'s independent `by_parking_area` range would publish it
 * there. A contributor could put "gate locked" on any lake in the corpus, attributed to nothing that
 * lake can name.
 */
describe('an alert names one target, and cannot be made to name two', () => {
  /** A second lake with its own lot — the one an attacker wants their warning to appear on. */
  async function otherLake(t: ReturnType<typeof convexTest>) {
    const waterBodyId = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Innocent Pond',
        searchText: 'Innocent Pond',
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: 'way/2',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-70.01, 41.99],
              [-69.99, 41.99],
              [-69.99, 42.01],
              [-70.01, 42.01],
              [-70.01, 41.99],
            ],
          ],
        },
        bbox: { minLat: 41.99, minLng: -70.01, maxLat: 42.01, maxLng: -69.99 },
        centroid: { lat: 42, lng: -70 },
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'waterBodies'>;
    const parkingAreaId = (await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 42.01, lng: -70 },
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        createdAt: Date.now(),
      }),
    )) as Id<'parkingAreas'>;
    await t.run((ctx) =>
      ctx.db.insert('parkingAreaBodies', {
        parkingAreaId,
        waterBodyId,
        inferred: true,
        createdAt: Date.now(),
      }),
    );
    return { waterBodyId, parkingAreaId };
  }

  test('a put-in alert carrying a foreign lot is refused outright', async () => {
    const { t, putInId, author } = await setup();
    const victim = await otherLake(t);

    await expect(
      author.as.mutation(api.accessAlerts.create, {
        ...ALERT,
        putInId,
        parkingAreaId: victim.parkingAreaId,
      }),
    ).rejects.toThrow(/cannot also name a parking area/);

    // And the lake it was aimed at is untouched — the assertion that matters, since a stored row
    // would have been reachable from there whatever the mutation returned.
    expect(
      await t.query(api.accessAlerts.listForBody, { waterBodyId: victim.waterBodyId }),
    ).toEqual([]);
  });

  test('a parking alert carrying a foreign launch is refused too', async () => {
    const { t, putInId, author } = await setup();
    const victim = await otherLake(t);

    await expect(
      author.as.mutation(api.accessAlerts.create, {
        targetType: 'parking_area',
        parkingAreaId: victim.parkingAreaId,
        putInId,
        reason: 'gate_locked',
      }),
    ).rejects.toThrow(/cannot also name a put-in/);
    expect(await t.run((ctx) => ctx.db.query('accessAlerts').collect())).toEqual([]);
  });

  /** Belt to that braces: even a legitimate alert stores only the field its type names. */
  test('a legitimate put-in alert stores no parking id at all', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.putInId).toBe(putInId);
    expect(row?.parkingAreaId).toBeUndefined();
  });
});

/**
 * The PR #43 cap finding: **the read cap must bound the answer, not the history.**
 *
 * No alert row is ever deleted — expiring flips a status — so a lake accumulates them across seasons.
 * Reading the bare `by_water_body` index took the oldest page and only then filtered for liveness, so
 * two winters of settled rows would hide a locked gate behind them.
 */
describe('a live alert survives a lake full of settled ones', () => {
  test('an active alert is found behind more than a cap of expired rows', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    // Comfortably past MAX_ACCESS_ROWS_PER_BODY (64), all older than the live one.
    await t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('accessAlerts', {
          targetType: 'put_in' as const,
          putInId,
          waterBodyId,
          reason: 'not_plowed' as const,
          kind: 'blocker' as const,
          createdByUserId: (await ctx.db.query('profiles').first())?._id as Id<'profiles'>,
          createdAt: Date.now() - (i + 2) * DAY_MS,
          season: seasonOf(Date.now()),
          status: 'expired' as const,
          confirmCount: 0,
          denyCount: 0,
        });
      }
    });

    const id = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });

    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.map((a) => a.id)).toContain(id);
    expect(live).toHaveLength(1);
  });

  /** The pin's exemption, applied to the read: a busy season must not crowd out a moderator. */
  test('an official pin survives a cap of newer active alerts', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const mod = await seedUser(t, 'mod', 'moderator');
    const pinned = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: pinned,
      official: true,
      reason: 'confirmed with the town',
    });

    await t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('accessAlerts', {
          targetType: 'put_in' as const,
          putInId,
          waterBodyId,
          reason: 'lot_full' as const,
          kind: 'blocker' as const,
          createdByUserId: author.id as Id<'profiles'>,
          createdAt: Date.now() + i,
          season: seasonOf(Date.now()),
          expiresAt: Date.now() + 30 * DAY_MS,
          status: 'active' as const,
          confirmCount: 0,
          denyCount: 0,
        });
      }
    });

    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.map((a) => a.id)).toContain(pinned);
    // And it sorts first, because a moderator's claim outranks a passer-by's.
    expect(live[0]?.id).toBe(pinned);
  });
  test('a live blocker survives a cap of newer conditions, and the launch stays demoted (A10-3 §7.2)', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const gate = await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });

    // The sheet's planks: more than one cap of them, all fresher than the gate.
    await t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('accessAlerts', {
          targetType: 'put_in' as const,
          putInId,
          waterBodyId,
          reason: 'plank_needed' as const,
          kind: 'condition' as const,
          createdByUserId: author.id as Id<'profiles'>,
          createdAt: Date.now() + i,
          season: seasonOf(Date.now()),
          expiresAt: Date.now() + 30 * DAY_MS + i,
          status: 'active' as const,
          confirmCount: 0,
          denyCount: 0,
        });
      }
    });

    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.map((a) => a.id)).toContain(gate);
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(access.blockedIds).toEqual([putInId]);
    // And the conditions are capped on their own, not silently dropped.
    expect(access.alerts.filter((a) => a.reason === 'plank_needed').length).toBeGreaterThan(0);
  });

  test('a pinned condition is still live — a pin is not only for blockers', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const mod = await seedUser(t, 'mod', 'moderator');
    const plank = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      reason: 'plank_needed',
    });
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: plank,
      official: true,
      reason: 'the club keeps one there',
    });
    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.find((a) => a.id === plank)).toMatchObject({ official: true });
    // Pinned or not, a condition never demotes the launch.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(access.blockedIds).toEqual([]);
  });
});

/**
 * The cap must rank by the **same clock the API reports** (PR #43 review, round 2).
 *
 * `createdAt` is an *observation* time, not an insertion time: `create` takes `observedAt` and clamps
 * it to "no later than now", so a row's `createdAt` can sit well before the moment it was written.
 * The offline queue makes that the ordinary case rather than an adversarial one — a skater posts from
 * a lake with no signal and the row lands hours later.
 *
 * Ordering the capped read by the index's implicit `_creationTime` therefore ranked by *when we heard*
 * rather than *when it was seen*, while the returned list sorts by `createdAt`. A flush of stale
 * observations could push the freshest locked-gate warning out of the window entirely.
 */
describe('the cap ranks by observation time, not by when the row landed', () => {
  test('a fresh observation survives a later flush of backdated ones', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const now = Date.now();

    // Seen today, and written first.
    const freshest = await author.as.mutation(api.accessAlerts.create, {
      ...ALERT,
      putInId,
      note: 'Gate went on this morning',
      observedAt: now - 60_000,
    });

    // Then a queue drains: more than a capful of alerts, every one of them *seen* ten days ago and
    // written now. By insertion order these are the newest rows on the lake; by observation they are
    // the stalest thing on it.
    await t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('accessAlerts', {
          targetType: 'put_in' as const,
          putInId,
          waterBodyId,
          reason: 'not_plowed' as const,
          kind: 'blocker' as const,
          createdByUserId: author.id as Id<'profiles'>,
          createdAt: now - 10 * DAY_MS,
          season: seasonOf(now),
          expiresAt: now + 20 * DAY_MS,
          status: 'active' as const,
          confirmCount: 0,
          denyCount: 0,
        });
      }
    });

    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.map((a) => a.id)).toContain(freshest);
    // And it leads, because the list is ordered by observation and this is the newest observation.
    expect(live[0]?.id).toBe(freshest);
  });
});

/**
 * The cap must contain **only rows that can still be live** (PR #43 review, round 3).
 *
 * Scoping the range by `status` removed settled rows, and it does not remove *unswept* ones: expiry
 * is a status flip performed by a cron every six hours in pages of 200, so a row whose `expiresAt`
 * passed an hour ago is still `status: 'active'` and still inside the range. Taking a capful of those
 * and only then applying `accessAlertIsLive` spends the budget on rows that are about to be thrown
 * away — and the row they displace is the worst possible one to lose, because an alert kept current
 * by confirmations has an *old* `createdAt` and a *future* expiry. It sorts last and it is the only
 * live warning on the lake.
 */
describe('an unswept backlog cannot hide a confirmed, still-live warning', () => {
  test('a long closure kept current by confirmations survives a capful of lapsed rows', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const now = Date.now();

    // The one that matters: asserted seven weeks ago, re-confirmed yesterday, so it is live for
    // another month — and its `createdAt` is the oldest on the lake.
    const confirmed = (await t.run((ctx) =>
      ctx.db.insert('accessAlerts', {
        targetType: 'put_in' as const,
        putInId,
        waterBodyId,
        reason: 'road_closed' as const,
        kind: 'blocker' as const,
        note: 'Town has not reopened the gate',
        createdByUserId: author.id as Id<'profiles'>,
        createdAt: now - 50 * DAY_MS,
        season: seasonOf(now),
        expiresAt: now + 29 * DAY_MS,
        lastConfirmedAt: now - DAY_MS,
        status: 'active' as const,
        confirmCount: 3,
        denyCount: 0,
      }),
    )) as Id<'accessAlerts'>;

    // The backlog: lapsed a week ago, newer than the live one by `createdAt`, and still `active`
    // because the sweep has not reached them.
    await t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('accessAlerts', {
          targetType: 'put_in' as const,
          putInId,
          waterBodyId,
          reason: 'lot_full' as const,
          kind: 'blocker' as const,
          createdByUserId: author.id as Id<'profiles'>,
          createdAt: now - 40 * DAY_MS,
          season: seasonOf(now),
          expiresAt: now - 7 * DAY_MS,
          status: 'active' as const,
          confirmCount: 0,
          denyCount: 0,
        });
      }
    });

    const live = await t.query(api.accessAlerts.listForBody, { waterBodyId });
    expect(live.map((a) => a.id)).toContain(confirmed);
    // And it is the only thing on the lake, because everything else lapsed.
    expect(live).toHaveLength(1);
  });
});

/**
 * A lot alert follows the **association**, not the denormalized column (self-review, pre-round-4).
 *
 * `waterBodyId` is stamped at `create` from whichever association came first. `setOfficialParking`
 * can then delete that association — a moderator narrowing a lot to the lakes it really serves — and
 * the row goes on naming a body the lot has nothing to do with. Same failure as the
 * contradictory-target hole, reached from the write side: a "gate locked" warning on a lake nobody
 * parks at that lot for.
 */
describe('a lot alert stops showing on a lake the lot no longer serves', () => {
  test('dropping the association drops the warning with it', async () => {
    const t = convexTest(schema, modules);
    const a = await seedBody(t);
    const b = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Second Lake',
        searchText: 'Second Lake',
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: 'way/9',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-72.01, 44.99],
              [-71.99, 44.99],
              [-71.99, 45.01],
              [-72.01, 45.01],
              [-72.01, 44.99],
            ],
          ],
        },
        bbox: { minLat: 44.99, minLng: -72.01, maxLat: 45.01, maxLng: -71.99 },
        centroid: { lat: 45, lng: -72 },
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'waterBodies'>;

    const mod = await seedUser(t, 'mod', 'moderator');
    const member = await seedUser(t, 'member');
    const parkingAreaId = await mod.as.mutation(api.accessPoints.setOfficialParking, {
      coord: { lat: 44.5, lng: -72 },
      amenities: [],
      waterBodyIds: [a, b],
    });
    const alertId = await member.as.mutation(api.accessAlerts.create, {
      targetType: 'parking_area',
      parkingAreaId,
      reason: 'gate_locked',
    });
    // Filed against the first association, and visible from both lakes — the D72 shared-lot rule.
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId: a })).toHaveLength(1);
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId: b })).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(alertId)))?.waterBodyId).toBe(a);

    // The moderator narrows the lot to the lake it actually serves.
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId,
      coord: { lat: 44.5, lng: -72 },
      amenities: [],
      waterBodyIds: [b],
    });

    // Gone from the lake it no longer serves, still on the one it does — even though the row's own
    // `waterBodyId` still says otherwise.
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId: a })).toEqual([]);
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId: b })).toHaveLength(1);
  });
});

/**
 * The same rule for the other target type, and the honest limit of it.
 *
 * A re-import can move a launch between bodies — `matchAndImportPutIns` patches `waterBodyId` from
 * the OSM coordinate. The alert then names a lake its launch has left. What this guarantees is that
 * **the wrong lake stops being warned**; it does not make the alert appear on the new one, because
 * the read is keyed on the denormalized column and the row is simply unreachable from there.
 *
 * That asymmetry is the right way round — showing nothing beats showing a locked gate to people
 * heading somewhere else — and making it *follow* would need a write-side repair in the import lane
 * (through the `by_put_in` index). Deliberately not built: a mapper moving a slipway across a lake
 * boundary is not a case worth carrying code for, where a moderator narrowing a lot's associations
 * is an ordinary Tuesday.
 */
describe('a put-in alert stops warning the lake its launch left', () => {
  test('the warning leaves with the launch', async () => {
    const { t, waterBodyId, putInId, author } = await setup();
    const elsewhere = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Elsewhere Pond',
        searchText: 'Elsewhere Pond',
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: 'way/8',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-70.01, 41.99],
              [-69.99, 41.99],
              [-69.99, 42.01],
              [-70.01, 42.01],
              [-70.01, 41.99],
            ],
          ],
        },
        bbox: { minLat: 41.99, minLng: -70.01, maxLat: 42.01, maxLng: -69.99 },
        centroid: { lat: 42, lng: -70 },
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'waterBodies'>;

    await author.as.mutation(api.accessAlerts.create, { ...ALERT, putInId });
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId })).toHaveLength(1);

    // The OSM coordinate moved and the join re-attached the launch to a different body.
    await t.run((ctx) => ctx.db.patch(putInId, { waterBodyId: elsewhere }));

    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId })).toEqual([]);
    // Not on the new lake either — see the note above. Asserted so the limit is pinned rather than
    // discovered by somebody who assumed it followed.
    expect(await t.query(api.accessAlerts.listForBody, { waterBodyId: elsewhere })).toEqual([]);
  });
});

/**
 * The shared-lot walk must reach **every** lot the body has, not the first capful (PR #43, round 4).
 *
 * `loadLiveAlertsForBody` finds a lot's alerts by walking the body's associations. That walk was
 * capped at the *render* cap, which is the wrong bound for it: the render cap exists to stop a drawer
 * returning 160 parking markers, while this walk is looking for the handful of lots that have a
 * warning on them. Champlain carries 160 associations today, so on the corpus's biggest lakes every
 * association past the 64th was simply not asked about.
 *
 * The direct read rescues an alert *filed against this body* — but a shared lot's alert is filed
 * against whichever body came first, so on the other lake it is reachable only through this walk.
 */
describe('a shared-lot alert is found however many lots the lake has', () => {
  test('an alert on the hundredth lot still reaches the lake', async () => {
    const { t } = await setup();
    const filedAgainst = await seedBody(t);
    const busy = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Champlain',
        searchText: 'Champlain',
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: 'way/champlain',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-73.01, 44.49],
              [-72.99, 44.49],
              [-72.99, 44.51],
              [-73.01, 44.51],
              [-73.01, 44.49],
            ],
          ],
        },
        bbox: { minLat: 44.49, minLng: -73.01, maxLat: 44.51, maxLng: -72.99 },
        centroid: { lat: 44.5, lng: -73 },
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'waterBodies'>;

    // The lake's own lots, linked first — more than the render cap, as Champlain really has.
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) {
        const parkingAreaId = await ctx.db.insert('parkingAreas', {
          coord: { lat: 44.5, lng: -73 },
          source: 'osm' as const,
          status: 'visible' as const,
          amenities: [],
          externalId: `way/bulk-${i}`,
          createdAt: Date.now(),
        });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId,
          waterBodyId: busy,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });

    // A trailhead lot serving both lakes, associated with the busy one *last* so its link sits well
    // past the cap. Filed against the other lake, so only the walk can find it here.
    const shared = (await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 44.5, lng: -73.004 },
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        externalId: 'way/shared',
        createdAt: Date.now(),
      }),
    )) as Id<'parkingAreas'>;
    await t.run(async (ctx) => {
      await ctx.db.insert('parkingAreaBodies', {
        parkingAreaId: shared,
        waterBodyId: filedAgainst,
        inferred: true,
        createdAt: Date.now(),
      });
      await ctx.db.insert('parkingAreaBodies', {
        parkingAreaId: shared,
        waterBodyId: busy,
        inferred: true,
        createdAt: Date.now(),
      });
    });

    const member = await seedUser(t, 'member');
    const alertId = await member.as.mutation(api.accessAlerts.create, {
      targetType: 'parking_area',
      parkingAreaId: shared,
      reason: 'gate_locked',
    });
    expect((await t.run((ctx) => ctx.db.get(alertId)))?.waterBodyId).toBe(filedAgainst);

    // A gate is locked for everybody who parks there, including the people going to the big lake.
    const onBusy = await t.query(api.accessAlerts.listForBody, { waterBodyId: busy });
    expect(onBusy.map((a) => a.id)).toContain(alertId);
  });
});

describe('accessAlerts.kind (A10-3, PR #75 review)', () => {
  test('create stamps the kind itself — the live reads range on it', async () => {
    const { t, putInId, author } = await setup();
    const id = await author.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in',
      putInId,
      reason: 'plank_needed',
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.kind).toBe('condition');
  });
});

describe('what a report found at its lot (D197)', () => {
  /** A lot on two lakes, `other` the first it was linked to, and a report on the second. */
  async function atSharedLot(over: { showPutIn?: boolean; name?: string } = {}) {
    const base = await setup();
    const { t, waterBodyId, author } = base;
    const other = await seedBody(t);
    const parkingAreaId = await t.run(async (ctx) => {
      const lot = await ctx.db.insert('parkingAreas', {
        coord: { lat: 44.011, lng: -72 },
        ...(over.name === '' ? {} : { name: over.name ?? 'Church lot' }),
        amenities: [],
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      });
      for (const body of [other, waterBodyId]) {
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId: lot,
          waterBodyId: body,
          inferred: false,
          createdAt: Date.now(),
        });
      }
      return lot;
    });
    const reportId = await t.run((ctx) =>
      ctx.db.insert('reports', {
        authorId: author.id,
        waterBodyId,
        point: { lat: 44, lng: -72 },
        skateEndTime: Date.now() - 3_600_000,
        reportTime: Date.now(),
        source: 'native',
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        hazardIdsCreated: [],
        moderationStatus: 'visible',
        ...(over.showPutIn !== undefined ? { showPutIn: over.showPutIn } : {}),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    const file = (reason: 'icy_lot' | 'snowed_in' | 'plank_needed', putInId?: Id<'putIns'>) =>
      author.as.mutation(api.accessAlerts.create, {
        ...(putInId === undefined
          ? { targetType: 'parking_area' as const, parkingAreaId }
          : { targetType: 'put_in' as const, putInId }),
        reason,
        note: 'Park by the hall',
        reportId,
      });
    const reader = await seedUser(t, 'reader');
    return { ...base, other, parkingAreaId, reportId, file, reader };
  }

  test('is filed on the report’s own lake when the lot serves two, and still refused off the lot’s lakes', async () => {
    const { t, waterBodyId, reportId, file, parkingAreaId } = await atSharedLot();
    const id = await file('icy_lot');
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ waterBodyId, reportId });
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(access.alerts).toMatchObject([{ parkingAreaId, reason: 'icy_lot' }]);
    // The lot no longer serving the report's lake, the claim is about another water body again.
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query('parkingAreaBodies').collect())
        if (link.waterBodyId === waterBodyId) await ctx.db.delete(link._id);
    });
    await expect(file('snowed_in')).rejects.toThrow('about another water body');
  });

  test('reads back on the report by place, each line once, and outlives the alert’s clock', async () => {
    const { t, putInId, reportId, file, reader } = await atSharedLot();
    const icy = await file('icy_lot');
    await file('snowed_in');
    await file('plank_needed', putInId);
    const read = () => reader.as.query(api.accessAlerts.forReport, { reportId });
    const all = {
      places: [
        { name: 'Church lot', reasons: ['icy_lot', 'snowed_in'] },
        { name: expect.any(String), reasons: ['plank_needed'] },
      ],
      notes: ['Park by the hall'],
    };
    expect(await read()).toEqual(all);
    await t.run((ctx) => ctx.db.patch(icy, { status: 'expired' }));
    expect(await read()).toEqual(all);
    await t.run((ctx) => ctx.db.patch(icy, { status: 'retracted' }));
    expect((await read())?.places[0]?.reasons).toEqual(['snowed_in']);
  });

  test('names a lot by what it is when it has no name, or a moderator has hidden it', async () => {
    const { t, author, putInId, parkingAreaId, reportId, file, reader } = await atSharedLot();
    await file('icy_lot');
    await file('plank_needed', putInId);
    await t.run(async (ctx) => {
      await ctx.db.patch(parkingAreaId, { status: 'hidden' });
      await ctx.db.patch(putInId, { status: 'hidden' });
    });
    // Its author's to read, and nobody else's.
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toBeNull();
    const seen = await author.as.query(api.accessAlerts.forReport, { reportId });
    expect(seen?.places).toMatchObject([
      { name: 'The parking lot', hidden: true },
      { name: 'The launch', hidden: true },
    ]);
  });

  describe('at a launch a moderator has hidden since (D770)', () => {
    /** A plank at the launch and ice at the lot, from one report, and a way to hide the launch for real. */
    async function found() {
      const base = await atSharedLot();
      const { t, waterBodyId, putInId, file } = base;
      const plank = await file('plank_needed', putInId);
      const icy = await file('icy_lot');
      const mod = await seedUser(t, 'mod', 'moderator');
      const coord = (await t.run((ctx) => ctx.db.get(putInId)))?.coord;
      if (coord === undefined) throw new Error('no launch');
      const hide = () =>
        mod.as.mutation(api.putIns.hide, { waterBodyId, coord, reason: 'Private land' });
      return { ...base, plank, icy, mod, hide };
    }

    test('its author and staff are told, and nobody else, on the lake’s page or the report', async () => {
      const { t, waterBodyId, putInId, reportId, author, reader, plank, icy, mod, hide } =
        await found();
      const gate = await author.as.mutation(api.accessAlerts.create, {
        targetType: 'put_in',
        putInId,
        reason: 'gate_locked',
        note: 'Behind the red barn',
      });
      type Who = Pick<typeof reader, 'as'>;
      const read = async ({ as }: Who) => ({
        page: await as.query(api.accessPoints.accessForBody, { waterBodyId }),
        list: await as.query(api.accessAlerts.listForBody, { waterBodyId }),
        report: await as.query(api.accessAlerts.forReport, { reportId }),
      });
      const stranger: Who = { as: t as unknown as Who['as'] };
      expect((await read(reader)).page.blockedIds).toEqual([putInId]);
      await hide();
      for (const who of [reader, stranger]) {
        const { page, list, report } = await read(who);
        expect(page.alerts.map((a) => a.id)).toEqual([icy]);
        expect(list.map((a) => a.id)).toEqual([icy]);
        expect(JSON.stringify([page, list, report])).not.toMatch(
          /red barn|plank_needed|gate_locked/,
        );
      }
      expect((await read(reader)).report?.places).toEqual([
        { name: 'Church lot', reasons: ['icy_lot'] },
      ]);
      for (const who of [author, mod]) {
        const { page, list, report } = await read(who);
        for (const alerts of [page.alerts, list])
          expect(new Map(alerts.map((a) => [a.id, a.hidden]))).toEqual(
            new Map([
              [gate, true],
              [plank, true],
              [icy, undefined],
            ]),
          );
        expect(report?.places).toContainEqual({
          name: 'The launch',
          reasons: ['plank_needed'],
          hidden: true,
        });
        // What they alone are told of stands in nobody's way in.
        expect(page.blockedIds).toEqual([]);
      }
    });

    test('nobody who isn’t told of it can answer it, and its author and staff can', async () => {
      const { t, author, reader, plank, mod, hide } = await found();
      const say = (who: Pick<typeof reader, 'as'>, accessAlertId = plank) =>
        who.as.mutation(api.accessAlerts.vote, { accessAlertId, verdict: 'still_blocked' });
      await say(reader);
      await hide();
      const votes = () => t.run((ctx) => ctx.db.query('accessAlertVotes').collect());
      const before = await votes();
      await expect(say(reader)).rejects.toThrow('Access alert not found');
      expect(await votes()).toEqual(before);
      await say(author);
      await say(mod);
      expect(await votes()).toHaveLength(3);
    });

    test('it isn’t counted as what stays when the report goes', async () => {
      const { author, reportId, hide } = await found();
      const left = () => author.as.query(api.accessAlerts.leftByReport, { reportId });
      expect(await left()).toEqual({ count: 2, kept: 0 });
      await hide();
      expect(await left()).toEqual({ count: 1, kept: 0 });
    });

    test('any number of them takes no place from what was found at a launch that’s shown', async () => {
      const { t, waterBodyId, putInId, author, reader, hide } = await found();
      const gate = (at: Id<'putIns'>, i: number) =>
        t.run((ctx) =>
          ctx.db.insert('accessAlerts', {
            targetType: 'put_in',
            putInId: at,
            waterBodyId,
            reason: 'gate_locked',
            kind: 'blocker',
            season: currentSeason(Date.now()),
            createdByUserId: author.id,
            createdAt: Date.now(),
            expiresAt: Date.now() + 86_400_000 + i,
            status: 'active',
            confirmCount: 0,
            denyCount: 0,
          }),
        );
      const shown = await t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId,
          coord: { lat: 43.99, lng: -72 },
          source: 'osm',
          status: 'visible',
          createdAt: Date.now(),
        }),
      );
      const older = await gate(shown, 0);
      for (let i = 1; i <= MAX_ACCESS_ROWS_PER_BODY + 5; i++) await gate(putInId, i);
      await hide();
      const page = await reader.as.query(api.accessPoints.accessForBody, { waterBodyId });
      expect(page.alerts.map((a) => a.id)).toContain(older);
      expect(page.blockedIds).toEqual([shown]);
    });

    test('a launch that has gone altogether was hidden by nobody', async () => {
      const { t, putInId, reportId, reader } = await found();
      await t.run((ctx) => ctx.db.delete(putInId));
      const report = await reader.as.query(api.accessAlerts.forReport, { reportId });
      expect(report?.places.map(({ name }) => name)).toEqual(['The launch', 'Church lot']);
    });
  });

  test('says nothing signed out, on a hidden report, or where nothing was found', async () => {
    const { t, reportId, file, reader } = await atSharedLot({ name: '' });
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toBeNull();
    await file('icy_lot');
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toMatchObject({
      places: [{ name: 'The parking lot' }],
    });
    expect(await t.query(api.accessAlerts.forReport, { reportId })).toBeNull();
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toBeNull();
  });

  test('says they parked at a lot they said nothing else of, and no more than that', async () => {
    const { t, putInId, parkingAreaId, reportId, file, reader } = await atSharedLot();
    const read = () => reader.as.query(api.accessAlerts.forReport, { reportId });
    await t.run((ctx) => ctx.db.patch(reportId, { parkingAreaId }));
    expect(await read()).toEqual({
      places: [],
      notes: [],
      parkedAt: { id: parkingAreaId, name: 'Church lot' },
    });
    // Beside what they found at the launch, and not twice once the lot has something of its own.
    await file('plank_needed', putInId);
    expect(await read()).toMatchObject({
      places: [{ reasons: ['plank_needed'] }],
      parkedAt: { id: parkingAreaId, name: 'Church lot' },
    });
    const icy = await file('icy_lot');
    expect((await read())?.places).toHaveLength(2);
    expect(await read()).not.toHaveProperty('parkedAt');
    // Taken back, the condition goes and where they parked doesn't.
    await t.run(async (ctx) => {
      await ctx.db.patch(icy, { status: 'retracted' });
      await ctx.db.patch(parkingAreaId, { name: ' ' });
    });
    // With no name it's the lake's only lot, by the name the lake's page has for it.
    expect((await read())?.parkedAt).toEqual({ id: parkingAreaId, name: 'Parking lot' });
  });

  test('names the launch they got on at, whatever else they said of it', async () => {
    const { t, putInId, reportId, file, reader } = await atSharedLot();
    const read = () => reader.as.query(api.accessAlerts.forReport, { reportId });
    await t.run(async (ctx) => {
      await ctx.db.patch(reportId, { putInId });
      await ctx.db.patch(putInId, { name: 'State launch' });
    });
    expect(await read()).toEqual({ places: [], notes: [], gotOnAt: { name: 'State launch' } });
    await file('plank_needed', putInId);
    expect(await read()).toMatchObject({
      places: [{ name: 'State launch', reasons: ['plank_needed'] }],
      gotOnAt: { name: 'State launch' },
    });
    // With no name, it's said by its side of the lake.
    await t.run((ctx) => ctx.db.patch(putInId, { name: undefined }));
    expect((await read())?.gotOnAt).toEqual({ name: 'North side launch' });
    // One a moderator has hidden since isn't named, and what was found there isn't said.
    await t.run((ctx) => ctx.db.patch(putInId, { status: 'hidden' }));
    expect(await read()).toBeNull();
  });

  test('a launch kept off the report reaches its author and staff, and nobody else by name or id', async () => {
    const { t, author, putInId, parkingAreaId, reportId, file, reader } = await atSharedLot({
      showPutIn: false,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(reportId, { putInId, parkingAreaId });
      await ctx.db.patch(putInId, { name: 'Secret launch' });
    });
    await file('plank_needed', putInId);
    const mod = await seedUser(t, 'mod', 'moderator');
    for (const who of [author, mod])
      expect(await who.as.query(api.accessAlerts.forReport, { reportId })).toMatchObject({
        gotOnAt: { name: 'Secret launch' },
        hidden: true,
      });
    for (const who of [reader.as, t] as (typeof reader.as)[]) {
      const seen = JSON.stringify([
        await who.query(api.reports.get, { reportId }),
        await who.query(api.accessAlerts.forReport, { reportId }),
        await who.query(api.accessAlerts.forReportEdit, { reportId }),
      ]);
      for (const kept of [putInId, parkingAreaId, 'Secret launch', 'Church lot'])
        expect(seen).not.toContain(kept);
    }
  });

  test('a lot since hidden or taken away, or kept back with the put-in, isn’t said', async () => {
    const { t, author, parkingAreaId, reportId, reader } = await atSharedLot({ showPutIn: false });
    const as = (who: typeof reader) => who.as.query(api.accessAlerts.forReport, { reportId });
    await t.run((ctx) => ctx.db.patch(reportId, { parkingAreaId }));
    expect(await as(reader)).toBeNull();
    expect((await as(author))?.parkedAt).toEqual({ id: parkingAreaId, name: 'Church lot' });
    await t.run((ctx) => ctx.db.patch(parkingAreaId, { status: 'hidden' }));
    expect(await as(author)).toBeNull();
    await t.run((ctx) => ctx.db.delete(parkingAreaId));
    expect(await as(author)).toBeNull();
  });

  test('a report that keeps its put-in back keeps its lot back too, except from its author and staff', async () => {
    const { t, author, reportId, file, reader } = await atSharedLot({ showPutIn: false });
    await file('icy_lot');
    const mod = await seedUser(t, 'mod', 'moderator');
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toBeNull();
    for (const who of [author, mod])
      expect(await who.as.query(api.accessAlerts.forReport, { reportId })).not.toBeNull();
  });

  test('is counted for its author as what stays when the report goes, and still there after', async () => {
    const { t, putInId, waterBodyId, author, reader, reportId, file } = await atSharedLot();
    const left = () => author.as.query(api.accessAlerts.leftByReport, { reportId });
    expect(await left()).toEqual({ count: 0, kept: 0 });
    const plank = await file('plank_needed', putInId);
    const icy = await file('icy_lot');
    const snow = await file('snowed_in');
    // Run out, so no longer on the lake's page.
    await t.run((ctx) => ctx.db.patch(snow, { expiresAt: Date.now() - 1 }));
    expect(await left()).toEqual({ count: 2, kept: 0 });
    // One a moderator stands behind stays whatever its author would like.
    const mod = await seedUser(t, 'mod', 'moderator');
    await mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId: icy,
      official: true,
      reason: 'x',
    });
    expect(await left()).toEqual({ count: 2, kept: 1 });
    // Nobody else's to ask.
    expect(await reader.as.query(api.accessAlerts.leftByReport, { reportId })).toBeNull();
    expect(await mod.as.query(api.accessAlerts.leftByReport, { reportId })).toBeNull();
    expect(await t.query(api.accessAlerts.leftByReport, { reportId })).toBeNull();

    await author.as.mutation(api.reports.remove, { reportId });
    expect(await left()).toBeNull();
    const { alerts } = await reader.as.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(alerts.map((alert) => alert.reason).sort()).toEqual(['icy_lot', 'plank_needed']);
    // And its author takes it down from there, with the report gone.
    await author.as.mutation(api.accessAlerts.retract, { accessAlertId: plank });
    const after = await reader.as.query(api.accessPoints.accessForBody, { waterBodyId });
    expect(after.alerts.map((alert) => alert.reason)).toEqual(['icy_lot']);
  });

  test('is its author’s to take back until a moderator pins it, and not after the pin is gone', async () => {
    const { t, author, reader, file } = await atSharedLot();
    const icy = await file('icy_lot');
    const may = (who: typeof author) =>
      who.as.query(api.accessAlerts.mayTakeBack, { accessAlertId: icy });
    expect(await may(author)).toBe(true);
    expect(await may(reader)).toBe(false);
    expect(await t.query(api.accessAlerts.mayTakeBack, { accessAlertId: icy })).toBe(false);
    const mod = await seedUser(t, 'mod', 'moderator');
    for (const official of [true, false]) {
      await mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: icy,
        official,
        reason: 'x',
      });
      expect(await may(author)).toBe(false);
    }
    await expect(
      author.as.mutation(api.accessAlerts.retract, { accessAlertId: icy }),
    ).rejects.toThrow();
  });

  test('isn’t counted at a launch that is no longer up', async () => {
    const { t, putInId, author, reportId, file } = await atSharedLot();
    await file('plank_needed', putInId);
    await t.run((ctx) => ctx.db.patch(putInId, { status: 'hidden' }));
    expect(await author.as.query(api.accessAlerts.leftByReport, { reportId })).toEqual({
      count: 0,
      kept: 0,
    });
  });

  describe('when its author edits the report (D538)', () => {
    // Mid-January, so no day here runs past the season's end.
    const NOW = Date.UTC(2026, 0, 15, 17);
    beforeEach(() => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The report above with a launch and lot, and a way to save an edit of it. */
    async function editable(over: Parameters<typeof atSharedLot>[0] = {}) {
      const base = await atSharedLot(over);
      const { t, author, reportId, putInId, parkingAreaId } = base;
      await t.run((ctx) => ctx.db.patch(reportId, { putInId, parkingAreaId }));
      const edit = (
        change: Partial<FunctionArgs<typeof api.reports.update>> = {},
        who: typeof author = author,
      ) =>
        who.as.mutation(api.reports.update, {
          reportId,
          skateEndTime: NOW - 3_600_000,
          iceTypes: ['black_ice'],
          surfaceTags: [],
          skateQuality: 'good',
          putInId,
          ...change,
        });
      const rows = () => t.run((ctx) => ctx.db.query('accessAlerts').collect());
      const seeded = () => author.as.query(api.accessAlerts.forReportEdit, { reportId });
      return { ...base, edit, rows, seeded };
    }

    describe('a report that keeps its put-in back', () => {
      const NOON = Date.UTC(2026, 0, 15, 17); // of that day, Eastern
      const PART = partOfDay(NOW - 3 * 3_600_000, 'America/New_York');
      const seen = async (
        { reader, waterBodyId }: Awaited<ReturnType<typeof editable>>,
        query: 'lake page' | 'list' = 'lake page',
      ) =>
        query === 'list'
          ? reader.as.query(api.accessAlerts.listForBody, { waterBodyId })
          : (await reader.as.query(api.accessPoints.accessForBody, { waterBodyId })).alerts;

      test('tells the day of what it found and the part of it, never the hour, in either read or a vote’s answer', async () => {
        const s = await editable({ showPutIn: false });
        const plank = await s.file('plank_needed', s.putInId);
        await s.t.run((ctx) => ctx.db.patch(plank, { createdAt: NOW - 3 * 3_600_000 + 1234 }));
        for (const read of ['lake page', 'list'] as const) {
          const [alert] = await seen(s, read);
          expect(alert).toMatchObject({ dayOnly: true, createdAt: NOON, note: 'Park by the hall' });
          expect(alert).toMatchObject({ partOfDay: PART, timeZone: 'America/New_York' });
          // Nothing in it is the hour, or near enough to work it out from.
          for (const [field, value] of Object.entries(alert ?? {}))
            if (typeof value === 'number' && value > 1e12) expect(value, field).toBe(NOON);
          expect(JSON.stringify(alert)).not.toContain(String(s.author.id));
          expect(alert).not.toHaveProperty('expiresAt'); // counts from the hour
        }
        const answer = await s.reader.as.mutation(api.accessAlerts.vote, {
          accessAlertId: plank,
          verdict: 'still_blocked',
        });
        expect(answer).toMatchObject({ dayOnly: true, createdAt: NOON, confirmCount: 1 });
        for (const field of ['createdByUserId', 'reportId', '_creationTime', 'expiresAt'])
          expect(answer).not.toHaveProperty(field);
      });

      test('and one that shows it says the hour', async () => {
        const s = await editable();
        const plank = await s.file('plank_needed', s.putInId);
        const at = NOW - 3 * 3_600_000;
        await s.t.run((ctx) => ctx.db.patch(plank, { createdAt: at }));
        const [alert] = await seen(s);
        expect(alert).toMatchObject({ createdAt: at });
        for (const field of ['dayOnly', 'partOfDay', 'timeZone'])
          expect(alert).not.toHaveProperty(field);
      });

      test('follows the switch when it’s changed in an edit, both ways', async () => {
        const s = await editable();
        await s.file('plank_needed', s.putInId);
        await s.edit({ showPutIn: false });
        expect((await seen(s))[0]).toMatchObject({ dayOnly: true });
        await s.edit();
        expect((await seen(s))[0]).not.toHaveProperty('dayOnly');
        // One the edit itself files says so too.
        await s.edit({
          showPutIn: false,
          access: { conditions: ['plank_needed', 'mud_at_launch'] },
        });
        const both = await seen(s);
        expect(both).toHaveLength(2);
        expect(both.every((alert) => alert.dayOnly)).toBe(true);
      });

      test('one a moderator took down while the switch changed says the day once it’s put back', async () => {
        const s = await editable();
        const plank = await s.file('plank_needed', s.putInId);
        const mod = await seedUser(s.t, 'mod', 'moderator');
        await mod.as.mutation(api.accessAlerts.retract, { accessAlertId: plank, reason: 'x' });
        await s.edit({ showPutIn: false });
        const [row] = await s.t.run((ctx) =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) => q.eq('targetType', 'accessAlert').eq('targetId', plank))
            .collect(),
        );
        await mod.as.mutation(api.undo.run, {
          actionId: (row as { _id: Id<'moderationActions'> })._id,
          reason: 'x',
        });
        expect((await seen(s))[0]).toMatchObject({ dayOnly: true });
      });

      test('one filed before this was kept asks its report', async () => {
        const s = await editable({ showPutIn: false });
        const plank = await s.file('plank_needed', s.putInId);
        await s.t.run((ctx) => ctx.db.patch(plank, { dayOnly: undefined }));
        expect((await seen(s))[0]).toMatchObject({ dayOnly: true });
        await s.t.run((ctx) => ctx.db.patch(s.reportId, { showPutIn: undefined }));
        expect((await seen(s))[0]).not.toHaveProperty('dayOnly');
      });

      test('still says only the day once its report is deleted', async () => {
        const s = await editable({ showPutIn: false });
        await s.file('plank_needed', s.putInId);
        await s.author.as.mutation(api.reports.remove, { reportId: s.reportId });
        expect((await seen(s))[0]).toMatchObject({ dayOnly: true, createdAt: NOON });
      });
    });

    test('a corrected day moves what they found with it, clock and all', async () => {
      const { t, putInId, file, edit } = await editable();
      const plank = await file('plank_needed', putInId);
      const icy = await file('icy_lot');
      const day = NOW - 3 * DAY_MS;
      await edit({ skateEndTime: day });
      for (const id of [plank, icy]) {
        expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
          createdAt: day,
          season: seasonOf(day),
          expiresAt: day + ACCESS_ALERT_TTL_MS,
          status: 'active',
          note: 'Park by the hall',
        });
      }
      // An edit that leaves the day alone writes nothing to them.
      await t.run((ctx) => ctx.db.patch(plank, { createdAt: NOW - 5 }));
      await edit({ skateEndTime: day, notes: 'Only the words.' });
      expect((await t.run((ctx) => ctx.db.get(plank)))?.createdAt).toBe(NOW - 5);
    });

    test('someone who confirmed it since still holds it, and one who said it’s over still closed it', async () => {
      const { t, putInId, file, edit, reader } = await editable();
      const plank = await file('plank_needed', putInId);
      const icy = await file('icy_lot');
      await reader.as.mutation(api.accessAlerts.vote, {
        accessAlertId: plank,
        verdict: 'still_blocked',
      });
      await t.run((ctx) => ctx.db.patch(icy, { status: 'resolved', expiresAt: 7 }));
      const day = NOW - 40 * DAY_MS;
      await edit({ skateEndTime: day });
      const held = await t.run((ctx) => ctx.db.get(plank));
      expect(held).toMatchObject({ createdAt: day, status: 'active' });
      // Its clock runs from their word, not from the day the report now says.
      expect(held?.lastConfirmedAt).toBeGreaterThanOrEqual(NOW);
      expect(held?.expiresAt).toBe((held?.lastConfirmedAt ?? 0) + ACCESS_ALERT_TTL_MS);
      expect(await t.run((ctx) => ctx.db.get(icy))).toMatchObject({
        createdAt: day,
        status: 'resolved',
        expiresAt: 7,
      });
    });

    test('moved past what somebody said of it, it runs from the later day, and keeps their word', async () => {
      const { t, reader, putInId, file, edit } = await editable();
      const id = await file('plank_needed', putInId);
      await edit({ skateEndTime: NOW - 20 * DAY_MS });
      await reader.as.mutation(api.accessAlerts.vote, {
        accessAlertId: id,
        verdict: 'still_blocked',
        observedAt: NOW - 15 * DAY_MS,
      });
      await edit({ skateEndTime: NOW - DAY_MS });
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
        status: 'active',
        confirmCount: 1,
        expiresAt: NOW - DAY_MS + ACCESS_ALERT_TTL_MS,
      });
    });

    test('one a mistaken day had run out comes back with the right one, and the other way about', async () => {
      const { t, putInId, file, edit } = await editable();
      const id = await file('plank_needed', putInId);
      await edit({ skateEndTime: NOW - 45 * DAY_MS });
      expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('expired');
      await edit({ skateEndTime: NOW - DAY_MS });
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
        status: 'active',
        expiresAt: NOW - DAY_MS + ACCESS_ALERT_TTL_MS,
      });
    });

    test('what they change is changed: taken off, added, and the line put right', async () => {
      const { t, putInId, parkingAreaId, waterBodyId, file, edit, rows, seeded, reader } =
        await editable();
      const plank = await file('plank_needed', putInId);
      const icy = await file('icy_lot');
      expect(await seeded()).toEqual({
        conditions: ['plank_needed', 'icy_lot'],
        note: 'Park by the hall',
      });
      const day = NOW - DAY_MS;
      await edit({
        skateEndTime: day,
        access: { conditions: ['icy_lot', 'mud_at_launch'], note: ' Park on the road ' },
      });
      expect(await t.run((ctx) => ctx.db.get(plank))).toMatchObject({
        status: 'retracted',
        retractedAt: expect.any(Number),
      });
      expect(await t.run((ctx) => ctx.db.get(icy))).toMatchObject({
        status: 'active',
        note: 'Park on the road',
        createdAt: day,
      });
      const mud = (await rows()).find((row) => row.reason === 'mud_at_launch');
      expect(mud).toMatchObject({
        targetType: 'put_in',
        putInId,
        waterBodyId,
        kind: 'condition',
        note: 'Park on the road',
        createdAt: day,
        expiresAt: day + ACCESS_ALERT_TTL_MS,
        status: 'active',
      });
      expect(await seeded()).toEqual({
        conditions: ['icy_lot', 'mud_at_launch'],
        note: 'Park on the road',
      });
      // The same edit saved again files nothing twice.
      await edit({
        skateEndTime: day,
        access: { conditions: ['icy_lot', 'mud_at_launch'], note: 'Park on the road' },
      });
      expect(await rows()).toHaveLength(3);
      // With no launch or lot left to say it of, all of it goes.
      await edit({
        skateEndTime: day,
        putInId: undefined,
        parkingAreaId: null,
        access: { conditions: [] },
      });
      expect((await rows()).every((row) => row.status === 'retracted')).toBe(true);
      expect(await seeded()).toEqual({ conditions: [] });
      expect(parkingAreaId).toBeDefined();
      expect(
        await reader.as.query(api.accessAlerts.forReportEdit, { reportId: mud?.reportId as never }),
      ).toBeNull();
    });

    test('what was taken back, however often, never pushes out what stands', async () => {
      const { t, putInId, file, edit, rows, seeded } = await editable();
      const gone = await file('plank_needed', putInId);
      await t.run(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(gone)) as Doc<'accessAlerts'>;
        await ctx.db.patch(_id, { status: 'retracted' });
        for (let i = 0; i < 40; i++)
          await ctx.db.insert('accessAlerts', { ...row, status: 'retracted' });
      });
      const access = { conditions: ['mud_at_launch' as const] };
      await edit({ access });
      expect(await seeded()).toEqual(access);
      await edit({ access });
      expect((await rows()).filter((r) => r.status !== 'retracted')).toHaveLength(1);
      // The index skips them by order, so every other status has to sort before theirs.
      expect(ACCESS_ALERT_STATUSES.filter((s) => s >= 'retracted')).toEqual(['retracted']);
    });

    test('a different launch takes what was found to it', async () => {
      const { t, waterBodyId, putInId, file, edit, rows } = await editable();
      const first = await file('plank_needed', putInId);
      const second = await seedPutIn(t, waterBodyId);
      await edit({
        putInId: second,
        access: { conditions: ['plank_needed'], note: 'Park by the hall' },
      });
      expect((await t.run((ctx) => ctx.db.get(first)))?.status).toBe('retracted');
      expect((await rows()).at(-1)).toMatchObject({ putInId: second, status: 'active' });
    });

    test('one a moderator pinned keeps its words, and comes off the report without being taken down', async () => {
      const { t, putInId, file, edit, seeded, reader } = await editable();
      const mod = await seedUser(t, 'mod', 'moderator');
      const plank = await file('plank_needed', putInId);
      const icy = await file('icy_lot');
      await mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: plank,
        official: true,
        reason: 'Seen',
      });
      await edit({
        access: { conditions: ['plank_needed', 'icy_lot'], note: 'Something else' },
        skateEndTime: NOW - DAY_MS,
      });
      expect(await t.run((ctx) => ctx.db.get(plank))).toMatchObject({
        status: 'official',
        note: 'Park by the hall',
        createdAt: NOW - DAY_MS,
      });
      expect((await t.run((ctx) => ctx.db.get(icy)))?.note).toBe('Something else');
      // Edit opens on the words they can change, and saving them back changes nobody's.
      expect(await seeded()).toEqual({
        conditions: ['plank_needed', 'icy_lot'],
        note: 'Something else',
      });
      await edit({
        access: { conditions: ['icy_lot', 'walk_in'], note: 'Something else' },
        skateEndTime: NOW - DAY_MS,
      });
      expect((await t.run((ctx) => ctx.db.get(icy)))?.note).toBe('Something else');

      // Pinned once and let go since is still a claim someone stood behind.
      await mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: icy,
        official: true,
        reason: 'Seen',
      });
      await mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: icy,
        official: false,
        reason: 'Done',
      });
      await edit({ skateEndTime: NOW - DAY_MS, access: { conditions: [] } });
      const kept = await Promise.all([plank, icy].map((id) => t.run((ctx) => ctx.db.get(id))));
      expect(kept.map((row) => row?.status)).not.toContain('retracted');
      expect(kept.every((row) => row !== null && row.reportId === undefined)).toBe(true);
      expect(await seeded()).toEqual({ conditions: [] });
      const live = await reader.as.query(api.accessAlerts.listForBody, {
        waterBodyId: (kept[0] as NonNullable<(typeof kept)[0]>).waterBodyId,
      });
      expect(live.map((row) => row.id)).toContain(plank);
    });

    test('one that is over leaves the report and stays as it ended', async () => {
      const { t, putInId, file, edit } = await editable();
      const id = await file('plank_needed', putInId);
      await t.run((ctx) => ctx.db.patch(id, { status: 'resolved' }));
      await edit({ access: { conditions: [] } });
      const row = await t.run((ctx) => ctx.db.get(id));
      expect(row?.status).toBe('resolved');
      expect(row?.reportId).toBeUndefined();
    });

    test('a flagged line isn’t rewritten under the flag: it’s taken back whole and filed again', async () => {
      const { t, putInId, file, edit, rows, reader } = await editable();
      const id = await file('plank_needed', putInId);
      await reader.as.mutation(api.contentFlags.flag, {
        targetType: 'accessAlert',
        targetId: id,
        reason: 'spam',
      });
      await edit({ access: { conditions: ['plank_needed'], note: 'Kinder words' } });
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
        status: 'retracted',
        note: 'Park by the hall',
      });
      expect((await rows()).at(-1)).toMatchObject({ note: 'Kinder words', status: 'active' });
    });

    test('a problem the sheet has no chip for is never the sheet’s to take off', async () => {
      const { t, author, putInId, reportId, edit, seeded } = await editable();
      const gate = await author.as.mutation(api.accessAlerts.create, {
        ...ALERT,
        reason: 'road_closed',
        putInId,
        reportId,
      });
      expect(await seeded()).toEqual({ conditions: [] });
      await edit({ skateEndTime: NOW - DAY_MS, access: { conditions: ['walk_in'] } });
      expect(await t.run((ctx) => ctx.db.get(gate))).toMatchObject({
        status: 'active',
        createdAt: NOW - DAY_MS,
      });
    });

    test('a locked gate said in the report is a problem at the launch, and its author’s to take off (D743)', async () => {
      const { t, putInId, parkingAreaId, waterBodyId, edit, rows, seeded, reader } =
        await editable();
      await edit({ access: { conditions: ['gate_locked', 'lot_full'], note: 'Chain on it' } });
      expect(await rows()).toMatchObject([
        { reason: 'gate_locked', kind: 'blocker', targetType: 'put_in', putInId },
        { reason: 'lot_full', kind: 'blocker', targetType: 'parking_area', parkingAreaId },
      ]);
      const access = () => t.query(api.accessPoints.accessForBody, { waterBodyId });
      expect((await access()).blockedIds.sort()).toEqual([putInId, parkingAreaId].sort());
      // As from the lake's page: two who say it's open close it, one doesn't.
      const gate = (await rows())[0] as Doc<'accessAlerts'>;
      const open = (who: typeof reader) =>
        who.as.mutation(api.accessAlerts.vote, { accessAlertId: gate._id, verdict: 'open' });
      await open(reader);
      expect((await access()).blockedIds).toContain(putInId);
      await open(await seedUser(t, 'second'));
      expect((await access()).blockedIds).toEqual([parkingAreaId]);
      expect(await seeded()).toEqual({
        conditions: ['gate_locked', 'lot_full'],
        note: 'Chain on it',
      });
      // An app from before the sheet had a chip for a locked gate couldn't show it, so leaves it be.
      await edit({ access: { conditions: ['icy_lot'] } });
      expect((await seeded())?.conditions).toEqual(['gate_locked', 'lot_full', 'icy_lot']);
      await edit({ access: { conditions: [] } });
      expect((await seeded())?.conditions).toEqual(['gate_locked', 'lot_full']);
      await edit({ access: { conditions: [], offers: [...ACCESS_REPORT_REASONS] } });
      expect((await seeded())?.conditions).toEqual([]);
      expect((await access()).blockedIds).toEqual([]);
    });

    test('Lot plowed stands beside Not plowed, and neither answers the other (D743)', async () => {
      const { t, parkingAreaId, waterBodyId, edit, rows, reader } = await editable();
      const lot = { targetType: 'parking_area' as const, parkingAreaId };
      for (const reason of ['not_plowed', 'snowed_in'] as const)
        await reader.as.mutation(api.accessAlerts.create, { ...lot, reason });
      const before = (await rows()).map(({ status, expiresAt, denyCount }) => ({
        status,
        expiresAt,
        denyCount,
      }));
      await edit({ access: { conditions: ['lot_plowed'] } });
      const all = await rows();
      expect(all.slice(0, 2)).toMatchObject(before);
      expect(all[2]).toMatchObject({ reason: 'lot_plowed', kind: 'condition', status: 'active' });
      const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
      expect(access.alerts.map((alert) => alert.reason).sort()).toEqual([
        'lot_plowed',
        'not_plowed',
        'snowed_in',
      ]);
      expect(access.blockedIds).toEqual([parkingAreaId]);
    });

    test('a line by itself goes up, is reworded, and comes off with the line (D620)', async () => {
      const { putInId, edit, rows, seeded } = await editable();
      const conditions = ['other_condition' as const];
      await expect(edit({ access: { conditions } })).rejects.toThrow(ACCESS_NOTE_NEEDED);
      await edit({ access: { conditions, note: 'Park on the left.' } });
      expect(await seeded()).toEqual({ conditions, note: 'Park on the left.' });
      await edit({ access: { conditions, note: 'Park on the road.' } });
      expect(await rows()).toMatchObject([
        { putInId, kind: 'condition', note: 'Park on the road.', status: 'active' },
      ]);
      await edit({ access: { conditions: [] } });
      expect(await rows()).toMatchObject([{ status: 'retracted' }]);
      expect(await seeded()).toEqual({ conditions: [] });
    });

    test('one that’s been answered isn’t reworded: its new words go up as new (D620)', async () => {
      const { t, author, reader, edit, rows, seeded } = await editable();
      const mod = await seedUser(t, 'mod', 'moderator');
      const conditions = ['other_condition' as const];
      const say = async (note: string) => {
        await edit({ access: { conditions, note } });
        expect(await seeded()).toEqual({ conditions, note });
        const row = (await rows()).at(-1);
        expect(row).toMatchObject({ note, status: 'active', confirmCount: 0, denyCount: 0 });
        return (row as Doc<'accessAlerts'>)._id;
      };
      const now = (id: Id<'accessAlerts'>) => t.run((ctx) => ctx.db.get(id));

      // “Still true” was said of the old words, so it can't stand behind the new ones.
      const confirmed = await say('Park on the left.');
      await reader.as.mutation(api.accessAlerts.vote, {
        accessAlertId: confirmed,
        verdict: 'still_blocked',
      });
      const over = await say('Park on the road.');
      expect(await now(confirmed)).toMatchObject({
        status: 'retracted',
        note: 'Park on the left.',
      });

      // One that is over would take the new words down with it.
      await author.as.mutation(api.accessAlerts.vote, { accessAlertId: over, verdict: 'open' });
      const pinned = await say('Park at the church.');
      expect(await now(over)).toMatchObject({ status: 'resolved', note: 'Park on the road.' });
      expect((await now(over))?.reportId).toBeUndefined();

      // A pin keeps the words it was pinned with, and the report has the new ones.
      await mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: pinned,
        official: true,
        reason: 'Seen',
      });
      await say('Park by the hall.');
      expect(await now(pinned)).toMatchObject({ status: 'official', note: 'Park at the church.' });
      expect((await now(pinned))?.reportId).toBeUndefined();
    });

    test('refuses a line past the limit, a place since hidden, and someone under 18, whole', async () => {
      const { t, author, parkingAreaId, reportId, edit, rows } = await editable();
      await expect(
        edit({ access: { conditions: ['icy_lot'], note: 'x'.repeat(501) } }),
      ).rejects.toThrow('The line for the next skater is 501 characters');
      await t.run((ctx) => ctx.db.patch(parkingAreaId, { status: 'hidden' }));
      await expect(edit({ access: { conditions: ['icy_lot'] } })).rejects.toThrow(
        'The parking lot you picked isn’t listed for this lake any more',
      );
      await t.run((ctx) => ctx.db.patch(author.id, { dateOfBirth: NOW - 17 * 365 * DAY_MS }));
      await expect(edit({ access: { conditions: ['plank_needed'] } })).rejects.toThrow(
        'Users under 18',
      );
      expect(await rows()).toEqual([]);
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.iceTypes).toEqual([]);
    });
  });
});
