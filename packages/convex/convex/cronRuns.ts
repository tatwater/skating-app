/**
 * **The cron dispatchers** (D343, D347, B01-8b): every cron is registered against one of these two
 * with `{ job: <name> }`, and each looks its job up in the registry (`cronJobs.ts`), runs it, and
 * records the tick — the heartbeat (`cronHeartbeats`), the tick in its bucket row (`cronTicks`), and
 * for a tick that worked or failed its run row (`cronRuns`) and its lines (`runEvents`).
 *
 * - `tickMutation` runs a mutation job as a nested transaction under what the transaction has left
 *   less {@link RECORDER_RESERVE}, catches what it throws, and records the tick in its own (outer)
 *   transaction.
 * - `tickAction` calls an action job's handler in-process, between a `begin` (announcing jobs only:
 *   stamps `runningSince`, and records a stale one as killed) and a `finish` that records the tick.
 *
 * A triggered run (*Run now*, *Retry failed*) schedules a dispatcher with `trigger: 'manual'` and the
 * person who pressed it.
 *
 * **A production-only job where this deployment doesn't write shared data** (B07 §2.3, D465; the
 * entry's `runsOn`, `lib/deployment`'s `writesSharedData`) is skipped before anything is read or
 * written ({@link skipsHere}): no heartbeat, tick or run, so nothing reads late, failed or stalled;
 * Machinery reads it *not run here* from the registry and the deployment.
 *
 * **What happens when something fails** (each order has its test in `crons.test.ts`):
 *
 * - *The mutation job throws* (its own bug, or a limit it reached under the reduced budget): its
 *   writes roll back exactly as they did before the backbone; the reads it made still count against
 *   the transaction (Convex charges a nested call's overage to its parent), which the reserve is
 *   sized for; the tick is recorded `failed` with its message, and the outer transaction commits.
 * - *The recorder throws after a mutation job succeeded*: the recorder's error is caught and logged,
 *   and the outer transaction commits with the job's writes (a nested transaction commits only with
 *   its parent, so rethrowing would undo the job's work). That tick is then unrecorded, or partly
 *   recorded: the recorder's own rows only, never anything of the job's.
 * - *An action job throws*: `finish` records it `failed` (with the report its error carries, if any:
 *   core's `withCronReport`), then the dispatcher rethrows, so Convex's own log of the cron says
 *   failed too. An action's writes are each their own transaction, kept.
 * - *`begin` or `finish` throws*: caught and logged; the job still runs (a `begin` that failed only
 *   means a kill of this tick won't be seen), and the job's work is untouched (it committed as it
 *   went).
 * - *An action is killed* (Convex's action limit, or a deploy): `finish` never runs. The next
 *   announcing tick's `begin` finds its `runningSince` and records that tick `killed` first: a cron
 *   tick finding a cron stamp at any age (Convex never overlaps a cron with itself), anything else
 *   past the action limit (`stampKilled`, Ma27 (b)). A `finish` that itself failed leaves its stamp
 *   too, so the next cron tick records that tick killed — an unrecorded tick reads as one that died.
 *   A non-announcing action killed mid-run goes unrecorded (they are the short ones).
 *
 * **Recording mode** (`cronJobs.ts`, `CronRecordMode`): a `sparse` job's quiet tick is skipped — no
 * write at all, one heartbeat read — unless it is the job's first in its UTC hour, or the first quiet
 * tick after a failed or killed one (so a recovered job's heartbeat never reads failed for an hour).
 *
 * **Failures in a row** (B01-8e, D356): the heartbeat's `failStreak`, in the patch the recorder already
 * makes — a failed or killed tick adds one; what resets it is {@link FAIL_STREAK_RESET} (fork 10), read
 * by {@link nextFailStreak} alone.
 */

import {
  ANALYTICS_COUNTS,
  CHAIN_LINES_TAIL,
  CONVEX_ACTION_LIMIT_MS,
  CRON_CAUSE_SAMPLE_MAX,
  CRON_FAILURE_CAUSES,
  CRON_KILLED_AFTER_MS,
  CRON_REPORT_LINE_MAX,
  CRON_REPORT_MAX_LINES,
  CRON_TICK_CODES,
  type CronCauseTally,
  type CronCountSpec,
  type CronFailureCause,
  type CronReport,
  type CronReportLine,
  type CronTickContext,
  chainLiveness,
  changedSomething,
  cronTickBucketMs,
  cronTickBucketStart,
  DAY_COUNTED_SPECS,
  failStreakOf,
  mergeCauseTallies,
  mergeChainCounts,
  NOTIFICATIONS_COUNTS,
  packTick,
  planChainLines,
  RETENTION_COUNTS,
  redactSample,
  unpackTick,
  weatherRunFailed,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, type MutationCtx } from './_generated/server';
import {
  CRON_JOBS,
  CRON_RECORDS_JOB,
  CRON_RETENTION,
  type CronActionJob,
  type CronJobEntry,
  type CronMutationJob,
  chainedCronJobs,
  changeLandedAfter,
  cronJob,
  cronPeriodMs,
  cronRunsHere,
  overdueBeforeChange,
  scheduleKeyOf,
  scheduleMoved,
} from './cronJobs';
import { retryOnWriteConflict } from './lib/chainRun';
import { addToCronDay, isDayCounted, runChanged } from './lib/cronDayCounts';
import { cronCauseTally, cronReportLine } from './lib/cronValidators';
import { type CRON_OUTCOMES, type CRON_RUN_OUTCOMES, CRON_TRIGGERS } from './lib/enums';
import { foldLaneOf, wakeFold, wakeIfWaiting } from './lib/foldLanes';
import type { Begun } from './lib/imageryPump';
import { literals } from './lib/validators';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const KIB = 1024;
const MIB = 1024 * KIB;

/**
 * **What the recorder keeps back from a mutation job's budget**: the job's nested transaction may
 * use what the transaction has left less this, so a job that spends to its edge fails inside its own
 * transaction (recorded `failed`) and never takes the record down with it.
 *
 * Sized for the recorder's worst tick plus a nested call's overage, which Convex charges to the
 * parent ("the limit determines when a nested transaction will fail, but the actual consumption
 * tracked will count the overage"): one more document read or written past its limit, at most 1 MiB.
 * The recorder itself reads two rows by index (the heartbeat, the bucket) and writes at most a
 * heartbeat, a bucket, a run row and its lines ({@link CRON_REPORT_MAX_LINES} of at most 500
 * characters); a run that owes work reads and may write its fold lane's row (D407), one more of each;
 * a tick that finds its schedule moved reads the cron records' heartbeat (Ma250), one more read; a
 * day-counted cron's run reads and writes its day counter row (B01-8i), one more of each, and looks
 * for a run a continuation opened at its exact start, one more range and read (and, when found, its
 * lines' last seq). Against Convex's 4,096 ranges, 32,000 documents read, 16,000 written and 16 MiB each
 * way, the job loses 12 ranges, 12 reads, 210 writes, 1.06 MiB of reads and 1.5 MiB of writes — far
 * inside the headroom every budgeting job already keeps (`lib/readBudget`: 3,500 ranges, 28,000
 * documents, 12 MiB).
 */
export const RECORDER_RESERVE = {
  databaseQueries: 12,
  documentsRead: 12,
  documentsWritten: 10 + CRON_REPORT_MAX_LINES,
  bytesRead: MIB + 64 * KIB,
  bytesWritten: MIB + 512 * KIB,
} as const;

/** A tick row's bucket, by core's one rule (`cronTickBucketMs`): an hour or a day, from the schedule. */
export function bucketMsOf(entry: CronJobEntry): number {
  return cronTickBucketMs(cronPeriodMs(entry.schedule));
}

/**
 * The most ticks one row holds. A schedule puts at most 60 in a row (`bucketMsOf`); manual runs can
 * add to it, so the row is bounded here, far under Convex's 8,192-item array cap: past it a tick is
 * kept on the heartbeat (and its run row, if it has one) but not drawn on the strip.
 */
export const TICK_ROW_MAX = 240;

/** A run's headline, in characters. */
export const RUN_DETAIL_MAX = 1_000;
/** A run's or heartbeat's error, in characters. */
export const RUN_ERROR_MAX = 500;
/** A report's counts: at most this many, each named like a field. */
export const RUN_COUNTS_MAX = 64;
const COUNT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SEASON_MAX = 32;

type CronOutcome = (typeof CRON_OUTCOMES)[number];
type CronRunOutcome = (typeof CRON_RUN_OUTCOMES)[number];
type Trigger = (typeof CRON_TRIGGERS)[number];

/** The dispatchers' arguments: the registry's name, and who started the run. */
const tickArgs = {
  job: v.string(),
  /** `cron` when absent. */
  trigger: v.optional(literals(CRON_TRIGGERS)),
  /** A manual run's presser. */
  byUserId: v.optional(v.id('profiles')),
};

/** The registry's entry for `name`, which must be of `kind`; else the tick throws (a wiring fault). */
export function requireCronJob(name: string, kind: 'mutation'): CronMutationJob;
export function requireCronJob(name: string, kind: 'action'): CronActionJob;
export function requireCronJob(
  name: string,
  kind: 'mutation' | 'action',
): CronMutationJob | CronActionJob {
  const entry = cronJob(name);
  if (entry === null) throw new Error(`cronRuns: no cron named "${name}" in the registry`);
  if (entry.kind !== kind) {
    throw new Error(
      `cronRuns: "${name}" is ${entry.kind === 'mutation' ? 'a mutation' : 'an action'} job`,
    );
  }
  return entry;
}

/** The skipped jobs this isolate has logged: one line a job, not one a tick. */
const skipLogged = new Set<string>();

/**
 * **Whether the dispatcher skips this tick** (B07 §2.3, D465): a `production` job where this
 * deployment doesn't write shared data. A skipped tick runs nothing and records nothing — no
 * heartbeat, no tick, no run — so no stall, kill or failure can be read from it; Machinery reads the
 * job *not run here* from the registry and the deployment (`machineryCrons.cronLivenessInputOf`).
 * A press (`trigger: 'manual'`) is skipped the same way, the last fence behind its page's refusal.
 * One log line a job per isolate, naming the job, never a variable's value.
 */
export function skipsHere(entry: CronJobEntry): boolean {
  if (cronRunsHere(entry)) return false;
  if (!skipLogged.has(entry.name)) {
    skipLogged.add(entry.name);
    console.log(`cron "${entry.name}": not run here (this deployment doesn't write shared data)`);
  }
  return true;
}

// ─── The report ─────────────────────────────────────────────────────────────────────────────────

/** `text` cut to `max` characters, never through a surrogate pair. */
export function trimText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

const REPORT_OUTCOMES = ['ok', 'capped', 'refused', 'failed'] as const;
const LINE_KINDS = ['line', 'warn', 'fail', 'stage'] as const;

