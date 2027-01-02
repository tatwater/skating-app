/**
 * Report input validation + normalization (D22–D25/D41, widened in A10 / D190–D195) — the single
 * client-and-server contract (re-enforced server-side per D37). The report sheet validates with
 * this before submit, and `reports.create` re-runs it at the trust boundary, so the rules live in
 * exactly one place.
 *
 * Observation-friendly (D3): nothing about ice *quality* is required here — a "don't skate here"
 * report carrying only `notes` is valid, and `update` keeps it that way for every report already
 * posted. What's required is just the anchor: a water body, when the skater **left the ice**
 * (`skateEndTime` — the freshest read; Phase 05). The A10 **minimum set** (D189) is a separate,
 * create-only check — `minimumSetGaps` below — so the floor is never retroactive. An optional
 * `skateStartTime` captures when they got on; duration is *derived* (`end − start`), never stored.
 * All reports are public (D13) — there is no visibility field. (Minors can't create reports at
 * all; that gate lives in `reports.create`, not here — D41.)
 *
 * ## Two input shapes, one stored shape
 *
 * The chips (`iceTypes`, `surfaceTags`) and snow each accept the **pre-A10 form** — a bare key, a
 * bare `snowCoverCm` — as well as the located / faceted objects, and normalize to the objects. A
 * phone that has not updated, a draft the offline queue held across the update, and the old web
 * form all keep working against the narrowed schema because normalization happens here, at the
 * contract, not in the schema.
 */

import { type AccidentInput, validateAccident } from './accident';
import { isValidCoord, type LatLng } from './geometry';
import { shownQuality } from './howItWas';
import { landmarkAsksAreSamePlace } from './landmarks';
import {
  type ChipInput,
  chipKeys,
  type LocatedIceType,
  type LocatedSighting,
  type LocatedSurfaceTag,
  type Snow,
  sightingsOf,
  snowIsEmpty,
  toLocatedChip,
  withoutEmptyPlaces,
} from './reportFields';
import { SKATE_TOO_LONG, SKATE_WINDOW_WORDS, skateWindowError } from './skateWindow';
import { shownThickness } from './thicknessOffIce';
import { asTypedOf, type ThicknessAsTyped } from './thicknessShown';
import {
  audienceFor,
  THIN_ICE_COMPANIES,
  THIN_ICE_GEAR,
  THIN_ICE_REACHES,
  type ThinIceContext,
  thinIceContextFor,
  thinIceOf,
} from './thinIce';
import { shownThinIceContext } from './thinIceReach';
import {
  CONDITION_SOURCES,
  type ConditionSource,
  ICE_TYPES,
  type IceType,
  OBSERVED_FROM,
  type ObservedFrom,
  PRECIP_TYPES,
  type PrecipType,
  SIGHTINGS,
  type Sighting,
  SKATE_END_PRECISIONS,
  SKATE_QUALITIES,
  SKY_CONDITIONS,
  type SkateEndPrecision,
  type SkateQuality,
  type SkyCondition,
  SNOW_COVERAGES,
  SNOW_DRIFTS,
  SNOW_IMPEDIMENTS,
  SUITABILITIES,
  SURFACE_TAGS,
  type Suitability,
  type SurfaceTag,
  THICKNESS_METHODS,
  THICKNESS_SCOPES,
  type ThicknessMethod,
  type ThicknessScope,
} from './types';
import { seenMoment, seenOffIce } from './whenSeen';
import { isWholeLakeOpen, validateWhere, type Where, whereCoversBody } from './where';
import { ACCESS_LINE_MAX_CHARS } from './writeCaps';

/** A skate-end time more than this far past `now` is treated as implausibly future and rejected. */
export const SKATE_TIME_FUTURE_TOLERANCE_MS = 60 * 60 * 1000;

export interface ThicknessReadingInput {
  valueCm?: number;
  minCm?: number;
  /** Absent with `minCm` present ⇒ a **lower bound** ("at least 4 inches") — D195. */
  maxCm?: number;
  /** The figure as its author typed it (D559). Kept only while it says what the centimeters do. */
  asTyped?: ThicknessAsTyped;
  method: ThicknessMethod;
  /** Pole-test count, `poke` readings only (D195). Person- and pole-relative; never converted to cm. */
  pokeCount?: number;
  /** Whether it held the skater: what happened, never our word for the ice (D195, D3). */
  supportable?: boolean;
  where?: Where;
  coord?: LatLng;
  note?: string;
}

export interface ReportConditionsInput {
  airTempC?: number;
  windSpeedKph?: number;
  windDir?: string;
  sky?: SkyCondition;
  precip?: PrecipType;
  source?: ConditionSource;
}

/**
 * **A sighting its author says is a hazard already on the map**, by the sighting's key (`sightingKey`).
 * Theirs to say and never inferred: without it a sighting goes up as a hazard of its own, however close
 * another one is. Never stored: it only settles what goes on the map. What they said of that hazard is a
 * confirmation like any other.
 */
export interface SaidSame {
  sighting: string;
  hazardId: string;
}

export interface ReportInput {
  waterBodyId: string;
  /** When the skater **left the ice** — the primary sort key everywhere (D28; Phase 05 rename). */
  skateEndTime: number;
  /** Optional — when they got *on* the ice. Duration is derived (`end − start`), never stored. */
  skateStartTime?: number;
  /** How exact the end time is (D192). Stamped by the sheet; absent from older clients. */
  skateEndPrecision?: SkateEndPrecision;
  /** How the author saw it (D191). Absent means unstated — there is no backfill. */
  observedFrom?: ObservedFrom;
  /**
   * What the author saw rather than skated (D189, D210): from shore or secondhand, any sighting;
   * from the ice, only one located to the part of the body they did not skate.
   */
  sightings?: ChipInput<Sighting>[];
  /** @deprecated The pre-D210 single sighting; lifted into `sightings`. Older clients only. */
  sighting?: Sighting;
  /** The sightings that are of a hazard already on the map, since the author said so (`SaidSame`). */
  sameAs?: SaidSame[];
  iceTypes?: ChipInput<IceType>[];
  surfaceTags?: ChipInput<SurfaceTag>[];
  skateQuality?: SkateQuality;
  suitability?: Suitability;
  iceThickness?: { readings: ThicknessReadingInput[]; scope?: ThicknessScope };
  /** How the author was out there, asked under 2″ and always optional (D502). */
  thinIceContext?: ThinIceContext;
  /**
   * Someone went through the ice (D503). On an edit, absent leaves what is stored alone, since an older
   * app doesn't know the section is there, and `null` removes it.
   */
  accident?: AccidentInput | null;
  snow?: Snow;
  /** @deprecated The pre-A10 single number; normalized into `snow.depthCm`. Older clients only. */
  snowCoverCm?: number;
  conditions?: ReportConditionsInput;
  notes?: string;
  /**
   * Optional put-in pin the skater dropped (access point); becomes `reports.point`. `null` takes it off, on
   * an edit; left out, an edit leaves the stored one alone.
   */
  point?: LatLng | null;
  /**
   * The known A06d put-in the skater tapped (A10 §7.1 / D198) — the *named* thing `point` snapped
   * to, when it did. The server checks it is a live put-in of this body; absent when the point is
   * "somewhere else" (and that point is then the put-in's proposal, `putIns.listForBody` derives).
   */
  putInId?: string;
  /**
   * The lot the skater parked at, with or without a condition said of it. The server keeps it only
   * while the lake lists that lot. On an edit, absent leaves what is stored alone and `null` takes it
   * off, as for `accident`.
   */
  parkingAreaId?: string | null;
  /**
   * Their own line about a put-in they placed by hand (D742): a spot no launch or lot stands at has nothing
   * to hang an alert on, so it's kept here and goes nowhere else. On an edit, absent leaves it alone, since
   * an older app doesn't know it's there, and `null` takes it off.
   */
  gettingOnNote?: string | null;
  /**
   * The per-report put-in opt-out (Phase 04 decision #7): `false` keeps the precise put-in off the map
   * and, for a report published from a track, clips the path's ends (D58). Omitted means shown — the
   * stored field is optional with that default, so the form only sends the opt-out. See
   * `putInPrivacy.ts` for the copy and the remembered default.
   */
  showPutIn?: boolean;
  /** The author pressed that switch, whichever way it's left: a new report's is remembered for the next. */
  showPutInChosen?: boolean;
}

