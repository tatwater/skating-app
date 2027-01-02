import {
  asksForPlace,
  lakeAxis,
  NEAR_SHORE_STROKE_PX,
  type Projection,
  partsToOffer,
  patchPart,
  ringsToPath,
  type SilhouetteData,
  sectorHighlightPath,
  sectorLabel,
  type Where,
  type WhereLake,
  type WherePoint,
} from '@skating/core';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { MAP_KEY_PX } from '../../kit/map-key';
import { HazardMark, LotMark, MARK_BOX, PhotoMark, PutInMark } from '../../kit/map-marks';
import { placeHazards, worstTone } from '../map/hazardCrowds';
import { FINGER_ROOM } from '../map/MapMarksLayer';
import type { ConsoleMode } from './ConsoleMode';
import {
  type InstrumentInput,
  type InstrumentMark,
  type InstrumentMarksInput,
  type InstrumentPin,
  type InstrumentSpot,
  instrumentKeyKinds,
  instrumentMarks,
  pointedPinId,
} from './instrumentFeatures';
import {
  atKnownBay,
  instrumentRing,
  lakeReachPx,
  RING_CLEAR_PX,
  RING_LABEL_OFFSET_PX,
} from './instrumentPick';
import { mapProjection, type ProjectingMap } from './instrumentProjection';
import { useMapAim } from './mapAim';
import { usePlaceFraming } from './placeFraming';

/** What the overlay listens to on the map: the camera and the frame. */
export interface OverlayMap extends ProjectingMap {
  on(type: 'move' | 'resize', listener: () => void): unknown;
  off(type: 'move' | 'resize', listener: () => void): unknown;
  /** The camera, for the where mode's framing (absent on a map that can't move). */
  getZoom?(): number;
  jumpTo?(camera: { center: { lng: number; lat: number }; zoom: number }): unknown;
  getMinZoom?(): number;
  setMinZoom?(zoom: number): unknown;
  /** Slides there; at once for anyone who asks for less motion. */
  easeTo?(camera: { center: { lng: number; lat: number }; zoom?: number }): unknown;
}

/** Room between the frame's edge and the lake in the where mode: the ring, its letters, a gap. */
export const RING_ROOM_PX = 48;

/** From the lake's farthest shore out to the ring's letters, px. */
const RING_LABEL_PX = RING_CLEAR_PX + RING_LABEL_OFFSET_PX;

/** What the zoom column takes of the frame's right side, and half a pair of letters clear of it, px. */
const ZOOM_COLUMN_PX = 56 + 11;

/**
 * How far from its middle a frame this wide lets the lake reach: on a phone the northeast letters would
 * otherwise come out under the zoom buttons. `headRoom` is what lies over the frame's top, px; the map's
 * key lies along its foot, and the south letter would print on it.
 */
export const ringReachPx = (
  { width, height }: Pick<Projection, 'width' | 'height'>,
  headRoom = 0,
): number =>
  Math.min(
    Math.min(width, height - headRoom - MAP_KEY_PX) / 2 - RING_ROOM_PX,
    (width / 2 - ZOOM_COLUMN_PX) * Math.SQRT2 - RING_LABEL_PX,
  );

/**
 * The camera that puts the lake inside the ring (5.13): centered on its origin, zoomed so its
 * farthest shore sits `ringReachPx` from the middle — the board draws the lake
 * smaller in the where mode for exactly this. It's centered in what the frame's top and the key leave. `null` when there is nothing to frame.
 */
export function ringCamera(
  projection: Projection,
  silhouette: SilhouetteData,
  zoom: number,
  headRoom = 0,
): { center: { lng: number; lat: number }; zoom: number } | null {
  const far = lakeReachPx(projection, silhouette);
  const target = ringReachPx(projection, headRoom);
  if (!(far > 0) || !(target > 0)) return null;
  const closer = Math.log2(target / far);
  // Half of what one end takes more than the other, as it measures on this camera: the one it's for is
  // `target / far` closer in.
  const [x, y] = projection.toXY([silhouette.origin.lng, silhouette.origin.lat]);
  const [lng, lat] = projection.fromXY([x, y - ((headRoom - MAP_KEY_PX) / 2) * (far / target)]);
  return { center: { lng, lat }, zoom: zoom + closer };
}

