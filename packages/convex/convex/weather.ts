/**
 * Open-Meteo "weather-since" fetch + cache (Phase 10 / D19 / D56). The one new piece of infra the strip
 * and the decay model both ride on.
 *
 * **Forecast API with `past_days`, never the archive.** The historical archive is ERA5-backed and lags
 * ~5 days, but every window here is *recent* (a report from yesterday, a hazard's last few days). The
 * forecast endpoint's `past_days` (≤ 92) reaches right up to `now`, and 92 days comfortably covers the
 * longest window any consumer needs (the report strip's ≤ 14-day cap and the hazard/decay 7-day
 * lookback). So one endpoint serves both; the archive is never worth a second integration. See
 * `plans/phases/10-weather.md` §2.
 *
 * Like `isochrones.ts`, the outbound HTTP call lives in an **action** (no direct db access): it reads the
 * cache via an internal query and writes it via an internal mutation. The strip calls
 * `getWeatherSinceForBody` on drawer-open — a query can't fetch, so a read-only strip would silently never
 * fill on the hazard-free bodies the decay cron (§6) skips. `resolveWeatherSince` is the shared resolver
 * the cron + conditions auto-fill reuse.
 */

import {
  bandForCoord,
  type FetchFailure,
  FORECAST_PLAN_DAYS,
  type ForecastHour,
  type ForecastPayload,
  HAZARD_WEATHER_LOOKBACK_DAYS,
  type HourlyWeather,
  type LatLng,
  standInBase,
  subAreaWeatherPoint,
  summarizeWeatherSince,
  toForecastHour,
  utcOffsetSecondsAt,
  viewerDriveTime,
  type WeatherCell,
  type WeatherSinceSummary,
} from '@skating/core';
import type { Infer } from 'convex/values';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import { action, internalMutation, internalQuery } from './_generated/server';
import { meterOpenMeteo, openMeteoCallWeight, recordApiCall } from './lib/apiMeter';
import { getCurrentProfile } from './lib/auth';
import { liveSubAreaOf, resolveSurvivor } from './lib/bodies';
import { assertUnderCeilingInAction, takeLimitInAction } from './lib/limits';
import { type OpenMeteoPacer, openMeteoGet } from './lib/openMeteo';
import {
  bodyWeatherCell,
  defaultSampleAnchor,
  hazardCenter,
  subAreaWeatherCell,
} from './lib/sampling';
import { forecastHour, weatherSinceSummary } from './lib/validators';

// The validator and the core type must stay structurally identical — assert it at compile time so drift
// in either is a build error, not a silent DB/runtime mismatch.
type SummaryFromValidator = Infer<typeof weatherSinceSummary>;
const _assertSummaryForward: WeatherSinceSummary = null as unknown as SummaryFromValidator;
const _assertSummaryReverse: SummaryFromValidator = null as unknown as WeatherSinceSummary;
void _assertSummaryForward;
void _assertSummaryReverse;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Open-Meteo forecast `past_days` ceiling — and therefore D153's lazy-backfill horizon. */
export const MAX_PAST_DAYS = 92;
/**
 * Forward days the *default* fetch asks for — two, not one, so a 12-hour horizon survives a day
 * boundary (A06c §2.5b). The drawer's forecast passes `FORECAST_PLAN_DAYS` (7) instead; this default
 * serves the archive backfill, the decay cron and the contradiction checker, none of which read a
 * forward hour, and bumping it here would move the 92-day backfill from 7 to 8 billing units for
 * nothing (A06h Workstream 4, founder call 13).
 */
const FORECAST_DAYS = 2;
/** The provider name `externalApiCalls` meters this path under (D158). */
export const OPEN_METEO_PROVIDER = 'open-meteo';
/**
 * **A provider's stand-in for a proof on a throwaway local backend** (B01-8c; as `IMAGERY_STAC_URL`
 * is for the imagery poll): the base URL `env[name]` names, or `null` for the real provider.
 *
 * ⚠ **It can't be set by accident on a real deployment.** It is honored only when it is a plain
 * `http:` URL on this machine's loopback (`127.0.0.1`, `localhost`, `::1`) **and** the deployment
 * itself is local — `CONVEX_CLOUD_URL` unset (a test) or a loopback URL (an anonymous local
 * backend). On a cloud deployment (`https://….convex.cloud`) a value is ignored and logged by name, so
 * a stray `convex env set` can never send real traffic anywhere but the real provider. The rule is
 * core's (`standInBase`), which Open-Meteo's route (`lib/openMeteo`) reads too, so the NWS stand-in
 * and Open-Meteo's can't disagree.
 */
export function standInBaseUrl(
  name: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return standInBase(env[name], env.CONVEX_CLOUD_URL, name);
}

/**
 * **What one cache-missing weather-since fetch came to** (B01-8c): filled by
 * `fetchOpenMeteoHourly` when a caller passes it (the hazard decay cron, for its run's report), left
 * alone on a cache hit. `weighted` is ×10, an integer, as every run count is.
 */
