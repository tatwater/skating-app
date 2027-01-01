/**
 * The daily weather archive (A06h Workstream 2 / **D153**, **D161**).
 *
 * ## An archive, not a cache
 *
 * Everything else in the weather path expires. `weatherCache` prunes at 24 h because its rows are
 * window summaries reachable only inside their own hour bucket; `weatherForecastCache` is garbage the
 * moment its bucket passes. **A `weatherDays` row describes what happened between two past instants,
 * so it is true for ever** — written once, kept for the season, never swept by `storageHygiene`.
 *
 * ## Why this has its own request builder
 *
 * It asks for a different variable set and a longer window than `weather.ts`, and it files each hour
 * under a local calendar date. **Both DST transitions fall inside a Northeast skating season**, so
 * that date has to come from the zone, hour by hour.
 *
 * ⚠ **Not from Open-Meteo's `iso8601` stamps.** This builder used to ask for them, on the belief that
 * each arrived knowing the date the lake experienced. It does not: Open-Meteo applies the offset in
 * force *at request time* to every hour in the response (verified 2026-09-30; see `localStampAt`), so
 * a backfill run after a DST change misfiled every hour on the far side of it by one. It now asks
 * for `unixtime` and stamps each hour with `localStampAt` against the response's zone.
 *
 * ⚠ **This is not a second cache key, and the distinction matters.** A06h's readiness pass flagged
 * that forking the *fetch* is fine while forking the *key* is not: the strip and the decay must agree
 * on one `weatherCache` entry or Phase 10 §5 breaks silently. Both builders take the same
 * `WeatherCell` from `bodyWeatherCell`, so the keys can't diverge; only the request shape does, and
 * it does so for a stated reason.
 *
 * ## The recovery ladder (D161)
 *
 * Past data is immutable, so a gap is permanent unless something notices. `sweepWeatherDayGaps`
 * notices, and then:
 *
 *   1. **Refetch from the forecast endpoint** — `past_days` reaches 92, so any gap inside that
 *      window is fully recoverable.
 *   2. **Borrow the coarser tier** — a missing `browse` day can take its `filter` parent's, recorded
 *      as `source: 'borrowed'` so a reader knows the row is honestly lower-resolution than its tier.
 *   3. *(deferred)* **ERA5 archive** past 92 days. D153 un-banned it for exactly this range; the
 *      `archive` source literal exists so wiring it later needs no migration. See the phase doc's
 *      deferred register.
 *   4. **Record an explicit gap** — `missing: true`, never a row of zeroes. An absent day reads as
 *      *"no snow fell"* to every D159 predicate, which is the most dangerous possible failure for a
 *      filter whose whole job is finding lakes with no snow on them.
 */

import {
  appendPauseMs,
  approximateUtcOffsetSeconds,
  archiveSeasonAt,
  buildBayRankings,
  buildSubAreaSpread,
  buildWeatherCellDigest,
  COLD_CHAIN_MAX_SPAN_DAYS,
  COMPLETE_DAY_MIN_HOURS,
  type ColdChain,
  type ColdChainDay,
  type CronReport,
  type CronTickContext,
  coldChain,
  coldFits,
  coldReachDays,
  dayMsToLocalDate,
  type FetchFailure,
  HARD_FREEZE_NIGHT_F,
  isActive,
  isCompleteDay,
  isLimitRefusal,
  type LocalHourlyWeather,
  localDateToDayMs,
  localDayMsAt,
  localDayMsInZone,
  localStampAt,
  MAX_COLD_PAST_DAYS,
  nightsFieldFor,
  OPEN_METEO_REPAIR_LINE,
  type SpreadBayDay,
  type SpreadBayInput,
  type SubAreaSpread,
  spansMultipleSampleCells,
  summarizeWeatherDays,
  unitsOf,
  utcOffsetSecondsInZone,
  WEATHER_TIERS,
  type WeatherCell,
  type WeatherDaySummary,
  type WeatherTier,
  weatherCellFor,
} from '@skating/core';
import { ConvexError, type ObjectType, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { ActionCtx, MutationCtx } from './_generated/server';
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
} from './_generated/server';
import { apiCallDayMs, meterOpenMeteo, openMeteoCallWeight } from './lib/apiMeter';
import { getCurrentProfile } from './lib/auth';
import { liveSubAreaOf } from './lib/bodies';
import { chainStepSafely, openChainBranch, openChainRun } from './lib/chainRun';
import { WEATHER_DAY_SOURCES } from './lib/enums';
import { NO_PROFILE_TO_COUNT } from './lib/limits';
import { isListed } from './lib/listing';
import { OpenMeteoPacer, openMeteoGet } from './lib/openMeteo';
import { errorClassOf } from './lib/readBudget';
import { asItem, type Isolated, runItem } from './lib/recurringWork';
import { bodyWeatherCell, subAreaWeatherCell } from './lib/sampling';
import { chainStopsHere, continuesHere } from './lib/sharedJobs';
import { literals } from './lib/validators';
import {
  addCounts,
  BUSY_REPORT,
  type CausedFailure,
  type CronRunArg,
  causedFetchFailure,
  closeHead,
  cronRunArg,
  endBatch,
  failHead,
  fmt,
  nextCronRun,
  runOf,
  StepTally,
  sampleTextOf,
  stageLine,
  thrownText,
} from './lib/weatherReport';
import { HOURLY_VARS, MAX_PAST_DAYS, OPEN_METEO_PROVIDER, personWeatherGate } from './weather';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Days of history a first touch pulls. The Open-Meteo ceiling, deliberately — D153's finding is that
 * **lazy backfill is not lossy**: the first person to open a lake in February gets the whole season
 * to date in one request, not merely the week before their visit.
 */
export const BACKFILL_PAST_DAYS = MAX_PAST_DAYS;

/**
 * Days a routine append re-requests.
 *
 * Three rather than one, for two reasons that both bite. A day's night window reaches back into the
 * *previous* evening (`nightMinTempC`), so writing yesterday complete needs the day before it. And
 * today's row is necessarily partial when written, so it has to be rewritten tomorrow — which the
 * idempotent upsert makes free and self-healing.
 */
export const APPEND_PAST_DAYS = 3;

/**
 * How far back the **first** sweep of a season reaches.
 *
 * ⚠ **D161 claimed the first Tier-B run "hands D159 a region-wide freeze map on day one." With a
 * 3-day append it hands over three days.** Every weather predicate worth filtering on is a window —
 * *"three nights below 20°F and no snow since"* needs a week — so a cold archive makes the discovery
 * surface useless for its first week, which is precisely the week the season opens and interest
 * peaks.
 *
 * ⚠ **Not free, as this said until Ma40.** Open-Meteo bills `ceil(days / 14) × (vars / 10)`, and
 * the request carries today too (`forecast_days=1`): 14 past days are 15 days, two billing units,
 * 2.4 weighted calls a cell against a routine append's 1.2. Kept at 14 (the founder's to shrink),
 * and made affordable by pacing instead: a cold cell is asked only while its run's cold budget lasts
 * (core's `COLD_START_WEIGHTED_PER_RUN`), the rest the next day, and each reaches back to the oldest
 * day its tier holds (`coldReachDays`), so a cell asked on the third day holds what one asked on the
 * first does. The *daily* append stays at 3 (it needs an overlap to complete a partial "today", not
 * a fortnight of re-upserts).
 */
export const SEASON_OPEN_PAST_DAYS = 14;

/** Cells per cron batch. The action reschedules itself; see `refreshTierDays`. */
export const CELL_BATCH_SIZE = 40;

/** Bodies per batch while materialising the cell registry. */
export const CELL_BACKFILL_BATCH = 500;
/**
 * Registered cells one prune page reads and at most deletes (`pruneVacatedCells`, and the membership
 * prune's page too). Each delete reads its row — one index range against Convex's 4,096 a function,
 * which is what the one-mutation prune ran past — so a page of 2,000 vacated rows, with the claim
 * read, the page's own range and the function's start cost, spends about half.
 */
export const CELL_PRUNE_BATCH = 2_000;
/** The most a registry page reads, by weight — a page of heavy outlines ends early (D258). */
const PAGE_BYTES = 6 * 1024 * 1024;

/** How far back the gap sweep looks. Inside the 92-day window, so step 1 of the ladder can serve it. */
export const GAP_SWEEP_DAYS = 30;

/**
 * The window a cell's discovery digest is rebuilt over (A06h Workstream 5 / D165).
 *
 * The digest is **recomputed from the rows, not kept incrementally**: the gap sweep can rewrite a
 * past day, and incremental state would then describe a history that no longer exists. Recomputing
 * over the whole archive would read 92 rows × 3,043 cells every day for nothing, so the walk is
 * bounded at the chain's own maximum span — a chain that reaches the edge is reported open-ended
 * (*"30+ nights"*), which is the honest claim and plenty for *"at least three"*.
 */
export const DIGEST_WINDOW_DAYS = COLD_CHAIN_MAX_SPAN_DAYS;

/**
 * One archive request's deadline (Ma35): a stalled request — connecting, or an answer that stops
 * arriving — is cut here rather than held to the action's limit. An answer, even the first touch's
 * 92 days, arrives in seconds.
 */
export const ARCHIVE_FETCH_TIMEOUT_MS = 45_000;
/**
 * Asks per request (Ma3, Ma35): one more after a timeout, a dropped connection, a 5xx or a cut-off
 * answer. The gap repair's refetches ask once (`attempts: 1`): the repair is itself the retry, and its
 * pace (`PARTIAL_REFETCH_PAUSE_MS`) and day budget count one request a cell.
 */
export const ARCHIVE_FETCH_ATTEMPTS = 2;
/**
 * How long one append batch may spend starting cells (Ma35). Past it the batch ends where it got to
 * and the next batch goes on from there, so a slow provider can't run a batch into the action's
 * limit: the last cell started may still take two deadlines, ~6½ minutes in all.
 */
export const APPEND_BATCH_BUDGET_MS = 5 * 60_000;