/**
 * **A job's return value read as a report** (core's `CronReport`): `{ cronReport }` on an object,
 * else `null` (a quiet tick). Every field is made writable here — text trimmed, counts kept only when
 * finite and named like a field, lines capped and trimmed — so no report can make the recorder's
 * write throw.
 */
export function readReport(value: unknown, now: number): CronReport | null {
  if (typeof value !== 'object' || value === null || !('cronReport' in value)) return null;
  const raw = (value as { cronReport: unknown }).cronReport;
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const report: CronReport = { worked: r.worked === true };
  if (REPORT_OUTCOMES.includes(r.outcome as never)) {
    report.outcome = r.outcome as CronReport['outcome'];
  }
  if (typeof r.detail === 'string' && r.detail.length > 0) {
    report.detail = trimText(r.detail, RUN_DETAIL_MAX);
  }
  if (typeof r.season === 'string' && r.season.length > 0) {
    report.season = trimText(r.season, SEASON_MAX);
  }
  const counts = readCounts(r.counts);
  if (counts !== undefined) report.counts = counts;
  const lines = readLines(r.lines, now, CRON_REPORT_MAX_LINES);
  if (lines !== undefined) report.lines = lines;
  // A chained job's open run (D349): checked against the job by the recorder, which falls back to a
  // run row of its own for an id that isn't one.
  if (typeof r.runId === 'string' && r.runId.length > 0 && r.runId.length <= RUN_ID_MAX) {
    report.runId = r.runId;
  }
  // A chained prune's first pass (B01-8g-1a): checked as a scheduled function's id by the recorder.
  if (
    typeof r.pendingPass === 'string' &&
    r.pendingPass.length > 0 &&
    r.pendingPass.length <= RUN_ID_MAX
  ) {
    report.pendingPass = r.pendingPass;
  }
  // Work the tick scheduled that owes its run a report (B01-8g-2): a whole count, and its clock.
  if (typeof r.owed === 'number' && Number.isInteger(r.owed) && r.owed > 0) {
    report.owed = Math.min(r.owed, OWED_MAX);
    if (typeof r.owedUntil === 'number' && Number.isFinite(r.owedUntil)) {
      report.owedUntil = r.owedUntil;
    }
  }
  const causes = readCauses(r.causes, now);
  if (causes !== undefined) report.causes = causes;
  return report;
}

/**
 * The most work one run may owe (B01-8g-2): a flush tick's delivery batches and their receipt checks
 * are a few; a count past this is a wiring fault, held here so it can't grow a run without bound.
 */
export const OWED_MAX = 1_000;

/** The longest string a `cronRuns` id can be (Convex ids are 32 characters). */
const RUN_ID_MAX = 64;
/** A cause's sample key (a cell key, a state code, a hazard id), in characters. */
export const CAUSE_KEY_MAX = 120;
/** How many tallies one report or step may send before they are folded: a bound on the work. */
const CAUSES_IN_MAX = 1_000;

/** A report's or step's counts, made writable: finite, named like a field, at most 64. */
export function readCounts(raw: unknown): Record<string, number> | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const counts: Record<string, number> = {};
  let n = 0;
  for (const [k, c] of Object.entries(raw)) {
    if (n >= RUN_COUNTS_MAX) break;
    if (!COUNT_KEY.test(k) || typeof c !== 'number' || !Number.isFinite(c)) continue;
    counts[k] = c;
    n++;
  }
  return n > 0 ? counts : undefined;
}

/** A report's or step's lines, made writable: at most `max`, each trimmed, a known kind. */
export function readLines(raw: unknown, now: number, max: number): CronReportLine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const lines: CronReportLine[] = [];
  for (const line of raw.slice(0, max)) {
    if (typeof line !== 'object' || line === null) continue;
    const l = line as Record<string, unknown>;
    lines.push({
      kind: LINE_KINDS.includes(l.kind as never) ? (l.kind as CronReportLine['kind']) : 'line',
      text: trimText(String(l.text ?? ''), CRON_REPORT_LINE_MAX),
      loggedAt: typeof l.loggedAt === 'number' && Number.isFinite(l.loggedAt) ? l.loggedAt : now,
    });
  }
  return lines.length > 0 ? lines : undefined;
}

/**
 * Failures by cause, made writable and folded (core's `mergeCauseTallies`): one entry per cause, in
 * the vocabulary's order, an unknown cause as `other`, counts whole and ≥ 0, the first sample kept,
 * every sample redacted (no query string, credential or secret: core's `redactSample`) and trimmed.
 */
export function readCauses(raw: unknown, now: number): CronCauseTally[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const tallies: CronCauseTally[] = [];
  for (const item of raw.slice(0, CAUSES_IN_MAX)) {
    if (typeof item !== 'object' || item === null) continue;
    const t = item as Record<string, unknown>;
    const cause = CRON_FAILURE_CAUSES.includes(t.cause as never)
      ? (t.cause as CronFailureCause)
      : 'other';
    const count =
      typeof t.count === 'number' && Number.isFinite(t.count) && t.count > 0
        ? Math.floor(t.count)
        : 0;
    const key = typeof t.sampleKey === 'string' && t.sampleKey.length > 0 ? t.sampleKey : null;
    const text = typeof t.sampleText === 'string' && t.sampleText.length > 0 ? t.sampleText : cause;
    tallies.push({
      cause,
      count,
      ...(key !== null ? { sampleKey: trimText(redactSample(key), CAUSE_KEY_MAX) } : {}),
      sampleText: trimText(redactSample(text), CRON_CAUSE_SAMPLE_MAX),
      sampleAt: typeof t.sampleAt === 'number' && Number.isFinite(t.sampleAt) ? t.sampleAt : now,
    });
  }
  const folded = mergeCauseTallies(undefined, tallies);
  return folded.length > 0 ? folded : undefined;
}

/** A thrown value's message, trimmed for the heartbeat and the run row. */
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return trimText(text.length > 0 ? text : 'threw with no message', RUN_ERROR_MAX);
}

/** What one tick came to, as the recorder writes it. */
export interface Tick {
  startedAt: number;
  finishedAt: number;
  trigger: Trigger;
  byUserId?: Id<'profiles'>;
  /** The job threw: its message. */
  error?: string;
  killed?: boolean;
  report: CronReport | null;
  /**
   * The job said it held back this tick (fork 10): it skipped its work on purpose after a failure —
   * the imagery pump inside its thirty-minute backoff. Read only by {@link nextFailStreak}.
   */
  heldBack?: boolean;
}

// ─── Failures in a row (B01-8e, D356; fork 10) ─────────────────────────────────────────────────────

/**
 * **What resets a cron's failures in a row** — fork 10, the one switch:
 *
 * - `anyGoodTick` (a): every tick that didn't fail resets the streak. The pump, which writes quiet `ok`
 *   ticks inside its thirty-minute backoff, would never reach three failures in a row.
 * - `runsOnly` (b): only a tick that is a run (it did work, was refused, or was pressed) resets it; a
 *   quiet tick leaves it as it was, so a cron that failed three times and then found nothing to do
 *   stays red until it next works.
 * - `unlessHeldBack` (c, built; ruled by the founder, 2026-11-28): every good
 *   tick resets it, except one in which the job says it held back ({@link Tick.heldBack}), which
 *   leaves it as it was.
 */
export const FAIL_STREAK_RULES = ['anyGoodTick', 'runsOnly', 'unlessHeldBack'] as const;
export type FailStreakRule = (typeof FAIL_STREAK_RULES)[number];
/** Fork 10's ruling: flip it here, in this one line. */
export const FAIL_STREAK_RESET: FailStreakRule = 'unlessHeldBack';

/**
 * A heartbeat's failures in a row after `tick`: one more for a failed or killed tick; otherwise 0 or
 * unchanged by {@link FAIL_STREAK_RESET}. `previous` is the stored count, or core's `failStreakOf`
 * for a row from before the widen.
 */
export function nextFailStreak(
  previous: number,
  tick: Tick,
  rule: FailStreakRule = FAIL_STREAK_RESET,
): number {
  const out = outcomesOf(tick);
  if (out.heartbeat === 'failed' || out.heartbeat === 'killed') return previous + 1;
  if (rule === 'runsOnly' && out.run === null) return previous;
  if (rule === 'unlessHeldBack' && tick.heldBack === true) return previous;
  return 0;
}

/**
 * Whether a job's return value says it held back (fork 10): `heldBack: true` on the value, or the
 * imagery pump's own word for a tick inside its backoff (`lib/imageryPump`'s `Begun`: `{ skipped:
 * 'backing off' }`), which it has said since before the backbone.
 */
export function heldBackOf(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return false;
  const r = result as { heldBack?: unknown; skipped?: unknown };
  return r.heldBack === true || r.skipped === PUMP_BACKING_OFF;
}

/** The pump's skip reason inside its backoff, tied to its type so a rename can't pass silently. */
const PUMP_BACKING_OFF = 'backing off' satisfies Extract<Begun, { ok: false }>['reason'];

/**
 * A tick's outcomes: the heartbeat's, the strip's code, and the run row's (`null`: a quiet tick, no
 * run row). A thrown job is `failed` whatever it reported; a report that failed or was refused is a
 * run even with `worked: false`; a refused run (an outside service turned it down) is `worked` on the
 * heartbeat — the liveness rule's word is the schedule's, the refusal is the run's — and `refused` on
 * the strip and the run row. A manual tick is always a run (`ok` when it found nothing to do), so a
 * press is recorded with who pressed it.
 */
export function outcomesOf(tick: Tick): {
  heartbeat: CronOutcome;
  code: number;
  run: CronRunOutcome | null;
} {
  if (tick.killed) return { heartbeat: 'killed', code: CRON_TICK_CODES.killed, run: 'killed' };
  if (tick.error !== undefined) {
    return { heartbeat: 'failed', code: CRON_TICK_CODES.failed, run: 'failed' };
  }
  const r = tick.report;
  if (r?.outcome === 'failed') {
    return { heartbeat: 'failed', code: CRON_TICK_CODES.failed, run: 'failed' };
  }
  if (r?.outcome === 'refused') {
    return { heartbeat: 'worked', code: CRON_TICK_CODES.refused, run: 'refused' };
  }
  if (r?.worked) {
    return { heartbeat: 'worked', code: CRON_TICK_CODES.worked, run: r.outcome ?? 'ok' };
  }
  return {
    heartbeat: 'ok',
    code: CRON_TICK_CODES.ok,
    run: tick.trigger === 'manual' ? 'ok' : null,
  };
}

// ─── The recorder ───────────────────────────────────────────────────────────────────────────────

async function heartbeatOf(ctx: MutationCtx, job: string): Promise<Doc<'cronHeartbeats'> | null> {
  return await ctx.db
    .query('cronHeartbeats')
    .withIndex('by_job', (q) => q.eq('job', job))
    .first();
}

