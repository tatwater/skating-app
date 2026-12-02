/**
 * **What a cron says about its tick** (D343, D347, B01-8b): the report convention and the packing of
 * a tick into one number.
 *
 * A job reports through its return value, never through a handle: a function may return
 * `{ cronReport: CronReport }`. `worked: false` (or no report) is a quiet tick — a tick, no run row;
 * `worked: true`, or any failure, makes a run row with the report's counts and detail, and its lines
 * as the run's log. The dispatchers (`convex/cronRuns.ts`) read it; core holds the shape so a job
 * and the recorder can't disagree on it.
 *
 * A tick row (`cronTicks.ticks`) stores each tick as one number: its seconds into the row's bucket
 * times eight, plus its outcome's code. A UTC day is 86,400 s, so the largest packed value is
 * 691,199 — an exact integer in any Convex number.
 *
 * A tick row's bucket is a UTC hour for a job that ticks more often than every 30 minutes, a UTC
 * day otherwise ({@link cronTickBucketMs}): at most 60 ticks a row for a job recorded every tick.
 */

import type { CronCauseTally } from './fetchFailure';

/** The most lines one report may carry; the recorder keeps the first ones past it. */
export const CRON_REPORT_MAX_LINES = 200;
/** A report line's length, trimmed by the recorder. */
export const CRON_REPORT_LINE_MAX = 500;

/** One line of a cron run's log, as its job reports it. */
export interface CronReportLine {
  kind: 'line' | 'warn' | 'fail' | 'stage';
  text: string;
  /** The job's clock when it wrote the line. */
  loggedAt: number;
}

/** What a job returns as `{ cronReport }`. */
export interface CronReport {
  /** Did this tick do work? `false` is a quiet tick: no run row. */
  worked: boolean;
  /** The run's outcome when it did work; `ok` if absent. A thrown job is `failed` whatever it says. */
  outcome?: 'ok' | 'capped' | 'refused' | 'failed';
  /** The run's headline. */
  detail?: string;
  counts?: Record<string, number>;
  season?: string;
  /** At most {@link CRON_REPORT_MAX_LINES}, each trimmed to {@link CRON_REPORT_LINE_MAX}. */
  lines?: CronReportLine[];
  /**
   * A chained job's open run (D349, `cronRuns.openRun`): the tick is merged into that run rather
   * than recorded as a second row. A `cronRuns` id of the same job, as a string.
   */
  runId?: string;
  /**
   * A mutation chain's first continuation, scheduled by its tick (a `_scheduled_functions` id, as a
   * string): kept on the tick's run (`cronRuns.pendingPass`) so the job's next tick can tell a pass
   * that died before it could report (a chained prune's, D380).
   */
  pendingPass?: string;
  /**
   * Work the tick scheduled that still owes its run a report (B01-8g-2, N4 (b)): the flush's delivery
   * batches, each of which reports back to the run when it ends (and may owe its receipts in turn).
   * Kept on the run (`cronRuns.owed`) with {@link CronReport.owedUntil}; a run whose owed work never
   * reports stops waiting at that clock (`cronRuns.settleOwedRuns`). A mutation job's only.
   */
  owed?: number;
  /** When the owed work must have reported by (an epoch ms); required with `owed`. */
  owedUntil?: number;
  /** Failures by cause (D345): one entry per cause, its count and one sample. */
  causes?: CronCauseTally[];
}

/**
 * **What the action dispatcher tells a handler about its tick** (D349): its third argument, so a
 * chained job can open its run with the tick's own start, trigger and presser. A handler called
 * outside the dispatcher (a registered action, a chain's later batch) gets none.
 */
export interface CronTickContext {
  job: string;
  startedAt: number;
  trigger: 'cron' | 'manual';
  /** A manual run's presser (a `profiles` id). */
  byUserId?: string;
}

/**
 * **A thrown error that carries its run's report** — for an action job that fails but has more to
 * say than its message (the imagery pump's *backing off 30 minutes*): the dispatcher records the
 * tick failed with the error's message, and keeps the report's detail, season and counts on the run
 * row. A thrown value that isn't an `Error` is wrapped in one. (A mutation job's thrown error crosses
 * a transaction boundary, which keeps only its message, so this is for action jobs.)
 */
export function withCronReport(error: unknown, report: CronReport): Error {
  const e = error instanceof Error ? error : new Error(String(error));
  (e as Error & { cronReport?: CronReport }).cronReport = report;
  return e;
}

/**
 * A tick's outcome as a code, packed into the low three bits of a tick (`refused` is a run's, drawn
 * on the strip). Held in step with the Convex package's `CRON_OUTCOMES` by a guard.
 */
export const CRON_TICK_CODES = { ok: 0, worked: 1, failed: 2, killed: 3, refused: 4 } as const;
export type CronTickCode = (typeof CRON_TICK_CODES)[keyof typeof CRON_TICK_CODES];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The largest offset a tick can have: the last second of a UTC day, the largest bucket. */
export const CRON_TICK_MAX_OFFSET_SEC = DAY_MS / 1000 - 1;
/** How many codes fit under a tick's offset: the low three bits. */
const CODE_SPAN = 8;

/**
 * A tick packed: `offsetSec × 8 + code`. The offset is floored to a whole second and held inside a
 * day (`0 … CRON_TICK_MAX_OFFSET_SEC`), so a clock's fraction or a stamp a moment outside its bucket
 * never spills into the code's bits; a code outside `0 … 7`, or an offset that isn't a number, is a
 * wiring fault and throws.
 */
export function packTick(offsetSec: number, code: number): number {
  if (!Number.isInteger(code) || code < 0 || code >= CODE_SPAN) {
    throw new RangeError(`packTick: code ${code} is not 0–7`);
  }
  if (!Number.isFinite(offsetSec)) throw new RangeError('packTick: offset is not a number');
  const offset = Math.min(CRON_TICK_MAX_OFFSET_SEC, Math.max(0, Math.floor(offsetSec)));
  return offset * CODE_SPAN + code;
}

/** A packed tick read back: the inverse of {@link packTick} on its range. */
export function unpackTick(value: number): { offsetSec: number; code: number } {
  return { offsetSec: Math.floor(value / CODE_SPAN), code: value % CODE_SPAN };
}

/**
 * A job's tick-row bucket, from how often it ticks: a UTC hour when more often than every 30
 * minutes, a UTC day otherwise. A sub-minute job would overrun 60 ticks an hour; none is registered.
 */
export function cronTickBucketMs(periodMs: number): number {
  return periodMs < 30 * 60_000 ? HOUR_MS : DAY_MS;
}

/** The start of the bucket holding `at`, for a bucket of `bucketMs` (an hour or a day, UTC). */
export function cronTickBucketStart(at: number, bucketMs: number): number {
  return Math.floor(at / bucketMs) * bucketMs;
}