/** UTC-midnight day key for "today" in the archive's own terms. */
function todayKey(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Fetch
// ─────────────────────────────────────────────────────────────────────────────────────────────────

interface UnixHourlyResponse {
  /**
   * Seconds east of UTC for the requested coordinate, as Open-Meteo resolved it under
   * `timezone=auto` — **at the moment of the request**, not at any hour in the response. Only a
   * fallback for when no zone came back — see `LocalHourlyBatch`.
   */
  utc_offset_seconds?: number;
  /**
   * The IANA zone Open-Meteo resolved for the coordinate under `timezone=auto` — `America/New_York`
   * for all five states.
   *
   * ⚠ **This, not `utc_offset_seconds`, is what makes a calendar date knowable.** The offset is one
   * number for the whole response and is therefore wrong for any date on the far side of a DST
   * transition from the fetch; a zone identifier carries the transition instants themselves.
   */
  timezone?: string;
  hourly?: {
    time?: number[]; // unix seconds (UTC), because we request `timeformat=unixtime`
    [key: string]: (number | null)[] | undefined;
  };
}

function numOr0(x: number | null | undefined): number {
  return typeof x === 'number' ? x : 0;
}

/**
 * Hours plus the offset the place was on, which is the pair the archive actually needs.
 *
 * ⚠ **The hours alone cannot answer "which local day was this instant".** They carry local dates
 * and hours, which is exactly right for bucketing and useless for mapping a stored UTC timestamp (a
 * report's `skateEndTime`) onto a `dayMs` key. The zone (or, failing that, the offset) is what closes
 * that gap, and dropping it is what let the calibration window slip a day.
 */
interface LocalHourlyBatch {
  hours: LocalHourlyWeather[];
  utcOffsetSeconds: number | null;
  /** The response's IANA zone, when it gave one — see `UnixHourlyResponse.timezone`. */
  timeZone: string | null;
}

/**
 * What one archive request came to (B01-8c): its hours, or why it got none — the failure core's
 * `fetchFailureCause` sorts by, and a sample's text (a status or a message, never the URL) — with
 * the weight it metered (×10) and how long the request took.
 */
interface FetchedLocalHourly {
  batch: LocalHourlyBatch | null;
  failure?: { failure: FetchFailure; text: string };
  /** The weight metered for the request, ×10 (Open-Meteo's fractional count, as an integer). */
  weighted: number;
  /** Requests sent: 0 (never sent), 1, or 2 with its retry (Ma35). */
  asks: number;
  fetchMs: number;
}

/**
 * Fetch `pastDays` of local-stamped hourly weather for a cell, plus today.
 *
 * `batch` is `null` on any failure so the caller can leave the days it could not get **absent rather
 * than zeroed** — the distinction the whole `missing` flag exists to preserve — and `failure` says
 * why (B01-8c: the run reports it; nothing the job does reads it).
 */
async function fetchLocalHourly(
  ctx: ActionCtx,
  cell: WeatherCell,
  pastDays: number,
  pacer?: OpenMeteoPacer,
  attempts: number = ARCHIVE_FETCH_ATTEMPTS,
): Promise<FetchedLocalHourly> {
  const days = Math.min(MAX_PAST_DAYS, Math.max(1, pastDays));
  const each = Math.round(openMeteoCallWeight(HOURLY_VARS.length, days + 1) * 10);
  const started = Date.now();
  let fetchMs = 0;
  // A request never sent (its run's pacer had stopped, or the route is misconfigured) weighed
  // nothing: the run's `weighted` is what was asked, as the meter's is — a retry is asked (and
  // metered) again, so it weighs again.
  let askedCount = 0;
  // A pacer's pause before the request is no time spent fetching (D355): taken off, so the run's
  // `fetchMs` and *Slowest fetch* stay Open-Meteo's own.
  let waitedMs = 0;
  const failed = (failure: FetchFailure, text: string): FetchedLocalHourly => ({
    batch: null,
    failure: { failure, text },
    weighted: each * askedCount,
    asks: askedCount,
    fetchMs: fetchMs || Math.max(0, Date.now() - started - waitedMs),
  });
  const params = new URLSearchParams({
    latitude: String(cell.lat),
    longitude: String(cell.lng),
    hourly: HOURLY_VARS.join(','),
    past_days: String(days),
    // One forward day so today's elapsed hours are included; the archive keeps only what has
    // happened, and today's provisional row is rewritten by tomorrow's append.
    forecast_days: '1',
    // `auto` for the zone it resolves; the local stamps it would add are wrong across DST — see the
    // module docblock.
    timezone: 'auto',
    timeformat: 'unixtime',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });
  if (cell.elevationM !== undefined) params.set('elevation', String(cell.elevationM));

  // **One ask, with a deadline** (Ma35): the body's read shares the request's signal, so a stall
  // anywhere — connecting, or an answer that stops arriving — ends at the deadline as a thrown
  // `TimeoutError`, never holding the batch to the action's limit.
  const askOnce = async (): Promise<
    | { json: UnixHourlyResponse }
    | { failure: FetchFailure; text: string; retry: boolean; sent: boolean }
  > => {
    let sent = false;
    try {
      const answer = await openMeteoGet('forecast', params, {
        meter: () => meterOpenMeteo(ctx, HOURLY_VARS.length, days + 1),
        ...(pacer ? { pacer } : {}),
        timeoutMs: () => ARCHIVE_FETCH_TIMEOUT_MS,
      });
      waitedMs += answer.waitedMs ?? 0;
      sent = answer.asked;
      if (sent) askedCount++;
      if (!answer.ok) {
        console.warn(`Open-Meteo archive request failed: ${answer.text}`);
        // A refusal or the quota (a 4xx) is no blip, and a request never sent can't be helped by
        // sending it again; a 5xx, a timeout and a dropped connection are asked once more.
        const status = answer.failure.status;
        const retry = sent && (status === undefined || status >= 500);
        return { failure: answer.failure, text: answer.text, retry, sent };
      }
      return { json: (await answer.res.json()) as UnixHourlyResponse };
    } catch (err) {
      // The answer stalled past the deadline or arrived cut off: asked once more.
      console.warn('Open-Meteo archive request threw', err);
      return { failure: { error: err }, text: thrownText(err), retry: sent, sent };
    }
  };

  let json: UnixHourlyResponse | null = null;
  let last: { failure: FetchFailure; text: string; sent: boolean } | null = null;
  for (let n = 1; n <= attempts; n++) {
    const got = await askOnce();
    if ('json' in got) {
      json = got.json;
      break;
    }
    last = got;
    if (!got.retry || pacer?.stopped) break;
  }
  if (json === null) {
    const why = last ?? { failure: { empty: true }, text: 'no answer', sent: false };
    // No usable answer after its retry (a timeout, a dropped connection, a stalled body or a 5xx):
    // counted toward the run's stop, so a provider that is down ends the run, recorded (Ma35). A
    // refusal (a 4xx) is an answer: the provider is there.
    const status = why.failure.status;
    if (why.sent && (status === undefined || status >= 500)) {
      pacer?.unansweredItem(why.failure, why.text);
    } else if (why.sent) pacer?.answered();
    return failed(why.failure, why.text);
  }
  pacer?.answered();
  fetchMs = Math.max(1, Date.now() - started - waitedMs);

  const time = json.hourly?.time;
  if (!Array.isArray(time) || time.length === 0) {
    return failed({ empty: true }, 'Open-Meteo answered with no hours');
  }
  const col = (k: string) => json.hourly?.[k] as (number | null)[] | undefined;
  const temp = col('temperature_2m');
  const precip = col('precipitation');
  const rain = col('rain');
  const snowfall = col('snowfall');
  const snowDepth = col('snow_depth');
  const wind = col('wind_speed_10m');
  const gust = col('wind_gusts_10m');
  const dir = col('wind_direction_10m');
  const cloud = col('cloud_cover');
  const sunshine = col('sunshine_duration');
  const shortwave = col('shortwave_radiation');
  const weatherCode = col('weather_code');

  const timeZone =
    typeof json.timezone === 'string' && json.timezone.length > 0 ? json.timezone : null;
  const utcOffsetSeconds =
    typeof json.utc_offset_seconds === 'number' ? json.utc_offset_seconds : null;
  const fallbackOffset = utcOffsetSeconds ?? approximateUtcOffsetSeconds(cell.lng);
  const stampAt = (ts: unknown) =>
    typeof ts === 'number' ? localStampAt(ts * 1000, timeZone, fallbackOffset) : null;

  // ⚠ **The window's far edge is cut at Open-Meteo's midnight, not the lake's.** Across a DST change
  // the two differ by an hour, so the first local date arrives either missing its 00:00 or as a
  // one-hour stub of the day before. Either would overwrite a whole stored day with a partial one, so
  // that date is dropped unless the window really starts at its midnight.
  const first = stampAt(time.find((ts) => typeof ts === 'number'));
  const truncatedDate = first !== null && first.localHour !== 0 ? first.localDate : null;
  // …and the near edge the same way. A fetch in the hour or two before the clocks spring forward is
  // cut at standard-time midnight, which is 00:00 of *tomorrow* at the lake: a one-hour stub of a day
  // that has not begun, and the newest row the panel would anchor on. Nothing past the lake's today.
  const todayLocal = localStampAt(Date.now(), timeZone, fallbackOffset)?.localDate;

  const out: LocalHourlyWeather[] = [];
  for (let i = 0; i < time.length; i++) {
    const parsed = stampAt(time[i]);
    if (!parsed || parsed.localDate === truncatedDate) continue;
    if (todayLocal !== undefined && parsed.localDate > todayLocal) continue;
    const t = temp?.[i];
    if (typeof t !== 'number') continue; // no temperature ⇒ unusable hour

    const h: LocalHourlyWeather = {
      localDate: parsed.localDate,
      localHour: parsed.localHour,
      temperatureC: t,
      precipitationMm: numOr0(precip?.[i]),
      windSpeedKph: numOr0(wind?.[i]),
    };
    const rv = rain?.[i];
    if (typeof rv === 'number') h.rainMm = rv;
    const sv = snowfall?.[i];
    if (typeof sv === 'number') h.snowfallCm = sv;
    const dv = snowDepth?.[i];
    if (typeof dv === 'number') h.snowDepthM = dv;
    const gv = gust?.[i];
    if (typeof gv === 'number') h.windGustKph = gv;
    const dirv = dir?.[i];
    if (typeof dirv === 'number') h.windDirectionDeg = dirv;
    const cv = cloud?.[i];
    if (typeof cv === 'number') h.cloudCoverPct = cv;
    const sunv = sunshine?.[i];
    if (typeof sunv === 'number') h.sunshineSeconds = sunv;
    const swv = shortwave?.[i];
    if (typeof swv === 'number') h.shortwaveWm2 = swv;
    const wcv = weatherCode?.[i];
    if (typeof wcv === 'number') h.weatherCode = wcv;
    out.push(h);
  }
  if (out.length === 0) return failed({ empty: true }, 'Open-Meteo answered with no usable hour');
  return {
    batch: { hours: out, utcOffsetSeconds, timeZone },
    weighted: each * askedCount,
    asks: askedCount,
    fetchMs,
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Persistence
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The stored shape of one summarized day, minus the key fields the mutation supplies. */
const daySummaryFields = {
  hours: v.optional(v.number()),
  minTempC: v.optional(v.number()),
  maxTempC: v.optional(v.number()),
  meanTempC: v.optional(v.number()),
  nightMinTempC: v.optional(v.number()),
  hoursBelowFreezing: v.optional(v.number()),
  hoursAboveFreezing: v.optional(v.number()),
  freezingDegreeHours: v.optional(v.number()),
  thawDegreeHours: v.optional(v.number()),
  precipitationMm: v.optional(v.number()),
  rainMm: v.optional(v.number()),
  snowfallCm: v.optional(v.number()),
  maxSnowDepthM: v.optional(v.number()),
  hoursOfSun: v.optional(v.number()),
  insolationWhM2: v.optional(v.number()),
  absorbedInsolationWhM2: v.optional(v.number()),
  sunlitThawHours: v.optional(v.number()),
  meltIndexMm: v.optional(v.number()),
  maxWindKph: v.optional(v.number()),
  maxWindGustKph: v.optional(v.number()),
  windRunKm: v.optional(v.number()),
  windSectorHours: v.optional(v.array(v.number())),
  freezingHoursMeanWindKph: v.optional(v.number()),
  freezingHoursMaxWindKph: v.optional(v.number()),
} as const;

/** Drop `null`s so an absent measure is *absent*, not stored as a value meaning "unknown". */
function storableDay(day: WeatherDaySummary): Record<string, unknown> {
  const out: Record<string, unknown> = { hours: day.hours };
  const put = (k: string, val: number | null) => {
    if (val !== null && Number.isFinite(val)) out[k] = val;
  };
  put('minTempC', day.minTempC);
  put('maxTempC', day.maxTempC);
  put('meanTempC', day.meanTempC);
  put('nightMinTempC', day.nightMinTempC);
  out.hoursBelowFreezing = day.hoursBelowFreezing;
  out.hoursAboveFreezing = day.hoursAboveFreezing;
  out.freezingDegreeHours = day.freezingDegreeHours;
  out.thawDegreeHours = day.thawDegreeHours;
  out.precipitationMm = day.precipitationMm;
  out.rainMm = day.rainMm;
  out.snowfallCm = day.snowfallCm;
  put('maxSnowDepthM', day.maxSnowDepthM);
  out.hoursOfSun = day.hoursOfSun;
  out.insolationWhM2 = day.insolationWhM2;
  out.absorbedInsolationWhM2 = day.absorbedInsolationWhM2;
  out.sunlitThawHours = day.sunlitThawHours;
  out.meltIndexMm = day.meltIndexMm;
  put('maxWindKph', day.maxWindKph);
  put('maxWindGustKph', day.maxWindGustKph);
  out.windRunKm = day.windRunKm;
  if (day.windSectorHours.length > 0) out.windSectorHours = day.windSectorHours;
  put('freezingHoursMeanWindKph', day.freezingHoursMeanWindKph);
  put('freezingHoursMaxWindKph', day.freezingHoursMaxWindKph);
  return out;
}

/**
 * Upsert summarized days for a cell — **idempotent on `(cellKey, dayMs)`**.
 *
 * The idempotence is not decoration. Every write path re-requests days it may already hold: the
 * append overlaps three days so a partial "today" gets completed, and the gap sweep re-asks for days
 * it knows are missing. Without an upsert each of those would duplicate rows, and a duplicated day
 * would be double-counted by any predicate that sums a span.
 *
 * ⚠ **A day that arrives complete never regresses to `missing`.** `writeMissingDays` refuses to
 * overwrite a real row, so a transient outage during a gap sweep cannot erase good data.
 */
export const upsertWeatherDays = internalMutation({
  args: {
    cellKey: v.string(),
    tier: literals(WEATHER_TIERS),
    source: literals(WEATHER_DAY_SOURCES),
    fetchedAt: v.number(),
    /** Seconds east of UTC at this cell, as the provider resolved it. See `LocalHourlyBatch`. */
    utcOffsetSeconds: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    days: v.array(
      v.object({
        dayMs: v.number(),
        localDate: v.string(),
        ...daySummaryFields,
      }),
    ),
  },
  handler: async (ctx, a) => {
    for (const day of a.days) {
      await writeDay(ctx, {
        cellKey: a.cellKey,
        tier: a.tier,
        source: a.source,
        fetchedAt: a.fetchedAt,
        // ⚠ **Per date, not per response.** `utc_offset_seconds` describes the moment of the fetch, so
        // a 92-day backfill run in July used to stamp every January row with EDT — an hour out, which
        // near local midnight moves a calendar date. With a zone we can say what each date was
        // actually on; without one we fall back to the response's single number, as before.
        ...(a.timeZone === undefined
          ? {}
          : { timeZone: a.timeZone, ...zoneOffsetFor(day.dayMs, a.timeZone, a.utcOffsetSeconds) }),
        ...(a.timeZone !== undefined || a.utcOffsetSeconds === undefined
          ? {}
          : { utcOffsetSeconds: a.utcOffsetSeconds }),
        ...day,
      });
    }
  },
});

async function writeDay(
  ctx: MutationCtx,
  row: {
    cellKey: string;
    tier: WeatherTier;
    source: (typeof WEATHER_DAY_SOURCES)[number];
    fetchedAt: number;
    dayMs: number;
    localDate: string;
  } & Record<string, unknown>,
): Promise<void> {
  const existing = await ctx.db
    .query('weatherDays')
    .withIndex('by_cell_day', (q) => q.eq('cellKey', row.cellKey).eq('dayMs', row.dayMs))
    .first();
  // `missing` is cleared explicitly rather than left off the patch: a row that was a recorded gap and
  // is now real must stop looking like a gap, and `patch` does not remove absent keys.
  const doc = { ...row, missing: undefined };
  if (existing) await ctx.db.patch(existing._id, doc);
  else await ctx.db.insert('weatherDays', doc as never);
}

/**
 * Record days we tried for and could not get (D161 step 4).
 *
 * ⚠ **Never overwrites a row that already has data.** A gap marker is a statement about our fetching,
 * not about the weather, and it must not be able to destroy an observation — a sweep that ran during
 * an Open-Meteo outage would otherwise blank a week of good history.
 */
export const writeMissingDays = internalMutation({
  args: {
    cellKey: v.string(),
    tier: literals(WEATHER_TIERS),
    dayMs: v.array(v.number()),
    fetchedAt: v.number(),
  },
  handler: async (ctx, a) => {
    for (const dayMs of a.dayMs) {
      const existing = await ctx.db
        .query('weatherDays')
        .withIndex('by_cell_day', (q) => q.eq('cellKey', a.cellKey).eq('dayMs', dayMs))
        .first();
      if (existing && existing.missing !== true) continue; // real data wins, always
      const doc = {
        cellKey: a.cellKey,
        tier: a.tier,
        dayMs,
        localDate: dayMsToLocalDate(dayMs),
        missing: true,
        source: 'forecast' as const,
        fetchedAt: a.fetchedAt,
      };
      if (existing) await ctx.db.patch(existing._id, doc);
      else await ctx.db.insert('weatherDays', doc);
    }
  },
});

/**
 * The day keys a cell already holds real (non-`missing`) data for, within `[fromMs, toMs]` — and,
 * given the clock and the cell's longitude, which of those are **partial past days** (B01-8c, fork 2
 * (b)): a real row with fewer than `COMPLETE_DAY_MIN_HOURS` hours, dated before the lake's own today
 * (`cellLocalToday`, the readers' rule: a day still under way is never a gap). Read from the rows the
 * query already reads.
 *
 * - `partial` — a partial past day the gap repair may refetch: its row was **written before that day
 *   ended at the lake** (an append's *today*, which the next append didn't complete).
 * - `partialLeft` — a partial past day whose row was written **after** the day ended: a fetch of the
 *   finished day still came back short, so the provider has no more to give. Left as it is and
 *   counted, never refetched — what bounds the repair at one refetch per cell-day, so a steady state
 *   costs nothing. (`dayEndMs` is the date's UTC midnight shifted by that date's stored offset, or the
 *   longitude's nominal one: never a second shift of an already-local stamp.)
 */
export const listCellDayKeys = internalQuery({
  args: {
    cellKey: v.string(),
    fromMs: v.number(),
    toMs: v.number(),
    /** With `lng`, also judge the partial past days (B01-8c); without, both lists are empty. */
    nowMs: v.optional(v.number()),
    lng: v.optional(v.number()),
  },
  handler: async (ctx, { cellKey, fromMs, toMs, nowMs, lng }) => {
    const rows = await ctx.db
      .query('weatherDays')
      .withIndex('by_cell_day', (q) =>
        q.eq('cellKey', cellKey).gte('dayMs', fromMs).lte('dayMs', toMs),
      )
      .collect();
    const present = rows.filter((r) => r.missing !== true);
    const partial: number[] = [];
    const partialLeft: number[] = [];
    if (nowMs !== undefined && lng !== undefined) {
      const localToday = cellLocalToday(rows, nowMs, lng);
      for (const r of present) {
        if (r.dayMs >= localToday) continue; // the lake's today (or later): still arriving
        if (typeof r.hours === 'number' && r.hours >= COMPLETE_DAY_MIN_HOURS) continue;
        if (r.fetchedAt < dayEndMs(r.dayMs, r.utcOffsetSeconds, lng)) partial.push(r.dayMs);
        else partialLeft.push(r.dayMs);
      }
    }
    return {
      present: present.map((r) => r.dayMs),
      missing: rows.filter((r) => r.missing === true).map((r) => r.dayMs),
      partial,
      partialLeft,
    };
  },
});

/**
 * When a stored day ended at the lake, as a UTC instant: `dayMs` is UTC midnight of the lake's local
 * date, so its end is a day on, less the date's offset east of UTC (the stored one, else the
 * longitude's nominal one). A DST date's stored offset is the one in force at its start, so the end
 * can be an hour out either way — which moves a row written in that hour across the line, and
 * nothing else.
 */
export function dayEndMs(dayMs: number, utcOffsetSeconds: number | undefined, lng: number): number {
  return dayMs + DAY_MS - (utcOffsetSeconds ?? approximateUtcOffsetSeconds(lng)) * 1000;
}

/** Whether a stored day's hours that are over by `byMs` were over when the row was fetched. */
function hoursWereOver(row: { dayMs: number; fetchedAt: number }, byMs: number, lng: number) {
  const overBy = Math.floor(byMs / HOUR_MS) * HOUR_MS;
  return row.fetchedAt >= Math.min(overBy, dayEndMs(row.dayMs, undefined, lng));
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The cell registry
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Materialise the distinct weather cells the corpus occupies, in batches.
 *
 * Walks `waterBodies` once and reschedules itself until done. The alternative — deriving the cell list
 * inside the daily cron — would re-read 25,000 fat rows every day to rediscover keys that only change
 * when the corpus does. This repo has already paid for treating a corpus scan as a cheap way to answer
 * a small question.
 *
 * Idempotent: re-running refreshes `bodyCount` and `updatedAt` rather than duplicating.
 *
 * ## ⚠ The registry is a projection of the corpus, so it needs a producer AND a reconciler
 *
 * Shipped with neither, and the failure is silent in both directions. With an empty registry
 * `refreshTierDays` pages zero cells, returns `done: true`, and the cron reports a healthy tick
 * having fetched nothing — the archive simply stays empty. As the corpus drifts, a body imported
 * after the last run occupies a cell nobody registered and is invisible to D159 for ever, while a
 * body purged or moved leaves a **vacated** cell the sweep keeps paying Open-Meteo for.
 *
 * So: `maybeSyncWeatherCells` runs it weekly (not daily — re-reading 25,000 fat rows every day is
 * the cost the registry exists to avoid, and ~75 MB once a week is ~10 MB/day amortised), the sweep
 * self-heals when it finds the registry empty, and a completed run prunes what it did not see.
 */
export const backfillWeatherCells = internalAction({
  args: {
    cursor: v.optional(v.string()),
    tier: v.optional(literals(WEATHER_TIERS)),
    /** Minted by the first batch and carried by the rest — see `weatherCells.runId`. */
    runId: v.optional(v.string()),
    /** When the run began, carried so its last page can tell whether any page of it failed (D258). */
    startedAt: v.optional(v.number()),
    /** The cron run this page reports to (D349, B01-8c); absent for a walk nothing records. */
    cronRun: v.optional(cronRunArg),
  },
  handler: async (ctx, args): Promise<CellBatchResult> => {
    // **A continuation batch that throws closes its branch** (found on dev, 2026-11-28: a walk "after
    // a corpus load" left `open: 1` after 99 steps). Its closing step is sent only once its work is
    // done, so a throw before it — or between a step that opened a continuation and the scheduling
    // of it — left a branch no batch would ever end: the run read running, then quiet, then stopped,
    // and stayed open until the job's next run closed it `killed`, a week on for the registry walk.
    // So one branch is closed here with the error and the run closes `failed` when its others end.
    // Not the head's inline first batch (no `cursor`): its throw reaches the head, whose `failHead`
    // closes that branch. A batch Convex kills still can't say so: the next run closes it.
    const stepped: { next: number | null } = { next: null };
    // A continuation on a deployment that no longer writes shared data (B07 §2.3) ends its branch.
    if (
      args.cursor !== undefined &&
      (await chainStopsHere(ctx, 'reconcile weather cell registry', args.cronRun?.runId))
    ) {
      return { done: true, scanned: 0, pruned: 0 };
    }
    if (args.cronRun === undefined || args.cursor === undefined) {
      return await walkCellBatch(ctx, args, stepped);
    }
    try {
      return await walkCellBatch(ctx, args, stepped);
    } catch (err) {
      if (stepped.next !== 0) {
        await chainStepSafely(ctx, args.cronRun.runId, {
          closed: 1,
          error: sampleTextOf(thrownText(err)),
        });
      }
      throw err;
    }
  },
});

/** What one batch of a registry walk did. */
type CellBatchResult = {
  done: boolean;
  scanned: number;
  pruned: number;
  failed?: number;
  superseded?: true;
};

/**
 * One batch of a registry walk (`backfillWeatherCells`' body). `stepped.next` is set when its closing
 * step has been sent: the continuations it opened (0 or 1), so a throw after it knows what is left.
 */
async function walkCellBatch(
  ctx: ActionCtx,
  {
    cursor,
    tier,
    runId,
    startedAt: runStartedAt,
    cronRun,
  }: {
    cursor?: string;
    tier?: WeatherTier;
    runId?: string;
    startedAt?: number;
    cronRun?: CronRunArg;
  },
  stepped: { next: number | null },
): Promise<CellBatchResult> {
  const targetTier = tier ?? 'filter';
  const run = runId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const startedAt = runStartedAt ?? Date.now();

  // The first page claims the tier; later pages inherit the claim. `startedAt` is recorded here and
  // nowhere else, because it is the instant the completed run's guarantee is stated against: *this
  // run saw every write committed before this moment*.
  if (cursor === undefined) {
    await ctx.runMutation(internal.weatherArchive.beginCellSync, {
      tier: targetTier,
      runId: run,
      startedAt,
    });
  }

  // The run's report (D349, B01-8c): observation only — nothing below reads it.
  const tally = new StepTally();
  const tierWord = targetTier === 'filter' ? 'Filter' : 'Browse';
  const report = async (next: boolean, scannedHere: number): Promise<Record<string, number>> => {
    tally.add('scanned', scannedHere);
    const so = addCounts(cronRun?.so, { scanned: scannedHere });
    if (cronRun) {
      await endBatch(ctx, cronRun, tally, next ? 1 : 0);
      stepped.next = next ? 1 : 0;
    }
    return so;
  };

  const page = await ctx.runQuery(internal.weatherArchive.pageBodyCells, {
    cursor: cursor ?? null,
    tier: targetTier,
  });
  const cells = await upsertIsolated(ctx, targetTier, run, page);
  tallyWriteFailures(tally, cells.failures);
  // ⚠ **A superseded run stops here — it does not write, reschedule or prune.** Two walks running at
  // once would each see the other's rows as foreign and take turns deleting them, so the registry
  // could end up emptier the more often it was reconciled. Ownership is a single `runId` and the
  // newest claim wins; the loser abandons its remaining pages, whose work the winner is redoing.
  if (cells.superseded) {
    tally.add('superseded');
    tally.line('warn', `${tierWord}: a newer walk took over; this one stopped`);
    await report(false, page.scanned);
    return { done: true, scanned: page.scanned, pruned: 0, superseded: true };
  }

  if (!page.isDone) {
    const so = await report(true, page.scanned);
    await ctx.scheduler.runAfter(0, internal.weatherArchive.backfillWeatherCells, {
      cursor: page.cursor,
      tier: targetTier,
      runId: run,
      startedAt,
      ...(cronRun ? { cronRun: nextCronRun(cronRun, so) } : {}),
    });
    return { done: false, scanned: page.scanned, pruned: 0 };
  }

  // The bodies are done; the bays are not. Walked **inline** on the last body page rather than
  // scheduled as a phase of its own: the table is ~128 rows against ~25,000 bodies, and a
  // scheduled continuation would make this invocation report `done: false` for a walk it had
  // all but finished — the same untestable-wiring shape PR 1 learned from twice. The prune
  // below has to wait for it, because a bay-only cell is exactly what a bodies-only "not seen
  // this run" would delete. See `pageSubAreaCells` for why a bay is registered at all.
  let scanned = page.scanned;
  let subCursor: string | null = null;
  for (;;) {
    const bays: CellPage = await ctx.runQuery(internal.weatherArchive.pageSubAreaCells, {
      cursor: subCursor,
      tier: targetTier,
    });
    const res = await upsertIsolated(ctx, targetTier, run, bays);
    tallyWriteFailures(tally, res.failures);
    if (res.superseded) {
      tally.add('superseded');
      tally.line('warn', `${tierWord}: a newer walk took over; this one stopped`);
      await report(false, scanned + bays.scanned);
      return { done: true, scanned: scanned + bays.scanned, pruned: 0, superseded: true };
    }
    scanned += bays.scanned;
    if (bays.isDone) break;
    subCursor = bays.cursor;
  }
  // ⚠ **A run any page of which failed is not complete** (D258): a cell or membership it could not
  // write would read as vacated, and pruning it would stop the weather for a lake that is still
  // there. So the run prunes nothing and is not marked complete — the registry keeps what it had,
  // which costs a few Open-Meteo calls and loses nothing. What failed is counted (`jobFailures`,
  // never parked), and the next walk — the weekly net or an import's — tries it again.
  // Scoped to this tier: both tiers' walks run at once, and one tier's failure says nothing about
  // whether the other's walk saw everything.
  if (
    await ctx.runQuery(internal.recurringJobs.failedSince, {
      job: 'weatherCells',
      since: startedAt,
      scope: targetTier,
    })
  ) {
    console.error(
      `weatherArchive: the ${targetTier} registry walk had failures — nothing pruned, not marked complete`,
    );
    tally.line(
      'warn',
      `${tierWord}: nothing pruned — a page's writes failed, so the walk isn't complete`,
    );
    await report(false, scanned);
    return { done: true, scanned, pruned: 0, failed: 1 };
  }
  // ⚠ **Only after a COMPLETE walk — of both tables.** Pruning mid-run would delete every cell the remaining pages
  // were about to re-stamp — the whole registry, one page in. `isDone` is the only safe moment,
  // and the run id is what distinguishes "not seen this run" from "not seen this page".
  // A page at a time (`pruneVacatedCells`): one mutation over a whole large tier threw on dev.
  let pruned = 0;
  let kept = 0;
  let cellCursor: string | null = null;
  for (;;) {
    const res: {
      pruned: number;
      kept: number;
      cursor: string;
      isDone: boolean;
      superseded?: true;
    } = await ctx.runMutation(internal.weatherArchive.pruneVacatedCells, {
      tier: targetTier,
      runId: run,
      cursor: cellCursor,
    });
    if (res.superseded) {
      tally.add('pruned', pruned);
      tally.add('superseded');
      tally.line('warn', `${tierWord}: a newer walk took over; this one stopped`);
      await report(false, scanned);
      return { done: true, scanned, pruned, superseded: true };
    }
    pruned += res.pruned;
    kept += res.kept;
    if (res.isDone) break;
    cellCursor = res.cursor;
  }
  // The join is `filter`-tier only, and it is pruned on the same rule: a body that was purged,
  // merged or moved leaves a membership behind that would keep matching a cell it no longer sits in.
  if (targetTier === 'filter') {
    let pruneCursor: string | null = null;
    for (;;) {
      const res: { pruned: number; cursor: string; isDone: boolean; superseded?: true } =
        await ctx.runMutation(internal.weatherArchive.pruneVacatedMemberships, {
          runId: run,
          cursor: pruneCursor,
        });
      if (res.superseded) {
        tally.add('pruned', pruned);
        tally.add('superseded');
        tally.line('warn', `${tierWord}: a newer walk took over; this one stopped`);
        await report(false, scanned);
        return { done: true, scanned, pruned, superseded: true };
      }
      if (res.isDone) break;
      pruneCursor = res.cursor;
    }
  }
  // Last, and only on a genuinely complete walk: this is what the debounce reads. The registry's
  // size rides along (B01-8c), so nothing ever counts `weatherCells` to show it.
  await ctx.runMutation(internal.weatherArchive.finishCellSync, {
    tier: targetTier,
    runId: run,
    completedAt: Date.now(),
    cellCount: kept,
    pruned,
  });
  // A complete walk saw everything that was failing go through, or go: forget the rest.
  await ctx.runMutation(internal.recurringJobs.forgetBefore, {
    job: 'weatherCells',
    before: startedAt,
    scope: targetTier,
  });
  tally.add('pruned', pruned);
  tally.add(targetTier === 'filter' ? 'cellsFilter' : 'cellsBrowse', kept);
  tally.line('stage', `${tierWord}: ${fmt(kept)} cells registered, ${fmt(pruned)} pruned`);
  await report(false, scanned);
  return { done: true, scanned, pruned };
}

/** What a page's writes failed on: a cell's key, or a body's (or bay's) membership. */
type Failed = { key: string; errorClass: string };

/**
 * A page's failed writes, for its run: counted (`writesFailed`, a zero still named) and filed under
 * `writeFailed` — every one is a registry write that threw — keyed by the cell or membership and
 * sampled by its error's class, so the run names a key to look at, not only a count.
 */
function tallyWriteFailures(tally: StepTally, failures: readonly Failed[]): void {
  tally.add('writesFailed', failures.length);
  for (const f of failures) tally.fail({ cause: 'writeFailed', text: f.errorClass }, f.key);
}

/**
 * Write one page of the registry walk — its cells, then its memberships — so that **one row that
 * can't be written never stops the walk** (D258). Each write goes whole first, the common path; if it
 * throws, each cell or membership is written alone, and the ones that still fail are recorded
 * (`jobFailures`, job `weatherCells`, never parked). The superseded check stays in every write.
 */
async function upsertIsolated(
  ctx: ActionCtx,
  tier: WeatherTier,
  runId: string,
  page: CellPage,
): Promise<{ superseded: boolean; failed: number; failures: Failed[] }> {
  const failed: Failed[] = [];
  const cells = await writeIsolated(
    page.cells,
    (batch) =>
      runItem<{ superseded: boolean }>(ctx, internal.weatherArchive.upsertWeatherCells, {
        tier,
        cells: batch,
        runId,
        nowMs: Date.now(),
      }),
    (cell) => `cell:${tier}:${cell.cellKey}`,
    failed,
  );
  if (cells.superseded) return { superseded: true, failed: failed.length, failures: failed };
  // The discovery join rides the same walk (Workstream 5): the page already resolved every body's
  // filter cell, so writing `bodyWeatherCells` here costs nothing it was not already paying.
  if (page.members.length > 0) {
    const joined = await writeIsolated(
      page.members,
      (batch) =>
        runItem<{ superseded: boolean }>(ctx, internal.weatherArchive.upsertBodyWeatherCells, {
          members: batch,
          runId,
          nowMs: Date.now(),
        }),
      (m) => `member:${m.subAreaId ?? m.waterBodyId}`,
      failed,
    );
    if (joined.superseded) return { superseded: true, failed: failed.length, failures: failed };
  }
  if (failed.length > 0) {
    await ctx.runMutation(internal.recurringJobs.settle, {
      job: 'weatherCells',
      // Scoped to the tier, so this walk's completion reads only its own failures.
      failed: failed.map((f) => ({ ...f, scope: tier })),
      succeeded: [],
      park: false,
    });
  }
  return { superseded: false, failed: failed.length, failures: failed };
}

/** A write whole, then — if it threw — each row alone, collecting what still fails. */
async function writeIsolated<T>(
  rows: readonly T[],
  write: (batch: T[]) => Promise<Isolated<{ superseded: boolean }>>,
  keyOf: (row: T) => string,
  failed: Failed[],
): Promise<{ superseded: boolean }> {
  if (rows.length === 0) return { superseded: false };
  const whole = await write([...rows]);
  if (whole.ok) return whole.value;
  for (const row of rows) {
    const one = await write([row]);
    if (!one.ok) failed.push({ key: keyOf(row), errorClass: one.errorClass });
    else if (one.value.superseded) return { superseded: true };
  }
  return { superseded: false };
}

/** Claim a tier for a run, displacing any walk already in flight. */
export const beginCellSync = internalMutation({
  args: { tier: literals(WEATHER_TIERS), runId: v.string(), startedAt: v.number() },
  handler: async (ctx, { tier, runId, startedAt }) => {
    const existing = await ctx.db
      .query('weatherCellSyncs')
      .withIndex('by_tier', (q) => q.eq('tier', tier))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { runId, startedAt, completedAt: undefined });
      return;
    }
    await ctx.db.insert('weatherCellSyncs', { tier, runId, startedAt });
  },
});

/**
 * Mark a walk complete — **the only writer of the debounce's input.**
 *
 * Silently does nothing if the tier has been claimed by a newer run, so a straggler cannot backdate
 * the registry's guarantee to its own older `startedAt`.
 */
export const finishCellSync = internalMutation({
  args: {
    tier: literals(WEATHER_TIERS),
    runId: v.string(),
    completedAt: v.number(),
    /** The tier's cells after the prune, and what it pruned (B01-8c): the registry's size. */
    cellCount: v.optional(v.number()),
    pruned: v.optional(v.number()),
  },
  handler: async (ctx, { tier, runId, completedAt, cellCount, pruned }) => {
    const row = await ctx.db
      .query('weatherCellSyncs')
      .withIndex('by_tier', (q) => q.eq('tier', tier))
      .unique();
    if (!row || row.runId !== runId) return;
    await ctx.db.patch(row._id, {
      completedAt,
      ...(cellCount !== undefined ? { cellCount } : {}),
      ...(pruned !== undefined ? { pruned } : {}),
    });
  },
});

/**
 * Delete registered cells a completed run did not see — the corpus no longer occupies them.
 *
 * A body that was purged, merged or moved across a cell boundary leaves its old cell behind, and
 * nothing else would ever remove it: the sweep would fetch weather for an empty patch of map daily,
 * for ever, and `bodyCount` would keep asserting bodies that are not there.
 *
 * ⚠ **`weatherDays` rows are deliberately NOT deleted with the cell.** They describe what the
 * weather did at a place, which stays true whether or not a lake is still listed there — and if the
 * cell is re-occupied later (a body edited back, a re-import) the history is still good. D153's rule
 * is that an observation is never swept; this prunes the *schedule*, not the record.
 *
 * ⚠ **Paged, like `pruneVacatedMemberships`** (found on dev, 2026-11-28/29; was Ma38). It was one
 * `collect()` and one delete per vacated cell in a single mutation — each delete one index range, so
 * past ~4,000 vacated cells it ran over Convex's 4,096 ranges a function — and the `browse` registry
 * (0.05° cells with 100 m bands, still holding the cells of bodies since shelved) is the tier with
 * that many. It threw on every walk, so the last `browse` batch never sent its
 * closing step: the run sat `open: 1` until the next walk closed it `killed`, and the tier was never
 * pruned or marked complete. The action loops the cursor; each page reads at most
 * {@link CELL_PRUNE_BATCH} rows. A page that finds a newer walk owning the tier stops (`superseded`),
 * as every registry write does.
 */
export const pruneVacatedCells = internalMutation({
  args: {
    tier: literals(WEATHER_TIERS),
    runId: v.string(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (
    ctx,
    { tier, runId, cursor },
  ): Promise<{
    pruned: number;
    kept: number;
    cursor: string;
    isDone: boolean;
    superseded?: true;
  }> => {
    // The ownership check `upsertWeatherCells` makes, in the delete's transaction: a walk that began
    // after this one stamps the cells it sees with its own run id, which this page would read as
    // vacated.
    const claim = await ctx.db
      .query('weatherCellSyncs')
      .withIndex('by_tier', (q) => q.eq('tier', tier))
      .unique();
    if (claim && claim.runId !== runId) {
      return { pruned: 0, kept: 0, cursor: cursor ?? '', isDone: true, superseded: true };
    }
    const page = await ctx.db
      .query('weatherCells')
      .withIndex('by_tier_key', (q) => q.eq('tier', tier))
      .paginate({ numItems: CELL_PRUNE_BATCH, cursor });
    let pruned = 0;
    for (const cell of page.page) {
      if (cell.runId === runId) continue;
      await ctx.db.delete(cell._id);
      pruned += 1;
    }
    // What stays is the registry's size (B01-8c), counted from the rows this page read.
    return {
      pruned,
      kept: page.page.length - pruned,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** True when a tier has no registered cells at all — the fresh-deployment state. */
export const tierRegistryEmpty = internalQuery({
  args: { tier: literals(WEATHER_TIERS) },
  handler: async (ctx, { tier }) => {
    const first = await ctx.db
      .query('weatherCells')
      .withIndex('by_tier_key', (q) => q.eq('tier', tier))
      .first();
    return first === null;
  },
});

/**
 * Every tier's materialisation state — the debounce's input.
 *
 * ⚠ **This replaced sampling `updatedAt` off an arbitrary `weatherCells` row, which was wrong twice
 * over.** See `weatherCellSyncs` in the schema for the full account; the short version is that the
 * sample's clock came from an unpredictable point in a paginated walk, and that even a perfect sample
 * of a *completion* time cannot answer the question being asked. A walk guarantees it saw the corpus
 * as of its **start**, so the start is what has to be recorded and compared.
 */
export const cellSyncStates = internalQuery({
  args: {},
  handler: async (ctx): Promise<CellSyncState[]> => {
    const out: CellSyncState[] = [];
    for (const tier of WEATHER_TIERS) {
      const row = await ctx.db
        .query('weatherCellSyncs')
        .withIndex('by_tier', (q) => q.eq('tier', tier))
        .unique();
      out.push({
        tier,
        startedAt: row?.startedAt ?? null,
        completedAt: row?.completedAt ?? null,
        cellCount: row?.cellCount ?? null,
      });
    }
    return out;
  },
});

export interface CellSyncState {
  tier: (typeof WEATHER_TIERS)[number];
  startedAt: number | null;
  completedAt: number | null;
  /** The tier's size after its last complete walk (B01-8c); `null` until one has stamped it. */
  cellCount?: number | null;
}

/**
 * When an in-flight walk stops being believed.
 *
 * A walk is 50-odd near-instant pages over ~25,000 bodies, so minutes at the outside. An hour means a
 * run killed mid-flight — a deploy, an exception in a page — costs one delayed reconcile rather than
 * wedging the debounce permanently against a claim that will never complete.
 */
export const SYNC_ASSUMED_DEAD_MS = 60 * 60 * 1000;

/**
 * Whether a reconcile requested at `requestedAt` is already answered — **the whole debounce rule.**
 *
 * A tier is satisfied when some run that started at or after the request either finished, or is still
 * running and has not been abandoned. Both arms turn on `startedAt`, because that is the only instant
 * a walk can make a claim about: *everything committed before I started, I saw*. A run that merely
 * **finished** after the request proves nothing — it may have paged past those rows before they were
 * written.
 *
 * ⚠ **The in-flight arm is what makes a campaign collapse.** Without it, five loaders finishing three
 * minutes apart would each start a walk that supersedes the last, and a long enough campaign would
 * restart the walk indefinitely without ever completing one. With it, the first walk absorbs the lot,
 * because it started after every one of their writes.
 *
 * Pure, and exported, because every interesting case here is a matter of clock arithmetic that is
 * miserable to provoke through the scheduler and trivial to state directly.
 */
export function reconcileSatisfiedBy(
  states: readonly CellSyncState[],
  requestedAt: number,
  nowMs: number,
): boolean {
  if (states.length === 0) return false;
  return states.every(({ startedAt, completedAt }) => {
    if (startedAt === null || startedAt < requestedAt) return false;
    if (completedAt !== null) return true;
    return nowMs - startedAt < SYNC_ASSUMED_DEAD_MS;
  });
}

/**
 * How long an import waits before its reconcile fires.
 *
 * A campaign is several loaders, not one — A07a-3 ran five passes — and each `finish` would otherwise
 * request its own ~170 MB corpus walk. The delay lets a burst collapse: the first request through
 * does the work, and the rest find the registry already newer than their own `requestedAt` and stand
 * down. Ten minutes is comfortably longer than the gap between loaders in a campaign and far shorter
 * than anyone waits to see a body appear in discovery.
 */
export const RECONCILE_DEBOUNCE_MS = 10 * 60 * 1000;

const maybeSyncWeatherCellsArgs = {
  /**
   * When the reconcile was *asked for*. Present only on the import-triggered path.
   *
   * ⚠ **The debounce turns on one invariant: a walk that STARTED at S has seen every body written
   * before S.** So a request is satisfied by any run that began at or after it, whichever import
   * made it — which is what lets a five-loader campaign collapse into a single walk without
   * tracking who wrote what.
   *
   * It previously said *completes* rather than *starts*, and that was a real bug, not a wording
   * slip: a paginated walk finishing after an import may have paged past those rows long before
   * they were written, so the import's changes went unregistered until the weekly cron. See
   * `reconcileSatisfiedBy` and the `weatherCellSyncs` schema comment.
   */
  requestedAt: v.optional(v.number()),
};

/**
 * Re-derive both tiers' cells from the corpus.
 *
 * ## Triggered by the event that invalidates it, with the cron as the net
 *
 * The registry is a projection of `waterBodies`, so the thing that makes it stale is **a corpus
 * import completing** — not the passage of time. `importRuns.finish` schedules this for the run
 * kinds that can move a cell key (`WEATHER_CELL_INVALIDATING_KINDS`), which makes staleness ~zero on
 * the handful of days a year the corpus actually changes and costs nothing on the ~360 it does not.
 *
 * The weekly cron remains, demoted to what a periodic full reconcile should be: a safety net for
 * drift the event trigger missed — a hand-edit in the dashboard, a loader that died before `finish`,
 * a restore. **Weekly rather than daily** because a walk is ~85 MB per tier against a 3,383-byte
 * average body row, so daily-over-both-tiers is ~5.1 GB/month of read I/O (~10% of Convex Pro's
 * included 50 GB) spent re-deriving keys that did not change; weekly is ~1.5%.
 *
 * **Not season-gated, and that is the point.** The registry has to be populated *before* a season
 * opens, or the first sweep of the year pages zero cells and D161's "region-wide freeze map on day
 * one" is a map of nothing. Corpus drift also happens in the off-season as readily as in it.
 *
 * Both tiers, because `browse` cells are registered for the same reason `filter` ones are: the gap
 * sweep pages the registry per tier, and an unregistered browse cell never gets its holes repaired.
 *
 * ⚠ **Runs each tier inline rather than scheduling it**, matching `maybeRefreshFilterTier`. The
 * backfill reschedules its own remaining pages either way, so this is exactly the same work — and in
 * exchange the tick reports what it actually did instead of only that it asked. The scheduled shape
 * was tried first and made the wiring untestable, which is the second time this phase has learned
 * that lesson.
 *
 * (Its body is exported as `maybeSyncWeatherCellsHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function maybeSyncWeatherCellsHandler(
  ctx: ActionCtx,
  { requestedAt }: ObjectType<typeof maybeSyncWeatherCellsArgs>,
  tick?: CronTickContext,
): Promise<{
  skipped?: 'already reconciled' | 'a run is still going' | 'not run here';
  tiers: { tier: string; pruned: number }[];
  cronReport: CronReport;
}> {
  // A walk a corpus load asked for passes no dispatcher (B07 §2.3): it asks itself.
  if (!continuesHere('reconcile weather cell registry')) {
    return { skipped: 'not run here', tiers: [], cronReport: { worked: false } };
  }
  if (requestedAt !== undefined) {
    const states = await ctx.runQuery(internal.weatherArchive.cellSyncStates, {});
    if (reconcileSatisfiedBy(states, requestedAt, Date.now())) {
      return { skipped: 'already reconciled', tiers: [], cronReport: { worked: false } };
    }
  }
  // The walk's run (D349): one run over both tiers' branches. Not season-gated, so it always works.
  // A walk an import scheduled (`importRuns.finish`, no tick) is a run another job chained.
  const detail =
    tick === undefined
      ? requestedAt !== undefined
        ? 'After a corpus load'
        : 'Walk started by hand'
      : tick.trigger === 'cron'
        ? 'Weekly walk'
        : 'Walk started by hand';
  const run = runOf(
    await openChainRun(ctx, tick, { job: 'reconcile weather cell registry', detail }),
    tick,
  );
  if (run === 'skip')
    return { skipped: 'a run is still going', tiers: [], cronReport: BUSY_REPORT };
  const tiers: { tier: string; pruned: number }[] = [];
  try {
    for (const tier of WEATHER_TIERS) {
      await openChainBranch(ctx, run, 1, [
        stageLine(`${tier === 'filter' ? 'Filter' : 'Browse'}: walking the corpus`),
      ]);
      const res = await ctx.runAction(internal.weatherArchive.backfillWeatherCells, {
        tier,
        ...(run !== null ? { cronRun: { runId: run, step: 1 } } : {}),
      });
      tiers.push({ tier, pruned: res.pruned });
    }
  } catch (err) {
    if (run === null) throw err;
    throw await failHead(ctx, tick, run, err);
  }
  if (run === null) return { tiers, cronReport: { worked: true, detail } };
  return { tiers, cronReport: await closeHead(ctx, tick, run, { detail }) };
}

export const maybeSyncWeatherCells = internalAction({
  args: maybeSyncWeatherCellsArgs,
  handler: maybeSyncWeatherCellsHandler,
});

/** One registered cell as a registry walk reports it — the row shape `upsertWeatherCells` takes. */
type CellPageEntry = {
  cellKey: string;
  lat: number;
  lng: number;
  elevationM?: number;
  bodyCount: number;
};

/**
 * One occupant's membership as the discovery join stores it (`bodyWeatherCells`). Produced by the
 * walk for the `filter` tier only — discovery reads no other tier.
 */
type MemberEntry = {
  cellKey: string;
  waterBodyId: Id<'waterBodies'>;
  subAreaId?: Id<'waterBodySubAreas'>;
};

/**
 * One page of a registry walk, whichever table it came from. Named so the inline loop in
 * `backfillWeatherCells` can be typed without the circular inference `internal.*` invites inside
 * its own file.
 */
type CellPage = {
  cells: CellPageEntry[];
  /** The page's occupants, for the join. Empty on the `browse` tier. */
  members: MemberEntry[];
  /** `continueCursor` — a string even on the last page, which `isDone` is what says. */
  cursor: string;
  isDone: boolean;
  scanned: number;
};

/** Count one occupant of `cell` into a page's distinct-cell map. */
function countCell(byKey: Map<string, CellPageEntry>, cell: WeatherCell): void {
  const existing = byKey.get(cell.key);
  if (existing) {
    existing.bodyCount += 1;
    return;
  }
  const entry: CellPageEntry = { cellKey: cell.key, lat: cell.lat, lng: cell.lng, bodyCount: 1 };
  if (cell.elevationM !== undefined) entry.elevationM = cell.elevationM;
  byKey.set(cell.key, entry);
}

/** One page of bodies, reduced to the distinct cells they occupy. */
export const pageBodyCells = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), tier: literals(WEATHER_TIERS) },
  handler: async (ctx, { cursor, tier }): Promise<CellPage> => {
    // Bounded by weight as well as rows (D258): a page of giant outlines ends early rather than
    // reading past the limit — which would fail the same page every run.
    const page = await ctx.db
      .query('waterBodies')
      .paginate({ numItems: CELL_BACKFILL_BATCH, cursor, maximumBytesRead: PAGE_BYTES });
    const byKey = new Map<string, CellPageEntry>();
    const members: MemberEntry[] = [];
    for (const body of page.page) {
      // Active bodies only (A07b): the registry is what the daily sweep pays Open-Meteo for, and a
      // dormant or removed body is one nobody is shown weather for. This is the cron saving the
      // founder asked trimming to deliver — cells occupied only by shelved bodies are pruned on the
      // next completed walk.
      if (!isActive(body)) continue;
      const cell = bodyWeatherCell(body, tier);
      countCell(byKey, cell);
      if (tier === 'filter' && body.mergedIntoId === undefined && isListed(body)) {
        members.push({ cellKey: cell.key, waterBodyId: body._id });
      }
    }
    return {
      cells: [...byKey.values()],
      members,
      cursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
    };
  },
});

/**
 * One page of `waterBodySubAreas` → the distinct cells their weather points occupy.
 *
 * ## ⚠ Why a bay has to be registered at all
 *
 * The registry drives two things: the corpus-wide `filter` sweep and the gap repair on both tiers.
 * A bay's cell is keyed off the bay's own point (`subAreaWeatherCell`), and on a giant that is a
 * different cell from the parent's anchor — Champlain's ten bays land in ten Tier-A cells and seven
 * Tier-B cells, none of them the anchor's. A mid-lake bay like Broad Lake can sit in a cell that
 * contains **no body's anchor at all**, so a bodies-only walk never registers it: the Tier-B sweep
 * never fills it (the spread has a hole exactly where a reader looks), and a browse-tier day the
 * panel lost is never refetched, never borrowed and never even recorded missing — the same
 * unreachable-ladder shape `maybeSweepGaps` had for the browse tier before PR #48's review.
 *
 * ~128 rows today against ~25,000 bodies, so this pass is a rounding error on the walk's cost.
 * Parents are read once per page (`ctx.db.get`, memoised), for the elevation band only.
 *
 * A bay counts into `bodyCount` like a body would — the field is diagnostic (see the schema), and
 * "occupants this run" is the count that makes a moved cell noticeable, whichever table moved.
 */
export const pageSubAreaCells = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), tier: literals(WEATHER_TIERS) },
  handler: async (ctx, { cursor, tier }): Promise<CellPage> => {
    const page = await ctx.db
      .query('waterBodySubAreas')
      .paginate({ numItems: CELL_BACKFILL_BATCH, cursor, maximumBytesRead: PAGE_BYTES });
    const parents = new Map<string, { elevationM?: number } | null>();
    const byKey = new Map<string, CellPageEntry>();
    const members: MemberEntry[] = [];
    for (const subArea of page.page) {
      if (subArea.removedAt !== undefined) continue;
      let parent = parents.get(subArea.waterBodyId);
      if (parent === undefined) {
        const row = await ctx.db.get(subArea.waterBodyId);
        // Active, not merely un-removed (A07b): a bay follows its lake's standing, and registering
        // a shelved lake's bays would put its cells straight back after `dropWeatherMembership`.
        parent = row && isActive(row) ? { elevationM: row.elevationM } : null;
        parents.set(subArea.waterBodyId, parent);
      }
      // A bay whose lake is gone or shelved is not a place anyone can open.
      if (parent === null) continue;
      const cell = subAreaWeatherCell(subArea, parent, tier);
      countCell(byKey, cell);
      if (tier === 'filter') {
        members.push({
          cellKey: cell.key,
          waterBodyId: subArea.waterBodyId,
          subAreaId: subArea._id,
        });
      }
    }
    return {
      cells: [...byKey.values()],
      members,
      cursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
    };
  },
});

