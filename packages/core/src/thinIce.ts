/**
 * **Thin ice** (D502): one rule, read by the web, the phone, the alerts and the group email, for when
 * a report carries the thin-ice warning, and the words it says.
 *
 * The rule reads the author's own readings at display time, so a report from before it has the
 * warning too and nothing is backfilled. Three lines, all the founder's (2026-12-22):
 *
 * - **the warning** shows when any reading's lowest figure is 2″ or less, when a pole went through in
 *   one or two pokes, or when the author says a spot didn't hold them. Only a figure over 2″ is
 *   without it. Wherever it will show, the form asks the optional questions ({@link ThinIceContext});
 * - **under two** is the narrower one: a figure strictly under 2″, or one or two pokes. It keeps the
 *   report from being recommended;
 * - **thin throughout** is under two with nothing thicker beside it. It holds *Who is it for?* to
 *   *Experienced only* ({@link audienceFor}) and keeps the report out of the alerts of anyone who
 *   hasn't asked for thin ice. One thin spot on a thicker lake does neither: people would leave out
 *   the inch at the inlet, which is the reading others most need. The warning shows either way.
 *
 * Pokes measure strength, not thickness, so a poke reading counts by its pokes even beside a guess
 * over 2″, and its words never claim an inch figure.
 *
 * The rule reads the stored centimeters and never a number on a screen, so it is the same rule whichever
 * units anyone reads in. Its words follow the reader's ({@link thinFound}), and the line itself is told to
 * someone reading in centimeters as *5 cm or less*: 2″ is 5.08, so a typed 5 is under it (D561).
 *
 * ⚠ **No warning is not an all-clear (D3).** Nothing here may say or imply that ice without it is
 * thick enough, and {@link THIN_ICE_NOT_ALL_CLEAR} says so wherever the long text is shown.
 */

import type { HeldWords } from './heldWords';
import type { LakeAxis } from './lakeParts';
import {
  formatThicknessReading,
  SUITABILITY_LABELS,
  THICKNESS_METHOD_LABELS,
  type ThicknessReading,
} from './reportView';
import {
  asTypedOf,
  formatThickness,
  readFigure,
  THIN_ICE_CM_SHOWN,
  THIN_ICE_INCHES,
  type ThicknessAsTyped,
  type ThicknessFigure,
  thicknessInches,
} from './thicknessShown';
import { type ObservedFrom, SUITABILITIES, type Suitability, type ThicknessMethod } from './types';
import { inchesToCm, type Units } from './units';
import { seenOffIce } from './whenSeen';
import { describeWhere, type Where, whereCoversBody } from './where';

/** The most pokes that still read as thin. */
export const THIN_ICE_POKES = 2;

type Readings = { readings: readonly ThicknessReading[] } | undefined;

/** A reading's lowest figure in inches (a value, or a range's or lower bound's floor), if it has one. */
function lowestInches(reading: ThicknessReading): number | undefined {
  const cm = reading.valueCm ?? reading.minCm;
  return cm === undefined || !Number.isFinite(cm) ? undefined : thicknessInches(cm);
}

/** Through in one or two pokes: thin, whatever was guessed beside it. */
export const fewPokes = (r: Partial<ThicknessReading>): boolean =>
  r.method === 'poke' && r.pokeCount !== undefined && r.pokeCount <= THIN_ICE_POKES;

/**
 * A reading that found more than the line: a figure whose floor is over 2″, or with no figure, more
 * than two pokes. Never one that didn't hold, whatever its figure, nor a bare *held*, which says
 * nothing of how thick it was.
 */
function isThicker(reading: ThicknessReading): boolean {
  if (reading.supportable === false || fewPokes(reading)) return false;
  const inches = lowestInches(reading);
  return inches === undefined ? reading.pokeCount !== undefined : inches > THIN_ICE_INCHES;
}

export interface ThinIce {
  /** The narrower line: a figure strictly under 2″, or one or two pokes. */
  underTwo: boolean;
  /** Under two, and no reading was thicker ({@link isThicker}): what holds the audience and the alerts. */
  throughout: boolean;
  /** What was reported, as a phrase after "Thin ice reported:": `1.5″`, `through in 2 pokes`, and whose
   *  number it is when it isn't the author's own: `1.5″ (told by someone else)` (D539). In inches: a
   *  reader's own units are {@link thinFound}'s to say. */
  found: string;
  /** The figure it was found in, where it was one, for saying it in the reader's own units. */
  figure?: ThinFigure;
}

