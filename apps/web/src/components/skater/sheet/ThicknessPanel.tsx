import {
  addSpotWords,
  answersElsewhere,
  carryThicknessBoxes,
  describeWhere,
  hasUnreadThickness,
  heldChoices,
  heldStays,
  heldTheirs,
  type LakeAxis,
  lakeAxis,
  MEASUREMENT_UNSAID_WORDS,
  type ObservedFrom,
  onlyHeld,
  onlyPlaced,
  onlySaysFirst,
  PLACED_UNSAID_POST,
  placedUnsaid,
  RANGE_BACKWARD,
  type ReportSheetState,
  rangeBackward,
  readingFigure,
  readingLabel,
  readThicknessEntry,
  saidFrom,
  sectionSummary,
  selectedValues,
  sheetScopeChoices,
  sheetThicknessScope,
  spotSaysFirst,
  spotUnsaidWords,
  THICKNESS_BAND_HINT,
  THICKNESS_BAND_LABELS,
  THICKNESS_BANDS,
  THICKNESS_BOX_UNIT,
  THICKNESS_METHOD_LABELS,
  THICKNESS_SCOPE_LABELS,
  type ThicknessBand,
  type ThicknessMethod,
  type ThicknessMode,
  type ThicknessReadingInput,
  type TypedThickness,
  thicknessBandKey,
  thicknessBandOfKey,
  thicknessBoxesIn,
  thicknessBoxesUnread,
  thicknessBoxText,
  thicknessEndTexts,
  thicknessFigureOf,
  thicknessInBoxes,
  thicknessTyped,
  thicknessUnitBeside,
  thicknessWaiting,
  thicknessWaitingWords,
  thicknessWhereQuestion,
  type Units,
  type Where,
} from '@skating/core';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { disarmResend } from '@/lib/sheetStore';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';
import { HeldChips } from './HeldChips';
import { LeaveQuestion } from './LeaveQuestion';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetPanel, SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { TOUCH_FIELD } from './sheetLayout';
import { useSheetContainer } from './sheetSlots';
import { ThinIceQuestions } from './ThinIceQuestions';
import { useComesIntoView } from './useComesIntoView';
import { scrollerOf } from './useHoldStill';
import { WhereCards } from './WhereCards';

/**
 * *Thickness* (A10 / D195). The quick path first — *under 2 / 2–3 / 3–4 / 4–6 / 6+* — with a
 * scope and whether it held them; the precise path underneath: a number or a range in inches,
 * measured or estimated or a poke count, a lower bound alone ("at least 4"), the skater's own *held
 * me* / *didn't hold me*, and a where per reading. A spot can be only that word and its place, with
 * no figure at all (D502). The word is the skater's, never ours (D3). Under 2″, the optional
 * questions follow. From off the ice nobody is asked whether it held them, nor offered everywhere they
 * tested (D728); what was said before they said so waits, and is back with *On the ice*.
 */
