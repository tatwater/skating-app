/**
 * The report sheet's state (A10 §3.1 / D187, D188, D189) — one pure reducer for the three doors,
 * the review screen and the edit screen, shared by mobile and web.
 *
 * ## Sections, in an order that never changes
 *
 * `SHEET_SECTIONS` is the fixed order (D187, as D784 has it): how it was seen and *How was it?* at the
 * top, then when, thickness, hazards, the ice, snow, access, photos, and the writing. A skater who wants to
 * put the thickness first scrolls to thickness; nothing reorders around a suggestion, an
 * extraction, or a fill. Each section reports whether it is filled and a one-line summary, and the
 * sheet collapses filled sections to that line.
 *
 * ## Three chip tiers (D188)
 *
 * Every chip-shaped field holds chips in one of three tiers, and the tier is decided by **whose
 * words the value came from**:
 *
 * - `ghost` — someone else implied it: another skater's report, the weather, the track, a prior
 *   visit, or an extraction below its field's precision floor. Rendered outlined; **never
 *   serializes**; only a tap makes it solid.
 * - `extracted` — a model read it out of the author's own title and prose, at or above the floor.
 *   Arrives **pre-selected**, marked *from your writing* with its evidence span, and persists on
 *   Post unless the author deselects it. The author said it once; asking them to tap it again is
 *   how reports end up half-complete.
 * - `solid` — the author tapped it, or typed it. Persists.
 *
 * `toReportInput` serializes the solid and extracted tiers and nothing else; `confirmList` is the
 * *Confirm & Post* screen's input, safety-flavored values first.
 *
 * ## The author is never overwritten
 *
 * A field the author has touched — tapped a chip, deselected one, typed — is `touched`, and a later
 * extraction may add ghosts to it but never changes a selection. Extractions also carry a sequence
 * number: a late result from an earlier paragraph never overrides a newer one.
 *
 * Nothing here is a safety claim (D3). The minimum set is `minimumSetGaps` in `report.ts`; the sheet
 * only asks it.
 */

import {
  ACCESS_REASON_LABELS,
  type AccessNoteAbout,
  type AccessReportChoice,
  accessOppositeOf,
  isAccessReportChoice,
} from './accessAlert';
import { ACCIDENT_QUESTIONS, type AccidentInput } from './accident';
import { startWithEnd } from './endTimeChips';
import type { LatLng } from './geometry';
import { type HazardVerdict, saysStillPresent } from './hazardLifecycle';
import { offIceQualityReason, qualityChoices, shownQuality } from './howItWas';
import type { LakeAxis } from './lakeParts';
import {
  type MinimumSetTerm,
  minimumSetGaps,
  normalizeSightings,
  type ReportConditionsInput,
  type ReportInput,
  type SaidSame,
  type ThicknessReadingInput,
} from './report';
import {
  type ChipInput,
  emptyPlacesIn,
  type LocatedChip,
  type LocatedIceType,
  type LocatedSighting,
  type LocatedSurfaceTag,
  type Snow,
  sightingsOf,
  toLocatedChip,
  withoutEmptyPlaces,
} from './reportFields';
import {
  describeSnow,
  OBSERVED_FROM_LABELS,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
} from './reportView';
import { sightingKey } from './sightingHazards';
import { MAX_WHERE_WORDS_CHARS } from './textCaps';
import { type TypedBoxes, thicknessBoxesUnread } from './thicknessEntry';
import {
  HELD_ANSWERS,
  HELD_QUESTIONS,
  heldTheirs,
  saidFrom,
  scopeChoices,
  shownThickness,
  THICKNESS_SCOPE_LABELS,
} from './thicknessOffIce';
import {
  audienceChoices,
  audienceFor,
  type OutThere,
  offIceAudienceReason,
  THIN_ICE_REACH_LABELS,
  type ThinIce,
  type ThinIceContext,
  type ThinIceReach,
  thicknessReadingLine,
  thinAudienceReason,
  thinIceContextFor,
  thinIceOf,
} from './thinIce';
import { reachChoices, shownThinIceContext } from './thinIceReach';
import type {
  IceType,
  ObservedFrom,
  Sighting,
  SkateEndPrecision,
  SkateQuality,
  SnowCoverage,
  SnowDrift,
  SnowImpediment,
  Suitability,
  SurfaceTag,
  ThicknessScope,
} from './types';
import { cmToInches, inchesToCm, type Units } from './units';
import { seenOffIce } from './whenSeen';
import { describeLocatedChip, describeSighting, isWholeLakeOpen, type Where } from './where';
import type { PlacesTooLong } from './wherePick';

// ── Sections ────────────────────────────────────────────────────────────────────────────────────

/** The fixed section order (D187, D784). Nothing ever moves. The phone lays its own out, as it was. */
export const SHEET_SECTIONS = [
  'observedFrom',
  'howWasIt',
  'endTime',
  'thickness',
  'hazards',
  'iceAndSurface',
  'snow',
  'access',
  'photos',
  'writing',
] as const;
export type SheetSection = (typeof SHEET_SECTIONS)[number];

// ── Chips ───────────────────────────────────────────────────────────────────────────────────────

export type ChipTier = 'ghost' | 'extracted' | 'solid';

/** Where a ghost came from — what the collapsed suggestion line names. */
/** `photos`: the capture times of photos shared to Gli (A10-8 §8.7). */
export type SuggestionSource = 'peer' | 'weather' | 'track' | 'prior' | 'extraction' | 'photos';

/** A span of the author's own writing that an extracted value came from. */
export interface EvidenceSpan {
  start: number;
  end: number;
  text: string;
}

export interface SheetChip<V> {
  /** Identity within the field — one chip per key. For a located chip, the type; for a reading, an id. */
  key: string;
  value: V;
  tier: ChipTier;
  /** Ghosts only: who implied it. */
  source?: SuggestionSource;
  /** Extracted (and demoted-extraction ghosts): the model's confidence and the span it read. */
  confidence?: number;
  evidence?: EvidenceSpan;
  /**
   * A solid chip the *sheet* set rather than the author (the pinned end time, D192). Serializes
   * like any solid chip, but an extraction in the same untouched field may step it down to a ghost —
   * a default is what stands until someone says otherwise, and the author's prose counts.
   */
  defaulted?: boolean;
  /**
   * Its place was read from the author's writing as a part of a lake too long for one to be a place ("the
   * east side" of Champlain): their words are kept, and *where* is still to answer. Gone once they answer.
   */
  askWhere?: true;
  /**
   * What *The whole lake* took the place of (D695): every chip of its type as it was, this one among them. Only
   * the sheet reads it, so changing their mind costs nobody the words or the spots they gave.
   */
  setAside?: SheetChip<V>[];
}

export interface ChipField<V> {
  chips: SheetChip<V>[];
  /** One selection at most (a quality) or many (ice types)? */
  multi: boolean;
  /** Has the author tapped, deselected or typed here? Once true, no extraction changes a selection. */
  touched: boolean;
}

export interface EndTimeValue {
  ms: number;
  precision: SkateEndPrecision;
}

/** The chip-shaped fields. Keys are stable strings so the extraction contract can address them. */
export interface SheetFields {
  quality: ChipField<SkateQuality>;
  suitability: ChipField<Suitability>;
  observedFrom: ChipField<ObservedFrom>;
  sightings: ChipField<LocatedSighting>;
  endTime: ChipField<EndTimeValue>;
  iceTypes: ChipField<LocatedIceType>;
  surfaceTags: ChipField<LocatedSurfaceTag>;
  snowCoverage: ChipField<SnowCoverage>;
  snowImpediment: ChipField<SnowImpediment>;
  snowDrifts: ChipField<SnowDrift>;
  thickness: ChipField<ThicknessReadingInput>;
  accessConditions: ChipField<AccessReportChoice>;
}
export type SheetFieldKey = keyof SheetFields;
export type FieldValue<K extends SheetFieldKey> =
  SheetFields[K] extends ChipField<infer V> ? V : never;

const MULTI_FIELDS: ReadonlySet<SheetFieldKey> = new Set<SheetFieldKey>([
  'sightings',
  'iceTypes',
  'surfaceTags',
  'thickness',
  'accessConditions',
]);

/** The section each field renders in. */
export const FIELD_SECTION: Record<SheetFieldKey, SheetSection> = {
  quality: 'howWasIt',
  suitability: 'howWasIt',
  observedFrom: 'observedFrom',
  sightings: 'observedFrom',
  endTime: 'endTime',
  iceTypes: 'iceAndSurface',
  surfaceTags: 'iceAndSurface',
  snowCoverage: 'snow',
  snowImpediment: 'snow',
  snowDrifts: 'snow',
  thickness: 'thickness',
  accessConditions: 'access',
};

/**
 * A hazard the track passed (§6.2) or the body carries (§6 (d)), with the author's answer —
 * `undefined` until they answer. The three D52 verdicts, as `hazardConfirmations.confirm` takes
 * them, plus *didn't look*: silence is never a vote, and neither is "I didn't go there". A tick-
 * through "gone" would be `fully_healed` under a softer label — the one vote D52 makes deliberately
 * hard — so the word stays the word (founder call, 2026-09-21).
 */
export type PassedVerdict = Exclude<HazardVerdict, 'never_existed'> | 'didnt_look';
export const PASSED_VERDICTS = [
  'still_there',
  'healing_unsafe',
  'fully_healed',
  'didnt_look',
] as const satisfies readonly PassedVerdict[];

/** The verdicts that file a confirmation (`via: 'report_flow'`); *didn't look* files nothing. */
export function confirmableVerdict(
  verdict: PassedVerdict,
): Exclude<PassedVerdict, 'didnt_look'> | null {
  return verdict === 'didnt_look' ? null : verdict;
}

/**
 * A thickness reading's boxes as they stand while they hold something the reading doesn't: text nobody
 * could read or a range that runs backward, which *Post* waits on, or a number out of sight behind
 * another way of entering it (`thicknessWaiting`). No chip has it, so this keeps it through a draft. It
 * never leaves the sheet: `toReportInput` doesn't read it.
 */
export interface TypedThickness extends TypedBoxes {
  /** Its place, while the reading has no chip to hold one. */
  where?: Where;
}

