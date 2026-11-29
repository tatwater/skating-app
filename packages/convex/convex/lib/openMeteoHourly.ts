/**
 * Open-Meteo hourly temperatures for many sites, a few at a time (A06i) — what the season watch's
 * daily tick and its history fill both read, since #82 cut days from hours rather than trusting
 * Open-Meteo's fixed-offset daily lows.
 *
 * ⚠ **Small answers, each with a deadline and one retry.** Hourly readings are ~24× the daily form,
 * and from Convex a 12-site, 92-day answer (430 KB; ~1 s from a laptop) took 65 s, and another
 * arrived cut off mid-array after 32 s (2026-10-11, re-filling the lows on dev). So a request carries
 * at most {@link SITE_DAYS_PER_FETCH} site-days — three sites of the tick's 93 days, one site of an
 * archive season — a few run at once, each attempt times out, and an answer that did not arrive
 * whole, a timeout or a 5xx is asked again once. A 4xx is not: a refusal or the quota is no blip.
 * The whole fetch has a deadline ({@link FETCH_BUDGET_MS}) the caller can finish inside.
 *
 * A request that still fails leaves its sites' rows `undefined` rather than throwing, so each caller
 * decides what part of an answer is worth: the fill stores what came, the tick decides on nothing
 * less than its whole sample.
 */

import type { OpenMeteoEndpoint, OpenMeteoHourlyRow } from '@skating/core';

import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { openMeteoCallWeight } from './apiMeter';
import { OpenMeteoPacer, openMeteoGet } from './openMeteo';

/** Site-days per request: ~110 KB of hourly JSON. */
const SITE_DAYS_PER_FETCH = 300;

/** Requests in flight at once — well inside Open-Meteo's 600 weighted calls a minute. */
const FETCHES_AT_ONCE = 3;

/** One attempt's deadline: a stalled answer is retried, not waited on to the action limit. */
const FETCH_TIMEOUT_MS = 60_000;

/**
 * The whole fetch's deadline. ⚠ **Well inside Convex's 10-minute action limit**, so the caller still
 * has time to store what came and — for the daily tick — send its email in `finally`: at 80 sites
 * (ten sentinels, ten pinned, a sample of sixty) a stalled API could otherwise spend nine waves of
 * a timeout and a retry, ~18 minutes, and the action would be killed mid-loop (Greptile, PR #85).
 * Past it, no attempt starts, and the requests left count as failed.
 */
const FETCH_BUDGET_MS = 5 * 60_000;

export interface HourlyFetch {
  /** One row per site, in order; `undefined` where its request failed twice. */
  rows: (OpenMeteoHourlyRow | undefined)[];
  /** Requests that failed both attempts, and the last error among them. */
  failed: number;
  requests: number;
  lastError: string | null;
  /**
   * The last error's class — `timed out`, `unreachable`, `HTTP 429`, `cut off`, `short answer`,
   * `out of time` — short enough to keep on a failure record, where the message itself is not kept.
   */
  lastErrorClass: string | null;
}

/** Records each attempt on the call meter (`externalApiCalls`) — told the sites it asked for. */
export type Meter = (siteCount: number) => Promise<void>;

/**
 * The meter both callers use: weighted by days, and never in the way — a metering failure is
 * logged, and the fetch goes on (D158: a meter, not a limiter).
 */
export function openMeteoMeter(ctx: ActionCtx, days: number): Meter {
  return async (siteCount) => {
    try {
      await ctx.runMutation(internal.weather.recordOpenMeteoCallMutation, {
        weightedCalls: openMeteoCallWeight(1, days) * siteCount,
        nowMs: Date.now(),
      });
    } catch (err) {
      console.warn('externalApiCalls metering failed (fetch continues)', err);
    }
  };
}

class FetchFailure extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly kind: string,
  ) {
    super(message);
  }
}

/**
 * Whether an attempt's own deadline cut it off (`AbortSignal.timeout` rejects with a `TimeoutError`),
 * kept apart from a connection that failed: which of the two a failed tick was is the question its
 * record has to answer.
 */
function timedOut(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'TimeoutError';
}

/**
 * One request: sent through `lib/openMeteo` (the route, the meter, the run's pacer), its deadline
 * read just before it goes. Throws a {@link FetchFailure} that says whether it is worth a retry.
 */
