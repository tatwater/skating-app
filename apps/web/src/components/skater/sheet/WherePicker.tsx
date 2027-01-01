import {
  asksForPlace,
  describeWhere,
  lakeAxis,
  landmarkLetGoWords,
  landmarksForSheet,
  MAX_LANDMARK_NAME_LENGTH,
  MAX_WHERE_WORDS_CHARS,
  onlyInWords,
  partsToOffer,
  patchPart,
  patchWhere,
  patchWords,
  pressBay,
  pressLandmark,
  type SheetLandmark,
  saysExtent,
  searchLandmarks,
  searchPlaces,
  sectorLabel,
  WHERE_EXTENTS,
  type Where,
  type WhereBay,
  type WhereExtent,
  waterMeant,
} from '@skating/core';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { INK_PRIMARY } from '@/components/skater/styles';
import { ListOrder } from './ListOrder';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetPanel';
import { SpotSize } from './SpotSize';
import { usePlacesByBay } from './useBayBehind';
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
 * The *where* affordance (A10 / D193) under a selected chip: how much of the lake, which bay,
 * which end, a named landmark (D202), or a point clicked on the silhouette — named for the landmark
 * it lands near, or by the skater, which proposes the name. Composes — "patches, north end of Malletts
 * Bay" is an extent, a bay and a sector at once. The chips choose; the lake shows.
 *
 * On a lake too long for its parts to be a place (`asksForPlace`) it leads with finding one: a search over
 * the bays and the landmarks, with the best known of both under it. Anywhere, a place nobody can find is
 * said in words.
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
  letGo = null,
  placing = false,
  onPlacing,
  onOpenMap,
}: {
  /** Absent is the whole lake, spelled by absence (D193) — never a required prop. */
  where?: Where;
  body: SheetBody | null;
  onChange: (where: Where | undefined) => void;
  /** Open water or skim ice: a landmark's name is followed by the water off it, and a spot has a size. */
  marksWater?: boolean;
  /** Open water seen from off the ice: all of the lake is an answer, and takes the place of every other (D695). */
  offersWholeLake?: boolean;
  /** The landmark a spot was just marked too far from to be called by. */
  letGo?: string | null;
  /** *A point* was asked for: the instrument beside the sheet takes the next click. */
  placing?: boolean;
  onPlacing?: (placing: boolean) => void;
  /** A phone: open the lake to put a point on it, or to see and move the one there. */
  onOpenMap?: () => void;
}) {
  const set = (patch: Partial<Where>) => onChange(patchWhere(where, patch));
  const long = asksForPlace(body);
  // What they're offered here, from the bay they found the lake by.
  const places = usePlacesByBay(body);
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const inBay = where?.subAreaId !== undefined;
  const sectors = useMemo(() => partsToOffer(body, where), [body, where]);
  const axis = lakeAxis(body?.silhouette);
  const words = where ? describeWhere(where, bayNames, axis) : '';
  const point = where?.point;
  const chosenLandmark = point?.landmarkId;
  const pickLandmark = (l: SheetLandmark) => onChange(pressLandmark(where, l, body));
  const meant = marksWater ? waterMeant(where, body) : null;

  const extentsOffered = WHERE_EXTENTS.filter((e) => e !== 'whole' || offersWholeLake);
  const extents = (
    <>
      <SubLabel>How much of it</SubLabel>
      <ChipWrap>
        {extentsOffered.map((extent) => (
          <SheetChip
            key={extent}
            compact
            label={EXTENT_LABELS[extent]}
            {...(saysExtent(where, extent) ? { tier: 'solid' as const } : {})}
            onClick={() => set({ extent: saysExtent(where, extent) ? undefined : extent })}
          />
        ))}
      </ChipWrap>
    </>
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
  const elseChips = (
    <>
      {spotChip}
      {wordsChip}
    </>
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

  return (
    <fieldset
      aria-label="Where on the lake"
      className="m-0 flex min-w-0 flex-col gap-(--space-2) border-0 p-0"
    >
      {long ? (
        <>
          <FindPlace
            body={body}
            places={places}
            where={where}
            bayChip={bayChip}
            landmarkChip={landmarkChip}
            spot={spot}
            elseChips={elseChips}
          />
          {inBay ? parts : null}
          {extents}
          {inBay ? null : parts}
        </>
      ) : (
        <>
          {extents}
          {places.bays.length > 0 ? (
            <>
              <SubLabel>Which bay</SubLabel>
              <ByBay near={places.near} of={places.bays} />
              <ChipWrap>{places.bays.map(bayChip)}</ChipWrap>
            </>
          ) : null}
          {parts}
          <Landmarks
            places={places}
            where={where}
            landmarkChip={landmarkChip}
            spot={spot}
            elseChips={elseChips}
          />
        </>
      )}
      {wording ? (
        <InWords
          where={where}
          asked={inWords === 'asked'}
          onChange={(next) => {
            // Emptied, it's still theirs to type in.
            if (inWords === null) setInWords('typed');
            onChange(next);
          }}
        />
      ) : null}
      {words && where && !onlyInWords(where) ? (
        <p className="m-0 text-assist leading-body text-fg1">
          {words[0]?.toUpperCase()}
          {words.slice(1)}
        </p>
      ) : null}
    </fieldset>
  );
}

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
  spot,
  elseChips,
}: {
  body: SheetBody | null;
  places: Places;
  where: Where | undefined;
  bayChip: (bay: WhereBay) => ReactNode;
  landmarkChip: (landmark: SheetLandmark) => ReactNode;
  /** What's next for the one that's chosen: the water off it, and how much. */
  spot: ReactNode;
  /** What to do about a place that isn't among them: the map, or words. */
  elseChips: ReactNode;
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
            ? 'We don’t have a place by that name. Point to it on the map, or say it in your words.'
            : `${count} ${count === 1 ? 'place' : 'places'} found`}
      </p>
      <div id={resultsId} className="flex flex-col gap-(--space-2)">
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
        {spot}
        <ChipWrap>{elseChips}</ChipWrap>
      </div>
    </>
  );
}

