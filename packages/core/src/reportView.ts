/**
 * Pure presentation helpers for rendering a report (Phase 02a §4, D22–D25). Turns the metric,
 * enum-coded report the server stores into the human-readable strings the UI shows, in the reader's
 * units (D25, D558) — kept framework-free in `@skating/core` so **both** the web and mobile apps draw from one
 * source (D7/D40) and the formatting is unit-testable without a DOM.
 *
 * The community ice/surface vocabulary (D23) is coded as `snake_case` enums in `./types`;
 * `humanizeEnum` renders them ("black_ice" → "Black ice") so a vocab change never desyncs a label
 * map. Everything else a report holds has its words in a table: "didnt_matter" and "dont_go" come out
 * of it misspelled (`reportWords.test.ts` holds the two apart).
 */

import type { HeldWords } from './heldWords';
import { SNOW_DUSTING_CM, type Snow } from './reportFields';
import { formatThickness, type ThicknessAsTyped } from './thicknessShown';
import type {
  ConditionSource,
  ObservedFrom,
  PrecipType,
  Sighting,
  SkateQuality,
  SkyCondition,
  SnowCoverage,
  SnowDrift,
  SnowImpediment,
  Suitability,
  ThicknessMethod,
} from './types';
import { formatSnow, formatTemperature, formatWind, type Units } from './units';
import { seenOffIce } from './whenSeen';