export interface ReportSheetState {
  waterBodyId?: string;
  /** The minute the sheet was opened — the pinned end-time chip's instant, kept across a resume (D192). */
  openedAtMs: number;
  fields: SheetFields;
  /** Author-typed scalars. Each is `touched` the moment it is set. */
  scalars: {
    skateStartTime?: number;
    snowDepthCm?: number;
    plowedPath?: boolean;
    thicknessScope?: ThicknessScope;
    /** The optional answers under 2″ (D502). Kept while the readings change; sent only with a thin one. */
    thinIceContext?: ThinIceContext;
    /** Someone went through the ice (D503). Present once the section is added, with nobody picked yet. */
    accident?: AccidentInput;
    notes: string;
    point?: LatLng;
    putInId?: string;
    /** The lot the skater parked at (A06d), when they chose one: kept on the report, and a target for
     *  lot-shaped conditions (D197). */
    parkingAreaId?: string;
    /**
     * The one line about getting on. With a launch or a lot chosen it rides what they found there, onto the
     * lake's page (D197). For a spot they placed by hand it's the report's own (`gettingOnNote`, D742).
     */
    accessNote?: string;
    /** The per-report put-in opt-out (Phase 04 #7). `undefined` reads as shown, like the stored field. */
    showPutIn?: boolean;
    /**
     * The report's weather block. On a fresh sheet, absent — the server autofills from Open-Meteo
     * at create, as it does today — until the author corrects what the sheet shows for the hour
     * (founder call, 2026-09-21), which stores the block as `source: 'user'`. On an edit, seeded
     * whole from the stored row with its source, because `reports.update` is last-write-wins over
     * the block and an omitted block is a cleared one.
     */
    conditions?: ReportConditionsInput;
    photoIds: string[];
    /** Hazards drawn from the sheet or bundled (D55): ids the Report will carry. */
    hazardIds: string[];
    /** The tick-through (§6.2): passed hazard id → the author's verdict. Silence is never a vote. */
    passedVerdicts: Record<string, PassedVerdict>;
    /**
     * What the author said when a sighting lay on a hazard already on the map, by the sighting's key
     * (`sheetSightingKey`): the id of the one they meant, or `null` for *a different one*. Unanswered is
     * neither, and goes up as a hazard of its own.
     */
    sameAs?: Record<string, string | null>;
  };
  /** JSON-shaped (a draft persists this), never a `Set`. */
  touchedScalars: Partial<Record<keyof ReportSheetState['scalars'], true>>;
  collapsed: Record<SheetSection, boolean>;
  /** The newest extraction applied; an older sequence is ignored. */
  extractionSeq: number;
  /**
   * The day the author said it was, as any instant on it, while they haven't said when they came off the
   * ice: the times on offer are that day's. Any answer to that has its own day, and takes this one off.
   */
  endDayMs?: number;
  /**
   * They gave how long they were out, and the start is that read back from the end: it stands for as long
   * as the start is the one it came to (`startForEnd`). A start given any other way is a time of its own.
   */
  givenLength?: { startMs: number; ms: number };
  /** They said they didn't check how thick it was. Only for the sheet: a report says it by saying nothing. */
  didntCheck?: true;
  /** By the reading's key: only the ones whose boxes hold what the reading doesn't (`TypedThickness`). */
  typedThickness?: Record<string, TypedThickness>;
  /** What `accessNote` is about: a spot they placed by hand, or the launch or lot they chose (`settleLine`). */
  lineFor?: 'spot' | 'place';
  /**
   * Their line about a spot they placed, while it can't be in the box: that's the launch's or lot's. `off`: the
   * spot was taken off since. `stays`: the report had it beside a launch when it was opened, and keeps it.
   * `had`: the report had it, so showing the launch again leaves it there, and files nothing by itself.
   */
  spotLine?: { words: string; off?: true; stays?: true; had?: true };
  /** Their line about a launch or lot, while the box has the one about the spot. */
  placeLine?: string;
  /** The readings `thicknessScope` was said of, by key (D765). Without it, all there are: a draft from before. */
  thicknessScopeOf?: readonly string[];
}

function emptyField<V>(multi: boolean): ChipField<V> {
  return { chips: [], multi, touched: false };
}

/** A fresh sheet on a body (door one), or with no body yet (door two). Nothing on it is answered (D555). */
export function emptySheet(
  openedAtMs: number,
  waterBodyId?: string,
  opts: { showPutIn?: boolean } = {},
): ReportSheetState {
  const fields = {} as SheetFields;
  for (const key of Object.keys(FIELD_SECTION) as SheetFieldKey[]) {
    (fields as Record<SheetFieldKey, ChipField<unknown>>)[key] = emptyField(MULTI_FIELDS.has(key));
  }
  return {
    ...(waterBodyId !== undefined ? { waterBodyId } : {}),
    openedAtMs,
    fields,
    scalars: {
      notes: '',
      photoIds: [],
      hazardIds: [],
      passedVerdicts: {},
      ...(opts.showPutIn !== undefined ? { showPutIn: opts.showPutIn } : {}),
    },
    touchedScalars: {},
    collapsed: Object.fromEntries(SHEET_SECTIONS.map((s) => [s, false])) as Record<
      SheetSection,
      boolean
    >,
    extractionSeq: 0,
  };
}

/**
 * *Now* taken off the end time when the sheet put it there itself, as the section is added: nobody said
 * it, and with an accident in the report the time they give for that is a better answer (D503).
 */
export function withoutPinnedEnd(sheet: ReportSheetState): ReportSheetState {
  const { endTime } = sheet.fields;
  if (endTime.touched || !endTime.chips.some((chip) => chip.key === 'pinned')) return sheet;
  return {
    ...sheet,
    fields: {
      ...sheet.fields,
      endTime: { ...endTime, chips: endTime.chips.filter((chip) => chip.key !== 'pinned') },
    },
  };
}

/**
 * A sheet state an earlier build wrote down — a phone's saved or queued draft, a web sheet kept
 * across a reload — brought to this build's fields before anything reads it. Every reader indexes
 * `state.fields[key].chips`, so a field the stored state lacks would throw rather than read as
 * empty; each missing field starts empty here. D210 renamed the single-select `sighting` to the
 * located `sightings` list: its chip is lifted into the list, so the author's choice survives the
 * update rather than vanishing (or failing the flush). An *On ice* the sheet once filled in for
 * them goes, since nobody said it (`withoutFilledInVantage`), and so does a second place they never gave
 * (`withoutSparePlaces`). The same object back when nothing needed doing.
 */
export function reviveSheetState(state: ReportSheetState): ReportSheetState {
  const stored = state.fields as unknown as Record<string, ChipField<unknown> | undefined>;
  const legacy = stored.sighting as ChipField<Sighting> | undefined;
  const missing = (Object.keys(FIELD_SECTION) as SheetFieldKey[]).filter(
    (key) => stored[key] === undefined,
  );
  if (legacy === undefined && missing.length === 0) return revived(state);
  const { sighting: _lifted, ...rest } = stored;
  const fields: Record<string, ChipField<unknown> | undefined> = { ...rest };
  for (const key of missing) fields[key] = emptyField(MULTI_FIELDS.has(key));
  if (legacy !== undefined && stored.sightings === undefined) {
    fields.sightings = {
      ...legacy,
      multi: true,
      chips: legacy.chips.map((chip) => ({ ...chip, value: { type: chip.value } })),
    };
  }
  return revived({ ...state, fields: fields as unknown as SheetFields });
}

const revived = (state: ReportSheetState): ReportSheetState =>
  withoutSparePlaces(withoutFilledInVantage(state));

/** *+ Another place* left empty is a card for nothing once the sheet is opened again (D724). */
function withoutSparePlaces(state: ReportSheetState): ReportSheetState {
  return LOCATED_FIELDS.reduce((next, key) => {
    const spare = spareChips(next, key);
    return spare.size === 0
      ? next
      : withField(
          next,
          key,
          (field) =>
            ({ ...field, chips: field.chips.filter((c) => !spare.has(c.key)) }) as typeof field,
        );
  }, state);
}

/**
 * *On ice* taken off a sheet an earlier build filled it in on: unanswered is unanswered (D555). Kept,
 * as the author's own, once they said what they saw but didn't skate: that was only ever asked of
 * someone on the ice, and without it their answer would be refused.
 */
function withoutFilledInVantage(state: ReportSheetState): ReportSheetState {
  const { observedFrom } = state.fields;
  if (!observedFrom.chips.some((chip) => chip.defaulted === true)) return state;
  const onIce = selectedValues(state, 'sightings').length > 0;
  return {
    ...state,
    fields: {
      ...state.fields,
      observedFrom: {
        ...observedFrom,
        touched: onIce || observedFrom.touched,
        chips: onIce
          ? observedFrom.chips.map(({ defaulted: _filledIn, ...chip }) => chip)
          : observedFrom.chips.filter((chip) => chip.defaulted !== true),
      },
    },
  };
}

// ── Actions ─────────────────────────────────────────────────────────────────────────────────────

/** One extracted value for a field, as the extraction contract returns it (§1.1). */
export interface ExtractedValue<V> {
  key: string;
  value: V;
  confidence: number;
  evidence: EvidenceSpan;
}

export type SheetAction =
  | { type: 'setBody'; waterBodyId: string }
  /**
   * The author taps a chip: a ghost or extracted chip becomes solid; a new value is added solid; a
   * value with an existing key replaces it. `defaulted` is the *sheet* selecting on the author's
   * behalf (the pinned end-time preselect, D192):
   * the chip is solid but `defaulted`, and the field is not `touched` — a default stands until
   * someone says otherwise, and the author's prose counts (D191).
   */
  | { type: 'select'; field: SheetFieldKey; key: string; value?: unknown; defaulted?: true }
  /** The author deselects: solid → gone, extracted → ghost (still offered, never re-promoted). */
  | { type: 'deselect'; field: SheetFieldKey; key: string }
  /** Attach or change a `where` on a located chip (ice, surface) or a reading. */
  | {
      type: 'setWhere';
      field: 'sightings' | 'iceTypes' | 'surfaceTags' | 'thickness';
      key: string;
      where?: Where;
    }
  /** *Skip*: a chip's place is as it was when its question opened, `was` being the chip as it stood then. */
  | { type: 'putPlaceBack'; field: LocatedFieldKey; was: SheetChip<unknown> }
  | { type: 'setScalar'; key: keyof ReportSheetState['scalars']; value: unknown }
  /** How long they were out, with the start it comes to beside the end there is. */
  | { type: 'giveLength'; startMs: number; ms: number }
  /** Suggestions from anyone but the author (D188): added as ghosts, never selected. */
  | {
      type: 'suggest';
      field: SheetFieldKey;
      source: SuggestionSource;
      values: { key: string; value: unknown }[];
    }
  /** An extraction result: at/above the floor ⇒ extracted (pre-selected), below ⇒ ghost. */
  | {
      type: 'applyExtraction';
      seq: number;
      floors: Partial<Record<SheetFieldKey, number>>;
      fields: Partial<{ [K in SheetFieldKey]: ExtractedValue<FieldValue<K>>[] }>;
      /** Where a part read from the writing isn't a place (`placesTooLong`); without it, every part is. */
      tooLong?: PlacesTooLong;
    }
  | { type: 'answerPassed'; hazardId: string; verdict: PassedVerdict }
  /** The answer about a hazard taken back, however it was given: nothing is said of it. */
  | { type: 'unanswerPassed'; hazardId: string }
  /** *Is that the one you mean?*, of a sighting: that hazard, or `null` for a different one. */
  | { type: 'answerSame'; sighting: string; hazardId: string | null }
  /** That answer taken back: the question is as it was, and nothing is said of the hazard by it. */
  | { type: 'unanswerSame'; sighting: string }
  /**
   * The quick thickness row (D195): one band at most, and `null` takes it off. `didntCheck` with it is the
   * author saying so; a band taken off says nothing in its place. Precise readings are untouched.
   */
  | {
      type: 'selectThicknessBand';
      band: ThicknessBand | null;
      where?: Where;
      didntCheck?: true;
    }
  /** The day of an end time not given yet (`endDayMs`); without `ms`, no day either. */
  | { type: 'pickEndDay'; ms?: number }
  /** A reading's boxes hold something it doesn't say; without `typed`, they no longer do. */
  | { type: 'typeThickness'; key: string; typed?: TypedThickness }
  /** Whether a reading's ice held them (D502), a band's included; absent takes the word back. */
  | { type: 'setHeld'; key: string; held?: boolean }
  /**
   * Where the readings there are were taken (`thicknessScope`), said of those alone; absent takes it back. `card`
   * is the key of one that's open to be typed in.
   */
  | { type: 'sayThicknessScope'; scope?: ThicknessScope; card?: string }
  /** A reading taken off for good, with what was typed in it and what was only said of it. */
  | { type: 'removeReading'; key: string }
  | { type: 'setCollapsed'; section: SheetSection; collapsed: boolean };

/** The floor for a field when none was configured: everything is a ghost until the eval sets one (§1.4). */
export const DEFAULT_PRECISION_FLOOR = 1.01;

function isSelected(chip: SheetChip<unknown>): boolean {
  return chip.tier !== 'ghost';
}

function withField<K extends SheetFieldKey>(
  state: ReportSheetState,
  key: K,
  update: (field: SheetFields[K]) => SheetFields[K],
): ReportSheetState {
  const next = update(state.fields[key]);
  if (next === state.fields[key]) return state;
  return { ...state, fields: { ...state.fields, [key]: next } };
}

/** A solid chip the author owns — not the sheet's own default. */
function authorSolid(chip: SheetChip<unknown>): boolean {
  return chip.tier === 'solid' && chip.defaulted !== true;
}

