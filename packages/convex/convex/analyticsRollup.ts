/**
 * The analytics rollups (Phase 07-2 / D37) — the **sweep-by-cron** half of the metric pipeline.
 *
 * Every number here is derivable from rows that are still on disk, so it's computed on a schedule
 * instead of maintained on write. That split is the whole design: charts read `metricSnapshots`, never
 * the live corpus, so a chart's cost stays flat as the corpus grows (the `listInViewport` read-cap
 * lesson from PRs #10/#11, applied before it bites). Everything in here is **bounded** — a day-scoped
 * index range, or a capped scan that logs when it truncates rather than silently charting a slice (D5).
 *
 * Three crons, on three cadences, for three different reasons:
 *
 *   - **`runRollup` (every 6h)** recomputes *today and yesterday* plus the point-in-time metrics. It
 *     doesn't do the work inline — it **fans out to per-transaction links** (since D405, 27: nine
 *     parts of each of two days and nine undated ones), so no single mutation reads past Convex's per-transaction budget
 *     even as the corpus grows. Writes replace rather than accumulate, so re-running is idempotent —
 *     near-live dashboard numbers without a separate live-query path, and a missed tick self-heals.
 *   - **`sweepCorpus` (weekly, self-chaining)** computes the two whole-corpus figures. They change
 *     only when the ETL imports or an operator re-curates, so a daily full sweep would be waste; and
 *     the water-body corpus is far past what one transaction can read, so it pages through with a
 *     cursor and schedules its own continuation.
 *   - **`pruneGateEvents` (daily)** enforces `bountyGateEvents` retention. It's the one append-per-
 *     attempt table here, and it carries `requesterId` — so bounding it is both a storage decision and
 *     a "don't keep a permanent behavioral record" one.
 *
 * `backfill` likewise self-chains one UTC day per transaction (`backfillStep`). So every entry point
 * here keeps a single transaction's read load bounded by *one* day or *one* point-in-time chunk, never
 * the whole run.
 *
 * **The record** (B01-8h-1, Machinery › Analytics; D399–D402):
 *
 * - **A rollup is a run** (A2 (a), D399). The registry hands `runRollup` its tick's clock
 *   (`passesTick`); the tick settles earlier runs' links that never reported, starts every link
 *   ({@link rollupLink}, each its own scheduled transaction, in parallel), and reports `links` and
 *   owes each one. Each link runs its work as a nested transaction (a throw rolls back that link
 *   alone, and is recorded with its class), tallies its capped scans ({@link LinkTally}), and
 *   schedules one small record as its last act (`recordLink` → `lib/rollupLinks.recordRollupLink`):
 *   the heavy transactions never touch the run row, nor since D407 do the records — each writes a
 *   report of its own, and one fold at a time adds them (`cronRunReports`).
 * - **Analytics' crons report what they changed** (D400): the coverage sweep opens its
 *   run on its last page; the two prunes report what they deleted.
 * - **The two daily prunes at fixed UTC times** (D401): core's `ANALYTICS_DAILY_TIMES`.
 * - **The prunes page under Convex's range limit and continue themselves** (D402): a
 *   page deletes at most {@link PRUNE_PAGE} rows (the sign-in days and console presence
 *   {@link SIGN_IN_PRUNE_PAGE} of each), a full page continues ({@link prunePass}) at most
 *   `CHAIN_PASSES_MAX` passes a tick, and a full page that moved nothing gives up (D380's rule).
 * - A backfill is never recorded as a run (D403): it calls the day jobs directly.
 */

import {
  ANALYTICS_COUNTS,
  ANALYTICS_ROLLUP_JOB,
  type AnalyticsJob,
  bountiesOnDay,
  CONTRADICTION_COUNT_BUCKETS,
  CONTRIBUTION_KINDS,
  changedSomething,
  countBy,
  cronReportOf,
  fulfilledExpiryRange,
  HOUR_BUCKETS,
  histogram,
  hoursBetween,
  type MetricKey,
  metricDay,
  metricDayStart,
  metricDigestOf,
  positiveReactionOf,
  REPUTATION_POINT_BUCKETS,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_KINDS,
  ROLLUP_SCANS,
  type RollupLinkKind,
  type RollupLinkTally,
  type RollupScan,
  rate,
  reportStripState,
  rollupLinkOwedUntil,
  rollupUnreportedLine,
  seasonOf,
  signInRetentionFrom,
  signInRetentionFromMs,
  standingOf,
  TEXT_LENGTH_CAPS,
  TEXT_LENGTH_KINDS,
  tallyRecorded,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import {
  addToTickRun,
  carriedAfterTick,
  carriedArg,
  nestedLimits,
  settleOwedRuns,
} from './cronRuns';
import { contributorsBetween } from './lib/contributions';
import { inboxPending } from './lib/inboxItems';
import { isListed } from './lib/listing';
import { findSnapshot, type MetricPayload, writeMetricSnapshot } from './lib/metrics';
import { OPEN_FLAG_STATUSES, readOpenFlags } from './lib/openFlags';
import { isCountedComment } from './lib/pulse';
import { r2MeterConfig } from './lib/r2Meter';
import { asFailure, errorClassOf } from './lib/readBudget';
import { type Limits, runIsolated } from './lib/recurringWork';
import {
  EMPTY_TALLY,
  type RollupLinkOutcome,
  type RollupLinkRecord,
  recordRollupLink,
  wireOutcome,
} from './lib/rollupLinks';
import { continuesHere } from './lib/sharedJobs';
import {
  resolvedTicketItems,
  ticketItemOpenDuring,
  ticketItemsFiled,
  waitingTicketItems,
} from './lib/supportItems';
import { literals } from './lib/validators';
import {
  CHAIN_PASSES_MAX,
  type ChainPageResult,
  settleCutOffPass,
  stuckPage,
} from './retentionChain';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Ceilings on any single scan. Far above real alpha volume; their job is to make a runaway impossible
 * rather than to be reached. Hitting one is logged, never silent (D5) — a chart drawn from a truncated
 * scan is worse than a missing chart, because it looks authoritative — and, since B01-8h-1, counted
 * on the rollup's run (`capsHit`, the link's `fullest` and `partial`).
 *
 * Each cap bounds ONE job's scan, and every job is its own transaction (the entry points fan out /
 * self-chain — see the module note), so a cap sits comfortably under Convex's per-transaction read
 * budget with a single day or point-in-time chunk in flight. The cap is a runaway-backstop, not the
 * real ceiling; the fan-out is what keeps the transaction safe.
 *
 * One object, read at each call, so a test can lower a cap to reach it without thousands of rows
 * (and must put it back): `day` the day-scoped scans, `profile` the profile scan behind the two
 * distribution histograms, `window` the trailing-window scans (point events, the bounty
 * funnel), `reportWindow` the trailing-window scans whose rows are mostly reports (strip coverage,
 * active contributors), `orphans` each of the orphaned photos' three scans, `joins` the hazards a
 * day's confirmations read one by one.
 *
 * **A link at all its caps stays under half a transaction** (B01-8h-1's proof, D405): the day, the
 * pulse, the activity and the operational chunks each read past Convex's 32,000 documents (or near
 * them) with every scan at its cap, so each is split by scan into links of at most core's
 * `ROLLUP_LINK_DOCUMENTS_BOUND` (each link's {@link LinkTally.reads} at its caps, a test) and about
 * half the 16 MiB at the proof's report size (~1 KB). Four caps drop to keep a link there, each
 * marking its metric partial past it, never a slice written as the whole:
 *
 * - `reportWindow` 8,000 (was `window`'s 10,000): strip coverage past 8,000 visible reports in 30
 *   days, active contributors past 8,000 contributions in 7 days — 10,000 reports are ~10 MiB;
 * - `orphans` 4,000 each (were 10,000): the orphaned photos' count needs the photos and every
 *   reference to them in one read, so it can't be split — past 4,000 photos in 30 days, or 4,000
 *   reports or hazards in 31;
 * - `joins` 2,000: a day's confirmations read each hazard once, an index range each — 5,000 were
 *   past Convex's 4,096 ranges (the old day job had the same failure) — past 2,000 hazards
 *   confirmed in a day.
 */
export const ROLLUP_CAPS = {
  day: 5_000,
  profile: 5_000,
  window: 10_000,
  reportWindow: 8_000,
  orphans: 4_000,
  joins: 2_000,
};

/** How long a `bountyGateEvents` row is kept. Long enough to tune a season; short enough not to be a record. */
export const GATE_EVENT_RETENTION_DAYS = 180;

/** Trailing window for the bounty outcome funnel — long enough to include expiries at a 30d lifetime. */
const BOUNTY_FUNNEL_DAYS = 90;
/** Trailing window for point-source composition, time-to-fulfillment, and strip coverage. */
const TRAILING_30_DAYS = 30;
/** The "are people still showing up?" window behind `active_contributors`. */
const ACTIVE_CONTRIBUTOR_DAYS = 7;

/**
 * **What one rollup link did, as it goes** (A2 (a)): every capped read in this module reports here —
 * the scan by kind (core's `ROLLUP_SCANS`, never a day, an id or a name), the rows it kept against
 * its cap, and whether the cap stopped it — and every metric row written. {@link LinkTally.result}
 * is the link's `RollupLinkTally`: `fullest` the scan nearest its cap (none while every scan read
 * nothing), `partial` the metrics written from a scan that stopped short (a slice written as the
 * whole; the pulse's capped counts save no number instead, and aren't listed).
 *
 * A caller outside a recorded link (the backfill, a direct job) gets a tally nobody reads.
 */
export class LinkTally {
  metrics = 0;
  scans = 0;
  capsHit = 0;
  fullest: { scan: RollupScan; rows: number; cap: number } | null = null;
  readonly partial = new Set<MetricKey>();
  /** The metric keys written (a test holds them to core's `rollupLinkMetrics`). */
  readonly written = new Set<MetricKey>();
  /**
   * The most documents the link's capped scans can read, every one at its cap (D405): what a test
   * holds under core's `ROLLUP_LINK_DOCUMENTS_BOUND`. Not stored.
   */
  reads = 0;

  /**
   * One capped read: `rows` it read (kept at most `cap`), whether the cap stopped it, and the most
   * documents it can read (`reads`: the cap, one more for a read that asks one past it, twice the
   * cap for one that joins each row).
   */
  scan(scan: RollupScan, rows: number, cap: number, hit: boolean, reads = cap): void {
    this.scans++;
    this.reads += reads;
    if (hit) this.capsHit++;
    const kept = Math.min(rows, cap);
    if (kept === 0 || cap <= 0) return;
    const f = this.fullest;
    if (f === null || kept / cap > f.rows / f.cap) this.fullest = { scan, rows: kept, cap };
  }

  /** Metrics written from a scan that stopped short. */
  short(metrics: readonly MetricKey[]): void {
    for (const m of metrics) this.partial.add(m);
  }

  wrote(metric: MetricKey): void {
    this.metrics++;
    this.written.add(metric);
  }

  result(): RollupLinkTally & { partial: MetricKey[] } {
    return {
      metrics: this.metrics,
      scans: this.scans,
      capsHit: this.capsHit,
      fullest: this.fullest === null ? null : { ...this.fullest },
      partial: [...this.partial],
    };
  }
}

/** A metric row written, and counted on the link's tally. */
async function put(
  ctx: MutationCtx,
  tally: LinkTally,
  metric: MetricKey,
  date: string,
  payload: MetricPayload,
): Promise<void> {
  await writeMetricSnapshot(ctx, metric, date, payload);
  tally.wrote(metric);
}

/**
 * `.take(cap)` with the truncation surfaced: logged (D5) and tallied by its kind; a read the cap
 * stopped marks `partial` the metrics written from it. Every truncating scan in this module goes
 * through it.
 */
async function capped<T>(
  rows: Promise<T[]>,
  cap: number,
  scan: RollupScan,
  tally: LinkTally,
  partial: readonly MetricKey[],
  reads = cap,
): Promise<T[]> {
  const out = await rows;
  const hit = out.length >= cap;
  tally.scan(scan, out.length, cap, hit, reads);
  if (hit) {
    console.warn(
      `analyticsRollup: ${scan} hit the ${cap}-row scan cap — its metric is computed from a partial slice.`,
    );
    tally.short(partial);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Day-scoped rollups — "what happened on this UTC day"
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute every day-scoped metric for one UTC day. Split out from the point-in-time metrics because
 * only these are replayable: their inputs are timestamped rows, so the backfill runs this same code
 * over past days and lands on the same numbers the live job would have.
 *
 * **Five parts, each its own link** (D405): {@link rollupDayActivity}, {@link rollupDayGate},
 * {@link rollupDayHazards}, {@link rollupDayFlags} and {@link rollupDaySupport}. Together, with
 * every scan at its cap, they read some 60,000 documents — nearly twice what one transaction may —
 * so the tick and the backfill run each as its own transaction. This runs all five in one, for a
 * job scheduled before the split (`rollupDayJob`) and for tests at small volume.
 *
 * `cap` bounds the three reads the pulse's rule governs (reports, signups, hazards), so a test can
 * reach it without thousands of rows.
 */
export async function rollupDay(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  await rollupDayActivity(ctx, date, cap, tally);
  await rollupDayGate(ctx, date, tally);
  await rollupDayHazards(ctx, date, cap, tally);
  await rollupDayFlags(ctx, date, tally);
  await rollupDaySupport(ctx, date, tally);
}

/**
 * A day's reports and sign-ups — two of the Metrics pulse's strips, so they follow the pulse's rule
 * (`rollupPulseDay`): a count whose read hits `cap` is saved with no number, never as the day. At
 * its caps, 10,002 documents (some 7.4 MiB at the proof's report size).
 */
export async function rollupDayActivity(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  // --- Activity -------------------------------------------------------------
  // Reports are keyed on **skate-end time**, not creation: the number that matters is how much ice
  // got read that day, and an offline report that syncs on Tuesday still describes Monday's ice.
  const reports = await wholeDay(
    ctx.db
      .query('reports')
      .withIndex('by_moderation_and_skate_end_time', (q) =>
        q.eq('moderationStatus', 'visible').gte('skateEndTime', from).lt('skateEndTime', to),
      ),
    cap,
    'reports',
    tally,
  );
  await put(
    ctx,
    tally,
    'reports_created',
    date,
    reports === null ? NOT_RECORDED : { scalar: reports.length },
  );

  // The accounts strip adds these days up, so a partial day here would undercount its total.
  const signups = await wholeDay(
    ctx.db
      .query('profiles')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'signups',
    tally,
  );
  await put(
    ctx,
    tally,
    'signups',
    date,
    signups === null ? NOT_RECORDED : { scalar: signups.length },
  );
}

/**
 * A day's bounty-gate decisions and hazard confirmations (each joined to its hazard, at most
 * {@link ROLLUP_CAPS}`.joins` hazards). At its caps, 12,000 documents and some 2,100 index ranges.
 */
export async function rollupDayGate(
  ctx: MutationCtx,
  date: string,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const scanCap = ROLLUP_CAPS.day;

  // --- Bounty gate ----------------------------------------------------------
  const gateEvents = await capped(
    ctx.db
      .query('bountyGateEvents')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to))
      .take(scanCap),
    scanCap,
    'bountyGateEvents',
    tally,
    ['bounty_gate_decisions', 'bounty_weather_reopen_rate', 'bounty_cap_hit_rate'],
  );
  await put(ctx, tally, 'bounty_gate_decisions', date, {
    meta: countBy(gateEvents.map((e) => e.decision)),
    scalar: gateEvents.length,
  });
  await put(ctx, tally, 'bounty_weather_reopen_rate', date, {
    scalar: rate(gateEvents.filter((e) => e.weatherReopened).length, gateEvents.length),
  });
  await put(ctx, tally, 'bounty_cap_hit_rate', date, {
    scalar: rate(gateEvents.filter((e) => e.decision === 'capped').length, gateEvents.length),
  });

  // --- Hazard confirmations -------------------------------------------------
  // Joined back to the hazard for its type and first-report time: the per-type verdict mix and the
  // age at which confirmations arrive are the only empirical check on the whole D52 decay table.
  const confirmations = await capped(
    ctx.db
      .query('hazardConfirmations')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to))
      .take(scanCap),
    scanCap,
    'hazardConfirmations',
    tally,
    ['hazard_confirm_outcomes', 'hazard_age_at_confirm_h'],
  );
  const outcomes: Record<string, number> = {};
  const confirmAges: number[] = [];
  // Each hazard read once, at most `joins` of them: every read is an index range, and 5,000 would
  // pass Convex's 4,096 (the proof, D405). A day confirming more hazards than that is written short.
  const joinCap = ROLLUP_CAPS.joins;
  const joined = new Map<Id<'hazards'>, Doc<'hazards'> | null>();
  let joinsShort = false;
  for (const c of confirmations) {
    let hazard = joined.get(c.hazardId);
    if (hazard === undefined) {
      if (joined.size >= joinCap) {
        joinsShort = true;
        continue;
      }
      hazard = await ctx.db.get(c.hazardId);
      joined.set(c.hazardId, hazard);
    }
    if (!hazard) continue;
    const key = `${hazard.type}:${c.verdict}`;
    outcomes[key] = (outcomes[key] ?? 0) + 1;
    confirmAges.push(hoursBetween(hazard.firstReportedAt, c.createdAt));
  }
  tally.scan('confirmedHazards', joined.size, joinCap, joinsShort);
  if (joinsShort) {
    console.warn(
      `analyticsRollup: confirmedHazards hit the ${joinCap}-row scan cap — its metrics are computed from a partial slice.`,
    );
    tally.short(['hazard_confirm_outcomes', 'hazard_age_at_confirm_h']);
  }
  await put(ctx, tally, 'hazard_confirm_outcomes', date, { meta: outcomes });
  await put(ctx, tally, 'hazard_age_at_confirm_h', date, {
    buckets: histogram(confirmAges, HOUR_BUCKETS),
  });
}

