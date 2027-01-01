import {
  answerSoFar,
  asksForPlace,
  type BBox,
  describeWhere,
  isUnlistedPutIn,
  type LatLng,
  type LetGo,
  lakeAxis,
  landmarkLetGo,
  landmarkLetGoWords,
  partsToOffer,
  patchPart,
  patchWhere,
  pinWords,
  type SheetReport,
  sectorLabel,
  type Where,
  waterMeant,
  waterUnmarked,
} from '@skating/core';
import type { FeatureCollection } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { INK_PRIMARY } from '@/components/skater/styles';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';
import type { ConsoleMode, Placed } from './ConsoleMode';
import { INSTRUMENT_BOX } from './InstrumentDock';
import { InstrumentMap } from './InstrumentMap';
import { frameRing, InstrumentOverlay } from './InstrumentOverlay';
import { type InstrumentInput, type InstrumentSpot, instrumentHazards } from './instrumentFeatures';
import { holdInstrument } from './instrumentLease';
import { PIN_SNAP_PX, PIN_SNAP_TOUCH_PX, pickOnInstrument } from './instrumentPick';
import { mapProjection } from './instrumentProjection';
import { putInPins } from './pinList';
import { placedSpots, spotsBeside } from './placedSpots';
import { SheetChip } from './SheetChip';
import { SpotSize } from './SpotSize';
import { SHEET_CLIP } from './sheetFrame';
import { useSheetLayer } from './sheetLayers';
import { useBayBehind, useFromBay } from './useBayBehind';
import { useMovedSightings } from './useMovedSightings';
import { type SheetBody, useSheetBody } from './useSheetBody';
import { withoutMapWords } from './withoutMap';

/** What the map is asked for, and how to answer it. */
const ASKS = {
  putIn: {
    question: 'Where did you get on?',
    hint: 'Tap a launch, or the shore where you got on.',
  },
  lot: { question: 'Where did you park?', hint: 'Tap the lot you parked in.' },
  place: { question: 'Where was this photo taken?', hint: 'Tap the spot where you took it.' },
} as const;

/** What a question of where asks of the map, by what's left to say. */
function whereHint(mode: Extract<ConsoleMode, { kind: 'where' }>, body: SheetBody | null): string {
  const meant = mode.marksWater ? waterMeant(mode.where, body) : null;
  if (meant !== null) return `Tap ${meant}.`;
  return asksForPlace(body)
    ? 'Tap the spot on the lake.'
    : 'Tap the spot on the lake, or pick a whole part of it below.';
}

/** The answer as it stands in the frame, before *Done*. */
type Pending = { placed: Placed | null; where: Where | undefined };

const pendingOf = (mode: ConsoleMode): Pending => ({
  placed: mode.placed ?? null,
  where: mode.kind === 'where' ? mode.where : undefined,
});

/** Where the answer it opens with is: a spot, the lake at large, or nothing yet. */
function pickedPlace(mode: ConsoleMode, body: SheetBody | null): LatLng | 'lake' | null {
  // A hazard they asked to be shown can be anywhere on the lake.
  if (mode.kind === 'look') return 'lake';
  const { placed, where } = pendingOf(mode);
  if (where?.point !== undefined) return where.point.coord;
  if (where?.sector !== undefined && where.subAreaId === undefined) return 'lake';
  if (placed === null) return null;
  if ('coord' in placed) return placed.coord;
  const pin = [...putInPins(body), ...(body?.parking ?? [])].find((p) => p.id === placed.pinId);
  return pin?.coord ?? null;
}

/** Where one of the lake's places to get on is, or `undefined` once it isn't among them. */
const pinAt = (body: SheetBody | null, id: string): LatLng | undefined =>
  putInPins(body).find((p) => p.id === id)?.coord;

const inBox = ({ lat, lng }: LatLng, b: BBox): boolean =>
  lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;

/**
 * Whether the map has been answered. How much of the lake, or which bay, is the chips' to say; a landmark
 * they chose is where to look for open water, and not yet where it is.
 */
