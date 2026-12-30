/**
 * The weather band under the timeline (A10-6, founder call 2026-09-23): one card per archived hour
 * the skate touched — the same lockup as the drawer's hourly forecast (symbol, temperature, amount,
 * wind) — and one line for what the weather *did* over the skate: first-to-last temperature, the
 * wind's range and where it blew from, and any change in the sky with the hour it changed.
 *
 * The archive is hourly (Open-Meteo's hourly variables), so a skate touches one to a handful of
 * cards; the summary is ranges and changes, never a mean, because a skater remembers "it got windy".
 * Nothing here is a safety claim (D3 / D150): it is what the weather did, never what the ice is.
 */

import {
  CONDITION_LABEL,
  conditionGlyph,
  type ForecastCondition,
  type ForecastGlyph,
  wmoCondition,
} from './forecastPlan';
import type { SunTimes } from './solar';
import {
  formatRain,
  formatSnow,
  shownRain,
  shownSnow,
  shownTemperature,
  shownWind,
  TEMPERATURE_UNIT,
  type Units,
  WIND_UNIT,
} from './units';
import { windDirToCompass } from './weatherConditions';
import { precipitationKind } from './weatherTimeline';
import type { WindowHour } from './weatherWindow';

export interface WeatherBandCell {
  startMs: number;
  /** "2 PM" */
  label: string;
  condition: ForecastCondition;
  glyph: ForecastGlyph;
  /** The condition as a word, for the symbol's accessible name. */
  conditionLabel: string;
  /** In the reader's units, rounded as it's shown. */
  temperature: number;
  wind?: number;
  windFrom?: string;
  /** Snow first, then rain, in inches — empty when neither clears a tenth / a hundredth. */
  amount?: string;
}

const PRECIP_LABEL_CONDITION: Record<string, ForecastCondition> = {
  Snow: 'snow',
  'Rain and snow': 'sleet',
  Sleet: 'sleet',
  'Freezing rain': 'freezing-rain',
  Rain: 'rain',
  Drizzle: 'drizzle',
  Thunder: 'thunder',
};

/**
 * An archived hour's condition: the precipitation rule the timeline already draws, then the hour's
 * own WMO code — the only word the archive has for a dry sky (overcast, fog), since it carries no
 * cloud cover — and clear only when there is neither. A row written before the code was requested
 * therefore still reads clear when dry.
 */
export function archivedHourCondition(hour: WindowHour): ForecastCondition {
  const precip = precipitationKind(hour);
  if (precip) return PRECIP_LABEL_CONDITION[precip.label] ?? 'rain';
  return wmoCondition(hour.weatherCode) ?? 'clear';
}

function isNight(ms: number, sun: SunTimes | null | undefined): boolean {
  if (!sun) return false;
  return ms < sun.sunriseMs || ms >= sun.sunsetMs;
}

export function weatherCells(
  hours: readonly WindowHour[],
  timeZone: string,
  sun?: SunTimes | null,
  units: Units = 'us',
): WeatherBandCell[] {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric' });
  return hours.map((hour) => {
    const condition = archivedHourCondition(hour);
    const [snowCm, rainMm] = [hour.snowfallCm ?? 0, hour.rainMm ?? 0];
    const amount =
      shownSnow(snowCm, units) > 0
        ? formatSnow(snowCm, units)
        : shownRain(rainMm, units) > 0
          ? formatRain(rainMm, units)
          : undefined;
    return {
      startMs: hour.startMs,
      label: fmt.format(hour.startMs).toUpperCase(),
      condition,
      glyph: conditionGlyph(condition, isNight(hour.startMs, sun)),
      conditionLabel: CONDITION_LABEL[condition],
      temperature: shownTemperature(hour.temperatureC, units),
      ...(hour.windSpeedKph !== undefined ? { wind: shownWind(hour.windSpeedKph, units) } : {}),
      ...(hour.windDirectionDeg !== undefined
        ? { windFrom: windDirToCompass(hour.windDirectionDeg) }
        : {}),
      ...(amount !== undefined ? { amount } : {}),
    };
  });
}

export interface WeatherRunSummary {
  /** "19→18 °F" (or "18 °F" when it held). */
  temperature: string;
  /** "wind NW 8→14 mph" — absent when no hour carries wind. */
  wind?: string;
  /** "clear" / "clear, snow after 4 PM" / "snow, then clear after 3 PM". */
  sky: string;
}

/** What the weather did over the cards, first to last, in the units they were made in. `null` for no cards. */
export function weatherRunSummary(
  cells: readonly WeatherBandCell[],
  units: Units = 'us',
): WeatherRunSummary | null {
  if (cells.length === 0) return null;
  const first = cells[0] as WeatherBandCell;
  const last = cells[cells.length - 1] as WeatherBandCell;
  const temperature =
    first.temperature === last.temperature
      ? `${first.temperature} ${TEMPERATURE_UNIT[units]}`
      : `${first.temperature}→${last.temperature} ${TEMPERATURE_UNIT[units]}`;

  const winds = cells.filter((c) => c.wind !== undefined);
  let wind: string | undefined;
  if (winds.length > 0) {
    const speeds = winds.map((c) => c.wind as number);
    const lo = Math.min(...speeds);
    const hi = Math.max(...speeds);
    const from = dominantFrom(winds);
    const range = `${lo === hi ? hi : `${lo}→${hi}`} ${WIND_UNIT[units]}`;
    wind = `wind ${from ? `${from} ` : ''}${range}`;
  }

  const skyWords: string[] = [];
  let current = first.conditionLabel.toLowerCase();
  skyWords.push(current);
  for (const cell of cells.slice(1)) {
    const word = cell.conditionLabel.toLowerCase();
    if (word === current) continue;
    skyWords.push(`${word} after ${cell.label.toLowerCase().replace(/^0/, '')}`);
    current = word;
  }
  return { temperature, ...(wind !== undefined ? { wind } : {}), sky: skyWords.join(', ') };
}

function dominantFrom(cells: readonly WeatherBandCell[]): string | undefined {
  const counts = new Map<string, number>();
  for (const c of cells) {
    if (c.windFrom === undefined) continue;
    counts.set(c.windFrom, (counts.get(c.windFrom) ?? 0) + 1);
  }
  let best: string | undefined;
  let n = 0;
  for (const [from, count] of counts) {
    if (count > n) {
      best = from;
      n = count;
    }
  }
  return best;
}
