import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCESS_FINDINGS_NEED_PLACE,
  ACCESS_LINE_MAX_CHARS,
  ACCESS_LINE_NEEDS_PLACE,
  ACCESS_REASON_LABELS,
  ACCESS_REPORT_CHOICES,
  type AccessReportChoice,
  GETTING_ON_NOTE_HINT,
  GETTING_ON_NOTE_KEPT_BACK,
  gettingOnNoteLeft,
  gotOnByHand,
  isUnlistedPutIn,
  type LatLng,
  launchesNotOfferedWords,
  ownLocation,
  roomLeft,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_LINE,
  SHOW_PUT_IN_OFF_NOTE,
  type SheetReport,
  sectionSummary,
  selectedValues,
  settleLine,
  showPutInExplainer,
  unlistedAt,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useId, useMemo, useRef, useState } from 'react';
import { CheckboxRow } from '@/components/kit/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { Textarea } from '@/components/ui/textarea';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { cn } from '@/lib/utils';
import { AccessFoundList } from '../AccessFoundList';
import { accessFound } from '../accessFound';
import { type ConsoleMode, useConsoleMode, useMapQuestion } from './ConsoleMode';
import { MapButton } from './MapButton';
import { PinChip } from './PinChip';
import { PinChoices } from './PinChoices';
import { putInPins } from './pinList';
import { SheetChip } from './SheetChip';
import { QuestionBlock, SheetHint, SheetPanel, SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { TOUCH_FIELD } from './sheetLayout';
import { nearestTo, useNearBay } from './useBayBehind';
import { useComesIntoView } from './useComesIntoView';

/**
 * *Access* (A10 §7 / D197, D198): the put-in and the lot, then what the skater found there.
 *
 * The picker is the lake itself — the instrument in the center column, put into **put-in mode**
 * while the question block here is open (A10-6 / D206): the known launches light up on the
 * silhouette, a click on a dot chooses it, and *Somewhere else* takes a click on the shore as a
 * coarse point (the report's `point`, with no `putInId`), which is also how a launch the corpus
 * lacks gets proposed: every such point is a candidate for the moderator. A handful of launches are
 * chips beside it, the likeliest first and the rest behind *More* (`PinChoices`), so a keyboard answers the
 * same question.
 *
 * Every chip that names a pin — a launch, a lot, the shore spot — lights it on the instrument while
 * it is hovered or focused (`PinChip`): the pin bracketed and named, the rest stepped back. Each has the
 * name everything else calls it by, told apart from the others (`launchNames`).
 *
 * Then the conditions — a plank, a muddy launch, an icy lot — as chips against the chosen put-in or
 * lot, riding A06d's decaying, corroborated alerts with this Report as provenance (D197), and a
 * one-line note, which is enough by itself when no chip fits (D620). A locked gate, a lot nobody plowed and
 * a full one are here too, and work as they do on the lake's page (D743); a closed road and a private launch
 * are still said there alone.
 *
 * A spot they placed by hand has no launch or lot to say any of that of, so there it's the line by itself,
 * kept on the report (D742). Some spots have a name already: what the lake's map marks from skaters' reports,
 * and a lot at the shore (D745). Choosing one places the spot, and no launch.
 *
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
  keptLine,
  timeZone,
}: SectionProps) {
  const sheet = settleLine(report.sheet);
  const { putInId, parkingAreaId, point } = sheet.scalars;
  const [asking, setAsking] = useState(false);
  const [placing, setPlacing] = useState(false);
  const { setMode, instrument } = useConsoleMode();
  // A folded section's chips stay mounted (its effects are the sheet's), but point at nothing.
  const pointable = instrument && !sheet.collapsed.access;

  // The bay's own first, when they came to the lake by one; else nearest what they've said; else as the lake
  // has them.
  const inBay = useNearBay(body);
  const gotOn = nearestTo(body, sheet.scalars, inBay);
  const byBay = nearestTo(body, {}, inBay);
  const putIns = putInPins(body);
  /** The named spot they're at, when where they got on is one the lake has no launch at. */
  const spot = putInId === undefined ? unlistedAt(body?.spots ?? [], point) : undefined;
  const choosePutIn = (id: string | undefined) => {
    if (id === undefined && putInId === undefined) {
      clearPutIn();
      return;
    }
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
    // One of those is a place and no launch of the lake's, so its id is nothing to put on a report.
    dispatch({
      type: 'setScalar',
      key: 'putInId',
      value: isUnlistedPutIn(id) ? undefined : id,
    });
    dispatch({
      type: 'setScalar',
      key: 'point',
      value: putIns.find((p) => p.id === id)?.coord,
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

  const chosenPutIn = putInId ?? spot?.id;
  // A phone opens the lake over the sheet for the one question, and the answer there is the chips'.
  const askOnMap = () =>
    setMode({
      kind: 'putIn',
      ...(chosenPutIn !== undefined
        ? { placed: { pinId: chosenPutIn } }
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
  // No map beside the sheet on a phone (row 9): opening the question doesn't open one over it.
  // Nor one a folded section asks, which nobody could see being answered.
  const asksMap = asking && pointable;
  const mapQuestion = useMemo<ConsoleMode | null>(
    () =>
      asksMap
        ? {
            kind: 'putIn',
            onPickPin: (id, kind) =>
              kind === 'putIn' ? handlers.current.choosePutIn(id) : handlers.current.chooseLot(id),
            onPickShore: (coord) => handlers.current.chooseShore(coord),
            onExit: () => setAsking(false),
          }
        : null,
    [asksMap],
  );
  const { elsewhere, take } = useMapQuestion(mapQuestion);
  // A click on the lake would answer the other one now, so this one stops asking for it.
  if (placing && elsewhere) setPlacing(false);
  // Asked near the foot of the column, all there was to see of the launches was the question's name.
  const question = useRef<HTMLDivElement>(null);
  const notYet = useComesIntoView(question, asking ? 'open' : null);
  // A big lake has more than the list and the map beside it hold.
  const notOffered = launchesNotOfferedWords(body?.leftOut);
  const elsewhereSet = chosenPutIn === undefined && point !== undefined;

  // An edit that couldn't read what was filed leaves it alone: it shows it, or the author would take
  // it for lost.
  const readOnly = editing && accessKept;
  const filed = useQuery(
    api.accessAlerts.forReport,
    useSignedInArgs(readOnly ? { reportId: report.id as Id<'reports'> } : 'skip'),
  );
  const filedFound = filed ? accessFound(filed, true) : [];
  const conditions = selectedValues(sheet, 'accessConditions');
  const line = Boolean(sheet.scalars.accessNote?.trim());
  const target = putInId !== undefined || parkingAreaId !== undefined;
  const byHand = gotOnByHand(sheet);
  const lineLeft = gettingOnNoteLeft(sheet, keptLine, { files: !readOnly, editing });
  const chosenPin = putIns.find((p) => p.id === chosenPutIn);
  const chosenName =
    chosenPutIn !== undefined
      ? chosenPin?.name
      : point !== undefined
        ? 'Somewhere else'
        : undefined;

  // Only where there's a place for it to be about. Off and in force it's always there, and stays once they've
  // turned it on again, or it would go from under the press that did.
  const wasOff = useRef(false);
  wasOff.current ||= sheet.scalars.showPutIn === false;
  const offersShowPutIn = wasOff.current || hasPlace(report);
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
        <QuestionBlock
          ref={question}
          onClickCapture={(e) => {
            take();
            notYet(e);
          }}
          title="Where did you get on?"
          onDone={() => setAsking(false)}
        >
          {instrument ? null : (
            <MapButton data-attr="access-on-map" onClick={askOnMap}>
              Choose on the map
            </MapButton>
          )}
          <PinChoices
            what="launch"
            pins={putIns}
            body={body}
            by={byBay ?? gotOn}
            says={byBay !== undefined}
            // The bay can come in after the launches do.
            resettle={spotKey(inBay)}
            chosenId={chosenPutIn}
            onChoose={choosePutIn}
            pointable={pointable}
          >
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
                // Solid is the answer in force, and while it waits for a click that's still another one's.
                {...(elsewhereSet ? { tier: 'solid' as const } : {})}
                emphasis={placing && !elsewhereSet}
                onClick={() => {
                  if (elsewhereSet) {
                    dispatch({ type: 'setScalar', key: 'point', value: undefined });
                    setPlacing(false);
                  } else setPlacing((p) => !p);
                }}
              />
            ) : (
              // The map is where a spot is placed, seen, moved or cleared, so a stray tap here never drops it.
              <SheetChip
                compact
                label={elsewhereSet ? 'Somewhere else · set' : 'Somewhere else'}
                {...(elsewhereSet ? { tier: 'solid' as const } : {})}
                onClick={askOnMap}
              />
            )}
          </PinChoices>
          {notOffered !== undefined ? <SheetHint>{notOffered}</SheetHint> : null}
        </QuestionBlock>
      ) : (
        <div className="flex flex-wrap items-baseline gap-1.5 [&>p]:mt-0">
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
          {instrument || body.parking.length < 2 ? null : (
            <MapButton data-attr="parking-on-map" onClick={askLotOnMap}>
              Choose on the map
            </MapButton>
          )}
          <PinChoices
            what="lot"
            pins={body.parking}
            body={body}
            by={gotOn}
            // Where they got on says which lots are likely. Settled again by that, and by nothing here.
            resettle={spotKey(gotOn?.near)}
            chosenId={parkingAreaId}
            onChoose={chooseLot}
            pointable={pointable}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <SubLabel>What did you find there?</SubLabel>
        {byHand ? <ByHand sheet={sheet} editing={editing} dispatch={dispatch} /> : null}
        {readOnly ? (
          <>
            {filed && filedFound.length > 0 ? (
              <>
                <AccessFoundList found={filedFound} notes={filed.notes} />
                <SheetHint>
                  These went up when you posted. They move with the report’s day, and the rest stays
                  as it is.
                </SheetHint>
              </>
            ) : null}
            {lineLeft !== null ? <SheetHint>{lineLeft}</SheetHint> : null}
          </>
        ) : byHand ? null : target ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {ACCESS_REPORT_CHOICES.map((reason) => {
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
                              value: reason,
                            },
                      )
                    }
                  />
                );
              })}
            </div>
            <AccessLine
              placeholder="One line for the next skater — where the plank is, where to park"
              label="A line about what you found at the launch"
              value={sheet.scalars.accessNote ?? ''}
              onChange={(value) => dispatch({ type: 'setScalar', key: 'accessNote', value })}
            />
            {editing ? (
              <SheetHint>What you change here changes on the lake’s page too.</SheetHint>
            ) : null}
          </>
        ) : (
          <SheetHint>
            {editing && (conditions.length > 0 || line)
              ? `Nothing says where you got on or parked, so saving takes ${conditions.length > 0 ? found(conditions) : 'the line you wrote'} off this report. Pick your put-in or lot to keep it.`
              : line
                ? ACCESS_LINE_NEEDS_PLACE
                : 'Pick your put-in or lot to say what you found there.'}
          </SheetHint>
        )}
        {!readOnly && lineLeft !== null ? <SheetHint>{lineLeft}</SheetHint> : null}
      </div>

      {/* A checkbox, not a chip: a filled chip reads as primary and an empty one as secondary, never
        as on and off (founder, 2026-11-07). What it does is the tip on the whole row. */}
      {!offersShowPutIn ? null : instrument ? (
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
      {/* The tip doesn't open again after a press on the switch. A phone has the whole of it printed above. */}
      {instrument && sheet.scalars.showPutIn === false ? (
        <SheetHint>{SHOW_PUT_IN_OFF_LINE}</SheetHint>
      ) : null}
      {/* Printed on a desk too: this is what off doesn't do. */}
      {sheet.scalars.showPutIn === false && !byHand ? (
        <SheetHint>{SHOW_PUT_IN_OFF_NOTE}</SheetHint>
      ) : null}
    </SheetPanel>
  );
}