/** The thinnest reading, as far as its figure and whose it is go. */
export type ThinFigure = ThicknessFigure & { method: ThicknessMethod };

/** What {@link ThinIce.found} says for a spot that gave way with no figure, and its short form for a mark. */
const GAVE_WAY = 'a spot that didn’t hold';
const GAVE_WAY_SHORT = 'didn’t hold';
/** The same of a figure or a spot somebody else gave them. */
const TOLD = ` (${THICKNESS_METHOD_LABELS.told})`;
const TOLD_SHORT = ', secondhand';

/** How the thinnest figure reads: `1.5″`, `under 2″` for a range from zero, `at least 1″`, `1–3″`. */
function figureWords(figure: ThinFigure, units: Units): string {
  const { valueCm, minCm, maxCm, asTyped } = figure;
  const one = (cm: number, text: string | undefined) =>
    formatThickness(
      { valueCm: cm, ...(asTyped && text ? { asTyped: { unit: asTyped.unit, low: text } } : {}) },
      units,
    ) as string;
  if (valueCm === undefined && minCm === 0 && maxCm !== undefined) {
    const top = one(maxCm, asTyped?.high);
    // A converted top can carry a word of its own: *just over 2″*, *under 1 cm*.
    return top.startsWith('under ') ? top : `${top.startsWith('just ') ? 'up to' : 'under'} ${top}`;
  }
  if (valueCm === undefined && maxCm === undefined && minCm !== undefined) {
    const floor = one(minCm, asTyped?.low);
    return `at least ${floor.startsWith('under ') ? one(0, undefined) : floor}`;
  }
  return formatThickness(figure, units) ?? '';
}

/** A figure's words, and whose it is where that isn't the author. */
const figureFound = (figure: ThinFigure, units: Units): string =>
  `${figureWords(figure, units)}${figure.method === 'told' ? TOLD : ''}`;

/** What was found, in the reader's units. One an older app or a cached list has is as it was written. */
export const thinFound = ({ found, figure }: ThinIce, units: Units = 'us'): string =>
  figure ? figureFound(figure, units) : found;

/** The thinnest of each kind that a warning can be of. */
function thinnestOf(readings: readonly ThicknessReading[]) {
  let thinnest: { reading: ThicknessReading; inches: number } | undefined;
  let poked: { reading: ThicknessReading; pokes: number } | undefined;
  // Of two that say the same, the author's own is the one named.
  let gaveWay: ThicknessReading | undefined;
  for (const reading of readings) {
    if (reading.supportable === false && (gaveWay === undefined || gaveWay.method === 'told'))
      gaveWay = reading;
    // A poke test's inches are a guess; its count is what was found, so its guess never leads.
    if (fewPokes(reading)) {
      const pokes = reading.pokeCount as number;
      if (poked === undefined || pokes < poked.pokes) poked = { reading, pokes };
      continue;
    }
    const inches = lowestInches(reading);
    if (inches !== undefined && inches <= THIN_ICE_INCHES) {
      const closer =
        thinnest === undefined ||
        inches < thinnest.inches ||
        (inches === thinnest.inches && thinnest.reading.method === 'told');
      if (closer) thinnest = { reading, inches };
    }
  }
  return { thinnest, poked, gaveWay };
}

/**
 * The one reading the warning is of, in the order it's said: the thinnest figure, then the fewest pokes,
 * then the spot that didn't hold. `undefined` where there's no warning.
 */
export function warnedReading(iceThickness: Readings): ThicknessReading | undefined {
  const { thinnest, poked, gaveWay } = thinnestOf(iceThickness?.readings ?? []);
  return thinnest?.reading ?? poked?.reading ?? gaveWay;
}

/**
 * Does this report carry the thin-ice warning, and what did its author find? `null` when it doesn't,
 * which says nothing about the ice (D3). The thinnest figure leads, then the fewest pokes, then the
 * spot that didn't hold.
 */