/** Where a map was left by the last framing of its ring, whether as it was asked for or by the button. */
const ringFramedAt = new WeakMap<OverlayMap, Camera>();

/** What lies over a map's top, px, where that may depend on how wide the pane is. */
type HeadRoom = number | ((paneWidth: number) => number);

/**
 * Puts the lake inside the ring, letting the map further out first where the ring needs more room than
 * the map gives by itself (`furthestOut`): a long lake in a low, wide frame.
 */
export function frameRing(
  map: OverlayMap,
  silhouette: SilhouetteData,
  headRoom: HeadRoom = 0,
): { center: { lng: number; lat: number }; zoom: number } | null {
  if (!map.getZoom || !map.jumpTo) return null;
  const projection = mapProjection(map);
  const head = typeof headRoom === 'number' ? headRoom : headRoom(projection.width);
  const camera = ringCamera(projection, silhouette, map.getZoom(), head);
  if (camera === null) return null;
  if (map.getMinZoom && camera.zoom < map.getMinZoom()) map.setMinZoom?.(Math.max(0, camera.zoom));
  map.jumpTo(camera);
  ringFramedAt.set(map, { center: map.getCenter(), zoom: map.getZoom() });
  return camera;
}

/**
 * While the where mode is open, the lake sits inside the ring; leaving, the camera comes back. The ring
 * goes round the lake, not the frame, so a frame that changes size (a phone turned on its side) is framed
 * again, unless the person has moved the map since and not asked for the whole lake back.
 */
function useRingFraming(
  map: OverlayMap | null,
  silhouette: SilhouetteData | null,
  on: boolean,
  headRoom: HeadRoom,
) {
  useEffect(() => {
    if (!on || map === null || silhouette === null || !map.getZoom || !map.jumpTo) return;
    const cameraNow = () => ({ center: map.getCenter(), zoom: map.getZoom?.() ?? 0 });
    const before = cameraNow();
    const floor = map.getMinZoom?.();
    ringFramedAt.delete(map);
    const frame = () => {
      const framed = ringFramedAt.get(map);
      if (framed !== undefined && !sameCamera(framed, cameraNow())) return;
      frameRing(map, silhouette, headRoom);
    };
    frame();
    map.on('resize', frame);
    return () => {
      map.off('resize', frame);
      if (!ringFramedAt.delete(map)) return;
      // The map may already be gone (the sheet closing, a stacked sheet taking the slot).
      try {
        // The limit first: MapLibre says nothing of it, and *Zoom out* reads it as the map moves.
        if (floor !== undefined) map.setMinZoom?.(Math.min(floor, before.zoom));
        map.jumpTo?.(before);
      } catch {
        // Nothing to put back on a removed map.
      }
    };
  }, [map, silhouette, on, headRoom]);
}

type Camera = { center: { lng: number; lat: number }; zoom: number };
const sameCamera = (a: Camera, b: Camera) =>
  Math.abs(a.zoom - b.zoom) < 1e-6 &&
  Math.abs(a.center.lng - b.center.lng) < 1e-9 &&
  Math.abs(a.center.lat - b.center.lat) < 1e-9;

/** The camera as a projection, rebuilt whenever the map moves or the pane resizes. */
export function useMapProjection(map: OverlayMap | null): Projection | null {
  const [projection, setProjection] = useState<Projection | null>(null);
  useEffect(() => {
    if (map === null) {
      setProjection(null);
      return;
    }
    const sync = () => setProjection(mapProjection(map));
    sync();
    map.on('move', sync);
    map.on('resize', sync);
    return () => {
      map.off('move', sync);
      map.off('resize', sync);
    };
  }, [map]);
  return projection;
}