/**
 * **When recording began for each cron that has never ticked** (Ma157): a registered cron with no
 * heartbeat gets one holding only `watchedSince: now`, so Health can tell a cron that hasn't been due
 * yet from one that never runs — quiet until its first due time after this, then late (core's
 * `cronLiveness`). Called once a day by the cron records' own tick (`cronRunJobs.prune`); one point
 * read per registered cron (53), a write only for a cron with no row. A row it writes is the
 * recorder's to fill at the cron's first tick; it never moves a stamp it finds. Returns how many it
 * stamped.
 *
 * It also keeps each heartbeat's schedule (D407): a row with no `scheduleKey`, or one holding
 * another schedule (compared by what the rule reads, `scheduleMoved`), gets the registry's key, and
 * a seen move is stamped `scheduleChangedAt: now` (`scheduleFields`) — unless the cron was already
 * overdue under its old schedule by this tick's own last good run (Ma250, D424), when it gets no
 * stamp and loses an older one. A write only for a row with no key or a moved schedule.
 */
export async function watchUnrecordedCrons(ctx: MutationCtx, now: number): Promise<number> {
  let stamped = 0;
  // This tick's own last good run, read once and only for a change (Ma250): every key matched then.
  let keptAt: number | undefined | null = null;
  for (const entry of CRON_JOBS) {
    const hb = await heartbeatOf(ctx, entry.name);
    if (hb !== null) {
      // A schedule changed since the cron's last recorded tick (D407): seen here first when the
      // deploy landed after its last due time, so the day rollup that follows doesn't judge the
      // gap across it.
      if (hb.scheduleKey === undefined || scheduleMoved(entry, hb.scheduleKey)) {
        if (keptAt === null) keptAt = await schedulesKeptAt(ctx);
        await ctx.db.patch(hb._id, scheduleFields(entry, hb, now, keptAt));
      }
      continue;
    }
    const job = entry.name;
    await ctx.db.insert('cronHeartbeats', {
      job,
      watchedSince: now,
      scheduleKey: scheduleKeyOf(entry),
    });
    stamped++;
  }
  return stamped;
}

const sameUtcHour = (a: number, b: number) => Math.floor(a / HOUR_MS) === Math.floor(b / HOUR_MS);

/**
 * Whether a `sparse` job's tick is skipped: quiet (no run row), not the job's first in its UTC hour,
 * and not the first after a failure or kill (so recovery shows at once), with no run in flight.
 */
export function sparseSkips(
  entry: CronJobEntry,
  hb: Pick<Doc<'cronHeartbeats'>, 'lastTickAt' | 'lastOutcome' | 'runningSince'> | null,
  tick: Tick,
): boolean {
  if (entry.record !== 'sparse') return false;
  const out = outcomesOf(tick);
  if (out.run !== null || out.heartbeat !== 'ok') return false;
  if (hb?.lastTickAt === undefined || hb.runningSince !== undefined) return false;
  if (hb.lastOutcome !== 'ok' && hb.lastOutcome !== 'worked') return false;
  return sameUtcHour(hb.lastTickAt, tick.startedAt);
}

/**
 * **Record one tick** — the one writer of `cronHeartbeats`, `cronTicks`, `cronRuns` and the cron
 * lines of `runEvents` (with `begin`'s `runningSince`). Reads the heartbeat (`by_job`, one `eq`) and,
 * unless a sparse job's quiet tick is skipped, the bucket (`by_job_bucket`, two `eq`s); writes the
 * run row and its lines first for a tick that has one, then the bucket and the heartbeat. Returns
 * whether it wrote anything. Called through {@link recorder} so a test can make it throw.
 */
async function recordTick(
  ctx: MutationCtx,
  entry: CronJobEntry,
  tick: Tick,
): Promise<'recorded' | 'skipped'> {
  const job = entry.name;
  const hb = await heartbeatOf(ctx, job);
  if (sparseSkips(entry, hb, tick)) return 'skipped';
  const out = outcomesOf(tick);
  const ms = Math.max(0, Math.round(tick.finishedAt - tick.startedAt));
  const r = tick.report;

  let runId: Id<'cronRuns'> | undefined;
  // A chained job's head (D349): its tick is merged into the run it opened, never a second row.
  const chained = r?.runId !== undefined ? await chainRunOf(ctx, job, r.runId) : null;
  if (r?.runId !== undefined && chained === null) {
    console.warn(`cron "${job}": the report's run ${r.runId} is not an open run of this job`);
  }
  if (chained !== null) {
    runId = chained._id;
    await mergeHead(ctx, chained, tick, out.run);
  } else if (out.run !== null) {
    const causes = readCauses(r?.causes, tick.finishedAt);
    const pendingPass =
      r?.pendingPass === undefined
        ? null
        : ctx.db.system.normalizeId('_scheduled_functions', r.pendingPass);
    // A continuation can land before its tick is recorded (an action's next step, scheduled seconds
    // after the tick, outrunning the dispatcher's finish) and open the tick's run at its exact start.
    // That run is this tick's: the tick's own record is merged into it, never a second row. Kept to
    // the four families' crons (the Clerk check's steps raced so), whose day counter must hold one
    // run a tick; every other cron's record stays a row of its own, as before.
    const early = isDayCounted(job)
      ? await ctx.db
          .query('cronRuns')
          .withIndex('by_job_started', (q) => q.eq('job', job).eq('startedAt', tick.startedAt))
          .first()
      : null;
    if (early !== null) {
      runId = early._id;
      const summed = sumCounts(early.counts, readCounts(r?.counts) ?? {});
      await ctx.db.patch(early._id, {
        finishedAt: Math.max(early.finishedAt, tick.finishedAt),
        // A failure either way stands; else the tick's own outcome.
        outcome: early.outcome === 'failed' ? early.outcome : out.run,
        trigger: tick.trigger,
        ...(tick.byUserId !== undefined ? { byUserId: tick.byUserId } : {}),
        ...(r?.season !== undefined ? { season: r.season } : {}),
        ...(r?.detail !== undefined ? { detail: r.detail } : {}),
        ...(tick.error !== undefined ? { error: tick.error } : {}),
        counts: summed,
        ...(causes !== undefined ? { causes } : {}),
        ...(pendingPass !== null ? { pendingPass } : {}),
        ...(r?.owed !== undefined
          ? { owed: r.owed, owedUntil: r.owedUntil ?? tick.finishedAt + CRON_KILLED_AFTER_MS }
          : {}),
      });
      const lane = r?.owed !== undefined ? foldLaneOf(job) : null;
      if (lane !== null) await wakeFold(ctx, lane.lane);
      // The day counter already holds the run (its opener added it): the tick's counts, and the run
      // turning worked only now.
      await addToCronDay(ctx, job, tick.startedAt, {
        counts: r?.counts,
        run: false,
        worked: !runChanged(job, early.counts) && runChanged(job, summed),
      });
      await appendRunLines(ctx, early, r?.lines ?? [], Date.now());
    } else {
      runId = await ctx.db.insert('cronRuns', {
        job,
        startedAt: tick.startedAt,
        finishedAt: tick.finishedAt,
        outcome: out.run,
        trigger: tick.trigger,
        ...(tick.byUserId !== undefined ? { byUserId: tick.byUserId } : {}),
        ...(r?.season !== undefined ? { season: r.season } : {}),
        ...(r?.detail !== undefined ? { detail: r.detail } : {}),
        ...(tick.error !== undefined ? { error: tick.error } : {}),
        ...(r?.counts !== undefined ? { counts: r.counts } : {}),
        ...(causes !== undefined ? { causes } : {}),
        ...(pendingPass !== null ? { pendingPass } : {}),
        ...(r?.owed !== undefined
          ? { owed: r.owed, owedUntil: r.owedUntil ?? tick.finishedAt + CRON_KILLED_AFTER_MS }
          : {}),
        keepUntil: tick.startedAt + entry.retention.runDays * DAY_MS,
      });
      // A run that owes work wakes its lane's fold now (D407), so the reports of that work find a fold
      // pending and only read the lane: one point read, a write and a scheduled call when it was idle.
      const lane = r?.owed !== undefined ? foldLaneOf(job) : null;
      if (lane !== null) await wakeFold(ctx, lane.lane);
      // The day counter (B01-8i): a day-counted cron's run is added to its tick's day as it is written.
      await addToCronDay(ctx, job, tick.startedAt, {
        counts: r?.counts,
        run: true,
        worked: runChanged(job, r?.counts),
      });
      const at = Date.now();
      const keepUntil = tick.startedAt + entry.retention.lineDays * DAY_MS;
      for (const [seq, line] of (r?.lines ?? []).entries()) {
        await ctx.db.insert('runEvents', {
          cronRunId: runId,
          seq,
          at,
          loggedAt: line.loggedAt,
          kind: line.kind,
          text: line.text,
          keepUntil,
        });
      }
    }
  }

  const bucketMs = bucketMsOf(entry);
  const bucketStart = cronTickBucketStart(tick.startedAt, bucketMs);
  const packed = packTick(Math.floor((tick.startedAt - bucketStart) / 1000), out.code);
  const row = await ctx.db
    .query('cronTicks')
    .withIndex('by_job_bucket', (q) => q.eq('job', job).eq('bucketStart', bucketStart))
    .first();
  if (row === null) {
    await ctx.db.insert('cronTicks', {
      job,
      bucketStart,
      bucketMs,
      ticks: [packed],
      ms: [ms],
      keepUntil: bucketStart + bucketMs + entry.retention.tickDays * DAY_MS,
    });
  } else if (row.ticks.length < TICK_ROW_MAX) {
    await ctx.db.patch(row._id, { ticks: [...row.ticks, packed], ms: [...row.ms, ms] });
  }

  const failed = out.heartbeat === 'failed' || out.heartbeat === 'killed';
  // A move's lower bound (Ma250), read only when this tick finds another schedule's key.
  const keptAt = scheduleMoved(entry, hb?.scheduleKey) ? await schedulesKeptAt(ctx) : undefined;
  // An older tick recorded after a newer one (a manual run beside the cron's, finishing later, or
  // a kill found late) never moves the last good or last failed tick back, as `lastTickAt` doesn't.
  const newest = (at: number | undefined) => at === undefined || tick.startedAt >= at;
  const fields = {
    // A schedule change is stamped only by the newest tick: an older one recorded late (a kill found
    // late, a manual run finishing after a newer tick) may have run under the old schedule.
    ...(tick.startedAt >= (hb?.lastTickAt ?? 0)
      ? scheduleFields(entry, hb, tick.startedAt, keptAt)
      : {}),
    lastTickAt: Math.max(hb?.lastTickAt ?? 0, tick.startedAt),
    lastOutcome: out.heartbeat,
    lastMs: ms,
    failStreak: nextFailStreak(hb === null ? 0 : failStreakOf(hb), tick),
    ...(failed
      ? newest(hb?.lastFailedAt)
        ? {
            lastFailedAt: tick.startedAt,
            lastError: tick.error ?? r?.detail ?? (tick.killed ? 'killed' : out.heartbeat),
          }
        : {}
      : newest(hb?.lastOkAt)
        ? { lastOkAt: tick.startedAt }
        : {}),
    ...(runId !== undefined ? { lastRunId: runId } : {}),
  };
  if (hb === null) await ctx.db.insert('cronHeartbeats', { job, ...fields });
  else await ctx.db.patch(hb._id, fields);
  return 'recorded';
}