export function thinIceOf(iceThickness: Readings): ThinIce | null {
  const readings = iceThickness?.readings ?? [];
  const { thinnest, poked, gaveWay } = thinnestOf(readings);
  const pokes = poked?.pokes;
  if (thinnest === undefined && pokes === undefined && gaveWay === undefined) return null;
  const figure = thinnest && thinFigureOf(thinnest.reading);
  const found =
    figure !== undefined
      ? figureFound(figure, 'us')
      : pokes !== undefined
        ? pokes === 0
          ? 'through without a poke'
          : `through in ${pokes} ${pokes === 1 ? 'poke' : 'pokes'}`
        : `${GAVE_WAY}${gaveWay?.method === 'told' ? TOLD : ''}`;
  // A range from zero (*Under 2″*) counts by its floor, though its top is the line itself.
  const underTwo =
    pokes !== undefined || (thinnest !== undefined && thinnest.inches < THIN_ICE_INCHES);
  return {
    underTwo,
    throughout: underTwo && !readings.some(isThicker),
    found,
    ...(figure ? { figure } : {}),
  };
}

/** The figure alone: a note or a place would travel with every card. */
function thinFigureOf(reading: ThicknessReading): ThinFigure {
  const { valueCm, minCm, maxCm, method } = reading;
  const asTyped = asTypedOf(reading);
  return {
    method,
    ...(valueCm !== undefined ? { valueCm } : {}),
    ...(minCm !== undefined ? { minCm } : {}),
    ...(maxCm !== undefined ? { maxCm } : {}),
    ...(asTyped ? { asTyped } : {}),
  };
}

// ── Who it is for ───────────────────────────────────────────────────────────────────────────────

/** What a report says of whether its author was on the ice. */
export interface OutThere {
  observedFrom?: ObservedFrom | undefined;
  skateStartTime?: number | undefined;
  accident?: { who: readonly string[] } | null | undefined;
}

/**
 * Does it say they went on the ice themselves: in so many words, by when they started, or by having gone
 * through it? Not saying is no proof that they did, so nothing that could invite somebody rests on it
 * (D629). Everything else about the time reads silence as on the ice (`seenOffIce`).
 */
function saysOnTheIce({ observedFrom, skateStartTime, accident }: OutThere): boolean {
  if (observedFrom !== undefined) return observedFrom === 'on_ice';
  return skateStartTime !== undefined || accident?.who.includes('me') === true;
}

/**
 * **The audience a report may show** (D629): off the ice, *Don't go* or none. The other three say
 * somebody could be out there, and from shore nobody was. A report kept before the rule is shown by it
 * and isn't rewritten.
 */
export function shownAudience(report: {
  suitability?: Suitability | undefined;
  observedFrom?: ObservedFrom | undefined;
}): Suitability | undefined {
  return seenOffIce(report.observedFrom) && report.suitability !== 'dont_go'
    ? undefined
    : report.suitability;
}

/**
 * The audiences an author may pick: all four, or, thin throughout, *Experienced only* and *Don't go*.
 * *Don't go* stays because it is the more careful of the two, and a report that says it is never refused
 * or softened (D3, D190). Seen from off the ice it's the only one ({@link shownAudience}).
 *
 * After someone went through (D503) *Beginner friendly* is the one taken away: the rest of the lake may
 * have been thick, so the strictest label isn't forced.
 */
export function audienceChoices(
  iceThickness: Readings,
  out: OutThere = {},
): readonly Suitability[] {
  if (seenOffIce(out.observedFrom)) return ['dont_go'];
  if (thinIceOf(iceThickness)?.throughout) return ['dont_go', 'experienced_only'];
  return out.accident ? SUITABILITIES.filter((s) => s !== 'beginner_friendly') : SUITABILITIES;
}

/**
 * The audience a report is kept with: the author's own, or *Experienced only* where the readings hold
 * it there. The server applies it as it validates, so an older phone's *Beginner friendly* on 1.5″ is
 * posted, held to *Experienced only*, rather than refused: we take every report. With none picked we add
 * it only for somebody who says they went out there ({@link saysOnTheIce}). After an accident a
 * *Beginner friendly* is kept as *Not for beginners*, and silence stays silence.
 */