const picked = (mode: ConsoleMode, pending: Pending, body: SheetBody | null): boolean => {
  if (mode.kind !== 'where') return pending.placed !== null;
  const { where } = pending;
  if (where?.point === undefined || (mode.marksWater && waterMeant(where, body) !== null))
    // The landmark isn't the water, but a part of the lake beside it is an answer.
    return where?.sector !== undefined && !(mode.marksWater && waterUnmarked(where, body));
  return true;
};

/** The landmark the map was opened to find the water off: clearing the spot leaves it chosen, and still to mark. */
const lookingBy = (mode: ConsoleMode) =>
  mode.kind === 'where' && mode.marksWater && mode.where?.point?.byName
    ? mode.where.point
    : undefined;

/** How the lake lies, for its parts' names; in a bay they're the bay's, and it says nothing of those. */
const partAxis = (where: Where | undefined, body: SheetBody | null) =>
  where?.subAreaId === undefined ? lakeAxis(body?.silhouette) : undefined;

const SPOT_PICKED = 'Spot picked';

const bayNamesOf = (body: SheetBody | null) =>
  Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));

/** What was picked, said back: a launch by its name, a part of the lake in its words, else the spot. */
function pickedWords(mode: ConsoleMode, pending: Pending, body: SheetBody | null): string {
  if (!picked(mode, pending, body)) {
    // A bay they chose beside the map is an answer, if not one the map gave.
    const bay = mode.kind === 'where' ? pending.where?.subAreaId : undefined;
    return answerSoFar(bay === undefined ? undefined : { subAreaId: bay }, bayNamesOf(body));
  }
  if (mode.kind === 'where') {
    const words = describeWhere(
      {
        ...(pending.where?.subAreaId !== undefined ? { subAreaId: pending.where.subAreaId } : {}),
        ...(pending.where?.sector !== undefined ? { sector: pending.where.sector } : {}),
        ...(pending.where?.point !== undefined ? { point: pending.where.point } : {}),
      },
      bayNamesOf(body),
      partAxis(pending.where, body),
    );
    return words ? `${words[0]?.toUpperCase()}${words.slice(1)}` : SPOT_PICKED;
  }
  const placed = pending.placed;
  if (placed === null || !('pinId' in placed) || body === null) return SPOT_PICKED;
  const among = mode.kind === 'lot' ? body.parking : putInPins(body);
  const pin = among.find((p) => p.id === placed.pinId);
  return pin === undefined ? SPOT_PICKED : pinWords(pin, among, body);
}

/** The marks the frame's map draws for a question, with the pending answer among them. */
function marksFor(
  mode: ConsoleMode,
  pending: Pending,
  body: SheetBody | null,
  report: SheetReport,
  /** The spot is drawn as something else (`draftOf`), so not as the photo's mark too. */
  drafted: boolean,
  /** What the report has said of other places, for a question of where something was. */
  spots: readonly InstrumentSpot[],
): InstrumentInput {
  const placed = pending.placed;
  const coord = placed !== null && 'coord' in placed ? placed.coord : undefined;
  const photos = report.photos.flatMap((p) =>
    p.placeOnMap && p.coord !== undefined ? [{ id: p.id, coord: p.coord }] : [],
  );
  return {
    polygon: body?.polygon ?? null,
    // Only what this question can be answered with, so a press can't mean the wrong kind.
    pins:
      mode.kind === 'lot'
        ? (body?.parking ?? [])
        : mode.kind === 'putIn'
          ? putInPins(body)
          : [...putInPins(body), ...(body?.parking ?? [])],
    ...(placed !== null && 'pinId' in placed ? { chosenPinId: placed.pinId } : {}),
    // Whatever's being placed: they may be about to mark one that's up already.
    hazards: instrumentHazards(body?.hazards),
    photos:
      mode.kind === 'place'
        ? [
            ...photos.filter((p) => p.id !== mode.photoId),
            ...(coord !== undefined && !drafted ? [{ id: mode.photoId, coord }] : []),
          ]
        : photos,
    ...(mode.kind === 'putIn' && coord !== undefined ? { point: coord } : {}),
    ...(spots.length > 0 ? { spots } : {}),
    ...(body?.places ? { places: body.places } : {}),
    ...(body?.hazardShapes ? { hazardShapes: body.hazardShapes } : {}),
  };
}

