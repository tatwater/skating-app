/**
 * "Weather since report" reducer (D19). Purely **descriptive** — it summarizes what
 * the weather has *done* over a window (e.g. [skate time → now], or a hazard's recent
 * days) to support the skater's own judgment. It asserts nothing about current ice
 * safety (D3).
 *
 * Two consumers, one fetch (Phase 10 / D56):
 *   - the **strip** reads the human subset (peak/low temp, nights below freezing, sun, rain, wind);
 *   - the **decay model** (`decayMultiplier`) reads the *model-internal integrals*
 *     (`freezingDegreeHours`/`thawDegreeHours`, freeze-run, freeze/thaw cycles).
 *
 * Input is Open-Meteo-style hourly data (see the mapping in `04-integrations.md`). The expanded
 * variable set (2026-07-22 scoping) supersedes the original five — see `plans/phases/10-weather.md` §1
 * for the per-variable rationale. Units follow Open-Meteo's native ones so the fetch layer can pass
 * values straight through: temperature °C, rain mm, snowfall **cm**, snow depth m, wind kph,
 * shortwave radiation W/m².
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export interface HourlyWeather {
  /**
   * Epoch ms at the start of this hour, in the **body's local time** (Open-Meteo `timezone=auto`).
   * Local — so `nightsBelowFreezing` buckets onto the right calendar night with no per-call tz math.
   *
   * ⚠ **This is NOT a UTC instant, and rendering it as one is a silent bug.** A local formatter
   * applies the offset a second time — 4–5 hours in this region, on a sentence that still reads
   * plausibly. Use `formatLocalHourLabel` (`weatherPanel.ts`), which reads it back with UTC getters.
   * Optional: the decay integrals and every other aggregate are order-based and need no timestamp;
   * only `nightsBelowFreezing` uses it (and reads `null` when any hour lacks it).
   */
  startMs?: number;
  /**
   * The same hour as an absolute UTC instant. Carried beside `startMs` because two local-shifted
   * timestamps cannot say whether their hours were consecutive across a DST transition — a
   * spring-forward night reads as a two-hour gap and a fall-back night as a repeated hour. Anything
   * judging *contiguity* reads this; anything printing a *clock* reads `startMs` (A06h §4).
   */
  utcMs?: number;
  temperatureC: number;
  /** Open-Meteo `precipitation` (mm) — total water-equivalent (rain + snow-melt + showers). */
  precipitationMm: number;
  windSpeedKph: number;
  /** Open-Meteo `wind_gusts_10m` (kph). */
  windGustKph?: number;
  /**
   * Open-Meteo `wind_direction_10m` (degrees, meteorological — the direction wind comes *from*).
   *
   * Unused by this reducer, which is deliberate: every aggregate here is scalar, and a mean bearing
   * is not a mean. It exists on the shared hour type so the daily archive (`weatherDay.ts`) can build
   * its sector histogram from the same fetch rather than forking a second hour shape (A06h).
   */
  windDirectionDeg?: number;
  /** Open-Meteo `rain` (mm) — liquid only. Split from snowfall (opposite decay signs, D56). */
  rainMm?: number;
  /** Open-Meteo `snowfall` (**cm** — its native unit). Snow insulates + hides; never heals (D56). */
  snowfallCm?: number;
  /** Open-Meteo `snow_depth` (m). */
  snowDepthM?: number;
  /** Open-Meteo `shortwave_radiation` (W/m², hourly mean) — insolation; subsumes the season/solar term. */
  shortwaveWm2?: number;
  /** Open-Meteo `sunshine_duration` (seconds of sun in the hour), if available. */
  sunshineSeconds?: number;
  /** Fallback when `sunshineSeconds` is absent: cloud cover % for the hour. */
  cloudCoverPct?: number;
  /**
   * Open-Meteo `weather_code` (WMO). The only input that separates sleet, ice pellets and freezing
   * drizzle from "some precipitation near freezing" (A06h Workstream 4).
   *
   * Unused by every reducer here — they aggregate amounts, and a modal weather code is not a mean.
   * It rides on the shared hour type so the timeline chart can name a precipitation type from the
   * same fetch rather than forking a second hour shape, exactly as `windDirectionDeg` does above.
   */
  weatherCode?: number;
}

export interface WeatherSinceSummary {
  hours: number;

