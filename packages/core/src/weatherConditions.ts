/**
 * Map a single hour of Open-Meteo data to the report's **observed `conditions`** (Phase 10 / §7a). This
 * is *point-in-time* weather at the skate time — distinct from the "since" summary (`weather.ts`) that
 * feeds the strip + decay. Pure + tested; the Convex `conditions` action does the fetch and calls these.
 *
 * **D3:** this is *observed weather*, never a safety assertion. It pre-fills fields the reporter left
 * blank (`source: 'openmeteo'`); a user-entered value always wins.
 */

import type { PrecipType, SkyCondition } from './types';

/** The observed conditions we can derive from one hour of weather. */
export interface ObservedConditions {
  airTempC: number;
  windSpeedKph: number;
  /** 8-point compass, e.g. "N", "SW". */
  windDir: string;
  sky: SkyCondition;
  precip: PrecipType;
}

const COMPASS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** Meteorological wind direction (degrees the wind blows *from*) → 8-point compass. */
export function windDirToCompass(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  return COMPASS_8[Math.round(normalized / 45) % 8] as string;
}

/**
 * Sky state from cloud cover %, or `precip` when it's actively precipitating (the `SKY_CONDITIONS` set
 * treats "precipitating" as its own state). Bands: ≤25 clear · ≤75 partly cloudy · >75 overcast.
 */
export function cloudCoverToSky(cloudCoverPct: number, precipitatingMm: number): SkyCondition {
  if (precipitatingMm > 0) return 'precip';
  if (cloudCoverPct <= 25) return 'clear';
  if (cloudCoverPct <= 75) return 'partly_cloudy';
  return 'overcast';
}

/**
 * The sky of an hour from its WMO code: 0 clear · 1–2 partly cloudy · 3 overcast, and fog (45, 48) with it ·
 * anything else from 40 precipitating; the rest unknown. Before the cloud cover wherever there is one: it's what
 * the archive keeps, so a report's sky is the one its author read.
 */
export function skyFromCode(
  code: number | undefined,
  precipitating: boolean,
): SkyCondition | undefined {
  if (precipitating) return 'precip';
  if (code === undefined) return undefined;
  if (code === 0) return 'clear';
  if (code <= 2) return 'partly_cloudy';
  if (code === 3 || code === 45 || code === 48) return 'overcast';
  return code >= 40 ? 'precip' : undefined;
}

/** Precipitation type from the rain/snow split (mixed ⇒ sleet). Rain in mm, snowfall in cm. */
export function precipTypeFrom(rainMm: number, snowfallCm: number): PrecipType {
  const hasRain = rainMm > 0;
  const hasSnow = snowfallCm > 0;
  if (hasRain && hasSnow) return 'sleet';
  if (hasSnow) return 'snow';
  if (hasRain) return 'rain';
  return 'none';
}

export interface ConditionsHour {
  temperatureC: number;
  windSpeedKph: number;
  windDirDeg?: number;
  cloudCoverPct?: number;
  weatherCode?: number;
  rainMm?: number;
  snowfallCm?: number;
}

const HOUR_MS = 3_600_000;

/**
 * Which archived hour an instant's weather is read from: the one it falls in, as the sheet shows it
 * (`hourAt`), so the report says the hour its author read as they wrote.
 * Two instants with the same one have the same weather, so moving between them looks nothing up.
 */
export function weatherHourOf(atMs: number): number {
  return Math.floor(atMs / HOUR_MS);
}

/** Build the observed conditions from one mapped hour of weather. */
export function conditionsFromHour(h: ConditionsHour): ObservedConditions {
  const rainMm = h.rainMm ?? 0;
  const snowfallCm = h.snowfallCm ?? 0;
  return {
    airTempC: h.temperatureC,
    windSpeedKph: h.windSpeedKph,
    windDir: windDirToCompass(h.windDirDeg ?? 0),
    sky:
      skyFromCode(h.weatherCode, rainMm + snowfallCm > 0) ??
      cloudCoverToSky(h.cloudCoverPct ?? 0, rainMm + snowfallCm),
    precip: precipTypeFrom(rainMm, snowfallCm),
  };
}
