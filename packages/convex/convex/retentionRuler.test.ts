/**
 * **The ruler's keeps are the sweeps' keeps** (B01-8g-1, board 6.9's *How long things are kept*):
 * core's `RETENTION_SERVER_KEEPS` holds the Convex package's durations as numbers (core can't import
 * them), so each is held here to the code that sweeps it — by its exported constant where there is
 * one, and by the sweep itself, a row just past the keep going and one just inside it staying, where
 * the constant is the sweep's own.
 */

import { RETENTION_RULER, RETENTION_SERVER_KEEPS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { GATE_EVENT_RETENTION_DAYS } from './analyticsRollup';
import { PHOTO_PURGE_DELAY_MS } from './lib/photoAccess';
import { PHOTO_ORPHAN_GRACE_MS } from './lib/photoOrphans';
import schema from './schema';
import { OAUTH_STATE_TTL_SECONDS } from './strava';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** On the hour, so a cache row's hour bucket is the instant itself. */
const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const EMPTY_SUMMARY = {
  hours: 0,
  peakTempC: null,
  minTempC: null,
  hoursNearFreezing: 0,
  hoursAboveFreezing: 0,
  nightsBelowFreezing: null,
  hoursOfSun: 0,
  totalPrecipMm: 0,
  rainMm: 0,
  snowfallCm: 0,
  maxSnowDepthM: null,
  maxWindKph: null,
  maxWindGustKph: null,
  windRunKm: 0,
  freezingDegreeHours: 0,
  thawDegreeHours: 0,
  insolationWhM2: 0,
  longestFreezeRunHours: 0,
  freezeThawCycles: 0,
};

describe('the ruler’s server keeps', () => {
  test('are the exported constants of the code that sweeps them', () => {
    expect(RETENTION_SERVER_KEEPS.oauthStates).toBe(OAUTH_STATE_TTL_SECONDS * 1000);
    expect(RETENTION_SERVER_KEEPS.unattachedPhotos).toBe(PHOTO_ORPHAN_GRACE_MS);
    expect(RETENTION_SERVER_KEEPS.removedPhotos).toBe(PHOTO_PURGE_DELAY_MS);
    expect(RETENTION_SERVER_KEEPS.bountyGateEvents).toBe(GATE_EVENT_RETENTION_DAYS * DAY);
  });

  test('every ruler row with a server keep reads it', () => {
    const keepOf = (id: string) => {
      const row = RETENTION_RULER.find((r) => r.id === id);
      return row?.kept.kind === 'duration' ? row.kept.ms : null;
    };
    for (const id of Object.keys(
      RETENTION_SERVER_KEEPS,
    ) as (keyof typeof RETENTION_SERVER_KEEPS)[]) {
      expect(keepOf(id)).toBe(RETENTION_SERVER_KEEPS[id]);
    }
    expect(keepOf('forecastCache')).toBe(RETENTION_SERVER_KEEPS.weatherCache);
  });

  test('the weather cache keeps a row a day past its hour: one past it goes, one inside it stays', async () => {
    const t = harness();
    const keep = RETENTION_SERVER_KEEPS.weatherCache;
    const row = (windowEndBucketMs: number) =>
      t.run((ctx) =>
        ctx.db.insert('weatherCache', {
          samplePointKey: '44.5,-73.2',
          windowStartMs: windowEndBucketMs - 100 * HOUR,
          windowEndBucketMs,
          summary: EMPTY_SUMMARY,
          fetchedAt: windowEndBucketMs,
        }),
      );
    const past = await row(T0 - keep - HOUR);
    const inside = await row(T0 - keep + HOUR);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune weather cache' });
    expect(await t.run((ctx) => ctx.db.get(past))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(inside))).not.toBeNull();
  });

  test('the forecast cache keeps the same day', async () => {
    const t = harness();
    const keep = RETENTION_SERVER_KEEPS.weatherCache;
    const row = (forecastBucketMs: number) =>
      t.run((ctx) =>
        ctx.db.insert('weatherForecastCache', {
          samplePointKey: '44.5,-73.2',
          forecastBucketMs,
          hours: [],
          fetchedAt: forecastBucketMs,
        }),
      );
    const past = await row(T0 - keep - HOUR);
    const inside = await row(T0 - keep + HOUR);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune forecast cache' });
    expect(await t.run((ctx) => ctx.db.get(past))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(inside))).not.toBeNull();
  });

  test('client signals are kept two days', async () => {
    const t = harness();
    const keep = RETENTION_SERVER_KEEPS.clientSignals;
    const userId = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'signaler',
        displayName: 'Signaler',
        username: 'signaler',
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
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: T0 - 400 * DAY,
      }),
    );
    const row = (createdAt: number) =>
      t.run((ctx) => ctx.db.insert('clientSignalEvents', { userId, signal: 'x', createdAt }));
    const past = await row(T0 - keep - MINUTE);
    const inside = await row(T0 - keep + MINUTE);
    await t.mutation(internal.analyticsRollup.pruneClientSignals, {});
    expect(await t.run((ctx) => ctx.db.get(past))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(inside))).not.toBeNull();
  });
});
