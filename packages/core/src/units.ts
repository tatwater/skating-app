/**
 * Unit conversions + display formatters.
 *
 * We store **metric internally** (D25) and show each reader the units they picked (D558): US by default,
 * and always US in email. Keep conversions pure and lossless; formatters own the rounding + unit suffix.
 */

/** The units a person reads and types in. */
export const UNITS = ['us', 'metric'] as const;
export type Units = (typeof UNITS)[number];

/** A person's units: what they picked, or US. Signed out, and in an email to a group, it's US (D562, D608). */
export const unitsOf = (person: { units?: Units } | null | undefined): Units =>
  person?.units ?? 'us';

/** Is this a pair of units we know: for one read back from a phone's own storage. */
export const isUnits = (value: unknown): value is Units => UNITS.includes(value as Units);

/** The row in Settings, on the web and the phone. */
export const UNITS_SETTING = {
  label: 'Units',
  hint: 'What you see and what you type, in the app and in the emails we send you. A group’s email stays in inches and miles.',
  notSaved: 'Your units weren’t saved. Try again in a moment.',
} as const;
export const UNITS_LABELS: Record<Units, string> = {
  us: 'Inches, miles, °F',
  metric: 'Centimeters, kilometers, °C',
};

/**
 * **How finely each kind of number is said**, in the units it's read in (D560). A thickness has its own
 * rule (`thicknessShown.ts`), since it is the one typed in both; the rest are read more than typed, and
 * are rounded to a step a person can picture. Decimals, unless it says otherwise.
 */
export const UNIT_RULES = {
  temperature: { us: 0, metric: 0 },
  wind: { us: 0, metric: 0 },
  /** Snow, fallen or lying: a tenth of an inch, a whole centimeter, and a tenth of one under that. */
  snow: { us: 1, metric: 0, metricUnderOne: 1 },
  /**
   * How deep somebody said the snow was. They eyed it, and mostly picked it in round inches, so from this
   * many centimeters it's in fives: 12″ is 30 cm, not 31. Under that a whole one is still the truth: 1″ is
   * 3 cm. Inches are as `snow` has them. Snow a forecast or the archive has stays exact.
   */
  snowEyed: { metricFivesFrom: 20 },
  /** Rain: a hundredth of an inch, a whole millimeter, and a tenth of one under that. */
  rain: { us: 2, metric: 0, metricUnderOne: 1 },
  /** Miles and kilometers. */
  distance: { us: 1, metric: 1 },
  /**
   * A walk, said as *about* so far: ten feet or ten meters at a time to a hundred, fifty to a thousand,
   * then tenths of a mile or a kilometer.
   */
  walk: { step: 10, coarseFrom: 100, coarseStep: 50, longFrom: 1000 },
  /** How deep a lake is: whole feet, and a tenth of a meter in water under ten meters. */
  depth: { us: 0, metric: 0, metricUnderTen: 1 },
  /** Feet and meters up: an elevation, a climb. */
  height: { us: 0, metric: 0 },
  /** Acres and hectares. */
  area: { us: 1, metric: 1 },
} as const;

const CM_PER_INCH = 2.54;
const MM_PER_INCH = 25.4;
const KM_PER_MILE = 1.609344;
const M_PER_FOOT = 0.3048;
/**
 * Exported because the ETLs need it as a *threshold*, not just a display conversion.
 *
 * The canonical import's area floor is expressed in acres (`MIN_SURFACE_AREA_ACRES`) and the
 * elevation pass has to target the same set of bodies, so both need the factor. It was already
 * written out by hand in `scripts/etl/src/transform.ts`; one shared constant beats three copies of
 * `4046.8564224` drifting in the last decimal.
 */
export const SQM_PER_ACRE = 4046.8564224;
const SQFT_PER_SQM = 10.76391041671;

// --- Conversions (metric → imperial and back) ---

export function cToF(celsius: number): number {
  return (celsius * 9) / 5 + 32;
}

export function fToC(fahrenheit: number): number {
  return ((fahrenheit - 32) * 5) / 9;
}

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH;
}

export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH;
}

export function mmToInches(mm: number): number {
  return mm / MM_PER_INCH;
}

export function kphToMph(kph: number): number {
  return kph / KM_PER_MILE;
}

export function mphToKph(mph: number): number {
  return mph * KM_PER_MILE;
}

export function metersToFeet(meters: number): number {
  return meters / M_PER_FOOT;
}

export function feetToMeters(feet: number): number {
  return feet * M_PER_FOOT;
}

export function kmToMiles(km: number): number {
  return km / KM_PER_MILE;
}