function withoutEndDay(state: ReportSheetState): ReportSheetState {
  if (state.endDayMs === undefined) return state;
  const { endDayMs: _day, ...rest } = state;
  return rest;
}

/** The length the skater gave, while the start is still the one it came to. */
export function lengthGiven(
  state: Pick<ReportSheetState, 'givenLength' | 'scalars'>,
): number | undefined {
  const { givenLength, scalars } = state;
  return givenLength !== undefined && givenLength.startMs === scalars.skateStartTime
    ? givenLength.ms
    : undefined;
}

/**
 * What goes with an end moved to `toEndMs`, however it was moved: nothing where there's no start or it
 * stays, else the start's own change. A length they gave is what they said, so the two move together; a
 * start they gave stays, but for another day (`startWithEnd`).
 */
export function startForEnd(
  state: ReportSheetState,
  toEndMs: number,
  timeZone: string,
): SheetAction | null {
  const startMs = state.scalars.skateStartTime;
  if (startMs === undefined) return null;
  const ms = lengthGiven(state);
  if (ms !== undefined)
    return toEndMs - ms === startMs ? null : { type: 'giveLength', startMs: toEndMs - ms, ms };
  const [end] = selectedValues(state, 'endTime');
  const value = startWithEnd(startMs, end?.ms, toEndMs, timeZone);
  return value === startMs ? null : { type: 'setScalar', key: 'skateStartTime', value };
}

export function sheetReducer(was: ReportSheetState, action: SheetAction): ReportSheetState {
  const state = withScopeOf(was);
  const next = withLineSettled(
    state,
    withDidntCheck(wholeLakeAlone(state, reduce(state, action), action), action),
    action,
  );
  // An end time chosen, or taken back, has the last word on its day too. The sheet's own guess at one has not.
  const guess = action.type === 'select' && action.defaulted === true;
  return (action.type === 'select' || action.type === 'deselect') &&
    action.field === 'endTime' &&
    !guess
    ? withoutEndDay(next)
    : next;
}

/**
 * *Everywhere I tested* and *At this spot* are said of the readings there when they're pressed, and of no others
 * (D765): with the last of those gone it's gone too, so one given afterwards never goes out as if it had been
 * said of that. Another reading beside one of them leaves it standing, as it's about their testing and not one hole.
 */
function saidOf(
  state: ReportSheetState,
  scope: ThicknessScope | undefined,
  keys: readonly string[],
): ReportSheetState {
  const { thicknessScopeOf: _of, ...rest } = state;
  const { thicknessScope: _scope, ...scalars } = state.scalars;
  return scope === undefined || keys.length === 0
    ? { ...rest, scalars }
    : { ...rest, scalars: { ...scalars, thicknessScope: scope }, thicknessScopeOf: keys };
}
const readingKeys = (state: ReportSheetState): string[] =>
  selectedChips(state, 'thickness').map((c) => c.key);

/** A draft or a stored report doesn't say which of its readings it was said of: all of them, or with none, nothing. */
const withScopeOf = (state: ReportSheetState): ReportSheetState =>
  state.scalars.thicknessScope === undefined || state.thicknessScopeOf !== undefined
    ? state
    : saidOf(state, state.scalars.thicknessScope, readingKeys(state));

/**
 * With `key` taken off for good, or `now` in its place: a band put right is the same ice. The rest stay, one with
 * nothing in it while it's typed again among them.
 */
function unsaidOf(state: ReportSheetState, key: string, now?: string): ReportSheetState {
  const { thicknessScopeOf: of } = state;
  if (of === undefined || !of.includes(key)) return state;
  const left = of.flatMap((k) => (k === key ? (now ?? []) : k));
  return saidOf(state, state.scalars.thicknessScope, left);
}

/** The readings there are, as said from where they were: one that's kept back isn't on the screen or the report. */
const readingsSaid = (state: ReportSheetState): SheetChip<ThicknessReadingInput>[] => {
  const [from] = selectedValues(state, 'observedFrom');
  return selectedChips(state, 'thickness').filter((c) => saidFrom(from, c.value));
};

/** What may be said of where they were taken. */
export const sheetScopeChoices = (state: ReportSheetState): readonly ThicknessScope[] =>
  scopeChoices(
    selectedValues(state, 'observedFrom')[0],
    readingsSaid(state).map((c) => c.value),
  );

/**
 * What they said of where the readings were taken, while one it was said of is still there: what the report says.
 * `card` is the one open to be typed in, which it may have been said of with nothing in it yet and no other there.
 */
export function sheetThicknessScope(
  state: ReportSheetState,
  card?: string,
): ThicknessScope | undefined {
  const { thicknessScopeOf: of } = state;
  const { thicknessScope: scope } = state.scalars;
  const there = readingsSaid(state).map((c) => c.key);
  const keys = there.length === 0 && card !== undefined && of !== undefined ? [card] : there;
  return scope !== undefined &&
    sheetScopeChoices(state).includes(scope) &&
    keys.some((key) => of?.includes(key) ?? true)
    ? scope
    : undefined;
}

/** *Didn't check* stands until they give a thickness some way, or take a band off. */
function withDidntCheck(state: ReportSheetState, action: SheetAction): ReportSheetState {
  if (action.type === 'selectThicknessBand' && action.didntCheck)
    return { ...state, didntCheck: true };
  const gave =
    action.type === 'selectThicknessBand' ||
    (action.type === 'select' && action.field === 'thickness');
  if (!gave || state.didntCheck === undefined) return state;
  const { didntCheck: _said, ...rest } = state;
  return rest;
}

type PlacedChip = SheetChip<{ type?: string; where?: Where }>;

function withPlace(chip: PlacedChip, where: Where | undefined): PlacedChip {
  const { where: _dropped, ...rest } = chip.value;
  const { askWhere: _answered, setAside: _back, ...bare } = chip;
  return { ...bare, value: where ? { ...rest, where } : rest };
}

/**
 * The chips once the one with this key is said of `where`. Open water on the whole lake is all there is to see
 * (D695), so its other places, and ice or snow seen anywhere, step aside for it. Taken back, everything is as it
 * was; with some other place said instead, the others are back, and so are the words typed for this one.
 */
function placed(
  chips: readonly PlacedChip[],
  key: string,
  where: Where | undefined,
  seen: boolean,
): PlacedChip[] {
  const chip = chips.find((c) => c.key === key);
  if (chip === undefined) return [...chips];
  const { type } = chip.value;
  if (seen && type !== undefined && isWholeLakeOpen({ type, ...(where ? { where } : {}) })) {
    const others = chips.filter((c) => c === chip || isSelected(c));
    const all = { ...withPlace(chip, where), setAside: chip.setAside ?? others };
    return chips.flatMap((c) => (c === chip ? [all] : others.includes(c) ? [] : [c]));
  }
  if (chip.setAside === undefined) return chips.map((c) => (c === chip ? withPlace(c, where) : c));
  const back = chip.setAside.map((c) => {
    if (c.key !== key || where === undefined) return c;
    const words = c.value.where?.words;
    return withPlace(chip, words === undefined ? where : { words, ...where });
  });
  return inPlaceOf(chips, chip, back);
}

/**
 * The chips with this one's place as it was. Its question may still have been open (`askWhere`), and the whole
 * lake may have put others aside: both are as they were too. What came on the sheet meanwhile stays.
 */
function placedBack(
  chips: readonly PlacedChip[],
  was: PlacedChip,
  seen: boolean,
): readonly PlacedChip[] {
  const now = chips.find((c) => c.key === was.key);
  // Nothing was pressed, or what was pressed took the chip itself off.
  if (now === was || now === undefined) return chips;
  return placed(chips, was.key, was.value.where, seen).map((c) => {
    if (c.key !== was.key) return c;
    const back = withPlace(c, was.value.where);
    const aside = was.setAside && [
      ...was.setAside,
      ...(c.setAside ?? []).filter((one) => !was.setAside?.some((had) => had.key === one.key)),
    ];
    return {
      ...back,
      ...(was.askWhere ? { askWhere: true as const } : {}),
      ...(aside ? { setAside: aside } : {}),
    };
  });
}

/** `chips` with these where `chip` was, and nothing else under their keys. */
function inPlaceOf<V>(
  chips: readonly SheetChip<V>[],
  chip: SheetChip<V>,
  back: readonly SheetChip<V>[],
): SheetChip<V>[] {
  const keys = new Set(back.map((c) => c.key));
  return chips.flatMap((c) => (c === chip ? back : keys.has(c.key) ? [] : [c]));
}

/**
 * Open water on the whole lake, and ice or snow seen there, can't both be so (D695): **what they said last
 * stands**. The whole lake puts the rest aside (`placed`). Anything else said after it takes it off, and what
 * it had put aside is back, so *Open water* is at the place it had, or has one still to say. Read out of their
 * writing together, it's the whole lake that isn't taken: that's for them to say.
 *
 * A draft or a report that holds both some other way is left as it is until they say something else they saw:
 * *Post* says what's wrong with it (`WHOLE_LAKE_ALONE_MESSAGE`).
 */
function wholeLakeAlone(
  was: ReportSheetState,
  next: ReportSheetState,
  action: SheetAction,
): ReportSheetState {
  const before = was.fields.sightings.chips;
  const chips: readonly PlacedChip[] = next.fields.sightings.chips;
  if (chips === before) return next;
  const isWhole = (c: PlacedChip) =>
    isSelected(c) &&
    c.value.type !== undefined &&
    isWholeLakeOpen({ ...c.value, type: c.value.type });
  const whole = chips.find(isWhole);
  if (whole === undefined) return next;
  const had = new Set(before.filter(isSelected).map((c) => c.key));
  const fresh = chips.some((c) => c !== whole && isSelected(c) && !had.has(c.key));
  const stood = before.some((c) => c.key === whole.key && isWhole(c));
  const others = chips.some((c) => c !== whole && isSelected(c));
  if (stood ? !fresh : !others) return next;
  const bare = withPlace(whole, undefined);
  const alone =
    stood || action.type === 'applyExtraction'
      ? inPlaceOf(chips, whole, whole.setAside ?? [bare])
      : placed(
          chips.map((c) => (c === whole ? bare : c)),
          whole.key,
          whole.value.where,
          true,
        );
  return withField(next, 'sightings', (field) => ({ ...field, chips: alone }) as typeof field);
}

/** Have they said the whole lake is open? Not from the ice, where it doesn't count (D210). */
export const wholeLakeSaid = (state: ReportSheetState): boolean =>
  selectedValues(state, 'observedFrom')[0] !== 'on_ice' &&
  selectedValues(state, 'sightings').some(isWholeLakeOpen);

/** What the whole lake put aside, and the way back to it. `null` with nothing there but the open water itself. */
export function setAsideWords(state: ReportSheetState): string | null {
  if (!wholeLakeSaid(state)) return null;
  const aside = selectedChips(state, 'sightings').flatMap((c) => c.setAside ?? []);
  return aside.length > 1 || aside.some((c) => c.value.where !== undefined)
    ? 'Your other answers are set aside. Press “The whole lake” again to bring them back.'
    : null;
}

/** A chip said afresh, or let go of: nothing the whole lake took the place of comes back to it. */
function forgetAside<V>({ setAside: _gone, ...chip }: SheetChip<V>): SheetChip<V> {
  return chip;
}

