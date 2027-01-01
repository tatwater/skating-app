import {
  asksForPlace,
  describeWhere,
  HAZARD_OFF_WATER_WORDS,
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
  pressSpot,
  resizeSpot,
  type SheetLandmark,
  saysExtent,
  searchLandmarks,
  searchPlaces,
  sectorLabel,
  spotSizeWords,
  WHERE_EXTENTS,
  type Where,
  type WhereBay,
  type WhereExtent,
  waterMeant,
} from '@skating/core';
import { type ReactNode, useState } from 'react';
import { Button, Text, XStack, YStack } from 'tamagui';
import { useUnits } from '../../lib/unitsStore';
import { Input } from '../ThemedInputs';
import { useToast } from '../Toast';
import { LakeMap } from './LakeMap';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetSection';
import type { SheetBody } from './useSheetBody';

/** How much of it, most to least. All of it is only asked of open water; elsewhere it's spelled by absence (D193). */
const EXTENT_LABELS: Record<WhereExtent, string> = {
  whole: 'The whole lake',
  mostly: 'Mostly',
  large_areas: 'Large areas',
  patches: 'In patches',
};

/**
 * The *where* affordance (A10 / D193) under a selected chip: how much of the lake, which bay, which
 * end, a named landmark (D202), or a point tapped on the silhouette — named for the landmark it
 * lands near, or by the skater, which proposes the name. Composes — "patches, north end of Malletts Bay" is an
 * extent, a bay and a sector at once. The chips choose; the lake shows.
 *
 * On a lake too long for its parts to be a place (`asksForPlace`) it leads with finding one: a search over
 * the bays and the landmarks, with the best known of both under it. There a point is put on the real map
 * (`onOpenMap`), and so is the water off a landmark on any lake. Anywhere, a place nobody can find is said in
 * words.
 *
 * Nothing here is required: a chip with no `where` is the whole lake, spelled by absence (D193). Not open water,
 * which may be one hole: that's the whole lake only once it's said (`offersWholeLake`).
 */