/** `snake_case` enum token → sentence-case label ("orange_peel" → "Orange peel"). */
export function humanizeEnum(token: string): string {
  const spaced = token.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Thickness reading measurement trust (D22, D195) — `estimated` is lower-trust than `measured`, and
 * a `poke` is the skater's pole test, labeled as such so it never reads as a drilled number. One somebody
 * else gave them says that wherever it is shown, so it's never taken for the author's own (D539).
 */
export const THICKNESS_METHOD_LABELS: Record<ThicknessMethod, string> = {
  measured: 'measured',
  estimated: 'estimated',
  poke: 'poke test',
  told: 'told by someone else',
};

/** One thickness reading as stored: a single value XOR a range (min-only = lower bound), validated in core. */
export interface ThicknessReading {
  valueCm?: number;
  minCm?: number;
  maxCm?: number;
  /** The figure as its author typed it, for whoever reads in that unit (`asTypedOf`). */
  asTyped?: ThicknessAsTyped;
  method: ThicknessMethod;
  pokeCount?: number;
  supportable?: boolean;
  note?: string;
}

/**
 * A figure nobody measured is *about* that wherever it's read: a guess, or a pole's. One that's *just over* or
 * *under* a number is hedged already.
 */
export const guessed = (method: ThicknessMethod, figure: string): string =>
  (method === 'estimated' || method === 'poke') && !/^(?:just|under) /.test(figure)
    ? `about ${figure}`
    : figure;

/**
 * Format a thickness reading in the reader's units with its measurement method, e.g. `4″ (measured)`,
 * `about 2–4″ (estimated)`, `about 4″+ (estimated)` for a lower bound, or `5 pokes, about 3–4″ (poke test)`:
 * a poke reading leads with its count, because the count is the reading and the figure is the
 * skater's guess beside it (D195). A guess says *about* here as it does on a card ({@link guessed}).
 * *Held* / *didn't hold* is appended as what happened to the skater, never our
 * word for the ice (D3), and stands alone for a spot marked with no figure (D502). A reader is told whom and
 * when (`held`, D659); the sheet, which is its author's, and a moderator's diff leave it out. `askedCm` is a
 * filter's figure the reader has beside it (`formatThickness`). Returns `null`
 * for a reading that carries nothing (the core validator forbids that, but the display layer never assumes
 * clean input).
 */
export function formatThicknessReading(
  reading: ThicknessReading,
  units: Units = 'us',
  held?: HeldWords,
  askedCm?: number,
): string | null {
  const figure = formatThickness(reading, units, askedCm);
  const parts: string[] = [];
  if (reading.method === 'poke' && reading.pokeCount !== undefined) {
    parts.push(`${reading.pokeCount} ${reading.pokeCount === 1 ? 'poke' : 'pokes'}`);
  }
  if (figure !== null) parts.push(guessed(reading.method, figure));
  if (parts.length === 0) {
    const spot = heldVerdict(reading, held);
    if (spot === null) return null;
    const word = `${spot.charAt(0).toUpperCase()}${spot.slice(1)}`;
    return reading.method === 'told' ? `${word} (${THICKNESS_METHOD_LABELS.told})` : word;
  }
  const method = ` (${THICKNESS_METHOD_LABELS[reading.method]})`;
  const verdict = heldVerdict(reading, held);
  return `${parts.join(', ')}${method}${verdict === null ? '' : `, ${verdict}`}`;
}

/** `held Noreen on Dec 23`. Of a figure they were told, whom is all that's known, and only that it was someone. */
function heldVerdict(reading: ThicknessReading, words: HeldWords | undefined): string | null {
  if (reading.supportable === undefined) return null;
  const verb = reading.supportable ? 'held' : 'didn’t hold';
  if (words === undefined) return verb;
  const whom = reading.supportable ? words.held : words.didnt;
  return `${verb} ${reading.method === 'told' ? 'someone' : whom}`;
}

/** What the snow answers say, on their chips and on the report (D194). */
export const SNOW_COVERAGE_LABELS: Record<SnowCoverage, string> = {
  none: 'None',
  patches: 'Patches',
  lanes: 'Lanes through it',
  mostly: 'Mostly',
  everywhere: 'Everywhere',
};
export const SNOW_IMPEDIMENT_LABELS: Record<SnowImpediment, string> = {
  didnt_matter: "Didn't matter",
  slowed_me: 'Slowed me',
  avoided_areas: 'Avoided areas',
};
export const SNOW_DRIFT_LABELS: Record<SnowDrift, string> = {
  none: 'No drifts',
  avoidable: 'Avoidable',
  everywhere: 'Everywhere',
};

/** "didn't matter", "drifts everywhere": how much it got in the way and its drifts, inside a line. */
export const snowImpedimentWords = (impediment: SnowImpediment): string =>
  SNOW_IMPEDIMENT_LABELS[impediment].toLowerCase();
export const snowDriftWords = (drifts: SnowDrift): string | null =>
  drifts === 'none' ? null : `drifts ${SNOW_DRIFT_LABELS[drifts].toLowerCase()}`;

/**
 * Snow in a line (D194): the coverage, how much it got in the way, the drifts when there were any,
 * a depth when one was given, about as it was eyed, a plowed path when there is one. The sheet's own summary and the
 * detail's snow row both read from this so they cannot say it two ways. `null` when the object
 * carries nothing a reader can use.
 */
export function describeSnow(snow: Snow, units: Units = 'us'): string | null {
  const parts = [
    snow.coverage && SNOW_COVERAGE_LABELS[snow.coverage],
    snow.impediment && snowImpedimentWords(snow.impediment),
    snow.drifts && snowDriftWords(snow.drifts),
    // Zero is "no snow" (a pre-A10 report whose author typed 0), not a dusting — only a depth
    // under the dusting mark that is actually *some* snow reads as one.
    snow.depthCm !== undefined &&
      (snow.depthCm > 0 && snow.depthCm <= SNOW_DUSTING_CM
        ? 'a dusting'
        : `${snow.depthCm > 0 ? '~' : ''}${formatSnow(snow.depthCm, units, 'eyed')}`),
    snow.plowedPath && 'plowed path',
  ].filter((x): x is string => typeof x === 'string' && x.length > 0);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Coarse skating quality (D23) — never a safety verdict (D3). */
export const SKATE_QUALITY_LABELS: Record<SkateQuality, string> = {
  great: 'Great',
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
};

/**
 * Who the ice is for (A10 / D190) — the author's claim about *who*, never ours about safety (D3).
 * `dont_go` reads as the warning it is; the rest describe an audience, not a verdict.
 */
export const SUITABILITY_LABELS: Record<Suitability, string> = {
  dont_go: "Don't go",
  experienced_only: 'Experienced only',
  not_for_beginners: 'Not for beginners',
  beginner_friendly: 'Beginner-friendly',
};

/** How the author saw it (A10 / D191) — provenance the reader sees. */
export const OBSERVED_FROM_LABELS: Record<ObservedFrom, string> = {
  on_ice: 'On the ice',
  shore: 'From shore',
  secondhand: 'Secondhand',
};

/** What the author saw rather than skated (A10 / D189, D210). */
export const SIGHTING_LABELS: Record<Sighting, string> = {
  open: 'Open water',
  skim: 'Skim ice',
  frozen: 'Frozen over',
  snow_covered: 'Snow-covered',
};

/** The where question a sighting asks (D210) — each as its own label reads. */
export const SIGHTING_WHERE_QUESTIONS: Record<Sighting, string> = {
  open: 'Where was the open water?',
  skim: 'Where was the skim ice?',
  frozen: 'Where was it frozen over?',
  snow_covered: 'Where was it snow-covered?',
};

export const SKY_LABELS: Record<SkyCondition, string> = {
  clear: 'Clear',
  partly_cloudy: 'Partly cloudy',
  overcast: 'Overcast',
  precip: 'Precipitation',
};

export const PRECIP_LABELS: Record<PrecipType, string> = {
  none: 'None',
  rain: 'Rain',
  snow: 'Snow',
  sleet: 'Sleet',
};

/** Manual conditions AT skate time (D19); Open-Meteo auto-fill is Phase 10. */
export interface ReportConditions {
  airTempC?: number;
  windSpeedKph?: number;
  windDir?: string;
  sky?: SkyCondition;
  precip?: PrecipType;
  source: ConditionSource;
}

/**
 * Conditions → a list of `{ label, value }` rows for the detail panel, in the reader's units and humanized,
 * skipping any field the reporter left blank. Wind direction (already a compass label like `NW`)
 * rides alongside the speed when present.
 */
export function formatConditions(
  conditions: ReportConditions,
  units: Units = 'us',
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (conditions.airTempC !== undefined) {
    rows.push({ label: 'Air temp', value: formatTemperature(conditions.airTempC, units) });
  }
  if (conditions.windSpeedKph !== undefined) {
    const speed = formatWind(conditions.windSpeedKph, units);
    rows.push({
      label: 'Wind',
      value: conditions.windDir ? `${speed} ${conditions.windDir}` : speed,
    });
  }
  if (conditions.sky !== undefined) rows.push({ label: 'Sky', value: SKY_LABELS[conditions.sky] });
  if (conditions.precip !== undefined) {
    rows.push({ label: 'Precip', value: PRECIP_LABELS[conditions.precip] });
  }
  return rows;
}

/** The same rows as the parts of one line: "28°F", "wind 9 mph NW", "overcast". */
export function conditionsWords(conditions: ReportConditions, units: Units = 'us'): string[] {
  return formatConditions(conditions, units).map((row) =>
    row.label === 'Air temp'
      ? row.value
      : row.label === 'Wind'
        ? `wind ${row.value}`
        : row.value.toLowerCase(),
  );
}

/** Whose weather that is, under the rows: nobody should take a looked-up number for the skater's own. */
export function conditionsSourceLine(source: ConditionSource | undefined): string {
  return source === 'openmeteo'
    ? 'Looked up for that hour. The skater didn’t measure it.'
    : 'Given by the skater.';
}

/**
 * Skate-end time (the primary sort key everywhere, D28; Phase 05 rename) as a readable local
 * timestamp, e.g. `Jan 5, 2026, 2:30 PM`. `timeZone` is injectable so the format is testable
 * deterministically; the UI omits it to render in the viewer's local zone.
 */
export function formatSkateTime(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).format(new Date(ms));
}

/**
 * A duration in minutes as a compact label: `45m` · `1h` · `1h 30m`. Rounds to the nearest minute.
 */
export function formatDurationLabel(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Format the skate window's *duration* for display (Phase 05) — the derived `end − start`, never a
 * stored field. Returns `null` when there's no start (an end-only report), so the UI can omit the
 * duration chip. A zero/negative span (should not occur post-validation) also yields `null`.
 */
export function formatSkateWindow(end: number, start?: number): string | null {
  if (start === undefined) return null;
  const minutes = (end - start) / 60_000;
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return formatDurationLabel(minutes);
}

/**
 * How long a report's author was on the ice ("2h"), for *on the ice 2h*. *On the ice*, never *skated*:
 * whoever reports may have walked or fished. `null` with no start, and for a report from shore or
 * secondhand, whose times are when someone looked.
 */
export function timeOnIce(report: {
  skateEndTime: number;
  skateStartTime?: number;
  observedFrom?: ObservedFrom;
}): string | null {
  if (seenOffIce(report.observedFrom)) return null;
  return formatSkateWindow(report.skateEndTime, report.skateStartTime);
}

/**
 * **Did this report's author skate, by what the report itself carries?** (The founder, 2026-12-31.)
 * What they answered to *How did you see it?* wins, whatever else is there: from shore or secondhand is
 * never a skate. Left unanswered, a track of the skate is the evidence, or a time they got on the ice
 * beside the time they got off it. A time alone is when somebody looked.
 *
 * It says that a skate happened, and nothing of the ice (D3). For counting, never for a reader: a report
 * nobody answered still says nothing about how it was seen (D555).
 */
export function skatedByItsEvidence(report: {
  observedFrom?: ObservedFrom;
  /** `activity` is one filed from a track, and stays so if the track is erased since (D485). */
  source: string;
  skateStartTime?: number;
  skateEndTime?: number;
}): boolean {
  if (report.observedFrom !== undefined) return report.observedFrom === 'on_ice';
  if (report.source === 'activity') return true;
  return report.skateStartTime !== undefined && report.skateEndTime !== undefined;
}