export interface OpenMeteoFetchReport {
  calls: number;
  weighted: number;
  fetchMs: number;
  /** Set when the fetch failed or came back with no usable past hour. */
  failure?: { failure: FetchFailure; text: string };
  /**
   * The run's pacer (`lib/openMeteo`), shared by every fetch the run makes: after a 429 it waits,
   * and when waiting wouldn't help it stops the run's asking. Absent: no pacing, as before.
   */
  pacer?: OpenMeteoPacer;
}

/**
 * The hourly variables every weather fetch asks for.
 *
 * ⚠ **This list crosses Open-Meteo's 10-variable billing threshold, deliberately.** Their weighting
 * is roughly `ceil(days / 14) × (variables / 10)`, so the eleventh variable makes every call cost
 * 1.1×. `wind_direction_10m` earns it alone: multiplied against a body's `fetchProfileM` it is what
 * turns "it was windy" into "the wind ran the full 3.2 km fetch", which is the difference between
 * black ice and a rippled surface nobody wants to skate (A06h Workstream 3). The cost is counted, not
 * guessed — see `externalApiCalls` and D158.
 *
 * ## ⚠ `weather_code` is the twelfth, and it costs ~9% on every weather call in the app
 *
 * Including the corpus-wide Tier-B sweep, which is most of the traffic. Founder call, A06h Workstream
 * D, made with that number stated. What it buys is **precipitation typing that no combination of the
 * other variables can produce**: sleet, ice pellets, freezing drizzle and freezing rain are all
 * "some precipitation near 0°C" to `rain` + `snowfall` + `temperature_2m`.
 *
 * **What it does not buy is a visible texture.** At the timeline's real density — ~2.2 px per hour
 * over a week, ~0.5 px at thirty days — a two-hour sleet event is four pixels, and no fill or hatch
 * separates five classes at that size. The value lands entirely in the **scrub readout**, which has
 * room to say "3 PM — freezing rain" in words. Anyone later wondering what the 9% bought should look
 * there and not at the drawing; and anyone tempted to drop the variable should know the drawing will
 * look identical afterwards while the readout quietly starts guessing.
 *
 * The fallback is real, not a stub: `precipitationKind` still derives freezing rain from liquid at or
 * below 0°C, so archive rows written before this variable existed keep their hatch.
 */
export const HOURLY_VARS = [
  'temperature_2m',
  'precipitation',
  'rain',
  'snowfall',
  'snow_depth',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'cloud_cover',
  'sunshine_duration',
  'shortwave_radiation',
  'weather_code',
] as const;

