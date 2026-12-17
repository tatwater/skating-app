/**
 * **Machinery › Retention's shared facts** (B01-8g-1, D375–D380): its eighteen crons (the support
 * email ledger's purge joined in B06-2, the support images' sweep in B06-6, the group archive's July
 * clear in B08-3a, the support conversations' July clear in B06, the person-limit prune in B07-2) in the board's three groups, what each reports, the six
 * one-page prunes that now continue themselves, the daily sweeps' fixed UTC times, and the account
 * deletion chain's seven stages.
 *
 * The server's reports, the day rollup and the page read these, so neither side can disagree on a
 * count's name or a cron's group. The Convex package's tests hold them to the registry
 * (`cronJobs.ts`): every Retention cron is here once, the fixed times are the registry's, the chained
 * ones are the ones whose page function continues itself.
 */

import type { CronCountSpec, FamilyCronGroup } from './cronFamilyPage';

// The page's *How long things are kept* ruler (board 6.9), exported with Retention's other facts.
export * from './retentionRuler';

/** The Retention family's crons (core's `HEALTH_FAMILY_OF` says `retention` for each), board order. */
export const RETENTION_JOBS = [
  'finalize account deletions',
  'sweep expired exports',
  'prune photo picker sessions',
  'prune person limits',
  'prune oauth states',
  'prune weather cache',
  'prune forecast cache',
  'sweep orphan photos',
  'expire departed skaters photos',
  'purge last season notifications',
  'purge removed photos',
  'sweep photo files',
  'purge support email ledger',
  'sweep email images',
  'clear group archive',
  'clear old support conversations',
  'expire bounties',
  'expire access alerts',
] as const;
export type RetentionJob = (typeof RETENTION_JOBS)[number];

/** The board's three groups (6.9's list pane), each cron once. */
export const RETENTION_GROUPS: readonly FamilyCronGroup<RetentionJob>[] = [
  { id: 'erasesUser', jobs: ['finalize account deletions'] },
  {
    id: 'deletesForGood',
    jobs: [
      'sweep expired exports',
      'prune photo picker sessions',
      'prune person limits',
      'prune oauth states',
      'prune weather cache',
      'prune forecast cache',
      'sweep orphan photos',
      'expire departed skaters photos',
      'purge last season notifications',
      'purge removed photos',
      'sweep photo files',
      'purge support email ledger',
      'sweep email images',
      'clear group archive',
      'clear old support conversations',
    ],
  },
  { id: 'markedExpired', jobs: ['expire bounties', 'expire access alerts'] },
];

/**
 * **What each Retention cron reports** (D376): its counts, and the ones that mean it changed something.
 * `passes` is a chained job's continuations, added to its tick's run as they end (`cronRuns`'
 * `addToTickRun`); a chained job's other counts grow with them. Starting a chain that will change rows
 * counts as a change (finalize's `started`, the departed sweep's `accounts`), since the tick's own
 * transaction only hands the work out.
 */
export const RETENTION_COUNTS: Readonly<Record<RetentionJob, CronCountSpec>> = {
  'finalize account deletions': {
    keys: ['due', 'started', 'overdue', 'redacting', 'pruned'],
    changed: ['started', 'pruned'],
  },
  'sweep expired exports': { keys: ['deleted', 'kept'], changed: ['deleted'] },
  'prune photo picker sessions': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  // B07-2: a person's limit rows whose window has emptied.
  'prune person limits': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'prune oauth states': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'prune weather cache': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'prune forecast cache': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'sweep orphan photos': {
    keys: ['examined', 'owed', 'deleted', 'retained', 'kept', 'failed', 'parked', 'passes'],
    changed: ['owed', 'deleted'],
  },
  'expire departed skaters photos': {
    keys: ['accounts', 'deleted', 'kept', 'escalated', 'passes'],
    changed: ['accounts'],
  },
  'purge last season notifications': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'purge removed photos': {
    keys: ['examined', 'purged', 'retained', 'deferred', 'cleared', 'failed', 'passes'],
    changed: ['purged', 'retained', 'deferred', 'cleared'],
  },
  'sweep photo files': {
    keys: ['reconciled', 'deleted', 'passes'],
    changed: ['reconciled', 'deleted'],
  },
  'purge support email ledger': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'sweep email images': {
    keys: ['reconciled', 'gaveUp', 'deleted', 'failed', 'leftBehind', 'passes'],
    // A failed delete is not a change, as in the two photo sweeps that count one: with it in, a file
    // that never deletes would make every night a run that "worked", with nothing escalating. So a
    // night of only failed deletes records no run, in all three; an escalation for a delete that
    // keeps failing is owed.
    changed: ['reconciled', 'gaveUp', 'deleted', 'leftBehind'],
  },
  // B08-3a: the group archive's messages, then its day counter's rows (`counters`), at July 1.
  'clear group archive': {
    keys: ['deleted', 'counters', 'passes'],
    changed: ['deleted', 'counters'],
  },
  // B06: resolved support conversations past the July cutoff, erased whole; an appeal still standing
  // is held (counted, never erased) until its suspension or ban lifts. First, every conversation an
  // erase marked (an admin's, or this clear's own) and whose passes stopped part-way is finished
  // (`finished`). A conversation kept for a legal reason is passed by, counted (`legalHolds`, D458);
  // a lifted hold's record past its keep is cleared (`holdRecords`).
  'clear old support conversations': {
    keys: ['erased', 'held', 'legalHolds', 'finished', 'holdRecords', 'passes'],
    changed: ['erased', 'finished', 'holdRecords'],
  },
  'expire bounties': { keys: ['expired', 'passes'], changed: ['expired'] },
  'expire access alerts': { keys: ['expired', 'seasonExpired', 'passes'], changed: ['expired'] },
};

