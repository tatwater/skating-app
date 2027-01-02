/**
 * **The cron registry and its registration** (D343, D347, B01-8b). The move of every cron out of
 * `crons.ts` into `CRON_JOBS` must change nothing a cron does: the same 52 names, each on the same
 * schedule, each running the same function with the same arguments — pinned below against a literal
 * table taken from `crons.crons` before the move. The intended changes are called out in the table.
 *
 * Reads no repo file (it imports modules), so it stays in the cached convex suite. `crons.test.ts`
 * is the recorder's (S1's) guard file; this one is the registry's.
 */

import { WEATHER_SUCCESS_KEYS } from '@skating/core';
import { getFunctionName } from 'convex/server';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { internal } from './_generated/api';
import {
  CRON_JOBS,
  CRON_PIPELINES,
  CRON_RETENTION,
  type CronJobSchedule,
  cronJob,
  cronPeriodMs,
  cronScheduleOf,
  FREQUENT_CRON_RECORD,
  SEASON_CRON_RETENTION,
  WEATHER_PAGE_JOBS,
  WEATHER_RUNNABLE,
} from './cronJobs';
import { requireCronJob } from './cronRuns';
import crons from './crons';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/** What `cronJobs()` keeps per registration. */
type Registration = { name: string; args: unknown[]; schedule: Record<string, unknown> };
const registered = (crons as unknown as { crons: Record<string, Registration> }).crons;

/**
 * Every cron as `crons.crons` held it before the backbone: name, the function it ran, its schedule
 * as Convex records it, its arguments. In registration order.
 *
 * ⚠ The intended changes, each marked at its row:
 *
 * - *watch for the imagery season to open* was `{ type: 'interval', hours: 24 }`; it is daily at
 *   11:30 UTC (D346, B01-8b).
 * - The four weather archive crons moved to fixed UTC times (D350, B01-8c), ordered by what each
 *   depends on: *reconcile weather cell registry* was `{ type: 'interval', hours: 168 }`, now weekly
 *   on Sunday at 05:00; *append daily weather archive* and *append daily bay weather archive* were
 *   `{ type: 'interval', hours: 24 }`, now daily at 07:00 and 07:15; *repair weather archive gaps*
 *   was `{ type: 'interval', hours: 24 }`, now daily at 10:00.
 * - The two other weekly crons moved to fixed UTC times (B01-8e, so Health can show their next run):
 *   *sweep water-body coverage* was `{ type: 'interval', hours: 168 }`, now weekly on Saturday at
 *   05:00; *find bodies missing geometry* was the same, now weekly on Wednesday at 05:00.
 * - Retention's five daily sweeps moved to fixed UTC times (D379, B01-8g-1), ten minutes apart:
 *   *purge last season notifications* 06:00, *expire departed skaters photos* 06:10, *purge removed
 *   photos* 06:20, *sweep orphan photos* 06:30, *sweep photo files* 06:40; each was
 *   `{ type: 'interval', hours: 24 }`.
 * - Retention's five six-hourly prunes moved to four fixed UTC times a day (D379 amended,
 *   B01-8g-1a), five minutes apart: *prune oauth states* at :05 past 02, 08, 14 and 20, *prune
 *   weather cache* :10, *prune forecast cache* :15, *expire bounties* :20, *expire access alerts*
 *   :25; each was `{ type: 'interval', hours: 6 }`.
 * - Analytics' two daily prunes moved to fixed UTC times (B01-8h-1, D401): *prune
 *   bounty gate events* 06:50, *prune client signal events* 06:55; each was
 *   `{ type: 'interval', hours: 24 }`.
 * - The two rollover checks moved to fixed UTC times (D412, B01-8h-2): *recompute hazard
 *   recurrence at the rollover* 03:00, *demote inactive bodies at the rollover* 03:05; each was
 *   `{ type: 'interval', hours: 24 }`.
 * - *refresh sign-in methods* is new (D648), daily at 10:25, after the ban-lock check's 10:20.
 * - The drift repairs' cadence (Ma76, Ma91, D465, B07-1): *repair bodies library drift* was
 *   `{ type: 'interval', minutes: 2 }`, now every 4 minutes (its batch sized to a seven-day lap);
 *   *repair inbox items drift* and *repair corpus tasks drift* were `{ type: 'interval', minutes: 3 }`,
 *   now hourly.
 * - The last row, *prune cron records*, is new: the backbone's own retention sweep (D347),
 *   registered as an entry like any other; *purge support email ledger* (B06-2), *clear group
 *   archive* (B08-3a) and *clear old support conversations* (B06) sit just above it — 56 in all.
 */