/** Upsert a batch of cells. `bodyCount` accumulates across pages, since a cell can straddle one. */
export const upsertWeatherCells = internalMutation({
  args: {
    tier: literals(WEATHER_TIERS),
    runId: v.string(),
    nowMs: v.number(),
    cells: v.array(
      v.object({
        cellKey: v.string(),
        lat: v.number(),
        lng: v.number(),
        elevationM: v.optional(v.number()),
        bodyCount: v.number(),
      }),
    ),
  },
  handler: (ctx, { tier, runId, nowMs, cells }): Promise<{ superseded: boolean }> =>
    asItem('cells', async () => {
      // ⚠ Checked here rather than in the action so the claim and the write share one transaction: a
      // run that reads "still mine", then gets displaced, then writes would resurrect rows the winner
      // has already pruned.
      const claim = await ctx.db
        .query('weatherCellSyncs')
        .withIndex('by_tier', (q) => q.eq('tier', tier))
        .unique();
      if (claim && claim.runId !== runId) return { superseded: true };

      // Each cell is its own item (D258): a page whose write throws is written again a row at a time.
      for (const cell of cells)
        await asItem(cell.cellKey, () => upsertCell(ctx, tier, runId, nowMs, cell));
      return { superseded: false };
    }),
});

/**
 * Upsert a page of discovery memberships (`bodyWeatherCells`). Keyed on `(waterBodyId, subAreaId)`:
 * a body's own row has no bay, a bay's row has one, and a body that moved cells simply gets its
 * `cellKey` rewritten. Stamped with the walk's `runId` for the same reason the registry is — see
 * `pruneVacatedMemberships`.
 */
export const upsertBodyWeatherCells = internalMutation({
  args: {
    runId: v.string(),
    nowMs: v.number(),
    members: v.array(
      v.object({
        cellKey: v.string(),
        waterBodyId: v.id('waterBodies'),
        subAreaId: v.optional(v.id('waterBodySubAreas')),
      }),
    ),
  },
  handler: (ctx, { runId, nowMs, members }): Promise<{ superseded: boolean }> =>
    asItem('members', async () => {
      // ⚠ The same in-transaction ownership check `upsertWeatherCells` makes, for the same reason: a
      // page of a superseded walk that lands after the winner's prune would stamp rows with a dead
      // run id — unpruned until the next walk — and patch a body's cell back to a stale key. The
      // action's earlier check was a separate transaction; this one shares the write's.
      const claim = await ctx.db
        .query('weatherCellSyncs')
        .withIndex('by_tier', (q) => q.eq('tier', 'filter'))
        .unique();
      if (claim && claim.runId !== runId) return { superseded: true };
      for (const m of members) {
        await asItem(m.subAreaId ?? m.waterBodyId, () => upsertMember(ctx, runId, nowMs, m));
      }
      return { superseded: false };
    }),
});

