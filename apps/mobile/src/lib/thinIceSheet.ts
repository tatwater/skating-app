/**
 * **Thin ice, as its author reports it on the phone** (D502): who it's for under 2″, *held* and
 * *didn't hold* on any reading, the optional questions, and the two nudges by the notes. Pure, and
 * everything it returns is core's own sheet action or value; the components only draw it.
 */

import {
  type ChipTier,
  carryThicknessBoxes,
  cmToInches,
  inchesToCm,
  promiseIn,
  promiseNudge,
  type ReportSheetState,
  readThicknessEntry,
  roundTo,
  type SheetAction,
  SUITABILITIES,
  type Suitability,
  selectedValues,
  sheetAudience,
  sheetAudienceChoices,
  sheetAudienceReason,
  sheetAudienceSet,
  type ThicknessBand,
  type ThicknessMethod,
  type ThicknessReadingInput,
  type ThinIceCompany,
  type ThinIceContext,
  type ThinIceGear,
  type ThinIceReach,
  thicknessBandKey,
  thicknessBandOfKey,
  thicknessBoxText,
  thicknessTyped,
  thinFigureIn,
  thinFigureNudge,
} from '@skating/core';

// ── Who is it for? ────────────────────────────────────────────────────────────────────────────────

export interface AudienceOption {
  value: Suitability;
  tier: ChipTier | undefined;
  /** Lit because the other answers set it, and not picked by the author. */
  assumed: boolean;
  /** False where the readings hold it (`audienceChoices`): drawn, and not pickable. */
  available: boolean;
  /** What a tap does; `null` when it changes nothing. */
  action: SheetAction | null;
}

/** Are the readings holding the audience to *Experienced only* or *Don't go*? */
export function audienceHeld(sheet: ReportSheetState): boolean {
  return !sheetAudienceChoices(sheet).includes('not_for_beginners');
}

/**
 * Why a choice in the row is struck through, or `null`. After an accident only *Beginner-friendly* is
 * (D503); thin ice holds it tighter, so its reason is the one given when both are true.
 */
export function audienceReason(sheet: ReportSheetState): string | null {
  return sheetAudienceReason(sheet);
}

/** Did the readings move the author off an audience they had picked? Said where the reading is. */
export function audienceMoved(sheet: ReportSheetState): boolean {
  const [picked] = selectedValues(sheet, 'suitability');
  return audienceHeld(sheet) && picked !== undefined && picked !== sheetAudience(sheet);
}

/**
 * The *Who is it for?* row. Under 2″ it lights what the report will be posted with, stated or not,
 * and the other two stay in sight so the reason beside them makes sense. The author's own chip stays
 * in the sheet, so correcting the reading gives their choice back. After an accident the same is true
 * of *Beginner-friendly* alone, which is kept as *Not for beginners*; no pick stays no pick.
 */
export function audienceOptions(sheet: ReportSheetState): AudienceOption[] {
  const choices = sheetAudienceChoices(sheet);
  const held = audienceHeld(sheet);
  const audience = sheetAudience(sheet);
  return SUITABILITIES.map((value) => {
    const own = sheet.fields.suitability.chips.find((c) => c.key === value)?.tier;
    const picked = own === 'solid' || own === 'extracted';
    const select: SheetAction = { type: 'select', field: 'suitability', key: value, value };
    const deselect: SheetAction = { type: 'deselect', field: 'suitability', key: value };
    if (!choices.includes(value))
      return { value, tier: undefined, assumed: false, available: false, action: null };
    const lit = audience === value;
    const assumed = lit && sheetAudienceSet(sheet);
    if (!held)
      return {
        value,
        tier: lit && !picked ? 'solid' : own,
        assumed,
        available: true,
        action: picked ? deselect : select,
      };
    return {
      value,
      tier: lit ? (picked ? own : 'solid') : own,
      assumed,
      available: true,
      // *Experienced only* is where it falls back to, so there is nothing to take off.
      action: !picked ? select : value === 'experienced_only' ? null : deselect,
    };
  });
}

// ── Readings ──────────────────────────────────────────────────────────────────────────────────────

/** The ways one reading is entered. `spot` is *held* or *didn't hold* alone, with a place. */
export type ReadingMode = 'single' | 'range' | 'poke' | 'spot';

/** A reading as it is being typed: the fields' own text, before any of it is a number. */
export interface ReadingDraft {
  mode: ReadingMode;
  method: ThicknessMethod;
  value: string;
  min: string;
  max: string;
  pokes: string;
  held?: boolean | undefined;
}

export function readingModeOf(r: ThicknessReadingInput): ReadingMode {
  if (r.method === 'poke') return 'poke';
  if (r.valueCm !== undefined) return 'single';
  if (r.minCm !== undefined || r.maxCm !== undefined) return 'range';
  return r.supportable !== undefined ? 'spot' : 'single';
}