/**
 * A day's hazards: those made (the pulse's rule, as {@link rollupDayActivity}'s: `cap` bounds it), its
 * merges, and the season's recurrence clusters. At its caps, 15,001 documents.
 */
export async function rollupDayHazards(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const scanCap = ROLLUP_CAPS.day;

  const hazards = await wholeDay(
    ctx.db
      .query('hazards')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'hazards',
    tally,
  );
  await put(
    ctx,
    tally,
    'hazards_created',
    date,
    hazards === null ? NOT_RECORDED : { scalar: hazards.length },
  );

  // --- Hazard merges (A05c / D80) -------------------------------------------
  // Auto-merge is the one mechanism in the phase that changes a row without a human, and the unmerge
  // rate is the only empirical check on its bar. Read off the audit table's day slice — every merge
  // writes a row precisely so this can be counted rather than guessed.
  // The day's audit rows on hazards (every merge and unmerge is one, `lib/hazardMerge`), at most the
  // cap of them: a filter in the query would read every action of the day past it, unbounded.
  const hazardActions = await capped(
    ctx.db
      .query('moderationActions')
      .withIndex('by_target_type_time', (q) =>
        q.eq('targetType', 'hazard').gte('createdAt', from).lt('createdAt', to),
      )
      .take(scanCap),
    scanCap,
    'hazardMerges',
    tally,
    ['hazard_merges'],
  );
  const merges: Record<string, number> = {};
  for (const action of hazardActions) {
    if (action.action !== 'merge_hazards' && action.action !== 'unmerge_hazards') continue;
    // Split automatic from moderator-initiated: a moderator merging two pins by hand is a healthy
    // signal, and an automatic merge they later undo is the one that says the bar is wrong.
    const key =
      action.action === 'unmerge_hazards'
        ? 'unmerged'
        : action.actorId === undefined
          ? 'merged:automatic'
          : 'merged:moderator';
    merges[key] = (merges[key] ?? 0) + 1;
  }
  await put(ctx, tally, 'hazard_merges', date, { meta: merges });

  // --- Cross-season recurrence (A05c / D78) --------------------------------
  // A distribution rather than a count, because the number an operator actually needs is "how many
  // patterns would go public if I moved the bar", and that is only answerable as a histogram. Read off
  // the precomputed table for the current season — bounded by clusters, never by the hazard corpus.
  const clusters = await capped(
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_computed_season_and_priority', (q) =>
        q.eq('computedForSeason', seasonOf(to - 1)),
      )
      .take(scanCap),
    scanCap,
    'recurrenceClusters',
    tally,
    ['recurrence_clusters_by_seasons'],
  );
  const bySeasons: Record<string, number> = {};
  for (const cluster of clusters) {
    // Suppressed and promoted rows are excluded: neither can ever go public, so counting them would
    // inflate the very number this chart exists to make honest.
    if (cluster.suppressedAt !== undefined || cluster.promotedToFeatureId !== undefined) continue;
    const key = `${Math.min(cluster.seasonsObserved.length, cluster.windowSeasons)} of ${cluster.windowSeasons}`;
    bySeasons[key] = (bySeasons[key] ?? 0) + 1;
  }
  await put(ctx, tally, 'recurrence_clusters_by_seasons', date, { meta: bySeasons });
}

/** A day's flags resolved, actioned and dismissed. At its caps, 10,000 documents. */
export async function rollupDayFlags(
  ctx: MutationCtx,
  date: string,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const scanCap = ROLLUP_CAPS.day;

  // --- Operational latency --------------------------------------------------
  // Read off `by_status_resolved_at` per terminal status, so the scan touches only the flags resolved
  // on this day. `actioned`/`dismissed` accumulate forever; a scan of all of them would grow unbounded.
  const resolvedFlags: Doc<'contentFlags'>[] = [];
  for (const [status, scan] of [
    ['actioned', 'actionedFlags'],
    ['dismissed', 'dismissedFlags'],
  ] as const) {
    resolvedFlags.push(
      ...(await capped(
        ctx.db
          .query('contentFlags')
          .withIndex('by_status_resolved_at', (q) =>
            q.eq('status', status).gte('resolvedAt', from).lt('resolvedAt', to),
          )
          .take(scanCap),
        scanCap,
        scan,
        tally,
        ['flag_time_to_resolution_h'],
      )),
    );
  }
  await put(ctx, tally, 'flag_time_to_resolution_h', date, {
    buckets: histogram(
      resolvedFlags.map((f) => hoursBetween(f.createdAt, f.resolvedAt ?? f.createdAt)),
      HOUR_BUCKETS,
    ),
  });
}

