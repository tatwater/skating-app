import { crossedName, isPassageExpired, type LatLng, lakePlaceLine } from '@skating/core';
import type { FeatureCollection } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { Kbd } from '@/components/kit/kbd';
import { MapModeBar } from '@/components/kit/map-controls';
import { cn } from '@/lib/utils';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import { CrossingOffer } from '../actions/CrossingOffer';
import { DrawingEditor } from '../actions/DrawingEditor';
import { CROSSING_SNAP_PX } from '../actions/drawingEdit';
import { HazardFlow, type HazardFlowResult } from '../actions/HazardFlow';
import { chooseType, drawnPoints, startDraft } from '../actions/hazardFlowModel';
import type { HazardFlowMapState } from '../actions/useHazardMap';
import type { WithoutMap } from '../map/MapBoundary';
import { useLatest } from '../map/useMapSpec';
import { CLEAR_OF_THE_DOCK, INSTRUMENT_BOX } from './InstrumentDock';
import { HEAD_ROOM_PX, LakeOverMap } from './InstrumentHead';
import { InstrumentMap } from './InstrumentMap';
import { InstrumentOverlay } from './InstrumentOverlay';
import { type InstrumentInput, instrumentHazards } from './instrumentFeatures';
import { holdInstrument } from './instrumentLease';
import { mapProjection } from './instrumentProjection';
import { keepInSight } from './keepInSight';
import { SHEET_CLIP, SHEET_FRAME } from './sheetFrame';
import { useSheetPhone } from './sheetLayout';
import { useBayBehind } from './useBayBehind';
import { type SheetBody, useSheetBody } from './useSheetBody';
import { hazardWithoutMap } from './withoutMap';

export interface HazardSheetFrameProps {
  waterBodyId: string;
  subAreaId?: string;
  /**
   * Stacked inside the report sheet (5.10.1): portaled into the report's element, inset less than
   * the report is so its edges stay in sight, covering its header (Review 4); the report's own
   * instrument gives its GL context back while this one is open.
   */
  stacked?: boolean;
  /** The report sheet's element, when stacked. */
  container?: HTMLElement | null;
  /** Left by Close, Esc, Back or Cancel — the draft kept unless Cancel threw it away. */
  onClose: () => void;
  /**
   * Filed or confirmed (`HazardFlow`'s `onDone`). Defaults to `onClose`. `asking`: filed, and the sheet
   * stays up to ask who got across it; `onClose` is what ends it then, or a second one filed.
   */
  onDone?: (result: HazardFlowResult, how: { open: boolean; asking?: boolean }) => void;
  /** Photos to start the hazard with (a report photo's *This is a hazard…*). */
  seedPhotos?: readonly File[];
  /** When it was seen (`HazardFlow`'s `seenAt`): the report's end time, when stacked on one. */
  seenAt?: number;
  /** The report it's drawn in (`HazardFlow`'s `drawnInReport`), when stacked on one. */
  drawnInReport?: string;
  /** *Confirm that one* is the report's to say (`HazardFlow`'s `onStillThere`), when stacked on one. */
  onStillThere?: (hazardId: string) => void;
}

/**
 * The mode bar on a phone held either way. On its side the map is a narrow pane on a wide screen, and
 * what to do was cut to its first words beside the mode's name: it takes the width under it there, as
 * the kit gives it on a phone held up. Exported for its story.
 */
export const PHONE_MODE_BAR =
  'flex-wrap gap-y-(--space-1) *:data-[slot=map-mode-bar-line]:order-last *:data-[slot=map-mode-bar-line]:w-full *:data-[slot=map-mode-bar-line]:pb-(--space-1)';