function hourBucket(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

// The cache key now comes from `weatherCellFor` in core (D152), reached through `bodyWeatherCell` so
// all four consumers resolve one body to one entry. The old `samplePointKeyFor` — `toFixed(3)`, ~110 m
// — produced 24,832 distinct keys for 24,948 bodies and is gone.

const EMPTY_SUMMARY = summarizeWeatherSince([]);

/** Open-Meteo's hourly response shape (only the fields we request; each var array is number-or-null). */
interface OpenMeteoResponse {
  utc_offset_seconds?: number;
  /** The IANA zone resolved under `timezone=auto` — `America/New_York`. */
  timezone?: string;
  hourly?: {
    time?: number[]; // unix seconds (UTC), because we request `timeformat=unixtime`
    [key: string]: (number | null)[] | number[] | undefined;
  };
}

/** A required numeric field defaults to 0 when Open-Meteo returns null for the hour. */
function num(x: number | null | undefined): number {
  return typeof x === 'number' ? x : 0;
}

/**
 * The split return: hours at or before `nowMs`, and hours after it.
 *
 * **The two arrays are the D74 wall, and they are separate on purpose (A06c §2.5b).** `past` is what
 * every calculation reads — the decay cron, the bounty gate, the contradiction settle — and its
 * reproducibility depends on it containing only observations. `forecast` is render-only. Returning
 * one array with a timestamp filter each caller must remember to apply would put that guarantee in
 * every call site instead of in the type, and the failure mode is silent: a hazard whose confidence
 * decayed on a forecast that did not happen cannot be re-derived afterwards, and nothing would say so.
 */
interface OpenMeteoHours {
  past: HourlyWeather[];
  forecast: HourlyWeather[];
  /**
   * `utc_offset_seconds × 1000` — the shift already baked into every `startMs` above.
   *
   * Returned rather than recovered downstream because the forecast horizon is applied against these
   * local-shifted timestamps, and this region sits 4–5 hours off UTC: comparing them to a UTC `now`
   * slides the whole strip by most of its own length. Deriving the offset from the first hour's
   * timestamp instead would work until the hour Open-Meteo returns a gap at the front, and then it
   * would be wrong by exactly one hour with nothing to show for it.
   */
  utcOffsetMs: number;
}

/**
 * Fetch the hourly series around `nowMs` at a point, mapped to `HourlyWeather`. Returns `null`
 * on any failure (the caller then fails open — empty summary, no cache write, retried next drawer-open).
 * `startMs` (local, for night-bucketing) = unix + `utc_offset_seconds`; window filtering uses absolute UTC.
 *
 * Past hours span [windowStartMs, nowMs]; forward hours span (nowMs, +∞), trimmed to a horizon by
 * the client (`summarizeForecast`, `buildForecastPlan`) rather than here, so this stays a transport
 * function with no policy in it.
 */
async function fetchOpenMeteoHourly(
  ctx: ActionCtx,
  cell: WeatherCell,
  windowStartMs: number,
  nowMs: number,
  forecastDays: number = FORECAST_DAYS,
  report?: OpenMeteoFetchReport,
): Promise<OpenMeteoHours | null> {
  // Open-Meteo anchors `past_days` to the REAL current date, so size it from `Date.now()`, never from the
  // window end `nowMs` (which a caller may set in the past — e.g. the contradiction settle passes the older
  // report's skate time). Sizing from `nowMs` would make the returned series start at `realNow − (nowMs −
  // windowStart)`, silently dropping the earliest `(realNow − nowMs)` of the intended window and biasing
  // `weatherExplainsIceChange` toward under-firing (over-flagging honest "the ice changed" reports). The
  // window filter below still trims the top at `nowMs`. `Date.now() ≥ nowMs` always, so this only ever
  // widens the fetch enough to cover the whole window.
  const pastDays = Math.min(
    MAX_PAST_DAYS,
    Math.max(1, Math.ceil((Date.now() - windowStartMs) / DAY_MS)),
  );
  const params = new URLSearchParams({
    // **The cell's snapped center, never the body's own coordinates (D152).** Two bodies that share
    // a cache key must produce the identical request, or the shared entry describes whichever of
    // them fetched first.
    latitude: String(cell.lat),
    longitude: String(cell.lng),
    hourly: HOURLY_VARS.join(','),
    past_days: String(pastDays),
    // **Two days, not one, and this is the entire cost of B5b.** One day was already here so the
    // series included today's elapsed hours up to now; the forward hours arrived in that same
    // response and were thrown away by the window filter. Asking for two means the 12-hour horizon
    // survives a day boundary, so an evening skater still sees tomorrow morning. Same endpoint, same
    // variables, same attribution, no new provider and no new quota — D74 holds untouched, because
    // this is still Open-Meteo and there is no second opinion being blended.
    forecast_days: String(forecastDays),
    timezone: 'auto',
    timeformat: 'unixtime',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });
  // **Elevation is the other half of D152's key.** Open-Meteo lapse-rate-downscales temperature to
  // whatever elevation it is given, and a Green Mountain valley lake can sit 400 m below its grid
  // cell's mean — several degrees, across freezing, which is the only threshold this app cares
  // about. We send the *band center* the key was built from, not the body's exact elevation, so the
  // request and the key describe the same thing. Absent ⇒ send nothing and let Open-Meteo use its own
  // model elevation, which the key records as an unbanded cell.
  if (cell.elevationM !== undefined) params.set('elevation', String(cell.elevationM));

  let json: OpenMeteoResponse;
  const fetchStart = Date.now();
  let timed = false;
  // A pacer's pause before the request is no time spent fetching (D355): taken off `fetchMs`.
  let waitedMs = 0;
  const timeIt = () => {
    if (report && !timed) report.fetchMs += Math.max(0, Date.now() - fetchStart - waitedMs);
    timed = true;
  };
  const failed = (failure: FetchFailure, text: string) => {
    timeIt();
    if (report) report.failure = { failure, text };
    return null;
  };
  try {
    // Metered just before it is sent (`openMeteoGet`), so a request that then fails still counts
    // against the day: what D158's trigger needs to know is what we *asked* Open-Meteo for, and a
    // failed call consumed quota just the same. Never a limiter — see the `externalApiCalls`
    // docblock. A request the run's pacer stopped, or a misconfigured route, is neither sent nor
    // metered nor counted.
    const answer = await openMeteoGet('forecast', params, {
      meter: async () => {
        if (report) {
          report.calls += 1;
          report.weighted += Math.round(
            openMeteoCallWeight(HOURLY_VARS.length, pastDays + forecastDays) * 10,
          );
        }
        await meterOpenMeteo(ctx, HOURLY_VARS.length, pastDays + forecastDays);
      },
      ...(report?.pacer ? { pacer: report.pacer } : {}),
    });
    waitedMs = answer.waitedMs ?? 0;
    if (!answer.ok) {
      console.warn(`Open-Meteo request failed: ${answer.text}`);
      return failed(answer.failure, answer.text);
    }
    json = (await answer.res.json()) as OpenMeteoResponse;
  } catch (err) {
    console.warn('Open-Meteo request threw', err);
    return failed({ error: err }, err instanceof Error ? err.message || err.name : String(err));
  }
  timeIt();

  const time = json.hourly?.time;
  if (!Array.isArray(time)) return failed({ empty: true }, 'Open-Meteo answered with no hours');

  // ⚠ **One offset per response, and the response spans a week.** Open-Meteo stamps a single
  // `utc_offset_seconds`; both DST transitions fall inside a skating season, so a 7-day forecast
  // fetched in the week of one would shift every hour after it by the wrong offset — labels, day
  // cuts, episode clocks, day/night symbols, all an hour off and all plausible. Each hour is shifted
  // by the offset *in force at that hour* when the zone is known (the archive learned the same
  // lesson as `weatherDays.timeZone`); the response-wide value is the fallback, and it is what the
  // returned `utcOffsetMs` still means — the offset at `nowMs`, which is what a client shifts its
  // own clock by.
  const responseOffsetMs = (json.utc_offset_seconds ?? 0) * 1000;
  const zone = typeof json.timezone === 'string' ? json.timezone : null;
  const offsetAt = (instantMs: number): number => {
    const s = zone === null ? null : utcOffsetSecondsAt(instantMs, zone);
    return s === null ? responseOffsetMs : s * 1000;
  };
  const offsetMs = offsetAt(nowMs);
  const col = (k: string) => json.hourly?.[k] as (number | null)[] | undefined;
  const temp = col('temperature_2m');
  const precip = col('precipitation');
  const rain = col('rain');
  const snowfall = col('snowfall');
  const snowDepth = col('snow_depth');
  const wind = col('wind_speed_10m');
  const gust = col('wind_gusts_10m');
  const cloud = col('cloud_cover');
  const sunshine = col('sunshine_duration');
  const shortwave = col('shortwave_radiation');
  // Both already paid for on every call (see `HOURLY_VARS`) and, until the planner, parsed only by
  // the archive's `fetchLocalHourly`. The forecast cards need the code for their symbol.
  const dir = col('wind_direction_10m');
  const weatherCode = col('weather_code');

  const out: HourlyWeather[] = [];
  const forecast: HourlyWeather[] = [];
  for (let i = 0; i < time.length; i++) {
    const ts = time[i];
    if (typeof ts !== 'number') continue;
    const tsMs = ts * 1000;
    // Below the window start is neither past-we-asked-for nor future — drop it outright.
    if (tsMs < windowStartMs) continue;
    const isForecast = tsMs > nowMs; // window filter (absolute UTC); above `nowMs` is the forward half
    const t = temp?.[i];
    if (typeof t !== 'number') continue; // no temperature ⇒ unusable hour

    const h: HourlyWeather = {
      startMs: tsMs + offsetAt(tsMs), // local ms → correct night bucketing
      utcMs: tsMs,
      temperatureC: t,
      precipitationMm: num(precip?.[i]),
      windSpeedKph: num(wind?.[i]),
    };
    const rainV = rain?.[i];
    if (typeof rainV === 'number') h.rainMm = rainV;
    const snowfallV = snowfall?.[i];
    if (typeof snowfallV === 'number') h.snowfallCm = snowfallV;
    const snowDepthV = snowDepth?.[i];
    if (typeof snowDepthV === 'number') h.snowDepthM = snowDepthV;
    const gustV = gust?.[i];
    if (typeof gustV === 'number') h.windGustKph = gustV;
    const cloudV = cloud?.[i];
    if (typeof cloudV === 'number') h.cloudCoverPct = cloudV;
    const sunshineV = sunshine?.[i];
    if (typeof sunshineV === 'number') h.sunshineSeconds = sunshineV;
    const shortwaveV = shortwave?.[i];
    if (typeof shortwaveV === 'number') h.shortwaveWm2 = shortwaveV;
    const dirV = dir?.[i];
    if (typeof dirV === 'number') h.windDirectionDeg = dirV;
    const wcV = weatherCode?.[i];
    if (typeof wcV === 'number') h.weatherCode = wcV;
    if (isForecast) forecast.push(h);
    else out.push(h);
  }
  // A 200 that yields zero usable hours (Open-Meteo's most recent hours can lag a live window) is a soft
  // failure, not a real "no weather" result — the sub-hour-window case is already handled upstream before
  // we ever fetch. Return `null` so the caller fails open and DOESN'T cache it, and the next drawer-open /
  // cron tick retries instead of serving a blank strip for the rest of the hour bucket.
  //
  // **Emptiness is judged per half by the caller, not here.** This transport says "nothing usable
  // came back at all"; whether an empty `past` is a soft failure is `resolveWeatherSince`'s rule and
  // whether an empty `forecast` is one is `resolveForecast`'s. Collapsing them here would let a
  // response carrying forward hours but no past ones look like a success to the decay path, which
  // would then cache an empty summary — the precise failure this comment was written about.
  if (out.length === 0 && forecast.length === 0) {
    return failed({ empty: true }, 'Open-Meteo answered with no usable hour');
  }
  return { past: out, forecast, utcOffsetMs: offsetMs };
}

/**
 * Meter one Open-Meteo request (D158). Separate from the cache writes because a *failed* fetch still
 * consumed quota and still needs counting, and the cache write only happens on success.
 */
export const recordOpenMeteoCallMutation = internalMutation({
  args: { weightedCalls: v.number(), nowMs: v.number() },
  handler: async (ctx, { weightedCalls, nowMs }) => {
    await recordApiCall(ctx, OPEN_METEO_PROVIDER, weightedCalls, nowMs);
  },
});

/** Read a cached summary for an exact (key, window) triple, or null on miss. */
export const readWeatherCache = internalQuery({
  args: {
    samplePointKey: v.string(),
    windowStartMs: v.number(),
    windowEndBucketMs: v.number(),
  },
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query('weatherCache')
      .withIndex('by_key', (q) =>
        q
          .eq('samplePointKey', a.samplePointKey)
          .eq('windowStartMs', a.windowStartMs)
          .eq('windowEndBucketMs', a.windowEndBucketMs),
      )
      .first();
    return row?.summary ?? null;
  },
});

