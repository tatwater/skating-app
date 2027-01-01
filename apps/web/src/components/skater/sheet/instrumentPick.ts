/**
 * What a click on the instrument means in each sub-mode (B03 §5, boards 5.13–5.15) — the rule the
 * console's `ConsoleMode` callbacks are fed by, pure over a projection so it is a unit test.
 *
 * - **where** (5.13/5.14): the click is a spot on the water, at any zoom — named for the landmark it
 *   lands near or was asked for by (`pressSpot`); one well off the lake is refused, in words. A whole part of
 *   the lake is only ever asked for: an arc of the ring, which sits outside the lake, or its chip.
 * - **put-in** (5.15): a launch or lot within reach of the click wins (snap), else the shore nearest
 *   it takes it as *somewhere else* (D508); one well away from the lake is refused, in words.
 * - **lot**: the lot within reach of the press, or nothing.
 * - **place**: a photo's spot is the click. **look** takes none.
 *
 * The map is the pointer's shortcut; every launch, bay and sector here is also a chip beside it.
 */

import {
  type CompassRing,
  compassRing,
  HAZARD_OFF_WATER_WORDS,
  type LatLng,
  offeredSectors,
  onRing,
  type Projection,
  PUT_IN_OFF_SHORE_WORDS,
  patchPart,
  pressSpot,
  putInOnShore,
  ringSectorAtXY,
  type SheetLandmark,
  type SilhouetteData,
  tooLongForParts,
  type Where,
  type WhereBay,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { ConsoleMode } from './ConsoleMode';
import type { InstrumentPin } from './instrumentFeatures';

/** How near a launch a click has to land to choose it, px — the old silhouette's reach. */
export const PIN_SNAP_PX = 14;

/** The same under a finger, which covers what it presses. */
export const PIN_SNAP_TOUCH_PX = 22;

/** From the lake's farthest shore out to the ring, px: past a finger's miss either way. */
export const RING_CLEAR_PX = 22;

/** From the ring's arc out to its letters, px. */
export const RING_LABEL_OFFSET_PX = 16;

/** How far the lake reaches from its origin on this projection, px; `0` with nothing to measure. */
export function lakeReachPx(
  projection: Projection,
  silhouette: Pick<SilhouetteData, 'origin' | 'rings'>,
): number {
  const [ox, oy] = projection.toXY([silhouette.origin.lng, silhouette.origin.lat]);
  let far = 0;
  for (const ring of silhouette.rings) {
    for (const point of ring) {
      const [x, y] = projection.toXY(point);
      far = Math.max(far, Math.hypot(x - ox, y - oy));
    }
  }
  return far;
}

/**
 * The ring around the lake: always outside its farthest shore, so no zoom puts an arc over the water.
 * Zoomed in it leaves the frame with the shore, and the chips say the same parts there. `null` with no
 * lake, or one drawn too small to ring.
 */
export function instrumentRing(
  projection: Projection,
  silhouette: Pick<SilhouetteData, 'origin' | 'rings'> | null,
): CompassRing | null {
  if (silhouette === null) return null;
  const far = lakeReachPx(projection, silhouette);
  if (far === 0) return null;
  return compassRing(projection, silhouette.origin, {
    radius: far + RING_CLEAR_PX,
    labelOffset: RING_LABEL_OFFSET_PX,
  });
}

/**
 * Is the answer in a bay whose shape is known? The map has gone to it (`usePlaceFraming`), and its parts aren't
 * the lake's, so there's no ring round the lake to draw or to press: the bay's parts are by their chips.
 */
export const atKnownBay = (
  bays: readonly WhereBay[] | undefined,
  where: Where | undefined,
): boolean =>
  where?.subAreaId !== undefined &&
  bays?.some((b) => b.id === where.subAreaId && b.polygon !== undefined) === true;

/** The nearest pin within `reach` px of a screen point, or `null`. */
export function snapPin(
  pins: readonly InstrumentPin[],
  projection: Pick<Projection, 'toXY'>,
  xy: [number, number],
  reach = PIN_SNAP_PX,
): InstrumentPin | null {
  let best: { pin: InstrumentPin; d: number } | null = null;
  for (const pin of pins) {
    const [x, y] = projection.toXY([pin.coord.lng, pin.coord.lat]);
    const d = Math.hypot(x - xy[0], y - xy[1]);
    if (d <= reach && (best === null || d < best.d)) best = { pin, d };
  }
  return best?.pin ?? null;
}

export interface PickContext {
  /** The map as it is drawn now; absent before it loads (a click then is the plain coordinate). */
  projection?: Projection;
  /** The lake as the ring is drawn round it. */
  silhouette: Pick<SilhouetteData, 'origin' | 'rings'> | null;
  pins: readonly InstrumentPin[];
  landmarks: readonly SheetLandmark[];
  /** A bay chosen is let go of by a spot that isn't in it. */
  bays?: readonly WhereBay[];
  /** How near a pin a press has to land to mean it, px: more under a finger. */
  reach?: number;
  /** The lake's outline: a put-in is on it. */
  outline: Polygon | MultiPolygon | null;
  /** A press the question can't take, and why. */
  onRefuse: (words: string) => void;
}

/** Feed one click to the open mode. A click with no mode open is nobody's. */
export function pickOnInstrument(mode: ConsoleMode | null, coord: LatLng, ctx: PickContext): void {
  if (mode === null) return;
  const xy = ctx.projection?.toXY([coord.lng, coord.lat]);
  if (mode.kind === 'where') {
    // Too long a lake has no ring, so nothing out there is an answer but the spot pressed.
    const ringed =
      (ctx.outline === null || !tooLongForParts(ctx.outline)) && !atKnownBay(ctx.bays, mode.where);
    const ring = ctx.projection && ringed ? instrumentRing(ctx.projection, ctx.silhouette) : null;
    // The arcs take their own presses; this is one that just missed.
    if (ring && xy && onRing(ring, xy)) {
      const sector = ringSectorAtXY(ring, xy);
      if (ctx.silhouette && offeredSectors(ctx.silhouette).includes(sector)) {
        mode.onChange(patchPart(mode.where, mode.where?.sector === sector ? undefined : sector));
        return;
      }
    }
    const marked = pressSpot(
      mode.where,
      coord,
      { landmarks: ctx.landmarks, polygon: ctx.outline, bays: ctx.bays ?? [] },
      { marksWater: mode.marksWater === true, letGo: mode.letGo },
    );
    if (marked === null) ctx.onRefuse(HAZARD_OFF_WATER_WORDS);
    else mode.onChange(marked);
    return;
  }
  if (mode.kind === 'putIn') {
    const pin = ctx.projection && xy ? snapPin(ctx.pins, ctx.projection, xy, ctx.reach) : null;
    if (pin) {
      mode.onPickPin(pin.id, pin.kind);
      return;
    }
    const shore = ctx.outline ? putInOnShore(coord, ctx.outline) : coord;
    if (shore === null) ctx.onRefuse(PUT_IN_OFF_SHORE_WORDS);
    else mode.onPickShore(shore);
    return;
  }
  if (mode.kind === 'lot') {
    // A press that misses every lot says nothing: unlike a put-in, a lot is one the lake lists.
    const pin = ctx.projection && xy ? snapPin(ctx.pins, ctx.projection, xy, ctx.reach) : null;
    if (pin?.kind === 'parking') mode.onPickPin(pin.id);
    return;
  }
  if (mode.kind === 'place') mode.onPlace(coord);
}