/** The heartbeat's key for an entry's schedule (D407), kept with the registry (`cronJobs.ts`). */
export { scheduleKeyOf };

/**
 * **When every heartbeat's schedule was last kept** (Ma250): the cron records' last good tick, whose
 * `watchUnrecordedCrons` gave each row the key then deployed. One point read; read only when a key
 * differs.
 */
export async function schedulesKeptAt(ctx: MutationCtx): Promise<number | undefined> {
  return (await heartbeatOf(ctx, CRON_RECORDS_JOB))?.lastOkAt;
}

/**
 * **A heartbeat's schedule fields at `at`** (D407): the key always; `scheduleChangedAt: at` when the
 * row held another key — a reschedule seen for the first time. A row from before the widen (no key)
 * takes the key without a change: what it ran under before is unknown. A cron that was already
 * overdue under its old schedule by the latest instant the move is known to have landed after
 * (`keptAt`, the cron records' last good tick, with the row's own facts; Ma250) gets no stamp, and
 * loses an older one: the move earns a cron that was late before it nothing, in the rule or the
 * rollup, which judge it from its last tick as they would with no move seen (under the new schedule:
 * the old one isn't kept).
 */
export function scheduleFields(
  entry: Pick<CronJobEntry, 'schedule' | 'record'>,
  hb: Pick<
    Doc<'cronHeartbeats'>,
    'scheduleKey' | 'lastTickAt' | 'watchedSince' | 'scheduleChangedAt'
  > | null,
  at: number,
  keptAt?: number,
): Pick<Doc<'cronHeartbeats'>, 'scheduleKey' | 'scheduleChangedAt'> {
  const scheduleKey = scheduleKeyOf(entry);
  if (hb === null || !scheduleMoved(entry, hb.scheduleKey)) return { scheduleKey };
  const late = overdueBeforeChange(entry, hb, changeLandedAfter(hb, keptAt));
  return { scheduleKey, scheduleChangedAt: late ? undefined : at };
}

/** The recorder, behind an object a test can spy on (its throwing is a failure order to prove). */
export const recorder = { recordTick };

/** What a continuation adds besides its counts (`addToTickRun`). */
export interface TickRunAddition {
  /**
   * The continuation gave up (it threw, or a full page moved nothing, D380): the run is marked
   * `failed` with this as its `error`, so Health reads *retrying* (D356 row 8) until the next tick.
   */
  failure?: string;
  /** The run's new headline (a chain that reached its pass cap says the rest wait). */
  detail?: string;
  /**
   * A chained prune's next pass, now owed a report (`cronRuns.pendingPass`), or `null` when the
   * chain ends here; absent leaves the field as it is (B01-8g-1a).
   */
  pendingPass?: Id<'_scheduled_functions'> | null;
  /**
   * The run starts exactly at `tickAt` (B01-8g-2): the job was handed its tick's own clock by the
   * dispatcher (`CronMutationJob.passesTick`), so the run is found by that equality, never by the
   * window — a job that ticks every minute has the previous minute's run inside the window.
   */
  exact?: boolean;
  /**
   * Work that followed the run rather than continuing it (B01-8g-2, N4 (b): a delivery batch, a
   * receipt check): its counts and lines join the run, its clock doesn't (`finishedAt` stays the
   * tick's, so *Took* is the tick's), and it never opens a run of its own.
   */
  followUp?: boolean;
  /** Lines to append after the run's own (at most {@link RUN_ADDED_LINES_MAX} added in all). */
  lines?: readonly CronReportLine[];
  /**
   * Lines that say how the run's owed work ended (a report arriving after the run stopped waiting):
   * appended after `lines` into the room kept for them ({@link RUN_CLOSING_LINES}), so they land even
   * when the run's added lines are spent.
   */
  closingLines?: readonly CronReportLine[];
  /**
   * Owed work, as a change (B01-8g-2): `+n` for work this addition schedules that will report back
   * (a pass's delivery batches, a batch's receipt check), `-1` for the owed work this addition is.
   * The run's `owed` is kept at or above zero and cleared at zero, with `owedUntil`.
   */
  owed?: number;
  /** When the owed work this addition schedules must have reported by; the run keeps the latest. */
  owedUntil?: number;
}

/**
 * **A mutation job's continuation, added to its tick's run** (B01-8g-1, D376, D380; Ma20 for the
 * Retention walks): a pass a mutation cron scheduled after its tick (a chained prune's next page, the
 * orphan walk's next pass, a departed account's photos, the removed-photo purge's next page) finds
 * the run its tick wrote — the job's newest `cronRuns` row started at or before `tickAt`
 * (`by_job_started`, desc, one row: Convex never overlaps a cron with itself, and no Retention cron
 * can be pressed, D377) — and sums `counts` into its counts (`passes` included when given). A
 * Retention pass adds no lines (its detail belongs in its counts); a follow-up may (`lines`). A
 * `failure` marks the run failed. Kept here so `cronRuns` keeps one module of writers.
 *
 * **Work that follows a tick** (B01-8g-2, N4 (b)): the flush's delivery batches and their receipt
 * checks carry the run's own start (`exact`, from the dispatcher's `tickAt`: a minute cron's previous
 * run sits inside the window) and add their counts and lines as a `followUp` — the run's clock stays
 * the tick's, and no run is opened for a tick that wrote none. Each also moves the run's `owed`:
 * `+n` as it schedules work that will report back, `-1` as it reports; {@link settleOwedRuns} stops
 * waiting on what never does.
 *
 * **A tick that wrote no run** (it changed nothing, yet scheduled a pass: the orphan walk's next lap,
 * a purge whose page only examined) **gets one now when the pass changed something or failed**
 * (B01-8g-1a), so *a run is a tick that changed something* holds for the whole chain: the row the
 * tick would have written — started at `tickAt`, `cron`-triggered (D377), kept as long — holding the
 * pass's counts; the tick's strip mark turns `worked` when the pass changed something, and the
 * heartbeat's last run points at the row when that tick is still its last. A pass that changed
 * nothing and didn't fail still writes nothing.
 *
 * **The range has a floor** ({@link TICK_RUN_WINDOW_MS} before `tickAt`): the tick's run starts with
 * the dispatcher's clock, a moment before the job's own (`tickAt`), so a run older than that is
 * another tick's — yesterday's, when today's tick was quiet — and is never added to.
 *
 * Reads one row (one index range) and patches it: concurrent passes (the departed sweep's accounts)
 * conflict on the row, and Convex retries the later against the first's write, so the sums hold.
 * Work that reports back in bursts (the rollup's links, delivery batches and receipt checks) no
 * longer comes here itself: it writes a report of its own (`cronRunReports.reportToRun`, D407), and
 * one fold at a time adds the reports by the same rules.
 * Opening a run adds the heartbeat's point read and the tick's bucket row (two `eq`s), and their
 * patches. Returns whether it wrote a run.
 */
export async function addToTickRun(
  ctx: MutationCtx,
  job: string,
  tickAt: number,
  counts: Readonly<Record<string, number>>,
  add: TickRunAddition = {},
): Promise<boolean> {
  const { failure, detail, pendingPass, exact, followUp, lines, closingLines, owed, owedUntil } =
    add;
  const from = exact === true ? tickAt : tickAt - TICK_RUN_WINDOW_MS;
  const run = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) =>
      q.eq('job', job).gte('startedAt', from).lte('startedAt', tickAt),
    )
    .order('desc')
    .first();
  const now = Date.now();
  const marks = {
    ...(failure !== undefined
      ? { outcome: 'failed' as const, error: errorText(new Error(failure)) }
      : {}),
    ...(detail !== undefined && detail.length > 0
      ? { detail: trimText(detail, RUN_DETAIL_MAX) }
      : {}),
    ...(pendingPass !== undefined ? { pendingPass: pendingPass ?? undefined } : {}),
    ...owedMarks(run, owed, owedUntil, now),
  };
  if (run === null) {
    if (followUp === true) return false;
    const opened = await openTickRun(ctx, job, tickAt, counts, marks, failure !== undefined);
    if (opened !== null && (lines !== undefined || closingLines !== undefined)) {
      await appendRunLines(ctx, opened, lines ?? [], now, closingLines);
    }
    if (opened !== null) {
      await addToCronDay(ctx, job, tickAt, { counts, run: true, worked: runChanged(job, counts) });
    }
    return opened !== null;
  }
  const summed = sumCounts(run.counts, readCounts(counts) ?? {});
  // The day counter (B01-8i): the addition's counts, and the run turning worked only now.
  await addToCronDay(ctx, job, run.startedAt, {
    counts,
    run: false,
    worked: !runChanged(job, run.counts) && runChanged(job, summed),
  });
  await ctx.db.patch(run._id, {
    counts: summed,
    ...(followUp === true ? {} : { finishedAt: Math.max(run.finishedAt, now) }),
    ...marks,
  });
  if (lines !== undefined || closingLines !== undefined) {
    await appendRunLines(ctx, run, lines ?? [], now, closingLines);
  }
  return true;
}

/** `add` summed into `base`, key by key; a new key past {@link RUN_COUNTS_MAX} is dropped. */
export function sumCounts(
  base: Readonly<Record<string, number>> | undefined,
  add: Readonly<Record<string, number>>,
): Record<string, number> {
  const summed: Record<string, number> = { ...(base ?? {}) };
  let keys = Object.keys(summed).length;
  for (const [key, n] of Object.entries(add)) {
    if (key in summed) summed[key] = (summed[key] ?? 0) + n;
    else if (keys < RUN_COUNTS_MAX) {
      summed[key] = n;
      keys++;
    }
  }
  return summed;
}

/**
 * The run's owed work after an addition (B01-8g-2): nothing when the addition says nothing of it;
 * cleared at zero; else the count (at most {@link OWED_MAX}) and the later of the two clocks (an
 * addition that owes more without a clock waits {@link CRON_KILLED_AFTER_MS}).
 */
export function owedMarks(
  run: Pick<Doc<'cronRuns'>, 'owed' | 'owedUntil'> | null,
  owed: number | undefined,
  owedUntil: number | undefined,
  now: number,
): Partial<Pick<Doc<'cronRuns'>, 'owed' | 'owedUntil'>> {
  if (owed === undefined || !Number.isFinite(owed)) return {};
  const left = Math.min(OWED_MAX, Math.max(0, (run?.owed ?? 0) + Math.trunc(owed)));
  if (left === 0) return run?.owed === undefined ? {} : { owed: undefined, owedUntil: undefined };
  const until = owedUntil ?? (owed > 0 ? now + CRON_KILLED_AFTER_MS : undefined);
  return { owed: left, owedUntil: Math.max(run?.owedUntil ?? 0, until ?? 0) };
}

