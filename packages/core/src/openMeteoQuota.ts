/**
 * **Open-Meteo's free-plan limits, and the plan trigger** (D158, D350, B01-8c): what Machinery ›
 * Weather's meter reads today's weighted calls against.
 *
 * The limits are Open-Meteo's published free (non-commercial) tier, read from
 * `open-meteo.com/en/pricing` on 2026-11-28: 600 calls a minute, 5,000 an hour, 10,000 a day and
 * 300,000 a month, where a request over 10 variables or two weeks for one location counts as several,
 * fractionally (`lib/apiMeter.openMeteoCallWeight` in the Convex package). Every limit here is in
 * **weighted** calls, the unit the provider counts and `externalApiCalls.weightedCalls` stores (a real
 * number, not the run counts' ×10 integer). The page doesn't say when its day resets; the meter's day
 * is the UTC day (an assumption, Ma43).
 *
 * {@link OPEN_METEO_PAID_TRIGGER_PER_DAY} is D158's trigger: sustained use past it is when buying the
 * paid plan is weighed. It moved here from `admin.ice-calibration.tsx` with the meter (B01-8c-2).
 */

/** Open-Meteo's free plan: weighted calls a UTC day (published 2026-11-28). */
export const OPEN_METEO_FREE_PER_DAY = 10_000;
/** Open-Meteo's free plan: weighted calls an hour. */
export const OPEN_METEO_FREE_PER_HOUR = 5_000;
/** Open-Meteo's free plan: weighted calls a minute. */
export const OPEN_METEO_FREE_PER_MINUTE = 600;
/** Open-Meteo's free plan: weighted calls a month. */
export const OPEN_METEO_FREE_PER_MONTH = 300_000;

/** D158: a day past this many weighted calls, sustained, is when the paid plan is weighed. */
export const OPEN_METEO_PAID_TRIGGER_PER_DAY = 7_000;