export interface NormalizedThicknessReading {
  valueCm?: number;
  minCm?: number;
  maxCm?: number;
  asTyped?: ThicknessAsTyped;
  method: ThicknessMethod;
  pokeCount?: number;
  supportable?: boolean;
  where?: Where;
  coord?: LatLng;
  note?: string;
}

/** Normalized conditions — `source` is always set (defaulted to `user`), matching the stored shape. */
export interface NormalizedConditions {
  airTempC?: number;
  windSpeedKph?: number;
  windDir?: string;
  sky?: SkyCondition;
  precip?: PrecipType;
  source: ConditionSource;
}

/** The clean, defaulted report ready for `reports.create` to server-stamp + insert. */
export interface NormalizedReport {
  waterBodyId: string;
  skateEndTime: number;
  skateStartTime?: number;
  skateEndPrecision?: SkateEndPrecision;
  observedFrom?: ObservedFrom;
  /** Present only when non-empty, like the thickness section. */
  sightings?: LocatedSighting[];
  iceTypes: LocatedIceType[];
  surfaceTags: LocatedSurfaceTag[];
  skateQuality?: SkateQuality;
  /** Held to *Experienced only* or *Don't go* where the readings are under 2″ (D502), and to *Don't go* or none off the ice (D629, `audienceFor`). */
  suitability?: Suitability;
  iceThickness?: { readings: NormalizedThicknessReading[]; scope?: ThicknessScope };
  /** Present only with something said, on a report that carries the thin-ice warning. */
  thinIceContext?: ThinIceContext;
  accident?: AccidentInput;
  snow?: Snow;
  conditions?: NormalizedConditions;
  notes?: string;
  point?: LatLng;
  putInId?: string;
  parkingAreaId?: string;
  gettingOnNote?: string;
}

/**
 * The longest a Report's notes may be, trimmed. No client sets a limit (the A10 sheet writes a Post's
 * body, not notes), so this is the founder-approved default; a longer note is refused, and rows
 * already longer stay as they are.
 */
export const REPORT_NOTES_MAX_CHARS = 5_000;

// The caps on a Report's lists (B07). No client sets any: the sheet takes as many places, readings
// and photos as a person adds. Each is set far past a real day on the ice — a handful of chips, two
// or three readings, a dozen photos — and at what `posts.create` was proven to carry with every
// member of a full Post at every cap at once, on a throwaway backend (Convex's 1 s, 16 MiB and
// 4,096-read limits). One rule for every writer: the create, an edit, and the queue before it
// spends a photo, so a draft past a cap waits with the reason rather than failing at the end.

/** The most chips one located field (sightings, ice types, surface tags) may carry. */
export const REPORT_MAX_CHIPS_PER_FIELD = 30;

/** The longest one chip's note may be, trimmed. Only older forms wrote one; a sentence or two. */
export const REPORT_CHIP_NOTE_MAX_CHARS = 280;

/**
 * The longest a wind direction may be, trimmed. It is compass letters, filled in from the weather; the
 * cap is so that nothing on a Report is unbounded, and one notice can read back twenty of them.
 */
export const REPORT_WIND_DIR_MAX_CHARS = 40;

/** The most thickness readings one Report may carry. Each one's note is capped as a chip's is. */
export const REPORT_MAX_READINGS = 50;

/** The most photos one Report may carry. A Post's whole set is capped too (`POST_MAX_PHOTOS`). */
export const REPORT_MAX_PHOTOS = 100;

/** "are 120 …; keep it to 50 or fewer" — the words every count cap refuses with. */
function tooMany(count: number, max: number, what: string): string {
  return `${count.toLocaleString('en-US')} ${what} is more than one report can carry; keep it to ${max.toLocaleString('en-US')} or fewer`;
}

/**
 * Why a Report's photos are too many, or `null` — the server's create and edit, and the queue. An
 * edit passes what the Report holds now (`held`): a Report already past the cap may keep as many,
 * or fewer, never more (`CapsHeld`).
 */
export function reportPhotosRefusal(count: number, held = 0): string | null {
  const max = Math.max(REPORT_MAX_PHOTOS, held);
  return count > max ? tooMany(count, max, 'photos') : null;
}

/**
 * **What an edited Report already holds past a cap** (B07): a cap never traps an author out of
 * correcting or removing what they wrote. A Report written before a cap, or past it some other
 * way, may be edited as long as the edit makes no list longer and no note longer — each limit is
 * the cap or what the Report holds, whichever is more. `capsHeldBy` reads it off the stored Report.
 */
export interface CapsHeld {
  sightings: number;
  iceTypes: number;
  surfaceTags: number;
  readings: number;
  /** Per chip field, and for the readings, the trimmed lengths of the notes already past `REPORT_CHIP_NOTE_MAX_CHARS`. */
  chipNotes: { sightings: number[]; iceTypes: number[]; surfaceTags: number[]; readings: number[] };
  /** The Report's notes, trimmed. */
  notes: number;
}

