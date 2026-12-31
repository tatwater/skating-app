import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCESS_CONDITION_REASONS,
  ACCESS_LINE_MAX_CHARS,
  ACCESS_REASON_LABELS,
  type AccessConditionReason,
  type LatLng,
  putInsByDistance,
  roomLeft,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_NOTE,
  sectionSummary,
  selectedValues,
  showPutInExplainer,
} from '@skating/core';
import { useQuery } from 'convex/react';
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CheckboxRow } from '@/components/kit/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { Textarea } from '@/components/ui/textarea';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { cn } from '@/lib/utils';
import { AccessFoundList } from '../AccessFoundList';
import { accessFound } from '../accessFound';
import { useConsoleMode } from './ConsoleMode';
import { MapButton } from './MapButton';
import { SheetChip } from './SheetChip';
import { QuestionBlock, SheetHint, SheetPanel, SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { TOUCH_FIELD } from './sheetLayout';
import { pinWords } from './spotWords';
import type { SheetAccessPoint } from './useSheetBody';

/** How many known launches the chip row names before the rest are "on the map" only. */
const NAMED_PUT_INS = 4;

/**
 * *Access* (A10 §7 / D197, D198): the put-in and the lot, then what the skater found there.
 *
 * The picker is the lake itself — the instrument in the center column, put into **put-in mode**
 * while the question block here is open (A10-6 / D206): the known launches light up on the
 * silhouette, a click on a dot chooses it, and *Somewhere else* takes a click on the shore as a
 * coarse point (the report's `point`, with no `putInId`), which is also how a launch the corpus
 * lacks gets proposed: every such point is a candidate for the moderator. The nearest launches are
 * chips beside it, so a keyboard answers the same question.
 *
 * Every chip that names a pin — a launch, a lot, the shore spot — lights it on the instrument while
 * it is hovered or focused (`PinChip`): the pin bracketed and named, the rest stepped back. Lots are
 * often all just "Parking", so chips named alike say where each one is too (`pinWords`).
 *
 * Then the conditions — a plank, a muddy launch, an icy lot — as chips against the chosen put-in or
 * lot, riding A06d's decaying, corroborated alerts with this Report as provenance (D197), and a
 * one-line note. Never blockers: the chips here say what to bring, not that the launch is closed.
 * The lot itself goes on the report either way: nobody has to say it was clear for it to be kept.
 *
 * **On a phone** there is no lake beside the questions: *Choose on the map* opens it over the sheet
 * (`PlacingFrame`).
 *
 * *Use my location* is not here and should not be: this is a desk, and a browser's fix would place
 * the put-in wherever the author is sitting. The lake is the picker on web.
 */
export function AccessPanel({
  report,
  body,
  dispatch,
  gaps,
  editing,
  accessKept = false,
  timeZone,
}: SectionProps) {
  const sheet = report.sheet;
  const { putInId, parkingAreaId, point } = sheet.scalars;
  const [asking, setAsking] = useState(false);
  const [placing, setPlacing] = useState(false);
  const { setMode, disarm, instrument } = useConsoleMode();
  // A folded section's chips stay mounted (its effects are the sheet's), but point at nothing.
  const pointable = instrument && !sheet.collapsed.access;

  const from = point ?? body?.frame?.origin;
  const nearest = useMemo(
    () => (body && from ? putInsByDistance(body.putIns, from) : (body?.putIns ?? [])),
    [body, from],
  );
  const choosePutIn = (id: string | undefined) => {
    if (id === undefined) {
      // Un-choosing the launch un-places the pin with it: the point *was* the launch's coordinate,
      // and left behind it would read as *Somewhere else · set* and post as a nameless proposal for
      // a launch the corpus already has.
      const chosen = body?.putIns.find((p) => p.id === putInId)?.coord;
      const atLaunch =
        point !== undefined &&
        chosen !== undefined &&
        point.lat === chosen.lat &&
        point.lng === chosen.lng;
      dispatch({ type: 'setScalar', key: 'putInId', value: undefined });
      if (atLaunch) dispatch({ type: 'setScalar', key: 'point', value: undefined });
      return;
    }
    dispatch({ type: 'setScalar', key: 'putInId', value: id });
    dispatch({
      type: 'setScalar',
      key: 'point',
      value: body?.putIns.find((p) => p.id === id)?.coord,
    });
    setPlacing(false);
  };
  const chooseLot = (id: string | undefined) =>
    dispatch({ type: 'setScalar', key: 'parkingAreaId', value: id });
  /** Somewhere on the shore the lake's launches don't name. */
  const chooseShore = (coord: LatLng) => {
    dispatch({ type: 'setScalar', key: 'putInId', value: undefined });
    dispatch({ type: 'setScalar', key: 'point', value: coord });
    setPlacing(false);
  };
  const clearPutIn = () => {
    dispatch({ type: 'setScalar', key: 'putInId', value: undefined });
    dispatch({ type: 'setScalar', key: 'point', value: undefined });
  };

  // A phone opens the lake over the sheet for the one question, and the answer there is the chips'.
  const askOnMap = () =>
    setMode({
      kind: 'putIn',
      ...(putInId !== undefined
        ? { placed: { pinId: putInId } }
        : point !== undefined
          ? { placed: { coord: point } }
          : {}),
      onPickPin: (id) => handlers.current.choosePutIn(id),
      onPickShore: (coord) => handlers.current.chooseShore(coord),
      onClear: () => handlers.current.clearPutIn(),
    });
  const askLotOnMap = () =>
    setMode({
      kind: 'lot',
      ...(parkingAreaId !== undefined ? { placed: { pinId: parkingAreaId } } : {}),
      onPickPin: (id) => handlers.current.chooseLot(id),
      onClear: () => handlers.current.chooseLot(undefined),
    });

  // The instrument takes the click while the question is open: a launch chooses it, the shore is
  // *somewhere else*. The handlers close over this render's sheet, so they ride a ref the mode
  // reads through; the mode itself is armed once, when the question opens, and disarmed with it.
  const handlers = useRef({ choosePutIn, chooseLot, chooseShore, clearPutIn });
  handlers.current = { choosePutIn, chooseLot, chooseShore, clearPutIn };
  useEffect(() => {
    // No map beside the sheet on a phone (row 9): opening the question doesn't open one over it.
    if (!asking || !instrument) return;
    setMode({
      kind: 'putIn',
      onPickPin: (id, kind) =>
        kind === 'putIn' ? handlers.current.choosePutIn(id) : handlers.current.chooseLot(id),
      onPickShore: (coord) => handlers.current.chooseShore(coord),
      onExit: () => setAsking(false),
    });
    return () => disarm('putIn');
  }, [asking, instrument, setMode, disarm]);
  // Without the map in view, every launch is named: the one you want may be past the nearest few.
  const named = instrument ? nearest.slice(0, NAMED_PUT_INS) : nearest;
  const elsewhereSet = putInId === undefined && point !== undefined;

  // An edit that couldn't read what was filed leaves it alone: it shows it, or the author would take
  // it for lost.
  const readOnly = editing && accessKept;
  const filed = useQuery(
    api.accessAlerts.forReport,
    useSignedInArgs(readOnly ? { reportId: report.id as Id<'reports'> } : 'skip'),
  );
  const filedFound = filed ? accessFound(filed) : [];
  const conditions = selectedValues(sheet, 'accessConditions');
  const target = putInId !== undefined || parkingAreaId !== undefined;
  // Two of the same name each say where they are, beside the map as well: three chips that all say
  // "Parking" are one question asked three times until each is pointed at.
  const pinLabel = (pin: SheetAccessPoint, among: readonly SheetAccessPoint[]) =>
    pinWords(pin, among, body);
  const chosenPin = body?.putIns.find((p) => p.id === putInId);
  const chosenName =
    putInId !== undefined
      ? chosenPin && pinLabel(chosenPin, body?.putIns ?? [])
      : point !== undefined
        ? 'Somewhere else'
        : undefined;

  const showPutIn = (
    <CheckboxRow
      label={
        <span
          className={cn(
            'w-fit leading-[1.1]',
            instrument && 'border-0 border-b border-dotted border-fg3 pb-px',
          )}
        >
          {SHOW_PUT_IN_LABEL}
        </span>
      }
      checked={sheet.scalars.showPutIn !== false}
      onCheckedChange={(checked) =>
        dispatch({ type: 'setScalar', key: 'showPutIn', value: checked })
      }
      data-attr="sheet-show-put-in"
    />
  );

  return (
    <SheetPanel
      label="Access"
      summary={
        sectionSummary(sheet, 'access', timeZone) || filedFound.map((f) => f.found).join(' · ')
      }
      collapsed={sheet.collapsed.access}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'access', collapsed: !sheet.collapsed.access })
      }
      gap={gaps.has('access')}
    >
      {asking ? (
        <QuestionBlock title="Where did you get on?" onDone={() => setAsking(false)}>
          <div className="flex flex-wrap gap-1.5">
            {named.map((p) => (
              <PinChip
                key={p.id}
                pinId={p.id}
                pointable={pointable}
                compact
                label={pinLabel(p, nearest)}
                {...(putInId === p.id ? { tier: 'solid' as const } : {})}
                onClick={() => choosePutIn(putInId === p.id ? undefined : p.id)}
              />
            ))}
            {instrument ? (
              <PinChip
                pinId={elsewhereSet ? 'point' : null}
                pointable={pointable}
                compact
                label={
                  elsewhereSet
                    ? 'Somewhere else · set'
                    : placing
                      ? 'Click the shore…'
                      : 'Somewhere else'
                }
                {...(elsewhereSet || placing ? { tier: 'solid' as const } : {})}
                onClick={() => {
                  if (elsewhereSet) {
                    dispatch({ type: 'setScalar', key: 'point', value: undefined });
                    setPlacing(false);
                  } else setPlacing((p) => !p);
                }}
              />
            ) : elsewhereSet ? (
              // On the map it can be seen, moved or cleared, so a stray tap here never drops it.
              <SheetChip compact label="Somewhere else · set" tier="solid" onClick={askOnMap} />
            ) : null}
          </div>
          {instrument ? null : (
            <MapButton data-attr="access-on-map" onClick={askOnMap}>
              Choose on the map
            </MapButton>
          )}
        </QuestionBlock>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <SubLabel>Where did you get on?</SubLabel>
          <SheetChip
            compact
            label={chosenName ?? (instrument ? 'Choose on the lake' : 'Choose a launch')}
            {...(chosenName !== undefined ? { tier: 'solid' as const } : {})}
            onClick={() => setAsking(true)}
          />
        </div>
      )}
      {body && body.parking.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <SubLabel>Where did you park?</SubLabel>
          <div className="flex flex-wrap gap-1.5">
            {body.parking.map((lot) => (
              <PinChip
                key={lot.id}
                pinId={lot.id}
                pointable={pointable}
                compact
                label={pinLabel(lot, body.parking)}
                {...(parkingAreaId === lot.id ? { tier: 'solid' as const } : {})}
                onClick={() => chooseLot(parkingAreaId === lot.id ? undefined : lot.id)}
              />
            ))}
          </div>
          {instrument || body.parking.length < 2 ? null : (
            <MapButton data-attr="parking-on-map" onClick={askLotOnMap}>
              Choose on the map
            </MapButton>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <SubLabel>What did you find there?</SubLabel>
        {readOnly ? (
          filed &&
          filedFound.length > 0 && (
            <>
              <AccessFoundList found={filedFound} notes={filed.notes} />
              <SheetHint>
                These went up when you posted. They move with the report’s day, and the rest stays
                as it is.
              </SheetHint>
            </>
          )
        ) : target ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {ACCESS_CONDITION_REASONS.map((reason) => {
                const selected = conditions.includes(reason);
                return (
                  <SheetChip
                    key={reason}
                    label={ACCESS_REASON_LABELS[reason]}
                    {...(selected ? { tier: 'solid' as const } : {})}
                    onClick={() =>
                      dispatch(
                        selected
                          ? { type: 'deselect', field: 'accessConditions', key: reason }
                          : {
                              type: 'select',
                              field: 'accessConditions',
                              key: reason,
                              value: reason as AccessConditionReason,
                            },
                      )
                    }
                  />
                );
              })}
            </div>
            {conditions.length > 0 ? (
              <NextSkaterLine
                value={sheet.scalars.accessNote ?? ''}
                onChange={(value) => dispatch({ type: 'setScalar', key: 'accessNote', value })}
              />
            ) : null}
            {editing ? (
              <SheetHint>What you change here changes on the lake’s page too.</SheetHint>
            ) : null}
          </>
        ) : (
          <SheetHint>
            {editing && conditions.length > 0
              ? `Nothing says where you got on or parked, so saving takes ${found(conditions)} off this report. Pick your put-in or lot to keep it.`
              : 'Pick your put-in or lot to say what you found there.'}
          </SheetHint>
        )}
      </div>

      {/* A checkbox, not a chip: a filled chip reads as primary and an empty one as secondary, never
        as on and off (founder, 2026-11-07). What it does is the tip on the whole row. */}
      {instrument ? (
        <Tooltip>
          <TooltipTrigger render={<div data-slot="show-put-in" className="flex w-fit" />}>
            {showPutIn}
          </TooltipTrigger>
          <TooltipContent>{showPutInExplainer(editing)}</TooltipContent>
        </Tooltip>
      ) : (
        // A finger has no hover, and a tap on the row is the checkbox's: here the words are printed.
        <div data-slot="show-put-in" className="flex flex-col gap-(--space-1)">
          {showPutIn}
          <SheetHint>{showPutInExplainer(editing)}</SheetHint>
        </div>
      )}
      {/* Printed on a desk too: a tip is easy to miss, and this is what off doesn't do. */}
      {sheet.scalars.showPutIn === false ? <SheetHint>{SHOW_PUT_IN_OFF_NOTE}</SheetHint> : null}
    </SheetPanel>
  );
}