/** Upsert a cached summary (idempotent on the key triple). */
export const writeWeatherCache = internalMutation({
  args: {
    samplePointKey: v.string(),
    windowStartMs: v.number(),
    windowEndBucketMs: v.number(),
    summary: weatherSinceSummary,
    fetchedAt: v.number(),
  },
  handler: async (ctx, a) => {
    const existing = await ctx.db
      .query('weatherCache')
      .withIndex('by_key', (q) =>
        q
          .eq('samplePointKey', a.samplePointKey)
          .eq('windowStartMs', a.windowStartMs)
          .eq('windowEndBucketMs', a.windowEndBucketMs),
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { summary: a.summary, fetchedAt: a.fetchedAt });
    } else {
      await ctx.db.insert('weatherCache', a);
    }
  },
});

/**
 * Resolve a strip's weather window from a **server-validated entity**, never a client-supplied timestamp
 * (§3 resource guard). The strip fetches by `reportId` or `hazardId`; the server reads the entity's real
 * skate time / last-confirmed time and its body's sample point, so a caller can't mint arbitrary windows
 * to amplify Open-Meteo fetches + `weatherCache` inserts — the reachable window set is exactly the reports
 * / hazards that actually exist and are user-visible (Convex ids are unguessable, so an account only ever
 * reaches what it can already see). Sample point resolved the **same way the decay cron does** (§5) so the
 * strip and decay share one cache entry.
 *
 * Window start matches the decay cron / `reportStripState` exactly: a report uses its skate time; a hazard
 * uses `max(lastConfirmedAt, now − lookback)`. Returns `null` (⇒ a blank strip) when the entity is missing,
 * not user-visible, or its body is gone.
 */