/**
 * One cell of a registry page. A cell can straddle a page boundary, so counts *accumulate* within a
 * run and are *replaced* by a later one. The discriminator is the run id, not the clock: two runs in
 * the same millisecond both read as "same run" under a timestamp comparison and double-count every
 * body — which is exactly what the registry test caught.
 */
async function upsertCell(
  ctx: MutationCtx,
  tier: WeatherTier,
  runId: string,
  nowMs: number,
  cell: CellPageEntry,
): Promise<void> {
  const existing = await ctx.db
    .query('weatherCells')
    .withIndex('by_key', (q) => q.eq('cellKey', cell.cellKey))
    .first();
  if (existing) {
    const sameRun = existing.runId === runId;
    await ctx.db.patch(existing._id, {
      ...cell,
      tier,
      runId,
      bodyCount: sameRun ? existing.bodyCount + cell.bodyCount : cell.bodyCount,
      updatedAt: nowMs,
    });
    return;
  }
  await ctx.db.insert('weatherCells', { ...cell, tier, runId, updatedAt: nowMs });
}

/** One membership of a registry page: a body's (or bay's) cell, keyed on the pair. */
async function upsertMember(
  ctx: MutationCtx,
  runId: string,
  nowMs: number,
  m: MemberEntry,
): Promise<void> {
  const existing = await ctx.db
    .query('bodyWeatherCells')
    .withIndex('by_body', (q) => q.eq('waterBodyId', m.waterBodyId).eq('subAreaId', m.subAreaId))
    .first();
  if (existing) {
    await ctx.db.patch(existing._id, { cellKey: m.cellKey, runId, updatedAt: nowMs });
    return;
  }
  await ctx.db.insert('bodyWeatherCells', {
    ...m,
    isBay: m.subAreaId !== undefined,
    runId,
    updatedAt: nowMs,
  });
}

/**
 * Join rows examined per prune page — a page must stay well under the per-function read cap. Each
 * delete reads its row, one index range, against Convex's 4,096 a function: at 4,000 a page of
 * vacated rows was past the cap (with the function's start cost), so it is
 * {@link CELL_PRUNE_BATCH}'s size.
 */
export const MEMBERSHIP_PRUNE_BATCH = CELL_PRUNE_BATCH;

/**
 * Delete memberships a completed walk did not re-stamp — a purged, merged or delisted body, or a
 * bay that was removed. Same rule and same caveat as `pruneVacatedCells`: only after a complete walk.
 *
 * ⚠ **Paged, like `pruneVacatedCells`.** The join is one row per body — ~25,000 — and a single
 * `collect()` over it is the read-cap shape this repo has drawn three times. The action loops the
 * cursor; each page reads a bounded slice. Each page makes the `filter` tier's ownership check, as
 * `pruneVacatedCells` does: a newer walk stamps the memberships it sees with its own run id, which
 * this page would otherwise read as vacated and delete.
 */