/**
 * **A support metric while the Inbox is still filing**: saved with no number, so the day reads *not
 * recorded* — the pulse's rule for a count that can't be whole ({@link NOT_RECORDED}), with its own
 * mark, since no read hit a cap. The support metrics count tickets by their Inbox items, and until the
 * Inbox has filed everything (`lib/inboxItems.inboxPending`: its backfill done, no source it couldn't
 * file still owed — the one rule Keeping up's *now* reads too) a count would leave tickets out. A day
 * saved so is replaced by the next run that finds the Inbox whole while the day is still re-measured
 * (today and yesterday); a day that ages out first stays not recorded, never a short count. Written
 * only through {@link putNotReady}, never over a number.
 */
const NOT_READY = { meta: { notReady: true } } as const;

/**
 * **A support metric's day while the Inbox is not ready**, which never destroys a number. Nothing is
 * measured while the Inbox is not ready. A day that already has a row with a number keeps it
 * untouched: a number saved while the Inbox was ready is never replaced by *not recorded*, so a day
 * on which readiness was lost partway keeps its last whole measurement — which can be short of the
 * day's end (the hours after it were never measured). A day with no row, or a row with no number (an
 * earlier `notReady`, or a read that hit its cap), is saved as {@link NOT_READY}. The depth can't be
 * replayed, so a number overwritten here would be gone for good. Either way the day has its row, and
 * it is counted on the link's tally as this run's. One point read per day and metric.
 */
async function putNotReady(
  ctx: MutationCtx,
  tally: LinkTally,
  metric: MetricKey,
  date: string,
): Promise<void> {
  const had = await findSnapshot(ctx, metric, date);
  if (had !== null && !metricDigestOf(had).notRecorded) {
    tally.wrote(metric);
    return;
  }
  await put(ctx, tally, metric, date, NOT_READY);
}

/**
 * A day's support tickets opened and resolved. At its caps, 10,000 documents — each a ticket's Inbox
 * item (`lib/supportItems`, at most `ROW_MAX.supportItem`), never the ticket, whose body and email
 * text weigh tens of kilobytes at worst: 5,000 tickets would be past Convex's 16 MiB many times over.
 * Until the Inbox is whole nothing is scanned, and each is saved with no number ({@link NOT_READY})
 * unless the day already has one, which stands ({@link putNotReady}) — the backfill's replay too.
 */
export async function rollupDaySupport(
  ctx: MutationCtx,
  date: string,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  if (await inboxPending(ctx)) {
    await putNotReady(ctx, tally, 'support_volume', date);
    await putNotReady(ctx, tally, 'support_time_to_resolution_h', date);
    return;
  }
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const scanCap = ROLLUP_CAPS.day;

  const filed = await capped(
    ticketItemsFiled(ctx, scanCap, from, to),
    scanCap,
    'supportTickets',
    tally,
    ['support_volume'],
  );
  await put(ctx, tally, 'support_volume', date, {
    meta: countBy(filed.map((item) => item.facet)),
    scalar: filed.length,
  });

  const resolved = await capped(
    resolvedTicketItems(ctx, scanCap, from, to),
    scanCap,
    'resolvedTickets',
    tally,
    ['support_time_to_resolution_h'],
  );
  await put(ctx, tally, 'support_time_to_resolution_h', date, {
    buckets: histogram(
      resolved.map((item) => hoursBetween(item.filedAt, item.decidedAt ?? item.filedAt)),
      HOUR_BUCKETS,
    ),
  });
}

/**
 * The Overview's daily pulse (B01, Metrics' *Each day*): the day's comments, report photos, kudos,
 * sign-ins and contributors. Replayable like the rest of the day, so the day backfill fills a past
 * season from the rows still on disk — except sign-ins before their record began, which stay
 * unwritten (read as *not recorded*, never as a day nobody came).
 *
 * Its own transaction (`rollupPulseDayJob`), beside `rollupDay`'s: each day job stays one day's
 * scans. A contributor is anyone with a standing contribution this day (`lib/contributions`, D253):
 * a report whose skate ended on it, or a hazard, an access alert, a "not publicly accessible" report,
 * a put-in placed or a corpus request made on it. Comments are not contributions.
 *
 * A count whose read hits `cap` is saved with **no number** (`meta.capped`), and the other fields of
 * the day still save: a slice of a day is never written as the day, and the chart draws that day
 * *Not recorded yet*. A day's rows only grow, so under the same cap a re-run (the next tick, the
 * backfill) caps again: the gap is filled only by a run under a higher cap. `cap` is a parameter so
 * a test can reach it without thousands of rows.
 */
export async function rollupPulseDay(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  await rollupPulseCounts(ctx, date, cap, tally);
  await rollupPulsePeople(ctx, date, cap, tally);
}

/**
 * The pulse's comments, photos and kudos for one UTC day: its `pulse` link (D405). At its caps,
 * 15,003 documents.
 */
export async function rollupPulseCounts(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;

  // Each read is the day's rows or `null` (capped); every check below is against `null`.
  const comments = await wholeDay(
    ctx.db
      .query('comments')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'comments',
    tally,
  );
  const counted = comments === null ? null : comments.filter(isCountedComment);
  await put(
    ctx,
    tally,
    'comments_created',
    date,
    counted === null
      ? NOT_RECORDED
      : { scalar: counted.length, meta: { reports: new Set(counted.map((c) => c.reportId)).size } },
  );

  // A photo counts once it belongs to a report: an upload never attached is not a contribution.
  const uploads = await wholeDay(
    ctx.db
      .query('photos')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'photos',
    tally,
  );
  const photos = uploads === null ? null : uploads.filter((p) => p.reportId !== undefined);
  await put(
    ctx,
    tally,
    'photos_added',
    date,
    photos === null
      ? NOT_RECORDED
      : { scalar: photos.length, meta: { reports: new Set(photos.map((p) => p.reportId)).size } },
  );

  // Kudos are positive reactions (the founder, 2026-11-13): a thumbs-down is never counted.
  const ratings = await wholeDay(
    ctx.db
      .query('reportRatings')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'ratings',
    tally,
  );
  const kinds =
    ratings === null
      ? null
      : ratings.flatMap((r) => {
          const kind = positiveReactionOf(r.verdict);
          return kind === null ? [] : [kind];
        });
  await put(
    ctx,
    tally,
    'positive_reactions',
    date,
    kinds === null ? NOT_RECORDED : { scalar: kinds.length, meta: countBy(kinds) },
  );
}

/**
 * The pulse's contributors and sign-ins for one UTC day: its `pulsePeople` link (D405). At its
 * caps, 10,007 documents.
 */
export async function rollupPulsePeople(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const contributors = await contributorsBetween(ctx, from, to, cap);
  // Its rows are read across six kinds of contribution, sharing the cap (one more each to tell it
  // stopped short); the people it found stand for them.
  tally.scan(
    'contributors',
    contributors.capped ? cap : contributors.people.size,
    cap,
    contributors.capped,
    cap + CONTRIBUTION_KINDS.length,
  );
  if (contributors.capped) warnCapped('contributors', cap);
  await put(
    ctx,
    tally,
    'daily_contributors',
    date,
    contributors.capped ? NOT_RECORDED : { scalar: contributors.people.size },
  );

  // Sign-ins are forward-only (B01-1): a day before the record's first row was never measured.
  const firstRecorded = await ctx.db.query('signInDays').withIndex('by_day').first();
  if (firstRecorded !== null && firstRecorded.day <= date) {
    const signIns = await wholeDay(
      ctx.db.query('signInDays').withIndex('by_day', (q) => q.eq('day', date)),
      cap,
      'signIns',
      tally,
    );
    await put(
      ctx,
      tally,
      'signed_in',
      date,
      signIns === null ? NOT_RECORDED : { scalar: signIns.length },
    );
  }
}

/**
 * One UTC day of the bounties row (B01-2b): `bounties_posted` and `bounties_fulfilled`. Its own
 * transaction (`rollupBountiesDayJob`, scheduled by the pulse day's job), so the pulse day's reads and
 * these two stay well inside Convex's documents-scanned limit at their caps.
 *
 * Posted is the day's range on `by_created_at`. A bounty is fulfilled only while it is open, and the
 * sweep closes an open one within hours of `expiresAt`, so every bounty fulfilled on the day expires in
 * `fulfilledExpiryRange` (bounded both ends, so a past day's backfill never reads every bounty fulfilled
 * since): that range of `by_status_expires`, then the day's stamps (`bountyDays`). A count whose read
 * hits `cap` saves no number, as the pulse's do.
 */
export async function rollupBountiesDay(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const from = metricDayStart(date);
  const to = from + DAY_MS;
  const posted = await wholeDay(
    ctx.db
      .query('bounties')
      .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to)),
    cap,
    'bountiesPosted',
    tally,
  );
  await put(
    ctx,
    tally,
    'bounties_posted',
    date,
    posted === null ? NOT_RECORDED : { scalar: bountiesOnDay(posted, from, to).posted },
  );
  const expiring = fulfilledExpiryRange(from, to);
  const fulfilled = await wholeDay(
    ctx.db
      .query('bounties')
      .withIndex('by_status_expires', (q) =>
        q.eq('status', 'fulfilled').gte('expiresAt', expiring.from).lt('expiresAt', expiring.to),
      ),
    cap,
    'bountiesFulfilled',
    tally,
  );
  await put(
    ctx,
    tally,
    'bounties_fulfilled',
    date,
    fulfilled === null ? NOT_RECORDED : { scalar: bountiesOnDay(fulfilled, from, to).fulfilled },
  );
}

/** A pulse field whose read hit its cap: no number, so the day reads *not recorded*, never a floor. */
const NOT_RECORDED = { meta: { capped: true } } as const;

function warnCapped(scan: RollupScan, cap: number): void {
  console.warn(
    `analyticsRollup: ${scan} hit the ${cap}-row scan cap — saved as not recorded rather than a partial count.`,
  );
}

/**
 * A day's rows, or `null` when `cap` is what stopped the read (tallied by its kind; nothing written
 * from it is partial, since a capped read saves no number). It asks for one row past the cap, so a
 * day with exactly `cap` rows is whole, not capped.
 */