async function attempt(
  endpoint: OpenMeteoEndpoint,
  query: URLSearchParams,
  timeoutMs: () => number,
  meter: () => Promise<void>,
  pacer: OpenMeteoPacer,
): Promise<OpenMeteoHourlyRow | OpenMeteoHourlyRow[]> {
  const answer = await openMeteoGet(endpoint, query, { meter, pacer, timeoutMs });
  if (!answer.ok) {
    if (answer.outOfTime) throw new FetchFailure('out of time', false, 'out of time');
    const { status, error } = answer.failure;
    if (!answer.asked) {
      // Not sent: the run's pacer had stopped, or the route is misconfigured. No retry would help.
      throw new FetchFailure(
        answer.text,
        false,
        status !== undefined ? `HTTP ${status}` : 'not sent',
      );
    }
    if (status !== undefined) {
      // A refusal or the quota is no blip; a 5xx is asked again once.
      throw new FetchFailure(answer.text, status >= 500, `HTTP ${status}`);
    }
    throw new FetchFailure(
      `Open-Meteo did not answer: ${String(error)}`,
      true,
      timedOut(error) ? 'timed out' : 'unreachable',
    );
  }
  try {
    return (await answer.res.json()) as OpenMeteoHourlyRow | OpenMeteoHourlyRow[];
  } catch (error) {
    throw new FetchFailure(
      `Open-Meteo's answer did not arrive whole: ${String(error)}`,
      true,
      timedOut(error) ? 'timed out' : 'cut off',
    );
  }
}

/** Each site's Open-Meteo hourly row for `days` days of `params`, a few sites a request. */
export async function fetchHourlyRows(
  endpoint: OpenMeteoEndpoint,
  params: URLSearchParams,
  sites: readonly { lat: number; lng: number }[],
  days: number,
  meter: Meter,
  budgetMs: number = FETCH_BUDGET_MS,
  /**
   * The run's pacer (D355). A caller making several fetches in one run passes one, so a stop in
   * one covers the rest; absent, this fetch has its own.
   */
  pacer: OpenMeteoPacer = new OpenMeteoPacer(),
): Promise<HourlyFetch> {
  const deadline = Date.now() + budgetMs;
  const size = Math.max(1, Math.floor(SITE_DAYS_PER_FETCH / days));
  const chunks: { start: number; sites: (typeof sites)[number][] }[] = [];
  for (let i = 0; i < sites.length; i += size) {
    chunks.push({ start: i, sites: sites.slice(i, i + size) });
  }
  const rows: (OpenMeteoHourlyRow | undefined)[] = new Array(sites.length).fill(undefined);
  let failed = 0;
  let lastError: string | null = null;
  let lastErrorClass: string | null = null;
  // The pacer (D355) is shared by the requests in flight together: after a 429 it waits, and when
  // waiting won't help the requests left aren't sent (each counts as failed).

  const one = async (chunk: (typeof chunks)[number]) => {
    const query = new URLSearchParams(params);
    query.set('latitude', chunk.sites.map((s) => s.lat.toFixed(4)).join(','));
    query.set('longitude', chunk.sites.map((s) => s.lng.toFixed(4)).join(','));
    for (let n = 1; ; n++) {
      if (Date.now() >= deadline) break;
      try {
        // The metering write and any pacer wait share the action budget and can use up the
        // remaining time; the deadline is read after both, just before the request goes.
        const json = await attempt(
          endpoint,
          query,
          () => Math.min(FETCH_TIMEOUT_MS, deadline - Date.now()),
          () => meter(chunk.sites.length),
          pacer,
        );
        // One coordinate answers with an object, several with an array.
        const answered = Array.isArray(json) ? json : [json];
        // ⚠ **Every site asked for, or the answer is not one.** A short answer would leave sites
        // undefined without counting a failure, and the tick would decide on fewer lakes than its
        // sample — the very thing its all-or-nothing rule refuses (Greptile, PR #85).
        const whole = chunk.sites.filter((_, j) => Array.isArray(answered[j]?.hourly?.time)).length;
        if (whole < chunk.sites.length) {
          throw new FetchFailure(
            `Open-Meteo answered for ${whole} of ${chunk.sites.length} sites`,
            true,
            'short answer',
          );
        }
        chunk.sites.forEach((_, j) => {
          rows[chunk.start + j] = answered[j];
        });
        return;
      } catch (error) {
        const failure =
          error instanceof FetchFailure ? error : new FetchFailure(String(error), false, 'unknown');
        if (failure.kind === 'out of time') break;
        if (failure.retryable && n < 2) continue;
        failed++;
        lastError = failure.message;
        lastErrorClass = failure.kind;
        return;
      }
    }
    failed++;
    lastError = `Open-Meteo: out of time after ${Math.round(budgetMs / 1000)} s`;
    lastErrorClass = 'out of time';
  };

  for (let i = 0; i < chunks.length; i += FETCHES_AT_ONCE) {
    await Promise.all(chunks.slice(i, i + FETCHES_AT_ONCE).map(one));
  }
  return { rows, failed, requests: chunks.length, lastError, lastErrorClass };
}