/**
 * What the instrument draws over its map: its marks, always — the region map's own square marks
 * (`MapMarks`), placed on the camera's projection — and in a sub-mode (B03 §5, boards 5.13–5.15,
 * and the hazard draft of 5.10.1 / 3.2–3.6) an SVG laid on the MapLibre canvas, in screen pixels
 * from core's silhouette helpers, so the ring, the wash and the shore read exactly as the old lake
 * did:
 *
 * - **where**: the compass ring outside the lake, the chip's sector lit (several chips may light
 *   several); the part it names washed on the water; the point the author placed, with its radius.
 *   The arcs take a click (the chips beside are the keyboard's way); the water passes through to
 *   the map, where a click is a point. A lake too long for its parts has no ring: the map goes to the
 *   place they name instead (`usePlaceFraming`), as it does on any lake for a bay.
 * - **put-in**, **lot**: every launch and lot at full strength, the chosen one bracketed and named.
 * - **look**: the hazard being asked about, bracketed, the rest stepped back.
 * - **draft**: the hazard being drawn — its footprint and its corners.
 *
 * In any mode or none, a chip beside the map pointing at a pin (`highlightPinId`: a launch or lot
 * chip hovered or focused) brackets that pin and names it, and every other mark recedes — never
 * below half, so a receded hazard still reads as one (D3).
 *
 * Nothing here is a verdict on the ice (D3): a lit sector is where the author looked.
 */
export function InstrumentOverlay({
  map,
  mode,
  silhouette,
  lake = null,
  nearShoreM,
  marks,
  draft,
  highlightPinId = null,
  headRoom = 0,
}: {
  map: OverlayMap | null;
  mode: ConsoleMode | null;
  silhouette: SilhouetteData | null;
  /** The lake itself, for a question of where on it; without one, it's as short as any. */
  lake?: WhereLake | null;
  /** How far out *near shore* goes on this lake (`SectorFrame`). */
  nearShoreM?: number;
  /** The launches and lots (and the chosen one), the hazards, the placed photos, the hand-set point. */
  marks: InstrumentMarksInput & Pick<InstrumentInput, 'track'>;
  draft?: FeatureCollection | null;
  /** The pin a chip beside the map is pointing at (`ConsoleMode`'s `highlightPinId`). */
  highlightPinId?: string | null;
  /** What lies over the map's top, px: the ring is framed clear of it. */
  headRoom?: HeadRoom;
}) {
  const projection = useMapProjection(map);
  const clipId = useId();
  useRingFraming(map, silhouette, mode?.kind === 'where' && !asksForPlace(lake), headRoom);
  usePlaceFraming(
    map,
    lake,
    mode,
    headRoom,
    silhouette && {
      shown: (on) => ringFramedAt.has(on),
      show: (on) => frameRing(on, silhouette, headRoom),
      of: silhouette,
    },
  );
  if (projection === null) return null;
  const where = mode?.kind === 'where' ? mode : null;
  const putIn = mode?.kind === 'putIn' || mode?.kind === 'lot';
  const showDraft = draft !== undefined && draft !== null && draft.features.length > 0;
  const all = instrumentMarks(marks);
  const spots = marks.spots ?? [];
  // *look* points at a hazard, which a chip beside the map never does.
  const pointed = mode?.kind === 'look' ? mode.hazardId : pointedPinId(all, highlightPinId);
  // One name at a time: a pointed pin takes the lockup from the chosen one, so two never collide.
  const named = pointed ?? (putIn ? marks.chosenPinId : undefined);
  return (
    <>
      <InstrumentMarks
        projection={projection}
        all={all}
        pinChosen={marks.chosenPinId !== undefined}
        mode={mode}
        pointed={pointed}
      />
      {showDraft ? (
        // Over the marks and under everything pressed: the handles of what's drawn, and the map's own controls.
        <svg
          data-slot="instrument-draft-layer"
          aria-hidden
          width={projection.width}
          height={projection.height}
          viewBox={`0 0 ${projection.width} ${projection.height}`}
          className="pointer-events-none absolute inset-0 z-(--z-raised) size-full overflow-visible"
        >
          <Draft projection={projection} draft={draft} />
        </svg>
      ) : null}
      {where !== null || named !== undefined || spots.length > 0 ? (
        <svg
          data-slot="instrument-overlay"
          aria-hidden
          width={projection.width}
          height={projection.height}
          viewBox={`0 0 ${projection.width} ${projection.height}`}
          className="pointer-events-none absolute inset-0 z-(--z-plate) size-full overflow-visible"
        >
          {where && silhouette ? (
            <WhereLayer
              projection={projection}
              silhouette={silhouette}
              lake={lake}
              nearShoreM={nearShoreM}
              where={where.where}
              clipId={clipId}
              keyed={instrumentKeyKinds(marks).length > 0}
              onSector={(sector) =>
                where.onChange(
                  patchPart(where.where, where.where?.sector === sector ? undefined : sector),
                )
              }
            />
          ) : null}
          {spotWords(projection, spots, where?.where?.point).map(({ spot, words, at }) => (
            <PlacedPoint
              key={spot.id}
              projection={projection}
              point={spot.point}
              words={words}
              at={at}
            />
          ))}
          {where?.where?.point ? (
            <PlacedPoint
              projection={projection}
              point={where.where.point}
              words={where.where.point.name}
            />
          ) : null}
          {named !== undefined ? (
            <PinLockup
              projection={projection}
              pins={marks.pins}
              pinId={named}
              chosenPinId={marks.chosenPinId}
            />
          ) : null}
        </svg>
      ) : null}
    </>
  );
}

