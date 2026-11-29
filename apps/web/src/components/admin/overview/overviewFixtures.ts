/**
 * Home as boards 1.1–1.3 draw it, on the pinned clock: "now" is `BOARD_NOON` (Saturday 16 January
 * 2027, noon), so every age and clock word reads the same on every runner. The boards' own day was
 * a Wednesday in October; their times keep their order and shape, moved onto this Saturday.
 *
 * Constants only — this file is reached from stories, so it reads no clock and imports no runner
 * (the Machinery card's model is the adapter's pure answer over the summary below).
 */
import { HEALTH_TITLE_OF, healthFamilyOf, healthTitleOf, healthVerdict } from '@skating/core';

import { BOARD_NOON } from '@/test/boardNow';

import type { OverviewHomeData } from './OverviewHome';
import {
  type FeedRow,
  type HealthCorpus,
  type HealthSummary,
  type HealthSummaryCron,
  type MachineryCardData,
  machineryFromSummary,
} from './overviewData';

export const NOW = BOARD_NOON;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Local midnight `days` before the board's day, plus a time of day. */
const at = (daysAgo: number, h: number, m: number) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

/** A calendar day this season (October 2026 – January 2027). */
const day = (month: number, date: number, year = month >= 6 ? 2026 : 2027) =>
  new Date(year, month, date).getTime();

/** A cron of the summary, every field as `machineryHealth.summary` sends it: on time by default. */
function summaryCron(job: string, over: Partial<HealthSummaryCron> = {}): HealthSummaryCron {
  return {
    job,
    title: healthTitleOf(job),
    family: healthFamilyOf(job) ?? 'machinery',
    pipeline: 'hygiene',
    schedule: { every: 10 * MIN },
    record: 'every',
    inputs: { lastTickAt: NOW - 2 * MIN, lastOutcome: 'worked' },
    facts: { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 },
    capped: false,
    lastRun: null,
    lastOkAt: NOW - 2 * MIN,
    lastError: null,
    openRun: null,
    verdict: healthVerdict('ok'),
    ...over,
  };
}

/** The crons the board's card draws in trouble, by what each one says (the rest are on time). */
const TROUBLE: Record<string, Partial<HealthSummaryCron>> = {
  // Quiet two hours on a ten-minute schedule: a person has to look.
  'sweep photo files': {
    inputs: { lastTickAt: at(0, 10, 0), lastOutcome: 'worked' },
    verdict: healthVerdict('stalled'),
  },
  // The third failure in a row.
  'compute body geometry facts': {
    schedule: { every: DAY },
    inputs: { lastTickAt: at(0, 4, 12), lastOutcome: 'failed' },
    facts: { failStreak: 3, lastFailedAt: at(0, 4, 12), parked: 0, failing: 0 },
    lastError: 'Storage timed out',
    verdict: healthVerdict('failed'),
  },
  // Two notifications out of tries.
  'flush notification queue': {
    schedule: { every: MIN },
    record: 'sparse',
    inputs: { lastTickAt: at(0, 11, 0), lastOutcome: 'ok', quietFloorMs: HOUR },
    facts: { failStreak: 0, lastFailedAt: at(0, 9, 17), parked: 2, failing: 0 },
    verdict: healthVerdict('parked'),
  },
  // Past its time this morning.
  'append daily weather archive': {
    schedule: { daily: { hourUTC: 7, minuteUTC: 0 } },
    inputs: { lastTickAt: at(1, 2, 0), lastOutcome: 'worked' },
    verdict: healthVerdict('late'),
  },
  // Failed once: it tries again on its own.
  'refresh hazard weather': {
    inputs: { lastTickAt: at(0, 11, 54), lastOutcome: 'failed' },
    facts: { failStreak: 1, lastFailedAt: at(0, 11, 54), parked: 0, failing: 0 },
    verdict: healthVerdict('retrying'),
  },
  // Back on its feet since a failure this morning.
  'prune forecast cache': {
    schedule: { every: HOUR },
    inputs: { lastTickAt: at(0, 11, 6), lastOutcome: 'worked' },
    facts: { failStreak: 0, lastFailedAt: at(0, 10, 6), parked: 0, failing: 0 },
    verdict: healthVerdict('retried'),
  },
  // A tick under way.
  'pump live satellite imagery': {
    schedule: { every: 3 * MIN },
    inputs: { lastTickAt: NOW - 4 * MIN, lastOutcome: 'worked', runningSince: NOW - MIN },
    verdict: healthVerdict('running'),
  },
};

/**
 * `machineryHealth.summary` as board 1.1's card reads it at noon: all 53 crons in the registry's
 * order, three that need a hand (stalled, failed three times running, parked work), three amber
 * (late, retrying, retried), the pump running, the rest on time.
 */