const inches = (cm: number | undefined) =>
  cm === undefined ? '' : String(roundTo(cmToInches(cm), 2));

export function readingDraftOf(r: ThicknessReadingInput, mode = readingModeOf(r)): ReadingDraft {
  return {
    mode,
    method: r.method,
    // The guess beside a poke count has one box whatever it is; a range elsewhere opens in its two.
    value: mode === 'range' ? '' : thicknessBoxText(r),
    min: inches(r.minCm),
    max: inches(r.maxCm),
    pokes: r.pokeCount === undefined ? '' : String(r.pokeCount),
    held: r.supportable,
  };
}

/** The number beside a poke count, typed: a guess, so it's never called measured under *A number* after. */
export const draftGuess = (value: string): Partial<ReadingDraft> => ({ value, method: 'poke' });

/** Another way of entering it, taking what's typed along. A spot has no box, so nothing to take. */
export function draftInMode(draft: ReadingDraft, mode: ReadingMode): ReadingDraft {
  if (draft.mode === 'spot') return { ...draft, mode };
  return { ...draft, ...carryThicknessBoxes(draft, draft.mode === 'range' ? 'two' : 'one'), mode };
}

/**
 * What's typed in a reading that can't be read yet, by report and reading. The sheet stores readings,
 * and this isn't one, so folding the section or going on to the next one would lose the text and leave
 * *Post* refused over an empty box.
 */
const unreadDrafts = new Map<string, ReadingDraft>();

export function keepUnread(id: string, draft: ReadingDraft): void {
  if (draftUnread(draft)) unreadDrafts.set(id, draft);
  else unreadDrafts.delete(id);
}
/** A reading removed, or a new one under a key another had. */
export function forgetUnread(id: string): void {
  unreadDrafts.delete(id);
}
/** The draft its editor opens on: the text it was left with, or the reading's own. */
export function openDraft(id: string, r: ThicknessReadingInput, mode?: ReadingMode): ReadingDraft {
  return unreadDrafts.get(id) ?? readingDraftOf(r, mode);
}

const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

/** What the one box says: a number, or a range or a floor (`3-4`, `4+`). */
function figureOf(typed: string): Pick<ThicknessReadingInput, 'valueCm' | 'minCm' | 'maxCm'> {
  const entry = readThicknessEntry(typed);
  if (entry.kind === 'read') return { valueCm: entry.cm };
  if (entry.kind !== 'range') return {};
  return { minCm: entry.min.cm, ...(entry.max ? { maxCm: entry.max.cm } : {}) };
}

/** One end of a range, a number of its own. */
function endOf(typed: string): number | undefined {
  const entry = readThicknessEntry(typed);
  return entry.kind === 'read' ? entry.cm : undefined;
}

/** Is there text in one of the boxes on screen that isn't a thickness? */
export function draftUnread({ mode, value, min, max }: ReadingDraft): boolean {
  if (mode === 'range') return [min, max].some((v) => thicknessTyped(v, false).unread);
  return mode !== 'spot' && thicknessTyped(value, true).unread;
}

/**
 * *Held me* or *Didn't hold me*, tapped. The chosen one tapped again is taken back, unless it is all
 * the reading says (`required`): a stored spot emptied that way would be refused at *Post*.
 */
export function tapHeld(
  held: boolean | undefined,
  tapped: boolean,
  required: boolean,
): boolean | undefined {
  return held === tapped && !required ? undefined : tapped;
}

/** Does this reading say anything yet: a figure, a count, or whether it held? */
export function saysSomething(r: ThicknessReadingInput): boolean {
  return (
    r.valueCm !== undefined ||
    r.minCm !== undefined ||
    r.maxCm !== undefined ||
    r.pokeCount !== undefined ||
    r.supportable !== undefined
  );
}

/**
 * The reading on screen, whole. `kept` is what the stored one carries that these fields don't edit.
 *
 * With no figure and no count, *held* or *didn't hold* stands alone, and that is an `estimated`
 * reading whatever the method chip says (D502): a *measured* one with no number is refused at *Post*.
 *
 * Text that can't be read as a thickness makes it exactly that one, so *Post* waits for it to be put
 * right instead of the report going without it.
 */