/** The conditions they picked, in a sentence: "icy lot and plank needed". */
const found = (conditions: readonly AccessConditionReason[]) =>
  new Intl.ListFormat('en-US').format(
    conditions.map((reason) => ACCESS_REASON_LABELS[reason].toLowerCase()),
  );

/**
 * The line that goes with what they found. Nothing typed or pasted is ever cut: the room left is said as
 * it runs out, and past it the line stays whole, says by how much, and holds the *Post*.
 */
function NextSkaterLine({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  const room = roomLeft(value, ACCESS_LINE_MAX_CHARS);
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        rows={2}
        className={TOUCH_FIELD}
        placeholder="One line for the next skater — where the plank is, where to park"
        aria-label="A line about what you found at the launch"
        aria-describedby={id}
        value={value}
        {...(room?.over ? { 'aria-invalid': true, 'data-too-long': '' } : {})}
        onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))}
      />
      <p
        id={id}
        role="status"
        className={cn(
          'm-0 text-assist leading-body empty:hidden',
          room?.over ? 'text-warn' : 'text-fg2',
        )}
      >
        {room === null
          ? ''
          : room.over
            ? `${room.words}. It’s all still here, so shorten it where you like.`
            : room.words}
      </p>
    </div>
  );
}

/**
 * A chip naming a pin on the instrument (`pinId`, or `null` when it names none yet). While it is
 * hovered or focused the instrument lights that pin; it lets go when the pointer or focus leaves,
 * when it stops being `pointable` (the section folds, the window narrows to a phone, which has no
 * instrument to light), and when it unmounts (its question closes) — and it only ever clears its
 * own pin, never one a neighbor has since taken.
 */
function PinChip({
  pinId,
  pointable,
  ...chip
}: Omit<ComponentProps<typeof SheetChip>, 'onPoint'> & {
  pinId: string | null;
  pointable: boolean;
}) {
  const { setHighlightPinId } = useConsoleMode();
  const release = useCallback(() => {
    if (pinId !== null) setHighlightPinId((cur) => (cur === pinId ? null : cur));
  }, [pinId, setHighlightPinId]);
  useEffect(() => {
    if (!pointable) release();
    return release;
  }, [pointable, release]);
  return (
    <SheetChip
      {...chip}
      {...(pointable && pinId !== null
        ? { onPoint: (on: boolean) => (on ? setHighlightPinId(pinId) : release()) }
        : {})}
    />
  );
}