export function audienceFor(
  chosen: Suitability | undefined,
  iceThickness: Readings,
  out: OutThere = {},
): Suitability | undefined {
  const own = shownAudience({ suitability: chosen, observedFrom: out.observedFrom });
  if (seenOffIce(out.observedFrom) || own === 'dont_go') return own;
  if (thinIceOf(iceThickness)?.throughout)
    return own !== undefined || saysOnTheIce(out) ? 'experienced_only' : undefined;
  return out.accident && own === 'beginner_friendly' ? 'not_for_beginners' : own;
}

const FROM_OFF_THE_ICE: Record<Exclude<ObservedFrom, 'on_ice'>, string> = {
  shore: 'You looked from shore',
  secondhand: 'Somebody told you about this one',
};

/**
 * Why the row has *Don't go* alone, and which answer of theirs that took off, for the audience and for
 * *How did you see it?*, where the answer that took it off was given. `null` for a report from the ice.
 */
export function offIceAudienceReason(
  chosen: Suitability | undefined,
  observedFrom: ObservedFrom | undefined,
): { row: string; moved: string | null } | null {
  if (observedFrom === undefined || observedFrom === 'on_ice') return null;
  const why = FROM_OFF_THE_ICE[observedFrom];
  if (shownAudience({ suitability: chosen, observedFrom }) !== chosen && chosen !== undefined) {
    const label = SUITABILITY_LABELS[chosen];
    return {
      row: `${why}, so we’ve taken off ${label}. You can pick Don’t go, or leave it blank.`,
      moved: `Who is it for? no longer says ${label}, since you weren’t out on the ice.`,
    };
  }
  return {
    row: `${why}, so Don’t go is the only one to pick here. You can leave it blank.`,
    moved: null,
  };
}

/** Strictly under the line, as each reader is told it. *Under 5 cm* would be untrue of a typed 5. */
const UNDER_THE_LINE: Record<Units, string> = {
  us: `under ${THIN_ICE_INCHES}″`,
  metric: `${THIN_ICE_CM_SHOWN} cm or less`,
};

/**
 * Why the row is held for these readings, in what is true of them: a range that starts under 2″ goes
 * over it, and *at least 1″* may never have been under it. `chosen` is the author's own answer; where
 * it isn't one the readings allow, the audience was set for them, and the line says that too. `null`
 * where nothing is held. It says what was found, never that thicker ice would do (D3).
 */
export function thinAudienceReason(
  iceThickness: Readings,
  chosen: Suitability | undefined,
  units: Units = 'us',
  out: OutThere = {},
): string | null {
  const thin = thinIceOf(iceThickness);
  if (thin === null || !thin.throughout) return null;
  const readings = iceThickness?.readings ?? [];
  // A reading known to have been under the line speaks before one that only might have been.
  const under = readings.filter(
    (r) => !fewPokes(r) && (lowestInches(r) ?? THIN_ICE_INCHES) < THIN_ICE_INCHES,
  );
  const known = under.some((r) => r.valueCm !== undefined || r.maxCm !== undefined);
  const words = thinFound(thin, units);
  const line = UNDER_THE_LINE[units];
  const found = known
    ? under.every((r) => r.method === 'told')
      ? `The thinnest you were told of was ${line}`
      : `The thinnest you found was ${line}`
    : under.length > 0
      ? `${words.charAt(0).toUpperCase()}${words.slice(1)} could still be ${line}`
      : `It went ${words}`;
  const kept = audienceFor(chosen, iceThickness, out);
  if (kept === undefined)
    return `${found}, so the two to pick from are Experienced only and Don’t go.`;
  return kept === chosen
    ? `${found}, so this goes out for experienced skaters, or as Don’t go.`
    : `${found}, so we’ve set this to Experienced only. You can make it Don’t go.`;
}

// ── The optional questions of a thin report ─────────────────────────────────────────────────────

/** How far the author went, least exposure first. */
export const THIN_ICE_REACHES = ['from_shore', 'stepped_on', 'near_shore', 'skated_it'] as const;
export type ThinIceReach = (typeof THIN_ICE_REACHES)[number];
/** What they had with them. */
export const THIN_ICE_GEAR = [
  'ice_claws',
  'throw_rope',
  'flotation',
  'dry_suit',
  'dry_clothes',
] as const;
export type ThinIceGear = (typeof THIN_ICE_GEAR)[number];
export const THIN_ICE_COMPANIES = ['alone', 'with_others'] as const;
export type ThinIceCompany = (typeof THIN_ICE_COMPANIES)[number];