export function metersToMiles(meters: number): number {
  return meters / 1000 / KM_PER_MILE;
}

export function sqMetersToAcres(sqm: number): number {
  return sqm / SQM_PER_ACRE;
}

export function sqMetersToSqFeet(sqm: number): number {
  return sqm * SQFT_PER_SQM;
}

/** m/s, as the wind archive has it, to km/h. */
export function mpsToKph(mps: number): number {
  return mps * 3.6;
}

export function sqMetersToHectares(sqm: number): number {
  return sqm / 10_000;
}

// --- Helpers ---

/**
 * Round to a fixed number of decimals (default: whole number), half away from zero.
 *
 * Scales via exponent-string notation rather than `value * 10**decimals` so that
 * float artifacts don't swallow a digit: `1.005` is stored as `1.00499…`, so the
 * naive `Math.round(1.005 * 100)` yields `100` → `1` instead of `1.01`. Parsing
 * `"1.005e2"` lands on the true `100.5` first. Non-finite input passes through; finite input
 * always comes back finite.
 */
export function roundTo(value: number, decimals = 0): number {
  if (!Number.isFinite(value)) return value;
  // A number JavaScript prints in exponent form (`1e-7`, `2.5e+21`) can't take a second `e`: the
  // shift is added to its own exponent instead (`"1e-7" + 2` → `"1e-5"`). Pasting the suffix on was
  // `"1e-7e2"`, which parses to `NaN` — a displayed thickness or distance of `NaN″`.
  const scaled = shift(value, decimals);
  // Past 2⁵² at this scale a double has no fractional digit left to round: the value is already
  // whole there, and a decimal round-trip of so long a number could only move it by a unit in its
  // last place. Past the doubles' range (a huge value to many places) likewise.
  if (!Number.isFinite(scaled) || Math.abs(scaled) >= 2 ** 52) return value;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
  const out = shift(rounded, -decimals);
  return Number.isFinite(out) ? out : value;
}

/** `value × 10^by`, by exponent arithmetic on its decimal form (so no float artifact creeps in). */
function shift(value: number, by: number): number {
  const [mantissa, exponent = '0'] = String(value).split('e');
  return Number(`${mantissa}e${Number(exponent) + by}`);
}

// --- The number alone, in the reader's units: for a tile that sets the unit apart, or a chart ---

export const shownTemperature = (celsius: number, units: Units = 'us'): number =>
  // Never `-0`, which prints as `0` and isn't equal to it.
  roundTo(units === 'metric' ? celsius : cToF(celsius), UNIT_RULES.temperature[units]) + 0;

export const shownWind = (kph: number, units: Units = 'us'): number =>
  roundTo(units === 'metric' ? kph : kphToMph(kph), UNIT_RULES.wind[units]);

/** A metric amount: whole, or to a tenth while that is all there is of it. */
const wholeOrTenths = (n: number, rule: { metric: number; metricUnderOne: number }) =>
  roundTo(n, n < 1 ? rule.metricUnderOne : rule.metric);

/** Snow a weather model has, or a depth a person on the ice put on it. */
export type SnowFrom = 'weather' | 'eyed';

export function shownSnow(cm: number, units: Units = 'us', from: SnowFrom = 'weather'): number {
  if (units === 'us') return roundTo(cmToInches(cm), UNIT_RULES.snow.us);
  const n = wholeOrTenths(cm, UNIT_RULES.snow);
  return from === 'eyed' && n >= UNIT_RULES.snowEyed.metricFivesFrom ? Math.round(cm / 5) * 5 : n;
}

export const shownRain = (mm: number, units: Units = 'us'): number =>
  units === 'metric'
    ? wholeOrTenths(mm, UNIT_RULES.rain)
    : roundTo(mmToInches(mm), UNIT_RULES.rain.us);

/** Miles or kilometers. */
export const shownDistance = (
  meters: number,
  units: Units = 'us',
  decimals: number = UNIT_RULES.distance[units],
): number => roundTo(units === 'metric' ? meters / 1000 : metersToMiles(meters), decimals);

export const shownDepth = (meters: number, units: Units = 'us'): number =>
  units === 'metric'
    ? roundTo(meters, meters < 10 ? UNIT_RULES.depth.metricUnderTen : UNIT_RULES.depth.metric)
    : roundTo(metersToFeet(meters), UNIT_RULES.depth.us);

/** An elevation or a climb, in feet or meters. */
export const shownHeight = (meters: number, units: Units = 'us'): number =>
  roundTo(units === 'metric' ? meters : metersToFeet(meters), UNIT_RULES.height[units]);