/**
 * **The prunes that continue themselves** — six that used to stop after one page (the founder's ruling R5, D380): each now
 * schedules its next page while a page comes back full, bounded per tick and given up on a page that
 * makes no progress or fails (`retentionChain.ts`); B07-2's person-limit prune joined them.
 */
export const RETENTION_CHAINED = [
  'prune photo picker sessions',
  'prune person limits',
  'prune oauth states',
  'prune weather cache',
  'prune forecast cache',
  'expire bounties',
  'expire access alerts',
] as const satisfies readonly RetentionJob[];
export type RetentionChainedJob = (typeof RETENTION_CHAINED)[number];

/**
 * **The daily sweeps' fixed UTC times** (the founder's ruling R4, D379; were 24-hour intervals
 * from the deploy's phase; the support email ledger's purge joined at 06:45 in B06-2). 06:00–06:40 UTC (1:00–1:40 Eastern in winter): an hour after the weekly
 * 05:00 corpus-wide walks, before the 07:00 and 07:15 weather appends, clear of 09:40–11:30's fixed
 * jobs, ten minutes apart; *sweep photo files* last, since the three before it leave files on its
 * ledger. The registry's entries must equal these (a Convex package test).
 */
export const RETENTION_DAILY_TIMES = {
  'purge last season notifications': { hourUTC: 6, minuteUTC: 0 },
  'expire departed skaters photos': { hourUTC: 6, minuteUTC: 10 },
  'purge removed photos': { hourUTC: 6, minuteUTC: 20 },
  'sweep orphan photos': { hourUTC: 6, minuteUTC: 30 },
  'sweep photo files': { hourUTC: 6, minuteUTC: 40 },
  // B06-2: the support email ledger's 30 days, after the photo sweeps and before Analytics' 06:50.
  'purge support email ledger': { hourUTC: 6, minuteUTC: 45 },
  // B06-6: emailed images' dead runs and doomed files, after the ledger and before Analytics' 06:50.
  'sweep email images': { hourUTC: 6, minuteUTC: 47 },
  // B08-3a: the group archive's July clear, beside the season's notification purge at 06:00 (the
  // same boundary, D63), before the departed skaters' photos at 06:10.
  'clear group archive': { hourUTC: 6, minuteUTC: 5 },
  // B06: resolved support conversations past the July cutoff, before the emailed images' 06:47 sweep,
  // so a file whose delete failed here is tried again the same morning.
  'clear old support conversations': { hourUTC: 6, minuteUTC: 35 },
} as const satisfies Partial<Record<RetentionJob, { hourUTC: number; minuteUTC: number }>>;

/**
 * **The five six-hourly prunes' fixed UTC times** (D379, amended at B01-8g-1a; were six-hour
 * intervals from the deploy's phase, so all five ticked at the same instant and their chains
 * contended). Each runs at `hourUTC` and six, twelve and eighteen hours after it: 02:05–02:25, then
 * 08:, 14: and 20: the same minutes, five minutes apart — clear of the weekly 05:00 walks, the 06:00–06:40
 * daily sweeps, the 07:00 and 07:15 weather appends and 09:40–11:30's fixed jobs. (The six-hourly
 * metrics rollup and the hourly crons keep their deploy's phase, which no fixed time can know.)
 */
export const RETENTION_SIX_HOURLY_TIMES = {
  'prune oauth states': { hourUTC: 2, minuteUTC: 5 },
  'prune weather cache': { hourUTC: 2, minuteUTC: 10 },
  'prune forecast cache': { hourUTC: 2, minuteUTC: 15 },
  'expire bounties': { hourUTC: 2, minuteUTC: 20 },
  'expire access alerts': { hourUTC: 2, minuteUTC: 25 },
} as const satisfies Partial<Record<RetentionJob, { hourUTC: number; minuteUTC: number }>>;

// ── The account deletion chain (D378) ─────────────────────────────────────────────────────────────

/**
 * The finalize chain's stages, in order (`accountDeletion.ts`' `STAGES`, which a Convex test holds
 * equal to this): seven since D297 added `consent`.
 */
export const DELETION_STAGES = [
  'lock',
  'redact',
  'erase',
  'tracks',
  'photos',
  'consent',
  'tombstone',
] as const;
export type DeletionStage = (typeof DELETION_STAGES)[number];

/**
 * How long a finalized deletion's record is kept past its last stage (D378): 30 days, the same as a
 * cron's run rows and the page's totals window. The record never holds an identity past finalization.
 */
export const DELETION_RECORD_KEEP_MS = 30 * 86_400_000;

/** One stage of one account's chain, as its record keeps it: counts only, never a row's content. */
export interface DeletionStageRecord {
  stage: DeletionStage;
  startedAt: number;
  /** Absent while the stage is still paging. */
  finishedAt?: number;
  /** Transactions the stage took (a stage pages at 200 rows). */
  pages: number;
  /** Rows deleted (erase, tracks, photos; and redact's unpublished recordings, abandoned uploads, bounties and edit history). */
  deleted?: number;
  /** Rows whose words were cleared (redact). */
  redacted?: number;
  /** Rows kept but cut from the account (tracks kept for a visible report, consent records). */
  severed?: number;
  /** Rows kept as they were (a photo a report or hazard shows, or one held as evidence). */
  kept?: number;
}