function reduce(state: ReportSheetState, action: SheetAction): ReportSheetState {
  switch (action.type) {
    case 'setBody': {
      if (action.waterBodyId === state.waterBodyId) return state;
      // A peer's ghost was about the lake it came from (§4.4): on another lake it is nobody's
      // suggestion, so it goes; the author's own chips, and a ghost from their track or their
      // writing, are about their skate and stay.
      const fields = { ...state.fields };
      for (const key of Object.keys(fields) as SheetFieldKey[]) {
        const field = fields[key] as ChipField<unknown>;
        const stays = field.chips.filter((c) => !(c.tier === 'ghost' && c.source === 'peer'));
        // The places the whole of the last lake took the place of were on it, and nobody can see them to
        // take them off: pressed again, a bay of that lake would be back on this one.
        const aside =
          state.waterBodyId !== undefined && stays.some((c) => c.setAside !== undefined);
        if (stays.length === field.chips.length && !aside) continue;
        (fields as Record<SheetFieldKey, ChipField<unknown>>)[key] = {
          ...field,
          chips: aside ? stays.map(forgetAside) : stays,
        };
      }
      // Which of the last lake's hazards a sighting was, too.
      const { sameAs: _last, ...scalars } = state.scalars;
      return { ...state, waterBodyId: action.waterBodyId, fields, scalars };
    }

    case 'select': {
      const next = withField(state, action.field, (field) => {
        const chips = field.chips as SheetChip<unknown>[];
        const existing = chips.find((c) => c.key === action.key);
        const defaulted = action.defaulted === true ? true : undefined;
        let next: SheetChip<unknown>[];
        if (existing) {
          // A value with the tap replaces the chip's (a reading the author retyped); without one
          // the tap only promotes the tier.
          next = chips.map((c) =>
            c.key === action.key
              ? {
                  ...(action.value !== undefined ? forgetAside(c) : c),
                  ...(action.value !== undefined ? { value: action.value } : {}),
                  tier: 'solid' as const,
                  defaulted,
                }
              : c,
          );
        } else {
          if (action.value === undefined) return field; // nothing to add
          next = [
            ...chips,
            {
              key: action.key,
              value: action.value,
              tier: 'solid',
              ...(defaulted ? { defaulted } : {}),
            },
          ];
        }
        // A single-select field: the other selections step down — extracted to ghost, solid gone.
        if (!field.multi) {
          next = next.flatMap((c) => {
            if (c.key === action.key || !isSelected(c)) return [c];
            return c.tier === 'extracted' ? [{ ...c, tier: 'ghost' as const }] : [];
          });
        }
        // A default is the sheet's doing, not the author's: the field stays untouched.
        return { ...field, chips: next, touched: defaulted ? field.touched : true } as typeof field;
      });
      // The lot can't be plowed and not plowed on one report, so the last one pressed is the answer (D743).
      const opposite =
        action.field === 'accessConditions' ? accessOppositeOf(action.key) : undefined;
      return opposite === undefined
        ? next
        : withField(next, 'accessConditions', (field) => ({
            ...field,
            chips: field.chips.filter((c) => c.key !== opposite),
          }));
    }

    case 'deselect':
      return withField(state, action.field, (field) => {
        const chips = field.chips as SheetChip<unknown>[];
        const next = chips.flatMap((c) => {
          if (c.key !== action.key) return [c];
          if (c.tier === 'extracted') return [{ ...forgetAside(c), tier: 'ghost' as const }];
          if (c.tier === 'solid') return [];
          return [c];
        });
        // No longer open anywhere, what else they saw there is as they'd said it.
        const gone = (chips as PlacedChip[]).find((c) => c.key === action.key && isSelected(c));
        const back = (gone?.setAside ?? []).filter((c) => c.value.type !== gone?.value.type);
        const keys = new Set(back.map((c) => c.key));
        return {
          ...field,
          chips: [...next.filter((c) => !keys.has(c.key)), ...back],
          touched: true,
        } as typeof field;
      });

    case 'setWhere':
      return withField(state, action.field, (field) => {
        const next = placed(field.chips, action.key, action.where, action.field === 'sightings');
        return { ...field, chips: next, touched: true } as typeof field;
      });

    case 'putPlaceBack':
      return withField(state, action.field, (field) => {
        const was = action.was as PlacedChip;
        const next = placedBack(field.chips, was, action.field === 'sightings');
        return next === field.chips
          ? field
          : ({ ...field, chips: next, touched: true } as typeof field);
      });

    case 'setScalar': {
      if (action.key === 'thicknessScope')
        return reduce(state, {
          type: 'sayThicknessScope',
          scope: action.value as ThicknessScope | undefined,
        });
      // A start of its own ends the length, even one put back on the very minute the length came to.
      const { givenLength, ...rest } = state;
      return {
        ...(action.key === 'skateStartTime' || givenLength === undefined ? rest : state),
        scalars: { ...state.scalars, [action.key]: action.value },
        touchedScalars: { ...state.touchedScalars, [action.key]: true },
      };
    }

    case 'giveLength': {
      const { startMs, ms } = action;
      const given = reduce(state, { type: 'setScalar', key: 'skateStartTime', value: startMs });
      return { ...given, givenLength: { startMs, ms } };
    }

    case 'suggest':
      return withField(state, action.field, (field) => {
        const chips = field.chips as SheetChip<unknown>[];
        const known = new Set(chips.map((c) => c.key));
        const added = action.values
          .filter((v) => !known.has(v.key))
          .map((v) => ({
            key: v.key,
            value: v.value,
            tier: 'ghost' as const,
            source: action.source,
          }));
        return { ...field, chips: [...chips, ...added] } as typeof field;
      });

    case 'applyExtraction': {
      // A late result from an earlier paragraph never overrides a newer one.
      if (action.seq <= state.extractionSeq) return state;
      let next: ReportSheetState = { ...state, extractionSeq: action.seq };
      for (const [fieldKey, values] of Object.entries(action.fields) as [
        SheetFieldKey,
        ExtractedValue<unknown>[] | undefined,
      ][]) {
        if (!values) continue;
        const floor = action.floors[fieldKey] ?? DEFAULT_PRECISION_FLOOR;
        next = withField(next, fieldKey, (field) => {
          let chips = field.chips as SheetChip<unknown>[];
          for (const read of values) {
            const v = withPlaceToAsk(read, action.tooLong);
            const asks = v.askWhere ? ({ askWhere: true } as const) : {};
            const tier: ChipTier = v.confidence >= floor ? 'extracted' : 'ghost';
            const existing = chips.find((c) => c.key === v.key);
            if (existing) {
              // Never change a selection the author made or unmade; refresh evidence on the rest.
              if (field.touched || authorSolid(existing)) continue;
              chips = chips.map((c) => {
                if (c.key !== v.key) return c;
                const { askWhere: _was, ...chip } = c;
                return {
                  ...chip,
                  value: v.value,
                  tier,
                  confidence: v.confidence,
                  evidence: v.evidence,
                  source: 'extraction',
                  ...asks,
                };
              });
              continue;
            }
            // A touched field takes new values as ghosts only — the author is done deciding here.
            const arriving: ChipTier = field.touched ? 'ghost' : tier;
            chips = [
              ...chips,
              {
                key: v.key,
                value: v.value,
                tier: arriving,
                confidence: v.confidence,
                evidence: v.evidence,
                source: 'extraction',
                ...asks,
              },
            ];
          }
          // A single-select field keeps at most one extracted selection — the most confident — and
          // an extracted selection steps the sheet's own default down to a ghost.
          if (!field.multi) {
            const extracted = chips.filter((c) => c.tier === 'extracted');
            const hasSolid = chips.some(authorSolid);
            const keep = hasSolid
              ? undefined
              : extracted.reduce<SheetChip<unknown> | undefined>(
                  (a, b) => (a === undefined || (b.confidence ?? 0) > (a.confidence ?? 0) ? b : a),
                  undefined,
                );
            chips = chips.map((c) => {
              if (c.tier === 'extracted' && c !== keep) return { ...c, tier: 'ghost' };
              if (c.tier === 'solid' && c.defaulted && keep !== undefined) {
                return { ...c, tier: 'ghost', defaulted: undefined };
              }
              return c;
            });
          }
          return { ...field, chips } as typeof field;
        });
      }
      return next;
    }

    // The same hazard can be asked about twice, by name here and as what a sighting was (`answerSame`),
    // so whichever they said last stands, and the other says nothing against it.
    case 'answerPassed': {
      const { sameAs } = state.scalars;
      return {
        ...state,
        scalars: {
          ...state.scalars,
          passedVerdicts: { ...state.scalars.passedVerdicts, [action.hazardId]: action.verdict },
          ...(sameAs !== undefined && !saysSeen(action.verdict)
            ? { sameAs: without(sameAs, (hazardId) => hazardId === action.hazardId) }
            : {}),
        },
      };
    }

    case 'unanswerPassed': {
      const { passedVerdicts, sameAs } = state.scalars;
      return {
        ...state,
        scalars: {
          ...state.scalars,
          passedVerdicts: without(passedVerdicts, (_verdict, id) => id === action.hazardId),
          // A sighting said to be this one goes back to being asked about: left, it would still say *still there*.
          ...(sameAs !== undefined
            ? { sameAs: without(sameAs, (hazardId) => hazardId === action.hazardId) }
            : {}),
        },
      };
    }

    case 'answerSame': {
      const { passedVerdicts, sameAs } = state.scalars;
      const contradicted = (verdict: PassedVerdict, hazardId: string) =>
        hazardId === action.hazardId && !saysSeen(verdict);
      return {
        ...state,
        scalars: {
          ...state.scalars,
          passedVerdicts: without(passedVerdicts, contradicted),
          sameAs: { ...sameAs, [action.sighting]: action.hazardId },
        },
      };
    }

    case 'unanswerSame': {
      const { sameAs } = state.scalars;
      if (sameAs === undefined) return state;
      const left = without(sameAs, (_hazardId, sighting) => sighting === action.sighting);
      return { ...state, scalars: { ...state.scalars, sameAs: left } };
    }

    case 'sayThicknessScope': {
      // Not of one that's out of sight while they weren't on the ice: they'd never know they had.
      const keys = readingsSaid(state).map((c) => c.key);
      const { card } = action;
      const blank = card !== undefined && !readingKeys(state).includes(card) ? [card] : [];
      const said = saidOf(state, action.scope, [...keys, ...blank]);
      return { ...said, touchedScalars: { ...state.touchedScalars, thicknessScope: true } };
    }

    case 'removeReading': {
      const { key } = action;
      const there = selectedChips(state, 'thickness').some((c) => c.key === key);
      const off = there ? reduce(state, { type: 'deselect', field: 'thickness', key }) : state;
      return unsaidOf(reduce(off, { type: 'typeThickness', key }), key);
    }

    case 'selectThicknessBand': {
      const now = action.band === null ? undefined : thicknessBandKey(action.band);
      const picked = withField(state, 'thickness', (field) => {
        const kept = field.chips.filter((c) => thicknessBandOfKey(c.key) === null);
        const chips =
          action.band === null
            ? kept
            : [
                ...kept,
                {
                  key: thicknessBandKey(action.band),
                  value: thicknessBandReading(action.band, action.where),
                  tier: 'solid' as const,
                },
              ];
        return { ...field, chips, touched: true };
      });
      return state.fields.thickness.chips.reduce(
        (so, { key }) => (thicknessBandOfKey(key) === null ? so : unsaidOf(so, key, now)),
        picked,
      );
    }

    case 'pickEndDay':
      return action.ms === undefined ? withoutEndDay(state) : { ...state, endDayMs: action.ms };

    case 'typeThickness': {
      const { [action.key]: was, ...rest } = state.typedThickness ?? {};
      if (action.typed !== undefined)
        return { ...state, typedThickness: { ...rest, [action.key]: action.typed } };
      if (was === undefined) return state;
      const { typedThickness: _none, ...cleared } = state;
      return Object.keys(rest).length > 0 ? { ...cleared, typedThickness: rest } : cleared;
    }

    case 'setHeld':
      return withField(state, 'thickness', (field) => ({
        ...field,
        touched: true,
        chips: field.chips.map((c) => {
          if (c.key !== action.key) return c;
          const { supportable: _dropped, ...rest } = c.value;
          return {
            ...c,
            tier: 'solid' as const,
            value: action.held === undefined ? rest : { ...rest, supportable: action.held },
          };
        }),
      }));

    case 'setCollapsed':
      return { ...state, collapsed: { ...state.collapsed, [action.section]: action.collapsed } };
  }
}