/** What a stored Report holds against the caps (`CapsHeld`). */
export function capsHeldBy(report: {
  sightings?: readonly ChipInput<string>[];
  iceTypes?: readonly ChipInput<string>[];
  surfaceTags?: readonly ChipInput<string>[];
  iceThickness?: { readings: readonly { method: string; note?: string }[] };
  notes?: string;
}): CapsHeld {
  const longNotes = (chips: readonly (ChipInput<string> | { note?: string })[] | undefined) =>
    (chips ?? []).flatMap((chip) => {
      const length = typeof chip === 'string' ? 0 : (chip.note?.trim().length ?? 0);
      return length > REPORT_CHIP_NOTE_MAX_CHARS ? [length] : [];
    });
  return {
    sightings: report.sightings?.length ?? 0,
    iceTypes: report.iceTypes?.length ?? 0,
    surfaceTags: report.surfaceTags?.length ?? 0,
    readings: report.iceThickness?.readings.length ?? 0,
    chipNotes: {
      sightings: longNotes(report.sightings),
      iceTypes: longNotes(report.iceTypes),
      surfaceTags: longNotes(report.surfaceTags),
      readings: longNotes(report.iceThickness?.readings),
    },
    notes: report.notes?.trim().length ?? 0,
  };
}

export interface ReportValidationError {
  field: string;
  message: string;
}

export type ReportValidationResult =
  | { ok: true; normalized: NormalizedReport }
  | { ok: false; errors: ReportValidationError[] };

/**
 * The one validation message with a caller outside the form: both apps report a future-skate-time
 * rejection as an analytics signal (Phase 07-2), because that failure is almost always **device clock
 * skew costing someone a report**, not someone claiming a skate that hasn't happened — and a
 * persistent non-zero rate is the case for widening `SKATE_TIME_FUTURE_TOLERANCE_MS`. Shared as a
 * constant so the check and the copy can't drift into a silently-dead detector.
 */
export const FUTURE_SKATE_TIME_MESSAGE = 'cannot be in the future';
const RANGE_UPSIDE_DOWN = 'minCm must be ≤ maxCm';
const SIGHTING_NEEDS_VANTAGE =
  'needs to say how it was seen — on the ice, from shore, or secondhand';

/** Its sentence, which the sheet says beside the question too. */
export const SIGHTING_NEEDS_VANTAGE_WORDS =
  'Say how you saw it: on the ice, from shore, or secondhand.';

/** Did this validation fail on the future-skate-time rule? See `FUTURE_SKATE_TIME_MESSAGE`. */
export function hasFutureSkateTimeError(errors: readonly ReportValidationError[]): boolean {
  return errors.some((e) => e.field === 'skateEndTime' && e.message === FUTURE_SKATE_TIME_MESSAGE);
}

/** What each part of a report is called when something in it is refused. */
const PART_WORDS: Readonly<Record<string, string>> = {
  waterBodyId: 'the lake',
  skateEndTime: 'the time you got off the ice',
  skateEndPrecision: 'the time you got off the ice',
  skateStartTime: 'the time you got on the ice',
  observedFrom: 'how you saw it',
  sighting: 'what you saw',
  sightings: 'what you saw',
  iceTypes: 'the ice',
  surfaceTags: 'the surface',
  skateQuality: 'how it was',
  suitability: 'who it’s for',
  iceThickness: 'the thickness',
  thinIceContext: 'the thin ice questions',
  accident: 'the part about someone going through',
  snow: 'the snow',
  snowCoverCm: 'the snow',
  conditions: 'the weather',
  point: 'where you got on the ice',
  putInId: 'where you got on the ice',
};

const sentence = (words: string) => `${words[0]?.toUpperCase()}${words.slice(1)}.`;