const BEFORE: readonly [string, string, Record<string, unknown>, Record<string, unknown>][] = [
  [
    'flush notification queue',
    'notifications:flushNotificationQueue',
    { type: 'interval', minutes: 1 },
    {},
  ],
  // Moved to four fixed UTC times a day (D379, B01-8g-1a): was every 6 h.
  ['expire bounties', 'bounties:expireBounties', { type: 'cron', cron: '20 2,8,14,20 * * *' }, {}],
  [
    'refresh hazard weather',
    'hazardWeather:refreshHazardWeather',
    { type: 'interval', hours: 1 },
    {},
  ],
  ['roll up operator metrics', 'analyticsRollup:runRollup', { type: 'interval', hours: 6 }, {}],
  // Moved to a fixed UTC time (B01-8e): was every 168 h.
  [
    'sweep water-body coverage',
    'analyticsRollup:sweepCorpus',
    { type: 'weekly', dayOfWeek: 'saturday', hourUTC: 5, minuteUTC: 0 },
    {},
  ],
  // Moved to fixed UTC times (B01-8h-1, D401): was every 24 h.
  [
    'prune bounty gate events',
    'analyticsRollup:pruneGateEvents',
    { type: 'daily', hourUTC: 6, minuteUTC: 50 },
    {},
  ],
  [
    'prune client signal events',
    'analyticsRollup:pruneClientSignals',
    { type: 'daily', hourUTC: 6, minuteUTC: 55 },
    {},
  ],
  // Moved to four fixed UTC times a day (D379, B01-8g-1a): was every 6 h.
  [
    'prune oauth states',
    'strava:pruneOAuthStates',
    { type: 'cron', cron: '5 2,8,14,20 * * *' },
    {},
  ],
  // Added in B07-2: the person limits' emptied windows.
  ['prune person limits', 'limits:pruneExpired', { type: 'interval', hours: 1 }, {}],
  ['prune photo picker sessions', 'googlePhotos:pruneSessions', { type: 'interval', hours: 1 }, {}],
  [
    'finalize account deletions',
    'accountDeletion:finalizeDueDeletions',
    { type: 'interval', hours: 1 },
    {},
  ],
  ['erase withdrawn content', 'erasure:eraseDue', { type: 'interval', hours: 1 }, {}],
  ['settle photos erasure let go of', 'erasure:settleOwed', { type: 'interval', hours: 1 }, {}],
  [
    'retry parked erasure work',
    'erasure:retryParkedDaily',
    { type: 'daily', hourUTC: 9, minuteUTC: 40 },
    {},
  ],
  [
    'retry parked notifications',
    'notifications:retryParkedNotifications',
    { type: 'interval', hours: 1 },
    {},
  ],
  [
    'retry parked recurring work',
    'recurringJobs:retryParkedDaily',
    { type: 'daily', hourUTC: 9, minuteUTC: 50 },
    {},
  ],
  // Moved to a fixed UTC time (D379): was every 24 h.
  [
    'purge last season notifications',
    'storageHygiene:purgeLastSeasonNotifications',
    { type: 'daily', hourUTC: 6, minuteUTC: 0 },
    {},
  ],
  [
    'prompt unreported skates',
    'gpsActivities:sweepUnpromptedActivities',
    { type: 'interval', hours: 1 },
    {},
  ],
  // Added in B09-2: a watch maker's skates, invited and reminded.
  [
    'invite watch skates',
    'skateInvitations:sweepSkateInvitations',
    { type: 'interval', minutes: 5 },
    {},
  ],
  // Moved to four fixed UTC times a day (D379, B01-8g-1a): was every 6 h.
  [
    'prune weather cache',
    'storageHygiene:pruneWeatherCache',
    { type: 'cron', cron: '10 2,8,14,20 * * *' },
    {},
  ],
  // Moved to four fixed UTC times a day (D379, B01-8g-1a): was every 6 h.
  [
    'prune forecast cache',
    'storageHygiene:pruneForecastCache',
    { type: 'cron', cron: '15 2,8,14,20 * * *' },
    {},
  ],
  // Moved to fixed UTC times (D350, B01-8c): was every 168 h, then three every 24 h.
  [
    'reconcile weather cell registry',
    'weatherArchive:maybeSyncWeatherCells',
    { type: 'weekly', dayOfWeek: 'sunday', hourUTC: 5, minuteUTC: 0 },
    {},
  ],
  [
    'append daily weather archive',
    'weatherArchive:maybeRefreshFilterTier',
    { type: 'daily', hourUTC: 7, minuteUTC: 0 },
    {},
  ],
  [
    'append daily bay weather archive',
    'weatherArchive:maybeRefreshBayTier',
    { type: 'daily', hourUTC: 7, minuteUTC: 15 },
    {},
  ],
  [
    'repair weather archive gaps',
    'weatherArchive:maybeSweepGaps',
    { type: 'daily', hourUTC: 10, minuteUTC: 0 },
    {},
  ],
  // The next three moved to fixed UTC times (D379): each was every 24 h.
  [
    'sweep orphan photos',
    'storageHygiene:sweepOrphanPhotos',
    { type: 'daily', hourUTC: 6, minuteUTC: 30 },
    {},
  ],
  [
    'purge removed photos',
    'photoPurge:purgeDuePhotos',
    { type: 'daily', hourUTC: 6, minuteUTC: 20 },
    {},
  ],
  [
    'sweep photo files',
    'photoPurge:sweepPhotoFiles',
    { type: 'daily', hourUTC: 6, minuteUTC: 40 },
    {},
  ],
  // Moved to four fixed UTC times a day (D379, B01-8g-1a): was every 6 h.
  [
    'expire access alerts',
    'accessAlerts:expireLapsedAlerts',
    { type: 'cron', cron: '25 2,8,14,20 * * *' },
    {},
  ],
  // Moved to a fixed UTC time (D379): was every 24 h.
  [
    'expire departed skaters photos',
    'storageHygiene:sweepDepartedPhotos',
    { type: 'daily', hourUTC: 6, minuteUTC: 10 },
    {},
  ],
  [
    'sweep expired exports',
    'storageHygiene:sweepExpiredExports',
    { type: 'interval', hours: 1 },
    {},
  ],
  // Moved to a fixed UTC time (D412, B01-8h-2): was every 24 h.
  [
    'recompute hazard recurrence at the rollover',
    'recurrence:maybeRunRollover',
    { type: 'daily', hourUTC: 3, minuteUTC: 0 },
    {},
  ],
  // Moved to a fixed UTC time (D412, B01-8h-2): was every 24 h.
  [
    'demote inactive bodies at the rollover',
    'standing:maybeRunStandingRollover',
    { type: 'daily', hourUTC: 3, minuteUTC: 5 },
    {},
  ],
  // Moved to a fixed UTC time (D346, B01-8b): was every 24 h.
  [
    'watch for the imagery season to open',
    'imageryIngest:maybeCheckSeasonOpen',
    { type: 'daily', hourUTC: 11, minuteUTC: 30 },
    {},
  ],
  ['poll for new satellite imagery', 'imageryLive:poll', { type: 'interval', hours: 6 }, {}],
  ['pump live satellite imagery', 'imageryLive:pump', { type: 'interval', minutes: 3 }, {}],
  [
    'rebuild the live imagery index',
    'imageryLive:buildIndex',
    { type: 'interval', minutes: 10 },
    {},
  ],
  ['refresh nws alerts', 'weatherAlerts:refreshAlerts', { type: 'interval', minutes: 15 }, {}],
  ['sweep body summaries', 'waterBodies:sweepDueBodySummaries', { type: 'interval', hours: 1 }, {}],
  [
    'drain the bodies library queue',
    'bodyLibrary:drainQueue',
    { type: 'interval', minutes: 1 },
    {},
  ],
  ['turn the bodies library season', 'bodyLibrary:turnSeason', { type: 'interval', hours: 1 }, {}],
  // ⚠ Every 4 minutes (was 2) and hourly (were 3 minutes): Ma76, Ma91, D465.
  ['repair bodies library drift', 'bodyLibrary:repairDrift', { type: 'interval', minutes: 4 }, {}],
  ['repair inbox items drift', 'inboxItems:repair', { type: 'interval', hours: 1 }, {}],
  ['repair corpus tasks drift', 'corpusTaskJobs:repair', { type: 'interval', hours: 1 }, {}],
  [
    'reset lapsed suspensions',
    'peopleJobs:sweepLapsedSuspensions',
    { type: 'interval', minutes: 15 },
    {},
  ],
  [
    'retry parked suspension resets',
    'peopleJobs:retryLapsedDaily',
    { type: 'daily', hourUTC: 9, minuteUTC: 50 },
    {},
  ],
  ['repair people rows drift', 'peopleJobs:repairDrift', { type: 'interval', minutes: 10 }, {}],
  [
    'reconcile clerk ban locks',
    'clerkReconcile:run',
    { type: 'daily', hourUTC: 10, minuteUTC: 20 },
    {},
  ],
  [
    'refresh sign-in methods',
    'clerkSignInMethods:run',
    { type: 'daily', hourUTC: 10, minuteUTC: 25 },
    {},
  ],
  [
    'prune terms readings',
    'consent:pruneReadings',
    { type: 'daily', hourUTC: 10, minuteUTC: 30 },
    {},
  ],
  [
    'purge due consent records',
    'consent:purgeDue',
    { type: 'daily', hourUTC: 10, minuteUTC: 40 },
    {},
  ],
  ['compute body geometry facts', 'bodyGeo:computeDue', { type: 'interval', minutes: 5 }, {}],
  [
    'retry parked body geometry',
    'bodyGeo:computeDue',
    { type: 'interval', hours: 24 },
    { parked: true },
  ],
  ['repair body geometry drift', 'bodyGeo:repairDrift', { type: 'interval', minutes: 30 }, {}],
  // Moved to a fixed UTC time (B01-8e): was every 168 h.
  // Moved to its own module in B01-8i (no import cycle through the registry).
  [
    'find bodies missing geometry',
    'bodyGeoMissing:repairMissing',
    { type: 'weekly', dayOfWeek: 'wednesday', hourUTC: 5, minuteUTC: 0 },
    {},
  ],
  // New in B06-2: the support email ledger's 30-day purge.
  [
    'purge support email ledger',
    'supportInbound:purgeLedger',
    { type: 'daily', hourUTC: 6, minuteUTC: 45 },
    {},
  ],
  // New in B06-6: emailed images' daily sweep.
  ['sweep email images', 'emailImages:sweep', { type: 'daily', hourUTC: 6, minuteUTC: 47 }, {}],
  // New in B08-3a: the group archive's July clear.
  [
    'clear group archive',
    'groupMail:clearArchive',
    { type: 'daily', hourUTC: 6, minuteUTC: 5 },
    {},
  ],
  // New in B06: the support conversations' July clear.
  [
    'clear old support conversations',
    'supportClear:clear',
    { type: 'daily', hourUTC: 6, minuteUTC: 35 },
    {},
  ],
  // New in B10: the lake cams' checker, and the sweep of what YouTube told us.
  ['check lake cams', 'lakeCamsChecker:checkDue', { type: 'interval', minutes: 5 }, {}],
  [
    'erase old youtube data',
    'lakeCamsChecker:eraseOldYouTube',
    { type: 'daily', hourUTC: 10, minuteUTC: 35 },
    {},
  ],
  // B10 §15: a camera's earlier pictures, each at 24 hours.
  [
    'erase old camera pictures',
    'lakeCamsChecker:eraseOldPictures',
    { type: 'interval', hours: 1 },
    {},
  ],
  // New with the backbone (D347): its retention sweep.
  ['prune cron records', 'cronRunJobs:prune', { type: 'daily', hourUTC: 10, minuteUTC: 50 }, {}],
];

