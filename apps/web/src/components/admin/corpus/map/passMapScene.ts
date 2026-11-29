import type { MapItem } from '../../body/map/mapDescriptors';
import { boxOf, frameBox, growBox, outlineCoords } from '../../inbox/map/inboxMapFrame';
import type { InboxLegendRow, InboxMapView } from '../../inbox/map/inboxMapScene';
import { HEAD_MAP_GROW, HEAD_MAP_MIN_SPAN_M } from './headMapScene';
import { type RefitRing, ringsPolygon } from './refitScene';

/**
 * **What the Pre-Season Pass's head maps draw** (boards 4.8 and 4.9; B01-7d), pure, over the Inbox
 * embed's vocabulary — the console map, never a second one, and no new style:
 *
 * - **The lake's shore** as the body (the brightest line), where its read gave it; it is the reach.
 * - **The shape** — a pattern's representative pin, *the shape it would keep* (4.8), or last winter's
 *   pin (4.9) — as a candidate outline (dashed in the bright ink: not a known feature yet).
 * - **The frame** (`frame`): the shape with a fifth of its size round it, never under `minSpan`
 *   (4.8's ~460 m about the pattern), or the whole lake (4.9's, the pin marked where it was reported
 *   — the reticle, the console's mark for the point a report was made at — so an eight-meter circle
 *   is never a speck lost on the shore).
 * - **A legend plate** naming the shape (*The shape it would keep*, *Gas hole · 8 m*).
 *
 * The pins of each winter (4.8's colors by winter) aren't drawn: the item serves the members without
 * their shapes (a server ask). Nothing here is about the ice (D3): a shape is what someone drew.
 */

export type PassMapInput = {
  /** The lake's stored outline, or `null` while it can't be drawn (no body, a failed read). */
  lake: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  /** The shape's rings (`[lng, lat]`), as the item serves them; `null` or empty: none on file. */
  shape: readonly RefitRing[] | null;
  /** The legend's words for the shape; none draws no plate. */
  label?: string;
  /** What the camera frames: the shape (the default) or the lake, the pin marked. */
  frame?: 'shape' | 'lake';
  /** The shape's least frame, meters a side (the head maps' 100 by default). */
  minSpan?: number;
};

/** 4.8's frame about a pattern: the board's ~230 m each way from its middle. */
export const PATTERN_MIN_SPAN_M = 460;

/** The head map's scene: `null` when there is no shape to frame. */
export function passMapScene({
  lake,
  shape,
  label,
  frame: frameOn = 'shape',
  minSpan = HEAD_MAP_MIN_SPAN_M,
}: PassMapInput): InboxMapView | null {
  const poly = ringsPolygon(shape);
  if (poly === null) return null;
  const [first, ...rest] = outlineCoords(poly);
  if (first === undefined) return null;
  const lakeCoords = lake === null ? [] : outlineCoords(lake);
  const lakeBox = lakeCoords.length === 0 ? null : boxOf(lakeCoords);
  const onLake = frameOn === 'lake' && lakeBox !== null;
  const frame = growBox(
    frameBox(onLake ? [first, ...rest, ...lakeCoords] : [first, ...rest], minSpan),
    HEAD_MAP_GROW,
  );
  const box = boxOf([first, ...rest]) ?? {
    minLng: first[0],
    maxLng: first[0],
    minLat: first[1],
    maxLat: first[1],
  };
  const middle: [number, number] = [(box.minLng + box.maxLng) / 2, (box.minLat + box.maxLat) / 2];
  const items: MapItem[] = [
    ...(lake === null
      ? []
      : [
          {
            kind: 'outline',
            id: 'lake',
            layer: 'outline',
            geometry: lake,
            style: 'body',
          } satisfies MapItem,
        ]),
    {
      kind: 'outline',
      id: 'shape',
      layer: 'outline',
      geometry: poly,
      style: 'candidate',
    } satisfies MapItem,
    ...(onLake
      ? [
          {
            kind: 'point',
            id: 'shape:at',
            layer: 'outline',
            at: middle,
            mark: 'reticle',
          } satisfies MapItem,
        ]
      : []),
  ];
  const legend: InboxLegendRow[] =
    label === undefined ? [] : [{ label, stroke: { kind: 'outline', style: 'candidate' } }];
  return {
    frame,
    reach:
      lakeBox === null
        ? null
        : {
            minLng: Math.min(lakeBox.minLng, frame.minLng),
            minLat: Math.min(lakeBox.minLat, frame.minLat),
            maxLng: Math.max(lakeBox.maxLng, frame.maxLng),
            maxLat: Math.max(lakeBox.maxLat, frame.maxLat),
          },
    scene: { items, lit: null, layers: { outline: true } },
    legend,
    caption: null,
  };
}