interface PlacingProps {
  /** The question being asked; its callbacks are run on *Done*, never on a tap. */
  mode: ConsoleMode;
  report: SheetReport;
  /** The report sheet's element: this opens inside it, over all of it. */
  container: HTMLElement | null;
  onClose: () => void;
  /** Another question's words (*Where was it?*), over the mode's own. */
  words?: { question: string; hint: string; picked: string; without: string };
  /** What to draw at the spot, when it isn't one of the map's marks. */
  draftOf?: (coord: LatLng) => FeatureCollection;
  /** Where a spot stands, when it can't be just anywhere: `null` for one that isn't taken. */
  spotFor?: (coord: LatLng) => LatLng | null;
}

/**
 * **The lake, full screen, to answer one question on** — the phone's share of what the instrument
 * does beside the sheet on a laptop (row 9): where the ice was, where you got on, where you parked,
 * where a photo was taken, where someone went through. One frame for all of them, so placing
 * anything on the lake is one thing to learn.
 *
 * A tap drops the answer and another moves it, and nothing reaches the report until *Done*: a thumb
 * that slips on the way to the shore can't change what was already said. Cancel, Esc and the
 * browser's Back (`sheetLayers`) leave this and only this, with the report as it was.
 *
 * The map is `InstrumentMap`, short-lived as ever (B03 §1.8): it holds the instrument's place while
 * it is up, so there are the region map and this one, never a third.
 */
export function PlacingFrame(props: PlacingProps) {
  const body = useFromBay(useSheetBody(props.report.sheet.waterBodyId), props.report.bayId);
  const moved = useMovedSightings();
  return <PlacingFrameView {...props} body={body} moved={moved} />;
}