/**
 * A value read from the author's writing, with a part of too long a lake taken back out of it: "open along
 * the east side" of Champlain is what they wrote, and no place to put a hazard. What they wrote of it stays,
 * as their words.
 */
function withPlaceToAsk(
  read: ExtractedValue<unknown>,
  tooLong: PlacesTooLong | undefined,
): ExtractedValue<unknown> & { askWhere?: true } {
  const { where } = read.value as { where?: Where };
  if (tooLong === undefined || where?.sector === undefined || where.sector === 'near_shore') {
    return read;
  }
  const { sector: _part, ...rest } = where;
  const long =
    where.subAreaId === undefined ? tooLong.lake : tooLong.bayIds.includes(where.subAreaId);
  if (!long) return read;
  const words = read.evidence.text.trim();
  const kept: Where = {
    ...rest,
    ...(rest.words === undefined && words !== ''
      ? { words: words.slice(0, MAX_WHERE_WORDS_CHARS).trim() }
      : {}),
  };
  const { where: _was, ...value } = read.value as { where?: Where };
  const asks = kept.subAreaId === undefined && kept.point === undefined;
  return {
    ...read,
    value: Object.keys(kept).length > 0 ? { ...value, where: kept } : value,
    ...(asks ? { askWhere: true } : {}),
  };
}

/**
 * Does a thickness box on this sheet hold something that can't be read? *Post* waits on it, and not on
 * one that only waits out of sight (`thicknessWaiting`).
 */
export function hasUnreadThickness(state: ReportSheetState): boolean {
  return Object.values(state.typedThickness ?? {}).some((t) =>
    thicknessBoxesUnread(t.mode, t, t.units),
  );
}

/**
 * A reading with its place given and nothing said of it, by its key: no number, no count, and not whether it
 * held. No report can carry one, so *Post* waits for the answer, and nothing else puts it away (D748): what
 * they were on their way to saying may be that it didn't hold.
 */
export function placedUnsaid(state: ReportSheetState): string | null {
  const { chips } = state.fields.thickness;
  const found = Object.entries(state.typedThickness ?? {}).find(
    ([key, t]) => t.where !== undefined && !chips.some((c) => c.key === key),
  );
  return found?.[0] ?? chips.find((c) => isSelected(c) && onlyPlaced(c.value))?.key ?? null;
}

/** Is a reading its place and nothing else? One already on the sheet is, once its answer is taken off. */
export const onlyPlaced = (r: ThicknessReadingInput): boolean =>
  r.where !== undefined &&
  r.supportable === undefined &&
  r.valueCm === undefined &&
  r.minCm === undefined &&
  r.maxCm === undefined &&
  r.pokeCount === undefined;

// ── The quick thickness path (D195) ─────────────────────────────────────────────────────────────

/**
 * The chip row *under 2 / 2–3 / 3–4 / 4–6 / 6+* — a band is stored as one `estimated` reading with
 * the band's edges in cm (a lower bound only for *6+*; *under 2* is `0–2`, because the validator
 * spells an upper bound alone as `minCm: 0` — a bare `maxCm` is refused as no range), so every
 * downstream reader sees a reading, not a new shape. On a report, *didn't check* is no reading at all.
 */
export const THICKNESS_BANDS = ['under_2', '2_3', '3_4', '4_6', '6_plus'] as const;
export type ThicknessBand = (typeof THICKNESS_BANDS)[number];

/**
 * Said where a band is picked. It's stored as an estimate however well they checked: a button an inch or
 * more wide isn't a measurement, and what is `measured` is what the ice models are checked against.
 */
export const THICKNESS_BAND_HINT =
  'A range picked here goes out as an estimate. If you measured it, use “+ A measurement” instead.';

/**
 * The same five buttons in either units: what is stored is the band's edges in inches whichever its author
 * reads in, so a band means one thing to everyone and to the thin-ice rule. In centimeters each edge is
 * said to the nearest whole one, as any converted thickness is.
 */
export const THICKNESS_BAND_LABELS: Record<Units, Record<ThicknessBand, string>> = {
  us: {
    under_2: 'Under 2"',
    '2_3': '2–3"',
    '3_4': '3–4"',
    '4_6': '4–6"',
    '6_plus': '6"+',
  },
  metric: {
    under_2: 'Under 5 cm',
    '2_3': '5–8 cm',
    '3_4': '8–10 cm',
    '4_6': '10–15 cm',
    '6_plus': '15+ cm',
  },
};

const BAND_INCHES: Record<ThicknessBand, { min?: number; max?: number }> = {
  under_2: { min: 0, max: 2 },
  '2_3': { min: 2, max: 3 },
  '3_4': { min: 3, max: 4 },
  '4_6': { min: 4, max: 6 },
  '6_plus': { min: 6 },
};

const BAND_KEY_PREFIX = 'band:';

export function thicknessBandKey(band: ThicknessBand): string {
  return `${BAND_KEY_PREFIX}${band}`;
}

/** The band a chip key names, or `null` for a precise reading's key. */
export function thicknessBandOfKey(key: string): ThicknessBand | null {
  if (!key.startsWith(BAND_KEY_PREFIX)) return null;
  const band = key.slice(BAND_KEY_PREFIX.length);
  return (THICKNESS_BANDS as readonly string[]).includes(band) ? (band as ThicknessBand) : null;
}

/** The reading a band stands for. */
export function thicknessBandReading(band: ThicknessBand, where?: Where): ThicknessReadingInput {
  const { min, max } = BAND_INCHES[band];
  return {
    method: 'estimated',
    ...(min !== undefined ? { minCm: inchesToCm(min) } : {}),
    ...(max !== undefined ? { maxCm: inchesToCm(max) } : {}),
    ...(where !== undefined ? { where } : {}),
  };
}

/**
 * The band a stored reading came from, or `null` when it is a precise reading — so an edit shows
 * the quick row the way the author left it. Exact on the edges in inches (a tenth is finer than any
 * band edge), `estimated`, no count. *Held* or *didn't hold* rides a band as it does any reading.
 */
export function thicknessBandOf(reading: ThicknessReadingInput): ThicknessBand | null {
  if (reading.method !== 'estimated' || reading.valueCm !== undefined) return null;
  if (reading.pokeCount !== undefined) return null;
  const min =
    reading.minCm === undefined ? undefined : Math.round(cmToInches(reading.minCm) * 10) / 10;
  const max =
    reading.maxCm === undefined ? undefined : Math.round(cmToInches(reading.maxCm) * 10) / 10;
  for (const band of THICKNESS_BANDS) {
    const edges = BAND_INCHES[band];
    if (edges.min === min && edges.max === max) return band;
  }
  return null;
}

// ── Seeding from what was stored ────────────────────────────────────────────────────────────────

/**
 * A stored report, as much of it as a sheet is seeded from: the edit door (A06f folded in, §4.1)
 * and a draft the pre-sheet form saved. Structural rather than `Doc<'reports'>` so core stays free
 * of the data model; both clients pass the row they hold, or `buildReportInput`'s output.
 */
export interface SheetSeed {
  waterBodyId?: string;
  skateEndTime: number;
  skateStartTime?: number;
  skateEndPrecision?: SkateEndPrecision;
  observedFrom?: ObservedFrom;
  sightings?: readonly ChipInput<Sighting>[];
  /** @deprecated pre-D210 — a draft saved before the list, or a row mid-backfill. */
  sighting?: Sighting;
  iceTypes?: readonly ChipInput<IceType>[];
  surfaceTags?: readonly ChipInput<SurfaceTag>[];
  skateQuality?: SkateQuality;
  suitability?: Suitability;
  iceThickness?: { readings: readonly ThicknessReadingInput[]; scope?: ThicknessScope };
  thinIceContext?: ThinIceContext;
  accident?: AccidentInput | null;
  snow?: Snow;
  conditions?: ReportConditionsInput;
  notes?: string;
  point?: LatLng | null;
  putInId?: string;
  parkingAreaId?: string | null;
  showPutIn?: boolean;
  photoIds?: readonly string[];
  /** The hazards the report already carries (drawn or bundled) — an edit never re-offers them. */
  hazardIds?: readonly string[];
  /** What the report's author found at its launch and lot (D197), when that is known. */
  access?: { conditions: readonly string[]; note?: string; noteAbout?: AccessNoteAbout };
  /** The line kept on the report about a spot they placed by hand (D742). */
  gettingOnNote?: string | null;
}

function solid<V>(key: string, value: V): SheetChip<V> {
  return { key, value, tier: 'solid' };
}

/**
 * The chips of a located field, one per stored chip: keyed by type, and a second chip of the same
 * type — "black ice, north end" and "black ice, south bay" — keyed `type#2` so neither is lost on
 * the round trip (`reports.update` is last-write-wins over the block).
 */
function locatedChips<T extends string>(
  stored: readonly LocatedChip<T>[],
): SheetChip<LocatedChip<T>>[] {
  const seen = new Map<string, number>();
  return stored.map((located) => {
    const n = (seen.get(located.type) ?? 0) + 1;
    seen.set(located.type, n);
    return solid(n === 1 ? located.type : `${located.type}#${n}`, located);
  });
}

/**
 * Seed a sheet from a stored report — every value solid and the author's (never `defaulted`), so a
 * later extraction (A10-4) can add ghosts beside them but never move one. `openedAtMs` is the
 * sheet's own open time (the pinned chip); the stored end time is the selected chip regardless.
 */