/**
 * Report a hazard in **the New report sheet's frame** (B03 §5/§6; Review 2: "the map on the left,
 * only the hazard's questions on the right") — one composition for both doors:
 *
 * - **standalone** (`?act=hazard` on a lake): a sheet over the page, as the report sheet sits.
 * - **stacked** (5.10.1): inside the report, over its header, the report unchanged behind it.
 *
 * The left is an instrument of its own — **a short-lived MapLibre instance**, never the region map —
 * framed on the lake with its launches and live hazards; the flow's map state (J's `stacked`
 * contract) arrives through `onMapState`: the mode bar, the draft drawn over the map, the click
 * fed to the flow while it is placing. The right is J's flow, its questions only.
 *
 * **One Esc per screen**: with something being drawn, the flow takes Esc and puts the drawing down.
 * Otherwise the frame's dialog does (a nested dialog stacks above the report's), and leaves through
 * the flow's own way out, as Close does at any time.
 */
export function HazardSheetFrame({
  waterBodyId,
  subAreaId,
  stacked = false,
  container,
  onClose,
  onDone,
  seedPhotos,
  seenAt,
  drawnInReport,
  onStillThere,
}: HazardSheetFrameProps) {
  const body = useSheetBody(waterBodyId);
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [mapState, setMapState] = useState<HazardFlowMapState | null>(null);
  const instrument = useMemo(() => ({ onMapState: setMapState }), []);

  // Stacked, this sheet's map replaces the report's while it's open: two GL contexts, never three.
  useEffect(() => (stacked ? holdInstrument() : undefined), [stacked]);

  // While the flow is placing, a narrow frame gives the map more of the column.
  const placing = useHazardDraftStore((s) => s.draft?.placing === true);
  // A seed lands once the flow's draft is this lake's, and only once: a draft that comes back with
  // the photo already on it isn't given it again.
  const ready = useHazardDraftStore((s) => s.bound && s.draft?.waterBodyId === waterBodyId);
  const seeded = useRef(false);
  useEffect(() => {
    if (!ready || seeded.current || !seedPhotos || seedPhotos.length === 0) return;
    seeded.current = true;
    const store = useHazardDraftStore.getState();
    const added = seedPhotos.filter((file) => !store.photoFiles.includes(file));
    store.setPhotoFiles([...store.photoFiles, ...added]);
  }, [ready, seedPhotos]);

  // Every way out runs once: the flow's leave (which closes this) and a direct close race on Esc.
  const exitRef = useRef<() => void>(onClose);
  exitRef.current = mapState?.onLeave ?? onClose;

  // A ridge or a crack that has just gone up is asked about before this closes: did anyone cross it?
  const [crossable, setCrossable] = useState<HazardFlowResult | null>(null);
  const [round, setRound] = useState(0);
  const onFlowDone = (result: HazardFlowResult, how: { open: boolean }) => {
    const { type, seenAt = Date.now() } = result;
    const ask =
      how.open &&
      result.outcome === 'filed' &&
      type !== undefined &&
      crossedName(type) !== null &&
      !isPassageExpired('ridge_crossing', seenAt, Date.now());
    if (ask) {
      // Theirs already: carried on with, and nothing to close yet.
      onDone?.(result, { open: false, asking: true });
      setCrossable(result);
    } else if (onDone) onDone(result, how);
    else if (how.open) onClose();
  };
  const markCrossing = () => {
    // Crossed when the ridge was seen, until they say otherwise: their answer about it carries over, and
    // so does the start of a draft left long enough to go by that.
    const { seenAt: ridgeSeenAt, seen, hazardId } = crossable ?? {};
    useHazardDraftStore.getState().setDraft({
      ...chooseType(startDraft(waterBodyId, stacked), 'ridge_crossing'),
      ...(hazardId !== undefined ? { crossesHazardId: hazardId } : {}),
      ...(seen !== undefined
        ? { seen }
        : ridgeSeenAt !== undefined
          ? { startedAt: ridgeSeenAt }
          : {}),
    });
    setCrossable(null);
    setRound((n) => n + 1);
  };

  return (
    <HazardMapSheet
      ref={setFrame}
      body={body}
      {...(subAreaId !== undefined ? { subAreaId } : {})}
      stacked={stacked}
      {...(container !== undefined ? { container } : {})}
      placing={placing}
      mapState={mapState}
      capturing={mapState?.capturing === true}
      onExit={() => exitRef.current()}
    >
      {crossable?.type !== undefined ? (
        <CrossingOffer type={crossable.type} onMark={markCrossing} onDone={onClose} />
      ) : (
        <HazardFlow
          key={round}
          waterBodyId={waterBodyId}
          {...(subAreaId !== undefined ? { subAreaId } : {})}
          stacked={stacked}
          instrument={instrument}
          container={frame}
          onClose={onClose}
          onDone={onFlowDone}
          {...(seenAt !== undefined ? { seenAt } : {})}
          {...(drawnInReport !== undefined ? { drawnInReport } : {})}
          {...(onStillThere !== undefined ? { onStillThere } : {})}
        />
      )}
    </HazardMapSheet>
  );
}