async function wholeDay<T>(
  query: { take(n: number): Promise<T[]> },
  cap: number,
  scan: RollupScan,
  tally: LinkTally,
): Promise<T[] | null> {
  const rows = await query.take(cap + 1);
  tally.scan(scan, rows.length, cap, rows.length > cap, cap + 1);
  if (rows.length <= cap) return rows;
  warnCapped(scan, cap);
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Point-in-time rollups — "what is true right now", stamped on today
// ─────────────────────────────────────────────────────────────────────────────

// The point-in-time metrics are stamped on *today* and simply overwritten by the next tick — the
// series is a record of what each day looked like when we last measured it, not a replayable history
// (a histogram of *current* reputation can't be reconstructed for last Tuesday). They're split into
// three functions of roughly equal read weight so each can run as its own scheduled mutation and stay
// well inside Convex's per-transaction read budget (see the scan-cap note above); `runRollup` and
// `backfill` fan them out rather than calling all three in one transaction.

/**
 * Contributor distributions — one full-`profiles` scan, two histograms — and where the trailing
 * month's points came from: the trust group's metrics, one link (D405). At its caps, 15,001
 * documents.
 */
async function rollupDistributions(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const date = metricDay(now);
  const cap = ROLLUP_CAPS.profile;
  // Deleted accounts are excluded: a distribution meant to answer "do the class thresholds spread
  // people?" shouldn't be diluted by rows that represent nobody.
  // One past the cap, so exactly the cap is a whole count, never "N+" (B01-3c).
  const scanned = await ctx.db.query('profiles').take(cap + 1);
  const short = scanned.length > cap;
  tally.scan('profiles', scanned.length, cap, short, cap + 1);
  if (short) {
    console.warn(
      `analyticsRollup: profiles hit the ${cap}-row scan cap — its metric is computed from a partial slice.`,
    );
    tally.short(['accounts_total', 'reputation_points_hist', 'contradiction_count_hist']);
  }
  const profiles = scanned.slice(0, cap);
  const live = profiles.filter((p) => p.status !== 'deleted');
  // Every account that exists, for the Overview's *N users* and Metrics' *total*. A floor once the
  // scan stops short, and it says so.
  await put(ctx, tally, 'accounts_total', date, {
    scalar: live.length,
    ...(short ? { meta: { capped: true } } : {}),
  });
  await put(ctx, tally, 'reputation_points_hist', date, {
    buckets: histogram(
      live.map((p) => p.reputationPoints),
      REPUTATION_POINT_BUCKETS,
    ),
    scalar: live.length,
  });
  await put(ctx, tally, 'contradiction_count_hist', date, {
    buckets: histogram(
      live.map((p) => p.contradictionCount ?? 0),
      CONTRADICTION_COUNT_BUCKETS,
    ),
    scalar: live.length,
  });

  // Summed by *delta*, not by row count: the question is which reasons the points came from, and
  // POINT_WEIGHTS deliberately makes a corroboration worth more than a submission.
  const windowCap = ROLLUP_CAPS.window;
  const pointEvents = await capped(
    ctx.db
      .query('pointEvents')
      .withIndex('by_created_at', (q) => q.gte('createdAt', now - TRAILING_30_DAYS * DAY_MS))
      .take(windowCap),
    windowCap,
    'pointEvents',
    tally,
    ['point_source_composition'],
  );
  const bySource: Record<string, number> = {};
  for (const e of pointEvents) bySource[e.reason] = (bySource[e.reason] ?? 0) + e.delta;
  await put(ctx, tally, 'point_source_composition', date, { meta: bySource });
}

/**
 * People still showing up: the trailing week's contributors, its `activeContributors` link (D405).
 * At its caps, 8,006 documents.
 */
async function rollupActiveContributors(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const date = metricDay(now);
  const cap = ROLLUP_CAPS.reportWindow;

  // Distinct people with a standing contribution in the trailing window — the one rule every
  // contributors figure reads (D253): a person who did two kinds is one contributor.
  const since = now - ACTIVE_CONTRIBUTOR_DAYS * DAY_MS;
  const { people: contributors, capped: contributorsCapped } = await contributorsBetween(
    ctx,
    since,
    now + 1,
    cap,
  );
  // Its rows are read across six kinds of contribution; the people it found stand for them.
  tally.scan(
    'activeContributors',
    contributorsCapped ? cap : contributors.size,
    cap,
    contributorsCapped,
    cap + CONTRIBUTION_KINDS.length,
  );
  if (contributorsCapped) {
    console.warn(
      `analyticsRollup: activeContributors hit the ${cap}-row scan cap — computed from a partial slice.`,
    );
    tally.short(['active_contributors']);
  }
  await put(ctx, tally, 'active_contributors', date, { scalar: contributors.size });
}

/**
 * The bounty funnel over the trailing 90 days, and the time to fulfill one over 30: its
 * `bountyFunnel` link (D405). At its caps, 10,000 documents.
 */
async function rollupBountyFunnel(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const date = metricDay(now);
  const cap = ROLLUP_CAPS.window;
  const bounties = await capped(
    ctx.db
      .query('bounties')
      .withIndex('by_created_at', (q) => q.gte('createdAt', now - BOUNTY_FUNNEL_DAYS * DAY_MS))
      .take(cap),
    cap,
    'bountyFunnel',
    tally,
    ['bounty_outcomes', 'bounty_time_to_fulfillment_h'],
  );
  await put(ctx, tally, 'bounty_outcomes', date, {
    meta: countBy(bounties.map((b) => b.status)),
    scalar: bounties.length,
  });
  // Forward-only: bounties fulfilled before `fulfilledAt` shipped carry no timestamp and are left out
  // rather than guessed at from `_creationTime` — a fabricated duration would read as real data.
  const fulfillmentHours = bounties
    .filter((b) => b.fulfilledAt !== undefined && b.fulfilledAt >= now - TRAILING_30_DAYS * DAY_MS)
    .map((b) => hoursBetween(b.createdAt, b.fulfilledAt as number));
  await put(ctx, tally, 'bounty_time_to_fulfillment_h', date, {
    buckets: histogram(fulfillmentHours, HOUR_BUCKETS),
    scalar: fulfillmentHours.length,
  });
}

/**
 * Operational health — the flag queue's depth and age: its `operational` link (D405; strip
 * coverage, the support queue and the orphaned photos are links of their own). At its caps, 5,001
 * documents.
 */
async function rollupOperational(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const date = metricDay(now);
  const cap = ROLLUP_CAPS.day;

  // Open flags — the one definition every count of open flags reads (`lib/openFlags`).
  const { flags: openFlags, capped: flagsCapped } = await readOpenFlags(ctx, cap);
  tally.scan(
    'openFlags',
    openFlags.length,
    cap,
    flagsCapped,
    OPEN_FLAG_STATUSES.length * (cap + 1),
  );
  if (flagsCapped) {
    console.warn(
      `analyticsRollup: openFlags hit the ${cap}-row scan cap — the flag queue is computed from a partial slice.`,
    );
    tally.short(['flag_queue_depth', 'flag_oldest_open_age_h']);
  }
  // Split by the safety lane, because the two have different urgency: a backlog of spam flags is a
  // workload problem, a backlog of `unsafe_false_report` is a safety one (D3).
  const priority = openFlags.filter((f) => f.reason === 'unsafe_false_report');
  await put(ctx, tally, 'flag_queue_depth', date, {
    meta: { priority: priority.length, standard: openFlags.length - priority.length },
    scalar: openFlags.length,
  });
  const oldest = openFlags.reduce<number | null>(
    (acc, f) => (acc === null || f.createdAt < acc ? f.createdAt : acc),
    null,
  );
  await put(ctx, tally, 'flag_oldest_open_age_h', date, {
    scalar: oldest === null ? 0 : hoursBetween(oldest, now),
  });
}

/**
 * The trailing 30 days' reports by the strip state each would draw in right now: its
 * `stripCoverage` link (D405). At its caps, 8,000 documents.
 */
async function rollupStripCoverage(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const date = metricDay(now);
  // The trailing-30d corpus classified by the strip state it would render in *right now*. Reports
  // older than the window are all `aged` by definition, so scanning further would only pad one bar.
  const windowCap = ROLLUP_CAPS.reportWindow;
  const stripReports = await capped(
    ctx.db
      .query('reports')
      .withIndex('by_moderation_and_skate_end_time', (q) =>
        q.eq('moderationStatus', 'visible').gte('skateEndTime', now - TRAILING_30_DAYS * DAY_MS),
      )
      .take(windowCap),
    windowCap,
    'stripReports',
    tally,
    ['weather_strip_coverage'],
  );
  await put(ctx, tally, 'weather_strip_coverage', date, {
    meta: countBy(stripReports.map((r) => reportStripState(r.skateEndTime, now).kind)),
    scalar: stripReports.length,
  });
}

/**
 * Photos referenced by no report or hazard: its `photoOrphans` link (D405). At its caps, 12,000
 * documents — the three scans at {@link ROLLUP_CAPS}`.orphans` each.
 */
async function rollupPhotoOrphans(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  await put(ctx, tally, 'photo_orphans', metricDay(now), {
    scalar: await countOrphanPhotos(ctx, now, tally),
  });
}

/**
 * The support queue's daily depth (`support_queue_depth`, B01), its `supportQueue` link (D405; at
 * its caps 10,000 documents, each a ticket's Inbox item — `lib/supportItems` — never the ticket):
 * every ticket open at any point of the day, by category — for **today so far and yesterday**,
 * re-measured on every tick.
 *
 * A ticket's open span runs from its filing to its resolution; a reopened one's item keeps its latest
 * reopen and the resolution it cleared (`lib/supportItems.ticketItemOpenDuring`), so a ticket resolved
 * days ago and reopened today is not counted as waiting yesterday. The tickets open at any point of a
 * day since yesterday began are among those open now and those resolved since then — two bounded,
 * indexed reads, never the ticket history. Yesterday is in the pass because the last tick before midnight
 * can't see the hours after it: the first tick of a day closes the day before, and the day after
 * that no tick touches it again. Not in `rollupDay`, so the backfill never replays it: tickets are
 * erased with their submitter's account (D33), and a replay over a thinned table would overwrite
 * the days this series alone remembers. Until the Inbox is whole nothing is scanned, and each day is
 * saved with no number ({@link NOT_READY}) unless it already has one, which stands ({@link putNotReady}).
 */
async function rollupSupportQueue(
  ctx: MutationCtx,
  now: number,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  const today = metricDayStart(metricDay(now));
  const yesterday = today - DAY_MS;
  const cap = ROLLUP_CAPS.day;
  if (await inboxPending(ctx)) {
    for (const from of [yesterday, today]) {
      await putNotReady(ctx, tally, 'support_queue_depth', metricDay(from));
    }
    return;
  }

  const candidates = [
    ...(await capped(waitingTicketItems(ctx, cap), cap, 'openTickets', tally, [
      'support_queue_depth',
    ])),
    ...(await capped(resolvedTicketItems(ctx, cap, yesterday), cap, 'ticketsResolvedSince', tally, [
      'support_queue_depth',
    ])),
  ];

  for (const from of [yesterday, today]) {
    const open = candidates.filter((item) => ticketItemOpenDuring(item, from, from + DAY_MS));
    await put(ctx, tally, 'support_queue_depth', metricDay(from), {
      meta: countBy(open.map((item) => item.facet)),
      scalar: open.length,
    });
  }
}

/**
 * Photos referenced by no report or hazard — the number that decides whether the deferred GC cron is
 * worth building.
 *
 * Windowed on both sides so the scan stays bounded and the answer stays honest. Photos are counted
 * from a **30-day window ending 24h ago**: a photo uploaded minutes ago is mid-submission, not
 * abandoned, and counting it would make the metric a measure of how recently someone opened the form.
 * References are gathered from a *wider* 31-day window, since a photo is uploaded before the report
 * that attaches it and an offline draft can flush a day or more later — a narrower reference window
 * would count attached photos as orphans.
 */
async function countOrphanPhotos(ctx: MutationCtx, now: number, tally: LinkTally): Promise<number> {
  const photoFrom = now - TRAILING_30_DAYS * DAY_MS;
  const photoTo = now - DAY_MS;
  const cap = ROLLUP_CAPS.orphans;
  const photos = await capped(
    ctx.db
      .query('photos')
      .withIndex('by_created_at', (q) => q.gte('createdAt', photoFrom).lt('createdAt', photoTo))
      .take(cap),
    cap,
    'orphanPhotos',
    tally,
    ['photo_orphans'],
  );
  if (photos.length === 0) return 0;

  const refFrom = photoFrom - DAY_MS;
  const referenced = new Set<string>();
  const reports = await capped(
    ctx.db
      .query('reports')
      .withIndex('by_created_at', (q) => q.gte('createdAt', refFrom))
      .take(cap),
    cap,
    'photoReferences',
    tally,
    ['photo_orphans'],
  );
  for (const r of reports) for (const id of r.photoIds) referenced.add(id);
  const hazards = await capped(
    ctx.db
      .query('hazards')
      .withIndex('by_created_at', (q) => q.gte('createdAt', refFrom))
      .take(cap),
    cap,
    'photoReferences',
    tally,
    ['photo_orphans'],
  );
  for (const h of hazards) for (const id of h.photoIds) referenced.add(id);

  return photos.filter((p) => !referenced.has(p._id)).length;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scheduled jobs — each is its own transaction, so no single mutation reads past the budget
// ─────────────────────────────────────────────────────────────────────────────
//
// Since the split (D405) the tick, the backfill and a rollup called with no tick all run each part
// as its own transaction ({@link rollupLinkWork}). The jobs below keep their old one-transaction
// shape for calls already scheduled when the split deploys, and for tests at small volume: at
// every cap the day's, the pulse's, the activity and the operational ones read past a transaction.

/** One UTC day of the day-scoped rollups in one transaction (see the note above). */
export const rollupDayJob = internalMutation({
  args: { date: v.string() },
  handler: (ctx, { date }) => rollupDay(ctx, date),
});

/** One UTC day of the Overview's pulse (B01), its own transaction beside `rollupDayJob`. */
export const rollupPulseDayJob = internalMutation({
  args: { date: v.string() },
  handler: async (ctx, { date }) => {
    await rollupPulseDay(ctx, date);
    // The day's text lengths and bounties in transactions of their own, by the same two callers (the
    // tick, the backfill), so neither has to know about them.
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupTextLengthsDayJob, { date });
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupBountiesDayJob, { date });
  },
});

