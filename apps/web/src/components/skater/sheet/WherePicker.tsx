import {
  answerSoFar,
  asksForPlace,
  lakeAxis,
  landmarkLetGoWords,
  landmarksForSheet,
  MAX_LANDMARK_NAME_LENGTH,
  MAX_WHERE_WORDS_CHARS,
  movedFromWords,
  NO_PLACE_BY_THAT_NAME,
  partsToOffer,
  patchPart,
  patchWhere,
  patchWords,
  pressBay,
  pressLandmark,
  type SheetLandmark,
  SPOT_NAME_HINT,
  saysExtent,
  searchPlaces,
  sectorLabel,
  WHERE_EXTENTS,
  type Where,
  type WhereBay,
  type WhereExtent,
  waterMeant,
} from '@skating/core';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { INK_PRIMARY } from '@/components/skater/styles';
import { cn } from '@/lib/utils';
import { ListOrder } from './ListOrder';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetPanel';
import { SpotSize } from './SpotSize';
import { usePlacesByBay } from './useBayBehind';
import { useComesIntoView } from './useComesIntoView';
import type { SheetBody } from './useSheetBody';

/** How much of it, most to least. All of it is only asked of open water; elsewhere it's spelled by absence (D193). */
const EXTENT_LABELS: Record<WhereExtent, string> = {
  whole: 'The whole lake',
  mostly: 'Mostly',
  large_areas: 'Large areas',
  patches: 'In patches',
};

/** What's asked for once a landmark or a long bay is named, for water somebody could go into. */
const markTheWater = (meant: string, press: 'click' | 'mark', byName: boolean): string =>
  `${press === 'click' ? 'Now click' : 'Mark'} ${meant}.${byName ? ' The name itself often stands on land.' : ''}`;

/**
 * The *where* affordance (A10 / D193) under a selected chip: a named bay or landmark (D202), a point clicked
 * on the silhouette — named for the landmark it lands near, or by the skater, which proposes the name — which
 * end or side, and how much of it. Composes — "patches, north end of Malletts Bay" is an extent, a bay and a
 * sector at once. The chips choose; the lake shows.
 *
 * **Finding the place comes first, on every lake** (D720): a search over its bays and landmarks with the best
 * known of both under it, then a point, then the parts a lake short enough has (`partsToOffer`), and how much
 * last. A measurement was taken in one place (`measures`): its point and its part lead, and nobody is asked how
 * much. Anywhere, a place nobody can find is said in words.
 *
 * What's been said is the line over all of it, in the same place from the first press to the last. What a press
 * took has its room under it from the start: coming in over the chip they pressed, it slid the question's tabs
 * under its head (D749).
 *
 * The lake that shows is never drawn here: beside the sheet it is the instrument, put into where-mode
 * by the question block around this picker (`WhereCards`), and on a phone it opens over the sheet when
 * asked for (`onOpenMap`).
 * Nothing here is required: a chip with no `where` is the whole lake, spelled by absence (D193). Not open water,
 * which may be one hole: that's the whole lake only once it's said (`offersWholeLake`).
 */