/**
 * The sheet a hazard is drawn in, whoever's drawing it is: the dialog, the lake on a map of its own with
 * the handles and the mode bar over it, and the questions beside it (`children`). What the drawing wants
 * of the map comes in `mapState`.
 */
export function HazardMapSheet({
  ref,
  body,
  subAreaId,
  title = 'Report a hazard',
  asideLabel,
  mapLabel = 'where the hazard is',
  without,
  stacked = false,
  container,
  ownsAddress = !stacked,
  placing,
  mapState,
  stood,
  capturing,
  onExit,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  body: SheetBody | null;
  subAreaId?: string;
  /** What the sheet is for: its name, and what's written at its top left. */
  title?: string;
  /** What the pane beside the map is about, and what the map shows, for someone hearing them. */
  asideLabel?: string;
  mapLabel?: string;
  /** What the map's place says if it can't start, when it isn't a new hazard that's being drawn. */
  without?: WithoutMap;
  stacked?: boolean;
  container?: HTMLElement | null;
  /** The address opened it, or what's in it answers Back by itself: the kit leaves Back alone. */
  ownsAddress?: boolean;
  /** The map is being drawn on: a narrow frame gives it the larger share. */
  placing: boolean;
  mapState: HazardFlowMapState | null;
  /** Where a mark with no handles to it was as this opened. */
  stood?: readonly LatLng[];
  /** A second tap is part of the drawing, never a zoom. */
  capturing: boolean;
  /** Close, and Esc once nothing on the map wants it. */
  onExit: () => void;
  children: ReactNode;
}) {
  const phone = useSheetPhone();
  const [glMap, setGlMap] = useState<maplibregl.Map | null>(null);
  // A second tap right after the first isn't another point, and it isn't a zoom either: the map would
  // jump from under the drawing.
  useEffect(() => {
    if (glMap === null || !capturing) return;
    glMap.doubleClickZoom.disable();
    return () => glMap.doubleClickZoom.enable();
  }, [glMap, capturing]);

  // The questions take room from the map as a phone's spot goes down, and what was drawn stays in it.
  const drawn = useLatest(mapState?.draft?.data);
  useEffect(() => {
    if (glMap === null) return;
    const onResize = () => {
      if (drawn.current) keepInSight(glMap, drawn.current);
    };
    glMap.on('resize', onResize);
    return () => void glMap.off('resize', onResize);
  }, [glMap, drawn]);

  const frameOn = useBayBehind(body, subAreaId);
  // What was drawn before it was opened: a draft come back to, a hazard being moved. Never what's drawn
  // here, which was put down in sight.
  const [drawnBefore, setDrawnBefore] = useState<readonly LatLng[] | null>(null);
  if (drawnBefore === null && mapState?.draft != null)
    setDrawnBefore(mapState.drawing ? drawnPoints(mapState.drawing.draft) : (stood ?? []));
  const input: InstrumentInput = useMemo(
    () => ({
      polygon: body?.polygon ?? null,
      ...(frameOn !== undefined ? { frame: frameOn } : {}),
      chosen: drawnBefore ?? [],
      pins: [...(body?.putIns ?? []), ...(body?.parking ?? [])],
      hazards: instrumentHazards(body?.hazards),
      photos: [],
      ...(body?.hazardShapes ? { hazardShapes: body.hazardShapes } : {}),
      ...(body?.places ? { places: body.places } : {}),
    }),
    [body, frameOn, drawnBefore],
  );
  const onPick = (coord: LatLng) => {
    if (!mapState?.capturing || glMap === null) return;
    if (drawnBefore === null) setDrawnBefore([]);
    const { pxPerMeter } = mapProjection(glMap);
    mapState.onCapture(coord, CROSSING_SNAP_PX / pxPerMeter);
  };
  const name = body?.name ?? '';

  return (
    <Dialog
      open
      ownsAddress={ownsAddress}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'escape-key') onExit();
      }}
    >
      <DialogContent
        ref={ref}
        size="viewer"
        {...(stacked && container ? { container } : {})}
        data-slot="hazard-sheet"
        data-stacked={stacked ? '' : undefined}
        className={cn(
          SHEET_CLIP,
          'bg-bg',
          // A phone has no room to inset it: the frame takes the screen either way.
          stacked ? 'top-3.5 right-4.5 bottom-3.5 left-4.5 max-md:inset-0' : SHEET_FRAME,
          // Nor has one on its side, where the gaps would come out of 390 px of height.
          'pointer-coarse:[@media(height<31.25rem)]:inset-0',
        )}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <HazardSheetChrome
          name={name}
          {...(body?.place !== undefined ? { place: lakePlaceLine(body.place) } : {})}
          asking={mapState?.mode != null}
          title={title}
          {...(asideLabel !== undefined ? { asideLabel } : {})}
          placing={placing}
          onClose={onExit}
          map={
            body?.polygon ? (
              <InstrumentMap
                input={input}
                onPick={onPick}
                onMap={setGlMap}
                aim={mapState?.capturing === true}
                headRoom={HEAD_ROOM_PX}
                label={`${name}: ${mapLabel}`}
                without={without ?? hazardWithoutMap(mapState, stacked)}
                className={cn('absolute inset-0', mapState?.capturing && 'cursor-crosshair')}
              >
                <InstrumentOverlay
                  map={glMap}
                  mode={null}
                  silhouette={null}
                  marks={input}
                  headRoom={HEAD_ROOM_PX}
                  draft={
                    mapState?.draft
                      ? mapState.drawing === null
                        ? mapState.draft.data
                        : footprintsOf(mapState.draft.data)
                      : null
                  }
                />
                {mapState?.drawing ? <DrawingEditor map={glMap} {...mapState.drawing} /> : null}
                {mapState?.mode ? (
                  <MapModeBar
                    mode={mapState.mode.mode}
                    className={cn(CLEAR_OF_THE_DOCK, phone && PHONE_MODE_BAR)}
                    step={mapState.mode.step}
                    // On a phone the pane has its own Done and there's no Esc to press: a button
                    // here only squeezed the line that says what to do.
                    {...(phone
                      ? {}
                      : {
                          onExit: mapState.onExitMode,
                          exitLabel: mapState.mode.exitLabel ?? 'Done',
                        })}
                  >
                    {mapState.mode.line}
                  </MapModeBar>
                ) : null}
              </InstrumentMap>
            ) : (
              <p className="m-0 p-(--space-6) text-assist text-fg3">Drawing the lake…</p>
            )
          }
        >
          {children}
        </HazardSheetChrome>
      </DialogContent>
    </Dialog>
  );
}

