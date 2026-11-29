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
 *   pin (4.9) — as a candidate outline (dashed in the bright ink: not a known feature yet), framed
 *   with a fifth of its size round it and never under the least frame, so a pin's eight-meter circle
 *   reads on the aerial rather than as a speck.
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
};

/** The head map's scene: `null` when there is no shape to frame. */
export function passMapScene({ lake, shape, label }: PassMapInput): InboxMapView | null {
  const poly = ringsPolygon(shape);
  if (poly === null) return null;
  const [first, ...rest] = outlineCoords(poly);
  if (first === undefined) return null;
  const frame = growBox(frameBox([first, ...rest], HEAD_MAP_MIN_SPAN_M), HEAD_MAP_GROW);
  const lakeBox = lake === null ? null : boxOf(outlineCoords(lake));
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