/** One UTC day of the bounties row (B01-2b), its own transaction. */
export const rollupBountiesDayJob = internalMutation({
  args: { date: v.string() },
  handler: (ctx, { date }) => rollupBountiesDay(ctx, date),
});

/** How long `textLengthEvents` are kept: past the tick's yesterday, with a week for a backfill. */
export const TEXT_LENGTH_EVENT_KEEP_DAYS = 7;

/**
 * One day's `text_lengths` snapshot (the founder's ruling, 2026-11-14): per kind, the writes in each
 * band against the cap in force at each write, the longest, and the cap now. Counts only.
 *
 * A kind whose read hits `cap` is `null` in the snapshot — not recorded, never a partial tally — and
 * the other kinds still save. **Forward-only:** a day before the record began (its first event, or its
 * first folded day), or older than events are kept, is never written, so a backfill can't turn a day
 * whose events were pruned into a day of none — while a quiet day after it began is a measured zero.
 */
export async function rollupTextLengthsDay(
  ctx: MutationCtx,
  date: string,
  cap: number = ROLLUP_CAPS.day,
  tally: LinkTally = new LinkTally(),
): Promise<void> {
  if (date < metricDay(Date.now() - TEXT_LENGTH_EVENT_KEEP_DAYS * DAY_MS)) return;
  // The record began on or before `date` if an event that old survives, or a day up to it was folded
  // already: after a quiet week the prune leaves no event at all, and a day of none is then a zero.
  const first = await ctx.db.query('textLengthEvents').withIndex('by_day_kind').first();
  if (first === null || first.day > date) {
    const folded = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) => q.eq('metric', 'text_lengths').lte('date', date))
      .first();
    if (folded === null) return;
  }
  const meta: Record<string, unknown> = {};
  for (const kind of TEXT_LENGTH_KINDS) {
    const rows = await wholeDay(
      ctx.db
        .query('textLengthEvents')
        .withIndex('by_day_kind', (q) => q.eq('day', date).eq('kind', kind)),
      cap,
      'textLengthEvents',
      tally,
    );
    meta[kind] = rows === null ? null : { ...tallyRecorded(rows), cap: TEXT_LENGTH_CAPS[kind] };
  }
  await put(ctx, tally, 'text_lengths', date, { meta });
}

export const rollupTextLengthsDayJob = internalMutation({
  args: { date: v.string() },
  handler: (ctx, { date }) => rollupTextLengthsDay(ctx, date),
});

/** The point-in-time chunks as they were before the split (see the note above). */
export const rollupDistributionsJob = internalMutation({
  args: {},
  handler: (ctx) => rollupDistributions(ctx, Date.now()),
});
export const rollupActivityJob = internalMutation({
  args: {},
  handler: async (ctx) => {
    await rollupActiveContributors(ctx, Date.now());
    await rollupBountyFunnel(ctx, Date.now());
  },
});
export const rollupOperationalJob = internalMutation({
  args: {},
  handler: async (ctx) => {
    await rollupOperational(ctx, Date.now());
    await rollupStripCoverage(ctx, Date.now());
    await rollupSupportQueue(ctx, Date.now());
    await rollupPhotoOrphans(ctx, Date.now());
  },
});

/** Every work link a day's parts, for `date` (the dated links), each its own transaction. */
async function scheduleDayParts(ctx: MutationCtx, date: string, now: number): Promise<void> {
  for (const link of ROLLUP_DATED_LINKS) {
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupLinkWork, { link, date, now });
  }
}

/** Every right-now work link, each its own transaction, stamped on `now`'s day. */
async function schedulePointParts(ctx: MutationCtx, now: number): Promise<void> {
  for (const link of POINT_WORK_LINKS) {
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupLinkWork, {
      link,
      date: metricDay(now),
      now,
    });
  }
}

/**
 * The jobs a full rollup fans out to when it carries no tick (`runRollup` called directly, or by a
 * cron scheduled before the record): `runAfter(0)`, so no ordering — each part of the two days and
 * of right now its own transaction (D405), the season's reach walk, the Cost Ledger's month rollup
 * and — with its token set — R2's stored-bytes read. None of them is recorded.
 */