export const pruneVacatedMemberships = internalMutation({
  args: { runId: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (
    ctx,
    { runId, cursor },
  ): Promise<{ pruned: number; cursor: string; isDone: boolean; superseded?: true }> => {
    const claim = await ctx.db
      .query('weatherCellSyncs')
      .withIndex('by_tier', (q) => q.eq('tier', 'filter'))
      .unique();
    if (claim && claim.runId !== runId) {
      return { pruned: 0, cursor: cursor ?? '', isDone: true, superseded: true };
    }
    const page = await ctx.db
      .query('bodyWeatherCells')
      .paginate({ numItems: MEMBERSHIP_PRUNE_BATCH, cursor });
    let pruned = 0;
    for (const row of page.page) {
      if (row.runId === runId) continue;
      await ctx.db.delete(row._id);
      pruned += 1;
    }
    return { pruned, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * A page of registered cells for a tier, ordered by key so a batched sweep resumes cleanly — bounded
 * by weight as well as rows (D258), so `isDone`, not a short page, says the tier is done.
 */
export const pageTierCells = internalQuery({
  args: { tier: literals(WEATHER_TIERS), afterKey: v.optional(v.string()), limit: v.number() },
  handler: async (
    ctx,
    { tier, afterKey, limit },
  ): Promise<{
    cells: { cellKey: string; lat: number; lng: number; elevationM?: number }[];
    isDone: boolean;
  }> => {
    const page = await ctx.db
      .query('weatherCells')
      .withIndex('by_tier_key', (ix) =>
        afterKey === undefined ? ix.eq('tier', tier) : ix.eq('tier', tier).gt('cellKey', afterKey),
      )
      .paginate({ cursor: null, numItems: limit, maximumBytesRead: PAGE_BYTES });
    return {
      cells: page.page.map((c) => ({
        cellKey: c.cellKey,
        lat: c.lat,
        lng: c.lng,
        ...(c.elevationM !== undefined ? { elevationM: c.elevationM } : {}),
      })),
      isDone: page.isDone,
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Writing days for a cell
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Fetch and store `pastDays` of history for one cell. Returns the number of days written, or `null`
 * when the fetch failed (so a caller can distinguish "nothing to store" from "could not ask").
 *
 * When `tier` is `browse` the raw hours are stored too — see {@link upsertWeatherHours}. The `filter`
 * sweep deliberately discards them: nothing corpus-wide asks an hourly question, and keeping them
 * would write ~3,000 rows a day for ever to serve a chart nobody opened.
 *
 * ⚠ **`hourlyDays` bounds the hourly write independently of the daily one, and the two really are
 * different questions.** D153's lazy backfill pulls the 92-day ceiling because a *daily* row is
 * cheap, permanent and exactly what a later climatology wants. An *hourly* row is ~24 records, is
 * never swept either, and serves one chart with a bounded window — so a first touch was writing 93
 * hourly documents (~2,200 hour records in a single mutation) to draw thirty days. Callers that know
 * how far the chart can pan pass that, and the rest keep everything they fetched.
 */
export async function ingestCellDays(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: WeatherCell,
  pastDays: number,
  options: { hourlyDays?: number } = {},
): Promise<number | null> {
  const res = await ingestCellDaysReported(ctx, tier, cell, pastDays, options);
  return res.days;
}

/**
 * **{@link ingestCellDays} with what it came to** (B01-8c), for the runs that report: the same
 * fetch and the same writes, in the same order, plus why a fetch failed, the weight it metered (×10)
 * and how long it took. `days` is `ingestCellDays`' answer exactly — `null` when the fetch failed.
 *
 * A write that throws still throws — it is marked ({@link isArchiveWriteFailure}) so a run can file
 * it under `writeFailed` rather than `other`, and is otherwise the error the write threw.
 */
export async function ingestCellDaysReported(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: WeatherCell,
  pastDays: number,
  options: { hourlyDays?: number; pacer?: OpenMeteoPacer; attempts?: number } = {},
): Promise<{
  days: number | null;
  failure?: { failure: FetchFailure; text: string };
  weighted: number;
  asks: number;
  fetchMs: number;
}> {
  const fetched = await fetchLocalHourly(ctx, cell, pastDays, options.pacer, options.attempts);
  const meta = { weighted: fetched.weighted, asks: fetched.asks, fetchMs: fetched.fetchMs };
  const batch = fetched.batch;
  if (batch === null) {
    return { days: null, ...(fetched.failure ? { failure: fetched.failure } : {}), ...meta };
  }
  try {
    return await writeFetched(ctx, tier, cell, batch, options.hourlyDays, meta);
  } catch (err) {
    // What was asked rides the throw, so the run counts the retry too (`tallyIngestThrow`).
    if (typeof err === 'object' && err !== null) Object.assign(err, { [ASKED]: meta });
    throw err;
  }
}

/** The key a thrown write carries its fetch's asks and weight under. */
const ASKED = Symbol('archiveAsked');

/** What a thrown write's fetch asked, when it says. */
function askedOf(err: unknown): { asks: number; weighted: number } | null {
  if (typeof err !== 'object' || err === null) return null;
  const meta = (err as { [ASKED]?: { asks: number; weighted: number } })[ASKED];
  return meta ?? null;
}

/** {@link ingestCellDaysReported}'s writes, for a fetch that came back with hours. */
async function writeFetched(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: WeatherCell,
  batch: LocalHourlyBatch,
  hourlyDays: number | undefined,
  meta: { weighted: number; asks: number; fetchMs: number },
): Promise<{ days: number; weighted: number; asks: number; fetchMs: number }> {
  const days = summarizeWeatherDays(batch.hours);
  if (days.length === 0) return { days: 0, ...meta };
  await asArchiveWrite(() =>
    ctx.runMutation(internal.weatherArchive.upsertWeatherDays, {
      cellKey: cell.key,
      tier,
      source: 'forecast',
      fetchedAt: Date.now(),
      ...(batch.utcOffsetSeconds === null ? {} : { utcOffsetSeconds: batch.utcOffsetSeconds }),
      ...(batch.timeZone === null ? {} : { timeZone: batch.timeZone }),
      days: days.map((d) => ({ dayMs: d.dayMs, localDate: d.localDate, ...storableDay(d) })),
    }),
  );
  if (tier === 'browse') {
    const grouped = groupHoursByDay(batch.hours);
    // Newest-first trim, +1 for the forecast day the request always carries: the chart reads
    // backwards from today, so if anything has to be dropped it is the far end of the window.
    const hourly =
      hourlyDays === undefined ? grouped : grouped.slice(-Math.max(1, Math.ceil(hourlyDays) + 1));
    await asArchiveWrite(() =>
      ctx.runMutation(internal.weatherArchive.upsertWeatherHours, {
        cellKey: cell.key,
        fetchedAt: Date.now(),
        days: hourly,
      }),
    );
  }
  return { days: days.length, ...meta };
}

const ARCHIVE_WRITE_FAILED = Symbol.for('weatherArchive.writeFailed');

/** Run an archive write; what it throws is rethrown as it was, marked as a write's failure. */
async function asArchiveWrite<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (err !== null && typeof err === 'object') {
      (err as Record<symbol, unknown>)[ARCHIVE_WRITE_FAILED] = true;
    }
    throw err;
  }
}

/** Whether `err` was thrown by an archive write ({@link asArchiveWrite}). */
export function isArchiveWriteFailure(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    (err as Record<symbol, unknown>)[ARCHIVE_WRITE_FAILED] === true
  );
}

/** A cell's throw, as a run files it: a write's is `writeFailed`, anything else core's rule. */
function causedThrow(err: unknown): CausedFailure {
  return isArchiveWriteFailure(err)
    ? { cause: 'writeFailed', text: sampleTextOf(thrownText(err)) }
    : causedFetchFailure({ error: err }, thrownText(err));
}

/**
 * Bumped whenever `storableHour` starts persisting a **new field**.
 *
 * ⚠ **Without this, adding an hourly measure is silently a no-op on every cell anyone has already
 * opened.** The panel's top-up only refetches when it is short of *rows*, so a cell holding thirty
 * complete hourly rows is considered satisfied for ever — and a row written last week simply lacks
 * whatever field was added this week. Nothing errors; the feature just never appears, and only on the
 * popular lakes, which are the last place anyone would look for it.
 *
 * This is the second time that shape has come up in this workstream (the first was hourly rows
 * missing entirely), so it is fixed at the root rather than by hand: a row stamped with an older
 * version counts as stale, and the next drawer-open rewrites it from a fetch it was going to make
 * anyway. **Adding a field to `storableHour` without bumping this is the bug.**
 *
 * - 1: the original set (temperature, precipitation, rain, snow, depth, wind speed, shortwave, code)
 * - 2: `windDirectionDeg`, for the scrub readout's compass bearing
 */
export const HOURLY_ROW_VERSION = 2;

/** The hourly fields `weatherHours` stores, dropped to exactly what the timeline draws. */
function storableHour(h: LocalHourlyWeather): Record<string, number> {
  const out: Record<string, number> = { localHour: h.localHour, temperatureC: h.temperatureC };
  const put = (k: string, val: number | undefined) => {
    if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
  };
  put('precipitationMm', h.precipitationMm);
  put('rainMm', h.rainMm);
  put('snowfallCm', h.snowfallCm);
  put('snowDepthM', h.snowDepthM);
  put('windSpeedKph', h.windSpeedKph);
  put('windDirectionDeg', h.windDirectionDeg);
  put('shortwaveWm2', h.shortwaveWm2);
  put('weatherCode', h.weatherCode);
  return out;
}

/**
 * The offset a specific stored date was on, preferring the zone over the response's single number.
 *
 * Returns a spreadable fragment so a caller can stay a one-liner: `{}` would drop the field, which is
 * wrong — an absent offset is a different thing from a fallback one.
 */
function zoneOffsetFor(
  dayMs: number,
  timeZone: string,
  responseOffset: number | undefined,
): { utcOffsetSeconds: number } | Record<string, never> {
  const exact = utcOffsetSecondsInZone(dayMs, timeZone);
  if (exact !== null) return { utcOffsetSeconds: exact };
  return responseOffset === undefined ? {} : { utcOffsetSeconds: responseOffset };
}

/**
 * Bucket a run of local-stamped hours into one payload per local calendar day.
 *
 * ⚠ **Groups on the hour's own `localDate` string**, never by dividing a timestamp. That is the same
 * rule the day reducer follows and for the same reason: a response carries one `utc_offset_seconds`
 * for its whole span, and both DST transitions fall inside a skating season, so arithmetic on a
 * shifted timestamp misfiles an hour on either side of the change.
 */
function groupHoursByDay(
  hours: readonly LocalHourlyWeather[],
): { dayMs: number; localDate: string; hours: Record<string, number>[] }[] {
  const byDate = new Map<
    string,
    { dayMs: number; localDate: string; hours: Record<string, number>[] }
  >();
  for (const h of hours) {
    const dayMs = localDateToDayMs(h.localDate);
    if (dayMs === null) continue; // a misfiled day is worse than a missing one
    let entry = byDate.get(h.localDate);
    if (!entry) {
      entry = { dayMs, localDate: h.localDate, hours: [] };
      byDate.set(h.localDate, entry);
    }
    entry.hours.push(storableHour(h));
  }
  return [...byDate.values()].sort((a, b) => a.dayMs - b.dayMs);
}

/**
 * Upsert a cell's hourly rows — **idempotent on `(cellKey, dayMs)`**, like its daily twin.
 *
 * The idempotence matters for the same reason it does there: today's row is partial when written and
 * is rewritten tomorrow, and the panel's top-up re-requests days it already holds. A whole day is
 * *replaced* rather than merged, because a re-fetch of a past day returns the same hours plus any
 * that were missing, and merging two versions of an hour has no defined winner.
 */
export const upsertWeatherHours = internalMutation({
  args: {
    cellKey: v.string(),
    fetchedAt: v.number(),
    days: v.array(
      v.object({
        dayMs: v.number(),
        localDate: v.string(),
        hours: v.array(v.record(v.string(), v.number())),
      }),
    ),
  },
  handler: async (ctx, a) => {
    for (const day of a.days) {
      const doc = {
        cellKey: a.cellKey,
        dayMs: day.dayMs,
        localDate: day.localDate,
        version: HOURLY_ROW_VERSION,
        // Cast because the record validator above accepts the loose shape `storableHour` produces;
        // the table's own validator is what actually pins the field names, and it runs on write.
        hours: day.hours as unknown as { localHour: number; temperatureC: number }[],
        fetchedAt: a.fetchedAt,
      };
      const existing = await ctx.db
        .query('weatherHours')
        .withIndex('by_cell_day', (q) => q.eq('cellKey', a.cellKey).eq('dayMs', day.dayMs))
        .first();
      if (existing) await ctx.db.patch(existing._id, doc);
      else await ctx.db.insert('weatherHours', doc);
    }
  },
});

/**
 * Which of these days the cell holds hourly rows for.
 *
 * ⚠ **The query that stops a silent permanent blank.** `getWeatherDaysForBody` only refetches when
 * it is short of *daily* rows, so every cell someone had already opened before this workstream —
 * which is every popular lake — would have satisfied that test for ever and never once written an
 * hourly row. The chart would have been empty exactly where the app is most used, with no error
 * anywhere. The panel's top-up now asks this too.
 *
 * With `settled`, a day up to its `dayMs` counts only if its hours that are over by then were over when they
 * were fetched: a row written in the morning holds the afternoon as it was forecast, until something writes it
 * again.
 */
export const listCellHourDayKeys = internalQuery({
  args: {
    cellKey: v.string(),
    fromMs: v.number(),
    toMs: v.number(),
    settled: v.optional(v.object({ byMs: v.number(), dayMs: v.number(), lng: v.number() })),
  },
  handler: async (ctx, { cellKey, fromMs, toMs, settled }) => {
    const rows = await ctx.db
      .query('weatherHours')
      .withIndex('by_cell_day', (q) =>
        q.eq('cellKey', cellKey).gte('dayMs', fromMs).lte('dayMs', toMs),
      )
      .collect();
    // Only days that actually carry hours AND were written by the current writer. An empty array
    // would satisfy a presence test while drawing nothing; an out-of-date row satisfies it while
    // missing whatever field was added since. Both are the same failure at different depths.
    return rows
      .filter((r) => r.hours.length > 0 && (r.version ?? 1) >= HOURLY_ROW_VERSION)
      .filter(
        (r) =>
          settled === undefined ||
          r.dayMs > settled.dayMs ||
          hoursWereOver(r, settled.byMs, settled.lng),
      )
      .map((r) => r.dayMs);
  },
});

/** A cell's hourly rows over a day range, ascending — the timeline's read. */
export const readCellHourRange = internalQuery({
  args: { cellKey: v.string(), fromMs: v.number(), toMs: v.number() },
  handler: async (ctx, { cellKey, fromMs, toMs }) => {
    const rows = await ctx.db
      .query('weatherHours')
      .withIndex('by_cell_day', (q) =>
        q.eq('cellKey', cellKey).gte('dayMs', fromMs).lte('dayMs', toMs),
      )
      .collect();
    return rows
      .sort((a, b) => a.dayMs - b.dayMs)
      .map((r) => ({ dayMs: r.dayMs, localDate: r.localDate, hours: r.hours }));
  },
});

/**
 * The Tier-B sweep: append recent days for every registered `filter` cell, one batch at a time,
 * rescheduling itself until the tier is done.
 *
 * ⚠ **Batched because neither a Convex action's time limit nor Open-Meteo's daily budget survives
 * 3,043 sequential fetches in one call.** The batch-and-reschedule shape is A06d's `backfillCells`
 * pattern (24,961 bodies in 84 batches) rather than a new invention.
 *
 * ⚠ **Season-gated by its caller, not here (D161).** The cheap 25-site checker decides when a season
 * is open and starts this; running it year-round would spend ~43% of the annual free-tier budget
 * mostly in July, asking frozen-lake questions about warm water. This function does what it is told.
 */
export const refreshTierDays = internalAction({
  args: {
    tier: literals(WEATHER_TIERS),
    afterKey: v.optional(v.string()),
    pastDays: v.optional(v.number()),
    /**
     * The cold-start rule (Ma40), carried batch to batch with the weighted calls (real) the run has
     * spent on cold cells so far. Absent (an operator's call), every cell is asked `pastDays`.
     */
    cold: v.optional(v.object({ spent: v.number() })),
    /** The run this batch reports to (D349, B01-8c); absent for an operator's unrecorded call. */
    cronRun: v.optional(cronRunArg),
  },
  handler: async (
    ctx,
    { tier, afterKey, pastDays, cold, cronRun },
  ): Promise<{ done: boolean; cells: number }> => {
    // Not past a deployment that doesn't write shared data (B07 §2.3): the run ends in plain words.
    if (await chainStopsHere(ctx, 'append daily weather archive', cronRun?.runId)) {
      return { done: true, cells: 0 };
    }
    const batchStartedAt = Date.now();
    const { cells, isDone: tierDone } = await ctx.runQuery(internal.weatherArchive.pageTierCells, {
      tier,
      ...(afterKey === undefined ? {} : { afterKey }),
      limit: CELL_BATCH_SIZE,
    });
    const tally = new StepTally();
    if (cells.length === 0) {
      if (cronRun) await endAppendStep(ctx, cronRun, tally, 'cell', false);
      return { done: true, cells: 0 };
    }

    const days = pastDays ?? APPEND_PAST_DAYS;
    // **The cold cells** (Ma40): with `cold`, a cell holding no row in the cold window is asked a
    // cold reach while the run's cold budget lasts, and is left unasked past it — tomorrow's run
    // asks it first, reaching back as far, so the wait loses it no day.
    const today = todayKey(batchStartedAt);
    const plan =
      cold === undefined
        ? null
        : await ctx.runQuery(internal.weatherArchive.coldPlanOf, {
            tier,
            cellKeys: cells.map((c) => c.cellKey),
            sinceMs: today - MAX_COLD_PAST_DAYS * DAY_MS,
          });
    const coldSet = new Set(plan?.cold ?? []);
    const coldDays = coldReachDays(today, plan?.oldestDayMs ?? null, SEASON_OPEN_PAST_DAYS);
    const coldWeight = archiveWeight(coldDays) / 10;
    let coldSpent = cold?.spent ?? 0;

    let lastKey = afterKey;
    // The batch's pacer (D355): waits after a 429, and stops the run's asking when waiting won't
    // help — the batch ends there, and nothing more is scheduled. Never refused, it never waits.
    const pacer = new OpenMeteoPacer();
    let handled = 0;
    for (const cell of cells) {
      if (pacer.stopped) break;
      // A batch that has run its budget ends where it got to; the next goes on from there (Ma35).
      if (handled > 0 && Date.now() - batchStartedAt >= APPEND_BATCH_BUDGET_MS) break;
      lastKey = cell.cellKey;
      handled++;
      let cellDays = days;
      const isCold = coldSet.has(cell.cellKey);
      if (isCold) {
        if (!coldFits(coldSpent, coldWeight)) {
          // Not asked today: nothing is written, so tomorrow it is still cold, and asked first. Its
          // digest is rebuilt all the same — from no complete day it is cleared, never left
          // describing last season's chain while the cell waits.
          tally.add('coldDeferred');
          if (tier === 'filter' && !(await rebuildDigestFor(ctx, cell))) tally.add('digestFailed');
          continue;
        }
        cellDays = coldDays;
        tally.add('coldCells');
      }
      // A cold cell's retry is asked only while the budget holds it too: the budget is what was
      // asked, retries included (Ma40).
      const attempts = isCold && !coldFits(coldSpent, 2 * coldWeight) ? 1 : ARCHIVE_FETCH_ATTEMPTS;
      // Per-cell isolation: one cell's transport failure must not abandon the rest of the batch, and
      // the gap sweep will come back for whatever this missed.
      let asked = isCold ? coldWeight * 10 : 0;
      try {
        const res = await ingestCellDaysReported(
          ctx,
          tier,
          { key: cell.cellKey, ...cell },
          cellDays,
          { pacer, attempts },
        );
        asked = res.weighted;
        tallyIngest(tally, cell.cellKey, res);
      } catch (err) {
        console.warn(`weatherArchive: cell ${cell.cellKey} failed`, err);
        asked = askedOf(err)?.weighted ?? asked;
        tallyIngestThrow(tally, cell.cellKey, cellDays, err);
      }
      // The cold budget is charged what the cell actually asked (×10 → real), a retry included.
      if (isCold) coldSpent += asked / 10;
      // The discovery digest follows the rows it summarizes (Workstream 5). Rebuilt even when the
      // fetch failed: the cell's newest complete day has still moved on, and a digest that keeps
      // describing a chain as of last week is a stale match rather than an honest gap.
      if (tier === 'filter' && !(await rebuildDigestFor(ctx, cell))) tally.add('digestFailed');
    }
    // Cells left for tomorrow's cold budget were not asked: not counted among the batch's cells.
    tally.add('cells', handled - (tally.counts.coldDeferred ?? 0));
    pacerStopLine(tally, pacer, 'cells');
    coldLine(tally, coldDays);

    const next = !pacer.stopped && lastKey !== undefined && (!tierDone || handled < cells.length);
    const so = cronRun ? await endAppendStep(ctx, cronRun, tally, 'cell', next) : undefined;
    if (next) {
      // **Paced** (Ma47): the next batch starts no sooner than this one's weight at the append's
      // hourly rate after this one began, so no hour of the run asks past it.
      const pause = appendPauseMs(batchStartedAt, (tally.counts.weighted ?? 0) / 10, Date.now());
      await ctx.scheduler.runAfter(pause, internal.weatherArchive.refreshTierDays, {
        tier,
        afterKey: lastKey,
        ...(pastDays === undefined ? {} : { pastDays }),
        ...(cold === undefined ? {} : { cold: { spent: coldSpent } }),
        ...(cronRun && so ? { cronRun: nextCronRun(cronRun, so) } : {}),
      });
      return { done: false, cells: handled };
    }
    // The cells this batch reached: a stopped pacer leaves the rest of the page unasked.
    return { done: true, cells: handled };
  },
});

/**
 * The batch's line about its cold cells (Ma40), when it had any: how many were asked their cold
 * reach and how many wait for tomorrow's run, which loses them no day.
 */
function coldLine(tally: StepTally, coldDays: number): void {
  const asked = tally.counts.coldCells ?? 0;
  const waiting = tally.counts.coldDeferred ?? 0;
  if (asked === 0 && waiting === 0) return;
  const what = (n: number) => `${fmt(n)} ${n === 1 ? 'cell' : 'cells'}`;
  tally.line(
    'line',
    waiting === 0
      ? `${what(asked)} new to the archive, each asked ${coldDays} days back`
      : `${what(asked)} new to the archive, each asked ${coldDays} days back; ${what(waiting)} past today's budget for new cells wait for tomorrow's run, which reaches back as far`,
  );
}

/**
 * **Which of a batch's cells start cold** (Ma40): those holding no row (a real day or a recorded
 * gap) on or after `sinceMs` — one `by_cell_day` probe each, a page's worth — and the oldest day the
 * tier holds on or after it, which a cold cell's reach goes back to (core's `coldReachDays`).
 */
export const coldPlanOf = internalQuery({
  args: { tier: literals(WEATHER_TIERS), cellKeys: v.array(v.string()), sinceMs: v.number() },
  handler: async (
    ctx,
    { tier, cellKeys, sinceMs },
  ): Promise<{ cold: string[]; oldestDayMs: number | null }> => {
    const cold: string[] = [];
    for (const cellKey of cellKeys) {
      const row = await ctx.db
        .query('weatherDays')
        .withIndex('by_cell_day', (q) => q.eq('cellKey', cellKey).gte('dayMs', sinceMs))
        .first();
      if (row === null) cold.push(cellKey);
    }
    const oldest = await ctx.db
      .query('weatherDays')
      .withIndex('by_tier_day', (q) => q.eq('tier', tier).gte('dayMs', sinceMs))
      .first();
    return { cold, oldestDayMs: oldest?.dayMs ?? null };
  },
});

/**
 * The line a batch writes when its pacer stopped the run (D355): why, and that what it didn't reach
 * waits for the next run (the gap repair comes back for an append's cells). Nothing when it didn't.
 */
function pacerStopLine(tally: StepTally, pacer: OpenMeteoPacer, unit: 'cells' | 'bays'): void {
  const why = pacer.stop;
  if (why === null) return;
  tally.line(
    'warn',
    `Stopped asking Open-Meteo (${why.text}). The ${unit} after this one wait for the next run.`,
  );
}

/** One cell's ingest, tallied for its run: stored (and its days) or failed (and why), and its cost. */
function tallyIngest(
  tally: StepTally,
  cellKey: string,
  res: Awaited<ReturnType<typeof ingestCellDaysReported>>,
): void {
  // A request never sent (a misconfigured route) weighs nothing and is no call (D355); a retry is
  // a second call (Ma35).
  tally.add('calls', res.asks);
  tally.add('weighted', res.weighted);
  tally.add('fetchMs', res.fetchMs);
  tally.max('fetchMsMax', res.fetchMs);
  if (res.days === null) {
    tally.add('cellsFailed');
    tally.fail(
      res.failure
        ? causedFetchFailure(res.failure.failure, res.failure.text)
        : { cause: 'other', text: 'no answer' },
      cellKey,
    );
    return;
  }
  tally.add('cellsStored');
  tally.add('daysWritten', res.days);
}

/**
 * A cell whose ingest threw: its requests were asked (and metered) before the write that threw — as
 * many as the throw says (a retry is two), else one.
 */
function tallyIngestThrow(tally: StepTally, cellKey: string, pastDays: number, err: unknown): void {
  const asked = askedOf(err);
  tally.add('calls', asked?.asks ?? 1);
  tally.add('weighted', asked?.weighted ?? archiveWeight(pastDays));
  tally.add('cellsFailed');
  tally.fail(causedThrow(err), cellKey);
}

/** One archive request's weight for `pastDays` (plus today), ×10 — what `fetchLocalHourly` meters. */
function archiveWeight(pastDays: number): number {
  const days = Math.min(MAX_PAST_DAYS, Math.max(1, pastDays));
  return Math.round(openMeteoCallWeight(HOURLY_VARS.length, days + 1) * 10);
}

/**
 * An append batch's end, for its run: the totals so far (returned, for the next batch), a progress
 * line every tenth step, one line per cause, the end line on the last batch; then the step itself —
 * opening the next batch's branch when there is one, closing this one unless it is the head's.
 */
async function endAppendStep(
  ctx: ActionCtx,
  run: CronRunArg,
  tally: StepTally,
  noun: 'cell' | 'bay',
  next: boolean,
): Promise<Record<string, number>> {
  const so = addCounts(run.so, {
    cells: tally.counts.cells ?? 0,
    stored: tally.counts.cellsStored ?? 0,
    failed: tally.counts.cellsFailed ?? 0,
  });
  const plural = `${noun}s`;
  if (run.step % 10 === 0 && next) {
    tally.line(
      'line',
      `Step ${run.step} · ${fmt(so.cells ?? 0)} ${plural} so far, ${fmt(so.stored ?? 0)} stored, ${fmt(so.failed ?? 0)} failed`,
    );
  }
  tally.causeLines(noun);
  if (!next) {
    tally.line(
      'stage',
      `Done in ${run.step} ${run.step === 1 ? 'step' : 'steps'} · ${fmt(so.stored ?? 0)} of ${fmt(so.cells ?? 0)} ${plural} stored, ${fmt(so.failed ?? 0)} failed`,
    );
  }
  await endBatch(ctx, run, tally, next ? 1 : 0);
  return so;
}

// ─── The partial-day repair's bound (fork 2 (b), the founder 2026-11-28; the governor's budget) ──

/**
 * **The most the gap repair spends on partial past days in one run**, in weighted Open-Meteo calls,
 * over both tiers.
 *
 * Sized from the meter's own numbers against Open-Meteo's 10,000 a day (free) and D158's 7,000 (the
 * paid-plan trigger): an in-season day already spends ~3,650 on the filter append (3,043 cells ×
 * 1.2), ~150 on the bays, a few dozen on hazard decay and the season watch, and the app's own reads
 * (drawer opens, ~1.2 each, ~8.4 for a first touch's 92 days) on top — about 4,000–5,000 before the
 * repair. 2,000 more keeps a normal day under D158's 7,000 and ~3,000 clear of the free 10,000; and
 * {@link PARTIAL_REPAIR_DAY_CEILING} shrinks it further on a day that has already spent more (a cold
 * start's ~7,300). Steady state needs ~36 (1 % of cells failing an append, ~1.2 each), so the bound
 * only ever bites on the catch-up after a deploy or an outage (worst case ~11,000 over the filter
 * tier): that drains over ~6 days, oldest days first, since the oldest are the ones about to leave the
 * 30-day window.
 */
export const PARTIAL_REPAIR_BUDGET = 2_000;
/**
 * The day's meter the partial-day repair never spends past: core's `OPEN_METEO_REPAIR_LINE`, D158's
 * paid-plan trigger (the Open-Meteo ceiling, `OPEN_METEO_PAID_TRIGGER_PER_DAY`) less the headroom
 * B07-2 leaves for people's own weather, which is refused at the ceiling. A run's budget is `min(PARTIAL_REPAIR_BUDGET, max(0, ceiling − today's weighted calls so far))`, read
 * once per tier as its walk starts — so on a day the appends already spent heavily it spends less, or
 * nothing.
 */
export const PARTIAL_REPAIR_DAY_CEILING = OPEN_METEO_REPAIR_LINE;
/**
 * The `browse` tier's share of a run's budget; `filter` takes the rest. The two tiers' walks run at
 * once and can't share one counter, so each gets its own: browse cells hold rows only where a person
 * opened a lake, so its share is small.
 */
export const PARTIAL_REPAIR_BROWSE_SHARE = 0.2;

/** One cell holding partial past days and no holes, awaiting its one refetch of the run. */
const partialCandidate = v.object({
  cellKey: v.string(),
  lat: v.number(),
  lng: v.number(),
  elevationM: v.optional(v.number()),
  /** Its refetchable partial days (`listCellDayKeys.partial`), oldest first. */
  days: v.array(v.number()),
});
type PartialCandidate = ObjectType<(typeof partialCandidate)['fields']>;

/** A tier's partial-day repair as its walk carries it. */
const partialRepairArg = v.object({
  /** What is left of this tier's budget this run, in weighted calls ×10. */
  budget: v.number(),
  /** The cells to refetch once the walk ends, oldest partial day first; at most what `budget` buys. */
  queue: v.array(partialCandidate),
});
type PartialRepair = { budget: number; queue: PartialCandidate[] };

/** The weighted Open-Meteo calls metered so far today (UTC), from the meter's one row. */
export const openMeteoWeightedToday = internalQuery({
  args: { nowMs: v.number() },
  handler: async (ctx, { nowMs }): Promise<number> => {
    const dayMs = apiCallDayMs(nowMs);
    const row = await ctx.db
      .query('externalApiCalls')
      .withIndex('by_provider_day', (q) => q.eq('provider', OPEN_METEO_PROVIDER).eq('dayMs', dayMs))
      .first();
    return row?.weightedCalls ?? 0;
  },
});

/**
 * What is left of a tier's partial-day budget, re-read against the day's meter now: never more than
 * it was, and never more than the tier's share of the headroom under the ceiling the meter leaves
 * ({@link partialBudgetFor}). Hole repairs are never budgeted, but what they (and every other caller)
 * spent today is on the meter, so the optional partial work is what gives way. A spent budget reads
 * nothing.
 */
async function recheckPartialBudget(
  ctx: ActionCtx,
  tier: WeatherTier,
  budget: number,
  nowMs: number,
): Promise<number> {
  if (budget <= 0) return 0;
  const weightedToday = await ctx.runQuery(internal.weatherArchive.openMeteoWeightedToday, {
    nowMs,
  });
  return Math.min(budget, partialBudgetFor(tier, weightedToday));
}

/** A tier's partial-day budget for a run starting now, ×10 (see {@link PARTIAL_REPAIR_BUDGET}). */
export function partialBudgetFor(tier: WeatherTier, weightedToday: number): number {
  const run = Math.min(
    PARTIAL_REPAIR_BUDGET,
    Math.max(0, PARTIAL_REPAIR_DAY_CEILING - weightedToday),
  );
  const share = tier === 'browse' ? PARTIAL_REPAIR_BROWSE_SHARE : 1 - PARTIAL_REPAIR_BROWSE_SHARE;
  return Math.floor(run * share * 10);
}

/** The `past_days` a refetch reaching back to `oldestMs` asks for (the ladder's step 1 span). */
function repairSpanDays(oldestMs: number, toMs: number): number {
  return Math.ceil((toMs - oldestMs) / DAY_MS) + 2;
}

/** Oldest partial day first, then by key: the order a run spends its budget in. */
function byOldestPartial(a: PartialCandidate, b: PartialCandidate): number {
  return (a.days[0] ?? 0) - (b.days[0] ?? 0) || (a.cellKey < b.cellKey ? -1 : 1);
}

/**
 * The queue's longest oldest-first prefix the budget buys, each refetch at its own weight (the span
 * its oldest partial day sets): what a run would refetch if the walk ended now. The rest is deferred.
 */
function admitQueue(
  queue: readonly PartialCandidate[],
  budget: number,
  toMs: number,
): { admitted: PartialCandidate[]; deferred: PartialCandidate[] } {
  const sorted = [...queue].sort(byOldestPartial);
  let left = budget;
  let n = 0;
  for (const candidate of sorted) {
    const w = archiveWeight(repairSpanDays(candidate.days[0] ?? toMs, toMs));
    if (w > left) break;
    left -= w;
    n++;
  }
  return { admitted: sorted.slice(0, n), deferred: sorted.slice(n) };
}

/**
 * Cut the queue, as each walk batch ends, to what the budget could still buy ({@link admitQueue}):
 * the budget only shrinks as the walk goes on, so a cell cut here could never be refetched this run,
 * and the queue the walk carries in every batch's arguments stays as small as the refetches it can
 * pay for. The rest is deferred to the next run and counted.
 */
function trimQueue(state: PartialRepair, tally: StepTally, toMs: number): void {
  const { admitted, deferred } = admitQueue(state.queue, state.budget, toMs);
  for (const dropped of deferred) tally.add('partialDeferred', dropped.days.length);
  state.queue = admitted;
}

/**
 * The pause between two batches of partial-day refetches, **sized for both tiers at once**: the
 * filter and browse repairs run side by side against one Open-Meteo quota (600 weighted calls a
 * minute). A batch is {@link CELL_BATCH_SIZE} requests of up to 3.6 weighted calls each (a refetch
 * reaching back the whole {@link GAP_SWEEP_DAYS}), asked back to back, so ~144 at most. A tier's next
 * batch starts at least this long after its last one ended, so any minute sees requests from at most
 * `⌊60 s ÷ pause⌋ + 1` of its batches: at 40 s, two — ≤ 288 a tier, ≤ 576 for both, under 600 even
 * when the provider answers instantly. (The walks' hole repairs are unpaced, as they always were:
 * Ma276. The appends are paced on their own clock, `appendPauseMs`, Ma47.)
 */
export const PARTIAL_REFETCH_PAUSE_MS = 40_000;

/** The most weighted calls (×10) one partial-day refetch can cost: the whole sweep window back. */
export function maxPartialRefetchWeight(): number {
  return archiveWeight(repairSpanDays(0, (GAP_SWEEP_DAYS - 1) * DAY_MS));
}

/** The gap repair's counts a tier's end line reads, carried as the branch's totals so far. */
const GAP_TOTALS = [
  'cellsChecked',
  'holes',
  'filled',
  'borrowed',
  'stillMissing',
  'partialDays',
  'partialFilled',
  'partialStill',
  'partialDeferred',
  'partialLeft',
] as const;

/**
 * A gap-repair step's end, for its run (as {@link endAppendStep}): the totals so far, one line per
 * cause, the tier's end line on its last step, then the step.
 */
async function endGapStep(
  ctx: ActionCtx,
  run: CronRunArg,
  tier: WeatherTier,
  tally: StepTally,
  next: boolean,
): Promise<Record<string, number>> {
  const step: Record<string, number> = {};
  for (const k of GAP_TOTALS) step[k] = tally.counts[k] ?? 0;
  const so = addCounts(run.so, step);
  tally.causeLines('cell');
  if (!next) {
    const n = (k: (typeof GAP_TOTALS)[number]) => fmt(so[k] ?? 0);
    tally.line(
      'stage',
      `${tier === 'filter' ? 'Filter' : 'Browse'}: ${n('cellsChecked')} cells checked · ${n('holes')} days not recorded, ${n('filled')} fetched, ${n('borrowed')} borrowed, ${n('stillMissing')} still not recorded · ${n('partialDays')} partial days, ${n('partialFilled')} completed, ${n('partialStill')} still partial, ${n('partialDeferred')} left for the next run, ${n('partialLeft')} left as they are`,
    );
  }
  await endBatch(ctx, run, tally, next ? 1 : 0);
  return so;
}

/**
 * Find and repair holes in what we hold (D161's ladder) — and, since B01-8c (fork 2 (b)), the
 * **partial past days**: a day the archive holds fewer than 23 hours of, which a reader treats as
 * unknown and which nothing else would ever complete.
 *
 * Runs over one tier's cells in batches, looking only inside `GAP_SWEEP_DAYS` so step 1 — refetch
 * from the forecast endpoint — can always serve. **A cell with no rows at all is skipped, not
 * backfilled**: an untouched cell has no gap, it has never been asked about, and treating absence as
 * a hole would turn the sweep into a corpus-wide backfill nobody requested.
 *
 * **The partial days, bounded** (`PARTIAL_REPAIR_BUDGET`): still **one request per cell per run**.
 * A cell with holes makes the request it always made, from its oldest hole, which completes every
 * partial day on or after that hole for nothing; it reaches back for an older partial day only while
 * the tier's budget pays the difference (else that day waits for the next run). A cell with partial
 * days and no holes is queued, and once the walk has seen every cell the queue is refetched oldest
 * partial day first while the budget lasts (`refetchPartialDays`), the rest deferred to the next run.
 * A partial day is **never written `missing`** and **never borrowed** (its hours are data, and the
 * parent's day may be partial too); one a refetch of the finished day still leaves short is left as
 * it is (`listCellDayKeys.partialLeft`), so no day is refetched for ever.
 */
export const sweepWeatherDayGaps = internalAction({
  args: {
    tier: literals(WEATHER_TIERS),
    afterKey: v.optional(v.string()),
    /** The run this batch reports to (D349, B01-8c); absent for an operator's unrecorded call. */
    cronRun: v.optional(cronRunArg),
    /** The partial-day repair's budget and queue, carried by the walk (absent: the first batch). */
    partial: v.optional(partialRepairArg),
  },
  handler: async (
    ctx,
    { tier, afterKey, cronRun, partial },
  ): Promise<{ done: boolean; repaired: number }> => {
    if (await chainStopsHere(ctx, 'repair weather archive gaps', cronRun?.runId)) {
      return { done: true, repaired: 0 };
    }
    const now = Date.now();
    const today = todayKey(now);
    // Yesterday is the newest day worth judging: today's row is legitimately partial until tomorrow.
    const toMs = today - DAY_MS;
    const fromMs = toMs - (GAP_SWEEP_DAYS - 1) * DAY_MS;
    const tally = new StepTally();
    // The budget is set as the walk starts, and only ever shrinks: each later batch re-reads the
    // day's meter (`recheckPartialBudget`), so the hole repairs and everything else spending today
    // narrow it. A walk from before B01-8c carries none and spends nothing on partial days.
    const state: PartialRepair = partial
      ? {
          budget: await recheckPartialBudget(ctx, tier, partial.budget, now),
          queue: [...partial.queue],
        }
      : {
          budget:
            afterKey === undefined
              ? partialBudgetFor(
                  tier,
                  await ctx.runQuery(internal.weatherArchive.openMeteoWeightedToday, {
                    nowMs: now,
                  }),
                )
              : 0,
          queue: [],
        };

    const { cells, isDone: tierDone } = await ctx.runQuery(internal.weatherArchive.pageTierCells, {
      tier,
      ...(afterKey === undefined ? {} : { afterKey }),
      limit: CELL_BATCH_SIZE,
    });

    let repaired = 0;
    let lastKey = afterKey;
    // The batch's pacer (D355), as in the appends.
    const pacer = new OpenMeteoPacer();
    if (cells.length > 0) {
      const { keys: failingKeys }: { keys: string[] } = await ctx.runQuery(
        internal.recurringJobs.failingKeys,
        { job: 'weatherGaps' },
      );
      const wasFailing = new Set(failingKeys);
      const failed: { key: string; errorClass: string }[] = [];
      const recovered: string[] = [];
      let checked = 0;
      for (const cell of cells) {
        // A stopped pacer ends the walk here (D355): nothing more is asked or scheduled.
        if (pacer.stopped) break;
        lastKey = cell.cellKey;
        checked++;
        const key = `${tier}:${cell.cellKey}`;
        // **One cell that throws no longer ends the walk** (D258): it used to stop the batch, and
        // the next day's sweep started over and died at the same cell. Now it is recorded and the
        // walk goes on; the next daily run is its retry. A gap left unrepaired is a day the record
        // says nothing about, never a day it calls clear.
        try {
          const res = await asItem(key, () =>
            repairCellGaps(ctx, tier, cell, fromMs, toMs, now, state, tally, pacer),
          );
          repaired += res.repaired;
          if (res.candidate) state.queue.push(res.candidate);
          if (wasFailing.has(key)) recovered.push(key);
        } catch (err) {
          // `asItem` has logged it; only its class is kept here.
          const errorClass = errorClassOf(err);
          failed.push({ key, errorClass });
          tally.fail(causedFetchFailure({ error: err }, errorClass), key);
        }
      }
      tally.add('cellsChecked', checked);
      if (failed.length > 0 || recovered.length > 0) {
        await ctx.runMutation(internal.recurringJobs.settle, {
          job: 'weatherGaps',
          failed,
          succeeded: recovered,
        });
      }
      trimQueue(state, tally, toMs);
    }

    if (pacer.stopped) {
      // The walk ends here, its queued partial days with it: the next daily run starts over.
      for (const d of state.queue) tally.add('partialDeferred', d.days.length);
      pacerStopLine(tally, pacer, 'cells');
      if (cronRun) await endGapStep(ctx, cronRun, tier, tally, false);
      return { done: true, repaired };
    }

    if (!tierDone && lastKey !== undefined && cells.length > 0) {
      const so = cronRun ? await endGapStep(ctx, cronRun, tier, tally, true) : undefined;
      await ctx.scheduler.runAfter(0, internal.weatherArchive.sweepWeatherDayGaps, {
        tier,
        afterKey: lastKey,
        partial: state,
        ...(cronRun && so ? { cronRun: nextCronRun(cronRun, so) } : {}),
      });
      return { done: false, repaired };
    }

    // The walk is done: the queued partial days, oldest first, while the budget lasts.
    const { admitted, deferred } = admitQueue(state.queue, state.budget, toMs);
    for (const d of deferred) tally.add('partialDeferred', d.days.length);
    const next = admitted.length > 0;
    const so = cronRun ? await endGapStep(ctx, cronRun, tier, tally, next) : undefined;
    if (next) {
      await ctx.scheduler.runAfter(0, internal.weatherArchive.refetchPartialDays, {
        tier,
        cells: admitted,
        ...(cronRun && so ? { cronRun: nextCronRun(cronRun, so) } : {}),
      });
    }
    return { done: true, repaired };
  },
});

/**
 * **The partial-day refetches a gap-repair walk queued** (B01-8c, fork 2 (b)), a batch at a time:
 * one request per cell, reaching back to its oldest partial day, then a re-read to count which days
 * it completed. Nothing here writes `missing` or borrows: a day still short keeps its hours.
 */
export const refetchPartialDays = internalAction({
  args: {
    tier: literals(WEATHER_TIERS),
    cells: v.array(partialCandidate),
    cronRun: v.optional(cronRunArg),
  },
  handler: async (ctx, { tier, cells, cronRun }): Promise<{ done: boolean; refetched: number }> => {
    // The gap repair's follow-on chain stops where shared data isn't written, as the walk does.
    if (await chainStopsHere(ctx, 'repair weather archive gaps', cronRun?.runId)) {
      return { done: true, refetched: 0 };
    }
    const now = Date.now();
    const toMs = todayKey(now) - DAY_MS;
    const fromMs = toMs - (GAP_SWEEP_DAYS - 1) * DAY_MS;
    const tally = new StepTally();
    // The queue was admitted against the budget as the walk ended; each batch re-claims its headroom
    // against the meter now, so a day that spent past the ceiling meanwhile (holes, the appends, the
    // app's reads) refetches no more of it. What the headroom no longer buys waits for the next run.
    const headroom = partialBudgetFor(
      tier,
      await ctx.runQuery(internal.weatherArchive.openMeteoWeightedToday, { nowMs: now }),
    );
    const { admitted, deferred } = admitQueue(cells, headroom, toMs);
    for (const d of deferred) tally.add('partialDeferred', d.days.length);
    const batch = admitted.slice(0, CELL_BATCH_SIZE);
    const rest = admitted.slice(CELL_BATCH_SIZE);
    const failed: { key: string; errorClass: string }[] = [];
    // The batch's pacer (D355): a stopped one ends the batch, and the cells left wait for the next
    // run, counted as deferred.
    const pacer = new OpenMeteoPacer();
    let reached = 0;
    for (const cell of batch) {
      if (pacer.stopped) break;
      reached++;
      const key = `${tier}:${cell.cellKey}`;
      try {
        await asItem(key, () =>
          refetchPartialCell(ctx, tier, cell, fromMs, toMs, now, tally, pacer),
        );
      } catch (err) {
        const errorClass = errorClassOf(err);
        failed.push({ key, errorClass });
        tally.fail(causedFetchFailure({ error: err }, errorClass), key);
        tally.add('partialStill', cell.days.length);
      }
    }
    if (failed.length > 0) {
      await ctx.runMutation(internal.recurringJobs.settle, {
        job: 'weatherGaps',
        failed,
        succeeded: [],
      });
    }
    if (pacer.stopped) {
      for (const left of [...batch.slice(reached), ...rest]) {
        tally.add('partialDeferred', left.days.length);
      }
    }
    pacerStopLine(tally, pacer, 'cells');
    const next = !pacer.stopped && rest.length > 0;
    const so = cronRun ? await endGapStep(ctx, cronRun, tier, tally, next) : undefined;
    if (next) {
      await ctx.scheduler.runAfter(
        PARTIAL_REFETCH_PAUSE_MS,
        internal.weatherArchive.refetchPartialDays,
        {
          tier,
          cells: rest,
          ...(cronRun && so ? { cronRun: nextCronRun(cronRun, so) } : {}),
        },
      );
    }
    // The cells this batch reached: a stopped pacer defers the rest (counted above).
    return { done: !next, refetched: reached };
  },
});

/** One queued cell's refetch: the request, then which of its partial days it completed. */
async function refetchPartialCell(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: PartialCandidate,
  fromMs: number,
  toMs: number,
  now: number,
  tally: StepTally,
  pacer?: OpenMeteoPacer,
): Promise<void> {
  const spanDays = repairSpanDays(cell.days[0] ?? toMs, toMs);
  const fetched = await refetchTallied(ctx, tier, cell, spanDays, tally, pacer);
  if (!fetched) {
    tally.add('partialStill', cell.days.length);
  } else {
    countPartials(
      tally,
      cell.days,
      await ctx.runQuery(internal.weatherArchive.listCellDayKeys, {
        cellKey: cell.cellKey,
        fromMs,
        toMs,
        nowMs: now,
        lng: cell.lng,
      }),
    );
  }
  if (tier === 'filter' && !(await rebuildDigestFor(ctx, cell))) tally.add('digestFailed');
}

/**
 * The ladder's step-1 request, tallied: `true` when it came back with hours to store. A fetch that
 * failed, or a write that threw, is counted under its cause and logged, never thrown — as the ladder
 * always treated a refetch that threw.
 */
async function refetchTallied(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: { cellKey: string; lat: number; lng: number; elevationM?: number },
  spanDays: number,
  tally: StepTally,
  pacer?: OpenMeteoPacer,
): Promise<boolean> {
  try {
    const res = await ingestCellDaysReported(
      ctx,
      tier,
      { key: cell.cellKey, ...cell },
      spanDays,
      // Asked once: the repair is itself the retry, and its pace counts one request a cell.
      { attempts: 1, ...(pacer ? { pacer } : {}) },
    );
    tally.add('calls', res.asks);
    tally.add('weighted', res.weighted);
    tally.add('fetchMs', res.fetchMs);
    tally.max('fetchMsMax', res.fetchMs);
    if (res.days === null) {
      tally.fail(
        res.failure
          ? causedFetchFailure(res.failure.failure, res.failure.text)
          : { cause: 'other', text: 'no answer' },
        cell.cellKey,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`weatherArchive: gap refetch for ${cell.cellKey} threw`, err);
    tally.add('calls');
    tally.add('weighted', archiveWeight(spanDays));
    tally.fail(causedThrow(err), cell.cellKey);
    return false;
  }
}

/** Which of `days` a refetch completed (`partialFilled`) and which are still short (`partialStill`). */
function countPartials(
  tally: StepTally,
  days: readonly number[],
  after: { partial: number[]; partialLeft: number[] },
): void {
  const short = new Set([...after.partial, ...after.partialLeft]);
  for (const d of days) tally.add(short.has(d) ? 'partialStill' : 'partialFilled');
}

/**
 * One cell's gap repair (D161's ladder): refetch, borrow, record what stays missing — and its partial
 * past days (B01-8c): those the hole request covers are completed by it, an older one only while the
 * budget pays to reach back; a cell with partial days and no holes comes back as a `candidate` for
 * the walk's queue, with no request now.
 */
async function repairCellGaps(
  ctx: ActionCtx,
  tier: WeatherTier,
  cell: { cellKey: string; lat: number; lng: number; elevationM?: number },
  fromMs: number,
  toMs: number,
  now: number,
  partial: PartialRepair,
  tally: StepTally,
  pacer?: OpenMeteoPacer,
): Promise<{ repaired: number; candidate?: PartialCandidate }> {
  let repaired = 0;
  const held = await ctx.runQuery(internal.weatherArchive.listCellDayKeys, {
    cellKey: cell.cellKey,
    fromMs,
    toMs,
    nowMs: now,
    lng: cell.lng,
  });
  if (held.present.length === 0 && held.missing.length === 0) {
    tally.add('cellsUntouched');
    return { repaired: 0 }; // never touched
  }
  tally.add('partialDays', held.partial.length + held.partialLeft.length);
  tally.add('partialLeft', held.partialLeft.length);
  for (const d of [...held.partial, ...held.partialLeft]) tally.min('oldestPartialDay', d);
  const partialDays = [...held.partial].sort((a, b) => a - b);

  const have = new Set(held.present);
  const holes: number[] = [];
  // Only inside the cell's own known range — a cell first touched a week ago is not missing the
  // three weeks before that.
  const earliest = Math.min(...held.present, ...held.missing);
  for (let d = Math.max(fromMs, earliest); d <= toMs; d += DAY_MS) {
    if (!have.has(d)) holes.push(d);
  }
  if (holes.length === 0) {
    if (partialDays.length === 0) return { repaired: 0 };
    return {
      repaired: 0,
      candidate: {
        cellKey: cell.cellKey,
        lat: cell.lat,
        lng: cell.lng,
        ...(cell.elevationM !== undefined ? { elevationM: cell.elevationM } : {}),
        days: partialDays,
      },
    };
  }
  tally.add('holes', holes.length);

  // Step 1: refetch. One request covers every hole in the window, so ask once and widely rather
  // than per hole. It completes every partial day on or after the oldest hole for nothing; reaching
  // back for an older one costs the difference, paid from the run's budget or left for the next run.
  const oldestHole = Math.min(...holes);
  let spanDays = repairSpanDays(oldestHole, toMs);
  let refetched = partialDays.filter((d) => d >= oldestHole);
  const older = partialDays.filter((d) => d < oldestHole);
  if (older.length > 0) {
    const wider = repairSpanDays(older[0] ?? oldestHole, toMs);
    const extra = archiveWeight(wider) - archiveWeight(spanDays);
    if (extra <= partial.budget) {
      partial.budget -= extra;
      spanDays = wider;
      refetched = partialDays;
    } else {
      tally.add('partialDeferred', older.length);
    }
  }
  const fetched = await refetchTallied(ctx, tier, cell, spanDays, tally, pacer);

  const after = await ctx.runQuery(internal.weatherArchive.listCellDayKeys, {
    cellKey: cell.cellKey,
    fromMs,
    toMs,
    nowMs: now,
    lng: cell.lng,
  });
  if (fetched) countPartials(tally, refetched, after);
  else tally.add('partialStill', refetched.length);
  // Built once, not once per hole — the Set was being reconstructed inside the predicate.
  const recovered = new Set(after.present);
  const stillMissing = holes.filter((d) => !recovered.has(d));
  repaired += holes.length - stillMissing.length;
  tally.add('filled', holes.length - stillMissing.length);

  if (stillMissing.length > 0) {
    // Step 2 (borrow the coarser tier) applies only to `browse`; `filter` has no parent, and step
    // 3 (ERA5, past 92 days) is deferred — so `filter` goes straight to step 4. Recording the gap
    // is what keeps a D159 predicate from reading an absent day as "no snow fell".
    //
    // ⚠ **The borrow reports *which* days it filled, not how many.** The parent holds an
    // arbitrary subset of the holes, so subtracting a count off the front of `stillMissing`
    // would mark the wrong days: a parent that covered only the newest hole would leave the
    // oldest one silently unrecorded — the precise failure step 4 exists to prevent.
    //
    // Only true holes reach here: a partial day is never borrowed over, nor written `missing`.
    const borrowed = tier === 'browse' ? await borrowFromFilter(ctx, cell, stillMissing) : [];
    const borrowedDays = new Set(borrowed);
    const unrecovered = stillMissing.filter((d) => !borrowedDays.has(d));
    if (unrecovered.length > 0) {
      await ctx.runMutation(internal.weatherArchive.writeMissingDays, {
        cellKey: cell.cellKey,
        tier,
        dayMs: unrecovered,
        fetchedAt: now,
      });
    }
    repaired += borrowed.length;
    tally.add('borrowed', borrowed.length);
    tally.add('stillMissing', unrecovered.length);
    for (const d of unrecovered) tally.min('oldestOpenDay', d);
  }
  // A repaired or newly-recorded gap changes what the chain can honestly say.
  if (tier === 'filter' && !(await rebuildDigestFor(ctx, cell))) tally.add('digestFailed');
  return { repaired };
}

/**
 * Step 2 of the ladder: fill a `browse` cell's missing days from its coarser `filter` parent.
 *
 * Coarser and honest about it — the copied row is stored with `source: 'borrowed'`, so a reader can
 * tell the difference between "5 km resolution" and "11 km resolution wearing a 5 km label".
 *
 * Returns **the day keys it actually filled**, not a count: the parent holds an arbitrary subset of
 * the asked-for days, so a count tells the caller nothing about *which* holes remain.
 */
async function borrowFromFilter(
  ctx: ActionCtx,
  cell: { cellKey: string; lat: number; lng: number },
  days: number[],
): Promise<number[]> {
  const parent = weatherCellFor('filter', cell.lat, cell.lng);
  const rows = await ctx.runQuery(internal.weatherArchive.readCellDays, {
    cellKey: parent.key,
    dayMs: days,
  });
  if (rows.length === 0) return [];
  await ctx.runMutation(internal.weatherArchive.upsertWeatherDays, {
    cellKey: cell.cellKey,
    tier: 'browse',
    source: 'borrowed',
    fetchedAt: Date.now(),
    days: rows,
  });
  return rows.map((r) => r.dayMs);
}

/**
 * The measure fields a day row carries, as a list — used to copy a row between cell keys without
 * naming twenty fields twice, and without a spread that would drag `_id`/`tier`/`source` along with
 * it (which is how a borrowed row would end up claiming to be a `forecast` one).
 */
const DAY_MEASURE_KEYS = [
  'hours',
  'minTempC',
  'maxTempC',
  'meanTempC',
  'nightMinTempC',
  'hoursBelowFreezing',
  'hoursAboveFreezing',
  'freezingDegreeHours',
  'thawDegreeHours',
  'precipitationMm',
  'rainMm',
  'snowfallCm',
  'maxSnowDepthM',
  'hoursOfSun',
  'insolationWhM2',
  'absorbedInsolationWhM2',
  'sunlitThawHours',
  'meltIndexMm',
  'maxWindKph',
  'maxWindGustKph',
  'windRunKm',
  'freezingHoursMeanWindKph',
  'freezingHoursMaxWindKph',
] as const;

/** One day, shaped exactly as `upsertWeatherDays` accepts it. */
export interface StoredDayPayload {
  dayMs: number;
  localDate: string;
  windSectorHours?: number[];
  [measure: string]: number | number[] | string | undefined;
}

/** Read specific days for a cell, shaped for re-writing under another key. */
export const readCellDays = internalQuery({
  args: { cellKey: v.string(), dayMs: v.array(v.number()) },
  handler: async (ctx, { cellKey, dayMs }): Promise<StoredDayPayload[]> => {
    const out: StoredDayPayload[] = [];
    for (const day of dayMs) {
      const row = await ctx.db
        .query('weatherDays')
        .withIndex('by_cell_day', (q) => q.eq('cellKey', cellKey).eq('dayMs', day))
        .first();
      if (!row || row.missing === true) continue;
      const payload: StoredDayPayload = { dayMs: row.dayMs, localDate: row.localDate };
      for (const key of DAY_MEASURE_KEYS) {
        const value = row[key];
        if (typeof value === 'number') payload[key] = value;
      }
      if (row.windSectorHours !== undefined) payload.windSectorHours = row.windSectorHours;
      out.push(payload);
    }
    return out;
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Days held for a cell in `[fromMs, toMs]`, ascending, gaps included so a caller can see them. */
export const readCellDayRange = internalQuery({
  args: { cellKey: v.string(), fromMs: v.number(), toMs: v.number() },
  handler: async (ctx, { cellKey, fromMs, toMs }) => {
    const rows = await ctx.db
      .query('weatherDays')
      .withIndex('by_cell_day', (q) =>
        q.eq('cellKey', cellKey).gte('dayMs', fromMs).lte('dayMs', toMs),
      )
      .collect();
    return rows.sort((a, b) => a.dayMs - b.dayMs);
  },
});

// A body resolves to its `browse` cell through `sampleCoverage` below, which reads the same document
// the panel's size caveat needs. There is deliberately no second `bodyBrowseCell` helper: a second
// way to reach a cell is how the four consumers D152 united would drift apart again.

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The season gate (D161)
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Is the corpus-wide sweep allowed to run right now?
 *
 * **D161 in one query.** The Tier-B sweep costs ~4,300 weighted Open-Meteo calls a day; run
 * year-round that is ~1.57M against a free ceiling of ~3.65M — roughly 43% of the annual budget, most
 * of it spent in July asking frozen-lake questions about warm water. The Google Group corpus puts 97%
 * of a season's activity in November–March, so gating gives up nothing real.
 *
 * The gate is the **existing 25-site checker's recorded verdict** (`imageryIngestSeasons`), which
 * costs ~365 calls a year and already runs daily. Two notes on the shape:
 *
 * - **Pull, not push.** D161 describes the checker "starting" the sweep; reading its verdict is the
 *   same dependency inverted, and strictly more robust — a missed cron tick cannot lose a start
 *   signal that is re-derived every day. It also leaves `maybeCheckSeasonOpen` untouched, which
 *   matters because that function carries a documented circular-type landmine.
 * - **⚠ Never re-derive "the season has begun" from cell weather.** A single cold cell in an
 *   Adirondack hollow in early November is weather, not a season. The gate wants the coarse, boring,
 *   region-wide signal precisely because it is hard to fool.
 *
 * ## ⚠ The gate has two edges, and for one PR it only had one
 *
 * Opening on `opensOn` and never closing meant the sweep ran from mid-November to the July season
 * rollover — ~228 days against the ~151 D161 was costed on, quietly spending most of the saving the
 * gate exists to make. The close is `closesOn`, recorded by the same checker (ten consecutive days
 * with no overnight freeze at any ordinary site).
 *
 * **The close is deliberately reluctant, and this consumer wants that.** It lands roughly two weeks
 * after a typical Vermont ice-out. Closing early would blind discovery during the last skateable
 * weeks of the season — exactly when the ice is most marginal and a skater most wants to know what
 * the weather has done to it — to save a few thousand calls against a budget with 2 M spare.
 */
export const isSweepSeasonOpen = internalQuery({
  args: { nowMs: v.number() },
  handler: async (ctx, { nowMs }) => {
    const season = archiveSeasonAt(nowMs);
    const record = await ctx.db
      .query('imageryIngestSeasons')
      .withIndex('by_season', (q) => q.eq('season', season))
      .unique();
    return {
      season,
      open: record?.opensOn !== undefined && record.closesOn === undefined,
      opensOn: record?.opensOn ?? null,
      closesOn: record?.closesOn ?? null,
    };
  },
});

const maybeRefreshFilterTierArgs = {};

/**
 * The daily Tier-B tick: gate on the season, then start the batched sweep.
 *
 * Thin on purpose. The sweep itself (`refreshTierDays`) knows nothing about seasons, so it stays
 * callable by hand for an operator backfill out of season.
 *
 * (Its body is exported as `maybeRefreshFilterTierHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function maybeRefreshFilterTierHandler(
  ctx: ActionCtx,
  _args: Record<string, never> = {},
  tick?: CronTickContext,
): Promise<AppendTickResult> {
  const now = Date.now();
  const gate = await ctx.runQuery(internal.weatherArchive.isSweepSeasonOpen, { nowMs: now });
  if (!gate.open) {
    return {
      started: false,
      season: gate.season,
      reason: gate.closesOn === null ? 'season not open' : `season closed ${gate.closesOn}`,
      cronReport: { worked: false },
    };
  }

  // ⚠ **Self-heal an empty registry before sweeping it.** `refreshTierDays` pages `weatherCells`,
  // so on a fresh deployment — or any deployment where the weekly reconciler has not run yet — it
  // would page zero cells, return `done: true`, and report a perfectly healthy tick that fetched
  // nothing at all. Waiting up to a week for `maybeSyncWeatherCells` would mean a week of an empty
  // archive at the exact moment the season opens.
  if (await ctx.runQuery(internal.weatherArchive.tierRegistryEmpty, { tier: 'filter' })) {
    console.warn(
      '[weatherArchive] filter registry empty at sweep time — backfilling cells inline. ' +
        'This should normally have been done by the weekly maybeSyncWeatherCells.',
    );
    await ctx.runAction(internal.weatherArchive.backfillWeatherCells, { tier: 'filter' });
    if (await ctx.runQuery(internal.weatherArchive.tierRegistryEmpty, { tier: 'filter' })) {
      // A corpus with no listed bodies is the only honest way to reach here, and it is worth
      // saying out loud rather than sweeping zero cells in silence every day for ever.
      console.error('[weatherArchive] registry still empty after backfill — corpus has no cells');
      return {
        started: false,
        season: gate.season,
        reason: 'cell registry empty',
        // Worth a run row: the season is open and nothing can be appended.
        cronReport: { worked: true, season: gate.season, detail: 'No cells registered' },
      };
    }
  }

  // The routine reach is what the run says it asks (Ma40): which cells reach further back is each
  // cell's own question (`coldPlanOf`), asked by every batch, and the run's cold line says how many
  // did and how far — a season that just opened, a sweep down a while, or a walk's new cells alike.
  const pastDays = APPEND_PAST_DAYS;

  // **Runs the first batch inline rather than scheduling it.** The sweep reschedules its own
  // remaining batches either way, so this costs exactly one batch of the same work the scheduled
  // version would have done — and in exchange the tick reports what actually happened instead of
  // only that it asked for something to happen.
  const registry = await tierCellCount(ctx, 'filter');
  return await runAppendHead(ctx, tick, {
    job: 'append daily weather archive',
    season: gate.season,
    pastDays,
    registry,
    noun: 'cell',
    first: (cronRun) =>
      ctx.runAction(internal.weatherArchive.refreshTierDays, {
        tier: 'filter',
        pastDays: APPEND_PAST_DAYS,
        cold: { spent: 0 },
        ...(cronRun ? { cronRun } : {}),
      }),
  });
}

/**
 * The tiers' sync states, read only for a run's report (its start counts and lines). Reporting is an
 * observation, never part of the job (`lib/weatherReport.ts`), so a read that throws is logged and
 * reads as unknown (`[]`): it never stops an append or a repair that would have run without it, nor
 * throws between a head's `openChainRun` and the `try` that closes its branches.
 */
async function syncStatesForReport(ctx: ActionCtx): Promise<CellSyncState[]> {
  try {
    return await ctx.runQuery(internal.weatherArchive.cellSyncStates, {});
  } catch (err) {
    console.warn('weatherArchive: the registry size for the run report could not be read', err);
    return [];
  }
}

/** A tier's registry size from its last complete walk (`weatherCellSyncs.cellCount`), if known. */
async function tierCellCount(ctx: ActionCtx, tier: WeatherTier): Promise<number | null> {
  const states = await syncStatesForReport(ctx);
  return states.find((s) => s.tier === tier)?.cellCount ?? null;
}

export const maybeRefreshFilterTier = internalAction({
  args: maybeRefreshFilterTierArgs,
  handler: maybeRefreshFilterTierHandler,
});

/**
 * Does this tier hold anything at all for a given day? The cold-start test for
 * {@link SEASON_OPEN_PAST_DAYS}.
 *
 * `.first()` rather than a count: the question is existence, and counting a corpus-wide day would
 * read 3,043 rows to answer a boolean.
 */
export const tierHasDay = internalQuery({
  args: { tier: literals(WEATHER_TIERS), dayMs: v.number() },
  handler: async (ctx, { tier, dayMs }) => {
    const row = await ctx.db
      .query('weatherDays')
      .withIndex('by_tier_day', (q) => q.eq('tier', tier).eq('dayMs', dayMs))
      .first();
    return row !== null;
  },
});

const maybeSweepGapsArgs = {};

/**
 * The daily gap sweep, same gate and same reasoning.
 *
 * ⚠ **Both tiers, and the `browse` half is not optional.** `maybeSyncWeatherCells` registers `browse`
 * cells expressly so this can page them, and step 2 of D161's recovery ladder
 * (`borrowFromFilter`) only ever applies to `browse` — sweeping `filter` alone left the ladder's
 * middle rung unreachable in production and left every hole in a drawer-opened cell permanently
 * unrepaired and unrecorded, which is exactly the "an absent day reads as *no snow fell*" failure
 * step 4 exists to prevent.
 *
 * It costs little: the sweep skips any cell it has never fetched for
 * (`present.length === 0 && missing.length === 0`), and a `browse` cell only ever has rows because a
 * person opened that lake. So the browse half is proportional to attention, not to the corpus.
 *
 * (Its body is exported as `maybeSweepGapsHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function maybeSweepGapsHandler(
  ctx: ActionCtx,
  _args: Record<string, never> = {},
  tick?: CronTickContext,
): Promise<{
  started: boolean;
  season: string;
  repaired?: Record<string, number>;
  reason?: string;
  cronReport: CronReport;
}> {
  const gate = await ctx.runQuery(internal.weatherArchive.isSweepSeasonOpen, {
    nowMs: Date.now(),
  });
  if (!gate.open) return { started: false, season: gate.season, cronReport: { worked: false } };
  // The repair's run (D349): one run over both tiers' branches, each tier's walk and then its
  // queued partial-day refetches.
  const detail = 'Gap repair';
  const runId = runOf(
    await openChainRun(ctx, tick, {
      job: 'repair weather archive gaps',
      season: gate.season,
      detail,
    }),
    tick,
  );
  if (runId === 'skip') {
    return {
      started: false,
      season: gate.season,
      reason: 'a run is still going',
      cronReport: BUSY_REPORT,
    };
  }
  const states: CellSyncState[] = runId === null ? [] : await syncStatesForReport(ctx);
  const repaired: Record<string, number> = {};
  try {
    for (const tier of WEATHER_TIERS) {
      const size = states.find((s) => s.tier === tier)?.cellCount ?? null;
      const word = tier === 'filter' ? 'Filter' : 'Browse';
      await openChainBranch(ctx, runId, 1, [
        stageLine(
          size === null
            ? `${word}: checking the registered cells`
            : `${word}: checking ${fmt(size)} registered cells`,
        ),
      ]);
      const res = await ctx.runAction(internal.weatherArchive.sweepWeatherDayGaps, {
        tier,
        ...(runId !== null ? { cronRun: { runId, step: 1 } } : {}),
      });
      repaired[tier] = res.repaired;
    }
  } catch (err) {
    if (runId === null) throw err;
    throw await failHead(ctx, tick, runId, err, { season: gate.season });
  }
  const base = { started: true, season: gate.season, repaired };
  if (runId === null) {
    return { ...base, cronReport: { worked: true, season: gate.season, detail } };
  }
  return {
    ...base,
    cronReport: await closeHead(ctx, tick, runId, { season: gate.season, detail }),
  };
}

export const maybeSweepGaps = internalAction({
  args: maybeSweepGapsArgs,
  handler: maybeSweepGapsHandler,
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The discovery digest (Workstream 5 / D165)
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A stored day row as the chain reads it: unknowns stay unknown, never zero. */
function chainDayOf(row: {
  dayMs: number;
  nightMinTempC?: number;
  snowfallCm?: number;
}): ColdChainDay {
  return {
    dayMs: row.dayMs,
    nightMinTempC: typeof row.nightMinTempC === 'number' ? row.nightMinTempC : null,
    snowfallCm: typeof row.snowfallCm === 'number' ? row.snowfallCm : null,
  };
}

/**
 * Rebuild one filter cell's digest from its rows. The action-side wrapper; see the mutation. A
 * rebuild that throws is logged and swallowed, so it never ends a batch; the answer (`false`) is
 * only for the run's `digestFailed` count (B01-8c).
 */
async function rebuildDigestFor(
  ctx: ActionCtx,
  cell: { cellKey: string; lat: number; lng: number },
): Promise<boolean> {
  try {
    await ctx.runMutation(internal.weatherArchive.rebuildCellDigest, {
      cellKey: cell.cellKey,
      lat: cell.lat,
      lng: cell.lng,
      nowMs: Date.now(),
    });
    return true;
  } catch (err) {
    console.warn(`weatherArchive: digest rebuild for ${cell.cellKey} failed`, err);
    return false;
  }
}

/**
 * Recompute a cell's discovery digest over {@link DIGEST_WINDOW_DAYS} of its complete days.
 *
 * **As of the newest complete day in the cell's own zone** — today's row is partial from the first
 * fetch of the morning, and a digest that read it would match a lake on tonight's *forecast* low.
 * `missing` markers are dropped rather than zero-filled, so the chain sees them as unobserved.
 *
 * A cell with no complete day has no digest: the row is deleted rather than written with zeroes,
 * because "no chain" and "nothing known" are different answers and only one of them is a fact.
 */
export const rebuildCellDigest = internalMutation({
  args: { cellKey: v.string(), lat: v.number(), lng: v.number(), nowMs: v.number() },
  handler: async (ctx, { cellKey, lat, lng, nowMs }): Promise<{ asOfDayMs: number | null }> => {
    const utcToday = todayKey(nowMs);
    // One day wider than the window on the old side (a chain's first night reaches into the previous
    // evening) and up to UTC-today on the new side, so the cell's own today can be resolved.
    const rows = await ctx.db
      .query('weatherDays')
      .withIndex('by_cell_day', (q) =>
        q
          .eq('cellKey', cellKey)
          .gte('dayMs', utcToday - (DIGEST_WINDOW_DAYS + 1) * DAY_MS)
          .lte('dayMs', utcToday),
      )
      .collect();
    const todayLocal = cellLocalToday(rows, nowMs, lng);
    const complete = rows.filter(
      (r) => r.missing !== true && isCompleteDay(r.hours, r.dayMs, todayLocal),
    );
    const existing = await ctx.db
      .query('weatherCellDigests')
      .withIndex('by_key', (q) => q.eq('cellKey', cellKey))
      .first();
    if (complete.length === 0) {
      if (existing) await ctx.db.delete(existing._id);
      return { asOfDayMs: null };
    }
    const asOfDayMs = Math.max(...complete.map((r) => r.dayMs));
    const digest = buildWeatherCellDigest(complete.map(chainDayOf), asOfDayMs);
    const row = { cellKey, lat, lng, ...digest, updatedAt: nowMs };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert('weatherCellDigests', row);
    return { asOfDayMs };
  },
});

/**
 * Operator tool: rebuild every filter cell's digest from the rows already held, in batches.
 *
 * For the deploy that introduces the digest (cells primed before it existed have rows and no
 * digest), and for any later change to what the digest means — a new threshold, a changed bridge
 * rule — where the rows are right and only the reduction moved. Costs no fetch.
 */
export const rebuildFilterDigests = internalAction({
  args: { afterKey: v.optional(v.string()) },
  handler: async (ctx, { afterKey }): Promise<{ done: boolean; cells: number }> => {
    const { cells, isDone: tierDone } = await ctx.runQuery(internal.weatherArchive.pageTierCells, {
      tier: 'filter',
      ...(afterKey === undefined ? {} : { afterKey }),
      limit: CELL_BATCH_SIZE,
    });
    if (cells.length === 0) return { done: true, cells: 0 };
    let lastKey = afterKey;
    for (const cell of cells) {
      lastKey = cell.cellKey;
      await rebuildDigestFor(ctx, cell);
    }
    if (!tierDone && lastKey !== undefined) {
      await ctx.scheduler.runAfter(0, internal.weatherArchive.rebuildFilterDigests, {
        afterKey: lastKey,
      });
      return { done: false, cells: cells.length };
    }
    return { done: true, cells: cells.length };
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The public read (Workstream 3's data path)
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Days the past-weather panel shows by default. */
export const PANEL_DAYS = 7;

/** One day's raw hours, as `weatherHours` stores them and the timeline consumes them. */
export interface StoredHourDayPayload {
  dayMs: number;
  localDate: string;
  hours: { localHour: number; temperatureC: number; [measure: string]: number }[];
}

export interface WeatherDaysResult {
  days: StoredDayPayload[];
  /**
   * Raw hours for the timeline chart, one entry per day that has them.
   *
   * **Empty is a normal state, not an error.** A cell whose daily rows predate Workstream 4 serves
   * its hours from the next drawer-open onward; until then the panel falls back to the day summaries
   * it already has. Clients must therefore render the timeline from `hours` and the sentences from
   * `days`, never assume the two cover the same window.
   */
  hours: StoredHourDayPayload[];
  /** Day keys we asked for and could not get. Rendered as gaps, never as zeroes. */
  missingDayMs: number[];
  /**
   * The **lake's** current local day, so a client can tell a settled day from one still happening.
   *
   * ⚠ Served rather than computed on the device: only this side knows the cell's stored
   * `utcOffsetSeconds`, and a phone in another timezone must not get to decide when the day ends at
   * the lake. See `isCompleteDay` in core for what goes wrong without it.
   */
  todayLocalDayMs: number;
  /** True when any returned day came from the coarser `filter` tier (D161 step 2). */
  anyBorrowed: boolean;
  /**
   * True when this body is larger than one weather sample can honestly describe, and only one was
   * taken.
   *
   * **Lake Champlain is 170 km end to end and carries zero `weatherSamplePoints` on dev** — so every
   * reading in its panel comes from one point near the middle, and nothing said so. A02 shipped the
   * suggester and the moderator writer for exactly this and nobody has run it, which is the same
   * reader-with-no-producer shape A06b's `hasContours` had.
   *
   * Until an operator places a grid, the honest move is to **say which claim we are making** — D151's
   * grammar, one sensor over: the subject of the sentence is us, not the lake. Threshold is
   * `spansMultipleSampleCells`, tied to the same `DEFAULT_SAMPLE_SPACING_KM` the suggester uses, so
   * the caveat and the grid can never disagree about what "too big for one point" means.
   */
  oneSampleForALargeBody: boolean;
  /**
   * The place these readings are about — the lake's anchor, or a named bay of it (open question 5).
   * Served back rather than assumed from the request, because the server may have refused a stale
   * `subAreaId` and answered for the lake.
   *
   * ⚠ Neither client reads this yet: the scope line is `WeatherPlacePicker`, which labels the bay
   * the *client* resolved. The two agree whenever the id came from a live `listForBody` row, which
   * is the only place the clients take one from; a refusal can only show through in the window
   * between a bay being delisted and the list re-emitting. The honest label — "showing the lake;
   * that bay is no longer listed" — waits on a client that reads this field.
   */
  scope: { kind: 'body' } | { kind: 'subArea'; subAreaId: Id<'waterBodySubAreas'>; name: string };
  /**
   * The body's 16-sector fetch profile in meters, when it has one.
   *
   * Feeds the wind lane's fill density and the scrub readout's open-water clause. Absent on a body
   * that has never been measured; both consumers simply draw and say less.
   */
  fetchProfileM?: number[];
  /**
   * The cold chain at the panel's threshold (D164), computed over {@link DIGEST_WINDOW_DAYS} rather
   * than the seven days the panel draws — so a chain that began three weeks ago reads *"22 nights"*
   * and not *"7+ nights"* for the rest of the winter. The same `coldChain` the discovery digest
   * uses; the panel prints it through `describeColdChain`.
   */
  chain: ColdChain;
}

/**
 * Whether `gate` (`personWeatherGate`) lets the fetch go. `false` for exactly the three refusals it
 * gives, since the caller has rows to show: the person's weather limit (`weatherMiss`), Open-Meteo's
 * ceiling, or a signed-in caller with no profile yet to count the fetch against
 * ({@link NO_PROFILE_TO_COUNT}), who still sees what the archive holds. Anything else is thrown.
 */
export async function passesOrHeld(gate: () => Promise<void>): Promise<boolean> {
  try {
    await gate();
    return true;
  } catch (err) {
    if (err instanceof ConvexError) {
      const data: unknown = err.data;
      if (isLimitRefusal(data) && (data.limit === 'weatherMiss' || data.limit === 'open-meteo')) {
        return false;
      }
      if (data === NO_PROFILE_TO_COUNT) return false;
    }
    throw err;
  }
}

/**
 * The past-weather panel's data, for one body.
 *
 * **An action rather than a query, for the reason the strip is one:** a query cannot fetch, so a
 * read-only panel would stay permanently blank on the lakes nobody has opened before — which is most
 * of a 25,000-body corpus and precisely the population D159 exists to make visible.
 *
 * **First touch pulls 92 days, not 7.** D153's finding: `past_days` reaches the Open-Meteo ceiling, so
 * the first person to open a lake in February backfills the whole season to date in one request. Lazy
 * backfill is not lossy, and the days beyond the panel's window are exactly what a later climatology
 * or a widened panel will want — refusing them now would mean paying twice.
 *
 * The resource guard matches `getForecastForBody`: signed-in callers only, and the only
 * client-supplied value is a body id, so the reachable fetch set is one backfill per cell, ever, plus
 * one append per cell per day.
 */
export const getWeatherDaysForBody = action({
  args: {
    waterBodyId: v.id('waterBodies'),
    days: v.optional(v.number()),
    /**
     * The bay this panel is about (A06h / open question 5). Resolved on the client with
     * `resolveWeatherSubArea`; validated here and silently dropped if it is not a live bay of this
     * lake. Absent on the ~99% of bodies that have no bays.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    /**
     * The lake's day a skate was on, for its hours and the ones before as they turned out, not as they were
     * forecast: what the report sheet asks for, since the report it posts looks its hour up afresh and would
     * say something else. No later day is asked about for it. At most one fetch an hour a cell, held to the
     * same limits; refused, it shows what's held.
     */
    settledDayMs: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { waterBodyId, days, subAreaId, settledDayMs },
  ): Promise<WeatherDaysResult | null> => {
    if (!(await ctx.auth.getUserIdentity())) return null;
    // One round-trip, not two: the cell and the coverage caveat both come off the same body document,
    // and loading it twice for one panel is the kind of small waste this repo pays for at corpus scale.
    const info = await ctx.runQuery(internal.weatherArchive.sampleCoverage, {
      waterBodyId,
      ...(subAreaId ? { subAreaId } : {}),
    });
    if (!info) return null;
    const cell = info.cell;

    const utcToday = todayKey(Date.now());
    const span = Math.min(Math.max(1, days ?? PANEL_DAYS), MAX_PAST_DAYS);
    // Read one day wider than the panel needs so the local anchor below has something to resolve
    // against even when the lake's clock is a day behind UTC.
    const readFromMs = utcToday - span * DAY_MS;

    let held = await ctx.runQuery(internal.weatherArchive.readCellDayRange, {
      cellKey: cell.key,
      fromMs: readFromMs,
      toMs: utcToday,
    });
    let toMs = panelAnchorDay(held, utcToday);
    let fromMs = toMs - (span - 1) * DAY_MS;
    const inWindow = (r: { dayMs: number }) => r.dayMs >= fromMs && r.dayMs <= toMs;

    const realDays = held.filter((r) => r.missing !== true && inWindow(r));

    // ⚠ **The hourly rows have to be tested for separately, or they are never written at all.**
    // Before A06h Workstream 4 this branch keyed only on daily rows, so any cell somebody had already
    // opened satisfied it for ever — the archive was complete, so nothing refetched, so no hourly row
    // was ever created. The timeline would have been permanently blank on exactly the popular lakes,
    // with nothing logged and nothing thrown. It is invisible precisely because the daily half is
    // healthy.
    const heldHourDays = await ctx.runQuery(internal.weatherArchive.listCellHourDayKeys, {
      cellKey: cell.key,
      fromMs: readFromMs,
      toMs: utcToday,
      ...(settledDayMs !== undefined
        ? { settled: { byMs: Date.now(), dayMs: settledDayMs, lng: cell.lng } }
        : {}),
    });
    // The newest day held can be yesterday, with today's skate on none of them.
    const dayToCome = settledDayMs !== undefined && settledDayMs > toMs && settledDayMs <= utcToday;
    const hoursShort =
      dayToCome || heldHourDays.filter((d) => d >= fromMs && d <= toMs).length < span;

    // A cell with nothing at all is a first touch: pull the ceiling. A cell that has *some* of the
    // window is topped up with a short append, which is the cheap common case.
    // A fetch this panel makes for a person is gated (B07-2): the day's ceiling, then one of their
    // 200 a day. What the archive already holds needs neither. Refused with nothing held, the
    // refusal is the answer (a toast); refused with some days held, the panel shows those — the
    // archive's own append fills the rest overnight.
    const gate = personWeatherGate(ctx);
    let fetched = true;
    if (realDays.length === 0) {
      // The daily half takes the 92-day ceiling (D153: lazy backfill is not lossy); the hourly half
      // is bounded to the window this panel can actually draw. See `ingestCellDays`.
      await gate();
      await ingestCellDays(ctx, 'browse', cell, BACKFILL_PAST_DAYS, { hourlyDays: span });
    } else if ((realDays.length < span || hoursShort) && (await passesOrHeld(gate))) {
      await ingestCellDays(ctx, 'browse', cell, Math.min(span + 1, MAX_PAST_DAYS), {
        hourlyDays: span,
      });
    } else {
      fetched = false;
    }

    // Any fetch can have brought a newer day than there was.
    if (fetched) {
      held = await ctx.runQuery(internal.weatherArchive.readCellDayRange, {
        cellKey: cell.key,
        fromMs: readFromMs,
        toMs: utcToday,
      });
      toMs = panelAnchorDay(held, utcToday);
      fromMs = toMs - (span - 1) * DAY_MS;
    }

    const out: StoredDayPayload[] = [];
    const missingDayMs: number[] = [];
    let anyBorrowed = false;
    for (const row of held) {
      if (!inWindow(row)) continue;
      if (row.missing === true) {
        missingDayMs.push(row.dayMs);
        continue;
      }
      if (row.source === 'borrowed') anyBorrowed = true;
      const payload: StoredDayPayload = { dayMs: row.dayMs, localDate: row.localDate };
      for (const key of DAY_MEASURE_KEYS) {
        const value = row[key];
        if (typeof value === 'number') payload[key] = value;
      }
      if (row.windSectorHours !== undefined) payload.windSectorHours = row.windSectorHours;
      out.push(payload);
    }

    // Days the window covers that produced no row at all — distinct from a recorded `missing`, and
    // reported the same way so the panel can draw both as holes rather than silently short-changing
    // a span. (`snowfallTotalCm` over 5 of 7 days is not "less snow", it is less knowledge.)
    const seen = new Set([...out.map((d) => d.dayMs), ...missingDayMs]);
    for (let d = fromMs; d <= toMs; d += DAY_MS) {
      if (!seen.has(d)) missingDayMs.push(d);
    }
    missingDayMs.sort((a, b) => a - b);

    // Read after the top-up above, so a cell that had daily rows but no hourly ones serves its chart
    // on the *same* drawer-open that discovered the shortfall rather than on the next one.
    const hourRows = await ctx.runQuery(internal.weatherArchive.readCellHourRange, {
      cellKey: cell.key,
      fromMs,
      toMs,
    });

    const todayLocalDayMs = cellLocalToday(held, Date.now(), cell.lng);

    // The chain over a wider window than the panel draws. `held` covers only the panel's span; the
    // first touch above pulled the 92-day ceiling, so the rows are there to read.
    const chainRows = await ctx.runQuery(internal.weatherArchive.readCellDayRange, {
      cellKey: cell.key,
      fromMs: toMs - (DIGEST_WINDOW_DAYS - 1) * DAY_MS,
      toMs,
    });
    const chain = coldChain(
      chainRows
        .filter((r) => r.missing !== true && isCompleteDay(r.hours, r.dayMs, todayLocalDayMs))
        .map(chainDayOf),
      HARD_FREEZE_NIGHT_F,
      { asOfDayMs: toMs },
    );

    return {
      days: out,
      hours: hourRows,
      missingDayMs,
      todayLocalDayMs,
      anyBorrowed,
      oneSampleForALargeBody: info.oneSampleForALargeBody,
      scope: info.scope,
      ...('fetchProfileM' in info && info.fetchProfileM
        ? { fetchProfileM: info.fetchProfileM }
        : {}),
      chain,
    };
  },
});

/**
 * The cell's current local day, read off the rows it holds — `rows` in ascending `dayMs` order, as
 * `by_cell_day` yields them, so the newest row's zone wins.
 *
 * ⚠ **The zone first, and an offset only behind it.** A stored offset is the one the *fetch*
 * happened on, so on the far side of a DST change it is an hour out — which near local midnight
 * makes "today" the wrong date and marks a settled day as still in progress, or worse the reverse.
 * A cell holding nothing yet falls back to the longitude's nominal offset.
 *
 * Shared by the panel and the spread so the two can never disagree about when the day ends at the
 * lake — a phone elsewhere must not decide that, and neither must two derivations of it.
 */
function cellLocalToday(
  rows: readonly { timeZone?: string; utcOffsetSeconds?: number }[],
  nowMs: number,
  cellLng: number,
): number {
  const newestFirst = [...rows].reverse();
  const zone = newestFirst.find((r) => typeof r.timeZone === 'string')?.timeZone;
  const inZone = zone === undefined ? null : localDayMsInZone(nowMs, zone);
  if (inZone !== null) return inZone;
  return localDayMsAt(
    nowMs,
    newestFirst.find((r) => typeof r.utcOffsetSeconds === 'number')?.utcOffsetSeconds ??
      approximateUtcOffsetSeconds(cellLng),
  );
}

/**
 * The newest day this cell can honestly be asked about.
 *
 * ⚠ **`todayKey` is a UTC day; `dayMs` is the lake's LOCAL date.** Between UTC midnight and the
 * lake's own midnight — 00:00–05:00 UTC, which is 7 PM to midnight in the Northeast and therefore
 * prime browsing — the newest day the archive *can* hold is UTC-today minus one, because the lake has
 * not reached tomorrow yet. Anchoring the window on UTC-today there costs twice: the panel reports a
 * permanent phantom gap ("1 day of weather unavailable", every evening), and `realDays.length < span`
 * stays true for ever, so **every drawer-open re-fetches Open-Meteo** chasing a day that does not
 * exist. The archive's own test harness hides it, because it mints local dates from the UTC clock.
 *
 * So the anchor is the newest day we actually hold, clamped to at most one day behind UTC — no
 * timezone is further from a UTC date than that, and a cell holding nothing yet (a first touch) falls
 * back to UTC-today until the ingest gives it something to anchor on.
 */
function panelAnchorDay(held: readonly { dayMs: number; missing?: boolean }[], utcToday: number) {
  let newest = Number.NEGATIVE_INFINITY;
  for (const row of held) {
    if (row.missing !== true && row.dayMs > newest) newest = row.dayMs;
  }
  if (!Number.isFinite(newest)) return utcToday;
  return Math.min(utcToday, Math.max(newest, utcToday - DAY_MS));
}

/**
 * Everything the panel needs off the body document, in one read: its `browse` cell, and whether the
 * body is big enough that one weather sample understates the question.
 *
 * The size test reads the bbox rather than the polygon — the question is extent, not shape, and a
 * 40 km river reach and a 40 km lake are equally beyond one reading.
 */
export const sampleCoverage = internalQuery({
  args: { waterBodyId: v.id('waterBodies'), subAreaId: v.optional(v.id('waterBodySubAreas')) },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const body = await ctx.db.get(waterBodyId);
    if (!body || body.removedAt) return null;

    // **A bay, when the client asked for one and it is really a live bay of this lake.** The client
    // resolves *which* bay (`resolveWeatherSubArea` in core — the route's `?sub=`, else none: the
    // whole lake); this side only refuses an id that is delisted or belongs to another body
    // (`liveSubAreaOf`, shared with the forecast), and then answers for the lake rather than
    // erroring, because a stale deep link is not a fault a skater can act on. A bay is its own
    // place, so the "one sample for a large body" caveat does not apply to it — that caveat is
    // about the lake.
    const subArea = await liveSubAreaOf(ctx, body, subAreaId);
    if (subArea) {
      return {
        cell: subAreaWeatherCell(subArea, body, 'browse'),
        scope: { kind: 'subArea' as const, subAreaId: subArea._id, name: subArea.name },
        samplePoints: 1,
        oneSampleForALargeBody: false,
        // ⚠ No fetch profile for a bay. The profile is the *lake's* — cast from its interior point
        // over its whole extent — and Malletts Bay is sheltered where Champlain's 11 miles of
        // south-easterly fetch is not. Drawing the lake's exposure under a bay's wind would overstate
        // exactly the bays people pick for shelter, so the lane draws flat and the readout says
        // less until a per-bay profile exists.
      };
    }

    const points = body.weatherSamplePoints?.length ?? 0;
    return {
      cell: bodyWeatherCell(body, 'browse'),
      scope: { kind: 'body' as const },
      samplePoints: points,
      oneSampleForALargeBody: points <= 1 && spansMultipleSampleCells(body.bbox),
      // The wind lane's second channel. Read off the body document the panel already loads, so the
      // chart costs no extra round trip — and served raw, because whether a lake is exposed enough
      // for it to mean anything is `fetchIntensityAt`'s call, not this query's.
      ...(Array.isArray(body.fetchProfileM) ? { fetchProfileM: body.fetchProfileM } : {}),
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The sub-area spread (open question 5, second half)
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Days the spread compares bays over — the same window the panel's sentences describe. */
export const SPREAD_DAYS = PANEL_DAYS;

/**
 * How a giant describes itself: the spread across its named bays, with the ends named
 * (`buildSubAreaSpread` in core). *"Lows 0°F to 12°F — coldest at Missisquoi Bay, mildest at
 * Burlington Bay."*
 *
 * **A query, not an action, and that is the whole cost argument.** It reads the corpus-wide
 * `filter` tier's rows, which the season sweep populates daily for every registered cell — bays
 * included, since the registry's sub-area pass — so ranking ten bays costs no fetch at all on
 * drawer-open, and the panel stays fast. 0.1° is coarse for a *reading* and ample for a *ranking*;
 * the bay the reader then picks gets its own browse-tier reading from `getWeatherDaysForBody`.
 * D152's two tiers, applied to one lake.
 *
 * Bays sharing a Tier-B cell share rows and tie. The in-progress today is dropped per cell using
 * that cell's own zone, and `missing` markers are dropped — the builder then compares every bay over
 * the days they *all* have, so a hole in one bay's record cannot read as "less snow".
 *
 * `null` outside the season and until the first sweep: Tier B is empty, and an empty spread is the
 * honest state rather than a fallback to the browse tier (which would cost a fetch per bay).
 */
export const getSubAreaSpread = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<SubAreaSpread | null> => {
    if (!(await ctx.auth.getUserIdentity())) return null;
    const body = await ctx.db.get(waterBodyId);
    if (!body || body.removedAt) return null;
    const bays = (
      await ctx.db
        .query('waterBodySubAreas')
        .withIndex('by_parent', (q) => q.eq('waterBodyId', waterBodyId))
        .collect()
    ).filter((s) => s.removedAt === undefined);
    if (bays.length < 2) return null;

    const nowMs = Date.now();
    const utcToday = todayKey(nowMs);
    // Two days wider than the window, not one: the in-progress today is always dropped below, and
    // between UTC midnight and the lake's own midnight (7 PM–midnight in the Northeast) the lake's
    // today is `utcToday - 1`, so the newest *complete* day is `utcToday - 2`. A read that started
    // `SPREAD_DAYS` back then held only `SPREAD_DAYS - 1` complete days, and the sentence flipped
    // between "the last 7 days" and "the last 6 days" every evening. The newest-first slice below
    // trims the surplus in the daytime case.
    const fromMs = utcToday - (SPREAD_DAYS + 1) * DAY_MS;
    // Bays sharing a Tier-B cell share one read.
    const byCell = new Map<string, SpreadBayDay[]>();
    const inputs: SpreadBayInput[] = [];
    for (const bay of bays) {
      const cell = subAreaWeatherCell(bay, body, 'filter');
      let days = byCell.get(cell.key);
      if (days === undefined) {
        const rows = await ctx.db
          .query('weatherDays')
          .withIndex('by_cell_day', (q) =>
            q.eq('cellKey', cell.key).gte('dayMs', fromMs).lte('dayMs', utcToday),
          )
          .collect();
        // The cell's own today, from its own zone (`cellLocalToday`, the panel's derivation).
        const todayLocal = cellLocalToday(rows, nowMs, cell.lng);
        days = rows
          .filter((r) => r.missing !== true && isCompleteDay(r.hours, r.dayMs, todayLocal))
          .sort((a, b) => b.dayMs - a.dayMs)
          .slice(0, SPREAD_DAYS)
          .map((r) => ({
            dayMs: r.dayMs,
            nightMinTempC: r.nightMinTempC ?? null,
            minTempC: r.minTempC ?? null,
            snowfallCm: r.snowfallCm ?? null,
          }));
        byCell.set(cell.key, days);
      }
      inputs.push({ subAreaId: bay._id, name: bay.name, days });
    }
    // ⚠ Two *readings*, not merely two bays. Every bay with data in one Tier-B cell shares one row
    // set, so a lake whose bays all fall in a single cell (or whose only cell with rows holds them
    // all) would compare a reading with itself and report "similar across the lake's bays" — a
    // claim about variation from a sample that measured none. That is not an honest spread; it is
    // no spread.
    let cellsWithData = 0;
    for (const days of byCell.values()) if (days.length > 0) cellsWithData += 1;
    if (cellsWithData < 2) return null;
    // The sentences are built here, so they are in the reader's own units (D558).
    const units = unitsOf(await getCurrentProfile(ctx));
    const spread = buildSubAreaSpread(inputs, units);
    if (!spread) return null;

    // The sorted bay lists (Workstream 5, call 9), off the discovery digest: one small read per
    // distinct bay cell, and the snow figure comes from the spread's own shared window so the two
    // halves of the panel describe the same days.
    const nightsByCell = new Map<string, number | null>();
    const bayCells = new Map<string, string>();
    for (const bay of bays) bayCells.set(bay._id, subAreaWeatherCell(bay, body, 'filter').key);
    for (const key of new Set(bayCells.values())) {
      const digest = await ctx.db
        .query('weatherCellDigests')
        .withIndex('by_key', (q) => q.eq('cellKey', key))
        .first();
      nightsByCell.set(key, digest ? digest[nightsFieldFor(HARD_FREEZE_NIGHT_F)] : null);
    }
    const shared = spreadSharedDays(inputs);
    spread.rankings = buildBayRankings(
      inputs.map((bay) => ({
        subAreaId: bay.subAreaId,
        name: bay.name,
        chainNights: nightsByCell.get(bayCells.get(bay.subAreaId) ?? '') ?? null,
        snowCm:
          shared !== null && bay.days.length > 0
            ? bay.days
                .filter((d) => shared.has(d.dayMs))
                .reduce((sum, d) => sum + (typeof d.snowfallCm === 'number' ? d.snowfallCm : 0), 0)
            : null,
      })),
      units,
    );
    return spread;
  },
});

/** The days every compared bay has — `buildSubAreaSpread`'s window, recomputed for the snow rank. */
function spreadSharedDays(inputs: readonly SpreadBayInput[]): Set<number> | null {
  const withData = inputs.filter((b) => b.days.length > 0);
  if (withData.length < 2) return null;
  let shared = new Set<number>((withData[0] as SpreadBayInput).days.map((d) => d.dayMs));
  for (const bay of withData.slice(1)) {
    const mine = new Set(bay.days.map((d) => d.dayMs));
    shared = new Set([...shared].filter((d) => mine.has(d)));
  }
  return shared;
}

/**
 * **Operator tool: fill a lake's bay cells at the filter tier, out of season.**
 *
 * The spread reads Tier B, and Tier B is empty until D163's gate opens on a real regional freeze —
 * mid-November, typically. That makes the spread unverifiable on dev for two months of every year,
 * which is how a ranking, its copy and its collapse threshold would otherwise ship against a table
 * nobody can look at. This primes one lake's bays with `pastDays` of real weather so the real panel
 * can be read (founder call, 2026-09-11: Champlain's ~7 Tier-B bay cells, ~7 weighted calls).
 *
 * Metered like every other fetch, and deliberately not reachable from a client: the sweep is the
 * producer in season, and this is a hand tool for the two months it is not.
 */
export const primeSubAreaWeather = internalAction({
  args: { waterBodyId: v.id('waterBodies'), pastDays: v.optional(v.number()) },
  // ⚠ Annotated on purpose: an action that reaches `internal.weatherArchive.*` from inside its own
  // module with an inferred return type is the circular-inference landmine this file already warns
  // about — TypeScript gives up on the whole `api` type and every test in the package loses its types.
  handler: async (
    ctx,
    { waterBodyId, pastDays },
  ): Promise<{ cells: number; days: number; written: Record<string, number | null> }> => {
    const cells: WeatherCell[] = await ctx.runQuery(internal.weatherArchive.subAreaFilterCells, {
      waterBodyId,
    });
    const days = Math.min(MAX_PAST_DAYS, Math.max(1, pastDays ?? SEASON_OPEN_PAST_DAYS));
    const out: Record<string, number | null> = {};
    for (const cell of cells) {
      out[cell.key] = await ingestCellDays(ctx, 'filter', cell, days);
      await rebuildDigestFor(ctx, { cellKey: cell.key, lat: cell.lat, lng: cell.lng });
    }
    return { cells: cells.length, days, written: out };
  },
});

/** The distinct filter-tier cells a lake's live bays occupy. */
export const subAreaFilterCells = internalQuery({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<WeatherCell[]> => {
    const body = await ctx.db.get(waterBodyId);
    if (!body || body.removedAt) return [];
    const bays = await ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_parent', (q) => q.eq('waterBodyId', waterBodyId))
      .collect();
    const byKey = new Map<string, WeatherCell>();
    for (const bay of bays) {
      if (bay.removedAt !== undefined) continue;
      const cell = subAreaWeatherCell(bay, body, 'filter');
      byKey.set(cell.key, cell);
    }
    return [...byKey.values()];
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Workstream 7 (A09): every bay's weather, every day of the season
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Bay rows read per batch of the daily bay append. ~128 live bays on dev, so this is one or two
 * batches; sized like `CELL_BATCH_SIZE` because each row is one Open-Meteo call.
 */
export const BAY_BATCH_SIZE = 40;

/**
 * One page of live bays with the `browse` cell each resolves to (A09 / Workstream 7). Paged on the
 * `by_bay` membership index rather than `waterBodySubAreas` directly, because that index *is* the
 * registry's list of live bays — a delisted bay has no row, and a bay on a delisted lake has none.
 * The bay and its parent are then read to key the cell the way the drawer keys it
 * (`subAreaWeatherCell`), so the cron and the drawer can never fetch two cells for one bay.
 *
 * **Deduped across pages, not just within one** (`seenKeys`). Bays that share a browse cell share
 * its filter cell too — the grids nest — and the index sorts on the filter key, so sharers sit in
 * one run that a page boundary can split; without the carry, the run's cell was fetched again on the
 * next page, every day. The set is the keys fetched so far, bounded by the live bay count.
 */
export const pageBayBrowseCells = internalQuery({
  args: { cursor: v.optional(v.string()), numItems: v.number(), seenKeys: v.array(v.string()) },
  handler: async (
    ctx,
    { cursor, numItems, seenKeys },
  ): Promise<{ cells: WeatherCell[]; continueCursor: string; isDone: boolean }> => {
    const page = await ctx.db
      .query('bodyWeatherCells')
      .withIndex('by_bay', (q) => q.eq('isBay', true))
      .paginate({ cursor: cursor ?? null, numItems });
    const seen = new Set(seenKeys);
    const byKey = new Map<string, WeatherCell>();
    for (const row of page.page) {
      if (row.subAreaId === undefined) continue;
      const bay = await ctx.db.get(row.subAreaId);
      if (!bay || bay.removedAt !== undefined) continue;
      const parent = await ctx.db.get(bay.waterBodyId);
      if (!parent || !isListed(parent)) continue;
      const cell = subAreaWeatherCell(bay, parent, 'browse');
      if (seen.has(cell.key)) continue;
      byKey.set(cell.key, cell);
    }
    return { cells: [...byKey.values()], continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Append `pastDays` of Tier-A weather — days **and** hours, the drawer's own path — to every live
 * bay's cell, in batches that reschedule themselves (A09 / Workstream 7).
 *
 * **Coverage was the gap, never retention.** `weatherDays` is kept for ever (D153), but a bay's
 * browse cell was only ever fetched lazily, on the drawer-open of somebody who picked that bay — so
 * the season's record existed for the bays people looked at and not for the rest, which is
 * precisely the selection bias a post-season station study cannot work around
 * (`plans/backlog/weather-stations.md`, the consumer this exists for; nothing renders it in A09). ~128
 * calls a day in season, against a budget with two million spare.
 *
 * Season-gated by its caller like the filter tier; this function does what it is told, so an
 * operator can run it by hand out of season.
 */
export const refreshBayDays = internalAction({
  args: {
    cursor: v.optional(v.string()),
    pastDays: v.optional(v.number()),
    /** The cells earlier batches already fetched — carried so a shared cell is fetched once. */
    seenKeys: v.optional(v.array(v.string())),
    /** The run this batch reports to (D349, B01-8c); absent for an operator's unrecorded call. */
    cronRun: v.optional(cronRunArg),
  },
  handler: async (
    ctx,
    { cursor, pastDays, seenKeys, cronRun },
  ): Promise<{ done: boolean; cells: number }> => {
    if (await chainStopsHere(ctx, 'append daily bay weather archive', cronRun?.runId)) {
      return { done: true, cells: 0 };
    }
    const seen = seenKeys ?? [];
    const page = await ctx.runQuery(internal.weatherArchive.pageBayBrowseCells, {
      ...(cursor === undefined ? {} : { cursor }),
      numItems: BAY_BATCH_SIZE,
      seenKeys: seen,
    });
    const days = pastDays ?? APPEND_PAST_DAYS;
    const tally = new StepTally();
    // As in `refreshTierDays`: a stopped pacer ends the batch and the run (D355).
    const pacer = new OpenMeteoPacer();
    let handled = 0;
    for (const cell of page.cells) {
      if (pacer.stopped) break;
      handled++;
      // Per-cell isolation, as in `refreshTierDays`: one transport failure must not abandon the
      // batch, and the gap sweep comes back for whatever this missed.
      try {
        tallyIngest(
          tally,
          cell.key,
          await ingestCellDaysReported(ctx, 'browse', cell, days, { hourlyDays: days, pacer }),
        );
      } catch (err) {
        console.warn(`weatherArchive: bay cell ${cell.key} failed`, err);
        tallyIngestThrow(tally, cell.key, days, err);
      }
    }
    tally.add('cells', handled);
    pacerStopLine(tally, pacer, 'bays');
    const next = !pacer.stopped && !page.isDone;
    const so = cronRun ? await endAppendStep(ctx, cronRun, tally, 'bay', next) : undefined;
    if (next) {
      await ctx.scheduler.runAfter(0, internal.weatherArchive.refreshBayDays, {
        cursor: page.continueCursor,
        ...(pastDays === undefined ? {} : { pastDays }),
        // A failed cell counts as seen: the gap sweep is its retry, not the next page.
        seenKeys: [...seen, ...page.cells.map((cell) => cell.key)],
        ...(cronRun && so ? { cronRun: nextCronRun(cronRun, so) } : {}),
      });
      return { done: false, cells: handled };
    }
    // The bays this batch reached: a stopped pacer leaves the rest of the page unasked.
    return { done: true, cells: handled };
  },
});

const maybeRefreshBayTierArgs = {};

/**
 * The daily bay tick (A09 / Workstream 7): gate on the same season-open signal as Tier B (D161),
 * then start the batched bay append. Cold-start reaches back a fortnight, judged by whether the
 * *browse* tier holds yesterday at all — the same test `maybeRefreshFilterTier` makes on its tier.
 *
 * (Its body is exported as `maybeRefreshBayTierHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function maybeRefreshBayTierHandler(
  ctx: ActionCtx,
  _args: Record<string, never> = {},
  tick?: CronTickContext,
): Promise<AppendTickResult> {
  const now = Date.now();
  const gate = await ctx.runQuery(internal.weatherArchive.isSweepSeasonOpen, { nowMs: now });
  if (!gate.open) {
    return {
      started: false,
      season: gate.season,
      reason: gate.closesOn === null ? 'season not open' : `season closed ${gate.closesOn}`,
      cronReport: { worked: false },
    };
  }
  const cold = !(await ctx.runQuery(internal.weatherArchive.tierHasDay, {
    tier: 'browse',
    dayMs: todayKey(now) - DAY_MS,
  }));
  const pastDays = cold ? SEASON_OPEN_PAST_DAYS : APPEND_PAST_DAYS;
  return await runAppendHead(ctx, tick, {
    job: 'append daily bay weather archive',
    season: gate.season,
    pastDays,
    registry: null,
    noun: 'bay',
    first: (cronRun) =>
      ctx.runAction(internal.weatherArchive.refreshBayDays, {
        pastDays,
        ...(cronRun ? { cronRun } : {}),
      }),
  });
}

/** What an append's tick returns: the old fields, and its run's report (B01-8c). */
type AppendTickResult = {
  started: boolean;
  season: string;
  pastDays?: number;
  reason?: string;
  cronReport: CronReport;
};

/**
 * **An append's head** (D349): opens the run, runs the first batch inline as before — carrying the
 * run, so it and every batch it schedules add to it — and ends its own branch (the dispatcher's merge
 * of the returned report, or its own last step when there is no tick). A run already going (`busy`)
 * skips a manual press (a second chain would ask Open-Meteo for the same cells twice) and leaves a
 * cron tick to do its work unrecorded (`runOf`); a run that couldn't be opened runs the batch
 * unreported, exactly as before runs were recorded.
 */
async function runAppendHead(
  ctx: ActionCtx,
  tick: CronTickContext | undefined,
  head: {
    job: string;
    season: string;
    pastDays: number;
    registry: number | null;
    noun: 'cell' | 'bay';
    first: (cronRun: CronRunArg | undefined) => Promise<unknown>;
  },
): Promise<AppendTickResult> {
  const base = { started: true, season: head.season, pastDays: head.pastDays };
  const detail = `${head.pastDays}-day append`;
  // What is known at the start rides the open itself, once (never a batch's step too).
  const counts: Record<string, number> = { pastDays: head.pastDays };
  if (head.registry !== null) counts.registry = head.registry;
  const runId = runOf(
    await openChainRun(ctx, tick, { job: head.job, season: head.season, detail, counts }),
    tick,
  );
  if (runId === 'skip') {
    return {
      started: false,
      season: head.season,
      reason: 'a run is still going',
      cronReport: BUSY_REPORT,
    };
  }
  if (runId === null) {
    await head.first(undefined);
    return { ...base, cronReport: { worked: true, season: head.season, detail } };
  }
  const startLine =
    head.registry === null
      ? `${detail} · ${head.noun === 'bay' ? 'every live bay' : 'every registered cell'}`
      : `${detail} · ${fmt(head.registry)} ${head.noun}s registered`;
  try {
    await openChainBranch(ctx, runId, 1, [stageLine(startLine)]);
    await head.first({ runId, step: 1 });
  } catch (err) {
    throw await failHead(ctx, tick, runId, err, { season: head.season });
  }
  return {
    ...base,
    cronReport: await closeHead(ctx, tick, runId, { season: head.season, detail }),
  };
}

export const maybeRefreshBayTier = internalAction({
  args: maybeRefreshBayTierArgs,
  handler: maybeRefreshBayTierHandler,
});