export const resolveStripAnchor = internalQuery({
  args: {
    reportId: v.optional(v.id('reports')),
    hazardId: v.optional(v.id('hazards')),
  },
  handler: async (ctx, { reportId, hazardId }) => {
    const now = Date.now();
    let waterBodyId: Id<'waterBodies'>;
    let startMs: number;
    let near: { lat: number; lng: number };
    if (reportId !== undefined) {
      const report = await ctx.db.get(reportId);
      if (!report) return null;
      if (report.moderationStatus !== 'visible') return null;
      waterBodyId = report.waterBodyId;
      startMs = report.skateEndTime;
      near = report.point;
    } else if (hazardId !== undefined) {
      const hazard = await ctx.db.get(hazardId);
      if (!hazard) return null;
      // Same visibility gate the hazard drawer uses — a moderator-hidden pin has no strip (it doesn't
      // render), so it can't drive a fetch either. **Supersession is no longer part of that gate**
      // (D53 amendment, A05c): a promoted pin still renders, still opens, and still shows how the
      // weather has moved since it was last confirmed, because it is still a sighting on a date.
      if (hazard.moderationStatus !== 'visible') return null;
      waterBodyId = hazard.waterBodyId;
      startMs = Math.max(hazard.lastConfirmedAt, now - HAZARD_WEATHER_LOOKBACK_DAYS * DAY_MS);
      near = hazardCenter(hazard);
    } else {
      return null;
    }
    // `resolveSurvivor` for the same reason `weatherAlerts.listForBody` uses it: every other
    // per-body read in the codebase follows a merge, and a sample point taken from a tombstone's row
    // is a forecast for whichever duplicate happened to lose.
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body || body.removedAt) return null;
    // The cell, not the point — see `bodyWeatherCell`. Returning coordinates here is what would let
    // this call site and the decay cron key into different entries for the same body (D152).
    return { cell: bodyWeatherCell(body, 'browse', near), startMs };
  },
});

/**
 * Hard ceiling on how far back a weather window may start. Every legitimate window sits far inside it —
 * the report strip renders only for reports 6h–**14d** old (`reportStripState`), the hazard/decay window
 * is ≤7d, the bounty gate ≤6d — so clamping here never clips a real strip. What it *does* cap is the
 * number of distinct hourly cache keys any one caller can mint by pushing `startMs` into the arbitrary
 * past: without it, an (even authenticated) client could enumerate unbounded windows for a discoverable
 * body, each triggering an Open-Meteo fetch + a persistent `weatherCache` insert until real strips/decay
 * refreshes are throttled. Applied at the shared resolver so the strip, decay cron and bounty gate all
 * clamp identically → the same window→key (§5 consistency preserved).
 */