const HALF = MARK_BOX / 2;

/**
 * The marks, as the region map draws them, each a box centered on its point; a
 * click on one is a click on the map there, where `pickOnInstrument` snaps it to a launch, and they
 * take the pointer only for the map to know two quick ones on a mark from two on the water. A chosen launch or lot is
 * the larger mark and the rest recede; in the put-in mode every launch is at full strength and the
 * other marks recede; in the where mode every mark does but the hazards, which are what the answer may
 * be on. Hazards too close to tell apart are one mark with how many, as the region map has them. A pin a chip is
 * pointing at overrides all of that: it alone is bracketed and at full strength, drawn over the rest.
 */
function InstrumentMarks({
  projection,
  all,
  pinChosen,
  mode,
  pointed,
}: {
  projection: Projection;
  all: readonly InstrumentMark[];
  /** A launch or lot is chosen: the others recede behind it. */
  pinChosen: boolean;
  mode: ConsoleMode | null;
  pointed: string | null;
}) {
  // A press on one places what a press beside it would, so it has the map's own crosshair then (D787).
  const aim = useMapAim();
  const putIn = mode?.kind === 'putIn' || mode?.kind === 'lot';
  const quiet = mode?.kind === 'where';
  const hazards = all.flatMap((m) =>
    m.kind === 'hazard' ? [{ id: m.id, tone: m.tone, ...m.coord }] : [],
  );
  const placed = new Map(
    placeHazards(
      ([lng, lat]) => {
        const [x, y] = projection.toXY([lng, lat]);
        return { x, y };
      },
      hazards,
      pointed,
    ).map((each) => [each.id, each]),
  );
  return (
    <div
      data-slot="instrument-marks"
      data-lit={putIn ? '' : undefined}
      aria-hidden
      className="pointer-events-none absolute inset-0 z-(--z-raised) overflow-clip"
    >
      {all.map((mark) => {
        const crowd = mark.kind === 'hazard' ? placed.get(mark.id) : undefined;
        // One of those another's mark counts.
        if (mark.kind === 'hazard' && crowd === undefined) return null;
        const [x, y] = crowd
          ? [crowd.x, crowd.y]
          : projection.toXY([mark.coord.lng, mark.coord.lat]);
        const pin = mark.kind === 'putIn' || mark.kind === 'parking' || mark.kind === 'point';
        const isPointed = pointed !== null && mark.id === pointed;
        const dim =
          pointed !== null
            ? !isPointed
            : (quiet && mark.kind !== 'hazard') ||
              (putIn ? !pin : pin && pinChosen && !mark.chosen);
        const highlight = pointed !== null ? isPointed : putIn && mark.chosen;
        return (
          <span
            key={`${mark.kind}:${mark.id}`}
            data-pin={mark.id}
            data-chosen={mark.chosen ? '' : undefined}
            data-pointed={isPointed ? '' : undefined}
            className={cn(
              'pointer-events-auto absolute top-0 left-0',
              aim ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
              FINGER_ROOM,
            )}
            style={{
              transform: `translate(${x - HALF}px, ${y - HALF}px)`,
              // Over its neighbors: a launch beside a lot must not hide the one being checked.
              ...(isPointed ? { zIndex: 1 } : {}),
            }}
          >
            {crowd !== undefined && crowd.ids.length > 1 ? (
              <HazardMark
                tone={worstTone(hazards.filter((h) => crowd.ids.includes(h.id)))}
                count={crowd.ids.length}
                spread={crowd.spread}
                dim={dim}
                highlight={highlight}
              />
            ) : (
              <InstrumentMarkGlyph mark={mark} dim={dim} highlight={highlight} />
            )}
          </span>
        );
      })}
    </div>
  );
}

