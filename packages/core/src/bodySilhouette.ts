/**
 * The water-body silhouette (A10 §12.3; Phase 05 decision 6, folded in by founder call 2026-09-20).
 *
 * A small still image of the lake on a report card and, later, under the sheet: the outline as a
 * shape, the put-in as a dot, the skate as a line, and — when a chip says *where* — a soft wedge
 * or band over the part of the lake the author meant. **Not a map.** No tiles, no zoom, no tap: the
 * card is the button, and the detail page has the real map. That is what makes it cheap enough to
 * draw twenty times in a scrolling list on a phone, and what lets it render from the offline cache.
 *
 * Drawn at render time, never minted as an image: a baked picture could not follow the theme, the
 * author flipping `showPutIn` (the pin goes and the path's ends are trimmed, D58), an outline
 * redraw, or a sector highlight's color. What the server sends is geometry, small — a few hundred
 * points — and the two SVG components (`react-native-svg`, inline `<svg>`) draw the same paths from
 * the same functions here.
 *
 * Every projection is an equirectangular fit scaled by cos(latitude), which at the scale of one lake
 * is indistinguishable from the map's Mercator and needs no library. Nothing here is a safety claim
 * (D3): the highlight says where the author looked, not where the ice is good.
 */

import { type BBox, haversineMeters, type LatLng, polygonBBox, simplifyPath } from './geometry';
import {
  type LakeAxis,
  type LakeParts,
  lakePartsOfRings,
  offeredParts,
  PARTITION_SECTORS,
  type PartitionSector,
} from './lakeParts';
import type { Sector } from './types';
import type { Where } from './where';

/** A `[lng, lat]` pair, the GeoJSON order — what the outline arrives in and what the SVG consumes. */
export type LngLat = [number, number];

/** The geometry one card needs. Ids are absent on purpose: this is a picture, not a link. */
export interface SilhouetteData {
  /** The outline's rings after simplification — outer rings and the islands big enough to survive. */
  rings: LngLat[][];
  bbox: BBox;
  /** A point well inside the water, never the shoreline `centroid`: where the compass ring centers. */
  origin: LatLng;
  /** Where the author got on — only when the viewer may see it (Phase 04 #7). */
  putIn?: LatLng;
  /** The recorded skate, simplified, its ends trimmed when the put-in is withheld (D58). */
  path?: LngLat[];
  /**
   * The device credit (B09 §6), with `path`, when a watch maker delivered the skate: *Garmin fēnix
   * 8*. The card puts it on the author's line wherever the track is drawn.
   */
  pathCredit?: string;
  /** The part of the lake the author's chips are about (D193), when they say. */
  sector?: Sector;
  /** The named bay a chip is about, as its ring, when one is named. */
  bayRing?: LngLat[];
}

/** How many points a card's outline may carry, all rings together. Plenty for 160 px; tiny on the wire. */
export const SILHOUETTE_MAX_POINTS = 240;
/** Rings that simplify to less than this many points are noise at card scale and are dropped. */
const MIN_RING_POINTS = 4;

type Geom =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

/**
 * The outline, simplified for a card: every ring run through Douglas–Peucker at a tolerance derived
 * from the body's own extent (a pixel at `SILHOUETTE_MAX_POINTS` px across), coarsened until the
 * whole thing fits the point budget, tiny rings dropped. Champlain's 10,755 vertices come back as
 * a couple of hundred; a pond's 40 come back as 40.
 */
export function silhouetteRings(geom: Geom): { rings: LngLat[][]; bbox: BBox } {
  return ringsIn(ringsOf(geom), polygonBBox(geom));
}

const ringsOf = (geom: Geom): number[][][] =>
  geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();

/**
 * The same of one part of a lake, its bay: what's round `view` of the outline, at the detail a picture
 * of that part alone has. Cut from the whole lake's picture, a bay of a long lake would be three lines.
 */
export function silhouetteAround(geom: Geom, view: BBox): { rings: LngLat[][]; bbox: BBox } {
  // Fitted in a square, a long thin part shows as much again on either side: the cut is past all of it.
  const cos = Math.max(Math.cos((((view.minLat + view.maxLat) / 2) * Math.PI) / 180), 1e-6);
  const reach = Math.max(view.maxLat - view.minLat, (view.maxLng - view.minLng) * cos);
  const box = {
    minLat: view.minLat - reach,
    maxLat: view.maxLat + reach,
    minLng: view.minLng - reach / cos,
    maxLng: view.maxLng + reach / cos,
  };
  return ringsIn(
    ringsOf(geom).map((ring) => clipRing(ring, box)),
    view,
  );
}