async function scheduleRollupJobs(ctx: MutationCtx, now: number): Promise<void> {
  for (const date of [metricDay(now - DAY_MS), metricDay(now)]) {
    await scheduleDayParts(ctx, date, now);
  }
  await schedulePointParts(ctx, now);
  // The season so far, counted once each (B01): its own self-chaining walk (`seasonReach.ts`).
  await ctx.scheduler.runAfter(0, internal.seasonReach.start, {});
  // The Cost Ledger's months (B01-8f, ruling 4): its own transaction, so it never stops this one.
  await ctx.scheduler.runAfter(0, internal.ledgerRollup.rollupMonths, {});
  // R2's stored bytes (ruling 7), only once its read-only Cloudflare token is set: inert without it.
  if (r2MeterConfig() !== null) {
    await ctx.scheduler.runAfter(0, internal.ledgerMeters.readR2Storage, {});
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The rollup's links (B01-8h-1, A2 (a), D399)
// ─────────────────────────────────────────────────────────────────────────────

/** The links whose work is this module's own: one nested call of {@link rollupLinkWork}. */
export const WORK_LINKS = [
  'dayActivity',
  'dayGate',
  'dayHazards',
  'dayFlags',
  'daySupport',
  'pulse',
  'pulsePeople',
  'textLengths',
  'bounties',
  'distributions',
  'activeContributors',
  'bountyFunnel',
  'operational',
  'stripCoverage',
  'supportQueue',
  'photoOrphans',
] as const satisfies readonly RollupLinkKind[];
type WorkLink = (typeof WORK_LINKS)[number];

/** The right-now work links: written once a tick, stamped on today. */
export const POINT_WORK_LINKS = [
  'distributions',
  'activeContributors',
  'bountyFunnel',
  'operational',
  'stripCoverage',
  'supportQueue',
  'photoOrphans',
] as const satisfies readonly WorkLink[];

/** The links a {@link rollupLink} mutation runs: every kind but the R2 read, which is an action. */
export const MUTATION_LINKS = [
  ...WORK_LINKS,
  'seasonReach',
  'ledgerMonths',
] as const satisfies readonly RollupLinkKind[];

/** The undated links the tick starts once each, after the dated ones (core's `ROLLUP_DATED_LINKS`). */
export const POINT_LINKS = [
  ...POINT_WORK_LINKS,
  'seasonReach',
  'ledgerMonths',
] as const satisfies readonly RollupLinkKind[];

/**
 * **Each work link's body**: one object a test can spy on to make a link throw (as
 * `cronRuns.recorder`), whatever the link. A dated link reads `date`; the point-in-time ones `now`.
 * Each is one part of a split chunk (D405) and reads at most core's `ROLLUP_LINK_DOCUMENTS_BOUND`
 * documents at its caps.
 */
export const linkWork: Record<
  WorkLink,
  (ctx: MutationCtx, date: string, now: number, tally: LinkTally) => Promise<void>
> = {
  dayActivity: (ctx, date, _now, tally) => rollupDayActivity(ctx, date, ROLLUP_CAPS.day, tally),
  dayGate: (ctx, date, _now, tally) => rollupDayGate(ctx, date, tally),
  dayHazards: (ctx, date, _now, tally) => rollupDayHazards(ctx, date, ROLLUP_CAPS.day, tally),
  dayFlags: (ctx, date, _now, tally) => rollupDayFlags(ctx, date, tally),
  daySupport: (ctx, date, _now, tally) => rollupDaySupport(ctx, date, tally),
  pulse: (ctx, date, _now, tally) => rollupPulseCounts(ctx, date, ROLLUP_CAPS.day, tally),
  pulsePeople: (ctx, date, _now, tally) => rollupPulsePeople(ctx, date, ROLLUP_CAPS.day, tally),
  textLengths: (ctx, date, _now, tally) => rollupTextLengthsDay(ctx, date, ROLLUP_CAPS.day, tally),
  bounties: (ctx, date, _now, tally) => rollupBountiesDay(ctx, date, ROLLUP_CAPS.day, tally),
  distributions: (ctx, _date, now, tally) => rollupDistributions(ctx, now, tally),
  activeContributors: (ctx, _date, now, tally) => rollupActiveContributors(ctx, now, tally),
  bountyFunnel: (ctx, _date, now, tally) => rollupBountyFunnel(ctx, now, tally),
  operational: (ctx, _date, now, tally) => rollupOperational(ctx, now, tally),
  stripCoverage: (ctx, _date, now, tally) => rollupStripCoverage(ctx, now, tally),
  supportQueue: (ctx, _date, now, tally) => rollupSupportQueue(ctx, now, tally),
  photoOrphans: (ctx, _date, now, tally) => rollupPhotoOrphans(ctx, now, tally),
};

const tallyValidator = v.object({
  metrics: v.number(),
  scans: v.number(),
  capsHit: v.number(),
  fullest: v.union(
    v.null(),
    v.object({ scan: literals(ROLLUP_SCANS), rows: v.number(), cap: v.number() }),
  ),
  partial: v.array(v.string()),
});

/**
 * **A work link's transaction** — run nested by {@link rollupLink}, so a throw rolls back this link's
 * writes alone. Whatever it throws leaves with its class as data (`lib/readBudget.asFailure`): an
 * error crossing a nested call is rebuilt without it, and a run keeps the class, never a message.
 */
export const rollupLinkWork = internalMutation({
  args: { link: literals(WORK_LINKS), date: v.string(), now: v.number() },
  returns: tallyValidator,
  handler: async (
    ctx,
    { link, date, now },
  ): Promise<RollupLinkTally & { partial: MetricKey[] }> => {
    try {
      const tally = new LinkTally();
      await linkWork[link](ctx, date, now, tally);
      return tally.result();
    } catch (err) {
      throw asFailure(err);
    }
  },
});

const outcomeValidator = v.union(
  v.object({ ok: v.literal(true), tally: tallyValidator }),
  v.object({ ok: v.literal(false), errorClass: v.string() }),
);

/** A link's record, as it travels to {@link recordLink} (`lib/rollupLinks.RollupLinkRecord`). */
const recordArgs = {
  tickAt: v.number(),
  link: literals(ROLLUP_LINK_KINDS),
  covers: v.optional(v.string()),
  startedAt: v.number(),
  outcome: outcomeValidator,
  months: v.optional(v.number()),
};

/**
 * **A link's record, its own small transaction** (the Notifications delivery record's shape): one
 * link row kept, one report for the tick's run (`lib/rollupLinks.recordRollupLink`). Scheduled by
 * each link as its last act — the season walk's last page, the R2 read's end — so the heavy
 * transactions never write the run row; and since D407 the records don't either: each writes only
 * its own rows and reads its fold lane's, and the rollup's one fold adds the reports to the run.
 */
export const recordLink = internalMutation({
  args: recordArgs,
  returns: v.boolean(),
  handler: (ctx, record): Promise<boolean> => recordRollupLink(ctx, record as RollupLinkRecord),
});

/**
 * **One link of a recorded rollup** (A2 (a)): its work as a nested transaction under
 * `cronRuns.nestedLimits` — what the transaction has left, less the recorder's reserve, which more
 * than covers the one record it schedules after — and that record, scheduled as its last act. The
 * nested call isolates a throw; it buys no second budget (its reads count against this transaction).
 *
 * - A work link ({@link WORK_LINKS}) runs {@link rollupLinkWork} and records its tally.
 * - `ledgerMonths` runs `ledgerRollup.rollupMonths` and records the months it wrote (no metric).
 * - `seasonReach` starts the walk with the tick's clock: the walk's last page records the link; a
 *   start that doesn't walk (outside the season's window) records at once, with nothing written.
 *
 * A failure is recorded with its class and logged; the other links go on (each its own transaction).
 */
export const rollupLink = internalMutation({
  args: {
    link: literals(MUTATION_LINKS),
    date: v.optional(v.string()),
    tickAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { link, date, tickAt }): Promise<null> => {
    const startedAt = Date.now();
    const limits = (await nestedLimits(ctx)) as unknown as Limits;
    let outcome: RollupLinkOutcome;
    let months: number | undefined;
    let covers: string | undefined;
    if (link === 'seasonReach') {
      const one = await runIsolated<{ walking: boolean }>(
        ctx,
        internal.seasonReach.start,
        { tickAt },
        limits,
      );
      // Walking: its last page records the link.
      if (one.ok && one.value.walking) return null;
      outcome = one.ok
        ? { ok: true, tally: EMPTY_TALLY }
        : { ok: false, errorClass: one.errorClass };
    } else if (link === 'ledgerMonths') {
      const one = await runIsolated<{ written: number }>(
        ctx,
        internal.ledgerRollup.rollupMonths,
        {},
        limits,
      );
      outcome = one.ok
        ? { ok: true, tally: EMPTY_TALLY }
        : { ok: false, errorClass: one.errorClass };
      if (one.ok) months = one.value.written;
    } else {
      const dated = (ROLLUP_DATED_LINKS as readonly string[]).includes(link);
      covers = dated ? (date ?? metricDay(tickAt)) : undefined;
      const one = await runIsolated<RollupLinkTally>(
        ctx,
        internal.analyticsRollup.rollupLinkWork,
        { link, date: covers ?? metricDay(startedAt), now: startedAt },
        limits,
      );
      outcome = one.ok ? { ok: true, tally: one.value } : { ok: false, errorClass: one.errorClass };
    }
    await logLink(ctx, link, covers, outcome).catch(() => {});
    if (!outcome.ok) {
      console.error(`analyticsRollup: the ${link} link failed (${outcome.errorClass})`);
    }
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.recordLink, {
      tickAt,
      link,
      ...(covers !== undefined ? { covers } : {}),
      startedAt,
      outcome: wireOutcome(outcome),
      ...(months !== undefined ? { months } : {}),
    });
    return null;
  },
});

/**
 * One line per link in Convex's log: what it did and what its transaction used, counts only — the
 * documents read, index ranges and bytes against Convex's 32,000, 4,096 and 16 MiB, which the proof
 * on a local backend reads (the transaction's metrics include the nested call's).
 */
async function logLink(
  ctx: MutationCtx,
  link: RollupLinkKind,
  covers: string | undefined,
  outcome: RollupLinkOutcome,
): Promise<void> {
  const m = await ctx.meta.getTransactionMetrics();
  const did = outcome.ok
    ? `${outcome.tally.metrics} metrics, ${outcome.tally.capsHit} of ${outcome.tally.scans} scans at their cap`
    : `failed (${outcome.errorClass})`;
  console.log(
    `rollup link ${link}${covers === undefined ? '' : ` ${covers}`}: ${did}; ` +
      `${m.documentsRead.used} documents read, ${m.databaseQueries.used} index ranges, ` +
      `${m.bytesRead.used} bytes read, ${m.documentsWritten.used} written`,
  );
}

/** The tick's one line: the links it started, by kind and count (plain words). */
export function rollupStartLine(links: number, r2: boolean): string {
  return (
    `${links} links: ${ROLLUP_DATED_LINKS.length} for each of 2 days, ` +
    `${POINT_WORK_LINKS.length} for right now, the season walk, the ledger's months` +
    `${r2 ? ', the R2 read' : ''}`
  );
}

/**
 * **The recorded rollup's tick** (A2 (a)): first stop waiting on earlier runs' links that never
 * reported (`settleOwedRuns`, counted `unreported` in the rollup's own words); then start every
 * link with the tick's clock, in parallel — the nine dated links for yesterday and today, the nine
 * undated ones (D405), and the R2 read while its token is set — and report `links` (a change: each will
 * write, D376), owing each one until the latest of their clocks (core's `rollupLinkOwedUntil`: the
 * season walk's three hours).
 */
async function startRollupRun(ctx: MutationCtx, tickAt: number) {
  await settleOwedRuns(ctx, ANALYTICS_ROLLUP_JOB, Date.now(), rollupUnreportedLine);
  const now = Date.now();
  const days = [metricDay(tickAt - DAY_MS), metricDay(tickAt)];
  let links = 0;
  let owedUntil = 0;
  const owe = (link: RollupLinkKind) => {
    links++;
    owedUntil = Math.max(owedUntil, rollupLinkOwedUntil(link, now));
  };
  for (const link of ROLLUP_DATED_LINKS) {
    for (const date of days) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupLink, { link, date, tickAt });
      owe(link);
    }
  }
  for (const link of POINT_LINKS) {
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.rollupLink, { link, tickAt });
    owe(link);
  }
  const r2 = r2MeterConfig() !== null;
  if (r2) {
    await ctx.scheduler.runAfter(0, internal.ledgerMeters.readR2Storage, { tickAt });
    owe('r2Storage');
  }
  return {
    links,
    cronReport: cronReportOf(
      ANALYTICS_COUNTS[ANALYTICS_ROLLUP_JOB],
      { links },
      {
        owed: links,
        owedUntil,
        detail: `Started ${links} links; each reports back as it finishes`,
        lines: [{ kind: 'line', text: rollupStartLine(links, r2), loggedAt: now }],
      },
    ),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Entry points
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The scheduled rollup (cron entry). Recomputes **today and yesterday** plus the point-in-time
 * metrics, but **fans each out to its own transaction** rather than running them inline — a single
 * mutation running every scan at once would, at scale, exceed Convex's per-transaction read budget
 * before the scan caps ever engaged (see the scan-cap note). The jobs write disjoint metric keys, so
 * order doesn't matter and a `runAfter(0)` fan-out is safe. Snapshot writes replace, so running it four
 * times a day is idempotent and gives the dashboard near-live numbers without a corpus-scanning read
 * path. Yesterday is included so a day still accumulating at the last tick before midnight completes.
 *
 * With its tick's clock (`tickAt`, the registry's `passesTick`; a press on Health goes through the
 * same dispatcher) the rollup is recorded: a run that owes its links (B01-8h-1, {@link
 * startRollupRun}). Without one (called directly) it fans out the unrecorded jobs.
 */
export const runRollup = internalMutation({
  args: { tickAt: v.optional(v.number()) },
  handler: async (ctx, { tickAt }) => {
    if (tickAt === undefined) {
      await scheduleRollupJobs(ctx, Date.now());
      return null;
    }
    return await startRollupRun(ctx, tickAt);
  },
});

/**
 * Replay the day-scoped rollups over the last `days` UTC days — for a fresh deployment, or after a
 * metric's definition changes. **Self-chains one day per transaction** (like `sweepCorpus`): a single
 * mutation looping hundreds of days would blow the per-transaction read budget on cumulative reads even
 * at modest per-day volume. Each step does one day, then schedules the next; the last step fans out the
 * point-in-time jobs. Only the day-scoped half is replayable (a histogram of *current* reputation has
 * no meaning for last Tuesday), and only from rows that still exist: `bountyGateEvents` is forward-only,
 * so backfilled days predating it show honest zeroes. Never recorded as a run (D403): it
 * calls the day jobs directly, which carry no tick. Run with
 * `pnpm exec convex run analyticsRollup:backfill '{"days":30}'`.
 */
export const backfill = internalMutation({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, { days }) => {
    const count = Math.min(Math.max(1, days ?? TRAILING_30_DAYS), 365);
    // Kick the chain at the oldest day; each step walks one day newer until offset 0 (today).
    await ctx.scheduler.runAfter(0, internal.analyticsRollup.backfillStep, { offset: count - 1 });
    return { days: count };
  },
});

/** How long a backfill step waits before the next day's: a day's nine parts run in seconds. */
export const BACKFILL_STEP_MS = 30_000;

/**
 * One day of the backfill chain: start each part of `today − offset` (each its own transaction),
 * then schedule the next-newer day — or, at offset 0, fan out the point-in-time parts (stamped
 * today, once, at the end). `now` is re-read each
 * step; across a multi-second backfill the day keys are stable enough (the boundary case just
 * recomputes an adjacent day on the next scheduled rollup).
 */