function InstrumentMarkGlyph({
  mark,
  dim,
  highlight,
}: {
  mark: InstrumentMark;
  dim: boolean;
  highlight: boolean;
}) {
  const state = { dim, highlight };
  switch (mark.kind) {
    case 'hazard':
      return <HazardMark tone={mark.tone} {...state} />;
    case 'parking':
      return <LotMark big={mark.chosen} {...state} />;
    case 'photo':
      return <PhotoMark {...state} />;
    default:
      // A launch, or the shore point the author set for somewhere else.
      return <PutInMark big={mark.chosen} {...state} />;
  }
}

function WhereLayer({
  projection,
  silhouette,
  lake,
  nearShoreM = 0,
  where,
  clipId,
  keyed,
  onSector,
}: {
  projection: Projection;
  silhouette: SilhouetteData;
  lake: WhereLake | null;
  nearShoreM: number | undefined;
  where: Where | undefined;
  clipId: string;
  /** The map has its key along its foot. */
  keyed: boolean;
  onSector: (sector: NonNullable<Where['sector']>) => void;
}) {
  const unringed = asksForPlace(lake) || atKnownBay(lake?.bays, where);
  const ring = unringed ? null : instrumentRing(projection, silhouette);
  const offered = partsToOffer(lake ?? { ...NO_PLACES, silhouette });
  const outline = ringsToPath(silhouette.rings, projection);
  const sector = where?.sector;
  // In a bay the words are the bay's own north or shore, which the lake's isn't.
  const inBay = where?.subAreaId !== undefined;
  const wash = sector && !inBay ? sectorHighlightPath(silhouette, sector, projection) : null;
  const axis = inBay ? undefined : lakeAxis(silhouette);
  return (
    // Never over the map's key, wherever the map has been moved to: not to be read there, nor pressed.
    <g data-slot="instrument-where" clipPath={`url(#${clipId}-key)`}>
      <defs>
        <clipPath id={`${clipId}-key`}>
          <rect
            width={projection.width}
            height={Math.max(0, projection.height - (keyed ? MAP_KEY_PX : 0))}
          />
        </clipPath>
        <clipPath id={clipId}>
          <path d={outline} clipRule="evenodd" />
        </clipPath>
      </defs>
      {wash ? (
        <g clipPath={`url(#${clipId})`}>
          <path data-slot="instrument-wash" d={wash} fill="var(--acc-wash-strong)" />
        </g>
      ) : null}
      {sector === 'near_shore' && !inBay ? (
        // Half of the stroke falls on land, where the clip takes it.
        <path
          data-slot="instrument-near-shore"
          clipPath={`url(#${clipId})`}
          d={outline}
          fill="none"
          stroke="var(--acc-wash-strong)"
          strokeWidth={Math.max(NEAR_SHORE_STROKE_PX, 2 * nearShoreM * projection.pxPerMeter)}
          strokeLinejoin="round"
        />
      ) : null}
      {ring ? (
        <g data-slot="instrument-ring">
          {ring.segments.map((seg) => {
            const lit = seg.sector === sector;
            // A word this lake's shape gives no one place to has no arc either.
            if (!lit && !offered.includes(seg.sector)) return null;
            return (
              <g key={seg.sector}>
                {/* A wide, invisible stroke under the arc: the arc itself is too thin to hit. */}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: the ring is the pointer's shortcut (aria-hidden); the sector chips beside the map are the keyboard's way. */}
                <path
                  d={seg.d}
                  data-sector={seg.sector}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  className="pointer-events-auto cursor-pointer"
                  onClick={() => onSector(seg.sector)}
                />
                <path
                  d={seg.d}
                  fill="none"
                  stroke={lit ? 'var(--acc)' : 'var(--acc-wash-strong)'}
                  strokeWidth={RING_BAND_PX}
                  style={lit ? { filter: 'drop-shadow(0 0 6px var(--acc-glow))' } : undefined}
                />
                <text
                  x={seg.label[0]}
                  y={seg.label[1] + 4}
                  textAnchor="middle"
                  fontFamily="var(--family-mono)"
                  fontSize={11}
                  fill={lit ? 'var(--acc)' : 'var(--fg3)'}
                >
                  {seg.sector}
                </text>
                {lit ? (
                  <SectorName
                    ring={ring}
                    sector={seg.sector}
                    name={sectorLabel(seg.sector, axis)}
                  />
                ) : null}
              </g>
            );
          })}
        </g>
      ) : null}
    </g>
  );
}

