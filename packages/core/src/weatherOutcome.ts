/**
 * **When a weather run that did nothing reads failed** (B01-8d-1, the governor's ruling of
 * 2026-11-28, found on dev: the hourly *refresh hazard weather* read `ok` with 0 refreshed and 5 of 5
 * calls failed, HTTP 429). One rule for every weather job that reports:
 *
 * - **nothing succeeded and at least one failure was counted** → `failed`, with its causes as they
 *   are (the run already carries them);
 * - some succeeded and some failed → `ok` with its failed count, as designed;
 * - nothing to do (no success, no failure) → `ok`.
 *
 * *Succeeded* is the job's own success counts ({@link WEATHER_SUCCESS_KEYS}); *failed* is the run's
 * failures by cause (every weather failure is filed under one, core's `CRON_FAILURE_CAUSES`), summed.
 * Pure: the unchained jobs (hazard weather, NWS alerts) apply it to their report, and the recorder
 * applies it to a chained run's closing outcome (the two appends, the gap repair, the registry walk),
 * so the run row, the page and the Overview read one verdict — and an unchained job's heartbeat too.
 * A chained job's heartbeat keeps its head's tick (the chain closes after it), as it does for a chain
 * closed on an error; the page reads the closed run. Nothing about what a job fetches or writes
 * depends on it.
 */

import type { CronCauseTally } from './fetchFailure';

/** The two unchained weather jobs' registered cron names (their handlers apply the rule). */
export const HAZARD_WEATHER_JOB = 'refresh hazard weather';
export const NWS_ALERTS_JOB = 'refresh nws alerts';

/**
 * Each reporting weather job's success counts (its registered cron name → the count keys that say
 * something it was run for landed). A key absent from a run reads as 0.
 */
export const WEATHER_SUCCESS_KEYS: Readonly<Record<string, readonly string[]>> = {
  // A hazard whose multiplier was stored.
  [HAZARD_WEATHER_JOB]: ['refreshed'],
  // A state whose alerts were replaced.
  [NWS_ALERTS_JOB]: ['states'],
  // A cell whose days were stored.
  'append daily weather archive': ['cellsStored'],
  'append daily bay weather archive': ['cellsStored'],
  // A hole fetched or borrowed, or a partial day completed.
  'repair weather archive gaps': ['filled', 'borrowed', 'partialFilled'],
  // A tier walked to its end, its registry stamped (`cellsFilter`, `cellsBrowse`: the cells kept).
  'reconcile weather cell registry': ['cellsFilter', 'cellsBrowse'],
};

/** The failures a run counted: its causes' counts, summed (a malformed count reads as 0). */
export function causeTotal(causes: readonly Pick<CronCauseTally, 'count'>[] | undefined): number {
  let n = 0;
  for (const c of causes ?? []) {
    if (Number.isFinite(c.count) && c.count > 0) n += c.count;
  }
  return n;
}

/** What a job's success counts add to (a missing or malformed key reads as 0). */
export function successTotal(
  job: string,
  counts: Readonly<Record<string, number>> | undefined,
): number {
  let n = 0;
  for (const key of WEATHER_SUCCESS_KEYS[job] ?? []) {
    const v = counts?.[key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) n += v;
  }
  return n;
}

/**
 * The rule: `true` when `job` is a reporting weather job and its run counted no success and at
 * least one failure. `false` for any other job (the rule is the weather jobs' alone).
 */
export function weatherRunFailed(
  job: string,
  counts: Readonly<Record<string, number>> | undefined,
  causes: readonly Pick<CronCauseTally, 'count'>[] | undefined,
): boolean {
  if (WEATHER_SUCCESS_KEYS[job] === undefined) return false;
  return successTotal(job, counts) === 0 && causeTotal(causes) > 0;
}