/** Acres or hectares. */
export const shownArea = (
  sqm: number,
  units: Units = 'us',
  decimals: number = UNIT_RULES.area[units],
): number => roundTo(units === 'metric' ? sqMetersToHectares(sqm) : sqMetersToAcres(sqm), decimals);

/**
 * A number written with a comma, with a point in it instead: a phone set to a region that writes `3,5` may
 * offer nothing else. `null` for `1,000`, with three figures after the comma and a number before it: that is
 * a thousand to one person and one to another, so nobody guesses. `0,125` can only be the one. Text that
 * isn't a number with one comma comes back as it is, a list (`3, 5`) and `1,2,3` included.
 */
export function decimalPoint(text: string): string | null {
  const [, sign, whole, part] = /^(-?)(\d*),(\d*)$/.exec(text) ?? [];
  if (whole === undefined || part === undefined) return text;
  return part.length === 3 && Number(whole) !== 0 ? null : `${sign}${whole}.${part}`;
}

/** A plain number typed in a box, or `null`. A decimal comma is a point here ({@link decimalPoint}). */
export function numberTyped(text: string): number | null {
  const typed = decimalPoint(text.trim().replace(/^[−–]/, '-'));
  return typed !== null && /\d/.test(typed) && Number.isFinite(Number(typed))
    ? Number(typed)
    : null;
}

export const TEMPERATURE_UNIT: Record<Units, string> = { us: '°F', metric: '°C' };
export const WIND_UNIT: Record<Units, string> = { us: 'mph', metric: 'km/h' };
export const DISTANCE_UNIT: Record<Units, string> = { us: 'mi', metric: 'km' };
export const HEIGHT_UNIT: Record<Units, string> = { us: 'ft', metric: 'm' };
export const AREA_UNIT: Record<Units, string> = { us: 'ac', metric: 'ha' };

// --- The number and its unit, in the reader's units ---

export const formatTemperature = (celsius: number, units: Units = 'us'): string =>
  `${shownTemperature(celsius, units)}${TEMPERATURE_UNIT[units]}`;

/** For a screen reader, which would spell the short ones out. */
export const WIND_SPOKEN: Record<Units, string> = {
  us: 'miles per hour',
  metric: 'kilometers per hour',
};

/** A low and a high in one unit: `19–24°F`, and with *to* where a minus would be lost beside a dash. */
export const temperatureRange = (low: number, high: number, unit: string): string =>
  low === high ? `${low}${unit}` : `${low}${low < 0 || high < 0 ? ' to ' : '–'}${high}${unit}`;

export const formatWind = (kph: number, units: Units = 'us'): string =>
  `${shownWind(kph, units)} ${WIND_UNIT[units]}`;

export const formatSnow = (cm: number, units: Units = 'us', from?: SnowFrom): string =>
  `${shownSnow(cm, units, from)}${units === 'metric' ? ' cm' : '″'}`;

export const formatRain = (mm: number, units: Units = 'us'): string =>
  units === 'metric' ? `${shownRain(mm, units)} mm` : `${shownRain(mm, units)}″`;

export const formatDistance = (meters: number, units: Units = 'us', decimals?: number): string =>
  `${shownDistance(meters, units, decimals)} ${DISTANCE_UNIT[units]}`;

/** `91 ft`, `28 m`, `4.6 m`. */
export const formatDepth = (meters: number, units: Units = 'us'): string =>
  `${shownDepth(meters, units)} ${HEIGHT_UNIT[units]}`;

/** `1,043 ft`, `318 m`. */
export const formatHeight = (meters: number, units: Units = 'us'): string =>
  `${shownHeight(meters, units).toLocaleString('en-US')} ${HEIGHT_UNIT[units]}`;