/**
 * Whether anything on the report says where they were: a track, a put-in, a lot, a photo with a spot. One that's
 * up already may have a spot on it that the sheet isn't told of.
 */
const hasPlace = ({
  sheet,
  photos,
  keptPhotoIds,
  activityId,
  trackDraftId,
}: SheetReport): boolean =>
  activityId !== undefined ||
  trackDraftId !== undefined ||
  sheet.scalars.putInId !== undefined ||
  sheet.scalars.point !== undefined ||
  sheet.scalars.parkingAreaId !== undefined ||
  keptPhotoIds.length > 0 ||
  photos.some((photo) => photo.coord !== undefined || ownLocation(photo) !== undefined);

const spotKey = (at: LatLng | undefined) => (at === undefined ? '' : `${at.lat},${at.lng}`);

/** The conditions they picked, in a sentence: "icy lot and plank needed". */
const found = (conditions: readonly AccessReportChoice[]) =>
  new Intl.ListFormat('en-US').format(
    conditions.map((reason) => ACCESS_REASON_LABELS[reason].toLowerCase()),
  );

/**
 * What they'd say of a spot they placed themselves (D742). It holds no alert, since nothing stands there for
 * one to be about, so it's their own words, and the form says how far they go.
 */
function ByHand({
  sheet,
  editing,
  dispatch,
}: Pick<SectionProps, 'editing' | 'dispatch'> & { sheet: SectionProps['report']['sheet'] }) {
  const conditions = selectedValues(sheet, 'accessConditions');
  return (
    <>
      <AccessLine
        placeholder="Anything worth saying about that spot, like where you parked"
        label="A line about where you got on"
        value={sheet.scalars.accessNote ?? ''}
        onChange={(value) => dispatch({ type: 'setScalar', key: 'accessNote', value })}
      />
      <SheetHint>
        {sheet.scalars.showPutIn === false ? GETTING_ON_NOTE_KEPT_BACK : GETTING_ON_NOTE_HINT}
      </SheetHint>
      {conditions.length > 0 ? (
        <SheetHint>
          {editing
            ? `Saving takes ${found(conditions)} off this report and the lake’s page. Pick a launch or lot from the list to keep it.`
            : ACCESS_FINDINGS_NEED_PLACE}
        </SheetHint>
      ) : null}
    </>
  );
}

/**
 * The line that goes with what they found, or says all of it. Nothing typed or pasted is ever cut: the room
 * left is said as it runs out, and past it the line stays whole, says by how much, and holds the *Post*.
 */
function AccessLine({
  placeholder,
  label,
  value,
  onChange,
}: {
  placeholder: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const room = roomLeft(value, ACCESS_LINE_MAX_CHARS);
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        rows={2}
        className={TOUCH_FIELD}
        placeholder={placeholder}
        aria-label={label}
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