/** What the author added about how they were out there. Every part is optional, and so is the whole. */
export interface ThinIceContext {
  reach?: ThinIceReach;
  gear?: ThinIceGear[];
  company?: ThinIceCompany;
}

export const THIN_ICE_REACH_LABELS: Record<ThinIceReach, string> = {
  from_shore: 'Checked from shore',
  stepped_on: 'Stepped on it',
  near_shore: 'Stayed near shore',
  skated_it: 'Skated it',
};
export const THIN_ICE_GEAR_LABELS: Record<ThinIceGear, string> = {
  ice_claws: 'Ice claws',
  throw_rope: 'Throw rope',
  flotation: 'Flotation',
  dry_suit: 'Dry suit',
  dry_clothes: 'Dry clothes',
};
export const THIN_ICE_COMPANY_LABELS: Record<ThinIceCompany, string> = {
  alone: 'On my own',
  with_others: 'With others',
};

/** The questions as the sheet asks them. */
export const THIN_ICE_QUESTIONS = {
  title: 'Since it’s thin, a bit more helps',
  lead: 'Thanks for reporting it. These are optional, and they help people see what you were set up for.',
  reach: 'How far did you go?',
  gear: 'What did you have with you?',
  company: 'Were you with anyone?',
  /** By the reading that changed the author's own pick, a screen away from where they made it. */
  audienceMoved: 'This changed who it’s for to Experienced only.',
} as const;

/** What they had with them, as readers see it. Nothing picked is no answer, and never "no gear" (D3). */
export const THIN_ICE_GEAR_ROW = 'What they had with them';