/** A ring cut to a box, a side at a time (Sutherland–Hodgman): where it leaves the box it goes along the edge. Closed. */
function clipRing(ring: number[][], box: BBox): number[][] {
  const sides: [axis: 0 | 1, at: number, keeps: 1 | -1][] = [
    [0, box.minLng, 1],
    [0, box.maxLng, -1],
    [1, box.minLat, 1],
    [1, box.maxLat, -1],
  ];
  const cut = sides.reduce<number[][]>((points, [axis, at, keeps]) => {
    const inside = (p: number[]) => ((p[axis] as number) - at) * keeps >= 0;
    const out: number[][] = [];
    for (const [i, to] of points.entries()) {
      const from = points[(i + points.length - 1) % points.length] as number[];
      if (inside(from) !== inside(to)) {
        const t = (at - (from[axis] as number)) / ((to[axis] as number) - (from[axis] as number));
        const [a, b] = [from[1 - axis] as number, to[1 - axis] as number];
        out.push(axis === 0 ? [at, a + t * (b - a)] : [a + t * (b - a), at]);
      }
      if (inside(to)) out.push(to);
    }
    return out;
  }, ring);
  return cut.length > 0 ? [...cut, cut[0] as number[]] : cut;
}

function ringsIn(source: number[][][], bbox: BBox): { rings: LngLat[][]; bbox: BBox } {
  const spanM = Math.max(
    haversineMeters({ lat: bbox.minLat, lng: bbox.minLng }, { lat: bbox.minLat, lng: bbox.maxLng }),
    haversineMeters({ lat: bbox.minLat, lng: bbox.minLng }, { lat: bbox.maxLat, lng: bbox.minLng }),
    1,
  );
  // Converted once; a coarsening pass re-simplifies, it does not re-read the outline.
  const sourcePoints = source.map((ring) =>
    ring.map(([lng, lat]): LatLng => ({ lat: lat as number, lng: lng as number })),
  );
  let tolerance = spanM / SILHOUETTE_MAX_POINTS;
  let rings: LngLat[][] = [];
  for (let pass = 0; pass < 8; pass++) {
    rings = [];
    for (const points of sourcePoints) {
      const kept = simplifyPath(points, tolerance);
      if (kept.length < MIN_RING_POINTS) continue;
      rings.push(kept.map((p): LngLat => [p.lng, p.lat]));
    }
    const total = rings.reduce((n, r) => n + r.length, 0);
    if (total <= SILHOUETTE_MAX_POINTS) break;
    tolerance *= 1.6;
  }
  return { rings, bbox };
}

/** A recorded path, simplified to the same budget — a skate's shape, not its every fix. */
export function silhouettePath(coordinates: readonly number[][], bbox: BBox): LngLat[] {
  const spanM = Math.max(
    haversineMeters({ lat: bbox.minLat, lng: bbox.minLng }, { lat: bbox.minLat, lng: bbox.maxLng }),
    haversineMeters({ lat: bbox.minLat, lng: bbox.minLng }, { lat: bbox.maxLat, lng: bbox.minLng }),
    1,
  );
  const points = coordinates.map(([lng, lat]) => ({ lat: lat as number, lng: lng as number }));
  return simplifyPath(points, spanM / SILHOUETTE_MAX_POINTS).map((p): LngLat => [p.lng, p.lat]);
}

/**
 * The `where` the highlight draws, for a report whose chips may each say a different place: the
 * **first located chip's `where`, whole** — its sector and its bay together, as that one
 * observation stated them. Never a sector from one chip beside a bay from another: "black ice,
 * south end" plus a thickness reading in North Bay is not "the south end of North Bay", and a card
 * that drew both would compose a place no one claimed. One highlight per card — a report that says
 * "black ice north, slush south" is a report the reader opens. A chip located by a point alone is
 * not one the card can draw.
 */