export const WEATHER_WINDOW_MAX_LOOKBACK_MS = 30 * DAY_MS;

/**
 * Asked before a weather fetch a person's call would make (B07-2); throws to hold the fetch back.
 * A cache hit never asks it, so it costs nothing.
 */
export type WeatherGate = () => Promise<void>;

/**
 * **The gate on weather a person asks for** (B07-2): Open-Meteo's day at its ceiling refuses it,
 * else it is one of the person's 200 fetches a day. Throws the coded refusal, which the clients show
 * as a toast. Only the person-facing actions pass it: the hazard decay refresh, the weather alerts,
 * the archive's crons and the contradiction settle never do, so safety work runs past the ceiling.
 */
export function personWeatherGate(ctx: ActionCtx): WeatherGate {
  return async () => {
    await assertUnderCeilingInAction(ctx, 'open-meteo');
    await takeLimitInAction(ctx, 'weatherMiss');
  };
}

/**
 * Resolve the weather-since summary for a point + window, cache-first. Shared by the strip action, the
 * decay cron (§6), and the bounty/contradiction gates (§7). Returns:
 *   - a summary (possibly the empty one) when the window is valid — cached for the hour bucket;
 *   - the **empty** summary, uncached, when the window isn't a full hour yet (a real "no weather" result);
 *   - **`null`** when the fetch itself failed (network/HTTP/empty-200) — a distinct "couldn't tell" that
 *     callers fail open on WITHOUT caching, so the next call retries. The decay cron relies on this to
 *     avoid overwriting a good multiplier (and blocking retry) on a transient blip.
 */
export async function resolveWeatherSince(
  ctx: ActionCtx,
  cell: WeatherCell,
  startMs: number,
  nowMs: number,
  /** Filled with what a cache-missing fetch came to (B01-8c); a cache hit leaves it alone. */
  report?: OpenMeteoFetchReport,
  /** A person's call: asked on a cache miss, before the fetch ({@link personWeatherGate}). */
  gate?: WeatherGate,
): Promise<WeatherSinceSummary | null> {
  const windowStartMs = hourBucket(Math.max(startMs, nowMs - WEATHER_WINDOW_MAX_LOOKBACK_MS));
  const windowEndBucketMs = hourBucket(nowMs);
  if (windowStartMs >= windowEndBucketMs) return EMPTY_SUMMARY; // no full hour of window yet

  const samplePointKey = cell.key;
  const cached = await ctx.runQuery(internal.weather.readWeatherCache, {
    samplePointKey,
    windowStartMs,
    windowEndBucketMs,
  });
  if (cached) return cached;

  if (gate) await gate();
  const hourly = await fetchOpenMeteoHourly(ctx, cell, windowStartMs, nowMs, FORECAST_DAYS, report);
  if (hourly === null) return null; // fetch failed — don't cache, let the caller retry next time
  // **`.past` only, and never `.forecast` (D74).** Everything downstream of this line is a
  // calculation whose result must be re-derivable from what actually happened — the decay
  // multiplier, the bounty gate, the contradiction settle. A forward hour reaching
  // `summarizeWeatherSince` would make all three unreproducible after the fact and nothing would
  // report it. The soft-failure rule below is unchanged: an empty past half is still "couldn't
  // tell", regardless of how many forward hours came with it.
  if (hourly.past.length === 0) {
    if (report) {
      report.failure = { failure: { empty: true }, text: 'Open-Meteo answered with no past hour' };
    }
    return null;
  }

  const summary = summarizeWeatherSince(hourly.past);
  await ctx.runMutation(internal.weather.writeWeatherCache, {
    samplePointKey,
    windowStartMs,
    windowEndBucketMs,
    summary,
    fetchedAt: nowMs,
  });
  return summary;
}

// The stored hour (`lib/validators.forecastHour`, shared with the schema) and core's `ForecastHour`
// must stay structurally identical — asserted at compile time, both directions, like the summary.
type ForecastHourFromValidator = Infer<typeof forecastHour>;
const _assertForecastHourForward: ForecastHour = null as unknown as ForecastHourFromValidator;
const _assertForecastHourReverse: ForecastHourFromValidator = null as unknown as ForecastHour;
void _assertForecastHourForward;
void _assertForecastHourReverse;

/**
 * Read a cached forecast for a sample point + hour bucket, or null on miss.
 *
 * **A row holding fewer forward days than asked for is a miss.** The cache key is the hour bucket,
 * so in the hour after the planner ships every popular lake would otherwise answer a 7-day request
 * with the 2-day row the strip wrote — silently, as five empty day cards. Rows from before the
 * planner carry no `forecastDays` at all and read as the 2 they were.
 */