  // ── Descriptive (the strip) ──────────────────────────────────────────────────────────
  /** null when there is no data. */
  peakTempC: number | null;
  /** Window low ("did it freeze?"). null when there is no data. */
  minTempC: number | null;
  hoursNearFreezing: number;
  hoursAboveFreezing: number;
  /**
   * Distinct local nights (6 PM to 6 AM, D606), whole or in part inside the window, with an hour below
   * 0°C ("did it refreeze each night?" — the bimodal open_water/thin_ice driver). Never one more: a
   * count too high overstates how long the ice has had to grow.
   * **null** when timestamps are unavailable (any hour missing `startMs`) — can't bucket honestly.
   */
  nightsBelowFreezing: number | null;
  hoursOfSun: number;
  totalPrecipMm: number;
  /** Liquid rain only (mm), summed from `rainMm` when the split is present; 0 otherwise. */
  rainMm: number;
  /** Snowfall (cm), summed from `snowfallCm` when present; 0 otherwise. */
  snowfallCm: number;
  /** Peak snow depth (m) over the window. null when no depth data. */
  maxSnowDepthM: number | null;
  /** null when there is no data. */
  maxWindKph: number | null;
  /** Peak gust (kph). null when no gust data. */
  maxWindGustKph: number | null;
  /** Wind-run (km) = Σ hourly wind speed × 1h. */
  windRunKm: number;

  // ── Model-internal integrals (the decay model consumes these; the strip never shows them) ──
  /** Σ over freezing hours of (0 − tempC) — magnitude, not a count. The ~1″/15-FDD growth backbone. */
  freezingDegreeHours: number;
  /** Σ over thawing hours of (tempC − 0) — the ~30%-faster-than-growth counterpart. */
  thawDegreeHours: number;
  /** Σ hourly shortwave radiation (≈ Wh/m²) — accumulated insolation. 0 when no radiation data. */
  insolationWhM2: number;
  /** Longest consecutive run of below-0 hours — a *sustained* freeze (the `thawed_rotten` gate). */
  longestFreezeRunHours: number;
  /** Count of freeze→thaw onsets (a below-0 hour followed by an above-0 hour) — drives candling/shell. */
  freezeThawCycles: number;
}

export interface WeatherSinceOptions {
  /** Lower bound of the "near freezing" band (°C). Default -2. */
  freezingBandLowC?: number;
  /** Upper bound of the "near freezing" band (°C). Default +2. */
  freezingBandHighC?: number;
  /** Cloud cover ≤ this % counts as a "sun" hour when `sunshineSeconds` is absent. Default 20. */
  sunnyCloudCoverMaxPct?: number;
}

/** A night is 6 PM to 6 AM on the lake's own clock (D606): how many hours from its start to its end. */
const NIGHT_STARTS_HOUR = 18;
const NIGHT_HOURS = 12;

/**
 * The night an hour belongs to (needs a local `startMs`), or `null` for an hour of the day. Counted from
 * the evening it starts, so a night is one night on both sides of midnight.
 *
 * Only an hour that is all night counts. A freezing morning is no night: a report from 10:30 AM used to
 * have two by the middle of the first, since half a day either side of midnight was the night.
 */
function nightOf(startMs: number): number | null {
  const sinceFirst = startMs - NIGHT_STARTS_HOUR * HOUR_MS;
  const night = Math.floor(sinceFirst / DAY_MS);
  return sinceFirst - night * DAY_MS <= (NIGHT_HOURS - 1) * HOUR_MS ? night : null;
}

export interface IceChangeThresholds {
  /** Freezing-degree-hours that plausibly refroze/changed the ice. Default 48 (~2 freezing-degree-days). */
  freezingDegreeHours?: number;
  /** Thaw-degree-hours that plausibly weakened/changed the ice. Default 36 (thaw runs ~30% faster). */
  thawDegreeHours?: number;
}

/**
 * Did the weather over a window plausibly **change the ice** (Phase 10 / §7b)? True when a meaningful
 * freeze *or* thaw occurred. The corroboration contradiction check uses this to tell an honest "the ice
 * changed" report from a real contradiction: if the weather-since between two disagreeing reports explains
 * the change, it is **not** a contradiction (D3/D50). An empty summary (`hours === 0`, e.g. a failed
 * fetch) returns `false` — the caller treats "can't tell" as fail-open and does not record a contradiction.
 */
export function weatherExplainsIceChange(
  summary: WeatherSinceSummary,
  opts: IceChangeThresholds = {},
): boolean {
  const fdh = opts.freezingDegreeHours ?? 48;
  const tdh = opts.thawDegreeHours ?? 36;
  return summary.freezingDegreeHours >= fdh || summary.thawDegreeHours >= tdh;
}

/**
 * Reduce hourly weather into the descriptive strip + the model-internal decay integrals (D19/D56).
 * A single pass; every aggregate is recomputed independently in the property test so a stub can't pass.
 */