export const HEALTH_SUMMARY: HealthSummary = {
  answeredAt: NOW,
  crons: Object.keys(HEALTH_TITLE_OF).map((job) => summaryCron(job, TROUBLE[job])),
  running: [{ job: 'pump live satellite imagery', since: NOW - MIN }],
  counts: { needsHand: 3, retrying: 3 },
  corpus: null,
  enrichment: null,
};

/** The card's model from {@link HEALTH_SUMMARY}: the five worst, *And 48 more*. */
export const MACHINERY = machineryFromSummary(HEALTH_SUMMARY) as MachineryCardData;

/** Every cron on time: the card's quiet day. */
export const HEALTH_SUMMARY_QUIET: HealthSummary = {
  answeredAt: NOW,
  crons: Object.keys(HEALTH_TITLE_OF).map((job) => summaryCron(job)),
  running: [],
  counts: { needsHand: 0, retrying: 0 },
  corpus: null,
  enrichment: null,
};

/** The quiet day with a laptop corpus campaign running: its row, live, leads the crons on time. */
export const HEALTH_SUMMARY_CAMPAIGN: HealthSummary = {
  ...HEALTH_SUMMARY_QUIET,
  corpus: {
    runId: 'campaign-a07a' as HealthCorpus['runId'],
    label: 'Corpus campaign a07a-20261127',
    verdict: healthVerdict('running'),
    at: NOW - 2 * MIN,
  },
};

const feed = (
  id: string,
  when: number,
  actor: string | null,
  action: string,
  type: string,
  label: string,
): FeedRow => ({ id, at: when, actor, action, target: { type, id: `${type}-${id}`, label } });

export const FEED: FeedRow[] = [
  feed(
    'a1',
    at(0, 11, 41),
    'Sarah',
    'Declined request',
    'waterBodyRequest',
    'name_bay · "Shaker cove"',
  ),
  feed('a2', at(0, 11, 2), 'Teagan', 'Set curated boost 0.3', 'waterbody', 'Mascoma Lake'),
  feed('a3', at(0, 10, 20), null, 'Activated body', 'waterbody', 'Post Pond, Lyme NH'),
  feed('a4', at(0, 4, 12), null, 'Run failed', 'importRun', 'retention · orphan photos'),
  feed('a5', at(1, 22, 14), null, 'Run failed', 'importRun', 'lake_depth · VT bathymetry join'),
  feed('a6', at(1, 19, 48), 'Matt', 'Suspended 3 d', 'user', 'Rob Tremblay'),
  feed(
    'a7',
    at(1, 19, 46),
    'Matt',
    'Actioned flag · hid report',
    'report',
    'Mascoma Lake · 15 Jan',
  ),
  feed(
    'a8',
    at(1, 9, 12),
    'Teagan',
    'Saved mouth (chord)',
    'waterBodySubArea',
    'Malletts Bay · Champlain',
  ),
  feed('a9', at(2, 16, 30), 'Teagan', 'Started imagery', 'season', 'winter-2026-27'),
  feed(
    'a10',
    at(2, 11, 5),
    'Teagan',
    'Approved request',
    'waterBodyRequest',
    'unnamed pond · Groton VT',
  ),
  feed('a11', at(2, 10, 48), 'Sarah', 'Dismissed flag', 'comment', 'comment · Lake Morey report'),
  feed('a12', at(3, 21, 30), null, 'Run succeeded', 'importRun', 'landmark_seed · 237 queued'),
  feed('a13', at(3, 18, 2), 'Teagan', 'Named landmark', 'bodyLandmark', '"the Narrows" · Mascoma'),
  feed('a14', at(3, 9, 40), null, 'Watch checked', 'season', 'Upper Lake of the Clouds'),
  feed('a15', at(4, 23, 10), null, 'Rollup ran', 'season', 'season · 11 statistics'),
  feed('a16', at(4, 17, 22), 'Sarah', 'Hid comment', 'comment', 'Lake Morey · spam'),
  feed(
    'a17',
    at(4, 9, 15),
    'Teagan',
    'Ruled public access',
    'waterbody',
    'Tomhannock Reservoir · accessible',
  ),
  feed('a18', at(5, 20, 40), null, 'Run succeeded', 'importRun', 'weather cells · 41 refreshed'),
  feed('a19', at(5, 14, 2), 'Matt', 'Approved request', 'waterBodyRequest', 'activate · Post Pond'),
  feed('a20', at(5, 11, 30), 'Teagan', 'Named landmark', 'bodyLandmark', '"Black Point" · Mascoma'),
  feed('a21', at(6, 22, 5), null, 'Rollup ran', 'season', 'season · 11 statistics'),
  feed(
    'a22',
    at(6, 16, 48),
    'Sarah',
    'Declined request',
    'waterBodyRequest',
    'admit · farm pond, Etna',
  ),
  feed('a23', at(7, 8, 10), null, 'Watch checked', 'season', '2 of 3 sentinels under 32 °F'),
  feed('a24', at(8, 19, 30), 'Teagan', 'Set curated boost 0.2', 'waterbody', 'Lake Morey'),
  feed('a25', at(9, 12, 0), null, 'Run succeeded', 'importRun', 'NWS alerts · 0 active'),
];