export const readForecastCache = internalQuery({
  args: { samplePointKey: v.string(), forecastBucketMs: v.number(), forecastDays: v.number() },
  handler: async (ctx, a): Promise<{ hours: ForecastHour[]; utcOffsetMs: number } | null> => {
    const row = await ctx.db
      .query('weatherForecastCache')
      .withIndex('by_key', (q) =>
        q.eq('samplePointKey', a.samplePointKey).eq('forecastBucketMs', a.forecastBucketMs),
      )
      .first();
    if (!row) return null;
    if ((row.forecastDays ?? FORECAST_DAYS) < a.forecastDays) return null;
    if (row.utcOffsetMs === undefined) return null; // pre-planner row: nothing can shift `now` onto it
    return { hours: row.hours, utcOffsetMs: row.utcOffsetMs };
  },
});

/** Upsert a cached forecast (idempotent on the key pair). */
export const writeForecastCache = internalMutation({
  args: {
    samplePointKey: v.string(),
    forecastBucketMs: v.number(),
    forecastDays: v.number(),
    utcOffsetMs: v.number(),
    hours: v.array(forecastHour),
    fetchedAt: v.number(),
  },
  handler: async (ctx, a) => {
    const existing = await ctx.db
      .query('weatherForecastCache')
      .withIndex('by_key', (q) =>
        q.eq('samplePointKey', a.samplePointKey).eq('forecastBucketMs', a.forecastBucketMs),
      )
      .first();
    // `replace`, not `patch`: a pre-planner row carries the strip's derived fields
    // (`precipStartsMs` …) that nothing writes any more, and a patch would leave them describing
    // a shorter series than the one now stored.
    if (existing) await ctx.db.replace(existing._id, a);
    else await ctx.db.insert('weatherForecastCache', a);
  },
});

/**
 * Resolve the forward forecast for a point, cache-first (A06c §2.5b; seven days since A06h §4).
 *
 * **The window it asks for is one hour of past, and that is not waste.** Open-Meteo's `past_days`
 * has a floor of 1, so the smallest honest request already spans today; asking for a one-hour window
 * costs exactly what asking for none would, and it keeps this on the identical code path as the
 * weather-since fetch rather than adding a second, subtly-different request builder.
 *
 * **Seven forward days cost what two did.** `past_days: 1` + 7 = 8 days is one billing unit, the
 * same as 1 + 2 was; the difference is ~150 more hours in the row, and the row is pruned hourly.
 *
 * Returns `null` when the fetch failed, so the caller fails open and the next drawer-open retries —
 * the same contract as `resolveWeatherSince`, and for the same reason: caching a blank strip for an
 * hour because of a transient blip is worse than fetching twice.
 */
export async function resolveForecast(
  ctx: ActionCtx,
  cell: WeatherCell,
  nowMs: number,
  /** A person's call: asked on a cache miss, before the fetch ({@link personWeatherGate}). */
  gate?: WeatherGate,
): Promise<{ hours: ForecastHour[]; utcOffsetMs: number } | null> {
  const samplePointKey = cell.key;
  const forecastBucketMs = hourBucket(nowMs);
  const cached = await ctx.runQuery(internal.weather.readForecastCache, {
    samplePointKey,
    forecastBucketMs,
    forecastDays: FORECAST_PLAN_DAYS,
  });
  if (cached) return cached;

  if (gate) await gate();
  const hourly = await fetchOpenMeteoHourly(
    ctx,
    cell,
    hourBucket(nowMs - HOUR_MS),
    nowMs,
    FORECAST_PLAN_DAYS,
  );
  if (hourly === null || hourly.forecast.length === 0) return null;

  // Stored ascending, from the hour in progress forward; the horizon (12 h for the strip, 7 d for
  // the planner) is a client decision applied against these same hours, so nothing is trimmed here.
  //
  // **The hour in progress rides along, and it comes from `past`.** `fetchOpenMeteoHourly` files
  // an hour by its start, so the one the reader is standing in (started at or before `nowMs`) is
  // on the observation side of the split — yet it is the card the planner opens on, and it is where
  // a 30-minute arrival lands for the first half of every hour. Carrying it here is render-only,
  // like everything in this row; D74 is about a *forward* hour reaching a calculation, and nothing
  // about an elapsed one reaching a card. The strip still starts at the next full hour
  // (`summarizeForecast` drops anything that began before now), so its line is unchanged.
  const hours: ForecastHour[] = [];
  for (const h of [...hourly.past, ...hourly.forecast]) {
    if (h.startMs === undefined) continue;
    // `startMs` is local-shifted; undo the shift to compare against the UTC `nowMs`.
    if (h.startMs - hourly.utcOffsetMs + HOUR_MS <= nowMs) continue; // fully elapsed
    hours.push(toForecastHour(h, h.startMs));
  }
  hours.sort((a, b) => a.startMs - b.startMs);
  if (hours.length === 0) return null;

  await ctx.runMutation(internal.weather.writeForecastCache, {
    samplePointKey,
    forecastBucketMs,
    forecastDays: FORECAST_PLAN_DAYS,
    utcOffsetMs: hourly.utcOffsetMs,
    hours,
    fetchedAt: nowMs,
  });
  return { hours, utcOffsetMs: hourly.utcOffsetMs };
}