/**
 * Lines a later addition brings to its run, appended after the run's own (B01-8g-2): the run's last
 * line read for its place (`by_cron_run_seq`, desc, one row), at most {@link RUN_ADDED_LINES_MAX} lines
 * past the most a report may carry, the rest dropped (`max`: the most taken from `raw` before the
 * room is checked, one report's worth unless a caller adds several reports at once, D407). The last {@link RUN_CLOSING_LINES} of that room
 * are kept for `closing` — the words that say how the run's owed work ended — so a run whose added
 * lines are spent still says it stopped waiting. Kept as long as the run's own lines.
 */
export async function appendRunLines(
  ctx: MutationCtx,
  run: Pick<Doc<'cronRuns'>, '_id' | 'job' | 'startedAt'>,
  raw: readonly CronReportLine[],
  now: number,
  closing: readonly CronReportLine[] = [],
  max: number = CRON_REPORT_MAX_LINES,
): Promise<number> {
  const lines = readLines(raw, now, max) ?? [];
  const ending = readLines(closing, now, RUN_CLOSING_LINES) ?? [];
  if (lines.length === 0 && ending.length === 0) return 0;
  const last = await ctx.db
    .query('runEvents')
    .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run._id))
    .order('desc')
    .first();
  const first = last === null ? 0 : last.seq + 1;
  const room = Math.max(0, CRON_REPORT_MAX_LINES + RUN_ADDED_LINES_MAX - first);
  const lineDays = (cronJob(run.job)?.retention ?? CRON_RETENTION).lineDays;
  const keepUntil = run.startedAt + lineDays * DAY_MS;
  const plain = lines.slice(0, Math.max(0, room - RUN_CLOSING_LINES));
  const kept = [...plain, ...ending.slice(0, room - plain.length)];
  for (const [i, line] of kept.entries()) {
    await ctx.db.insert('runEvents', {
      cronRunId: run._id,
      seq: first + i,
      at: now,
      loggedAt: line.loggedAt,
      kind: line.kind,
      text: line.text,
      keepUntil,
    });
  }
  return kept.length;
}

/** Lines later additions may append to one run, past the most its own report may carry. */
export const RUN_ADDED_LINES_MAX = 100;

/** Of those, the last few, kept for the lines that say how a run's owed work ended. */
export const RUN_CLOSING_LINES = 4;

/** Runs {@link settleOwedRuns} stops waiting on in one call, at most. */
export const OWED_SETTLE_MAX = 10;

/** The line a run gets when it stops waiting on owed work that never reported (plain words). */
export function unreportedLine(n: number): string {
  return n === 1
    ? 'Stopped waiting on 1 delivery batch or receipt check that never reported back'
    : `Stopped waiting on ${n} delivery batches or receipt checks that never reported back`;
}

/**
 * **Stop waiting on owed work that never reported** (B01-8g-2, N4 (b)): the job's runs whose
 * `owedUntil` has passed (`by_job_owed_until`, `gt(0)`: the field is optional, `lte(now)`), at most
 * {@link OWED_SETTLE_MAX}: each gets its owed count added as `unreported`, one line saying so, and its
 * `owed` and `owedUntil` cleared. The outcome is left as it is: owed work is delivery's, and a
 * delivery that went quiet is a count on the run, never a red one (the founder's Health rule: no
 * new red). Called by the job's own tick (the flush and the retry, inside their budget: one range,
 * and per run a patch, a line's place read and its insert). A report that arrives after still adds its
 * counts. Returns the runs it settled — each one's start and the `unreported` it was given — so a
 * caller that keeps its own sums (the Notifications day counter) adds the same without reading again.
 *
 * First, for a job whose reports are folded (D407), a lane with reports waiting whose fold is idle or
 * stuck past `FOLD_STUCK_MS` is woken (`lib/foldLanes.wakeIfWaiting`: one range, `first`): the tick is
 * the backstop for a fold chain that died. A report still waiting when this settle runs is then
 * folded after it as a late one — its counts land once, and the run's lines say it came after the
 * wait (true for every report but one written in the second before the settle).
 *
 * `line` words the settle for the job's own owed work (B01-8h-1: the metrics rollup's links, core's
 * `rollupUnreportedLine`); absent, delivery's ({@link unreportedLine}).
 */
export async function settleOwedRuns(
  ctx: MutationCtx,
  job: string,
  now: number,
  line: (n: number) => string = unreportedLine,
): Promise<SettledRun[]> {
  // Reports waiting on a fold that died are folded before anything waits much longer (D407).
  const lane = foldLaneOf(job);
  if (lane !== null) await wakeIfWaiting(ctx, lane.lane, now);
  const due = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_owed_until', (q) =>
      q.eq('job', job).gt('owedUntil', 0).lte('owedUntil', now),
    )
    .take(OWED_SETTLE_MAX);
  const settled: SettledRun[] = [];
  for (const run of due) {
    const n = Math.max(0, run.owed ?? 0);
    await ctx.db.patch(run._id, {
      counts: sumCounts(run.counts, { unreported: n }),
      owed: undefined,
      owedUntil: undefined,
    });
    await appendRunLines(ctx, run, [], now, [{ kind: 'warn', text: line(n), loggedAt: now }]);
    settled.push({ startedAt: run.startedAt, unreported: n });
  }
  return settled;
}

/** A run {@link settleOwedRuns} stopped waiting on: its start, and the `unreported` it added. */
export interface SettledRun {
  startedAt: number;
  unreported: number;
}

/**
 * **What a lap's next pass carries while its tick's run is unwritten** (B01-8g-1a): a tick that
 * changed nothing writes no run, so the counts of it and of each quiet pass after it ride the chain
 * (a pass's `carried` argument) until a pass changes something, which opens the run with all of them
 * ({@link addOrCarry}). The tick's: its counts when it changed nothing, else `undefined` (its run is
 * written).
 */
export function carriedAfterTick(
  job: string,
  counts: Readonly<Record<string, number>>,
): Record<string, number> | undefined {
  return continuationChanged(job, counts) ? undefined : { ...counts };
}

/** The `carried` argument a self-continuing pass takes (see {@link carriedAfterTick}). */
export const carriedArg = v.optional(v.record(v.string(), v.number()));

/**
 * **A pass's counts added to its tick's run, or carried on** (B01-8g-1a): with nothing carried, the
 * tick's run is written (or the lap predates carrying): {@link addToTickRun}, `passes` + 1. With
 * counts carried, this pass's are summed into them; if the sum changed something the run is opened
 * with it, else nothing is written and the sum is what the next pass carries. Returns that. `add`
 * (its log lines, a detail) goes with whichever write this pass makes; a pass that only carries
 * writes nothing, so it has none to keep.
 */
export async function addOrCarry(
  ctx: MutationCtx,
  job: string,
  tickAt: number,
  counts: Readonly<Record<string, number>>,
  carried: Readonly<Record<string, number>> | undefined,
  add: TickRunAddition = {},
): Promise<Record<string, number> | undefined> {
  const own = { ...counts, passes: (counts.passes ?? 0) + 1 };
  if (carried === undefined) {
    await addToTickRun(ctx, job, tickAt, own, add);
    return undefined;
  }
  const total: Record<string, number> = { ...carried };
  for (const [k, n] of Object.entries(own)) total[k] = (total[k] ?? 0) + n;
  if (!continuationChanged(job, total)) return total;
  await addToTickRun(ctx, job, tickAt, total, add);
  return undefined;
}

/**
 * Every family cron's count spec (core's `RETENTION_COUNTS`, `NOTIFICATIONS_COUNTS`, and since
 * B01-8h-1 `ANALYTICS_COUNTS`; since B01-8i the four day-counted families', `DAY_COUNTED_SPECS`),
 * by job.
 */
const COUNT_SPECS: Readonly<Record<string, CronCountSpec | undefined>> = {
  ...RETENTION_COUNTS,
  ...NOTIFICATIONS_COUNTS,
  ...ANALYTICS_COUNTS,
  ...DAY_COUNTED_SPECS,
};

/**
 * Whether a continuation's counts changed something: its job's spec (core's `RETENTION_COUNTS`,
 * `NOTIFICATIONS_COUNTS`, `ANALYTICS_COUNTS`, `DAY_COUNTED_SPECS`) when it has one, else any count
 * but `passes` above zero.
 */
function continuationChanged(job: string, counts: Readonly<Record<string, number>>): boolean {
  const spec = COUNT_SPECS[job];
  if (spec !== undefined) return changedSomething(spec, counts);
  return Object.entries(counts).some(([k, n]) => k !== 'passes' && n > 0);
}

/**
 * The run a quiet tick would have written, opened by its continuation (see {@link addToTickRun}):
 * nothing when the pass changed nothing and didn't fail, or the job isn't in the registry.
 */
async function openTickRun(
  ctx: MutationCtx,
  job: string,
  tickAt: number,
  counts: Readonly<Record<string, number>>,
  marks: Partial<
    Pick<Doc<'cronRuns'>, 'outcome' | 'error' | 'detail' | 'pendingPass' | 'owed' | 'owedUntil'>
  >,
  failed: boolean,
): Promise<Doc<'cronRuns'> | null> {
  const entry = cronJob(job);
  const changed = continuationChanged(job, counts);
  if (entry === null || !(changed || failed)) return null;
  const kept = readCounts(counts);
  const runId = await ctx.db.insert('cronRuns', {
    job,
    startedAt: tickAt,
    finishedAt: Math.max(tickAt, Date.now()),
    outcome: 'ok',
    trigger: 'cron',
    ...(kept !== undefined ? { counts: kept } : {}),
    ...marks,
    keepUntil: tickAt + entry.retention.runDays * DAY_MS,
  });
  // The heartbeat's last run, when the quiet tick is still its last (a later tick's run is newer).
  const hb = await heartbeatOf(ctx, job);
  const last = hb?.lastTickAt;
  if (hb !== null && last !== undefined && last >= tickAt - TICK_RUN_WINDOW_MS && last <= tickAt) {
    await ctx.db.patch(hb._id, {
      lastRunId: runId,
      ...(changed && hb.lastOutcome === 'ok' ? { lastOutcome: 'worked' as const } : {}),
    });
  }
  if (changed) await markTickWorked(ctx, entry, tickAt);
  return await ctx.db.get(runId);
}

/**
 * The quiet tick's mark on its strip turned `worked` (the rollup's `worked` count reads it): the
 * newest `ok` mark in `tickAt`'s bucket stamped inside the {@link TICK_RUN_WINDOW_MS} before it. A
 * tick whose stamp fell in the bucket before (a moment before an hour or a midnight) is left as it
 * was: its run is written all the same.
 */