export function sheetFromReport(seed: SheetSeed, openedAtMs: number): ReportSheetState {
  const state = emptySheet(openedAtMs, seed.waterBodyId, {
    ...(seed.showPutIn !== undefined ? { showPutIn: seed.showPutIn } : {}),
  });
  const f = state.fields;
  if (seed.skateQuality !== undefined)
    f.quality.chips = [solid(seed.skateQuality, seed.skateQuality)];
  if (seed.suitability !== undefined)
    f.suitability.chips = [solid(seed.suitability, seed.suitability)];
  if (seed.observedFrom !== undefined)
    f.observedFrom.chips = [solid(seed.observedFrom, seed.observedFrom)];
  f.sightings.chips = locatedChips(withoutEmptyPlaces(sightingsOf(seed)));
  f.endTime.chips = [
    solid('stored', { ms: seed.skateEndTime, precision: seed.skateEndPrecision ?? 'half_hour' }),
  ];
  f.iceTypes.chips = locatedChips(withoutEmptyPlaces((seed.iceTypes ?? []).map(toLocatedChip)));
  f.surfaceTags.chips = locatedChips(
    withoutEmptyPlaces((seed.surfaceTags ?? []).map(toLocatedChip)),
  );
  const snow = seed.snow;
  if (snow?.coverage !== undefined) f.snowCoverage.chips = [solid(snow.coverage, snow.coverage)];
  if (snow?.impediment !== undefined)
    f.snowImpediment.chips = [solid(snow.impediment, snow.impediment)];
  if (snow?.drifts !== undefined) f.snowDrifts.chips = [solid(snow.drifts, snow.drifts)];
  // The quick row holds one band, so only the first reading that is one takes it. It has no place to
  // show, so an estimate of 3 to 4 at the south end stays the reading it was entered as.
  let banded = false;
  f.thickness.chips = (seed.iceThickness?.readings ?? []).map((reading, i) => {
    const band = banded || reading.where !== undefined ? null : thicknessBandOf(reading);
    if (band === null) return solid(`reading:${i + 1}`, reading);
    banded = true;
    return solid(thicknessBandKey(band), reading);
  });
  f.accessConditions.chips = (seed.access?.conditions ?? [])
    .filter(isAccessReportChoice)
    .map((reason) => solid(reason, reason));

  // The box has the line of what they've said: the spot's own when that's all it is, else the launch's or lot's.
  // A line about the spot may have been filed with what they found at a lot, and it's still about the spot.
  const placeNote = seed.access?.note;
  const spotNote = seed.gettingOnNote ?? undefined;
  const byHandOnly = Boolean(seed.point) && seed.putInId === undefined && !seed.parkingAreaId;
  const accessNote = byHandOnly ? (spotNote ?? placeNote) : placeNote;
  const filedOfSpot = spotNote === undefined && seed.access?.noteAbout === 'spot';
  const scalars: ReportSheetState['scalars'] = {
    ...state.scalars,
    notes: seed.notes ?? '',
    photoIds: [...(seed.photoIds ?? [])],
    hazardIds: [...(seed.hazardIds ?? [])],
    ...(seed.skateStartTime !== undefined ? { skateStartTime: seed.skateStartTime } : {}),
    ...(snow?.depthCm !== undefined ? { snowDepthCm: snow.depthCm } : {}),
    ...(snow?.plowedPath !== undefined ? { plowedPath: snow.plowedPath } : {}),
    ...(seed.iceThickness?.scope !== undefined ? { thicknessScope: seed.iceThickness.scope } : {}),
    ...(seed.thinIceContext !== undefined ? { thinIceContext: seed.thinIceContext } : {}),
    ...(seed.accident ? { accident: seed.accident } : {}),
    ...(seed.point ? { point: seed.point } : {}),
    ...(seed.putInId !== undefined ? { putInId: seed.putInId } : {}),
    ...(seed.parkingAreaId ? { parkingAreaId: seed.parkingAreaId } : {}),
    ...(accessNote !== undefined ? { accessNote } : {}),
    ...(seed.conditions !== undefined ? { conditions: seed.conditions } : {}),
  };
  const touchedScalars: ReportSheetState['touchedScalars'] = {};
  for (const key of Object.keys(scalars) as (keyof typeof scalars)[]) {
    const v = scalars[key];
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    // The switch is where the report or the draft left it, which is nobody pressing it now.
    if (key === 'passedVerdicts' || key === 'sameAs' || key === 'showPutIn') continue;
    touchedScalars[key] = true;
  }
  const sheet = settleLine({
    ...state,
    scalars,
    touchedScalars,
    ...(accessNote !== undefined
      ? { lineFor: accessNote === placeNote && !filedOfSpot ? 'place' : 'spot' }
      : {}),
    ...(byHandOnly && spotNote !== undefined && placeNote !== undefined
      ? { placeLine: placeNote }
      : {}),
    ...(!byHandOnly && spotNote !== undefined
      ? { spotLine: { words: spotNote, had: true as const } }
      : {}),
  });
  // Beside a launch already when it was opened, it's the report's until they say otherwise.
  return sheet.spotLine !== undefined && !spotByHand(sheet)
    ? { ...sheet, spotLine: { words: sheet.spotLine.words, stays: true } }
    : sheet;
}

// ── Selectors ───────────────────────────────────────────────────────────────────────────────────

/**
 * The selected (solid + extracted) values of a field, in chip order: what the sheet says. Ghosts never appear,
 * nor does a second place nobody has given yet (D724): left empty it would say the whole lake.
 */
export function selectedValues<K extends SheetFieldKey>(
  state: ReportSheetState,
  key: K,
): FieldValue<K>[] {
  const spare = isLocatedField(key) ? spareChips(state, key) : undefined;
  return selectedChips(state, key)
    .filter((c) => !spare?.has(c.key))
    .map((c) => c.value);
}

/** The selected chips of a field, for a screen that draws each: a second place still to give is among them. */
export function selectedChips<K extends SheetFieldKey>(
  state: ReportSheetState,
  key: K,
): SheetChip<FieldValue<K>>[] {
  return (state.fields[key].chips as SheetChip<FieldValue<K>>[]).filter(isSelected);
}

/** The located fields — a chip there may be said of more than one place. */
export type LocatedFieldKey = 'sightings' | 'iceTypes' | 'surfaceTags';

const LOCATED_FIELDS: readonly LocatedFieldKey[] = ['sightings', 'iceTypes', 'surfaceTags'];

const isLocatedField = (key: SheetFieldKey): key is LocatedFieldKey =>
  (LOCATED_FIELDS as readonly SheetFieldKey[]).includes(key);

/** The keys of the selected chips that are only there because *+ Another place* was pressed (D724). */
export function spareChips(state: ReportSheetState, field: LocatedFieldKey): ReadonlySet<string> {
  const chips = selectedChips(state, field);
  const empty = emptyPlacesIn(chips.map((c) => c.value));
  return new Set(chips.filter((_, i) => empty.has(i)).map((c) => c.key));
}

/**
 * The keys of every selected chip of one type in a located field — "still open" at the south end
 * and at the inlet are two chips, `open` and `open#2` (the key `sheetFromReport` already gives a
 * stored second place), and deselecting the type takes them all.
 */
export function chipKeysOfType(
  state: ReportSheetState,
  field: LocatedFieldKey,
  type: string,
): string[] {
  return (state.fields[field].chips as SheetChip<{ type: string }>[])
    .filter((c) => isSelected(c) && c.value.type === type)
    .map((c) => c.key);
}

/**
 * The chip a field's option stands for. A second place keeps its own key when it's the only one left: the
 * whole lake said there (D695) took the place of the first.
 */
export function chipOfOption<V>(
  chips: readonly SheetChip<V>[],
  option: string,
): SheetChip<V> | undefined {
  const first = chips.find((c) => c.key === option);
  if (first !== undefined && isSelected(first)) return first;
  return chips.find((c) => isSelected(c) && c.key.startsWith(`${option}#`)) ?? first;
}

/** The key for one more place of `type`: the type itself while it is free, then `type#2`, `type#3`, … */
export function nextPlaceKey(
  state: ReportSheetState,
  field: LocatedFieldKey,
  type: string,
): string {
  const taken = new Set(state.fields[field].chips.map((c) => c.key));
  if (!taken.has(type)) return type;
  let n = 2;
  while (taken.has(`${type}#${n}`)) n++;
  return `${type}#${n}`;
}

/**
 * How thick they say it was, as it will be posted. What they picked stays in the state as they left it, so *From
 * shore* back to *On the ice* gives a *Held me* back, as it does how it was (D728).
 */
export const sheetThickness = (state: ReportSheetState): ReportInput['iceThickness'] => {
  const scope = sheetThicknessScope(state);
  return shownThickness({
    iceThickness: {
      readings: selectedValues(state, 'thickness'),
      ...(scope !== undefined ? { scope } : {}),
    },
    observedFrom: selectedValues(state, 'observedFrom')[0],
  });
};

const sheetReadings = (state: ReportSheetState): ThicknessReadingInput[] =>
  sheetThickness(state)?.readings ?? [];

/** The thin-ice warning this sheet's readings carry so far, or `null` (D502). */
export function sheetThinIce(state: ReportSheetState): ThinIce | null {
  return thinIceOf({ readings: sheetReadings(state) });
}

/** What this sheet says of whether its author was on the ice. */
const sheetOutThere = (state: ReportSheetState): OutThere => ({
  observedFrom: selectedValues(state, 'observedFrom')[0],
  skateStartTime: sheetSkateStart(state),
  accident: state.scalars.accident,
});

/** The audiences the author may pick with these answers (`audienceChoices`). */
export function sheetAudienceChoices(state: ReportSheetState): readonly Suitability[] {
  return audienceChoices({ readings: sheetReadings(state) }, sheetOutThere(state));
}

/**
 * The audience the report will be posted with. The author's own chip stays in the state as they left
 * it, so correcting a reading upward, or *From shore* back to *On the ice*, gives their choice back.
 */
export function sheetAudience(state: ReportSheetState): Suitability | undefined {
  const [chosen] = selectedValues(state, 'suitability');
  return audienceFor(chosen, { readings: sheetReadings(state) }, sheetOutThere(state));
}

/** What it posts with nobody picked: the answer there's nothing to take off under. */
export const sheetAudienceUnpicked = (state: ReportSheetState): Suitability | undefined =>
  audienceFor(undefined, { readings: sheetReadings(state) }, sheetOutThere(state));

/** Is the audience it will be posted with one we set, over the author's own answer or none? */
export function sheetAudienceSet(state: ReportSheetState): boolean {
  const audience = sheetAudience(state);
  return audience !== undefined && audience !== selectedValues(state, 'suitability')[0];
}

/** Did a thin reading move the author off an audience they had picked? Said where the reading is. */
export function sheetAudienceMovedByThinIce(state: ReportSheetState): boolean {
  return (
    sheetThinIce(state)?.throughout === true &&
    selectedValues(state, 'suitability').length > 0 &&
    sheetAudienceSet(state)
  );
}

/** The answers *How was it?* offers with how they say they saw it. */
export const sheetQualityChoices = (state: ReportSheetState): readonly SkateQuality[] =>
  qualityChoices(selectedValues(state, 'observedFrom')[0]);

/**
 * How it was, as it will be posted. The author's own pick stays in the state as they left it, so *From shore*
 * back to *On the ice* gives it back, as it does the audience (D703).
 */
export const sheetQuality = (state: ReportSheetState): SkateQuality | undefined =>
  shownQuality({
    skateQuality: selectedValues(state, 'quality')[0],
    observedFrom: selectedValues(state, 'observedFrom')[0],
  });

/** Why *How was it?* offers only what it does; `null` with all four open. */
export const sheetQualityReason = (state: ReportSheetState): string | null =>
  offIceQualityReason(
    selectedValues(state, 'quality')[0],
    selectedValues(state, 'observedFrom')[0],
  );

/**
 * What *How did you see it?* took off the questions it has a say in, said where it was answered; `null` for
 * nothing.
 */
export function sheetTakenOffByVantage(state: ReportSheetState): string | null {
  const [quality] = selectedValues(state, 'quality');
  const audience = offIceAudienceReason(
    selectedValues(state, 'suitability')[0],
    selectedValues(state, 'observedFrom')[0],
  )?.moved;
  const reach = state.scalars.thinIceContext?.reach;
  const [from] = selectedValues(state, 'observedFrom');
  const readings = selectedValues(state, 'thickness');
  const held = seenOffIce(from) ? readings.find((r) => r.supportable === true) : undefined;
  // As they said it, which was before they said they weren't there: of a figure somebody gave them, *them*.
  const whose = heldTheirs(undefined, held?.method) ? 'theirs' : 'mine';
  const { thicknessScope: scope } = state.scalars;
  const { thicknessScopeOf: of } = state;
  const tested =
    scope !== undefined &&
    readingKeys(state).some((key) => of?.includes(key) ?? true) &&
    scopeChoices(undefined, readings).includes(scope) &&
    !scopeChoices(from).includes(scope);
  const gone = [
    ...(quality !== undefined && sheetQuality(state) === undefined
      ? [`How was it? no longer says ${SKATE_QUALITY_LABELS[quality]}`]
      : []),
    ...(audience != null ? [`Who is it for? no longer says ${audience}`] : []),
    ...(reach !== undefined &&
    sheetThinIce(state) !== null &&
    !sheetReachChoices(state).includes(reach)
      ? [`How far did you go? no longer says ${THIN_ICE_REACH_LABELS[reach]}`]
      : []),
    ...(held !== undefined
      ? [`${HELD_QUESTIONS[whose]} no longer says ${HELD_ANSWERS[whose].held}`]
      : []),
    ...(tested
      ? [`Your thickness no longer says ${THICKNESS_SCOPE_LABELS.everywhere_tested}`]
      : []),
  ].map((words, i) => (i === 0 ? words : words.replace(/^Your/, 'your')));
  const last = gone.pop();
  if (last === undefined) return null;
  return `${gone.length > 0 ? `${gone.join(', ')}, and ` : ''}${last}, since you weren’t out on the ice.`;
}

/**
 * Why a choice in *Who is it for?* isn't open, and what we did to it where we did; `null` with all four
 * open. Off the ice comes first, then thin ice, which holds it tighter than an accident does: where more
 * than one is true the tightest gives its reason.
 */