/**
 * Public: the forward forecast for a **water body**'s drawer (A06c §2.5b; the planner's source since
 * A06h Workstream 4).
 *
 * Keyed on the body rather than on a report or hazard, because unlike the weather-since strip this
 * has nothing to anchor to — the question "will it be snowing when I get there" is about the lake,
 * and it is asked most often on the lakes with no reports at all.
 *
 * **The resource guard is the same shape as `getWeatherSinceForBody`'s and it matters more here**,
 * since there is no entity to derive a window from: the only client-supplied value is a body id, and
 * the window is `now` on the server. So the reachable fetch set is one per body per hour bucket,
 * which is exactly what the cache already collapses.
 *
 * The viewer's drive-time band to the place rides along (D155's "drive time as a hint"): it is
 * computed here from the profile's cached isochrones because no query today tells a client a single
 * body's band, and it is a band — 30/60/90 — because that is all Phase 04 ever knows.
 */
export const getForecastForBody = action({
  args: {
    waterBodyId: v.id('waterBodies'),
    /**
     * The bay this forecast is about (A06h / open question 5) — the same one the past-weather panel
     * beside it reads, so the Planning tab describes one place rather than a bay's past and the
     * lake's future. Validated like the archive's: a stale or foreign id answers for the lake.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (ctx, { waterBodyId, subAreaId }): Promise<ForecastPayload | null> => {
    if (!(await ctx.auth.getUserIdentity())) return null;
    const place = await ctx.runQuery(internal.weather.resolveForecastPlace, {
      waterBodyId,
      ...(subAreaId ? { subAreaId } : {}),
    });
    if (!place) return null;
    const resolved = await resolveForecast(ctx, place.cell, Date.now(), personWeatherGate(ctx));
    if (!resolved) return null;
    return { ...resolved, arrivalBandMinutes: place.arrivalBandMinutes };
  },
});

/**
 * The forecast's place — its weather cell — plus the viewer's band to it, in one read so the action
 * makes one round trip. The band is judged on the body's (or bay's) own point, not the snapped cell
 * center: a cell is 5 km across and the isochrone edge can run through it.
 */
export const resolveForecastPlace = internalQuery({
  args: {
    waterBodyId: v.id('waterBodies'),
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (
    ctx,
    { waterBodyId, subAreaId },
  ): Promise<{ cell: WeatherCell; arrivalBandMinutes: 30 | 60 | 90 | null } | null> => {
    const body = await ctx.db.get(waterBodyId);
    if (!body || body.removedAt) return null;
    const subArea = await liveSubAreaOf(ctx, body, subAreaId);
    const cell = subArea
      ? subAreaWeatherCell(subArea, body, 'browse')
      : bodyWeatherCell(body, 'browse');
    // The same point the cell was keyed from, so the band and the forecast are about one place.
    const point: LatLng = subArea ? subAreaWeatherPoint(subArea) : defaultSampleAnchor(body);
    const viewer = await getCurrentProfile(ctx);
    // From the travel base while it's in force, else home (B03 §11).
    const { bands, origin } = viewerDriveTime(viewer, Date.now());
    return { cell, arrivalBandMinutes: bandForCoord(point, bands, origin) };
  },
});

/**
 * Public: the weather-since summary for the strip on a **report** or **hazard** drawer (web + mobile),
 * fetched on drawer-open. The caller identifies the entity by **id** — `reportId` for a report strip,
 * `hazardId` for a hazard strip — and the server derives the body, sample point and window start from that
 * entity (`resolveStripAnchor`): a report uses its skate time, a hazard its `max(lastConfirmedAt, now −
 * lookback)` (the decay cron's window, §5).
 *
 * Deriving the window from **server state instead of a client timestamp** is the resource guard (§3): with
 * a signed-in caller *and* server-derived windows, neither an anonymous nor an authenticated account can
 * enumerate arbitrary windows for a discoverable body to amplify Open-Meteo fetches + `weatherCache`
 * inserts — the reachable set is exactly the reports/hazards that exist and are visible (unguessable ids).
 * Returns the empty summary (a blank strip) when unauthenticated, the entity is gone/hidden, the window
 * isn't a full hour yet, or the fetch fails.
 */
export const getWeatherSinceForBody = action({
  args: {
    reportId: v.optional(v.id('reports')),
    hazardId: v.optional(v.id('hazards')),
  },
  handler: async (ctx, { reportId, hazardId }): Promise<WeatherSinceSummary> => {
    if (!(await ctx.auth.getUserIdentity())) return EMPTY_SUMMARY;
    const anchor = await ctx.runQuery(internal.weather.resolveStripAnchor, { reportId, hazardId });
    if (!anchor) return EMPTY_SUMMARY;
    return (
      (await resolveWeatherSince(
        ctx,
        anchor.cell,
        anchor.startMs,
        Date.now(),
        undefined,
        personWeatherGate(ctx),
      )) ?? EMPTY_SUMMARY
    );
  },
});