const NO_PLACES = { polygon: null, bays: [], landmarks: [] };

/** The ring's band, px: a band the pointer can find, as the board draws it. */
const RING_BAND_PX = 12;

/** The lit sector's name inside the ring, by its arc ("South end"), as the board writes it. */
function SectorName({
  ring,
  sector,
  name,
}: {
  ring: { cx: number; cy: number; r: number };
  sector: NonNullable<Where['sector']>;
  name: string;
}) {
  const bearing = COMPASS_BEARINGS[sector as keyof typeof COMPASS_BEARINGS];
  if (bearing === undefined) return null;
  const rad = (bearing * Math.PI) / 180;
  const r = ring.r - RING_BAND_PX - 10;
  const x = ring.cx + r * Math.sin(rad);
  const y = ring.cy - r * Math.cos(rad);
  const anchor = Math.sin(rad) > 0.3 ? 'end' : Math.sin(rad) < -0.3 ? 'start' : 'middle';
  return (
    <text
      data-slot="instrument-sector-name"
      x={x}
      y={y + (Math.cos(rad) < -0.3 ? 0 : Math.cos(rad) > 0.3 ? 10 : 4)}
      textAnchor={anchor}
      fontFamily="var(--family-sans)"
      fontSize={13}
      fontWeight={500}
      fill="var(--acc)"
      paintOrder="stroke"
      stroke="var(--bg)"
      strokeWidth={3}
    >
      {name}
    </text>
  );
}

const COMPASS_BEARINGS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

const pointRadius = (point: WherePoint, projection: Projection) =>
  point.radiusMeters !== undefined ? Math.max(6, point.radiusMeters * projection.pxPerMeter) : 6;

/** Where a spot's words start (or `end`), from its middle. */
interface WordsAt {
  dx: number;
  dy: number;
  end: boolean;
}
const beside = (r: number): WordsAt => ({ dx: r + 6, dy: 4, end: false });

/** A line of a spot's words, px. */
const WORDS_LINE_PX = 15;

/**
 * Each spot's words where they cover no other's, nor the name of the one being answered (`asked`), which keeps
 * the right of its own: right of it, else left, else a line further down each time.
 * No layout to measure before it draws, so their width is judged from how many letters there are.
 */
function spotWords(
  projection: Projection,
  spots: readonly InstrumentSpot[],
  asked: WherePoint | undefined,
) {
  const boxOf = (point: WherePoint, words: string, { dx, dy, end }: WordsAt) => {
    const [x, y] = projection.toXY([point.coord.lng, point.coord.lat]);
    const from = x + dx;
    const width = words.length * 6.8;
    return { left: end ? from - width : from, right: end ? from : from + width, y: y + dy };
  };
  const taken = asked?.name
    ? [boxOf(asked, asked.name, beside(pointRadius(asked, projection)))]
    : [];
  return spots.map((spot) => {
    const { said, point } = spot;
    const words = point.name ? `${said}, ${point.name}` : said;
    const right = beside(pointRadius(point, projection));
    const clear = (at: WordsAt) => {
      const box = boxOf(point, words, at);
      return !taken.some(
        (other) =>
          box.left < other.right &&
          box.right > other.left &&
          Math.abs(box.y - other.y) < WORDS_LINE_PX,
      );
    };
    // Each one already here is in the way of two of these at most, so there's always one that's clear.
    const ways = [right, { ...right, dx: -right.dx, end: true }].concat(
      Array.from({ length: 2 * (spots.length + 1) }, (_, i) => ({
        ...right,
        dy: right.dy + (i + 1) * WORDS_LINE_PX,
      })),
    );
    const at = ways.find(clear) ?? right;
    taken.push(boxOf(point, words, at));
    return { spot, words, at };
  });
}