async function markTickWorked(ctx: MutationCtx, entry: CronJobEntry, tickAt: number) {
  const bucketMs = bucketMsOf(entry);
  const bucketStart = cronTickBucketStart(tickAt, bucketMs);
  const row = await ctx.db
    .query('cronTicks')
    .withIndex('by_job_bucket', (q) => q.eq('job', entry.name).eq('bucketStart', bucketStart))
    .first();
  if (row === null) return;
  const from = Math.floor((tickAt - TICK_RUN_WINDOW_MS - bucketStart) / 1000);
  const to = Math.floor((tickAt - bucketStart) / 1000);
  for (let i = row.ticks.length - 1; i >= 0; i--) {
    const { offsetSec, code } = unpackTick(row.ticks[i] as number);
    if (offsetSec < from || offsetSec > to || code !== CRON_TICK_CODES.ok) continue;
    const ticks = [...row.ticks];
    ticks[i] = packTick(offsetSec, CRON_TICK_CODES.worked);
    await ctx.db.patch(row._id, { ticks });
    return;
  }
}

/**
 * How long before a continuation's `tickAt` its tick's run may have started: the dispatcher stamps
 * the run a moment before the job reads its own clock (a mutation runs a second at most). A minute
 * is margin; a run older than that is another tick's.
 */
export const TICK_RUN_WINDOW_MS = 60_000;

/** One line per tick in Convex's log, naming the job (behind a dispatcher, the log can't). */
function logTick(entry: CronJobEntry, tick: Tick, wrote: 'recorded' | 'skipped' | 'unrecorded') {
  const out = outcomesOf(tick);
  const took = Math.round(tick.finishedAt - tick.startedAt);
  const line = `cron "${entry.name}": ${out.run ?? out.heartbeat} in ${took} ms (${wrote})`;
  if (out.heartbeat === 'failed' || out.heartbeat === 'killed') {
    console.error(
      `${line}: ${tick.error ?? tick.report?.detail ?? (tick.killed ? 'never finished' : out.heartbeat)}`,
    );
  } else console.log(line);
}

// ─── The mutation dispatcher ────────────────────────────────────────────────────────────────────

/** What a mutation job's nested transaction may use: what is left, less the recorder's reserve. */
export async function nestedLimits(ctx: MutationCtx): Promise<Record<string, number>> {
  const m = await ctx.meta.getTransactionMetrics();
  const out: Record<string, number> = {};
  for (const [key, reserve] of Object.entries(RECORDER_RESERVE)) {
    out[key] = Math.max(0, m[key as keyof typeof RECORDER_RESERVE].remaining - reserve);
  }
  return out;
}

/**
 * A mutation job's report: as {@link readReport}, less `runId` — a chain is an action's (its batches
 * fetch), and the merge's reads and line deletes are outside the reserve a nested job leaves.
 */
function mutationReport(result: unknown, now: number): CronReport | null {
  const report = readReport(result, now);
  if (report?.runId !== undefined) delete report.runId;
  return report;
}

export const tickMutation = internalMutation({
  args: tickArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const entry = requireCronJob(args.job, 'mutation');
    if (skipsHere(entry)) return null;
    const startedAt = Date.now();
    const transactionLimits = await nestedLimits(ctx);
    let result: unknown = null;
    let error: string | undefined;
    try {
      // A job that keys its later work to its run (B01-8g-2) is handed the run's start as `tickAt`.
      const args = entry.passesTick === true ? { ...entry.args, tickAt: startedAt } : entry.args;
      result = await ctx.runMutation(entry.fn, args, { transactionLimits });
    } catch (err) {
      error = errorText(err);
    }
    const finishedAt = Date.now();
    const tick: Tick = {
      startedAt,
      finishedAt,
      trigger: args.trigger ?? 'cron',
      ...(args.byUserId !== undefined ? { byUserId: args.byUserId } : {}),
      ...(error !== undefined ? { error } : {}),
      report: error === undefined ? mutationReport(result, finishedAt) : null,
      ...(error === undefined && heldBackOf(result) ? { heldBack: true } : {}),
    };
    let wrote: 'recorded' | 'skipped' | 'unrecorded';
    try {
      wrote = await recorder.recordTick(ctx, entry, tick);
    } catch (err) {
      // Never rethrown: the job's nested transaction commits only with this one.
      console.error(
        `cron "${entry.name}": the recorder failed, the job's work is kept: ${errorText(err)}`,
      );
      wrote = 'unrecorded';
    }
    logTick(entry, tick, wrote);
    return null;
  },
});

// ─── The action dispatcher ──────────────────────────────────────────────────────────────────────

const reportValidator = v.object({
  worked: v.boolean(),
  outcome: v.optional(literals(REPORT_OUTCOMES)),
  detail: v.optional(v.string()),
  counts: v.optional(v.record(v.string(), v.number())),
  season: v.optional(v.string()),
  lines: v.optional(
    v.array(v.object({ kind: literals(LINE_KINDS), text: v.string(), loggedAt: v.number() })),
  ),
  runId: v.optional(v.string()),
  causes: v.optional(v.array(cronCauseTally)),
});

/**
 * Whether a `runningSince` stamp `begin` finds belongs to a tick that died (Ma27 (b), B01-8b-2):
 *
 * - **a cron tick finding a cron stamp: at any age** — Convex never starts a cron while its last run
 *   is still executing, so a cron stamp the next cron tick finds is a run that never finished;
 * - otherwise (a manual press, which can overlap a live cron run; or a manual stamp, or one stamped
 *   before the trigger was kept): **the age rule**, past core's `CRON_KILLED_AFTER_MS` (the measured
 *   action limit and a minute).
 */
export function stampKilled(
  stamp: { since: number; trigger: Trigger | undefined },
  tick: { startedAt: number; trigger: Trigger },
): boolean {
  if (tick.trigger === 'cron' && stamp.trigger === 'cron') return true;
  return tick.startedAt - stamp.since > CRON_KILLED_AFTER_MS;
}

/**
 * An announcing action's start: stamps `runningSince` with this tick's start (so it is never older
 * than the heartbeat's last tick), with the trigger and presser that started it
 * (`runningTrigger`, `runningByUserId`). A stamp already there that {@link stampKilled} calls dead is
 * a tick that never finished: recorded `killed` first, **with the trigger and presser it really had**
 * (Ma30; `cron` and no presser for a stamp from before they were kept), its end the action limit or
 * this tick's start, whichever is sooner. A live one is overwritten: a run still inside the limit (a
 * manual run beside the cron's) finishes and records as usual (its `finish` leaves the newer stamp
 * alone), and one killed young by a deploy goes unrecorded as killed until the next cron tick — never
 * a false kill.
 */
export const begin = internalMutation({
  args: {
    job: v.string(),
    startedAt: v.number(),
    /** This tick's trigger: `cron` when absent (a caller from before Ma27 (b)). */
    trigger: v.optional(literals(CRON_TRIGGERS)),
    byUserId: v.optional(v.id('profiles')),
  },
  returns: v.null(),
  handler: async (ctx, { job, startedAt, trigger = 'cron', byUserId }) => {
    const entry = requireCronJob(job, 'action');
    const hb = await heartbeatOf(ctx, job);
    const since = hb?.runningSince;
    if (
      since !== undefined &&
      stampKilled({ since, trigger: hb?.runningTrigger }, { startedAt, trigger })
    ) {
      // A chained head that died (D349): the run it opened (with its own start) takes the kill,
      // so the death is one row, never a second `killed` row beside the chain's.
      const opened = await chainRunStartedAt(ctx, job, since);
      const tick: Tick = {
        startedAt: since,
        finishedAt: Math.max(since, Math.min(since + CONVEX_ACTION_LIMIT_MS, startedAt)),
        trigger: hb?.runningTrigger ?? 'cron',
        ...(hb?.runningByUserId !== undefined ? { byUserId: hb.runningByUserId } : {}),
        killed: true,
        report: opened === null ? null : { worked: true, runId: opened._id },
      };
      await recorder.recordTick(ctx, entry, tick);
      logTick(entry, tick, 'recorded');
    }
    const stamp = {
      runningSince: startedAt,
      runningTrigger: trigger,
      runningByUserId: byUserId,
    };
    const now = await heartbeatOf(ctx, job);
    if (now === null) {
      await ctx.db.insert('cronHeartbeats', {
        job,
        runningSince: startedAt,
        runningTrigger: trigger,
        ...(byUserId !== undefined ? { runningByUserId: byUserId } : {}),
      });
    } else await ctx.db.patch(now._id, stamp);
    return null;
  },
});

/** An action tick's end: records it, and clears `runningSince` if this tick set it. */
export const finish = internalMutation({
  args: {
    job: v.string(),
    trigger: literals(CRON_TRIGGERS),
    byUserId: v.optional(v.id('profiles')),
    startedAt: v.number(),
    finishedAt: v.number(),
    error: v.optional(v.string()),
    report: v.union(reportValidator, v.null()),
    /** The job said it held back (fork 10, {@link heldBackOf}). */
    heldBack: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const entry = requireCronJob(args.job, 'action');
    const tick: Tick = {
      startedAt: args.startedAt,
      finishedAt: args.finishedAt,
      trigger: args.trigger,
      ...(args.byUserId !== undefined ? { byUserId: args.byUserId } : {}),
      ...(args.error !== undefined ? { error: args.error } : {}),
      report: args.report,
      ...(args.heldBack === true ? { heldBack: true } : {}),
    };
    const wrote = await recorder.recordTick(ctx, entry, tick);
    const hb = await heartbeatOf(ctx, args.job);
    if (hb !== null && hb.runningSince === args.startedAt) {
      await ctx.db.patch(hb._id, {
        runningSince: undefined,
        runningTrigger: undefined,
        runningByUserId: undefined,
      });
    }
    logTick(entry, tick, wrote);
    return null;
  },
});

export const tickAction = internalAction({
  args: tickArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const entry = requireCronJob(args.job, 'action');
    if (skipsHere(entry)) return null;
    const startedAt = Date.now();
    if (entry.announces) {
      try {
        await ctx.runMutation(internal.cronRuns.begin, {
          job: entry.name,
          startedAt,
          trigger: args.trigger ?? 'cron',
          ...(args.byUserId !== undefined ? { byUserId: args.byUserId } : {}),
        });
      } catch (err) {
        console.error(
          `cron "${entry.name}": begin failed, running the job anyway: ${errorText(err)}`,
        );
      }
    }
    let result: unknown = null;
    let thrown: { error: unknown } | null = null;
    try {
      // The third argument is the tick (D349): a chained job opens its run with it.
      result = await entry.handler(
        ctx,
        entry.args as never,
        tickContextOf(entry.name, startedAt, args.trigger ?? 'cron', args.byUserId),
      );
    } catch (error) {
      thrown = { error };
    }
    const finishedAt = Date.now();
    // A thrown error may carry its run's report (core's `withCronReport`): its detail is kept.
    const report = readReport(thrown === null ? result : thrown.error, finishedAt);
    // An owed pass is a mutation chain's (B01-8g-1a): `finish`'s validator has no place for one.
    if (report?.pendingPass !== undefined) delete report.pendingPass;
    // Owed work is a mutation job's (B01-8g-2): an action reports its own work as it goes.
    if (report?.owed !== undefined) delete report.owed;
    if (report?.owedUntil !== undefined) delete report.owedUntil;
    const sendFinish = () =>
      ctx.runMutation(internal.cronRuns.finish, {
        job: entry.name,
        trigger: args.trigger ?? 'cron',
        ...(args.byUserId !== undefined ? { byUserId: args.byUserId } : {}),
        startedAt,
        finishedAt,
        ...(thrown !== null ? { error: errorText(thrown.error) } : {}),
        report,
        ...(thrown === null && heldBackOf(result) ? { heldBack: true } : {}),
      });
    try {
      // A chained head's finish closes its branch on a row its batches are stepping on: a lost write
      // conflict there would leave the run open until the next run calls it killed, so it is sent
      // again (it never committed). Every other job's finish is sent once, as before.
      await (report?.runId !== undefined ? retryOnWriteConflict(sendFinish) : sendFinish());
    } catch (err) {
      console.error(
        `cron "${entry.name}": finish failed, the tick is unrecorded: ${errorText(err)}`,
      );
    }
    // Rethrown, so Convex's own record of the cron says failed as well.
    if (thrown !== null) throw thrown.error;
    return null;
  },
});