const MUTATION_DISPATCHER = getFunctionName(internal.cronRuns.tickMutation);
const ACTION_DISPATCHER = getFunctionName(internal.cronRuns.tickAction);

/**
 * The three crons that tick every one to four minutes, recorded sparsely (fork 1, option c); the
 * Inbox and Corpus tasks repairs left the list when they went hourly (D465).
 */
const FREQUENT = [
  'flush notification queue',
  'drain the bodies library queue',
  'repair bodies library drift',
  'invite watch skates',
];

describe('the registry is the crons as they were', () => {
  test('the same 63 names, in the same order, and the backbone’s prune after them', () => {
    expect(BEFORE).toHaveLength(63);
    expect(Object.keys(registered)).toEqual(BEFORE.map(([name]) => name));
    expect(CRON_JOBS.map((j) => j.name)).toEqual(BEFORE.map(([name]) => name));
  });

  test.each(BEFORE)('%s: same schedule, function and arguments', (name, fn, schedule, args) => {
    const entry = cronJob(name);
    expect(entry).not.toBeNull();
    expect(getFunctionName(entry?.fn as never)).toBe(fn);
    expect(entry?.args).toEqual(args);
    expect(registered[name]?.schedule).toEqual(schedule);
  });
});

describe('every registration is an entry, and every entry is registered once', () => {
  test('names are unique', () => {
    expect(new Set(CRON_JOBS.map((j) => j.name)).size).toBe(CRON_JOBS.length);
  });

  test('every registration names its dispatcher with { job } equal to its own name', () => {
    for (const [name, reg] of Object.entries(registered)) {
      const entry = cronJob(name);
      expect(entry, `${name} is registered but is not an entry`).not.toBeNull();
      expect(reg.name).toBe(entry?.kind === 'mutation' ? MUTATION_DISPATCHER : ACTION_DISPATCHER);
      expect(reg.args).toEqual([{ job: name }]);
    }
    expect(Object.keys(registered)).toHaveLength(CRON_JOBS.length);
  });

  test("each entry's kind is its function's", async () => {
    for (const entry of CRON_JOBS) {
      const [file, name] = getFunctionName(entry.fn).split(':') as [string, string];
      const load = modules[`./${file}.ts`];
      expect(load, `${entry.name}: ./${file}.ts is a module`).toBeDefined();
      const mod = (await load?.()) as Record<string, Record<string, unknown>>;
      const fn = mod[name];
      expect(fn, `${entry.name}: ${file}:${name} exists`).toBeDefined();
      expect(fn?.isInternal, entry.name).toBe(true);
      if (entry.kind === 'mutation') expect(fn?.isMutation, entry.name).toBe(true);
      else expect(fn?.isAction, entry.name).toBe(true);
    }
  });
});