function PlacedPoint({
  projection,
  point,
  words,
  at,
}: {
  projection: Projection;
  point: WherePoint;
  words: string | undefined;
  /** Where the words go, when another spot's are near: right of it otherwise. */
  at?: WordsAt;
}) {
  const [x, y] = projection.toXY([point.coord.lng, point.coord.lat]);
  const r = pointRadius(point, projection);
  const { dx, dy, end } = at ?? beside(r);
  return (
    <g data-slot="instrument-point">
      <circle cx={x} cy={y} r={r} fill="var(--acc-wash)" stroke="var(--acc)" strokeWidth={1} />
      <circle cx={x} cy={y} r={3} fill="var(--acc)" />
      {words ? (
        <text
          x={x + dx}
          y={y + dy}
          {...(end ? { textAnchor: 'end' as const } : {})}
          fontFamily="var(--family-sans)"
          fontSize={12}
          fontWeight={600}
          fill="var(--fg)"
          paintOrder="stroke"
          stroke="var(--bg)"
          strokeWidth={3}
        >
          {words}
        </text>
      ) : null}
    </g>
  );
}

/**
 * A pin's lockup (5.15): its kind in caps over its name. In the put-in mode the chosen launch or lot
 * carries it; the others are named by the chips beside the map — launches sit close enough that
 * every name would collide. A pin a chip is pointing at takes it instead, in any mode, so a lot
 * named only "Parking" reads on the map as the one the chip means. It sits right of the mark, or
 * left of it when the right would run off the frame and the left has more room. A name too long for
 * that side takes more lines: cut off at the frame it named nothing, and a phone's is narrow. It's on solid
 * ground, or the hazards and the lake's own names under it show through its words.
 */
function PinLockup({
  projection,
  pins,
  pinId,
  chosenPinId,
}: {
  projection: Projection;
  pins: readonly InstrumentPin[];
  pinId: string;
  chosenPinId: string | undefined;
}) {
  const pin = pins.find((p) => p.id === pinId);
  const words = useRef<SVGTextElement | null>(null);
  const [ground, setGround] = useState<Pick<DOMRect, 'x' | 'y' | 'width' | 'height'> | null>(null);
  // Measured once it's drawn and before it's seen: a guess from its letters stops short of a wide name.
  // biome-ignore lint/correctness/useExhaustiveDependencies: as often as the words or where they are change.
  useLayoutEffect(() => {
    const box = words.current?.getBBox?.();
    if (box === undefined) return;
    const { x, y, width, height } = box;
    setGround((was) =>
      was?.x === x && was.y === y && was.width === width && was.height === height
        ? was
        : { x, y, width, height },
    );
  }, [pin?.name, pin?.coord, chosenPinId, projection]);
  if (pin === undefined) return null;
  const [x, y] = projection.toXY([pin.coord.lng, pin.coord.lat]);
  const yours = pin.id === chosenPinId;
  const kicker =
    pin.kind === 'parking'
      ? yours
        ? 'PARKED · YOURS'
        : 'PARKING'
      : yours
        ? 'PUT-IN · YOURS'
        : 'PUT-IN';
  // Clear of the mark's brackets (16 px out from its point). No layout to measure in an SVG text
  // before it draws: the width is estimated from the glyph counts at these sizes.
  const width = Math.max(kicker.length * 7.4, pin.name.length * NAME_GLYPH);
  const out = HALF + 3;
  const room = { left: x - out - LOCKUP_EDGE, right: projection.width - x - out - LOCKUP_EDGE };
  const flip = width > room.right && room.left > room.right;
  const lx = flip ? x - out : x + out;
  const lines = linesWithin(pin.name, Math.floor((flip ? room.left : room.right) / NAME_GLYPH));
  // Its last line is kept on the map too.
  const top = Math.min(y - 4, projection.height - LOCKUP_EDGE - NAME_LINE * lines.length);
  return (
    <>
      {ground === null ? null : (
        <rect
          data-slot="instrument-lockup-ground"
          x={ground.x - LOCKUP_PAD}
          y={ground.y - LOCKUP_PAD}
          width={ground.width + 2 * LOCKUP_PAD}
          height={ground.height + 2 * LOCKUP_PAD}
          fill="var(--panel)"
        />
      )}
      <text
        ref={words}
        data-slot="instrument-lockup"
        data-flip={flip ? '' : undefined}
        x={lx}
        y={top}
        textAnchor={flip ? 'end' : 'start'}
        fontFamily="var(--family-sans)"
        paintOrder="stroke"
        stroke="var(--bg)"
        strokeWidth={3}
      >
        <tspan fontSize={10} fontWeight={600} letterSpacing="0.12em" fill="var(--acc)">
          {kicker}
        </tspan>
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a name's lines have no other identity.
          <tspan key={i} x={lx} dy={NAME_LINE} fontSize={12} fontWeight={600} fill="var(--fg)">
            {/* The space a break took, for whoever copies the name: on the ragged side, where it moves nothing. */}
            {flip ? `${i > 0 ? ' ' : ''}${line}` : `${line}${i < lines.length - 1 ? ' ' : ''}`}
          </tspan>
        ))}
      </text>
    </>
  );
}