// ─── A run that continues past its tick (D349, B01-8c) ──────────────────────────────────────────
//
// **The model.** A chained job opens its run before its first batch (`openRun`: `open: 1`, the head's
// own branch). Every branch is opened by whoever starts it and closed by itself:
//
// - the head, before it runs a batch inline or schedules one, opens a branch for it
//   (`chainStep({ runId, opened: 1 })`, no batch counted);
// - a batch, when it ends, sends its tallies with `closed: 1` and `opened: n` for the n
//   continuations it is about to schedule (then schedules them);
// - the head's own branch closes when its tick is recorded: the dispatcher merges the head's report
//   (which names the run: `cronReport.runId`) into the run with `closed: 1`. A head with no tick (a
//   chain another job scheduled) closes it itself: `chainStep({ runId, closed: 1, head: true })`.
//
// The run closes when `open` reaches 0, so it can't close while any branch is still running, in any
// order the steps arrive. `steps` counts the batches (steps that closed a branch, the head's close
// excepted).
//
// **What happens when something fails** (each order has its test in `cronChain.test.ts`):
//
// - *`openRun` throws*: the job runs unrecorded as a chain (`lib/chainRun.openChainRun` answers no
//   run, every later step is skipped); its head's tick is recorded as before the chain (a run row of
//   its own, the first batch's counts if the head reports them).
// - *A `chainStep` throws* (mid-chain): the batch's work is kept and it still schedules its next
//   (`lib/chainRun.chainStepSafely` catches and logs); the run misses that step's tallies. A
//   continuing batch's step opens one branch as it closes its own, so losing it leaves `open` right
//   (proven: 79 of 80 steps recorded, the run closed `ok`). A lost last step leaves `open` one too
//   many: the run reads quiet, then stopped, and the next `openRun` closes it `killed`. A lost pure
//   open (the head's, before a batch) leaves it one too few: the run closes early, `ok`, its last
//   steps logged as stragglers.
// - *The closing step never arrives* (a batch killed by the action limit, a deploy, a throw before its
//   step): `open` stays above 0 and `progressAt` ages — `running` for 15 minutes, then `quiet` (*No
//   word since …*), then `stopped` past the action limit and a minute (core's `chainLiveness`); the
//   next `openRun` of the job closes it `killed` (*No word after step N*), its end its last word.
// - *Two branches close at once*: each step reads the run and patches it in one transaction; Convex
//   serializes the two (a write conflict retries the later one against the first's write), so `open`
//   reaches 0 exactly once and the run closes once.
// - *A step retried after a write conflict*: a mutation's retry re-runs the whole transaction against
//   fresh reads, and only one attempt commits, so a step is counted once. Branches stepping on the one
//   row at once can lose a conflict on all of Convex's own retries (measured on a local backend with
//   instant batches: 6 of 320 steps over 8 branches); that error means the step didn't commit, so
//   `chainStepSafely` sends it again (`retryOnWriteConflict`, four attempts in all), and so does the
//   dispatcher for a chained head's `finish` — whose lost close would otherwise leave the run open
//   until the next run called it killed. No other error is ever resent (it may have committed).
// - *A straggler* (a step on a run already closed: a batch outliving its run's kill, or one after an
//   early close): nothing changes, one log line.
// - *The head throws* with its run open: its error rides its report (`withCronReport`, `runId` kept),
//   the merge closes the head's branch with the error, and the run closes `failed` when its last
//   branch ends. *The head is killed*: the next tick's `begin` finds the run the dead tick opened (by
//   its start) and closes the head's branch with an error — or, if the whole chain has stopped, the
//   run `killed` — so the death is one row, never a second `killed` row beside the chain's.

/** The most branches one step may open or close: a fan-out is a few tiers, never more. */
export const CHAIN_BRANCHES_MAX = 64;

/** What one step brings to its run (the arguments of `chainStep`, and the head's merge). */
interface ChainStepInput {
  opened?: number;
  closed?: number;
  counts?: Record<string, number>;
  causes?: CronCauseTally[];
  lines?: CronReportLine[];
  error?: string;
  /** The head's report outcome: `capped` or `refused` is kept as the run's; `failed` is an error. */
  outcome?: CronReport['outcome'];
  detail?: string;
  season?: string;
}

const branchCount = (n: number | undefined): number =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(CHAIN_BRANCHES_MAX, Math.max(0, Math.floor(n)))
    : 0;

/** The run `runId` names, if it is a chained run of `job`; else `null`. */
async function chainRunOf(
  ctx: MutationCtx,
  job: string,
  runId: string,
): Promise<Doc<'cronRuns'> | null> {
  const id = ctx.db.normalizeId('cronRuns', runId);
  if (id === null) return null;
  const run = await ctx.db.get(id);
  return run !== null && run.job === job && run.chain !== undefined ? run : null;
}

/**
 * Write a step's lines under the run's cap (core's `planChainLines`: the first 200 and the newest
 * 100 kept, the middle dropped and counted): at most 300 inserts and 100 deletes, one range read.
 */
async function writeChainLines(
  ctx: MutationCtx,
  run: Doc<'cronRuns'>,
  chain: NonNullable<Doc<'cronRuns'>['chain']>,
  lines: CronReportLine[],
  now: number,
): Promise<{ lines: number; linesDropped: number }> {
  const plan = planChainLines(chain, lines.length);
  if (plan.drop !== null) {
    const { from, to } = plan.drop;
    const doomed = await ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) =>
        q.eq('cronRunId', run._id).gte('seq', from).lt('seq', to),
      )
      .take(CHAIN_LINES_TAIL);
    for (const row of doomed) await ctx.db.delete(row._id);
  }
  const lineDays = (cronJob(run.job)?.retention ?? CRON_RETENTION).lineDays;
  const keepUntil = run.startedAt + lineDays * DAY_MS;
  for (const { index, seq } of plan.insert) {
    const line = lines[index] as CronReportLine;
    await ctx.db.insert('runEvents', {
      cronRunId: run._id,
      seq,
      at: now,
      loggedAt: line.loggedAt,
      kind: line.kind,
      text: line.text,
      keepUntil,
    });
  }
  return { lines: plan.lines, linesDropped: plan.linesDropped };
}

/**
 * **Apply one step to its run** — the one writer of a chained run after `openRun`: one patch of the
 * run, plus its lines. `mode: 'head'` is the head's own branch closing (not a batch, so `steps`
 * doesn't move). A step on a run already closed changes nothing.
 */
async function applyChainStep(
  ctx: MutationCtx,
  run: Doc<'cronRuns'>,
  step: ChainStepInput,
  mode: 'batch' | 'head',
): Promise<void> {
  const chain = run.chain;
  if (chain === undefined || !(chain.open > 0)) {
    console.warn(
      `cron "${run.job}": a step on run ${run._id}, already closed (${run.outcome}); nothing changed`,
    );
    return;
  }
  const now = Date.now();
  const kept = await writeChainLines(
    ctx,
    run,
    chain,
    readLines(step.lines, now, CRON_REPORT_MAX_LINES) ?? [],
    now,
  );
  const closed = branchCount(step.closed);
  const open = Math.max(0, chain.open + branchCount(step.opened) - closed);
  const counts = mergeChainCounts(run.counts, readCounts(step.counts), RUN_COUNTS_MAX);
  const causes = mergeCauseTallies(run.causes, readCauses(step.causes, now));
  const error =
    run.error ??
    (step.error !== undefined && step.error.length > 0
      ? trimText(step.error, RUN_ERROR_MAX)
      : undefined);
  const held =
    run.outcome === 'ok' && (step.outcome === 'capped' || step.outcome === 'refused')
      ? step.outcome
      : run.outcome;
  await ctx.db.patch(run._id, {
    chain: {
      open,
      steps: chain.steps + (mode === 'batch' && closed > 0 ? 1 : 0),
      progressAt: Math.max(chain.progressAt, now),
      lines: kept.lines,
      ...(kept.linesDropped > 0 ? { linesDropped: kept.linesDropped } : {}),
    },
    ...(Object.keys(counts).length > 0 ? { counts } : {}),
    ...(causes.length > 0 ? { causes } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(step.detail !== undefined && step.detail.length > 0
      ? { detail: trimText(step.detail, RUN_DETAIL_MAX) }
      : {}),
    ...(run.season === undefined && step.season !== undefined && step.season.length > 0
      ? { season: trimText(step.season, SEASON_MAX) }
      : {}),
    outcome: closingOutcome(run.job, open, error, held, counts, causes),
    ...(open === 0 ? { finishedAt: Math.max(run.startedAt, now) } : {}),
  });
}

/**
 * **A chained run's outcome after a step**: while branches are open, what it holds (`ok`, or a head's
 * `capped`/`refused`); at its close, `failed` on an error, and — for a reporting weather job — when
 * the whole chain counted no success and at least one failure (core's `weatherRunFailed`, the rule
 * the unchained weather jobs apply to their own reports, B01-8d-1). A `capped` or `refused` run stays
 * as it is: it says why it did less.
 */
export function closingOutcome(
  job: string,
  open: number,
  error: string | undefined,
  held: Doc<'cronRuns'>['outcome'],
  counts: Readonly<Record<string, number>> | undefined,
  causes: readonly CronCauseTally[] | undefined,
): Doc<'cronRuns'>['outcome'] {
  if (open > 0) return held;
  if (error !== undefined) return 'failed';
  return held === 'ok' && weatherRunFailed(job, counts, causes) ? 'failed' : held;
}

/** Who closed a dead chain: the job's next run, or the daily sweep ({@link closeStoppedChains}). */
type KilledBy = 'nextRun' | 'sweep';

const KILLED_LINE: Record<KilledBy, string> = {
  nextRun: 'closed when the next run began',
  sweep: 'closed by the daily check for runs that stopped',
};

/**
 * Close a stopped chain's run `killed` (no batch of it can still be alive: core's `chainLiveness`),
 * its end its last word, with one line saying so.
 */
async function killChain(
  ctx: MutationCtx,
  run: Doc<'cronRuns'>,
  now: number,
  by: KilledBy = 'nextRun',
): Promise<void> {
  const chain = run.chain;
  if (chain === undefined || !(chain.open > 0)) return;
  const said = `No word after step ${chain.steps}; ${KILLED_LINE[by]}`;
  const kept = await writeChainLines(
    ctx,
    run,
    chain,
    [{ kind: 'fail', text: said, loggedAt: now }],
    now,
  );
  await ctx.db.patch(run._id, {
    outcome: 'killed',
    finishedAt: Math.max(run.startedAt, chain.progressAt),
    error: run.error ?? `No word after step ${chain.steps}`,
    chain: {
      ...chain,
      open: 0,
      lines: kept.lines,
      ...(kept.linesDropped > 0 ? { linesDropped: kept.linesDropped } : {}),
    },
  });
}

/**
 * The head's tick merged into its run (the recorder's half of D349): its counts, causes and lines as
 * a step that closes the head's branch, its error (a throw, or a report of failure) the run's. A
 * killed head (recorded by the next `begin`): its branch closed with an error, or the whole run
 * `killed` if the chain has stopped.
 */
async function mergeHead(
  ctx: MutationCtx,
  run: Doc<'cronRuns'>,
  tick: Tick,
  runOutcome: CronRunOutcome | null,
): Promise<void> {
  const now = Date.now();
  if (tick.killed) {
    if (run.chain !== undefined && chainLiveness(run.chain, now) === 'stopped') {
      await killChain(ctx, run, now);
    } else {
      await applyChainStep(ctx, run, { closed: 1, error: 'its first step never finished' }, 'head');
    }
    return;
  }
  const r = tick.report;
  await applyChainStep(
    ctx,
    run,
    {
      closed: 1,
      ...(r?.counts !== undefined ? { counts: r.counts } : {}),
      ...(r?.causes !== undefined ? { causes: r.causes } : {}),
      ...(r?.lines !== undefined ? { lines: r.lines } : {}),
      ...(tick.error !== undefined
        ? { error: tick.error }
        : runOutcome === 'failed'
          ? { error: r?.detail ?? 'failed' }
          : {}),
      ...(r?.outcome !== undefined ? { outcome: r.outcome } : {}),
      ...(r?.detail !== undefined ? { detail: r.detail } : {}),
      ...(r?.season !== undefined ? { season: r.season } : {}),
    },
    'head',
  );
}

/** The chained run a tick that started at `startedAt` opened (its head opens with its own start). */
async function chainRunStartedAt(
  ctx: MutationCtx,
  job: string,
  startedAt: number,
): Promise<Doc<'cronRuns'> | null> {
  const runs = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) => q.eq('job', job).eq('startedAt', startedAt))
    .take(3);
  return runs.find((run) => run.chain !== undefined) ?? null;
}