export function reportWhereSummary(report: {
  iceTypes: readonly { where?: Where }[];
  surfaceTags: readonly { where?: Where }[];
  iceThickness?: { readings: readonly { where?: Where }[] };
}): { sector?: Sector; subAreaId?: string } {
  const located = [
    ...report.iceTypes,
    ...report.surfaceTags,
    ...(report.iceThickness?.readings ?? []),
  ].find((c) => c.where?.sector !== undefined || c.where?.subAreaId !== undefined)?.where;
  return {
    ...(located?.sector !== undefined ? { sector: located.sector } : {}),
    ...(located?.subAreaId !== undefined ? { subAreaId: located.subAreaId } : {}),
  };
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────────────

export interface Projection {
  width: number;
  height: number;
  toXY(point: LngLat): [number, number];
  /** The inverse — a tap on the drawing back to a coordinate (the sheet's picker, A10 §7.1). */
  fromXY(xy: [number, number]): LngLat;
  /** Pixels per meter at the fit — for radii. */
  pxPerMeter: number;
}

/**
 * Fit the bbox into `width × height` with `pad` px of margin, preserving aspect, latitude scaled by
 * cos(mid-latitude) so a round pond draws round. Centered on the short axis.
 */
export function silhouetteProjection(
  bbox: BBox,
  width: number,
  height: number,
  pad = 4,
): Projection {
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  const cos = Math.max(Math.cos((midLat * Math.PI) / 180), 1e-6);
  const spanX = Math.max((bbox.maxLng - bbox.minLng) * cos, 1e-9);
  const spanY = Math.max(bbox.maxLat - bbox.minLat, 1e-9);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const drawnW = spanX * scale;
  const drawnH = spanY * scale;
  const offsetX = (width - drawnW) / 2;
  const offsetY = (height - drawnH) / 2;
  const metersPerDegLat = 111_320;
  return {
    width,
    height,
    toXY: ([lng, lat]) => [
      offsetX + (lng - bbox.minLng) * cos * scale,
      offsetY + (bbox.maxLat - lat) * scale,
    ],
    fromXY: ([x, y]) => [
      bbox.minLng + (x - offsetX) / (cos * scale),
      bbox.maxLat - (y - offsetY) / scale,
    ],
    pxPerMeter: scale / metersPerDegLat,
  };
}

/** An SVG path for a closed ring: `M x y L … Z`, to one decimal. */
export function ringToPath(ring: readonly LngLat[], projection: Projection): string {
  return `${lineToPath(ring, projection)} Z`;
}

/** An SVG path for an open line. Empty for fewer than two points. */
export function lineToPath(line: readonly LngLat[], projection: Projection): string {
  if (line.length < 2) return '';
  return line
    .map((p, i) => {
      const [x, y] = projection.toXY(p);
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

/** The rings as one path with holes (draw with `fill-rule="evenodd"`). */
export function ringsToPath(rings: readonly LngLat[][], projection: Projection): string {
  return rings.map((ring) => ringToPath(ring, projection)).join(' ');
}

/** Each outline's parts, worked out once: a map redraws its highlight on every frame of a drag. */
const partsByRings = new WeakMap<LngLat[][], LakeParts | null>();

function partsOf(rings: LngLat[][]): LakeParts | null {
  const known = partsByRings.get(rings);
  if (known !== undefined) return known;
  const parts = lakePartsOfRings(rings);
  partsByRings.set(rings, parts);
  return parts;
}

/**
 * The highlight for a sector, as an SVG path in the projection: the part the word names on this lake
 * (`lakeParts`), before the caller clips it to the outline. `null` for the ones a still image cannot
 * say alone (`near_shore` is a stroke — see `NEAR_SHORE_STROKE_PX`; `head` / `mouth` need the bay,
 * which draws as its ring instead).
 */
export function sectorHighlightPath(
  data: Pick<SilhouetteData, 'rings'>,
  sector: Sector,
  projection: Projection,
): string | null {
  if (!(PARTITION_SECTORS as readonly string[]).includes(sector)) return null;
  const shape = partsOf(data.rings)?.shapes[sector as PartitionSector];
  return shape ? ringToPath(shape.coordinates[0] as LngLat[], projection) : null;
}

/** Which way the lake lies, for what its parts are called; `undefined` before its outline is known. */
export function lakeAxis(data: Pick<SilhouetteData, 'rings'> | null | undefined): LakeAxis {
  return data ? partsOf(data.rings)?.axisDeg : undefined;
}

/** The words worth offering for this lake, near the shore among them (D532). */
export function offeredSectors(data: Pick<SilhouetteData, 'rings'>): Sector[] {
  return [...offeredParts(data.rings), 'near_shore'];
}

/** The stroke width, in px, that draws `near_shore` as a band inside the outline. */
export const NEAR_SHORE_STROKE_PX = 10;