export function readingFromDraft(
  draft: ReadingDraft,
  kept: Pick<ThicknessReadingInput, 'where' | 'coord' | 'note'> = {},
): ThicknessReadingInput {
  const { mode, held } = draft;
  const unread = draftUnread(draft);
  const lo = endOf(draft.min);
  const hi = endOf(draft.max);
  const count = num(draft.pokes);
  const figure =
    mode === 'spot' || unread
      ? {}
      : {
          ...(mode !== 'range'
            ? figureOf(draft.value)
            : {
                // *At most* alone is a range from zero: a top with no floor is refused as no range.
                ...((lo ?? hi) !== undefined ? { minCm: lo ?? 0 } : {}),
                ...(hi !== undefined ? { maxCm: hi } : {}),
              }),
          ...(mode === 'poke' && count !== undefined ? { pokeCount: Math.round(count) } : {}),
        };
  const heldAlone = Object.keys(figure).length === 0 && held !== undefined;
  const method: ThicknessMethod = unread
    ? 'measured'
    : heldAlone || mode === 'spot'
      ? // Somebody else's stays theirs with no figure (D539).
        draft.method === 'told'
        ? 'told'
        : 'estimated'
      : mode === 'poke'
        ? 'poke'
        : draft.method === 'poke'
          ? 'estimated'
          : draft.method;
  return {
    method,
    ...figure,
    ...(held !== undefined ? { supportable: held } : {}),
    ...(kept.where !== undefined ? { where: kept.where } : {}),
    ...(kept.coord !== undefined ? { coord: kept.coord } : {}),
    ...(kept.note !== undefined ? { note: kept.note } : {}),
  };
}

/** The quick row's band and whether it held them, or `null` with none picked. */
export function pickedBand(
  sheet: ReportSheetState,
): { band: ThicknessBand; key: string; held: boolean | undefined } | null {
  for (const chip of sheet.fields.thickness.chips) {
    const band = thicknessBandOfKey(chip.key);
    if (band !== null) return { band, key: chip.key, held: chip.value.supportable };
  }
  return null;
}

/** A tap on a band. *Held* or *didn't hold* stays with the spot when only its thickness changes. */
export function bandActions(sheet: ReportSheetState, tapped: ThicknessBand): SheetAction[] {
  const now = pickedBand(sheet);
  if (now?.band === tapped) return [{ type: 'selectThicknessBand', band: null }];
  return [
    { type: 'selectThicknessBand', band: tapped },
    ...(now?.held !== undefined
      ? [{ type: 'setHeld' as const, key: thicknessBandKey(tapped), held: now.held }]
      : []),
  ];
}

// ── The optional questions ────────────────────────────────────────────────────────────────────────

/** An answer tapped again is taken back, and with nothing left there is no answer at all. */
function contextOf(next: ThinIceContext): ThinIceContext | undefined {
  const { reach, gear, company } = next;
  const kept: ThinIceContext = {
    ...(reach !== undefined ? { reach } : {}),
    ...(gear !== undefined && gear.length > 0 ? { gear } : {}),
    ...(company !== undefined ? { company } : {}),
  };
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function tapReach(
  context: ThinIceContext | undefined,
  reach: ThinIceReach,
): ThinIceContext | undefined {
  return contextOf({ ...context, reach: context?.reach === reach ? undefined : reach });
}

export function tapCompany(
  context: ThinIceContext | undefined,
  company: ThinIceCompany,
): ThinIceContext | undefined {
  return contextOf({ ...context, company: context?.company === company ? undefined : company });
}

export function tapGear(
  context: ThinIceContext | undefined,
  gear: ThinIceGear,
): ThinIceContext | undefined {
  const had = context?.gear ?? [];
  return contextOf({
    ...context,
    gear: had.includes(gear) ? had.filter((g) => g !== gear) : [...had, gear],
  });
}

// ── The nudges by the notes ───────────────────────────────────────────────────────────────────────

export type NoteNudgeKind = 'promise' | 'figure';
export type NoteNudge =
  | { kind: 'promise'; message: string }
  | { kind: 'figure'; message: string; inches: number };

/**
 * What to say by some writing: a phrase that reads as a promise, and a thin figure no reading
 * carries. Suggestions only. The figure is offered for one report (`figureFor`), and only while that
 * report has no thickness: words over several lakes don't say which one they mean.
 */
export function noteNudges(args: {
  text: string;
  figureFor: ReportSheetState | null;
  dismissed: (kind: NoteNudgeKind) => boolean;
}): NoteNudge[] {
  const nudges: NoteNudge[] = [];
  const inchesSaid =
    args.figureFor !== null && selectedValues(args.figureFor, 'thickness').length === 0
      ? thinFigureIn(args.text)
      : null;
  if (inchesSaid !== null && !args.dismissed('figure'))
    nudges.push({ kind: 'figure', message: thinFigureNudge(inchesSaid), inches: inchesSaid });
  const promise = promiseIn(args.text);
  if (promise !== null && !args.dismissed('promise'))
    nudges.push({ kind: 'promise', message: promiseNudge(promise) });
  return nudges;
}

/**
 * The figure from the notes as a reading: an estimate, since nobody said how it was taken. Its own
 * key, so it can't land on one the author has open.
 */
export function addNotedFigure(inchesSaid: number): SheetAction {
  return {
    type: 'select',
    field: 'thickness',
    key: 'reading:noted',
    value: { method: 'estimated', valueCm: inchesToCm(inchesSaid) },
  };
}