/** `120.5 acres`, `48.8 hectares`. */
export function formatArea(sqm: number, units: Units = 'us', decimals?: number): string {
  if (units === 'us') return formatAreaAcres(sqm, decimals);
  const n = shownArea(sqm, units, decimals);
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'hectare' : 'hectares'}`;
}

/**
 * A whole lake's size, for a header or a list: whole acres and never none, or hectares, to a tenth
 * while there are under ten of them (an acre is a small thing to round to, and a hectare isn't).
 */
export function lakeArea(sqm: number, units: Units = 'us'): number {
  if (units === 'us') return Math.max(1, shownArea(sqm, units, 0));
  const tenths = shownArea(sqm, units, 1);
  return tenths < 10 ? Math.max(0.1, tenths) : shownArea(sqm, units, 0);
}

/** `1,143 acres`, `463 hectares`. */
export function lakeAreaWords(sqm: number, units: Units = 'us'): string {
  const n = lakeArea(sqm, units);
  const one = units === 'metric' ? 'hectare' : 'acre';
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
}

/**
 * How far a walk is, as somebody would say it: `450 ft`, `0.3 mi`, `150 m`, `1.1 km`. The map's label and
 * the sentence on the page both say this one, and never that there is no walk.
 */
export function walkDistance(meters: number, units: Units = 'us'): string {
  const { step, coarseFrom, coarseStep, longFrom } = UNIT_RULES.walk;
  const n = units === 'metric' ? meters : metersToFeet(meters);
  const to = n < coarseFrom ? step : coarseStep;
  const short = Math.max(step, Math.round(n / to) * to);
  return short >= longFrom ? formatDistance(meters, units) : `${short} ${HEIGHT_UNIT[units]}`;
}

/** The length of a shore or of a lake: `24.8 mi`, `40 km`. A tenth under a hundred, then whole. */
export const lakeLength = (meters: number, units: Units = 'us'): string =>
  formatDistance(meters, units, shownDistance(meters, units, 9) < 100 ? 1 : 0);

/**
 * How far away or how long something on the ice is, as a person says one they've eyed: feet to half a
 * mile and then miles, or meters to a kilometer and then kilometers.
 */
export function aboutLength(meters: number, units: Units = 'us'): string {
  if (units === 'metric' ? Math.round(meters) < 975 : meters < HALF_MILE_M)
    return `${aboutShort(meters, units)} ${HEIGHT_UNIT[units]}`;
  const far = shownDistance(meters, units);
  const one = units === 'metric' ? 'kilometer' : 'mile';
  return `${far} ${far === 1 ? one : `${one}s`}`;
}

/** Nearer than this a track and a mark can't be told apart: a phone knows where it is to about that. */
export const RIGHT_BY_M = 5;

/** How far off their track something was: `60 ft off`, `20 m off`, and by its edge, `you were right by it`. */
export const howFarOff = (meters: number, units: Units = 'us'): string =>
  meters < RIGHT_BY_M ? 'you were right by it' : `${aboutLength(meters, units)} off`;

/** A stretch of water in a sentence: `2.5 miles`, `12 kilometers`. A tenth under ten, then whole. */
export function longDistance(meters: number, units: Units = 'us'): string {
  const far = shownDistance(meters, units, shownDistance(meters, units, 9) < 10 ? 1 : 0);
  const one = units === 'metric' ? 'kilometer' : 'mile';
  return `${far} ${far === 1 ? one : `${one}s`}`;
}

/** From here a distance is said in miles. */
const HALF_MILE_M = 804.672;

/** The feet or meters of {@link aboutLength}, without the unit: to one, to 5, then to 50. */
export function aboutShort(meters: number, units: Units = 'us'): string {
  const n = units === 'metric' ? meters : metersToFeet(meters);
  const [ones, fives] = units === 'metric' ? [10, 300] : [20, 1000];
  const to = n < ones ? 1 : n < fives ? 5 : 50;
  return (Math.round(n / to) * to).toLocaleString('en-US');
}

// --- US display formatters, for email and the staff console (D25) ---

export function formatTemperatureF(celsius: number, decimals = 0): string {
  return `${roundTo(cToF(celsius), decimals)}°F`;
}

/** Ice thickness in inches (″), e.g. `formatThicknessInches(10)` → "3.9″". */
export function formatThicknessInches(cm: number, decimals = 1): string {
  return `${roundTo(cmToInches(cm), decimals)}″`;
}

export function formatWindMph(kph: number, decimals = 0): string {
  return `${roundTo(kphToMph(kph), decimals)} mph`;
}

export function formatPrecipInches(mm: number, decimals = 2): string {
  return `${roundTo(mmToInches(mm), decimals)} in`;
}

export function formatDistanceMiles(meters: number, decimals = 1): string {
  return `${roundTo(metersToMiles(meters), decimals)} mi`;
}

export function formatAreaAcres(sqm: number, decimals = 1): string {
  const acres = roundTo(sqMetersToAcres(sqm), decimals);
  return `${acres} ${acres === 1 ? 'acre' : 'acres'}`;
}

/**
 * Lake depth in feet (A06a). Whole feet by default: every source we have is either a survey read off a
 * contour interval or a model, so a decimal would be false precision on both.
 */
export function formatDepthFeet(meters: number, decimals = 0): string {
  return `${roundTo(metersToFeet(meters), decimals)} ft`;
}