export function sheetAudienceReason(state: ReportSheetState, units: Units = 'us'): string | null {
  const [chosen] = selectedValues(state, 'suitability');
  const out = sheetOutThere(state);
  const offIce = offIceAudienceReason(chosen, out.observedFrom);
  if (offIce !== null) return offIce.row;
  const thin = thinAudienceReason({ readings: sheetReadings(state) }, chosen, units, out);
  if (thin !== null) return thin;
  if (state.scalars.accident === undefined) return null;
  return sheetAudienceSet(state)
    ? `${ACCIDENT_QUESTIONS.audience} We’ve set it to Not for beginners.`
    : ACCIDENT_QUESTIONS.audience;
}

/** A sighting on the sheet as the server knows it (`sightingKey`), or `null` for one it wouldn't take. */
export function sheetSightingKey(sighting: LocatedSighting): string | null {
  const [normalized] = normalizeSightings([sighting]);
  return normalized === undefined ? null : sightingKey(normalized);
}

/**
 * The sightings on the sheet the author has said are a hazard already on the map, each with the one.
 * Read off the sightings as they are now, so an answer about one since moved or taken off says nothing.
 */
export function saidSame(state: ReportSheetState): SaidSame[] {
  const answers = state.scalars.sameAs;
  if (answers === undefined) return [];
  const keys = new Set(selectedValues(state, 'sightings').map(sheetSightingKey));
  return Object.entries(answers).flatMap(([sighting, hazardId]) =>
    hazardId !== null && keys.has(sighting) ? [{ sighting, hazardId }] : [],
  );
}

/** The sightings the author said this hazard is: what an answer about it that came from them rests on. */
export function sightingsSaidToBe(state: ReportSheetState, hazardId: string): LocatedSighting[] {
  const keys = new Set(saidSame(state).flatMap((s) => (s.hazardId === hazardId ? s.sighting : [])));
  return selectedValues(state, 'sightings').filter((s) => keys.has(sheetSightingKey(s) ?? ''));
}

/**
 * **Every answer this report gives about a hazard that isn't its own**, by the hazard's id: the ones
 * given in *Did you see any of these?*, and *still there* for each one a sighting was said to be. An
 * answer in the list is the one that goes: it can say more of it than that it was there.
 */
export function hazardAnswers(state: ReportSheetState): Record<string, PassedVerdict> {
  const same = saidSame(state).map(({ hazardId }) => [hazardId, 'still_there'] as const);
  return { ...Object.fromEntries(same), ...state.scalars.passedVerdicts };
}

/** Does this answer say they saw it there? *Didn't look* doesn't, and nor does one that it's gone. */
function saysSeen(verdict: PassedVerdict): boolean {
  const said = confirmableVerdict(verdict);
  return said !== null && saysStillPresent(said);
}

/** A record less the entries `drop` picks. */
function without<T>(
  record: Record<string, T>,
  drop: (value: T, key: string) => boolean,
): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !drop(value, key)));
}

/** Was this seen from off the ice: from shore, or by somebody who told them? */
export const sheetSeenOffIce = (state: ReportSheetState): boolean =>
  seenOffIce(selectedValues(state, 'observedFrom')[0]);

/**
 * When their skate started, as far as this report says one did. A look has no start: *Started* and *How
 * long* aren't asked of it, and one given before they said so stays on the sheet, out of sight, for
 * *On the ice* to bring back.
 */
export const sheetSkateStart = (state: ReportSheetState): number | undefined =>
  sheetSeenOffIce(state) ? undefined : state.scalars.skateStartTime;

/** The answers *How far did you go?* offers with how they say they saw it. */
export const sheetReachChoices = (state: ReportSheetState): readonly ThinIceReach[] =>
  reachChoices(selectedValues(state, 'observedFrom')[0]);

/** What they said of the snow, as it posts. */
function sheetSnow(state: ReportSheetState): Snow {
  const [coverage] = selectedValues(state, 'snowCoverage');
  const [impediment] = selectedValues(state, 'snowImpediment');
  const [drifts] = selectedValues(state, 'snowDrifts');
  const { snowDepthCm: depthCm, plowedPath } = state.scalars;
  return {
    ...(coverage !== undefined ? { coverage } : {}),
    ...(impediment !== undefined ? { impediment } : {}),
    ...(drifts !== undefined ? { drifts } : {}),
    ...(depthCm !== undefined ? { depthCm } : {}),
    ...(plowedPath !== undefined ? { plowedPath } : {}),
  };
}

/** They marked where they got on themselves, and named no launch or lot the lake has (D742). */
export const gotOnByHand = (state: ReportSheetState): boolean =>
  state.scalars.point !== undefined &&
  state.scalars.putInId === undefined &&
  state.scalars.parkingAreaId === undefined;

/** They marked where they got on themselves, whether or not they've said where they parked. */
const spotByHand = ({ scalars }: ReportSheetState): boolean =>
  scalars.point !== undefined && scalars.putInId === undefined;

/** They took off where they got on, and nothing stands in its place. */
const tookSpotBack = (state: ReportSheetState): boolean =>
  state.scalars.point === undefined && state.touchedScalars.point === true;

const boxLine = (state: ReportSheetState): string => state.scalars.accessNote?.trim() ?? '';

/** What the line in the box is about. A draft from before that was kept counts a doubtful one as the spot's. */
function lineAbout(state: ReportSheetState): 'spot' | 'place' | undefined {
  if (boxLine(state) === '') return undefined;
  return state.lineFor ?? (spotByHand(state) || tookSpotBack(state) ? 'spot' : 'place');
}

/** What the line that's filed with what they found is about, for the server to know it by (D746). */
export const filedLineAbout = (state: ReportSheetState): AccessNoteAbout | undefined =>
  lineAbout(settleLine(state));

/** The box holding `words`, about `lineFor`, and the two lines kept out of it as given. */
function withLines(
  state: ReportSheetState,
  lines: Pick<ReportSheetState, 'lineFor' | 'spotLine' | 'placeLine'> & { box: string | undefined },
): ReportSheetState {
  const { lineFor: _for, spotLine: _spot, placeLine: _place, ...rest } = state;
  const { accessNote: _box, ...scalars } = state.scalars;
  const { box, lineFor, spotLine, placeLine } = lines;
  return {
    ...rest,
    scalars: { ...scalars, ...(box !== undefined ? { accessNote: box } : {}) },
    ...(lineFor !== undefined && box?.trim() ? { lineFor } : {}),
    ...(spotLine !== undefined ? { spotLine } : {}),
    ...(placeLine !== undefined ? { placeLine } : {}),
  };
}

const hadBefore = (line: ReportSheetState['spotLine']) => (line?.had ? { had: true as const } : {});

/**
 * **A line about a spot they placed by hand never rides up to a launch or a lot while the launch is hidden,
 * nor once the spot is taken off** (D746): it would say on the lake's page where they got on. It's taken out of
 * the box, which is then the launch's or lot's own, and is back in it once the spot is all they've given. The
 * same sheet back when nothing needed doing.
 */
export function settleLine(state: ReportSheetState): ReportSheetState {
  const { spotLine, placeLine } = state;
  const box = state.scalars.accessNote;
  if (gotOnByHand(state)) {
    if (spotLine === undefined) return state;
    const theirs = boxLine(state) === '' ? placeLine : box;
    return withLines(state, {
      box: spotLine.words,
      lineFor: 'spot',
      ...(theirs !== undefined ? { placeLine: theirs } : {}),
    });
  }
  const { point, showPutIn } = state.scalars;
  const off = (was: boolean | undefined) =>
    point === undefined || (was === true && !spotByHand(state)) ? { off: true as const } : {};
  if (lineAbout(state) === 'spot' && box !== undefined) {
    if (showPutIn !== false && point !== undefined && placeLine === undefined) return state;
    return withLines(state, {
      box: placeLine,
      lineFor: 'place',
      spotLine: { words: box, ...off(false) },
    });
  }
  if (spotLine === undefined || spotLine.stays) return state;
  const next = off(spotLine.off);
  return next.off === spotLine.off
    ? state
    : { ...state, spotLine: { words: spotLine.words, ...hadBefore(spotLine), ...next } };
}

const LINE_FOLLOWS: ReadonlySet<string> = new Set([
  'point',
  'putInId',
  'parkingAreaId',
  'showPutIn',
]);

/**
 * Which place the line in the box is about, kept as they type and as they say where they got on. Words typed
 * over the spot's own line may still be that line, so they count as it until the box has been emptied.
 */
function withLineSettled(
  before: ReportSheetState,
  after: ReportSheetState,
  action: SheetAction,
): ReportSheetState {
  if (action.type !== 'setScalar') return after;
  const { spotLine, placeLine } = after;
  const kept = {
    ...(placeLine !== undefined ? { placeLine } : {}),
    ...(spotLine !== undefined ? { spotLine } : {}),
  };
  if (action.key === 'accessNote') {
    const about = gotOnByHand(after) ? 'spot' : (lineAbout(before) ?? 'place');
    return settleLine(withLines(after, { ...kept, box: after.scalars.accessNote, lineFor: about }));
  }
  if (!LINE_FOLLOWS.has(action.key)) return after;
  const about = lineAbout(before);
  const gone = action.key === 'point' && action.value === undefined && spotLine !== undefined;
  const settled = settleLine(
    withLines(after, {
      ...kept,
      ...(gone ? { spotLine: { words: spotLine.words, ...hadBefore(spotLine) } } : {}),
      box: after.scalars.accessNote,
      ...(about !== undefined ? { lineFor: about } : {}),
    }),
  );
  // Shown again, with the spot never taken off and nothing else written: it goes up as it would have (D742).
  const back = settled.spotLine;
  return back !== undefined &&
    !back.off &&
    !back.stays &&
    !back.had &&
    !gotOnByHand(settled) &&
    settled.scalars.showPutIn !== false &&
    boxLine(settled) === ''
    ? withLines(settled, { box: back.words, lineFor: 'spot' })
    : settled;
}

/** Does the report keep the line held out of the box? Only while the spot it's about is still on it. */
const keepsSpotLine = (state: ReportSheetState): boolean =>
  state.spotLine !== undefined && (state.spotLine.stays === true || spotByHand(state));

/**
 * The line about a spot placed by hand, as the report keeps it. `null` takes off one that was there: it was
 * emptied, or the spot it was about was taken off or swapped for a launch. `undefined` says nothing of it, as
 * when it goes up with what they found at a launch or lot.
 */
function gettingOnNoteOf(sheet: ReportSheetState): string | null | undefined {
  const state = settleLine(sheet);
  if (state.spotLine !== undefined)
    return keepsSpotLine(state) ? state.spotLine.words.trim() : null;
  const line = boxLine(state);
  if (line === '') return state.touchedScalars.accessNote ? null : undefined;
  if (gotOnByHand(state)) return line;
  return tookSpotBack(state) ? null : undefined;
}

/**
 * What becomes of their line about a spot they placed, when it isn't going up with it: said before it's saved
 * or posted, always. `kept` is the one the report had. `files` is a sheet that can file what's in the box at the
 * launch or lot they've chosen; one that can't says what becomes of that too. `null` while there's nothing to say.
 */
export function gettingOnNoteLeft(
  sheet: ReportSheetState,
  kept: string | undefined,
  { files = false, editing = true }: { files?: boolean; editing?: boolean } = {},
): string | null {
  const state = settleLine(sheet);
  const { putInId, parkingAreaId } = state.scalars;
  const nowhere = putInId === undefined && parkingAreaId === undefined;
  const doing = editing ? 'saving' : 'posting';
  const unsaid = `Nothing says where you got on, so ${doing} leaves your line off this report. Mark the spot to keep it.`;
  if (state.spotLine !== undefined) {
    if (keepsSpotLine(state)) {
      const where = editing ? 'stays on the report' : 'goes on your report';
      // Hidden with the put-in, as the box says of it (`GETTING_ON_NOTE_KEPT_BACK`).
      const seen =
        state.scalars.showPutIn === false ? ', and only you and our moderators see it' : '';
      return `Your line about the spot you placed ${where}${seen}.`;
    }
    return nowhere
      ? unsaid
      : `You took off the spot you placed, so ${doing} leaves your line about it off this report. Mark the spot again to keep it.`;
  }
  const line = boxLine(state);
  if (files || line === '' || gotOnByHand(state)) return null;
  if (tookSpotBack(state) && nowhere) return unsaid;
  if (line === kept) return 'Your line about the spot you placed stays on the report.';
  return kept === undefined
    ? 'Your line goes up only with a spot you place yourself, so saving leaves it off.'
    : 'Your line goes up only with a spot you place yourself. The report keeps the one it had.';
}