export const backfillStep = internalMutation({
  args: { offset: v.number() },
  handler: async (ctx, { offset }) => {
    const now = Date.now();
    const date = metricDay(now - offset * DAY_MS);
    // Each of the day's parts its own transaction (D405): at every cap, one day is past one.
    await scheduleDayParts(ctx, date, now);
    if (offset > 0) {
      // Paced: a day's parts start before the next day's, so a long backfill never floods the
      // scheduler ahead of the crons and the live rollup's links.
      await ctx.scheduler.runAfter(BACKFILL_STEP_MS, internal.analyticsRollup.backfillStep, {
        offset: offset - 1,
      });
      return;
    }
    await schedulePointParts(ctx, now);
    await ctx.scheduler.runAfter(0, internal.seasonReach.start, {});
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The prunes (D400–D402)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The most rows one prune page deletes. Each delete counts its row read against Convex's 4,096 index
 * ranges, so a page stays a quarter of the way to it (the page was 5,000 before B01-8h-1: a backlog
 * would have been refused whole).
 */
export const PRUNE_PAGE = 1_000;
/** The sign-in days' page deletes this many sign-in days and this many presence rows. */
export const SIGN_IN_PRUNE_PAGE = 500;

/** The four prunes that page, each under its cron's run (*prune client signal events* runs three). */
export const PRUNE_KINDS = ['gateEvents', 'clientSignals', 'signInDays', 'textLengths'] as const;
export type PruneKind = (typeof PRUNE_KINDS)[number];

/** The cron whose run each prune adds to. */
export const PRUNE_JOB: Readonly<Record<PruneKind, AnalyticsJob>> = {
  gateEvents: 'prune bounty gate events',
  clientSignals: 'prune client signal events',
  signInDays: 'prune client signal events',
  textLengths: 'prune client signal events',
};

/** Each prune's rows in plain words (a run's detail and its give-up reason). */
const PRUNE_WORDS: Readonly<Record<PruneKind, string>> = {
  gateEvents: 'bounty gate events',
  clientSignals: 'client signal events',
  signInDays: 'sign-in days and console presence',
  textLengths: 'text-length events',
};

/** How long a `clientSignalEvents` rate-limit row lives — just past the window, then it's noise. */
const CLIENT_SIGNAL_RETENTION_DAYS = 2;

/**
 * **One page of each prune, at `now`**: deletes from the front of its due range (which shrinks under
 * the deletes, so the front is always the next page: no `.paginate()`), and says what it deleted,
 * under its cron's counts, and whether it came back full. One object, so a test can make a page
 * throw or stick (as `cronRuns.recorder`).
 */
export const prunePages: Record<
  PruneKind,
  (ctx: MutationCtx, now: number) => Promise<ChainPageResult>
> = {
  gateEvents: async (ctx, now) => {
    const cutoff = now - GATE_EVENT_RETENTION_DAYS * DAY_MS;
    const stale = await ctx.db
      .query('bountyGateEvents')
      .withIndex('by_created_at', (q) => q.lt('createdAt', cutoff))
      .take(PRUNE_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    const n = stale.length;
    return { changed: n, full: n === PRUNE_PAGE, counts: { deleted: n } };
  },
  clientSignals: async (ctx, now) => {
    const cutoff = now - CLIENT_SIGNAL_RETENTION_DAYS * DAY_MS;
    const stale = await ctx.db
      .query('clientSignalEvents')
      .withIndex('by_created_at', (q) => q.lt('createdAt', cutoff))
      .take(PRUNE_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    const n = stale.length;
    return { changed: n, full: n === PRUNE_PAGE, counts: { deleted: n } };
  },
  signInDays: async (ctx, now) => {
    const days = await ctx.db
      .query('signInDays')
      .withIndex('by_day', (q) => q.gte('day', '0000-01-01').lt('day', signInRetentionFrom(now)))
      .take(SIGN_IN_PRUNE_PAGE);
    for (const row of days) await ctx.db.delete(row._id);
    const presence = await ctx.db
      .query('consolePresence')
      .withIndex('by_seen_at', (q) => q.gte('seenAt', 0).lt('seenAt', signInRetentionFromMs(now)))
      .take(SIGN_IN_PRUNE_PAGE);
    for (const row of presence) await ctx.db.delete(row._id);
    return {
      changed: days.length + presence.length,
      full: days.length === SIGN_IN_PRUNE_PAGE || presence.length === SIGN_IN_PRUNE_PAGE,
      counts: { signInDays: days.length, presence: presence.length },
    };
  },
  textLengths: async (ctx, now) => {
    const keepFrom = metricDay(now - TEXT_LENGTH_EVENT_KEEP_DAYS * DAY_MS);
    const stale = await ctx.db
      .query('textLengthEvents')
      .withIndex('by_day_kind', (q) => q.gte('day', '0000-01-01').lt('day', keepFrom))
      .take(PRUNE_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    const n = stale.length;
    return { changed: n, full: n === PRUNE_PAGE, counts: { textLengths: n } };
  },
};

/** A prune's page as its own transaction: what a pass runs nested. Throws leave with their class. */
export const prunePage = internalMutation({
  args: { kind: literals(PRUNE_KINDS), now: v.number() },
  handler: async (ctx, { kind, now }): Promise<ChainPageResult> => {
    try {
      return await prunePages[kind](ctx, now);
    } catch (err) {
      throw asFailure(err);
    }
  },
});

/** The headline of a run whose prune reached its pass cap: the rest wait (plain words). */
export function pruneCappedDetail(kind: PruneKind): string {
  return `Stopped after ${CHAIN_PASSES_MAX + 1} pages of ${PRUNE_WORDS[kind]}; the rest wait for the next run`;
}
/** Why a prune stopped on a full page that deleted nothing (D380's give-up rule). */
export function pruneStuckReason(kind: PruneKind, pass: number): string {
  return `A full page of ${PRUNE_WORDS[kind]} (page ${pass + 1}) deleted nothing, so the prune stopped; the next run tries again`;
}
/** Why a prune stopped on a page that threw: its class, never its message. */
export function pruneThrewReason(kind: PruneKind, pass: number, errorClass: string): string {
  return `A page of ${PRUNE_WORDS[kind]} (page ${pass + 1}) failed and was rolled back (${errorClass}), so the prune stopped; the next run tries again`;
}

/**
 * **The prune that follows each in its cron's one chain** (D402, the governor's ruling of
 * 2026-12-03): *prune client signal events* runs its own prune, then the sign-in days and console
 * presence, then the text-length events — one after another, never side by side, so its run owes
 * one pass at a time and keeps it (`cronRuns.pendingPass`). A pass that dies outside its own catch
 * (Convex's limits, a kill) then leaves its run owing that pass, and the cron's next tick closes the
 * run cut off (`retentionChain.settleCutOffPass`, D380's rule) rather than leaving it reading OK.
 */
export const NEXT_PRUNE: Readonly<Record<PruneKind, PruneKind | null>> = {
  gateEvents: null,
  clientSignals: 'signInDays',
  signInDays: 'textLengths',
  textLengths: null,
};

/**
 * What a pass's counts do to its tick's run: with nothing carried, they are added to the run the
 * tick wrote (`write`); with counts carried (the tick wrote no run: it deleted nothing), this
 * pass's are summed into them — written once the sum changed something or the pass failed (which
 * opens the run, `cronRuns.addToTickRun`), else carried on to the next pass (`carry`).
 */
function passCounts(
  job: AnalyticsJob,
  counts: Readonly<Record<string, number>>,
  carried: Readonly<Record<string, number>> | undefined,
  failing: boolean,
): { write?: Record<string, number>; carry?: Record<string, number> } {
  if (carried === undefined) return { write: { ...counts } };
  const total: Record<string, number> = { ...carried };
  for (const [k, n] of Object.entries(counts)) total[k] = (total[k] ?? 0) + n;
  if (!changedSomething(ANALYTICS_COUNTS[job], total) && !failing) return { carry: total };
  return { write: total };
}

/** One line per prune page in Convex's log: counts and what its transaction used (D380's proof). */
async function logPrunePage(
  ctx: MutationCtx,
  kind: PruneKind,
  pass: number,
  page: ChainPageResult,
): Promise<void> {
  const m = await ctx.meta.getTransactionMetrics();
  console.log(
    `prune ${kind}: page ${pass + 1} moved ${page.changed}${page.full ? ' (full)' : ''}; ` +
      `${m.documentsRead.used} documents read, ${m.databaseQueries.used} index ranges, ` +
      `${m.documentsWritten.used} written`,
  );
}

/**
 * The pass a chain owes next: this prune's next page while its page came back full and under
 * `CHAIN_PASSES_MAX`, else the next prune's first ({@link NEXT_PRUNE}), else none. Scheduled with
 * what it carries; its id is what the run now owes.
 */
async function scheduleNextPass(
  ctx: MutationCtx,
  kind: PruneKind,
  tickAt: number,
  pass: number,
  more: boolean,
  carry: Record<string, number> | undefined,
): Promise<Id<'_scheduled_functions'> | null> {
  // The next prune's first page is its pass 0, as a tick's own page is: worded page 1.
  const following = NEXT_PRUNE[kind];
  const next = more
    ? { kind, pass: pass + 1 }
    : following === null
      ? null
      : { kind: following, pass: 0 };
  if (next === null) return null;
  return await ctx.scheduler.runAfter(0, internal.analyticsRollup.prunePass, {
    ...next,
    tickAt,
    ...(carry !== undefined ? { carried: carry } : {}),
  });
}

/**
 * **One continuation page of a prune** (D402; `retentionChain.pass`'s shape): the page through a
 * nested call under `cronRuns.nestedLimits` (a throw rolls back that page alone and is caught here),
 * D380's give-up rule (a page that threw, or a full page that deleted nothing, ends this prune and
 * marks the run failed with its reason: Health reads *retrying*), its counts added to the tick's run
 * (`passes` + 1, `exact`; or carried while the tick wrote none), and the pass owed next scheduled
 * ({@link scheduleNextPass}) and kept as the run's `pendingPass` — the next page while full and
 * under `CHAIN_PASSES_MAX` (past it, the run says the rest wait), else the next prune's first.
 */
export const prunePass = internalMutation({
  args: {
    kind: literals(PRUNE_KINDS),
    tickAt: v.number(),
    /** 1 for a prune's first continuation; 0 for the first page of the prune that follows. */
    pass: v.number(),
    carried: carriedArg,
  },
  returns: v.null(),
  handler: async (ctx, { kind, tickAt, pass, carried }): Promise<null> => {
    const job = PRUNE_JOB[kind];
    let page: ChainPageResult | null = null;
    let failure: string | undefined;
    try {
      page = (await ctx.runMutation(
        internal.analyticsRollup.prunePage,
        { kind, now: Date.now() },
        { transactionLimits: await nestedLimits(ctx) },
      )) as ChainPageResult;
    } catch (err) {
      const errorClass = errorClassOf(err);
      console.error(`prune ${kind}: pass ${pass} threw (${errorClass}); the prune stopped`);
      failure = pruneThrewReason(kind, pass, errorClass);
    }
    if (page !== null) {
      await logPrunePage(ctx, kind, pass, page).catch(() => {});
      if (stuckPage(page)) {
        console.error(
          `prune ${kind}: pass ${pass} was full and deleted nothing; the prune stopped`,
        );
        failure = pruneStuckReason(kind, pass);
      }
    }
    const more = page !== null && failure === undefined && page.full && pass < CHAIN_PASSES_MAX;
    const capped = page !== null && failure === undefined && page.full && pass >= CHAIN_PASSES_MAX;
    const { write, carry } = passCounts(
      job,
      { ...(page?.counts ?? {}), passes: 1 },
      carried,
      failure !== undefined,
    );
    const next = await scheduleNextPass(ctx, kind, tickAt, pass, more, carry);
    if (write !== undefined) {
      await addToTickRun(ctx, job, tickAt, write, {
        exact: true,
        pendingPass: next,
        ...(failure !== undefined ? { failure } : {}),
        ...(capped ? { detail: pruneCappedDetail(kind) } : {}),
      });
    }
    return null;
  },
});

/**
 * A prune's tick page, inline: settles a run an earlier tick left owing a pass (cut off, D380), and
 * reports (by core's `ANALYTICS_COUNTS`) — given the tick's clock, owing the chain's first pass: its
 * next page while full and something moved, else the next prune's first ({@link NEXT_PRUNE}). A full
 * page that deleted nothing reports `failed` with its reason and moves on to the next prune.
 */
async function pruneTick(
  ctx: MutationCtx,
  kind: 'gateEvents' | 'clientSignals',
  page: ChainPageResult,
  tickAt: number | undefined,
) {
  const spec = ANALYTICS_COUNTS[PRUNE_JOB[kind]];
  if (page.full) await logPrunePage(ctx, kind, 0, page);
  const stuck = stuckPage(page);
  if (stuck) {
    console.warn(`prune ${kind}: its first page was full and deleted nothing`);
  }
  let next: Id<'_scheduled_functions'> | null = null;
  if (tickAt !== undefined) {
    // The tick's own counts ride the chain while it writes no run (it deleted nothing, didn't fail).
    const carry = stuck ? undefined : carriedAfterTick(PRUNE_JOB[kind], page.counts);
    next = await scheduleNextPass(ctx, kind, tickAt, 0, page.full && !stuck, carry);
  }
  return cronReportOf(spec, page.counts, {
    ...(stuck ? { outcome: 'failed' as const, detail: pruneStuckReason(kind, 0) } : {}),
    ...(next !== null ? { pendingPass: next } : {}),
  });
}

/**
 * `bountyGateEvents` retention. The one append-per-attempt table in the analytics set, and the one
 * carrying `requesterId` — so the bound is as much "don't accumulate a permanent behavioral record"
 * as it is storage. Daily at 06:50 UTC (D401); a page of {@link PRUNE_PAGE} a transaction, continued
 * while full (D402), at most `CHAIN_PASSES_MAX` more a tick. A run an earlier tick left owing a pass
 * is closed cut off first.
 */
export const pruneGateEvents = internalMutation({
  args: { tickAt: v.optional(v.number()) },
  handler: async (ctx, { tickAt }) => {
    if (tickAt !== undefined) await settleCutOffPass(ctx, PRUNE_JOB.gateEvents);
    const page = await prunePages.gateEvents(ctx, Date.now());
    return {
      deleted: page.counts.deleted ?? 0,
      cronReport: await pruneTick(ctx, 'gateEvents', page, tickAt),
    };
  },
});

/**
 * `clientSignalEvents` retention. These rows exist only to rate-limit the client analytics signal, so
 * they're worthless once past the (1h) window — kept a couple days for margin, then dropped. Daily at
 * 06:55 UTC (D401), a page a transaction, continued while full (D402).
 *
 * The tick also runs the sign-in record's retention (D254) and the text-length events', after its
 * own, as one chain ({@link NEXT_PRUNE}): with the tick's clock, as passes of this cron's run — their
 * `signInDays`, `presence`, `textLengths` and `passes` add to it, and a quiet tick's counts ride them
 * until one changes something (`carried`). Without it (called directly), as the unrecorded prunes
 * they were.
 */
export const pruneClientSignals = internalMutation({
  args: { tickAt: v.optional(v.number()) },
  handler: async (ctx, { tickAt }) => {
    if (tickAt !== undefined) await settleCutOffPass(ctx, PRUNE_JOB.clientSignals);
    const page = await prunePages.clientSignals(ctx, Date.now());
    const cronReport = await pruneTick(ctx, 'clientSignals', page, tickAt);
    if (tickAt === undefined) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.pruneSignInDays, {});
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.pruneTextLengthEvents, {});
    }
    return { deleted: page.counts.deleted ?? 0, cronReport };
  },
});

/**
 * `signInDays` retention (the founder, 2026-11-13; D254): the current season and one past season
 * are kept — "one past season seems like it should be fine" — and every day before the previous
 * season's 1 July is erased. The console's presence rows (`consolePresence`, B01-4b) follow the same
 * rule. A page of {@link SIGN_IN_PRUNE_PAGE} of each per transaction (`prunePages.signInDays`), chained
 * while either comes back full, at most `CHAIN_PASSES_MAX` more. The unrecorded path: the daily
 * cron runs the same page as passes of its run ({@link pruneClientSignals}).
 */
export const pruneSignInDays = internalMutation({
  args: { pass: v.optional(v.number()) },
  handler: async (ctx, { pass }) => {
    const now = Date.now();
    const page = await prunePages.signInDays(ctx, now);
    const n = pass ?? 0;
    if (page.full && !stuckPage(page) && n < CHAIN_PASSES_MAX) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.pruneSignInDays, { pass: n + 1 });
    }
    return {
      deleted: page.counts.signInDays ?? 0,
      presenceDeleted: page.counts.presence ?? 0,
      keepFrom: signInRetentionFrom(now),
    };
  },
});

/**
 * `textLengthEvents` retention: every row from before the week the day rollup reads, a page per
 * transaction (`prunePages.textLengths`), chained while a page comes back full, at most
 * `CHAIN_PASSES_MAX` more. The snapshots they were folded into stay, like every other daily metric.
 * The unrecorded path, as {@link pruneSignInDays}.
 */
export const pruneTextLengthEvents = internalMutation({
  args: { pass: v.optional(v.number()) },
  handler: async (ctx, { pass }) => {
    const now = Date.now();
    const page = await prunePages.textLengths(ctx, now);
    const n = pass ?? 0;
    if (page.full && !stuckPage(page) && n < CHAIN_PASSES_MAX) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.pruneTextLengthEvents, {
        pass: n + 1,
      });
    }
    return {
      deleted: page.counts.textLengths ?? 0,
      keepFrom: metricDay(now - TEXT_LENGTH_EVENT_KEEP_DAYS * DAY_MS),
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Whole-corpus sweep (weekly, self-chaining)
// ─────────────────────────────────────────────────────────────────────────────

/** Water bodies read per tick. Kept modest because each row carries a full polygon. */
const SWEEP_PAGE_SIZE = 400;
/** Backstop on the chain length — 400 × 400 = 160k bodies, well past the planned regions. */
export const SWEEP_MAX_PAGES = 400;

const counterRecord = v.record(v.string(), v.number());

/** The coverage sweep's cron (its run opens on its last page). */
const SWEEP_JOB = 'sweep water-body coverage' satisfies AnalyticsJob;

/** The warning a partial sweep's run carries (plain words). */
export const SWEEP_BACKSTOP_LINE = `Stopped at the ${SWEEP_MAX_PAGES}-page backstop, so coverage is counted from part of the corpus`;

/**
 * One page of the whole-corpus sweep behind `state_coverage` and `zoom_band_distribution`.
 *
 * The water-body corpus is far past what a single Convex transaction can read, so this pages with a
 * cursor and schedules its own continuation, carrying the two (tiny — a handful of states, ~9 zoom
 * bands) accumulators through its own args. Nothing partial is ever written: the snapshots land only
 * on the final tick, so a chart never shows a half-swept corpus as if it were the whole thing.
 *
 * Weekly rather than daily because both figures are properties of the *import*, not of user activity —
 * they move when the ETL runs or an operator re-curates, not when someone posts a report.
 *
 * **Its report** (D400): the head and every middle page change nothing, so they report
 * `{ pages, bodies }` quietly (no run); the last page writes the two metrics and opens the tick's run
 * with the whole sweep's counts (`pages`, `bodies` listed, `metrics: 2`), found by the head's clock
 * (`tickAt`, carried through the continuation's args; `passesTick`) — or, when the head is the last
 * page, reports them as the tick's own. A continuation scheduled before the deploy carries no clock
 * and records nothing. The backstop's partial sweep says so in a `warn` line.
 */
export const sweepCorpus = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    page: v.optional(v.number()),
    states: v.optional(counterRecord),
    bands: v.optional(counterRecord),
    /** Bodies listed by the pages before this one. */
    bodies: v.optional(v.number()),
    /** The head's clock (its run's start), carried to the last page. */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const page = args.page ?? 0;
    // A page schedules the next past the dispatcher (B07 §2.3): each asks, and stops quietly.
    if (!continuesHere(SWEEP_JOB)) return { done: true, page, stopped: 'not run here' as const };
    const states: Record<string, number> = { ...(args.states ?? {}) };
    const bands: Record<string, number> = { ...(args.bands ?? {}) };
    let bodies = args.bodies ?? 0;
    const spec = ANALYTICS_COUNTS[SWEEP_JOB];

    const result = await ctx.db
      .query('waterBodies')
      .paginate({ cursor: args.cursor ?? null, numItems: SWEEP_PAGE_SIZE });

    for (const body of result.page) {
      // Rejected / merged bodies aren't coverage, and neither is a removed one (A07b: reachable, but
      // a takedown is not a lake we cover). A dormant body IS counted — it lands in the z16 band,
      // which is how the chart shows the active/dormant split without a second sweep.
      if (!isListed(body) || standingOf(body).standing === 'removed') continue;
      bodies++;
      for (const state of body.states ?? ['unknown']) {
        states[state] = (states[state] ?? 0) + 1;
      }
      // A body with no computed `minVisibleZoom` predates the D49 curve and is always visible —
      // bucketed as `always` rather than dropped, so the bands still sum to the corpus.
      const band = body.minVisibleZoom === undefined ? 'always' : `z${body.minVisibleZoom}`;
      bands[band] = (bands[band] ?? 0) + 1;
    }

    const done = result.isDone || page + 1 >= SWEEP_MAX_PAGES;
    if (!done) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.sweepCorpus, {
        cursor: result.continueCursor,
        page: page + 1,
        states,
        bands,
        bodies,
        ...(args.tickAt !== undefined ? { tickAt: args.tickAt } : {}),
      });
      return { done: false, page, cronReport: cronReportOf(spec, { pages: page + 1, bodies }) };
    }
    const lines: { kind: 'warn'; text: string; loggedAt: number }[] = [];
    if (!result.isDone) {
      console.warn(
        `analyticsRollup.sweepCorpus stopped at the ${SWEEP_MAX_PAGES}-page backstop; coverage is computed from a partial corpus.`,
      );
      lines.push({ kind: 'warn', text: SWEEP_BACKSTOP_LINE, loggedAt: Date.now() });
    }

    // Final tick: pair the body counts with trailing-30d report counts per state, then publish both
    // snapshots together.
    const now = Date.now();
    const date = metricDay(now);
    // The report-window cap (D405): 10,000 reports beside a page of outlines was past half a
    // transaction's bytes.
    const cap = ROLLUP_CAPS.reportWindow;
    const recent = await ctx.db
      .query('reports')
      .withIndex('by_moderation_and_skate_end_time', (q) =>
        q.eq('moderationStatus', 'visible').gte('skateEndTime', now - TRAILING_30_DAYS * DAY_MS),
      )
      .take(cap);
    if (recent.length >= cap) {
      console.warn(
        `analyticsRollup: state coverage's reports hit the ${cap}-row scan cap — counted from a partial slice.`,
      );
    }
    const coverage: Record<string, number> = {};
    for (const [state, count] of Object.entries(states)) coverage[`${state}:bodies`] = count;
    for (const r of recent) {
      const key = `${r.place?.state ?? 'unknown'}:reports`;
      coverage[key] = (coverage[key] ?? 0) + 1;
    }
    await writeMetricSnapshot(ctx, 'state_coverage', date, { meta: coverage });
    await writeMetricSnapshot(ctx, 'zoom_band_distribution', date, {
      meta: bands,
      scalar: Object.values(bands).reduce((a, b) => a + b, 0),
    });
    const counts = { pages: page + 1, bodies, metrics: 2 };
    // The head as the last page: its own report is the run (the dispatcher writes it after this).
    if (page === 0) {
      return {
        done: true,
        page,
        cronReport: cronReportOf(spec, counts, lines.length > 0 ? { lines } : {}),
      };
    }
    if (args.tickAt !== undefined) {
      await addToTickRun(ctx, SWEEP_JOB, args.tickAt, counts, {
        exact: true,
        ...(lines.length > 0 ? { lines } : {}),
      });
    }
    return { done: true, page };
  },
});