/** What the ground under a lockup has around its words, px. */
const LOCKUP_PAD = 4;

/** A letter of a lockup's name, px, and a line of it; what's kept clear at the frame's edge. */
const NAME_GLYPH = 6.8;
const NAME_LINE = 15;
const LOCKUP_EDGE = 6;

/** The words in lines of so many letters. One word longer than that has a line to itself. */
function linesWithin(words: string, letters: number): string[] {
  const lines: string[] = [];
  for (const word of words.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= letters)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

function ringPath(ring: readonly Position[], projection: Projection): string {
  return `${ring
    .map(([lng = 0, lat = 0], i) => {
      const [x, y] = projection.toXY([lng, lat]);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ')} Z`;
}

/** One draft feature's path: a footprint's rings, or a line. Points draw as dots instead. */
export function geometryPath(geometry: Geometry, projection: Projection): string | null {
  if (geometry.type === 'Polygon')
    return geometry.coordinates.map((r) => ringPath(r, projection)).join(' ');
  if (geometry.type === 'MultiPolygon')
    return geometry.coordinates
      .flatMap((poly) => poly.map((r) => ringPath(r, projection)))
      .join(' ');
  if (geometry.type === 'LineString')
    return geometry.coordinates
      .map(([lng = 0, lat = 0], i) => {
        const [x, y] = projection.toXY([lng, lat]);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  return null;
}

/** The hazard draft (`hazardDraftToFeatureCollection`): a passage in ice, anything else in red. */
function Draft({ projection, draft }: { projection: Projection; draft: FeatureCollection }) {
  return (
    <g data-slot="instrument-draft">
      {draft.features.map((f: Feature, i) => {
        const passage = f.properties?.passage === true;
        const color = passage ? 'var(--acc)' : 'var(--bad)';
        if (f.geometry.type === 'Point') {
          const [lng = 0, lat = 0] = f.geometry.coordinates;
          const [x, y] = projection.toXY([lng, lat]);
          return (
            <circle
              // biome-ignore lint/suspicious/noArrayIndexKey: a draft's features have no ids; their order is the drawing's.
              key={i}
              cx={x}
              cy={y}
              r={5}
              fill={color}
              stroke="var(--bg)"
              strokeWidth={2}
            />
          );
        }
        const d = geometryPath(f.geometry, projection);
        if (d === null) return null;
        const line = f.geometry.type === 'LineString';
        return (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: as above.
            key={i}
            d={d}
            fill={line ? 'none' : color}
            fillOpacity={line ? undefined : 0.3}
            fillRule="evenodd"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </g>
  );
}