/** One refusal as a sentence. The field's own name is ours, so it never appears. */
function errorSentence(
  { field, message }: ReportValidationError,
  observedFrom: ObservedFrom | undefined,
): string {
  // A cap's words count something out already: "31 places is more than one report can carry; …".
  if (/^\d.* more than one report can carry; /.test(message)) return sentence(message);
  if (message.includes(' characters; shorten ')) {
    if (field === 'gettingOnNote')
      return sentence(`the line about where you got on ${message}, under Access`);
    return sentence(field === 'notes' ? `your notes ${message}` : `one of your notes ${message}`);
  }
  if (/^iceThickness\.readings\[\d+\]$/.test(field)) {
    return message === RANGE_UPSIDE_DOWN
      ? 'One of your thickness ranges is upside down: its “at most” is less than its “at least”.'
      : 'One of your thickness readings has no number. Add one, say whether the ice held you, or remove the reading.';
  }
  if (/^iceThickness\.readings\[\d+\]\.pokeCount$/.test(field))
    return 'One of your poke tests needs its number of pokes, as a whole number.';
  if (field === 'skateEndTime') {
    return message === FUTURE_SKATE_TIME_MESSAGE
      ? `The time ${seenMoment(observedFrom)} is in the future. Check the day and the time.`
      : `Say when ${seenMoment(observedFrom)}.`;
  }
  if (field === 'skateStartTime')
    return SKATE_WINDOW_WORDS[message === SKATE_TOO_LONG ? 'too_long' : 'backward'];
  if (field === 'accident.who') return 'Say who went in.';
  if (field === 'accident.at')
    return 'The time someone went through should be within the day before you got off the ice.';
  if (field === 'sightings' && message === SIGHTING_FROM_ICE_MESSAGE) return sentence(message);
  if (field === 'sightings' && message === SIGHTING_NEEDS_VANTAGE)
    return SIGHTING_NEEDS_VANTAGE_WORDS;
  if (message === WHOLE_LAKE_ALONE_MESSAGE) return message;
  if (field.endsWith('.where.words'))
    return 'The words you gave for a place are too long. Shorten them.';
  const part = PART_WORDS[field.split(/[.[]/)[0] as string] ?? 'this report';
  return `Something about ${part} didn’t come through right. Check it and try again.`;
}

/**
 * **What a refused report says to its author**: the validator's findings as sentences, each once.
 * `field: message` is for a log, not for anyone to read. `observedFrom` says what its time is called.
 */
export function reportErrorWords(
  errors: readonly ReportValidationError[],
  observedFrom?: ObservedFrom,
): string {
  return [...new Set(errors.map((error) => errorSentence(error, observedFrom)))].join(' ');
}

export interface ReportValidationContext {
  /** Current time (epoch ms) — injected, not read, so validation stays pure/testable. */
  now: number;
  /** An edit: what the Report holds now, which it may keep past a cap but not grow (`CapsHeld`). */
  held?: CapsHeld;
}

function isMember<T extends string>(arr: readonly T[], value: unknown): value is T {
  // `Array.includes` safely returns false for a non-string, so no separate typeof guard is needed.
  return (arr as readonly string[]).includes(value as string);
}

/** A finite number ≥ 0 — thickness/snow/wind can't be negative. Callers pass a defined number. */
function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/**
 * Validate one thickness reading, pushing any problems (path-prefixed) into `errors`. Returns the
 * normalized reading, or `null` if it was invalid.
 *
 * Rule (D22, relaxed by D195): a reading is a single `valueCm` **XOR** a range — and a range may now
 * be `minCm` alone, the lower bound the corpus gives nearly as often as a number ("at least 4"),
 * with `minCm <= maxCm` when both are present. A `poke` reading is the exception to "a value or a
 * range": its count *is* the reading, and the cm figure beside it is the skater's own estimate,
 * optional. Every other method forbids `pokeCount`, so a count can never masquerade as a measurement.
 * A spot marked only *held* or *didn't hold* (D502) is an `estimated` reading with the word and no
 * figure; a *measured* one still needs its number.
 */
function validateReading(
  reading: ThicknessReadingInput,
  path: string,
  errors: ReportValidationError[],
): NormalizedThicknessReading | null {
  const before = errors.length;
  const { valueCm, minCm, maxCm, pokeCount } = reading;

  const methodKnown = isMember(THICKNESS_METHODS, reading.method);
  if (!methodKnown) {
    errors.push({ field: `${path}.method`, message: 'must be measured, estimated, poke or told' });
  }
  const isPoke = methodKnown && reading.method === 'poke';

  if (isPoke) {
    if (pokeCount === undefined || !Number.isInteger(pokeCount) || pokeCount < 0) {
      errors.push({
        field: `${path}.pokeCount`,
        message: 'a poke reading needs a whole-number count',
      });
    }
  } else if (pokeCount !== undefined) {
    errors.push({ field: `${path}.pokeCount`, message: 'only a poke reading carries a count' });
  }

  const hasCm = valueCm !== undefined || minCm !== undefined || maxCm !== undefined;
  if (valueCm !== undefined && (minCm !== undefined || maxCm !== undefined)) {
    errors.push({ field: path, message: 'give a single value OR a min/max range, not both' });
  } else if (valueCm !== undefined) {
    if (!isNonNegativeFinite(valueCm)) {
      errors.push({ field: `${path}.valueCm`, message: 'must be a number ≥ 0' });
    }
  } else if (minCm !== undefined || maxCm !== undefined) {
    if (minCm === undefined) {
      // An upper bound alone ("under 2") is spelled `minCm: 0, maxCm: 5`; a bare max hides the zero.
      errors.push({ field: path, message: 'a range needs minCm (maxCm alone is not a range)' });
    } else if (
      !isNonNegativeFinite(minCm) ||
      (maxCm !== undefined && !isNonNegativeFinite(maxCm))
    ) {
      errors.push({ field: path, message: 'minCm and maxCm must be numbers ≥ 0' });
    } else if (maxCm !== undefined && minCm > maxCm) {
      errors.push({ field: path, message: RANGE_UPSIDE_DOWN });
    }
  } else if (
    !isPoke &&
    !(
      (reading.method === 'estimated' || reading.method === 'told') &&
      reading.supportable !== undefined
    )
  ) {
    errors.push({
      field: path,
      message: 'add a number, a range or whether it held you, or remove the reading',
    });
  }

  if (reading.supportable !== undefined && typeof reading.supportable !== 'boolean') {
    errors.push({ field: `${path}.supportable`, message: 'must be true or false' });
  }

  let where: Where | undefined;
  if (reading.where !== undefined) {
    where = validateWhere(reading.where, `${path}.where`, errors) ?? undefined;
  }

  if (reading.coord !== undefined && !isValidCoord(reading.coord)) {
    errors.push({ field: `${path}.coord`, message: 'is not a valid coordinate' });
  }

  if (errors.length > before) return null;

  const normalized: NormalizedThicknessReading = { method: reading.method };
  if (valueCm !== undefined) normalized.valueCm = valueCm;
  else if (hasCm) {
    normalized.minCm = minCm;
    if (maxCm !== undefined) normalized.maxCm = maxCm;
  }
  // Never refused: the centimeters are the reading, and a text that says another number is dropped.
  const asTyped = asTypedOf(reading);
  if (asTyped !== undefined) normalized.asTyped = asTyped;
  if (isPoke) normalized.pokeCount = pokeCount;
  if (reading.supportable !== undefined) normalized.supportable = reading.supportable;
  if (where !== undefined) normalized.where = where;
  if (reading.coord !== undefined) normalized.coord = reading.coord;
  const note = reading.note?.trim();
  if (note) normalized.note = note;
  return normalized;
}

/** The optional answers under 2″ (D502): each a known one, the gear once each; nothing said is absent. */
function validateThinIceContext(
  context: ThinIceContext | undefined,
  errors: ReportValidationError[],
): ThinIceContext | undefined {
  if (context === undefined) return undefined;
  const { reach, gear, company } = context;
  if (reach !== undefined && !isMember(THIN_ICE_REACHES, reach))
    errors.push({ field: 'thinIceContext.reach', message: 'is not a known answer' });
  if (company !== undefined && !isMember(THIN_ICE_COMPANIES, company))
    errors.push({ field: 'thinIceContext.company', message: 'is not a known answer' });
  if (gear !== undefined && !(Array.isArray(gear) && gear.every((g) => isMember(THIN_ICE_GEAR, g))))
    errors.push({ field: 'thinIceContext.gear', message: 'is not a known list of gear' });
  const kept: ThinIceContext = {
    ...(reach !== undefined ? { reach } : {}),
    // In the list's own order, each once, whatever order they were tapped in.
    ...(Array.isArray(gear) && gear.length > 0
      ? { gear: THIN_ICE_GEAR.filter((g) => gear.includes(g)) }
      : {}),
    ...(company !== undefined ? { company } : {}),
  };
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * Would `validateReportInput` accept this reading? The same rule as `validateReading`, exposed for
 * a caller that *builds* readings from somewhere other than the form — the extraction mappers — so
 * a reading the sheet could never post (a poke with no count, an estimate with no number) is
 * dropped at the source instead of failing the whole report at *Post*. One rule, one place.
 */
export function isValidThicknessReading(reading: ThicknessReadingInput): boolean {
  return validateReading(reading, 'reading', []) !== null;
}

/**
 * May a report from this vantage carry this sighting (D189, amended by D210)? From shore or
 * secondhand, any sighting — "still open" is what someone on the bank reports. **From the ice, only
 * a located one**: the part of the body the author saw but did not skate ("the south end is still
 * open", "ice from Rocky Point to Kimball's"). A sighting of the whole body from on it would be a
 * surface chip, so a `where` that covers the body (`whereCoversBody`) does not count. With no
 * vantage stated it is nobody's. The validator, both extraction engines and the sheet ask this.
 */
export function sightingAllowedFrom(
  observedFrom: ObservedFrom | undefined,
  where?: Where,
): boolean {
  if (observedFrom === undefined) return false;
  if (observedFrom !== 'on_ice') return true;
  return !whereCoversBody(where);
}

/** Why a sighting was refused — the words the validator and the sheet both use. */
export const SIGHTING_FROM_ICE_MESSAGE =
  "from the ice, a sighting says which part of the lake you saw but didn't skate";

/**
 * Why open water on the whole lake was refused beside anything else seen there (D695): ice or snow, or one
 * place of the same water. The sheet lets go of one as the other is said, and no app before it offered the
 * whole lake, so this is for a report from anything else.
 */
export const WHOLE_LAKE_ALONE_MESSAGE =
  'You said the whole lake was open water, and something else you saw there too. Take one of them off.';

function validateConditions(
  conditions: ReportConditionsInput,
  errors: ReportValidationError[],
): NormalizedConditions {
  if (conditions.airTempC !== undefined && !Number.isFinite(conditions.airTempC)) {
    errors.push({ field: 'conditions.airTempC', message: 'must be a number' });
  }
  if (conditions.windSpeedKph !== undefined && !isNonNegativeFinite(conditions.windSpeedKph)) {
    errors.push({ field: 'conditions.windSpeedKph', message: 'must be a number ≥ 0' });
  }
  if (conditions.sky !== undefined && !isMember(SKY_CONDITIONS, conditions.sky)) {
    errors.push({ field: 'conditions.sky', message: 'is not a known sky condition' });
  }
  if (conditions.precip !== undefined && !isMember(PRECIP_TYPES, conditions.precip)) {
    errors.push({ field: 'conditions.precip', message: 'is not a known precipitation type' });
  }
  if (conditions.source !== undefined && !isMember(CONDITION_SOURCES, conditions.source)) {
    errors.push({ field: 'conditions.source', message: 'is not a known source' });
  }

  // Phase 02a conditions are manual entry (D19) — default the provenance to the user. Built even on
  // error (the caller discards it when `errors` is non-empty), so the return type stays concrete.
  const normalized: NormalizedConditions = { source: conditions.source ?? 'user' };
  if (conditions.airTempC !== undefined) normalized.airTempC = conditions.airTempC;
  if (conditions.windSpeedKph !== undefined) normalized.windSpeedKph = conditions.windSpeedKph;
  const windDir = conditions.windDir?.trim();
  if (windDir && windDir.length > REPORT_WIND_DIR_MAX_CHARS) {
    errors.push({ field: 'conditions.windDir', message: 'is not a direction' });
  } else if (windDir) normalized.windDir = windDir;
  if (conditions.sky !== undefined) normalized.sky = conditions.sky;
  if (conditions.precip !== undefined) normalized.precip = conditions.precip;
  return normalized;
}

/**
 * A Report's sightings as the server normalizes them (`validateReportInput`), the invalid ones
 * dropped — what a sighting pin's key (`sightingPinKey`) is computed from, on either side (B07).
 */
export function normalizeSightings(chips: readonly ChipInput<Sighting>[]): LocatedSighting[] {
  return validateChips(chips, SIGHTINGS, 'sightings', '', []);
}

/**
 * Validate a chip list in either shape and normalize every entry to the located object. A bare
 * string chip is the pre-A10 form (and the quick-tap form); a located chip validates its `where`.
 */
function validateChips<T extends string>(
  chips: readonly ChipInput<T>[],
  vocabulary: readonly T[],
  field: string,
  unknownMessage: string,
  errors: ReportValidationError[],
  held?: { count: number; notes: readonly number[] },
): { type: T; where?: Where; note?: string }[] {
  const out: { type: T; where?: Where; note?: string }[] = [];
  const maxChips = Math.max(REPORT_MAX_CHIPS_PER_FIELD, held?.count ?? 0);
  if (chips.length > maxChips) {
    errors.push({ field, message: tooMany(chips.length, maxChips, 'places') });
    return out;
  }
  /** The notes past the cap, longest first, each held to the longest the Report already had. */
  const longNotes: { path: string; length: number }[] = [];
  for (const [i, chip] of chips.entries()) {
    const path = `${field}[${i}]`;
    const before = errors.length;
    const located = toLocatedChip(chip);
    if (!isMember(vocabulary, located.type)) errors.push({ field: path, message: unknownMessage });
    let where: Where | undefined;
    if (located.where !== undefined) {
      where = validateWhere(located.where, `${path}.where`, errors) ?? undefined;
    }
    const note = located.note?.trim();
    if (note && note.length > REPORT_CHIP_NOTE_MAX_CHARS) {
      longNotes.push({ path: `${path}.note`, length: note.length });
    }
    if (errors.length > before) continue;
    const normalized: { type: T; where?: Where; note?: string } = { type: located.type };
    if (where !== undefined) normalized.where = where;
    if (note) normalized.note = note;
    out.push(normalized);
  }
  refuseLongNotes(longNotes, held?.notes, errors);
  // Left off and never refused: an older app still sends one, and its author can't see what's wrong.
  return withoutEmptyPlaces(out);
}

/**
 * A note past the cap passes only against one the Report already held at least as long: an edit may
 * keep, shorten or drop those, never lengthen one or add another.
 */
function refuseLongNotes(
  longNotes: { path: string; length: number }[],
  held: readonly number[] | undefined,
  errors: ReportValidationError[],
): void {
  const allowed = [...(held ?? [])].sort((a, b) => b - a);
  longNotes.sort((a, b) => b.length - a.length);
  for (const [k, { path, length }] of longNotes.entries()) {
    const max = Math.max(REPORT_CHIP_NOTE_MAX_CHARS, allowed[k] ?? 0);
    if (length <= max) continue;
    errors.push({
      field: path,
      message: `is ${length.toLocaleString('en-US')} characters; shorten it to ${max.toLocaleString('en-US')} or fewer`,
    });
  }
}

/**
 * Validate the snow section in either shape — the D194 object, or the pre-A10 `snowCoverCm` number,
 * which becomes `depthCm`. When both arrive the object wins and the number must agree, so a client
 * cannot send two depths. Returns `undefined` for a section that says nothing.
 */
function validateSnow(
  snow: Snow | undefined,
  snowCoverCm: number | undefined,
  errors: ReportValidationError[],
): Snow | undefined {
  const before = errors.length;
  const normalized: Snow = {};
  if (snow !== undefined) {
    if (snow.coverage !== undefined) {
      if (!isMember(SNOW_COVERAGES, snow.coverage)) {
        errors.push({ field: 'snow.coverage', message: 'is not a known coverage' });
      } else normalized.coverage = snow.coverage;
    }
    if (snow.impediment !== undefined) {
      if (!isMember(SNOW_IMPEDIMENTS, snow.impediment)) {
        errors.push({ field: 'snow.impediment', message: 'is not a known impediment' });
      } else normalized.impediment = snow.impediment;
    }
    if (snow.drifts !== undefined) {
      if (!isMember(SNOW_DRIFTS, snow.drifts)) {
        errors.push({ field: 'snow.drifts', message: 'is not a known drift value' });
      } else normalized.drifts = snow.drifts;
    }
    if (snow.depthCm !== undefined) {
      if (!isNonNegativeFinite(snow.depthCm)) {
        errors.push({ field: 'snow.depthCm', message: 'must be a number ≥ 0' });
      } else normalized.depthCm = snow.depthCm;
    }
    if (snow.plowedPath !== undefined) {
      if (typeof snow.plowedPath !== 'boolean') {
        errors.push({ field: 'snow.plowedPath', message: 'must be true or false' });
      } else normalized.plowedPath = snow.plowedPath;
    }
  }
  if (snowCoverCm !== undefined) {
    if (!isNonNegativeFinite(snowCoverCm)) {
      errors.push({ field: 'snowCoverCm', message: 'must be a number ≥ 0' });
    } else if (normalized.depthCm !== undefined && normalized.depthCm !== snowCoverCm) {
      errors.push({ field: 'snowCoverCm', message: 'disagrees with snow.depthCm' });
    } else if (normalized.depthCm === undefined) normalized.depthCm = snowCoverCm;
  }
  if (errors.length > before || snowIsEmpty(normalized)) return undefined;
  return normalized;
}

/**
 * Validate + normalize a report submission. Collects *all* problems (so the form can show them at
 * once) rather than failing on the first. On success, returns a `NormalizedReport` with arrays
 * defaulted, chips located, strings trimmed, and empty/optional sections dropped — ready for the
 * server to stamp `authorId`/`reportTime`/`point`-fallback and insert.
 */
export function validateReportInput(
  input: ReportInput,
  ctx: ReportValidationContext,
): ReportValidationResult {
  const errors: ReportValidationError[] = [];

  if (!input.waterBodyId || input.waterBodyId.trim() === '') {
    errors.push({ field: 'waterBodyId', message: 'is required' });
  }

  if (!Number.isFinite(input.skateEndTime) || input.skateEndTime <= 0) {
    errors.push({ field: 'skateEndTime', message: 'is required' });
  } else if (input.skateEndTime > ctx.now + SKATE_TIME_FUTURE_TOLERANCE_MS) {
    errors.push({ field: 'skateEndTime', message: FUTURE_SKATE_TIME_MESSAGE });
  }

  // Optional start (when they got on the ice). Must be a valid instant, not after the end, and less
  // than a day before it (`skateWindowTrouble`) — duration is `end − start` (Phase 05).
  if (input.skateStartTime !== undefined) {
    if (!Number.isFinite(input.skateStartTime) || input.skateStartTime <= 0) {
      errors.push({ field: 'skateStartTime', message: 'must be a valid time' });
    } else if (Number.isFinite(input.skateEndTime)) {
      const error = skateWindowError(input.skateStartTime, input.skateEndTime);
      if (error !== null) errors.push(error);
    }
  }

  if (
    input.skateEndPrecision !== undefined &&
    !isMember(SKATE_END_PRECISIONS, input.skateEndPrecision)
  ) {
    errors.push({ field: 'skateEndPrecision', message: 'is not a known precision' });
  }

  if (input.observedFrom !== undefined && !isMember(OBSERVED_FROM, input.observedFrom)) {
    errors.push({ field: 'observedFrom', message: 'is not a known vantage' });
  }
  // The pre-D210 single sighting is lifted into the list; a client sends one shape or the other.
  if (input.sighting !== undefined && input.sightings !== undefined) {
    errors.push({ field: 'sighting', message: 'send sightings, not both' });
  }
  const held = ctx.held;
  const sightings = validateChips(
    input.sightings ?? (input.sighting !== undefined ? [input.sighting] : []),
    SIGHTINGS,
    input.sightings !== undefined ? 'sightings' : 'sighting',
    'is not a known sighting',
    errors,
    held && { count: held.sightings, notes: held.chipNotes.sightings },
  );
  for (const sighting of sightings) {
    if (sightingAllowedFrom(input.observedFrom, sighting.where)) continue;
    errors.push({
      field: 'sightings',
      message: input.observedFrom === 'on_ice' ? SIGHTING_FROM_ICE_MESSAGE : SIGHTING_NEEDS_VANTAGE,
    });
    break;
  }
  if (seenOffIce(input.observedFrom) && sightings.length > 1 && sightings.some(isWholeLakeOpen))
    errors.push({ field: 'sightings', message: WHOLE_LAKE_ALONE_MESSAGE });

  const iceTypes = validateChips(
    input.iceTypes ?? [],
    ICE_TYPES,
    'iceTypes',
    'is not a known ice type',
    errors,
    held && { count: held.iceTypes, notes: held.chipNotes.iceTypes },
  );
  const surfaceTags = validateChips(
    input.surfaceTags ?? [],
    SURFACE_TAGS,
    'surfaceTags',
    'is not a known surface tag',
    errors,
    held && { count: held.surfaceTags, notes: held.chipNotes.surfaceTags },
  );

  if (input.skateQuality !== undefined && !isMember(SKATE_QUALITIES, input.skateQuality)) {
    errors.push({ field: 'skateQuality', message: 'is not a known quality' });
  }
  if (input.suitability !== undefined && !isMember(SUITABILITIES, input.suitability)) {
    errors.push({ field: 'suitability', message: 'is not a known suitability' });
  }

  const normalizedReadings: NormalizedThicknessReading[] = [];
  let thicknessScope: ThicknessScope | undefined;
  if (input.iceThickness !== undefined) {
    const readings = input.iceThickness.readings;
    if (!Array.isArray(readings)) {
      errors.push({ field: 'iceThickness.readings', message: 'must be a list of readings' });
    } else if (readings.length > Math.max(REPORT_MAX_READINGS, held?.readings ?? 0)) {
      errors.push({
        field: 'iceThickness.readings',
        message: tooMany(
          readings.length,
          Math.max(REPORT_MAX_READINGS, held?.readings ?? 0),
          'readings',
        ),
      });
    } else {
      const longNotes: { path: string; length: number }[] = [];
      for (const [i, reading] of readings.entries()) {
        const path = `iceThickness.readings[${i}]`;
        const normalized = validateReading(reading, path, errors);
        if (!normalized) continue;
        normalizedReadings.push(normalized);
        const length = normalized.note?.length ?? 0;
        if (length > REPORT_CHIP_NOTE_MAX_CHARS) longNotes.push({ path: `${path}.note`, length });
      }
      refuseLongNotes(longNotes, held?.chipNotes.readings, errors);
    }
    if (input.iceThickness.scope !== undefined) {
      if (!isMember(THICKNESS_SCOPES, input.iceThickness.scope)) {
        errors.push({ field: 'iceThickness.scope', message: 'is not a known scope' });
      } else thicknessScope = input.iceThickness.scope;
    }
  }

  const thinIceContext = validateThinIceContext(input.thinIceContext, errors);
  const accident = input.accident
    ? validateAccident(input.accident, input.skateEndTime, errors)
    : undefined;

  const snow = validateSnow(input.snow, input.snowCoverCm, errors);

  let normalizedConditions: NormalizedConditions | undefined;
  if (input.conditions !== undefined) {
    normalizedConditions = validateConditions(input.conditions, errors);
  }

  if (input.point && !isValidCoord(input.point)) {
    errors.push({ field: 'point', message: 'is not a valid coordinate' });
  }
  if (input.putInId !== undefined && input.putInId.trim() === '') {
    errors.push({ field: 'putInId', message: 'must name a put-in' });
  }

  // Capped at the write (B01's read budget): a Report's notes were the one uncapped prose on it.
  // An edit may keep notes written past it, never lengthen them (`CapsHeld`).
  const notesLength = input.notes?.trim().length ?? 0;
  const maxNotes = Math.max(REPORT_NOTES_MAX_CHARS, held?.notes ?? 0);
  if (notesLength > maxNotes) {
    errors.push({
      field: 'notes',
      message: `are ${notesLength.toLocaleString('en-US')} characters; shorten them to ${maxNotes.toLocaleString('en-US')} or fewer`,
    });
  }

  const gettingOnNote = input.gettingOnNote?.trim() ?? '';
  if (gettingOnNote.length > ACCESS_LINE_MAX_CHARS) {
    errors.push({
      field: 'gettingOnNote',
      message: `is ${gettingOnNote.length.toLocaleString('en-US')} characters; shorten it to ${ACCESS_LINE_MAX_CHARS} or fewer`,
    });
  }

  if (errors.length > 0) return { ok: false, errors };

  const normalized: NormalizedReport = {
    waterBodyId: input.waterBodyId,
    skateEndTime: input.skateEndTime,
    iceTypes,
    surfaceTags,
  };
  if (input.skateStartTime !== undefined) normalized.skateStartTime = input.skateStartTime;
  if (input.skateEndPrecision !== undefined) normalized.skateEndPrecision = input.skateEndPrecision;
  if (input.observedFrom !== undefined) normalized.observedFrom = input.observedFrom;
  if (sightings.length > 0) normalized.sightings = sightings;
  // Left off rather than refused, so an older phone's *Great* from shore still posts (D703).
  const quality = shownQuality(input);
  if (quality !== undefined) normalized.skateQuality = quality;
  // So is a *held me* from somebody who wasn't out on it (D728).
  const thickness = shownThickness({
    iceThickness: {
      readings: normalizedReadings,
      ...(thicknessScope !== undefined ? { scope: thicknessScope } : {}),
    },
    observedFrom: input.observedFrom,
  });
  const readingsKept = thickness ?? { readings: [] };
  const audience = audienceFor(input.suitability, readingsKept, {
    observedFrom: input.observedFrom,
    skateStartTime: input.skateStartTime,
    accident,
  });
  if (audience !== undefined) normalized.suitability = audience;
  // Answers about thin ice go with the thin reading: an edit that corrects it upward drops them, all but
  // what they had with them when someone went through.
  const context = thinIceContextFor(shownThinIceContext(thinIceContext, input.observedFrom), {
    thin: thinIceOf(readingsKept) !== null,
    accident: accident !== undefined,
  });
  if (context !== undefined) normalized.thinIceContext = context;
  if (accident !== undefined) normalized.accident = accident;
  // An empty thickness section carries no information, so there's none.
  if (thickness !== undefined) normalized.iceThickness = thickness;
  if (snow !== undefined) normalized.snow = snow;
  if (normalizedConditions !== undefined) normalized.conditions = normalizedConditions;
  const notes = input.notes?.trim();
  if (notes) normalized.notes = notes;
  if (input.point) normalized.point = input.point;
  if (input.putInId !== undefined) normalized.putInId = input.putInId;
  if (input.parkingAreaId) normalized.parkingAreaId = input.parkingAreaId;
  if (gettingOnNote) normalized.gettingOnNote = gettingOnNote;

  return { ok: true, normalized };
}

// ── The minimum set (D189) ─────────────────────────────────────────────────────────────────────

/** The terms of the minimum set, in the order the sheet asks for them. */
export const MINIMUM_SET_TERMS = [
  'body',
  'endTime',
  'accidentWho',
  'howWasIt',
  'observation',
] as const;
export type MinimumSetTerm = (typeof MINIMUM_SET_TERMS)[number];

/**
 * What a report still needs before it may **post** (D189): a body, an end time, *How was it?*
 * (either axis — quality or suitability), and one observation — an ice or surface chip, a thickness
 * reading, a hazard, or, for a report from shore, a sighting. Engine-independent: prose alone never
 * posts, whoever or whatever filled the rest.
 *
 * An accident (D503) counts as both of the last two, so nobody rates the skate they fell in on; what it
 * needs is who went in.
 *
 * Returns the missing terms (empty ⇒ may post). A pure check the sheet reducer runs on every
 * change and `posts.create` runs once, on create only — `update` never calls this, so a
 * pre-A10 notes-only report stays editable (D189 amendment, D199).
 */
export interface MinimumSetReport {
  waterBodyId: string;
  skateEndTime: number;
  skateQuality?: SkateQuality;
  suitability?: Suitability;
  iceTypes?: readonly ChipInput<IceType>[];
  surfaceTags?: readonly ChipInput<SurfaceTag>[];
  iceThickness?: Parameters<typeof thinIceOf>[0];
  sightings?: readonly ChipInput<Sighting>[];
  /** @deprecated pre-D210; `sightingsOf` reads either. */
  sighting?: Sighting;
  accident?: { who: readonly unknown[] } | null;
  /** Never asked for itself: off the ice nobody is asked how it was, and the time goes by `seenMoment`. */
  observedFrom?: ObservedFrom;
}

/**
 * Every bay a report's `where`s name — on its chips and its readings — deduplicated, in order of
 * first mention. `validateWhere` checks the shape; that each id is a live bay *of this body* is the
 * server's check, made with the body's bays in hand (`reports.create` / `update`), and this is the
 * list it checks.
 */
export function locatedSubAreaIds(
  report: Pick<NormalizedReport, 'iceTypes' | 'surfaceTags' | 'iceThickness' | 'sightings'>,
): string[] {
  const ids: string[] = [];
  for (const item of locatedParts(report)) {
    const id = item.where?.subAreaId;
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Every located part of a report — the chips, the readings, the sightings — in one list. */
export function locatedParts(
  report: Pick<NormalizedReport, 'iceTypes' | 'surfaceTags' | 'iceThickness' | 'sightings'>,
): readonly { where?: Where }[] {
  return [
    ...report.iceTypes,
    ...report.surfaceTags,
    ...(report.iceThickness?.readings ?? []),
    ...(report.sightings ?? []),
  ];
}

/**
 * The spots a report named that no landmark answers to — a point with a typed name and no id
 * (D202). Each is a proposal a moderator may accept (`name_landmark`). Once per place — a name
 * *and* a spot (`namedSpotsAreSamePlace`): a report that names both of Champlain's Long Points
 * names two places (#84 review).
 */
export function locatedNamedSpots(
  report: Pick<NormalizedReport, 'iceTypes' | 'surfaceTags' | 'iceThickness' | 'sightings'>,
): { name: string; coord: LatLng }[] {
  const spots: { name: string; coord: LatLng }[] = [];
  for (const item of locatedParts(report)) {
    const point = item.where?.point;
    if (!point?.name || point.landmarkId !== undefined) continue;
    const spot = { name: point.name, coord: point.coord };
    // The landmark fold: "St. Albans Rock" and "Saint Albans rock" at one spot are one proposal.
    if (spots.some((s) => namedSpotsAreSamePlace(s, spot))) continue;
    spots.push(spot);
  }
  return spots;
}

/** Are two named spots one place — `landmarkAsksAreSamePlace`, the rule a landmark ask is held to? */
export function namedSpotsAreSamePlace(
  a: { name: string; coord: LatLng },
  b: { name: string; coord: LatLng },
): boolean {
  return landmarkAsksAreSamePlace(
    { names: [a.name], coord: a.coord },
    { names: [b.name], coord: b.coord },
  );
}

export function minimumSetGaps(report: MinimumSetReport, hazardCount: number): MinimumSetTerm[] {
  const gaps: MinimumSetTerm[] = [];
  if (!report.waterBodyId) gaps.push('body');
  if (!Number.isFinite(report.skateEndTime) || report.skateEndTime <= 0) gaps.push('endTime');
  if (report.accident) {
    if (report.accident.who.length === 0) gaps.push('accidentWho');
    return gaps;
  }
  // Nobody skated what was seen from shore, so nobody is asked how it was (D629). Nor of ice that was thin
  // all over: the warning is the report, and nothing holds it back (D3).
  if (
    !seenOffIce(report.observedFrom) &&
    thinIceOf(report.iceThickness)?.throughout !== true &&
    report.skateQuality === undefined &&
    report.suitability === undefined
  )
    gaps.push('howWasIt');
  const observed =
    chipKeys(report.iceTypes).length > 0 ||
    chipKeys(report.surfaceTags).length > 0 ||
    (report.iceThickness?.readings.length ?? 0) > 0 ||
    hazardCount > 0 ||
    sightingsOf(report).length > 0;
  if (!observed) gaps.push('observation');
  return gaps;
}

// ── The three at the top of the sheet (D783) ─────────────────────────────────────────────────────

/** *How did you see it?*, *How was it?* and *Who is it for?*, in the order they're asked. */
export const TOP_QUESTIONS = ['howSeen', 'quality', 'audience'] as const;
export type TopQuestion = (typeof TOP_QUESTIONS)[number];

/** What a sheet that asks for all three can say is missing: the minimum set's terms, and each of these. */
export type SheetTerm = MinimumSetTerm | TopQuestion;

/**
 * Which of the three are still to be answered by somebody who was on the ice, or hasn't said. From shore or
 * told of it, *How was it?* and *Who is it for?* are theirs to skip. Nobody is asked any of them about a skate
 * somebody went in on, or about ice that was thin all over: nothing holds a warning back (D3, D502, D503).
 *
 * **A form's rule, and not the server's.** `minimumSetGaps` is what `posts.create` holds a report to, and
 * it's met by less than this: a form that asks for less, and a Post that was waiting to send, still go.
 */
export function topQuestionGaps(
  report: Pick<
    MinimumSetReport,
    'observedFrom' | 'skateQuality' | 'suitability' | 'iceThickness' | 'accident'
  >,
): TopQuestion[] {
  if (report.accident || thinIceOf(report.iceThickness)?.throughout === true) return [];
  if (seenOffIce(report.observedFrom)) return [];
  const gaps: TopQuestion[] = [];
  if (report.observedFrom === undefined) gaps.push('howSeen');
  if (report.skateQuality === undefined) gaps.push('quality');
  if (report.suitability === undefined) gaps.push('audience');
  return gaps;
}

/** The minimum set with all three of those asked for, in place of either of two. */
export function sheetTermGaps(report: MinimumSetReport, hazardCount: number): SheetTerm[] {
  const gaps = minimumSetGaps(report, hazardCount).filter((term) => term !== 'howWasIt');
  const asked = topQuestionGaps(report);
  return gaps[0] === 'body' ? ['body', ...asked, ...gaps.slice(1)] : [...asked, ...gaps];
}

// ── The create-only refusals, in words (A10-2) ────────────────────────────────────────────────────

/** D199's two refusals, as `posts.create` says them and as a form says them before asking. */
export const STALE_REPORT_MESSAGE = 'Reports can be posted up to a week after you got off the ice.';
export const FUTURE_REPORT_MESSAGE = 'That end time is in the future.';

/** The two, for how this report was seen: nobody got off the ice they looked at from shore. */
export const staleReportMessage = (observedFrom: ObservedFrom | undefined): string =>
  seenOffIce(observedFrom)
    ? `Reports can be posted up to a week after ${seenMoment(observedFrom)}.`
    : STALE_REPORT_MESSAGE;
export const futureReportMessage = (observedFrom: ObservedFrom | undefined): string =>
  seenOffIce(observedFrom) ? 'That time is in the future.' : FUTURE_REPORT_MESSAGE;

/**
 * The minimum set's gaps as one sentence a skater can act on — what to add, not what failed. The
 * server sends this beside the structured `gaps`; a form that runs `minimumSetGaps` itself shows
 * the same words, so the two never describe the rule differently.
 */
export function minimumSetMessage(gaps: readonly SheetTerm[], observedFrom?: ObservedFrom): string {
  const parts: string[] = [];
  if (gaps.includes('body')) parts.push('a water body');
  if (gaps.includes('howSeen')) parts.push('how you saw it');
  if (gaps.includes('quality')) parts.push('how it was');
  if (gaps.includes('audience')) parts.push('who it’s for');
  if (gaps.includes('endTime')) parts.push(`when ${seenMoment(observedFrom)}`);
  if (gaps.includes('accidentWho')) parts.push('who went through the ice');
  if (gaps.includes('howWasIt')) parts.push('how it was');
  if (gaps.includes('observation'))
    parts.push(
      `one thing ${observedFrom === 'secondhand' ? 'that was seen' : 'you saw'} — an ice or surface chip, a thickness, or a hazard of your own`,
    );
  if (parts.length === 0) return '';
  const list =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Before this can post, add ${list}.`;
}