/**
 * **Close every dead chain without waiting for its job's next run** (Ma93; inside *prune cron
 * records*' daily tick, no new cron): for each chained job (the registry's `chained` flag), the job's newest runs as
 * `openRun` reads them (`by_job_started`, desc — its newest {@link OPEN_RUN_LOOKBACK} chains among at
 * most {@link OPEN_RUN_SCAN} runs, reading only {@link OPEN_RUN_LOOKBACK} when those are all chains),
 * and each open chain among them that has stopped (core's `chainLiveness`: no batch can still be
 * alive) closed `killed` as `openRun` would. A weekly job's dead run then reads *cut off* in its runs
 * list the next morning, not a week later. Never more than five ranges and 120 rows; most days five
 * ranges of three. Returns how many it closed.
 */
export async function closeStoppedChains(ctx: MutationCtx, now: number): Promise<number> {
  let closed = 0;
  for (const job of chainedCronJobs()) {
    const q = () =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (r) => r.eq('job', job))
        .order('desc');
    const first = await q().take(OPEN_RUN_LOOKBACK);
    const runs =
      first.length < OPEN_RUN_LOOKBACK || first.every((r) => r.chain !== undefined)
        ? first
        : await q().take(OPEN_RUN_SCAN);
    let chains = 0;
    for (const run of runs) {
      if (run.chain === undefined) continue;
      if (++chains > OPEN_RUN_LOOKBACK) break;
      if (run.chain.open > 0 && chainLiveness(run.chain, now) === 'stopped') {
        await killChain(ctx, run, now, 'sweep');
        closed++;
      }
    }
  }
  return closed;
}

/**
 * The daily sweep as its own transaction, scheduled by *prune cron records*' tick (never run inside
 * the prune's: a chain stepping at that moment conflicts only with this small write, and a throw
 * here never takes the prune or the day rollup with it). Logs what it closed.
 */
export const sweepStoppedChains = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const closed = await closeStoppedChains(ctx, Date.now());
    if (closed > 0)
      console.log(`cronRuns.sweepStoppedChains: closed ${closed} dead chained run(s)`);
    return closed;
  },
});

/** How many of a job's newest chained runs `openRun` reads for an open chain. */
export const OPEN_RUN_LOOKBACK = 3;
/**
 * How many of a job's newest runs `openRun` scans to find those chained runs. A run row that isn't a
 * chain — a press skipped as busy (a manual tick always has a row), a tick that ran unrecorded
 * beside a live chain, a killed tick — doesn't count toward {@link OPEN_RUN_LOOKBACK}, so a few of
 * them can't push a live chain out of sight and let a second one open beside it.
 */
export const OPEN_RUN_SCAN = 24;

/**
 * **Open a chained job's run** before its first batch: the run row exists before any batch is
 * scheduled, so every batch (and the head tick's `finish`) has a row to add to. Reads the job's
 * newest {@link OPEN_RUN_LOOKBACK} chained runs among its newest {@link OPEN_RUN_SCAN} runs
 * (`by_job_started`, desc): an open chain among them that hasn't stopped (core's `chainLiveness`: a
 * step inside the action limit and a minute) makes the answer `{ busy }` (a second chain would ask
 * Open-Meteo for the same cells twice) and opens nothing; one that has stopped is closed `killed`
 * first. Then inserts the run: `outcome: 'ok'`,
 * `finishedAt: startedAt`, `chain: { open: 1 }` (the head's own branch), `keepUntil` from the
 * entry, and any `counts` known at the start (the registry's size, the days asked for).
 */
export const openRun = internalMutation({
  args: {
    job: v.string(),
    startedAt: v.number(),
    trigger: literals(CRON_TRIGGERS),
    byUserId: v.optional(v.id('profiles')),
    detail: v.optional(v.string()),
    season: v.optional(v.string()),
    /** Counts known before the first batch, folded with the steps' (core's `mergeChainCounts`). */
    counts: v.optional(v.record(v.string(), v.number())),
  },
  returns: v.union(v.object({ runId: v.id('cronRuns') }), v.object({ busy: v.id('cronRuns') })),
  handler: async (ctx, args) => {
    // Either kind (B01-7d): a mutation job's chain — the rollover's run (`corpusPasses.ts`) — opens
    // its run here as an action's does, from inside its own transaction; its batches step it alike.
    const entry = cronJob(args.job);
    if (entry === null) throw new Error(`cronRuns: no cron named "${args.job}" in the registry`);
    const job = entry.name;
    // The daily sweep closes only flagged chains' dead runs: a chain without the flag is refused here
    // (the job goes on unrecorded, as when any record fails), so a test of it fails.
    if (entry.chained !== true) {
      throw new Error(`cronRuns: "${job}" isn't flagged chained in the registry`);
    }
    const now = Date.now();
    const recent = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .order('desc')
      .take(OPEN_RUN_SCAN);
    let busy: Id<'cronRuns'> | null = null;
    let chains = 0;
    for (const run of recent) {
      if (run.chain === undefined) continue;
      if (++chains > OPEN_RUN_LOOKBACK) break;
      if (!(run.chain.open > 0)) continue;
      if (chainLiveness(run.chain, now) === 'stopped') await killChain(ctx, run, now);
      else busy ??= run._id;
    }
    if (busy !== null) return { busy };
    const counts = readCounts(args.counts);
    const runId = await ctx.db.insert('cronRuns', {
      job,
      startedAt: args.startedAt,
      finishedAt: args.startedAt,
      outcome: 'ok',
      trigger: args.trigger,
      ...(args.byUserId !== undefined ? { byUserId: args.byUserId } : {}),
      ...(args.season !== undefined && args.season.length > 0
        ? { season: trimText(args.season, SEASON_MAX) }
        : {}),
      ...(args.detail !== undefined && args.detail.length > 0
        ? { detail: trimText(args.detail, RUN_DETAIL_MAX) }
        : {}),
      ...(counts !== undefined ? { counts } : {}),
      chain: { open: 1, steps: 0, progressAt: args.startedAt, lines: 0 },
      keepUntil: args.startedAt + entry.retention.runDays * DAY_MS,
    });
    return { runId };
  },
});

/**
 * **One step of a chained run**: its counts folded key by key (core's `mergeChainCounts`: a tally
 * adds, a `…Max` key keeps the larger, a `…Min` or `oldest…` key the smaller), its causes merged
 * (core's `mergeCauseTallies`: counts summed, the first sample kept, one entry per cause), its lines
 * appended under the cap (core's `planChainLines`), `open + opened − closed`, `progressAt` stamped,
 * and `steps + 1` when it closes a branch (not for `head`). At `open === 0` the run closes:
 * `finishedAt` now, `failed` if any step sent an `error`, else its outcome (`ok`). A step on a run
 * already closed changes nothing and logs one line. Reads one document (the run) and patches it, plus
 * its lines.
 */
export const chainStep = internalMutation({
  args: {
    runId: v.id('cronRuns'),
    /** Branches this step starts: 1 for each continuation it is about to schedule. */
    opened: v.optional(v.number()),
    /** Branches this step ends: 1 for a batch's own (it is the batch that ran). */
    closed: v.optional(v.number()),
    /**
     * This step closes the head's own branch (a run opened by a handler with no tick, which the
     * dispatcher never merges): not a batch, so `steps` doesn't move.
     */
    head: v.optional(v.boolean()),
    counts: v.optional(v.record(v.string(), v.number())),
    causes: v.optional(v.array(cronCauseTally)),
    lines: v.optional(v.array(cronReportLine)),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { runId, head, ...step }) => {
    const run = await ctx.db.get(runId);
    if (run === null) {
      console.warn(`cronRuns.chainStep: no run ${runId}; nothing changed`);
      return null;
    }
    await applyChainStep(ctx, run, step, head === true ? 'head' : 'batch');
    return null;
  },
});

/** A tick's context for its handler (core's `CronTickContext`), from the dispatcher's arguments. */
export function tickContextOf(
  job: string,
  startedAt: number,
  trigger: Trigger,
  byUserId: Id<'profiles'> | undefined,
): CronTickContext {
  return { job, startedAt, trigger, ...(byUserId !== undefined ? { byUserId } : {}) };
}