export function WherePicker({
  where,
  body,
  onChange,
  onOpenMap,
  marksWater = false,
  offersWholeLake = false,
  letGo = null,
  instrument = false,
  placing: placingProp = false,
  onPlacing,
}: {
  where: Where | undefined;
  body: SheetBody | null;
  onChange: (where: Where | undefined) => void;
  /** The real map, to put a point on, or to see and move the one there. */
  onOpenMap: () => void;
  /** Open water or skim ice: a landmark's name is followed by the water off it, and a spot has a size. */
  marksWater?: boolean;
  /** Open water seen from off the ice: all of the lake is an answer, and takes the place of every other (D695). */
  offersWholeLake?: boolean;
  /** The landmark a spot was just marked too far from to be called by. */
  letGo?: string | null;
  /** The where cards: the lake with its ring is drawn beside these chips, not under them. */
  instrument?: boolean;
  placing?: boolean;
  onPlacing?: (placing: boolean) => void;
}) {
  const toast = useToast();
  const [localPlacing, setLocalPlacing] = useState(false);
  // One press away until it's wanted, so every card isn't a box longer for it.
  const [inWords, setInWords] = useState<'asked' | 'typed' | null>(null);
  const placing = instrument ? placingProp : localPlacing;
  const setPlacing = (next: boolean) => {
    if (instrument) onPlacing?.(next);
    else setLocalPlacing(next);
  };
  const set = (patch: Partial<Where>) => onChange(patchWhere(where, patch));
  const long = asksForPlace(body);
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const inBay = where?.subAreaId !== undefined;
  const sectors = partsToOffer(body, where);
  const axis = lakeAxis(body?.silhouette);
  const words = where ? describeWhere(where, bayNames, axis) : '';
  const point = where?.point;
  const chosenLandmark = point?.landmarkId;
  const meant = marksWater ? waterMeant(where, body) : null;
  const wording = inWords !== null || where?.words !== undefined;

  const extentsOffered = WHERE_EXTENTS.filter((e) => e !== 'whole' || offersWholeLake);
  const extents = (
    <XStack gap="2" flexWrap="wrap">
      {extentsOffered.map((extent) => (
        <SheetChip
          key={extent}
          compact
          label={EXTENT_LABELS[extent]}
          tier={saysExtent(where, extent) ? 'solid' : undefined}
          onPress={() => set({ extent: saysExtent(where, extent) ? undefined : extent })}
        />
      ))}
    </XStack>
  );
  const bayChip = (bay: WhereBay) => (
    <SheetChip
      key={bay.id}
      compact
      label={bay.name}
      tier={where?.subAreaId === bay.id ? 'solid' : undefined}
      onPress={() => onChange(pressBay(where, bay.id, body))}
    />
  );
  const landmarkChip = (l: SheetLandmark) => (
    <SheetChip
      key={l._id}
      compact
      label={l.name}
      tier={chosenLandmark === l._id ? 'solid' : undefined}
      onPress={() => onChange(pressLandmark(where, l, body))}
    />
  );
  const parts = (
    <XStack gap="2" flexWrap="wrap">
      {sectors.map((sector) => (
        <SheetChip
          key={sector}
          compact
          label={`${where?.sector === sector ? '◆ ' : ''}${sectorLabel(sector, inBay ? undefined : axis)}`}
          tier={where?.sector === sector ? 'solid' : undefined}
          onPress={() => onChange(patchPart(where, where?.sector === sector ? undefined : sector))}
        />
      ))}
    </XStack>
  );
  const elseChips = (
    <XStack gap="2" flexWrap="wrap">
      <SheetChip
        compact
        label={
          point && !chosenLandmark
            ? 'Point placed'
            : placing
              ? 'Tap the water…'
              : 'A point on the lake'
        }
        tier={(point && !chosenLandmark) || placing ? 'solid' : undefined}
        onPress={() => {
          if (point && !chosenLandmark) set({ point: undefined });
          // The little lake can't be zoomed, and on a long one a finger covers miles of it.
          else if (long) onOpenMap();
          else setPlacing(!placing);
        }}
      />
      {wording ? null : (
        <SheetChip
          compact
          label="Can’t place it? Say it in words"
          onPress={() => setInWords('asked')}
        />
      )}
    </XStack>
  );
  const spot = (
    <>
      {meant !== null ? (
        <YStack gap="2" alignItems="flex-start">
          <Text color="foreground" fontSize={13} accessibilityLiveRegion="polite">
            {`Mark ${meant}.${point ? ' The name itself often stands on land.' : ''}`}
          </Text>
          <Button size="md" backgroundColor="primary" color="primaryForeground" onPress={onOpenMap}>
            Mark the water
          </Button>
        </YStack>
      ) : null}
      {marksWater ? <SpotSize where={where} onChange={onChange} onMove={onOpenMap} /> : null}
      {letGo !== null && chosenLandmark === undefined && point?.name === undefined ? (
        <SheetHint>{landmarkLetGoWords(letGo)}</SheetHint>
      ) : null}
      <SpotName where={where} onChange={onChange} />
    </>
  );

  return (
    <YStack gap="2" accessibilityLabel="Where on the lake">
      {long ? (
        <>
          <FindPlace body={body} where={where} bayChip={bayChip} landmarkChip={landmarkChip} />
          {spot}
          {elseChips}
          {inBay ? parts : null}
          {extents}
          {inBay ? null : parts}
        </>
      ) : (
        <>
          {extents}
          {body && body.bays.length > 0 ? (
            <XStack gap="2" flexWrap="wrap">
              {body.bays.map(bayChip)}
            </XStack>
          ) : null}
          <Landmarks landmarks={body?.landmarks ?? []} where={where} landmarkChip={landmarkChip} />
          {chosenLandmark !== undefined ? spot : null}
          {parts}
          {elseChips}
          {chosenLandmark === undefined ? spot : null}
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
      {!instrument && body?.silhouette && (placing || where?.sector || point) ? (
        <YStack gap="1-5">
          <LakeMap
            data={body.silhouette}
            label={long ? 'The lake. Tap it to mark the spot on the big map.' : 'The lake.'}
            sector={where?.sector}
            point={point ? { ...point.coord, radiusMeters: point.radiusMeters } : undefined}
            height={150}
            onTap={
              placing
                ? (coord) => {
                    const marked = pressSpot(where, coord, body, { marksWater });
                    if (marked === null) return toast(HAZARD_OFF_WATER_WORDS);
                    onChange(marked);
                    setPlacing(false);
                  }
                : long
                  ? onOpenMap
                  : undefined
            }
          />
          {placing ? <SheetHint>Tap the water where you mean.</SheetHint> : null}
        </YStack>
      ) : null}
      {words && where && !onlyInWords(where) ? (
        <Text color="foreground" fontSize={12}>
          {words[0]?.toUpperCase()}
          {words.slice(1)}
        </Text>
      ) : null}
    </YStack>
  );
}

/**
 * Which bay, which point, which town (D202): what's typed finds any of them, and with nothing typed the
 * bays and the best-known landmarks are there to press. The one chosen always shows, whatever found it.
 */
function FindPlace({
  body,
  where,
  bayChip,
  landmarkChip,
}: {
  body: SheetBody | null;
  where: Where | undefined;
  bayChip: (bay: WhereBay) => ReactNode;
  landmarkChip: (landmark: SheetLandmark) => ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const bays = body?.bays ?? [];
  const landmarks = body?.landmarks ?? [];
  const searching = typed.trim() !== '';
  const found = searchPlaces(body, typed);
  const count = found.bays.length + found.landmarks.length;
  const { chips } = landmarksForSheet(landmarks, {
    ...(where?.subAreaId !== undefined ? { subAreaId: where.subAreaId } : {}),
  });
  const chosen = landmarks.filter(
    (l) => l._id === where?.point?.landmarkId && !chips.some((c) => c._id === l._id),
  );
  return (
    <>
      <Input
        accessibilityLabel="Find a place on the lake"
        placeholder="Find a bay, point, island, or town"
        value={typed}
        onChangeText={setTyped}
      />
      {searching ? (
        <>
          <Text color="foregroundMuted" fontSize={12} accessibilityLiveRegion="polite">
            {count === 0
              ? 'We don’t have a place by that name. Point to it on the map, or say it in your words.'
              : `${count} ${count === 1 ? 'place' : 'places'} found`}
          </Text>
          <XStack gap="2" flexWrap="wrap">
            {found.bays.map(bayChip)}
            {found.landmarks.map(landmarkChip)}
          </XStack>
        </>
      ) : (
        <>
          {bays.length > 0 ? (
            <>
              <SubLabel>Bays</SubLabel>
              <XStack gap="2" flexWrap="wrap">
                {bays.map(bayChip)}
              </XStack>
            </>
          ) : null}
          {chips.length + chosen.length > 0 ? (
            <>
              <SubLabel>Landmarks</SubLabel>
              <XStack gap="2" flexWrap="wrap">
                {[...chosen, ...chips].map(landmarkChip)}
              </XStack>
            </>
          ) : null}
        </>
      )}
    </>
  );
}

/** The body's landmarks (D202): the most prominent as chips, in the chosen bay; the rest behind a search. */
function Landmarks({
  landmarks,
  where,
  landmarkChip,
}: {
  landmarks: readonly SheetLandmark[];
  where: Where | undefined;
  landmarkChip: (landmark: SheetLandmark) => ReactNode;
}) {
  /** The search over the landmarks past the chips — open once asked for. */
  const [finding, setFinding] = useState<string | null>(null);
  const { chips, more } = landmarksForSheet(landmarks, {
    ...(where?.subAreaId !== undefined ? { subAreaId: where.subAreaId } : {}),
  });
  const found = finding ? searchLandmarks(landmarks, finding) : [];
  const shown = [...chips, ...found.filter((f) => !chips.some((c) => c._id === f._id))];
  return (
    <>
      {shown.length > 0 || more > 0 ? (
        <XStack gap="2" flexWrap="wrap">
          {shown.map(landmarkChip)}
          {more > 0 && finding === null ? (
            <SheetChip compact label={`${more} more places…`} onPress={() => setFinding('')} />
          ) : null}
        </XStack>
      ) : null}
      {finding !== null ? (
        <Input
          autoFocus
          accessibilityLabel="Find a place on the lake"
          placeholder="Find a place — an island, a point, a beach"
          value={finding}
          onChangeText={setFinding}
        />
      ) : null}
    </>
  );
}

/** How much water a marked spot is said of, in the steps the map's own bar has, and the way back to that map. */
function SpotSize({
  where,
  onChange,
  onMove,
}: {
  where: Where | undefined;
  onChange: (where: Where | undefined) => void;
  onMove: () => void;
}) {
  const units = useUnits();
  const point = where?.point;
  if (point === undefined || point.byName === true) return null;
  const step = (label: string, sign: string, next: Where | undefined) => (
    <Button
      size="md"
      accessibilityLabel={label}
      disabled={next === where}
      opacity={next === where ? 0.5 : 1}
      onPress={() => onChange(next)}
    >
      {sign}
    </Button>
  );
  return (
    <XStack gap="2" alignItems="center" flexWrap="wrap">
      {step('Smaller', '−', resizeSpot(where, -1))}
      <Text color="foreground" fontSize={13} accessibilityLiveRegion="polite">
        {spotSizeWords(point.radiusMeters, units)}
      </Text>
      {step('Bigger', '+', resizeSpot(where, 1))}
      <Button size="md" variant="quiet" onPress={onMove}>
        Move it on the map
      </Button>
    </XStack>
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
      <XStack gap="2" flexWrap="wrap">
        <SheetChip
          compact
          label={`Not ${point.name ?? 'that place'} — name this spot`}
          onPress={() => call('')}
        />
      </XStack>
    );
  }
  return (
    <YStack gap="1">
      <Input
        accessibilityLabel="Name this spot"
        placeholder="Name this spot (optional) — e.g. Bird Poop Rock"
        maxLength={MAX_LANDMARK_NAME_LENGTH}
        value={point.name ?? ''}
        onChangeText={call}
      />
      {point.name?.trim() ? (
        <SheetHint>
          We’ll suggest “{point.name.trim()}” to the moderators as a place on this lake.
        </SheetHint>
      ) : null}
    </YStack>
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
  const placed =
    where?.subAreaId !== undefined || where?.sector !== undefined || where?.point !== undefined;
  return (
    <YStack gap="1">
      <Input
        autoFocus={asked}
        accessibilityLabel="Where it was, in your words"
        placeholder="Off the red barn, past the second point…"
        maxLength={MAX_WHERE_WORDS_CHARS}
        value={where?.words ?? ''}
        onChangeText={(words) => onChange(patchWords(where, words))}
      />
      <SheetHint>
        {placed
          ? 'Your words go in your report, beside the place you picked.'
          : 'Your words go in your report, not on the map.'}
      </SheetHint>
    </YStack>
  );
}