/** The frame over a lake it is given: Convex-free, for the stories. */
export function PlacingFrameView({
  mode,
  report,
  body,
  container,
  onClose,
  words,
  draftOf,
  spotFor,
  moved,
}: PlacingProps & {
  body: SheetBody | null;
  /** The sightings whose hazard has been moved since, by key (`placedSpots`). */
  moved?: ReadonlySet<string | null>;
}) {
  const [glMap, setGlMap] = useState<maplibregl.Map | null>(null);
  const [partsOpen, setPartsOpen] = useState(false);
  const partsId = useId();
  const [pending, setPending] = useState<Pending>(() => pendingOf(mode));
  // A spot marked from reports is called by where it stands, and a new report can move it under a finger:
  // the place they picked is what they meant.
  const unlisted = useRef<LatLng | undefined>(undefined);
  /** The landmark their spot has just been marked too far from to be called by. */
  const [letGo, setLetGo] = useState<LetGo | null>(null);
  const hintId = useId();
  const coarse = useCoarsePointer();
  useEffect(() => holdInstrument(), []);
  useSheetLayer(onClose);

  const drafted = draftOf !== undefined;
  const behind = useBayBehind(body);
  // On what was picked before, when that isn't in the bay; a new pick never moves the map.
  const [openedOn] = useState(() => pickedPlace(mode, body));
  const bay =
    behind !== undefined && (openedOn === null || (openedOn !== 'lake' && inBox(openedOn, behind)))
      ? behind
      : undefined;
  const units = useUnits();
  // The one being asked about is the map's to move; it was where the question had it.
  const spots = useMemo(
    () => spotsBeside(placedSpots(report.sheet, units, moved), mode),
    [report.sheet, units, moved, mode],
  );
  const input = useMemo(
    () => ({
      ...marksFor(mode, pending, body, report, drafted, spots),
      ...(bay !== undefined ? { frame: bay } : {}),
    }),
    [mode, pending, body, report, drafted, spots, bay],
  );
  // The same question as the sheet asked, answered here first: what a tap means stays one rule
  // (`pickOnInstrument`), and the report hears of it on Done.
  const local = useMemo<ConsoleMode>(() => {
    const place = (placed: Placed) => setPending((p) => ({ ...p, placed }));
    switch (mode.kind) {
      case 'where':
        return {
          ...mode,
          where: pending.where,
          ...(letGo !== null ? { letGo } : {}),
          onChange: (where) => {
            setLetGo(landmarkLetGo(pending.where, where, letGo));
            setPending((p) => ({ ...p, where }));
          },
        };
      case 'putIn':
        return {
          ...mode,
          onPickPin: (pinId: string) => {
            unlisted.current = isUnlistedPutIn(pinId) ? pinAt(body, pinId) : undefined;
            place({ pinId });
          },
          onPickShore: (coord) => place({ coord }),
        };
      case 'lot':
        return { ...mode, onPickPin: (pinId: string) => place({ pinId }) };
      case 'place':
        return {
          ...mode,
          onPlace: (coord) => {
            const at = spotFor ? spotFor(coord) : coord;
            if (at !== null) place({ coord: at });
          },
        };
      default:
        return mode;
    }
  }, [mode, body, pending.where, letGo, spotFor]);

  const has = picked(mode, pending, body);
  const had = picked(mode, pendingOf(mode), body);
  // Clearing what was already there is an answer too, where the question can take one back.
  const canClear = mode.kind === 'where' || mode.onClear !== undefined;
  const done = () => {
    const placed = pending.placed;
    if (mode.kind === 'where') mode.onChange(pending.where);
    else if (placed === null) mode.onClear?.();
    else if (mode.kind === 'putIn') {
      if ('coord' in placed) mode.onPickShore(placed.coord);
      else if (unlisted.current !== undefined && pinAt(body, placed.pinId) === undefined)
        mode.onPickShore(unlisted.current);
      else mode.onPickPin(placed.pinId, 'putIn');
    } else if (mode.kind === 'lot' && 'pinId' in placed) mode.onPickPin(placed.pinId);
    else if (mode.kind === 'place' && 'coord' in placed) mode.onPlace(placed.coord);
    onClose();
  };

  const name = body?.name || (report.bodyName ?? 'The lake');
  const silhouette = body?.silhouette ?? null;
  const look = mode.kind === 'look';
  const asks =
    words ??
    (mode.kind === 'where'
      ? {
          question: mode.question,
          hint: whereHint(mode, body),
        }
      : mode.kind === 'look'
        ? { question: mode.label, hint: 'Where it was reported.' }
        : ASKS[mode.kind]);
  const offered = useMemo(() => partsToOffer(body, pending.where), [body, pending.where]);
  const draftCoord =
    pending.placed !== null && 'coord' in pending.placed ? pending.placed.coord : null;

  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="viewer"
        {...(container ? { container } : {})}
        data-slot="placing-frame"
        aria-describedby={hintId}
        className={cn(SHEET_CLIP, 'inset-0 rounded-none border-0 bg-bg')}
      >
        <div className="flex shrink-0 items-center gap-(--space-3) border-0 border-b border-solid border-line px-(--space-4) py-(--space-2_5)">
          <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
            <DialogTitle className="m-0 text-row leading-snug font-semibold text-fg">
              {asks.question}
            </DialogTitle>
            <p id={hintId} className="m-0 text-assist leading-snug text-fg2">
              {asks.hint}
            </p>
          </div>
          <Button size="sm" data-attr="placing-cancel" className="shrink-0" onClick={onClose}>
            {look ? 'Close' : 'Cancel'}
          </Button>
        </div>
        <div className={cn('relative min-h-0 flex-1', INSTRUMENT_BOX)}>
          {body?.polygon ? (
            <InstrumentMap
              input={input}
              onPick={(coord) => {
                forgetRefusedSpot();
                pickOnInstrument(local, coord, {
                  ...(glMap !== null ? { projection: mapProjection(glMap) } : {}),
                  silhouette: body.silhouette,
                  pins: input.pins,
                  landmarks: body.landmarks,
                  bays: body.bays,
                  reach: coarse ? PIN_SNAP_TOUCH_PX : PIN_SNAP_PX,
                  outline: body.polygon,
                  onRefuse: sayRefusedSpot,
                });
              }}
              onMap={setGlMap}
              aim={!look}
              {...(local.kind === 'where' &&
              glMap !== null &&
              silhouette !== null &&
              !asksForPlace(body)
                ? { onWholeLake: () => frameRing(glMap, silhouette) !== null }
                : {})}
              label={`${name}: ${asks.question}`}
              without={words?.without ?? withoutMapWords(mode)}
              className="absolute inset-0"
            >
              <InstrumentOverlay
                map={glMap}
                mode={local}
                silhouette={body.silhouette}
                lake={body}
                {...(body.frame ? { nearShoreM: body.frame.nearShoreM } : {})}
                marks={input}
                draft={draftOf !== undefined && draftCoord !== null ? draftOf(draftCoord) : null}
              />
            </InstrumentMap>
          ) : (
            <p className="m-0 p-(--space-4) text-assist text-fg3">Drawing the lake…</p>
          )}
        </div>
        {look ? null : (
          // Wraps by itself: two rows on a phone held up, one on a phone on its side.
          <div
            data-slot="placing-foot"
            className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-2) border-0 border-t border-solid border-line px-(--space-4) pt-(--space-2_5) pb-[max(var(--space-3_5),env(safe-area-inset-bottom))]"
          >
            <div className="flex min-h-btn-sm min-w-0 flex-1 basis-60 items-center gap-(--space-3)">
              <p role="status" className="m-0 min-w-0 flex-1 text-row leading-snug text-fg1">
                {has && words ? words.picked : pickedWords(mode, pending, body)}
              </p>
              {has && (canClear || !had) ? (
                <Button
                  size="sm"
                  data-attr="placing-clear"
                  onClick={() => {
                    setLetGo(null);
                    setPending((p) => ({
                      placed: null,
                      where: patchWhere(p.where, { sector: undefined, point: lookingBy(mode) }),
                    }));
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </div>
            {mode.kind === 'where' && offered.some((s) => s !== 'near_shore') ? (
              <Button
                size="sm"
                data-attr="placing-parts"
                aria-expanded={partsOpen}
                aria-controls={partsId}
                onClick={() => setPartsOpen((open) => !open)}
              >
                A part of the lake
              </Button>
            ) : null}
            {mode.kind === 'where' && mode.marksWater ? (
              <SpotSize
                where={pending.where}
                onChange={(where) => setPending((p) => ({ ...p, where }))}
              />
            ) : null}
            {letGo !== null ? (
              <p role="status" className="m-0 basis-full text-assist leading-snug text-fg2">
                {landmarkLetGoWords(letGo.name)}
              </p>
            ) : null}
            {mode.kind === 'where' && partsOpen ? (
              <fieldset
                id={partsId}
                aria-label="Which part of the lake"
                // It slides by itself rather than take the map from a short phone.
                className="m-0 flex max-h-[min(8.5rem,30dvh)] min-w-0 basis-full flex-wrap gap-(--space-1_5) overflow-y-auto border-0 p-0"
              >
                {offered.map((sector) => (
                  <SheetChip
                    key={sector}
                    compact
                    label={sectorLabel(sector, partAxis(pending.where, body))}
                    {...(pending.where?.sector === sector ? { tier: 'solid' as const } : {})}
                    onClick={() => {
                      // A part takes the spot's place, and what was said of the spot goes with it.
                      setLetGo(null);
                      setPending((p) => ({
                        ...p,
                        where: patchPart(p.where, p.where?.sector === sector ? undefined : sector),
                      }));
                    }}
                  />
                ))}
              </fieldset>
            ) : null}
            <Button
              variant="primary"
              data-attr="placing-done"
              className={`flex-1 basis-60 ${INK_PRIMARY}`}
              disabled={!has && !had}
              onClick={done}
            >
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