/** Board 1.1: Home as the founder reviewed it. */
export const HOME: OverviewHomeData = {
  watch: { state: 'open', since: day(9, 3), sentinels: 2, of: 3, byRegion: false },
  winter: { state: 'not-yet', nights: 2, window: 14, needs: 10 },
  imagery: { state: 'running', granules: 0, cutterPinnedAt: day(9, 11), lastLandedAt: null },
  firstSkate: { at: null, body: null, lastWinter: { at: day(11, 6, 2025), body: 'Crystal Lake' } },
  cost: {
    total: '$75.80',
    totalSub: '$70.00 invoiced · $5.80 metered',
    services: [
      {
        id: 'hosting',
        label: 'Convex · Vercel · R2',
        amount: '$70.00',
        sub: 'R2 2.4 of 10 GB free',
        meter: { value: 2.4, max: 10, label: 'R2 storage' },
      },
      {
        id: 'ai',
        label: 'Anthropic · TypeSafe',
        amount: '$5.68',
        sub: '2.1 M tokens · $1.78 this month',
      },
      {
        id: 'compute',
        label: 'Fly · imagery cutters',
        amount: '$0.12',
        sub: '38 machine-min · all this month',
      },
      {
        id: 'open-meteo',
        label: 'Open-Meteo',
        amount: null,
        sub: 'Today 1,940 of 10,000 weighted calls',
        meter: { value: 1940, max: 10_000, label: 'Open-Meteo calls today' },
      },
      {
        id: 'ors',
        label: 'OpenRouteService',
        amount: null,
        sub: 'Today 18 of 2,000 requests',
        meter: { value: 18, max: 2000, label: 'OpenRouteService requests today' },
      },
      {
        id: 'resend',
        label: 'Resend',
        amount: null,
        sub: 'January 14 of 3,000 emails',
        meter: { value: 14, max: 3000, label: 'Resend emails this month' },
      },
    ],
    months: [
      { at: day(9, 1), hosting: 0, ai: 0, compute: 0 },
      { at: day(10, 1), hosting: 25, ai: 0, compute: 0 },
      { at: day(11, 1), hosting: 44.5, ai: 4.4, compute: 0 },
      { at: day(0, 1), hosting: 0, ai: 1.4, compute: 0.5 },
    ],
  },
  inbox: {
    lanes: {
      safety: { count: 1, capped: false },
      accessReports: { count: 3, capped: false },
      requests: { count: 6, capped: false },
      placesAsked: { count: 4, capped: false },
      drawnBodies: { count: 1, capped: false },
      contentFlags: { count: 2, capped: false },
      support: { count: 2, capped: false },
    },
    oldestOpenAt: NOW - 4 * DAY - 3 * HOUR,
    medianOpenedAt: NOW - 1.5 * DAY,
    pending: false,
  },
  corpus: {
    duplicates: { count: 283, capped: false },
    nameConflicts: { count: 412, capped: false },
    classConflicts: { count: 98, capped: false },
    orphanBays: { count: 61, capped: false },
    chordRefits: { count: 2, capped: false },
    placeNames: { count: 237, capped: false },
    // The season's pass, open and past 1 October (the status bar names it).
    preIcePass: {
      value: '3 of 10 decided',
      tone: 'warn',
      lane: 'recurrence',
      tab: null,
      overdue: true,
    },
    enrichment: { count: 58, capped: false },
    campaignAt: day(0, 12),
  },
  machinery: MACHINERY,
  people: {
    admins: { count: 2, capped: false },
    moderators: { count: 1, capped: false },
    newThisWeek: { count: 2, capped: false },
    suspended: { count: 1, capped: false },
    nextSuspensionEnds: day(0, 19),
    banned: { count: 0, capped: false },
    flaggedPeople: { count: 1, capped: false },
    appealsOpen: { count: 1, capped: false },
    leaving: { count: 0, capped: false },
    totalUsers: { count: 38, capped: false },
    pending: [],
  },
  feed: FEED,
};

/** When the feed last heard from the server on board 1.1 (live) and 1.3 (gone quiet). */
export const LAST_CHECKED_LIVE = NOW - 29_000;
export const LAST_CHECKED_QUIET = NOW - 6 * MIN - 26_000;

/** A moderator's Home: no support lane, no appeals (support is PII, D37). */
export const HOME_MODERATOR: OverviewHomeData = {
  ...HOME,
  inbox: HOME.inbox && { ...HOME.inbox, lanes: { ...HOME.inbox.lanes, support: null } },
  people: HOME.people && { ...HOME.people, appealsOpen: null },
};