describe('what each entry carries', () => {
  test('a pipeline from the list, and a retention', () => {
    for (const entry of CRON_JOBS) {
      expect(CRON_PIPELINES).toContain(entry.pipeline);
      expect([CRON_RETENTION, SEASON_CRON_RETENTION]).toContain(entry.retention);
    }
  });

  test('only the four weather archive crons and the three imagery jobs keep their runs a season', () => {
    const season = CRON_JOBS.filter((j) => j.retention === SEASON_CRON_RETENTION).map(
      (j) => j.name,
    );
    expect(season).toEqual([
      'reconcile weather cell registry',
      'append daily weather archive',
      'append daily bay weather archive',
      'repair weather archive gaps',
      'poll for new satellite imagery',
      'pump live satellite imagery',
      'rebuild the live imagery index',
    ]);
  });

  test('the four frequent crons record sparsely; every other cron records every tick', () => {
    expect(FREQUENT_CRON_RECORD).toBe('sparse');
    for (const entry of CRON_JOBS) {
      expect(entry.record, entry.name).toBe(FREQUENT.includes(entry.name) ? 'sparse' : 'every');
    }
  });

  test('the long actions announce', () => {
    const announcing = CRON_JOBS.filter((j) => j.kind === 'action' && j.announces).map(
      (j) => j.name,
    );
    expect(announcing).toEqual([
      'refresh hazard weather',
      'reconcile weather cell registry',
      'append daily weather archive',
      'append daily bay weather archive',
      'repair weather archive gaps',
      'poll for new satellite imagery',
      'pump live satellite imagery',
      'rebuild the live imagery index',
      'refresh sign-in methods',
      'compute body geometry facts',
      'retry parked body geometry',
      'check lake cams',
    ]);
  });
});