export function summarizeWeatherSince(
  hourly: readonly HourlyWeather[],
  options: WeatherSinceOptions = {},
): WeatherSinceSummary {
  const lowBand = options.freezingBandLowC ?? -2;
  const highBand = options.freezingBandHighC ?? 2;
  const sunnyMaxCloud = options.sunnyCloudCoverMaxPct ?? 20;

  let peakTempC: number | null = null;
  let minTempC: number | null = null;
  let maxWindKph: number | null = null;
  let maxWindGustKph: number | null = null;
  let maxSnowDepthM: number | null = null;
  let hoursNearFreezing = 0;
  let hoursAboveFreezing = 0;
  let hoursOfSun = 0;
  let totalPrecipMm = 0;
  let rainMm = 0;
  let snowfallCm = 0;
  let insolationWhM2 = 0;
  let windRunKm = 0;
  let freezingDegreeHours = 0;
  let thawDegreeHours = 0;

  // Freeze-run + freeze/thaw-cycle bookkeeping (order-dependent). A below-0 hour is "freezing"; an
  // above-0 hour is "thawing"; an exactly-0 hour carries the prior state (a flat 0°C stretch neither
  // starts a freeze nor breaks one).
  let longestFreezeRunHours = 0;
  let currentFreezeRun = 0;
  let freezeThawCycles = 0;
  let prevFreezing: boolean | null = null;

  // Per-night minimum temp, keyed by night bucket. `allTimed` drops to false the moment any hour
  // lacks `startMs`, which forces `nightsBelowFreezing` to null (we won't half-count nights).
  const nightMin = new Map<number, number>();
  let allTimed = hourly.length > 0;

  for (const h of hourly) {
    const t = h.temperatureC;
    peakTempC = peakTempC === null ? t : Math.max(peakTempC, t);
    minTempC = minTempC === null ? t : Math.min(minTempC, t);
    maxWindKph = maxWindKph === null ? h.windSpeedKph : Math.max(maxWindKph, h.windSpeedKph);
    if (typeof h.windGustKph === 'number') {
      maxWindGustKph =
        maxWindGustKph === null ? h.windGustKph : Math.max(maxWindGustKph, h.windGustKph);
    }
    if (typeof h.snowDepthM === 'number') {
      maxSnowDepthM = maxSnowDepthM === null ? h.snowDepthM : Math.max(maxSnowDepthM, h.snowDepthM);
    }

    if (t >= lowBand && t <= highBand) hoursNearFreezing += 1;
    if (t > 0) hoursAboveFreezing += 1;

    totalPrecipMm += h.precipitationMm;
    if (typeof h.rainMm === 'number') rainMm += h.rainMm;
    if (typeof h.snowfallCm === 'number') snowfallCm += h.snowfallCm;
    if (typeof h.shortwaveWm2 === 'number') insolationWhM2 += h.shortwaveWm2;
    windRunKm += h.windSpeedKph; // × 1h

    if (t < 0) freezingDegreeHours += -t;
    if (t > 0) thawDegreeHours += t;

    if (typeof h.sunshineSeconds === 'number') {
      hoursOfSun += h.sunshineSeconds / 3600;
    } else if (typeof h.cloudCoverPct === 'number' && h.cloudCoverPct <= sunnyMaxCloud) {
      hoursOfSun += 1;
    }

    const freezing: boolean | null = t < 0 ? true : t > 0 ? false : prevFreezing;
    if (freezing === true) {
      currentFreezeRun += 1;
      longestFreezeRunHours = Math.max(longestFreezeRunHours, currentFreezeRun);
    } else if (freezing === false) {
      currentFreezeRun = 0;
    }
    if (prevFreezing === true && freezing === false) freezeThawCycles += 1;
    if (freezing !== null) prevFreezing = freezing;

    if (typeof h.startMs === 'number') {
      const night = nightOf(h.startMs);
      if (night !== null) nightMin.set(night, Math.min(nightMin.get(night) ?? t, t));
    } else {
      allTimed = false;
    }
  }

  let nightsBelowFreezing: number | null = null;
  if (allTimed) {
    nightsBelowFreezing = 0;
    for (const min of nightMin.values()) if (min < 0) nightsBelowFreezing += 1;
  }

  return {
    hours: hourly.length,
    peakTempC,
    minTempC,
    hoursNearFreezing,
    hoursAboveFreezing,
    nightsBelowFreezing,
    hoursOfSun,
    totalPrecipMm,
    rainMm,
    snowfallCm,
    maxSnowDepthM,
    maxWindKph,
    maxWindGustKph,
    windRunKm,
    freezingDegreeHours,
    thawDegreeHours,
    insolationWhM2,
    longestFreezeRunHours,
    freezeThawCycles,
  };
}