export function ThicknessPanel({ report, body, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const units = useUnits();
  const chips = sheet.fields.thickness.chips;
  const band = chips.map((c) => thicknessBandOfKey(c.key)).find((b) => b !== null) ?? null;
  const precise = chips.filter((c) => thicknessBandOfKey(c.key) === null && c.tier !== 'ghost');
  // The reading being typed, by the key it will be stored under: minted when *+ A measurement* is
  // clicked, so the fresh editor stays the same editor from the first digit to the last.
  // One a draft was kept with something in that isn't on the report has no chip, and opens again as it was left.
  const [typedAlone] = useState(() =>
    Object.keys(sheet.typedThickness ?? {}).find((key) => !precise.some((c) => c.key === key)),
  );
  const [addingKey, setAddingKey] = useState<string | null>(typedAlone ?? null);
  /** The fresh editor was opened as a spot with no figure (*+ A spot that held or didn't*). */
  const [addingSpot, setAddingSpot] = useState(
    () => typedAlone !== undefined && sheet.typedThickness?.[typedAlone]?.mode === 'spot',
  );
  /** How the fresh editor is asking, for what's kept of it before there's a reading. */
  const [asks, setAsks] = useState<Asks | null>(null);
  /** What it asks for is their own measuring, whether or not there's a reading yet to say so. */
  const addingMeasures = asks === null || measuresBy(asks);
  const [whereFor, setWhereFor] = useState<string | null>(null);
  const scope = sheetThicknessScope(sheet, addingKey ?? undefined);
  const adding = addingKey === null ? null : (precise.find((c) => c.key === addingKey) ?? null);
  // A where chosen on the fresh editor before its first digit: there is no chip to hold it yet.
  const [pendingWhere, setPendingWhere] = useState<Where | undefined>(
    typedAlone === undefined ? undefined : sheet.typedThickness?.[typedAlone]?.where,
  );
  // Someone told them about the ice, so a figure for it starts as that person's (D191).
  const [from] = selectedValues(sheet, 'observedFrom');
  const secondhand = from === 'secondhand';
  const freshReading: ThicknessReadingInput = adding?.value ?? {
    method: secondhand ? 'told' : addingSpot ? 'estimated' : 'measured',
    ...(pendingWhere !== undefined ? { where: pendingWhere } : {}),
  };
  // A second reading: the one being typed settles into the list as its chip and a fresh editor opens
  // under the next key. With nothing said in it yet, the next key is the one already open, and the
  // same button again is a no-op; the other one reopens it the other way.
  // Something typed in it that can't be read is still something said: it is put right first, or the
  // new editor would take its place and it would be gone.
  const addingRef = useRef<HTMLDivElement>(null);
  const addingTop = useRef<HTMLSpanElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  /** Is it on the screen? One that only held isn't, from off the ice. */
  const addingOpen = addingKey !== null && (adding === null || saidFrom(from, adding.value));
  /** The one the last press on either *+* opened: it comes in over that, which stays where it is. */
  const [came, setCame] = useState<string | null>(null);
  // Out of sight and back again, it isn't what they've just opened.
  if (came !== null && !addingOpen) setCame(null);
  useComesIntoView(addingRef, came, { top: addingTop });
  const phone = useCoarsePointer();
  /** They asked for another with one still to put right or to answer, and are told that's why there isn't one. */
  const [firstThis, setFirstThis] = useState(false);
  const addingTyped = addingKey === null ? undefined : sheet.typedThickness?.[addingKey];
  const addingUnread =
    addingTyped !== undefined && thicknessBoxesUnread(addingTyped.mode, addingTyped);
  /** Its place is given and nothing else is: whether it held, or how thick it was, is still to say (D748). */
  const addingUnsaid = addingKey !== null && placedUnsaid(sheet) === addingKey;
  if (firstThis && !addingUnread && !addingUnsaid) setFirstThis(false);
  const opens = spotSaysFirst(from);
  /** Nothing is said in it past what the button that opened it says. */
  const addingBlank =
    addingKey !== null && (adding === null || (addingSpot && onlySaysFirst(from, adding.value)));
  const add = (spot: boolean) => {
    const unread = unreadThickness(addingRef.current);
    if (unread !== null) {
      setFirstThis(true);
      return unread.focus();
    }
    if (addingBlank) {
      if (spot === addingSpot) {
        if (!addingUnsaid) return;
        setFirstThis(true);
        return toFinish(addingRef.current)?.focus();
      }
      // What waits in it goes along: under *No number* it goes on waiting, and as a number it's back.
      const waiting = sheet.typedThickness?.[addingKey];
      // It's the other kind now, and nothing's been said of that (D765).
      dispatch({ type: 'removeReading', key: addingKey });
      setCame(`${addingKey}:${spot}`);
      if (spot && opens !== null) {
        // As it opens with nothing else open: the button has said that it didn't hold.
        const behind = waiting && { ...waiting, mode: 'spot' as const, method: opens.method };
        if (behind && holdsSomething(behind)) keepTyped(addingKey, behind);
        dispatch({
          type: 'select',
          field: 'thickness',
          key: addingKey,
          value: { ...opens, ...(pendingWhere !== undefined ? { where: pendingWhere } : {}) },
        });
        return setAddingSpot(true);
      }
      if (adding !== null) setPendingWhere(undefined);
      if (waiting !== undefined) {
        keepTyped(addingKey, { ...waiting, mode: spot ? 'spot' : 'single' });
        const figure = spot
          ? undefined
          : thicknessFigureOf(readThicknessEntry(waiting.value, waiting.units));
        if (figure !== undefined)
          dispatch({
            type: 'select',
            field: 'thickness',
            key: addingKey,
            value: {
              method: waiting.method === 'poke' ? 'estimated' : waiting.method,
              ...figure,
              ...(adding === null && pendingWhere !== undefined ? { where: pendingWhere } : {}),
            },
          });
      }
      return setAddingSpot(spot);
    }
    let n = 1;
    while (chips.some((c) => c.key === `reading:${n}`)) n++;
    setPendingWhere(undefined);
    setAddingSpot(spot);
    setAddingKey(`reading:${n}`);
    setCame(`reading:${n}:${spot}`);
    // One before it may have had this key, and been said to be from everywhere.
    dispatch({ type: 'removeReading', key: `reading:${n}` });
    if (spot && opens !== null)
      dispatch({ type: 'select', field: 'thickness', key: `reading:${n}`, value: opens });
    // Its box is next, so what they type goes in it. A phone's keyboard comes up for a tap on the box.
    if (!spot && !phone)
      requestAnimationFrame(() => addingRef.current?.querySelector('input')?.focus());
  };
  /** The reading's own *Remove* went with it: on to the way to add another. */
  const afterRemoval = () =>
    requestAnimationFrame(() => {
      const next = addRef.current;
      next?.focus({ preventScroll: true });
      // A reading with its place being asked for is most of the section: gone, it left them at the ones after.
      const section = next?.closest<HTMLElement>('[data-slot="sheet-section"]');
      const room = section ? scrollerOf(section)?.clientHeight : undefined;
      if (section && room !== undefined && section.offsetHeight <= room)
        section
          .querySelector('[data-slot="sheet-section-trigger"]')
          ?.scrollIntoView?.({ block: 'nearest' });
      next?.scrollIntoView?.({ block: 'nearest' });
    });
  const closeAdding = () => {
    if (addingKey !== null) dispatch({ type: 'removeReading', key: addingKey });
    setPendingWhere(undefined);
    setAddingKey(null);
  };
  /** What the boxes hold and the reading doesn't, kept with the sheet so a draft has it. */
  const keepTyped = (key: string, typed: TypedThickness | undefined) => {
    if (typed !== undefined) dispatch({ type: 'typeThickness', key, typed });
    else if (sheet.typedThickness?.[key] !== undefined) dispatch({ type: 'typeThickness', key });
  };
  const bandHeld =
    band === null
      ? undefined
      : chips.find((c) => c.key === thicknessBandKey(band))?.value.supportable;
  // *Held* or *didn't hold* stays with the ice when only its thickness is corrected.
  const pickBand = (next: ThicknessBand) => {
    dispatch({ type: 'selectThicknessBand', band: band === next ? null : next });
    if (band !== next && bandHeld !== undefined)
      dispatch({ type: 'setHeld', key: thicknessBandKey(next), held: bandHeld });
  };
  const setWhere = (key: string, where: Where | undefined) =>
    dispatch({
      type: 'setWhere',
      field: 'thickness',
      key,
      ...(where !== undefined ? { where } : {}),
    });

  // One where question open at a time, for a reading still on the sheet: a reading that goes takes
  // its question, and with it the console's mode — and forgets it, so a later reading minted under
  // the same key does not open on its own.
  const openKey =
    whereFor !== null && (whereFor === addingKey || precise.some((c) => c.key === whereFor))
      ? whereFor
      : null;
  if (whereFor !== null && openKey === null) setWhereFor(null);
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const axis = lakeAxis(body?.silhouette);
  /**
   * A reading's place: where the author measured (never a recommendation, D3). Closed, a chip that
   * names it; open, the same where card the ice and the sightings use, so the instrument takes the
   * click — a sector on the ring, a point on the water — for this reading alone.
   */
  const placeOf = (
    key: string,
    reading: ThicknessReadingInput,
    onChange: (where: Where | undefined) => void,
  ) => {
    const newSpot = key === addingKey && addingSpot && adding === null;
    const question = thicknessWhereQuestion(
      from,
      reading,
      newSpot ||
        (key === addingKey && !addingMeasures) ||
        sheet.typedThickness?.[key]?.mode === 'spot',
    );
    return openKey === key ? (
      <WhereCards
        cards={[
          {
            id: `thickness:${key}`,
            label: newSpot ? 'New spot' : readingLabel(reading, units),
            question,
            where: reading.where,
            measures: true,
            onChange,
          },
        ]}
        body={body}
        open
        onClose={() => setWhereFor(null)}
        activeId={`thickness:${key}`}
        onActivate={() => {}}
        elsewhere={answersElsewhere(sheet, ['thickness'], body, units)}
      />
    ) : (
      <div className="flex flex-wrap items-center gap-2">
        <SubLabel>{question}</SubLabel>
        <SheetChip
          compact
          label={placeLabel(reading.where, bayNames, axis)}
          {...(reading.where ? { tier: 'solid' as const } : {})}
          onClick={() => setWhereFor(key)}
        />
      </div>
    );
  };

  return (
    <SheetPanel
      label="Thickness"
      summary={sectionSummary(sheet, 'thickness', timeZone, units, axis)}
      collapsed={sheet.collapsed.thickness}
      onToggle={() =>
        dispatch({
          type: 'setCollapsed',
          section: 'thickness',
          collapsed: !sheet.collapsed.thickness,
        })
      }
      gap={gaps.has('thickness')}
      // Not while it's open: they may be half way through typing it.
      unfinished={
        sheet.collapsed.thickness && thicknessHolds(sheet) !== null ? UNREAD_FOLDED : undefined
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {THICKNESS_BANDS.map((b) => (
          <SheetChip
            key={b}
            label={THICKNESS_BAND_LABELS[units][b]}
            {...(band === b ? { tier: 'solid' as const } : {})}
            onClick={() => pickBand(b)}
          />
        ))}
        <SheetChip
          label="Didn't check"
          {...(band === null && precise.length === 0 && addingKey === null && sheet.didntCheck
            ? { tier: 'solid' as const }
            : {})}
          onClick={() => {
            // A blank editor goes with it: nothing was said in it. One with a place was about to say something.
            if (adding === null && !addingUnsaid) closeAdding();
            dispatch({ type: 'selectThicknessBand', band: null, didntCheck: true });
          }}
        />
      </div>
      {/* With an editor open too: coming and going with its first digit, it moved the row being pressed. Not for
          one that's kept back while they weren't out on the ice. */}
      {band !== null || precise.some((c) => saidFrom(from, c.value)) || addingOpen ? (
        <div className="flex flex-wrap items-center gap-2">
          {sheetScopeChoices(sheet).map((s) => (
            <SheetChip
              key={s}
              compact
              label={THICKNESS_SCOPE_LABELS[s]}
              {...(scope === s ? { tier: 'solid' as const } : {})}
              onClick={() =>
                dispatch({
                  type: 'sayThicknessScope',
                  ...(scope === s ? {} : { scope: s }),
                  ...(addingKey !== null ? { card: addingKey } : {}),
                })
              }
            />
          ))}
        </div>
      ) : null}
      {band !== null ? (
        <HeldChips
          held={bandHeld}
          theirs={heldTheirs(from)}
          choices={heldChoices(from, { supportable: bandHeld })}
          onChange={(held) =>
            dispatch({
              type: 'setHeld',
              key: thicknessBandKey(band),
              ...(held !== undefined ? { held } : {}),
            })
          }
        />
      ) : null}
      {band !== null ? <SheetHint>{THICKNESS_BAND_HINT}</SheetHint> : null}

      {precise.map((chip) => {
        if (chip.key === addingKey) return null; // drawn below, as the editor that is typing it
        if (!saidFrom(from, chip.value)) return null;
        const r = chip.value;
        return (
          <div
            key={chip.key}
            // Where *Post* goes when this is what it can't take (`firstGap`).
            {...(readingFigure(r) === null ? { 'data-to-fix': '' } : {})}
            {...(onlyPlaced(r) ? { 'data-unsaid': '' } : {})}
            className="flex flex-col gap-2 rounded-[2px] border border-border bg-background p-2.5"
          >
            <ReadingEditor
              key={units}
              from={from}
              reading={r}
              typed={sheet.typedThickness?.[chip.key]}
              onTyped={(typed) => keepTyped(chip.key, typed)}
              onChange={(next) =>
                dispatch({ type: 'select', field: 'thickness', key: chip.key, value: next })
              }
              onRemove={() => {
                dispatch({ type: 'removeReading', key: chip.key });
                afterRemoval();
              }}
            />
            {placeOf(chip.key, r, (where) => setWhere(chip.key, where))}
          </div>
        );
      })}

      {addingKey !== null && addingOpen ? (
        <div
          ref={addingRef}
          data-slot="reading-new"
          {...(addingUnsaid ? { 'data-unsaid': '' } : {})}
          className="relative flex scroll-my-(--space-3) flex-col gap-2 rounded-[2px] border border-border bg-background p-2.5"
        >
          <span
            ref={addingTop}
            aria-hidden
            className="absolute top-0 left-0 h-px w-px scroll-my-(--space-3)"
          />
          <ReadingEditor
            key={`${addingKey}:${addingSpot ? 'spot' : 'figure'}:${units}`}
            // The stored chip once there is one, so a `where` set beside it rides the next keystroke;
            // before the first digit, the where waits here and rides the first one.
            from={from}
            reading={freshReading}
            spot={addingSpot}
            typed={sheet.typedThickness?.[addingKey]}
            onTyped={(typed) =>
              keepTyped(
                addingKey,
                typed && {
                  ...typed,
                  ...(freshReading.where !== undefined ? { where: freshReading.where } : {}),
                },
              )
            }
            onChange={(next) =>
              dispatch({ type: 'select', field: 'thickness', key: addingKey, value: next })
            }
            onEmpty={() => {
              if (!adding) return;
              setPendingWhere(adding.value.where);
              dispatch({ type: 'deselect', field: 'thickness', key: addingKey });
            }}
            onRemove={() => {
              closeAdding();
              afterRemoval();
            }}
            onAsks={setAsks}
            fresh
          />
          {placeOf(addingKey, freshReading, (where) => {
            if (adding) setWhere(addingKey, where);
            else {
              setPendingWhere(where);
              const { where: _was, ...typed } = sheet.typedThickness?.[addingKey] ?? {
                ...(asks ?? { mode: addingSpot ? 'spot' : 'single', method: freshReading.method }),
                ...NOTHING_TYPED,
                units,
              };
              // A place is the start of an answer, so it's kept with the sheet like what's typed.
              if (where !== undefined) keepTyped(addingKey, { ...typed, where });
              else keepTyped(addingKey, holdsSomething(typed) ? typed : undefined);
            }
          })}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={addRef}
          size="sm"
          variant="ghost"
          className="in-data-phone:h-10"
          onClick={() => add(false)}
        >
          + A measurement
        </Button>
        {addSpotWords(from) !== null ? (
          <Button
            size="sm"
            variant="ghost"
            className="in-data-phone:h-10"
            data-attr="sheet-add-spot"
            onClick={() => add(true)}
          >
            {addSpotWords(from)}
          </Button>
        ) : null}
      </div>
      <div aria-live="polite" className="empty:hidden">
        {firstThis ? (
          <SheetHint>{addingUnread ? FIRST_THIS_ONE : FINISH_THIS_ONE}</SheetHint>
        ) : null}
      </div>
      <ThinIceQuestions sheet={sheet} dispatch={dispatch} />
    </SheetPanel>
  );
}

export const SPOT_PLACE_HINT = 'Say where it was too, so people know which spot you mean.';
/** A spot marked by whether it held, with no figure: the editor's own kind. */
export const SPOT_MODE = 'No number';
/** Said when they ask for another while the open one has something in it nobody can read. */
export const FIRST_THIS_ONE = 'Fix or clear the one above first, then you can add another.';

/** Said then while the open one has its place and nothing else. */
export const FINISH_THIS_ONE = 'Finish or remove the one above first, then you can add another.';

/** How an editor is asking: what goes with the boxes, whether or not anything is in them. */
type Asks = Pick<TypedThickness, 'mode' | 'method'>;
/** Is that for a thickness they measured themselves? */
const measuresBy = ({ mode, method }: Asks) =>
  mode === 'poke' || (mode !== 'spot' && method !== 'told');

const NOTHING_TYPED = { value: '', min: '', max: '', pokes: '' };
/** Text nobody could read, or a number out of sight: what the boxes are kept for with no place. */
const holdsSomething = (typed: TypedThickness) =>
  thicknessBoxesUnread(typed.mode, typed, typed.units) || thicknessWaiting(typed);

/** What goes with a reading that's removed, each thing only where there is one. */
export function readingGoes(
  reading: ThicknessReadingInput,
  typed: boolean,
  units: Units = 'us',
): string | null {
  const { supportable, ...rest } = reading;
  const figure = readingFigure(rest, units);
  const goes = [
    ...(figure !== null ? [figure] : []),
    ...(typed ? [figure === null ? 'what you typed' : 'the rest of what you typed'] : []),
    ...(supportable === undefined ? [] : [supportable ? 'that it held' : 'that it didn’t hold']),
    ...(reading.where !== undefined ? ['where it was'] : []),
  ];
  return goes.length === 0 ? null : `This goes: ${list.format(goes)}.`;
}
const list = new Intl.ListFormat('en-US');

/** The closed chip: what was picked, in words, or the way to pick it. */
function placeLabel(
  where: Where | undefined,
  bayNames: Readonly<Record<string, string>>,
  axis: LakeAxis,
): string {
  if (where === undefined) return 'Choose on the lake';
  const words = describeWhere(where, bayNames, axis);
  if (words) return `${words[0]?.toUpperCase()}${words.slice(1)}`;
  return where.point ? 'A point on the lake' : 'Somewhere on the lake';
}

const MODE_LABELS: Record<ThicknessMode, string> = {
  single: 'A number',
  range: 'A range',
  poke: 'Pokes',
  spot: SPOT_MODE,
};

const MODES: readonly ThicknessMode[] = ['single', 'range', 'poke', 'spot'];

function modeOf(r: ThicknessReadingInput): ThicknessMode {
  if (r.method === 'poke') return 'poke';
  if (onlyHeld(r)) return 'spot';
  if (r.valueCm !== undefined || (r.minCm === undefined && r.maxCm === undefined)) return 'single';
  return 'range';
}

/**
 * One reading, as the skater enters it: in their own units (a number or a range, either end optional — a lower
 * bound is "at least"), the method, a poke count, the word. The one box takes a range as well, typed
 * as people type it (`3-4`, `4+`), and it's stored as the two boxes would store it. Emits a whole reading on every change
 * so the chip's value is always what is on screen; a fresh editor emits once it has anything, and
 * takes it back (`onEmpty`) when the last of it is cleared.
 *
 * *Held me* or *Didn't hold me* with no figure is a reading of its own (D502), an estimate until a
 * number is typed beside it: a spot that didn't hold is never lost for want of a figure.
 */
function ReadingEditor({
  from,
  reading,
  typed,
  onTyped,
  onChange,
  onEmpty,
  onAsks,
  onRemove,
  fresh = false,
  spot = false,
}: {
  /** How they say they saw it. */
  from: ObservedFrom | undefined;
  reading: ThicknessReadingInput;
  /** The boxes as a draft left them, where the reading alone doesn't say: they open on that. */
  typed: TypedThickness | undefined;
  /** What's in the boxes, while one can't be read or waits; `undefined` once the reading says it all. */
  onTyped: (typed: TypedThickness | undefined) => void;
  onChange: (next: ThicknessReadingInput) => void;
  /** A fresh reading with nothing left in it. */
  onEmpty?: () => void;
  /** How it's asking, as it opens and each time that changes. */
  onAsks?: (asks: Asks) => void;
  onRemove: () => void;
  fresh?: boolean;
  /** Open as a spot with no figure. */
  spot?: boolean;
}) {
  const units = useUnits();
  // A draft from before its author changed their units, or from their other device, asks in these now.
  const [kept] = useState(() => typed && thicknessBoxesIn(typed, typed.units ?? 'us', units));
  const [mode, setMode] = useState<ThicknessMode>(typed?.mode ?? (spot ? 'spot' : modeOf(reading)));
  // A spot's *estimated* is only how it is stored: a number typed for it later starts as measured,
  // as any other does. Never *poke*, which is a way of entering it and not one of the three: this is what the number is, and
  // it stays what it was while *Pokes* is open. The number a poke test comes with is a guess.
  const [method, setMethod] = useState<Exclude<ThicknessMethod, 'poke'>>(() => {
    const was =
      typed?.method ??
      (reading.method !== 'told' && (spot || onlyHeld(reading)) ? 'measured' : reading.method);
    return was !== 'poke'
      ? was
      : (kept?.value ?? thicknessBoxText(reading, units))
        ? 'estimated'
        : 'measured';
  });
  // The guess beside a poke count has one box whatever it is; a range elsewhere opens in its two.
  const [value, setValue] = useState(
    kept?.value ?? (modeOf(reading) === 'range' ? '' : thicknessBoxText(reading, units)),
  );
  const [min, setMin] = useState(kept?.min ?? thicknessEndTexts(reading, units).min);
  const [max, setMax] = useState(kept?.max ?? thicknessEndTexts(reading, units).max);
  const [pokes, setPokes] = useState(
    typed?.pokes ?? (reading.pokeCount === undefined ? '' : String(reading.pokeCount)),
  );
  const [supportable, setSupportable] = useState(reading.supportable);

  useEffect(() => onAsks?.({ mode, method }), [mode, method, onAsks]);

  // What the boxes opened on, exactly: a change to the rest of the reading must not round it.
  const [opened] = useState(reading);
  const countIn = (typed: string) =>
    typed.trim() === '' || !Number.isFinite(Number(typed)) ? undefined : Number(typed);
  const build = (
    over: Partial<{
      mode: ThicknessMode;
      method: Exclude<ThicknessMethod, 'poke'>;
      value: string;
      min: string;
      max: string;
      pokes: string;
      supportable: boolean | undefined;
    }>,
  ) => {
    // Half a word typed may change nothing on the sheet, and a *Post* waiting to go out by itself still
    // has to know the author is writing again: it would go without this reading.
    disarmResend();
    const m = over.mode ?? mode;
    const number = over.method ?? method;
    const meth = m === 'poke' ? 'poke' : number;
    const boxes = { value: over.value ?? value, min: over.min ?? min, max: over.max ?? max };
    const unread = thicknessBoxesUnread(m, boxes, units);
    const count = countIn(over.pokes ?? pokes);
    const word = 'supportable' in over ? over.supportable : supportable;
    const figure = unread ? undefined : thicknessInBoxes(m, boxes, units, opened);
    const hasFigure =
      m !== 'spot' && (figure !== undefined || (meth === 'poke' && count !== undefined));
    // After the reading, which a fresh one's text takes the chip off.
    const typedNow = { mode: m, method: number, ...boxes, pokes: over.pokes ?? pokes, units };
    if (fresh && !hasFigure && word === undefined) {
      onEmpty?.();
      // Its place alone is kept too: it has still to say what was there (D748).
      return onTyped(
        holdsSomething(typedNow) || reading.where !== undefined ? typedNow : undefined,
      );
    }
    const next: ThicknessReadingInput = {
      method: hasFigure || word === undefined || meth === 'told' ? meth : 'estimated',
      ...figure,
      ...(meth === 'poke' && count !== undefined ? { pokeCount: Math.round(count) } : {}),
      ...(word !== undefined ? { supportable: word } : {}),
      // What the reading carries that these fields don't edit.
      ...(reading.where !== undefined ? { where: reading.where } : {}),
      ...(reading.coord !== undefined ? { coord: reading.coord } : {}),
      ...(reading.note !== undefined ? { note: reading.note } : {}),
    };
    onChange(next);
    onTyped(holdsSomething(typedNow) ? typedNow : undefined);
  };
  /** The other way of entering it, taking what's typed along. A spot has no box, so nothing to take. */
  const moveTo = (m: ThicknessMode) => {
    setMode(m);
    if (mode === 'spot') return build({ mode: m });
    const boxes = carryThicknessBoxes({ value, min, max }, mode === 'range' ? 'two' : 'one', units);
    setValue(boxes.value);
    setMin(boxes.min);
    setMax(boxes.max);
    build({ mode: m, ...boxes });
  };

  const saidBy = mode === 'poke' ? 'poke' : method;
  const waits = thicknessWaitingWords({ mode, method, value, min, max, pokes, units });
  // As *Remove track* does: it asks first, unless there's nothing in it to lose.
  const container = useSheetContainer();
  const [asking, setAsking] = useState(false);
  const goes = readingGoes(reading, typed !== undefined && holdsSomething(typed), units);

  return (
    <div data-slot="reading" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {MODES.filter((m) => m !== 'spot' || mode === m || addSpotWords(from) !== null).map((m) => (
          <SheetChip
            key={m}
            compact
            label={MODE_LABELS[m]}
            {...(mode === m ? { tier: 'solid' as const } : {})}
            onClick={() => moveTo(m)}
          />
        ))}
        <span className="flex-1" />
        <Button
          size="xs"
          variant="ghost"
          className="in-data-phone:h-9"
          onClick={() => (goes === null ? onRemove() : setAsking(true))}
        >
          Remove
        </Button>
        <LeaveQuestion
          open={asking}
          title="Remove this reading?"
          leave="Remove reading"
          keep="Keep it"
          container={container}
          onKeep={() => setAsking(false)}
          onLeave={() => {
            setAsking(false);
            onRemove();
          }}
        >
          <p className="m-0 text-row text-fg1">{goes}</p>
        </LeaveQuestion>
      </div>
      {mode === 'single' ? (
        <ThicknessInput
          className="max-w-40"
          placeholder={THICKNESS_BOX_UNIT[units].name}
          label={`Thickness in ${THICKNESS_BOX_UNIT[units].name}`}
          value={value}
          ranges
          onChange={(next) => {
            setValue(next);
            build({ value: next });
          }}
        />
      ) : mode === 'range' ? (
        <RangeInputs
          min={min}
          max={max}
          onChange={(ends) => {
            setValue('');
            setMin(ends.min);
            setMax(ends.max);
            build(ends);
          }}
        />
      ) : mode === 'poke' ? (
        <div className="flex max-w-96 items-start gap-2">
          <Input
            className={cn(TOUCH_FIELD, 'flex-1')}
            inputMode="numeric"
            placeholder="pokes to go through"
            aria-label="Pokes to go through"
            value={pokes}
            onChange={(e) => {
              setPokes(e.target.value);
              build({ pokes: e.target.value });
            }}
          />
          <ThicknessInput
            placeholder={`your guess, ${THICKNESS_BOX_UNIT[units].short}`}
            label={`Your guess, in ${THICKNESS_BOX_UNIT[units].name}`}
            value={value}
            ranges
            onChange={(next) => {
              setValue(next);
              // Typed as a guess, so it's one wherever it goes from here.
              setMethod('estimated');
              build({ value: next, method: 'estimated' });
            }}
          />
        </div>
      ) : null}
      {waits !== null ? <SheetHint>{waits}</SheetHint> : null}
      {mode === 'single' || mode === 'range' ? (
        <div className="flex flex-wrap gap-1.5">
          {(['measured', 'estimated', 'told'] as const).map((m) => (
            <SheetChip
              key={m}
              compact
              label={THICKNESS_METHOD_LABELS[m]}
              {...(method === m ? { tier: 'solid' as const } : {})}
              onClick={() => {
                setMethod(m);
                build({ method: m });
              }}
            />
          ))}
        </div>
      ) : mode === 'spot' ? (
        // No figure, so nothing to have measured: only whether it was theirs.
        <div className="flex">
          <SheetChip
            compact
            label={THICKNESS_METHOD_LABELS.told}
            {...(method === 'told' ? { tier: 'solid' as const } : {})}
            onClick={() => {
              const next = method === 'told' ? 'measured' : 'told';
              setMethod(next);
              build({ method: next });
            }}
          />
        </div>
      ) : null}
      <HeldChips
        held={supportable}
        theirs={heldTheirs(from, saidBy)}
        choices={heldChoices(from, { supportable, method: saidBy })}
        required={mode === 'spot' && heldStays(from, { method: saidBy })}
        onChange={(next) => {
          setSupportable(next);
          build({ supportable: next });
        }}
      />
      {mode !== 'spot' ? (
        // What's typed in it says for itself that it waits.
        onlyPlaced(reading) &&
        waits === null &&
        !thicknessBoxesUnread(mode, { value, min, max }, units) ? (
          <p className="m-0 text-assist leading-body text-warn [text-wrap:pretty]">
            {MEASUREMENT_UNSAID_WORDS}
          </p>
        ) : null
      ) : reading.where === undefined ? (
        <SheetHint>{SPOT_PLACE_HINT}</SheetHint>
      ) : supportable === undefined ? (
        <p className="m-0 text-assist leading-body text-warn [text-wrap:pretty]">
          {spotUnsaidWords(from, saidBy)}
        </p>
      ) : null}
    </div>
  );
}

/** What *Post* says while one of the boxes holds something unread, or a range that runs backward. */
export const UNREAD_THICKNESS_POST =
  'One of your thicknesses needs another look. Fix it or clear it, then try again.';

/** What holds *Post* in this sheet's thickness, as it's said; `null` for nothing. */
export const thicknessHolds = (sheet: ReportSheetState): string | null =>
  hasUnreadThickness(sheet)
    ? UNREAD_THICKNESS_POST
    : placedUnsaid(sheet) !== null
      ? PLACED_UNSAID_POST
      : null;

/** The folded section's line while something in it holds *Post*. */
const UNREAD_FOLDED = 'One to fix';

/** The first thickness box in there holding something that isn't a thickness, to go back to. */
export function unreadThickness(within: ParentNode | null): HTMLInputElement | null {
  return within?.querySelector<HTMLInputElement>('[data-unread-thickness]') ?? null;
}

/** Where *Post* goes when it's held here: that box, or the answer a reading with only its place still needs. */
export function toFinish(within: ParentNode | null): HTMLElement | null {
  const unread = unreadThickness(within);
  if (unread !== null) return unread;
  const card =
    within instanceof Element && within.matches('[data-unsaid]')
      ? within
      : within?.querySelector('[data-unsaid]');
  // The reading's own, never the place's under it: that one has been given.
  const reading = card?.querySelector('[data-slot="reading"]');
  return (
    reading?.querySelector<HTMLElement>('input, [data-slot="held"] button') ??
    reading?.querySelector<HTMLElement>('button') ??
    null
  );
}

/**
 * A range's two ends. One that runs backward is said to, once they've left either box: nobody can say
 * which end is the slip, so it's the pair's.
 */
function RangeInputs({
  min,
  max,
  onChange,
}: {
  min: string;
  max: string;
  onChange: (ends: { min: string; max: string }) => void;
}) {
  const id = useId();
  const units = useUnits();
  const backward = rangeBackward({ min, max }, units);
  // As a box's own: one that was here before the boxes were has been left once.
  const [left, setLeft] = useState(backward);
  const told = backward && left;
  const change = (ends: { min: string; max: string }) => {
    // Fine until this keystroke: they're typing it now.
    if (!backward) setLeft(false);
    onChange(ends);
  };
  return (
    <div className="flex flex-col gap-1.5">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears its boxes being left. */}
      <div className="flex max-w-80 items-start gap-2" onBlur={() => setLeft(true)}>
        <ThicknessInput
          placeholder={`at least, ${THICKNESS_BOX_UNIT[units].short}`}
          label={`At least, in ${THICKNESS_BOX_UNIT[units].name}`}
          value={min}
          held={backward}
          {...(told ? { saidBy: id } : {})}
          onChange={(next) => change({ min: next, max })}
        />
        <span className="flex h-10 items-center text-foreground-muted">–</span>
        <ThicknessInput
          placeholder={`at most, ${THICKNESS_BOX_UNIT[units].short}`}
          label={`At most, in ${THICKNESS_BOX_UNIT[units].name}`}
          value={max}
          held={backward}
          {...(told ? { saidBy: id } : {})}
          onChange={(next) => change({ min, max: next })}
        />
      </div>
      <div id={id} role="status" className="empty:hidden">
        {told ? (
          <p className="m-0 text-assist leading-body text-warn [text-wrap:pretty]">
            {RANGE_BACKWARD}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A box for a thickness, in the unit it asks for. A fraction is as good as a decimal, and what it was taken to mean is said under
 * it; text that is no thickness is said to be none, there, once they've left the box or pressed
 * *Post*, and never while they are half way through `3 1/2`.
 */
function ThicknessInput({
  label,
  placeholder,
  value,
  onChange,
  className,
  ranges = false,
  held = false,
  saidBy,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (next: string) => void;
  className?: string;
  /** The one box for the figure, so a range or a floor may be typed in it. */
  ranges?: boolean;
  /** Its number is fine and the range it's an end of isn't: that holds the *Post* too. */
  held?: boolean;
  /** Where that's said, once it is. */
  saidBy?: string;
}) {
  const id = useId();
  const units = useUnits();
  const { unread, says } = thicknessTyped(value, ranges, units);
  const unit = thicknessUnitBeside(value, units);
  // Text that was here before the box was, from a draft or the other way of entering it, was left once.
  const [left, setLeft] = useState(unread);
  const told = unread && left;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className={cn('relative', className)}>
        <Input
          inputMode="decimal"
          autoComplete="off"
          className={cn(TOUCH_FIELD, unit !== null && 'pr-10')}
          placeholder={placeholder}
          aria-label={label}
          value={value}
          {...(unread || held ? { 'data-unread-thickness': '' } : {})}
          {...(told || saidBy !== undefined
            ? { 'aria-invalid': true, 'aria-describedby': saidBy ?? id }
            : {})}
          onChange={(e) => {
            if (!thicknessTyped(e.target.value, ranges, units).unread) setLeft(false);
            onChange(e.target.value);
          }}
          onBlur={() => setLeft(true)}
        />
        {unit !== null ? (
          // The box's own name says it to a screen reader.
          <span
            aria-hidden="true"
            data-slot="thickness-unit"
            className={cn(
              'pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-fg3',
              TOUCH_FIELD,
            )}
          >
            {unit}
          </span>
        ) : null}
      </div>
      <div id={id} role="status" className="empty:hidden">
        {told ? (
          <p className="m-0 text-assist leading-body text-warn [text-wrap:pretty]">{says}</p>
        ) : !unread && says !== null ? (
          <SheetHint>{says}</SheetHint>
        ) : null}
      </div>
    </div>
  );
}