export function WherePicker({
  where,
  body,
  onChange,
  marksWater = false,
  offersWholeLake = false,
  measures = false,
  letGo = null,
  placing = false,
  onPlacing,
  onOpenMap,
  same = null,
  onAnotherPlace,
  took = null,
}: {
  /** Absent is the whole lake, spelled by absence (D193) — never a required prop. */
  where?: Where;
  body: SheetBody | null;
  onChange: (where: Where | undefined) => void;
  /** Open water or skim ice: a landmark's name is followed by the water off it, and a spot has a size. */
  marksWater?: boolean;
  /** Open water seen from off the ice: all of the lake is an answer, and takes the place of every other (D695). */
  offersWholeLake?: boolean;
  /** It's where somebody drilled or poked: one place, and no amount of the lake. */
  measures?: boolean;
  /** The landmark a spot was just marked too far from to be called by. */
  letGo?: string | null;
  /** *A point* was asked for: the instrument beside the sheet takes the next click. */
  placing?: boolean;
  onPlacing?: (placing: boolean) => void;
  /** A phone: open the lake to put a point on it, or to see and move the one there. */
  onOpenMap?: () => void;
  /** The place the answer before this one has, to take in one press while this has none (core `samePlaceAs`). */
  same?: { label: string; where: Where } | null;
  /** Say it of one more place, with an answer here already. */
  onAnotherPlace?: (() => void) | undefined;
  /** The place the last press took, and the way to have that one too, where there can be two. */
  took?: { where: Where; onKeepBoth?: () => void } | null;
}) {
  const set = (patch: Partial<Where>) => onChange(patchWhere(where, patch));
  const long = asksForPlace(body);
  // What they're offered here, from the bay they found the lake by.
  const places = usePlacesByBay(body);
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const inBay = where?.subAreaId !== undefined;
  const sectors = useMemo(() => partsToOffer(body, where), [body, where]);
  const axis = lakeAxis(body?.silhouette);
  const point = where?.point;
  const chosenLandmark = point?.landmarkId;
  const pickLandmark = (l: SheetLandmark) => onChange(pressLandmark(where, l, body));
  const meant = marksWater ? waterMeant(where, body) : null;

  // A spot put on the map is followed by what there is to say of it, which ends below a panel this tall. One
  // pressed here is under a finger still, and moves nothing.
  const howMuch = useRef<HTMLDivElement>(null);
  const spotted = point !== undefined && point.byName !== true;
  const [hadSpot] = useState(spotted);
  useComesIntoView(howMuch, spotted && !hadSpot && !measures ? 'spot' : null, { stays: true });
  // The line that a press has moved it, and *Keep both*, are at the start, and what was pressed may be far under it.
  const moved = useRef<HTMLDivElement>(null);
  useComesIntoView(moved, took === null ? null : JSON.stringify(took.where), { stays: true });

  const extentChip = (extent: WhereExtent) => (
    <SheetChip
      key={extent}
      compact
      label={EXTENT_LABELS[extent]}
      {...(saysExtent(where, extent) ? { tier: 'solid' as const } : {})}
      onClick={() => set({ extent: saysExtent(where, extent) ? undefined : extent })}
    />
  );
  // A measurement an old report gave an amount still says it, and is how it's taken off.
  const extentsOffered = WHERE_EXTENTS.filter(
    (e) => e !== 'whole' && (!measures || saysExtent(where, e)),
  );
  const extents =
    extentsOffered.length === 0 ? null : (
      <div ref={howMuch} className="flex flex-col gap-(--space-2)">
        <SubLabel>How much of it</SubLabel>
        <ChipWrap>{extentsOffered.map(extentChip)}</ChipWrap>
      </div>
    );
  const bayChip = (bay: WhereBay) => (
    <SheetChip
      key={bay.id}
      compact
      label={bay.name}
      {...(where?.subAreaId === bay.id ? { tier: 'solid' as const } : {})}
      onClick={() => onChange(pressBay(where, bay.id, body))}
    />
  );
  const landmarkChip = (l: SheetLandmark) => (
    <SheetChip
      key={l._id}
      compact
      label={l.name}
      {...(chosenLandmark === l._id ? { tier: 'solid' as const } : {})}
      onClick={() => pickLandmark(l)}
    />
  );
  const parts = (
    <>
      <SubLabel>Which part</SubLabel>
      <ChipWrap>
        {sectors.map((sector) => (
          <SheetChip
            key={sector}
            compact
            label={sectorLabel(sector, inBay ? undefined : axis)}
            {...(where?.sector === sector ? { tier: 'solid' as const } : {})}
            onClick={() =>
              onChange(patchPart(where, where?.sector === sector ? undefined : sector))
            }
          />
        ))}
      </ChipWrap>
    </>
  );
  // One press away until it's wanted, so every card isn't a box longer for it.
  const [inWords, setInWords] = useState<'asked' | 'typed' | null>(null);
  const wording = inWords !== null || where?.words !== undefined;
  const wordsChip = wording ? null : (
    <SheetChip
      compact
      label="Can’t place it? Say it in words"
      onClick={() => setInWords('asked')}
    />
  );
  const spotChip = (
    <SheetChip
      compact
      label={
        point && !chosenLandmark
          ? 'Point placed'
          : placing
            ? 'Click the water…'
            : 'A point on the lake'
      }
      {...((point && !chosenLandmark) || placing ? { tier: 'solid' as const } : {})}
      onClick={() => {
        // The map has its own Clear, so there this chip never drops a point by itself.
        if (onOpenMap !== undefined) onOpenMap();
        else if (point && !chosenLandmark) set({ point: undefined });
        else onPlacing?.(!placing);
      }}
    />
  );
  const spot = (
    <>
      {meant !== null ? (
        <div className="flex flex-col items-start gap-(--space-2)" data-slot="where-mark">
          <p role="status" className="m-0 text-assist leading-body text-fg1 [text-wrap:pretty]">
            {markTheWater(meant, onOpenMap === undefined ? 'click' : 'mark', point !== undefined)}
          </p>
          {onOpenMap !== undefined ? (
            <Button
              variant="primary"
              data-attr="where-mark-water"
              className={INK_PRIMARY}
              onClick={onOpenMap}
            >
              Mark the water
            </Button>
          ) : null}
        </div>
      ) : null}
      {marksWater ? <SpotSize where={where} onChange={onChange} /> : null}
      {letGo !== null && chosenLandmark === undefined && point?.name === undefined ? (
        <p role="status" className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
          {landmarkLetGoWords(letGo)}
        </p>
      ) : null}
      <SpotName where={where} onChange={onChange} />
    </>
  );

  const inTheirWords = wording ? (
    <InWords
      where={where}
      asked={inWords === 'asked'}
      onChange={(next) => {
        // Emptied, it's still theirs to type in.
        if (inWords === null) setInWords('typed');
        onChange(next);
      }}
    />
  ) : null;
  const find = (
    <FindPlace
      body={body}
      places={places}
      where={where}
      bayChip={bayChip}
      landmarkChip={landmarkChip}
    />
  );

  return (
    <fieldset
      aria-label="Where on the lake"
      className="m-0 flex min-w-0 flex-col gap-(--space-2) border-0 p-0"
    >
      <div
        ref={moved}
        className={cn(
          // Clear of the question's own head, which stays up over the top of the column.
          'flex scroll-mt-13 flex-col gap-(--space-1)',
          // A measurement is in one place, so there's never *Keep both* to have room for.
          measures ? 'min-h-15' : 'min-h-18 in-data-phone:min-h-19 pointer-coarse:min-h-19',
        )}
      >
        <div data-slot="where-answer" className="flex min-h-8 items-center gap-(--space-2)">
          {where === undefined && same !== null ? (
            <SheetChip compact label={same.label} onClick={() => onChange(same.where)} />
          ) : (
            <p
              className={cn(
                'm-0 min-w-0 flex-1 text-row leading-snug [overflow-wrap:anywhere]',
                where ? 'font-semibold text-fg' : 'text-fg2',
              )}
            >
              {where === undefined && placing
                ? 'Click the water where you mean.'
                : answerSoFar(where, bayNames, axis)}
            </p>
          )}
          {where !== undefined && onAnotherPlace !== undefined ? (
            <LineButton attr="where-another-place" onClick={onAnotherPlace}>
              + Another place
            </LineButton>
          ) : null}
        </div>
        <div role="status" className="empty:hidden">
          {took !== null ? (
            <div data-slot="where-took" className="flex items-center gap-(--space-2)">
              <p
                className={cn(
                  'm-0 min-w-0 flex-1 text-assist leading-snug text-fg1',
                  // No longer than the room it has.
                  measures ? 'line-clamp-1' : 'line-clamp-2',
                )}
              >
                {movedFromWords(took.where, bayNames, axis, took.onKeepBoth === undefined)}
              </p>
              {took.onKeepBoth !== undefined ? (
                <LineButton attr="where-keep-both" onClick={took.onKeepBoth}>
                  Keep both
                </LineButton>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {measures ? (
        <>
          <ChipWrap>{spotChip}</ChipWrap>
          {spot}
          {long ? null : parts}
          {find}
          {wordsChip ? <ChipWrap>{wordsChip}</ChipWrap> : null}
          {inTheirWords}
          {long ? parts : null}
        </>
      ) : (
        <>
          {find}
          {spot}
          <ChipWrap>
            {spotChip}
            {offersWholeLake ? extentChip('whole') : null}
            {wordsChip}
          </ChipWrap>
          {inTheirWords}
          {parts}
        </>
      )}
      {extents}
    </fieldset>
  );
}

/** What can be done about the answer, beside it. */
const LineButton = ({
  attr,
  onClick,
  children,
}: {
  attr: string;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    data-attr={attr}
    className="h-btn-xs shrink-0 cursor-pointer rounded-control border border-dashed border-line2 bg-transparent px-(--space-2_5) text-kick font-semibold tracking-head text-fg1 uppercase outline-none hover:text-fg focus-visible:shadow-focus"
  >
    {children}
  </button>
);

type Places = ReturnType<typeof usePlacesByBay>;

/** The landmarks to press, kept between renders: how far each is from a bay's shore is too much for every key. */
const useLandmarkChips = (
  landmarks: readonly SheetLandmark[],
  bay: Places['near'],
  subAreaId: string | undefined,
) =>
  useMemo(
    () =>
      landmarksForSheet(landmarks, {
        ...(bay !== undefined ? { bay } : {}),
        ...(subAreaId !== undefined ? { subAreaId } : {}),
      }),
    [landmarks, bay, subAreaId],
  );

/** That a list starts with the bay they found the lake by, where there's more than the bay's own to order. */
const ByBay = ({
  near,
  of,
  within,
}: {
  near: Places['near'];
  of: readonly unknown[];
  /** The bay the list is down to. */
  within?: string | undefined;
}) =>
  near === undefined || of.length < 2 || within === near.id ? null : (
    <ListOrder order={{ near, from: { is: 'bay', name: near.name } }} now={near} />
  );

const ChipWrap = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap gap-(--space-1_5)">{children}</div>
);

/**
 * Which bay, which point, which town (D202): what's typed finds any of them, and with nothing typed the
 * bays and the best-known landmarks are there to press. The one chosen always shows, whatever found it.
 */
function FindPlace({
  body,
  places: { bays, landmarks, near },
  where,
  bayChip,
  landmarkChip,
}: {
  body: SheetBody | null;
  places: Places;
  where: Where | undefined;
  bayChip: (bay: WhereBay) => ReactNode;
  landmarkChip: (landmark: SheetLandmark) => ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const resultsId = useId();
  const searching = typed.trim() !== '';
  const found = searchPlaces(body, typed);
  const count = found.bays.length + found.landmarks.length;
  const { chips } = useLandmarkChips(landmarks, near, where?.subAreaId);
  const chosen = landmarks.filter(
    (l) => l._id === where?.point?.landmarkId && !chips.some((c) => c._id === l._id),
  );
  // What a search finds comes up under the box, which may be the last of the panel that shows.
  const results = useRef<HTMLDivElement>(null);
  const shown = searching ? count : 0;
  useEffect(() => {
    if (shown > 0) results.current?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  // A search over no names at all could only ever say so.
  if (bays.length + landmarks.length === 0) return null;
  return (
    <>
      <Input
        type="search"
        aria-label="Find a place on the lake"
        aria-controls={resultsId}
        placeholder="Find a bay, point, island, or town"
        data-attr="where-find"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      <p
        role="status"
        className={searching && count === 0 ? 'm-0 text-assist text-fg2' : 'sr-only'}
      >
        {!searching
          ? ''
          : count === 0
            ? NO_PLACE_BY_THAT_NAME
            : `${count} ${count === 1 ? 'place' : 'places'} found`}
      </p>
      <div
        ref={results}
        id={resultsId}
        // Clear of the question's own head, which stays up over the top of the column.
        className="flex scroll-mt-28 scroll-mb-(--space-3) flex-col gap-(--space-2)"
      >
        {searching ? (
          <ChipWrap>
            {found.bays.map(bayChip)}
            {found.landmarks.map(landmarkChip)}
          </ChipWrap>
        ) : (
          <>
            {bays.length > 0 ? (
              <>
                <SubLabel>Bays</SubLabel>
                <ByBay near={near} of={bays} />
                <ChipWrap>{bays.map(bayChip)}</ChipWrap>
              </>
            ) : null}
            {chips.length + chosen.length > 0 ? (
              <>
                <SubLabel>Landmarks</SubLabel>
                {/* One a search found, and chosen, is before them. */}
                {chosen.length === 0 ? (
                  <ByBay near={near} of={chips} within={where?.subAreaId} />
                ) : null}
                <ChipWrap>{[...chosen, ...chips].map(landmarkChip)}</ChipWrap>
              </>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

/**
 * What a marked spot is called. One near a landmark takes its name, and the skater may mean some other spot
 * by it. One no landmark answers to may be named, and the name goes to the moderators as a proposal when
 * the report posts (`name_landmark`).
 */
function SpotName({
  where,
  onChange,
}: {
  where: Where | undefined;
  onChange: (where: Where | undefined) => void;
}) {
  const hintId = useId();
  const point = where?.point;
  if (point === undefined || point.byName === true) return null;
  const { coord, radiusMeters } = point;
  const call = (name: string) =>
    onChange(
      patchWhere(where, { point: { coord, radiusMeters, ...(name !== '' ? { name } : {}) } }),
    );
  if (point.landmarkId !== undefined) {
    return (
      <ChipWrap>
        <SheetChip
          compact
          label={`Not ${point.name ?? 'that place'} — name this spot`}
          onClick={() => call('')}
        />
      </ChipWrap>
    );
  }
  return (
    <div className="flex flex-col gap-(--space-1)">
      <Input
        aria-label="Name this spot"
        aria-describedby={hintId}
        placeholder="Name this spot (optional) — e.g. Bird Poop Rock"
        maxLength={MAX_LANDMARK_NAME_LENGTH}
        value={point.name ?? ''}
        onChange={(e) => call(e.target.value)}
      />
      <div id={hintId}>
        <SheetHint>
          {point.name?.trim()
            ? `We’ll suggest “${point.name.trim()}” to the moderators as a place on this lake.`
            : SPOT_NAME_HINT}
        </SheetHint>
      </div>
    </div>
  );
}

/** A place nobody can find on the map, in the skater's own words: a line on the report, and only there. */
function InWords({
  where,
  asked,
  onChange,
}: {
  where: Where | undefined;
  /** They've just asked for it, so it's ready to type in. */
  asked: boolean;
  onChange: (where: Where | undefined) => void;
}) {
  const hintId = useId();
  const placed =
    where?.subAreaId !== undefined || where?.sector !== undefined || where?.point !== undefined;
  return (
    <div className="flex flex-col gap-(--space-1)">
      <SubLabel>In your words</SubLabel>
      <Input
        autoFocus={asked}
        aria-label="Where it was, in your words"
        aria-describedby={hintId}
        placeholder="Off the red barn, past the second point…"
        maxLength={MAX_WHERE_WORDS_CHARS}
        data-attr="where-words"
        value={where?.words ?? ''}
        onChange={(e) => onChange(patchWords(where, e.target.value))}
      />
      <p id={hintId} className="m-0 text-assist leading-body text-fg3 [text-wrap:pretty]">
        {placed
          ? 'Your words go in your report, beside the place you picked.'
          : 'Your words go in your report, not on the map.'}
      </p>
    </div>
  );
}