/** The gear picked, in the list's own words: `Ice claws, throw rope`. `null` when none was. */
export function gearWords(gear: readonly ThinIceGear[] | undefined): string | null {
  if (gear === undefined || gear.length === 0) return null;
  const words = gear.map((g) => THIN_ICE_GEAR_LABELS[g].toLowerCase()).join(', ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Which of these answers go with a report. All of them with a thin reading. With none, what they had with
 * them still goes when someone went through (D542): it's asked there too, and it's the one of the three
 * that is about more than a thin place. The rest stay in the sheet, as a reading corrected upward leaves them.
 */
export function thinIceContextFor(
  context: ThinIceContext | undefined,
  report: { thin: boolean; accident: boolean },
): ThinIceContext | undefined {
  if (context === undefined || report.thin) return context;
  const { gear } = context;
  return report.accident && gear !== undefined && gear.length > 0 ? { gear } : undefined;
}

/**
 * The author's answers as readers see them: `Stayed near shore · with others · had ice claws, throw
 * rope`. What they said and nothing more: gear left blank is not "no gear". `null` when they said
 * nothing.
 */
export function thinIceContextLine(
  context: ThinIceContext | undefined,
  /** *What happened* says what they had with them, when someone went through: it isn't said twice. */
  { gearSaid = false } = {},
): string | null {
  if (context === undefined) return null;
  const gear = gearSaid ? [] : (context.gear ?? []);
  const parts = [
    context.reach && THIN_ICE_REACH_LABELS[context.reach],
    context.company && (context.company === 'alone' ? 'on their own' : 'with others'),
    gear.length > 0 && `had ${gear.map((g) => THIN_ICE_GEAR_LABELS[g].toLowerCase()).join(', ')}`,
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  if (parts.length === 0) return null;
  const line = parts.join(' · ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

// ── How much was tested ─────────────────────────────────────────────────────────────────────────

/**
 * One reading in words, with where it was: `1.5″ (measured), held Noreen on Dec 23, north end`. A spot marked only
 * *held* or *didn't hold* is nothing without its place, so one that can't be named still says how much
 * of the lake it speaks for: a tapped point is `measured once` or `one record`, anything wider is part of the
 * lake. `null` for
 * a reading that carries nothing.
 */
export function thicknessReadingLine(
  reading: ThicknessReading & { where?: Where },
  bayNames?: Readonly<Record<string, string>>,
  units: Units = 'us',
  axisDeg?: LakeAxis,
  held?: HeldWords,
): string | null {
  const words = formatThicknessReading(reading, units, held);
  if (words === null || reading.where === undefined) return words;
  const place = describeWhere(reading.where, bayNames, axisDeg);
  if (place) return `${words}, ${place}`;
  if (reading.where.point !== undefined) {
    const measured = ` (${THICKNESS_METHOD_LABELS.measured})`;
    return words.includes(measured)
      ? words.replace(measured, ` (${MEASURED_ONCE})`)
      : `${words}, one record`;
  }
  return whereCoversBody(reading.where) ? words : `${words}, part of the lake`;
}

/** How little one figure rests on, as it's said of it wherever it's read. */
export const MEASURED_ONCE = 'measured once';

/** The most places the line names before it only counts them. */
const PLACES_NAMED = 2;

/**
 * How many readings a report's thickness rests on and where they were taken: `1 reading, near the
 * boat ramp`, `4 readings, 3 places`, `2 readings, everywhere they tested`. It says how little a
 * figure may stand for, so it never adds them up into a claim about the lake (D3). `null` with none.
 */
export function thicknessTestedLine(
  iceThickness:
    | {
        readings: readonly { where?: Where; method?: ThicknessMethod }[];
        scope?: 'everywhere_tested' | 'at_spot';
      }
    | undefined,
  bayNames?: Readonly<Record<string, string>>,
): string | null {
  const readings = iceThickness?.readings ?? [];
  if (readings.length === 0) return null;
  const count = `${readings.length} ${readings.length === 1 ? 'reading' : 'readings'}`;
  const places = readings.map((r) => (r.where ? describeWhere(r.where, bayNames) : ''));
  if (places.every((p) => p !== '')) {
    const distinct = [...new Set(places)];
    return distinct.length <= PLACES_NAMED
      ? `${count}, ${distinct.join(' and ')}`
      : `${count}, ${distinct.length} places`;
  }
  // Some readings carry no place in words, so the author's scope is the most that can be said.
  if (places.some((p) => p !== '')) return count;
  if (iceThickness?.scope === 'at_spot') {
    if (readings.length > 1) return `${count}, all in one place`;
    return readings[0]?.method === 'measured' ? 'Measured once' : 'One record';
  }
  // Where the author tested says nothing of a figure somebody else gave them.
  if (iceThickness?.scope === 'everywhere_tested' && !readings.some((r) => r.method === 'told'))
    return `${count}, everywhere they tested`;
  return count;
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────

/** The bold start of the one-line warning. */
export const thinIceLead = (thin: ThinIce, units: Units = 'us'): string =>
  `Thin ice reported: ${thinFound(thin, units)}.`;
/** The rest of the line. */
export const THIN_ICE_LINE =
  'You can break through without warning, and it may keep breaking as you try to climb out.';
/** What opens the long text. */
export const THIN_ICE_MORE = 'Why it matters';
/** The mark on a card or a list row, where there is no room for the line. */
export const THIN_ICE_MARK = 'Thin ice';
/**
 * The mark in full, short enough for one line of a narrow card: `Thin ice: 1.5″`, `Thin ice: didn’t
 * hold`, `Thin ice: 1.5″, secondhand`.
 */
export const thinIceMark = (thin: ThinIce, units: Units = 'us'): string =>
  `${THIN_ICE_MARK}: ${thinFound(thin, units).replace(GAVE_WAY, GAVE_WAY_SHORT).replace(TOLD, TOLD_SHORT)}`;

export const THIN_ICE_TITLE = 'Skating on thin ice';
/** What the long text says in each reader's own units. */
const LOSES: Record<Units, string> = { us: 'an inch', metric: 'a couple of centimeters' };
const OWN_LIMIT: Record<Units, string> = {
  us: `${THIN_ICE_INCHES}″`,
  metric: `${THIN_ICE_CM_SHOWN} cm`,
};

export const thinIcePoints = (
  units: Units = 'us',
): readonly { heading: string; body: string }[] => [
  {
    heading: 'It varies more than it looks',
    body: `Ice can lose ${LOSES[units]} within a few strides, often with nothing to see, and snow hides it. One good spot says little about the next.`,
  },
  {
    heading: 'Getting back out may not work',
    body: 'Ice too thin to hold you is often too thin to climb onto. It keeps breaking at the edge, and breaking your way to shore wears you out fast.',
  },
  {
    heading: 'You have less time than you’d think',
    body: 'Cold water takes your breath first, for about a minute. After that you have around ten minutes before your hands and arms stop doing what you ask.',
  },
  {
    heading: 'Help is slow, and it’s risky for whoever comes',
    body: 'A rescue can take an hour. A friend who comes close, or pulls on a rope from thin ice, can go in too.',
  },
  {
    heading: 'Gear buys time',
    body: 'Claws, a rope, flotation and a dry suit all help, and all of them can fail. An open zipper can fill a suit with water.',
  },
  {
    heading: 'Someone else skating it isn’t an invitation',
    body: 'They may have better gear and intel, and know this lake’s currents and shallows.',
  },
];
/** The same in inches, which is what every email is in. */
export const THIN_ICE_POINTS = thinIcePoints();
export const THIN_ICE_IF_SOMEONE_GOES_IN =
  'If someone goes in, call 911 first. Stay back, talk to them, and throw something that floats or a rope. Don’t walk out to them.';
/** Said wherever the long text is. */
export const thinIceNotAllClear = (units: Units = 'us'): string =>
  `Many experienced skaters treat ${OWN_LIMIT[units]} as their own limit, on small ponds they know, with full gear. A report without this warning isn’t a sign the ice is thick enough either. Check it yourself, and keep checking.`;
export const THIN_ICE_NOT_ALL_CLEAR = thinIceNotAllClear();

/** Where to read more. Other people's guides, linked and never quoted. */
export const THIN_ICE_LINKS: readonly { label: string; url: string }[] = [
  {
    label: 'Lake Ice: how thin is too thin',
    url: 'https://lakeice.squarespace.com/breakthrough-thickness/',
  },
  { label: 'Lake Ice: ice safety', url: 'https://lakeice.squarespace.com/ice-safety/' },
  { label: 'Nordic Skaters: guides', url: 'https://nordicskaters.squarespace.com/' },
];

// ── Nudges as the notes are written ─────────────────────────────────────────────────────────────

const SOON =
  '(?:(?:today|tonight|tomorrow|soon|once|by|on|in|this|next|over|for)\\b|(?:mon|tues?|wed(?:nes)?|thurs?|fri|sat(?:ur)?|sun)(?:day)?\\b)';
/** Said the other way: *not going to be safe*, *I don’t think it will be ready*. */
const NOT_BEFORE = "(?<!\\b(?:not|never|nobody|\\w+n['’]t)\\s(?:\\w+\\s){0,2})";
/**
 * Words that read as a promise about the ice, or about a day that hasn't come: *good to go*, *will be
 * ready*, *should be good tomorrow*, *safe to skate*. Only the plain shapes; a miss costs nothing.
 */
const PROMISES: readonly RegExp[] = [
  /(?<!\b(?:not|isn['’]t|never|no|nowhere near|far from)\s(?:\w+\s)?)\bgood to go\b(?:\s+(?:today|tomorrow|tonight))?/i,
  new RegExp(
    `${NOT_BEFORE}\\b(?:will|should|ought to|going to|gonna)\\s+(?:definitely\\s+|probably\\s+)?be\\s+(?:ready|skateable|skatable|good to go|safe)\\b(?:\\s+(?:by|on|this)?\\s*\\w+)?`,
    'i',
  ),
  new RegExp(
    `${NOT_BEFORE}\\b(?:will|should)\\s+(?:definitely\\s+|probably\\s+)?be\\s+(?:good|great|fine|perfect)\\s+${SOON}`,
    'i',
  ),
  /(?<!\b(?:not|isn['’]t|never|no)\s(?:\w+\s)?)\b(?:safe ice|safe to (?:skate|go|walk))\b/i,
];

/** The first promise in the notes, as it was typed, or `null`. Suggests only: it never blocks a post. */
export function promiseIn(notes: string): string | null {
  for (const re of PROMISES) {
    const found = re.exec(notes)?.[0];
    if (found) return found.replace(/\s+/g, ' ').trim();
  }
  return null;
}
export const promiseNudge = (phrase: string): string =>
  `“${phrase}” can sound like a promise. If you can, say what you measured and where. You can post it either way.`;

/**
 * A number in inches as people type it: `1.5"`, `1 1/2 inches`, `1-3/4″`, `1½ in`, `3/4"`, `1.5-2"`,
 * and `1,5"` with a decimal comma. Never the end of a longer one: `12,5 cm` is not 5, nor is `3,4,5 cm`.
 */
const INCHES =
  /(?<![\d.,/-])(?:(\d{1,2})[\s-]+(\d)\/(\d{1,2})|(\d)\/(\d{1,2})|(\d{0,2})([¼½¾⅛⅜⅝⅞])|(\d{1,2}(?:[.,]\d+)?)\s*(?:-|–|to)\s*\d{1,2}(?:[.,]\d+)?|(\d{1,2}(?:[.,]\d+)?|\.\d+))\s*-?\s*(?:"|”|″|''|inch(?:es)?\b|in\b(?!\s+(?:the|a|my|some|this|that|\d)))/gi;
/** The same in centimeters, which nobody writes in fractions: `4 cm`, `3.5-5 centimeters`, `3,5 cm`. */
const CENTIMETERS =
  /(?<![\d.,/-])(\d{1,2}(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*\d{1,2}(?:[.,]\d+)?)?\s*-?\s*(?:cms?|centimet(?:er|re)s?)\b/gi;
/** Snow, on either side of the figure: `an inch of snow`, `snow about 1"`. Snow ice is ice. */
const SNOW_AFTER =
  /^\s*(?:or so\s+)?(?:of\s+)?(?:\w+\s+){0,2}(?:snow|slush|powder|water|crust)\b(?!\s+ice\b)/i;
const SNOW_BEFORE =
  /\b(?:snow|slush|powder|water|crust)(?:\s+(?:cover|depth|was|is|of|about|around|maybe|only|just)){0,3}[\s:~]*$/i;
/** The ice named right after its figure, which settles it: `no snow, 1.5" of black ice`. */
const ICE_AFTER =
  /^\s*(?:or so\s+)?(?:of\s+)?(?:(?:black|white|clear|gr[ae]y|snow|slush|new)\s+){0,2}ice\b/i;

/** The first figure of what {@link INCHES} matched, as it was written. */
function inchText(m: RegExpMatchArray): string | undefined {
  const [, mixed, top, bottom, n, d, lead, glyph, low, plain] = m;
  if (mixed !== undefined) return `${mixed} ${top}/${bottom}`;
  if (n !== undefined) return `${n}/${d}`;
  if (glyph !== undefined) return `${lead ?? ''}${glyph}`;
  return low ?? plain;
}

/**
 * The thinnest ice figure of 2″ or less written in the notes, as a reading would hold it, or `null`. For
 * the nudge that offers to add it as one, since the warning reads readings and not prose. Written with
 * its unit, so it means the same whichever the author reads in.
 */
export function thinFigureIn(notes: string): ThicknessFigure | null {
  const found = [
    ...[...notes.matchAll(INCHES)].map((m) => ({ m, unit: 'in' as const, text: inchText(m) })),
    ...[...notes.matchAll(CENTIMETERS)].map((m) => ({ m, unit: 'cm' as const, text: m[1] })),
  ];
  let thinnest: { valueCm: number; asTyped: ThicknessAsTyped } | null = null;
  for (const { m, unit, text } of found) {
    const figure = readFigure(text ?? '');
    if (figure === null || figure.n <= 0) continue;
    const valueCm = unit === 'in' ? inchesToCm(figure.n) : figure.n;
    if (thicknessInches(valueCm) > THIN_ICE_INCHES) continue;
    const at = m.index ?? 0;
    const after = notes.slice(at + m[0].length);
    if (!ICE_AFTER.test(after) && (SNOW_AFTER.test(after) || SNOW_BEFORE.test(notes.slice(0, at))))
      continue;
    if (thinnest === null || valueCm < thinnest.valueCm)
      thinnest = { valueCm, asTyped: { unit, low: figure.text } };
  }
  return thinnest;
}
/** Said back in the unit it was written in, whichever its author reads in: it's their own sentence. */
export const thinFigureNudge = (figure: ThicknessFigure): string =>
  `You mention about ${formatThickness(figure, figure.asTyped?.unit === 'cm' ? 'metric' : 'us')}. Want to add it as a thickness reading, so people see the thin-ice warning?`;