describe('the weather page’s lists (B01-8c)', () => {
  test('the seven crons Weather draws are entries, in registry order', () => {
    const order = CRON_JOBS.map((j) => j.name);
    const at = WEATHER_PAGE_JOBS.map((name) => order.indexOf(name));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The five labeled weather, plus hazard weather and the season watch, unrelabeled.
    const weather = CRON_JOBS.filter((j) => j.pipeline === 'weather').map((j) => j.name);
    expect(WEATHER_PAGE_JOBS.filter((n) => weather.includes(n))).toHaveLength(5);
    expect(cronJob('refresh hazard weather')?.pipeline).toBe('hazards');
    expect(cronJob('watch for the imagery season to open')?.pipeline).toBe('imagery');
  });

  test('the outcome rule names registered crons only: every page cron that reports but the season watch (B01-8d-1)', () => {
    const named = Object.keys(WEATHER_SUCCESS_KEYS);
    for (const name of named) expect(cronJob(name), name).toBeDefined();
    expect(named.sort()).toEqual(
      WEATHER_PAGE_JOBS.filter((n) => n !== 'watch for the imagery season to open').sort(),
    );
  });

  test('every runnable cron is on the page; the walk and the season watch are not runnable', () => {
    for (const name of WEATHER_RUNNABLE) expect(WEATHER_PAGE_JOBS).toContain(name);
    expect(WEATHER_RUNNABLE).not.toContain('reconcile weather cell registry');
    expect(WEATHER_RUNNABLE).not.toContain('watch for the imagery season to open');
  });
});