/** Serialize the sheet to the validator's input. Solid and extracted chips only; ghosts never. */
export function toReportInput(state: ReportSheetState): ReportInput {
  const s = state.scalars;
  const quality = sheetQuality(state);
  const suitability = sheetAudience(state);
  const [observedFrom] = selectedValues(state, 'observedFrom');
  const sightings = selectedValues(state, 'sightings');
  const [endTime] = selectedValues(state, 'endTime');
  const skateStart = sheetSkateStart(state);
  const thickness = sheetThickness(state);
  const readings = thickness?.readings ?? [];
  const snow = sheetSnow(state);
  const notes = s.notes.trim();
  const sameAs = saidSame(state);
  const gettingOnNote = gettingOnNoteOf(state);
  const thinIceContext = thinIceContextFor(shownThinIceContext(s.thinIceContext, observedFrom), {
    thin: thinIceOf({ readings }) !== null,
    accident: s.accident !== undefined,
  });
  return {
    waterBodyId: state.waterBodyId ?? '',
    // Someone who only says when they went in is asked for one time, not two (D503).
    skateEndTime: endTime?.ms ?? s.accident?.at ?? Number.NaN,
    ...(endTime !== undefined ? { skateEndPrecision: endTime.precision } : {}),
    ...(skateStart !== undefined ? { skateStartTime: skateStart } : {}),
    ...(observedFrom !== undefined ? { observedFrom } : {}),
    ...(sightings.length > 0 ? { sightings } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    iceTypes: selectedValues(state, 'iceTypes'),
    surfaceTags: selectedValues(state, 'surfaceTags'),
    ...(quality !== undefined ? { skateQuality: quality } : {}),
    ...(suitability !== undefined ? { suitability } : {}),
    ...(thickness !== undefined ? { iceThickness: thickness } : {}),
    ...(thinIceContext !== undefined ? { thinIceContext } : {}),
    // Taken out on purpose is said out loud: an edit without the field leaves the stored one alone.
    ...(s.accident !== undefined
      ? { accident: s.accident }
      : state.touchedScalars.accident
        ? { accident: null }
        : {}),
    ...(Object.keys(snow).length > 0 ? { snow } : {}),
    ...(notes ? { notes } : {}),
    // Taken off on purpose is said out loud too, or an edit would keep where it was.
    ...(s.point !== undefined
      ? { point: s.point }
      : state.touchedScalars.point
        ? { point: null }
        : {}),
    ...(s.putInId !== undefined ? { putInId: s.putInId } : {}),
    // Un-chosen on purpose is said out loud, as the accident is above.
    ...(s.parkingAreaId !== undefined
      ? { parkingAreaId: s.parkingAreaId }
      : state.touchedScalars.parkingAreaId
        ? { parkingAreaId: null }
        : {}),
    ...(gettingOnNote !== undefined ? { gettingOnNote } : {}),
    // Only the opt-out travels — the stored field is optional-defaults-to-shown. Whether it was pressed goes
    // beside it: a switch left where it started is no word on where they'd like the next one to.
    ...(s.showPutIn === false ? { showPutIn: false } : {}),
    ...(state.touchedScalars.showPutIn ? { showPutInChosen: true } : {}),
    ...(s.conditions !== undefined && conditionsHasValue(s.conditions)
      ? { conditions: { ...s.conditions, source: s.conditions.source ?? ('user' as const) } }
      : {}),
  };
}

/** The weather the author gave themselves, or `undefined`: a looked-up block an edit opened with isn't. */
export function ownConditions(state: ReportSheetState): ReportConditionsInput | undefined {
  const { conditions } = state.scalars;
  return conditions !== undefined &&
    conditions.source !== 'openmeteo' &&
    conditionsHasValue(conditions)
    ? conditions
    : undefined;
}

function conditionsHasValue(c: ReportConditionsInput): boolean {
  return (
    c.airTempC !== undefined ||
    c.windSpeedKph !== undefined ||
    (c.windDir !== undefined && c.windDir !== '') ||
    c.sky !== undefined ||
    c.precip !== undefined
  );
}

/** The D189 gaps for this sheet — what still stands between it and *Post*. */
export function sheetGaps(state: ReportSheetState): MinimumSetTerm[] {
  return minimumSetGaps(toReportInput(state), state.scalars.hazardIds.length);
}

/** Is any extracted chip selected? Then the button reads *Confirm & Post* (D188). */
export function hasExtracted(state: ReportSheetState): boolean {
  return confirmList(state).length > 0;
}

export interface ConfirmItem {
  field: SheetFieldKey;
  chip: SheetChip<unknown>;
  /** Safety-flavored values lead the list (D188): don't go, suitability, thickness, sightings. */
  safety: boolean;
}

const SAFETY_FIELDS: ReadonlySet<SheetFieldKey> = new Set<SheetFieldKey>([
  'suitability',
  'thickness',
  'sightings',
]);

/** The *Confirm & Post* list: every extracted chip, safety-flavored first, in section order. */
export function confirmList(state: ReportSheetState): ConfirmItem[] {
  const items: ConfirmItem[] = [];
  const [from] = selectedValues(state, 'observedFrom');
  for (const key of Object.keys(FIELD_SECTION) as SheetFieldKey[]) {
    const spare = isLocatedField(key) ? spareChips(state, key) : undefined;
    for (const chip of state.fields[key].chips) {
      if (chip.tier !== 'extracted' || spare?.has(chip.key)) continue;
      // What a look from shore doesn't post isn't there to confirm.
      if (key === 'suitability' && sheetAudience(state) === undefined) continue;
      if (key === 'quality' && sheetQuality(state) === undefined) continue;
      if (key === 'thickness' && !saidFrom(from, chip.value as ThicknessReadingInput)) continue;
      items.push({ field: key, chip: chip as SheetChip<unknown>, safety: SAFETY_FIELDS.has(key) });
    }
  }
  return items.sort((a, b) => Number(b.safety) - Number(a.safety));
}

/** Is the section filled — something selected or typed in it? */
export function sectionFilled(state: ReportSheetState, section: SheetSection): boolean {
  const s = state.scalars;
  const anySelected = (Object.keys(FIELD_SECTION) as SheetFieldKey[])
    .filter((k) => FIELD_SECTION[k] === section)
    .some((k) => selectedValues(state, k).length > 0);
  switch (section) {
    case 'snow':
      return anySelected || s.snowDepthCm !== undefined || s.plowedPath !== undefined;
    case 'howWasIt':
      // As it posts: a thin reading fills the audience in (D502), and a look from shore takes answers off.
      return sheetQuality(state) !== undefined || sheetAudience(state) !== undefined;
    case 'thickness':
      return sheetThickness(state) !== undefined;
    case 'hazards':
      return s.hazardIds.length > 0 || Object.keys(hazardAnswers(state)).length > 0;
    case 'access':
      return (
        anySelected ||
        s.putInId !== undefined ||
        s.point !== undefined ||
        s.parkingAreaId !== undefined
      );
    case 'photos':
      return s.photoIds.length > 0;
    case 'writing':
      return s.notes.trim().length > 0;
    default:
      return anySelected;
  }
}

/** Format an end-time chip for a summary line — local time in the given zone. */
function formatEndTime(value: EndTimeValue, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(value.ms);
  return value.precision === 'half_hour' ? `about ${time}` : time;
}

/** A day with no time of its own: "Sat, Jan 16". */
const dayAlone = (ms: number, timeZone: string): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(ms);

/**
 * The one-line summary a filled section collapses to. Never a safety verdict (D3): it repeats the
 * author's own chips and nothing more. Empty string for an unfilled section.
 */
export function sectionSummary(
  state: ReportSheetState,
  section: SheetSection,
  timeZone: string,
  units: Units = 'us',
  /** How the lake lies (`lakeAxis`), so a part is called here what its chip calls it. */
  axisDeg?: LakeAxis,
): string {
  const s = state.scalars;
  // The time someone went in stands for the end nobody gave (D503), so the day it makes this report's is
  // said here, where the day is changed.
  if (section === 'endTime' && s.accident?.at !== undefined && !sectionFilled(state, section))
    return dayAlone(s.accident.at, timeZone);
  // The day they've said it was, before they say when.
  if (section === 'endTime' && state.endDayMs !== undefined && !sectionFilled(state, section))
    return dayAlone(state.endDayMs, timeZone);
  if (!sectionFilled(state, section)) return '';
  switch (section) {
    case 'howWasIt': {
      const q = sheetQuality(state);
      const suit = sheetAudience(state);
      return [q && SKATE_QUALITY_LABELS[q], suit && SUITABILITY_LABELS[suit]]
        .filter(Boolean)
        .join(' · ');
    }
    case 'observedFrom': {
      const [from] = selectedValues(state, 'observedFrom');
      const whole = wholeLakeSaid(state);
      const seen = selectedValues(state, 'sightings').map((chip) =>
        // On the ice it isn't an answer, so it isn't said as one.
        describeSighting(
          !whole && isWholeLakeOpen(chip) ? { type: chip.type } : chip,
          undefined,
          axisDeg,
        ),
      );
      const how = from && OBSERVED_FROM_LABELS[from];
      // A folded line on a phone has room for the start of it, and a whole lake open is the thing to see there.
      return (whole ? [...seen, how] : [how, ...seen]).filter(Boolean).join(' · ');
    }
    case 'endTime': {
      const [t] = selectedValues(state, 'endTime');
      return t ? formatEndTime(t, timeZone) : '';
    }
    case 'iceAndSurface':
      return [...selectedValues(state, 'iceTypes'), ...selectedValues(state, 'surfaceTags')]
        .map((chip) => describeLocatedChip(chip, undefined, axisDeg))
        .join(' · ');
    case 'snow':
      return describeSnow(sheetSnow(state), units) ?? '';
    case 'thickness':
      return sheetReadings(state)
        .map((r) => thicknessReadingLine(r, undefined, units, axisDeg))
        .filter((x): x is string => x !== null)
        .join(' · ');
    case 'hazards': {
      const answered = Object.values(hazardAnswers(state)).filter((v) => v !== 'didnt_look').length;
      const parts = [
        s.hazardIds.length > 0 && `${s.hazardIds.length} marked`,
        answered > 0 && `${answered} answered`,
      ].filter(Boolean);
      return parts.join(' · ');
    }
    case 'access':
      return [
        s.putInId !== undefined && 'Put-in chosen',
        s.parkingAreaId !== undefined && 'Parking chosen',
        gotOnByHand(state) && 'Put-in placed',
        // For a spot placed by hand there's nothing to file them against, so they aren't said as going up.
        ...(gotOnByHand(state)
          ? []
          : selectedValues(state, 'accessConditions').map((c) => ACCESS_REASON_LABELS[c])),
        // With nowhere chosen the line isn't sent (D620), so it isn't said as written.
        (s.putInId !== undefined || s.parkingAreaId !== undefined || s.point !== undefined) &&
          (s.accessNote?.trim() || keepsSpotLine(state)) &&
          'Note written',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'photos':
      return `${s.photoIds.length} ${s.photoIds.length === 1 ? 'photo' : 'photos'}`;
    case 'writing':
      return s.notes.trim().split(/\s+/).slice(0, 8).join(' ');
  }
}