/** The draft's shading alone: its points are the handles' to draw, where it has any. */
function footprintsOf(data: FeatureCollection): FeatureCollection {
  return { ...data, features: data.features.filter((f) => f.geometry.type !== 'Point') };
}

/**
 * The frame's drawing, Convex-free (stories, render-compare): the top bar — *Report a hazard*, and
 * Close with its Esc — then the lake on the left with its name over it and the questions on the right,
 * the report sheet's two panes at the report sheet's widths. The lake is named once: there's one hazard
 * on one lake here, so the name in the bar was a tab with nothing to switch to.
 *
 * **Narrow** (the frame under 48 rem — a phone, row 9): one column, measured on the frame itself
 * (a container query), so it holds stacked or standalone. The map on top — more of the column while
 * the flow is placing, the question pane still below it, since the line's Undo and Done live there —
 * and the questions full-width under it.
 */
export function HazardSheetChrome({
  name,
  place = '',
  asking = false,
  title = 'Report a hazard',
  asideLabel = 'The hazard',
  placing = false,
  onClose,
  map,
  children,
}: {
  name: string;
  /** Its towns and state, under its name. */
  place?: string;
  /** The map has its mode bar up, saying what to do: the name gives it the map's top. */
  asking?: boolean;
  /** What the sheet is, at its top left. */
  title?: string;
  /** What the pane beside the map is about. */
  asideLabel?: string;
  /** The flow is placing: a narrow frame gives the map the larger share. */
  placing?: boolean;
  onClose: () => void;
  map: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="hazard-sheet-chrome"
      className="@container/hazard flex size-full min-h-0 flex-col"
    >
      <div
        data-slot="hazard-sheet-top"
        className="flex h-13 shrink-0 items-stretch border-0 border-b border-solid border-line pl-(--space-5_5) @max-3xl/hazard:pl-(--space-4)"
      >
        <span className="min-w-0 self-center text-kick leading-tight font-medium tracking-head text-fg2 uppercase">
          {title}
        </span>
        <div className="ml-auto flex shrink-0 items-center pr-(--space-3_5) pl-(--space-2)">
          <Button size="sm" data-attr="hazard-sheet-close" onClick={onClose}>
            Close
            <Kbd variant="dim" aria-hidden="true">
              Esc
            </Kbd>
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 @max-3xl/hazard:flex-col">
        <section
          aria-label="The lake"
          data-placing={placing ? '' : undefined}
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col border-0 border-r border-solid border-line',
            '@max-3xl/hazard:flex-none @max-3xl/hazard:border-r-0 @max-3xl/hazard:border-b',
            placing ? '@max-3xl/hazard:h-[58%]' : '@max-3xl/hazard:h-[40%]',
          )}
        >
          <div className={cn('relative min-h-0 flex-1', INSTRUMENT_BOX)}>
            {map}
            {asking || name === '' ? null : (
              <LakeOverMap
                name={name}
                {...(place !== ''
                  ? {
                      place: <span className="text-assist leading-tight text-fg2">{place}</span>,
                    }
                  : {})}
              />
            )}
          </div>
        </section>
        <aside
          aria-label={asideLabel}
          className={cn(
            'relative flex w-[29.25rem] shrink-0 flex-col overflow-y-auto px-(--space-6) pt-(--space-5_5)',
            '@max-3xl/hazard:min-h-0 @max-3xl/hazard:w-full @max-3xl/hazard:flex-1 @max-3xl/hazard:px-(--space-4) @max-3xl/hazard:pt-(--space-4)',
            // The flow's foot (Cancel, Post hazard) rests at the pane's foot, as the report's does.
            '[&>[data-slot=hazard-flow]]:min-h-full [&_[data-slot=hazard-flow-foot]]:sticky [&_[data-slot=hazard-flow-foot]]:bottom-0 [&_[data-slot=hazard-flow-foot]]:mt-auto [&_[data-slot=hazard-flow-foot]]:bg-bg [&_[data-slot=hazard-flow-foot]]:pb-(--space-4)',
            // One column: the foot covers what scrolls behind it to the pane's edges, brackets included.
            '@max-3xl/hazard:[&_[data-slot=hazard-flow-foot]]:z-1 @max-3xl/hazard:[&_[data-slot=hazard-flow-foot]]:-mx-(--space-4) @max-3xl/hazard:[&_[data-slot=hazard-flow-foot]]:px-(--space-4)',
          )}
        >
          {children}
        </aside>
      </div>
    </div>
  );
}