describe('the lookups', () => {
  test('cronJob finds own entries only', () => {
    expect(cronJob('expire bounties')?.name).toBe('expire bounties');
    expect(cronJob('nope')).toBeNull();
    expect(cronJob('toString')).toBeNull();
  });

  test.each<[CronJobSchedule, ReturnType<typeof cronScheduleOf>, number]>([
    [{ every: { seconds: 30 } }, { every: 30_000 }, 30_000],
    [{ every: { minutes: 3 } }, { every: 180_000 }, 180_000],
    [{ every: { hours: 168 } }, { every: 604_800_000 }, 604_800_000],
    [
      { daily: { hourUTC: 11, minuteUTC: 30 } },
      { daily: { hourUTC: 11, minuteUTC: 30 } },
      86_400_000,
    ],
    [
      { weekly: { dayOfWeek: 'monday', hourUTC: 4, minuteUTC: 5 } },
      { weekly: { dayOfWeek: 1, hourUTC: 4, minuteUTC: 5 } },
      604_800_000,
    ],
  ])('cronScheduleOf(%j)', (schedule, core, period) => {
    expect(cronScheduleOf(schedule)).toEqual(core);
    expect(cronPeriodMs(schedule)).toBe(period);
  });

  test('requireCronJob refuses an unknown name and the wrong kind', () => {
    expect(requireCronJob('expire bounties', 'mutation').name).toBe('expire bounties');
    expect(requireCronJob('pump live satellite imagery', 'action').kind).toBe('action');
    expect(() => requireCronJob('nope', 'mutation')).toThrow(/no cron named "nope"/);
    expect(() => requireCronJob('expire bounties', 'action')).toThrow(/is a mutation job/);
    expect(() => requireCronJob('pump live satellite imagery', 'mutation')).toThrow(
      /is an action job/,
    );
  });
});

describe('the dispatchers run their job (what they record: crons.test.ts)', () => {
  test('tickMutation runs a mutation job', async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(internal.cronRuns.tickMutation, { job: 'expire bounties' }),
    ).resolves.toBeNull();
  });

  test('tickAction runs an action job', async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.action(internal.cronRuns.tickAction, { job: 'pump live satellite imagery' }),
    ).resolves.toBeNull();
  });

  test('the backbone jobs answer empty on an empty database', async () => {
    const t = convexTest(schema, modules);
    // The walk's last table (reports no fold reached, since D407): nothing after it.
    await expect(
      t.mutation(internal.cronRunJobs.prune, { table: 'cronRunReports' }),
    ).resolves.toEqual({
      deleted: 0,
      more: false,
      cronReport: { worked: false, counts: { cronRunReports: 0 } },
    });
    await expect(
      t.mutation(internal.cronRunJobs.copyImageryRuns, { dryRun: true }),
    ).resolves.toEqual({ dryRun: true, copied: 0, alreadyCopied: 0, quiet: 0, more: false });
    await expect(t.mutation(internal.cronRunJobs.copyImageryRuns, {})).resolves.toMatchObject({
      dryRun: false,
    });
  });
});