/** The body's landmarks (D202): the most prominent as chips, in the chosen bay; the rest behind a search. */
function Landmarks({
  places: { landmarks, near },
  where,
  landmarkChip,
  spot,
  elseChips,
}: {
  places: Places;
  where: Where | undefined;
  landmarkChip: (landmark: SheetLandmark) => ReactNode;
  /** What's next for the one that's chosen: the water off it, and how much. */
  spot: ReactNode;
  /** What to do about a place that isn't among them: the map, or words. */
  elseChips: ReactNode;
}) {
  /** The search over the landmarks past the chips — open once asked for. */
  const [finding, setFinding] = useState<string | null>(null);
  const { chips, more } = useLandmarkChips(landmarks, near, where?.subAreaId);
  // The water off a landmark comes straight after its name.
  const chosen = where?.point?.landmarkId !== undefined;
  const found = finding ? searchLandmarks(landmarks, finding) : [];
  return (
    <>
      <SubLabel>Landmarks</SubLabel>
      <ByBay near={near} of={chips} within={where?.subAreaId} />
      <ChipWrap>
        {[...chips, ...found.filter((f) => !chips.some((c) => c._id === f._id))].map(landmarkChip)}
        {more > 0 && finding === null ? (
          <SheetChip compact label={`${more} more places…`} onClick={() => setFinding('')} />
        ) : null}
        {chosen ? null : elseChips}
      </ChipWrap>
      {finding !== null ? (
        <Input
          autoFocus
          aria-label="Find a place on the lake"
          placeholder="Find a landmark — an island, a point, a beach"
          value={finding}
          onChange={(e) => setFinding(e.target.value)}
        />
      ) : null}
      {spot}
      {chosen ? <ChipWrap>{elseChips}</ChipWrap> : null}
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
        placeholder="Name this spot (optional) — e.g. Bird Poop Rock"
        maxLength={MAX_LANDMARK_NAME_LENGTH}
        value={point.name ?? ''}
        onChange={(e) => call(e.target.value)}
      />
      {point.name?.trim() ? (
        <SheetHint>
          We’ll suggest “{point.name.trim()}” to the moderators as a place on this lake.
        </SheetHint>
      ) : null}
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
