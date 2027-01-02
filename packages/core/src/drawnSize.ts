import type { LineString, MultiPolygon, Polygon, Position } from 'geojson';
import { insideRings, toSegment, type XY } from './flatShape';
import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
import type { HazardShape } from './hazardGeometry';

/**
 * How big a drawing is: a line's length, an area's widest. Said the way a person says one they've eyed
 * (`aboutLength`), it is about what was drawn, never a survey, and never a word about the ice (D3).
 */

/** How long the way along these points is, meters. */
export function pathMeters(points: readonly LatLng[]): number {
  return points.reduce((sum, p, i) => {
    const before = points[i - 1];
    return before === undefined ? 0 : sum + haversineMeters(before, p);
  }, 0);
}

/** The places round the outside of these, which the two furthest apart are always among: `[x, y, which one it is]`. */
function outermost(flat: readonly XY[]): (readonly [number, number, number])[] {
  const order = flat
    .map(([x, y], i) => [x, y, i] as const)
    .sort(([ax, ay], [bx, by]) => ax - bx || ay - by);
  const half = (places: typeof order) => {
    const out: typeof order = [];
    for (const p of places) {
      while (out.length > 1) {
        const [ax, ay] = out.at(-2) as (typeof order)[number];
        const [bx, by] = out.at(-1) as (typeof order)[number];
        if ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out;
  };
  return [...half(order), ...half([...order].reverse())];
}

/** How far apart the two furthest of these points are, meters: an area at its widest. */
export function widestMeters(points: readonly LatLng[]): number {
  const first = points[0];
  if (first === undefined) return 0;
  // On a flat map of the few miles a drawing covers. Every pair round the outside is measured: of all of them,
  // the outline of several folded into one on a ragged shore would have 33 million.
  const lngScale = Math.cos((first.lat * Math.PI) / 180);
  const flat = outermost(points.map((p) => [p.lng * lngScale, p.lat] as const));
  let [widest, from, to] = [0, first, first];
  for (const [n, [ax, ay, i]] of flat.entries()) {
    for (const [bx, by, j] of flat.slice(n + 1)) {
      const apart = (ax - bx) ** 2 + (ay - by) ** 2;
      if (apart > widest) {
        [widest, from, to] = [apart, points[i] as LatLng, points[j] as LatLng];
      }
    }
  }
  return haversineMeters(from, to);
}

/**
 * How big a stored drawing is, meters: across for a spot and an area, along for a line. `undefined` where
 * what was stored has no size to say.
 */
export function drawnExtent(shape: HazardShape): number | undefined {
  const at = (ring: readonly number[][]): LatLng[] =>
    ring.map(([lng = Number.NaN, lat = Number.NaN]) => ({ lat, lng }));
  const { geometry } = shape;
  const meters =
    geometry.type === 'Point'
      ? 2 * (shape.radiusMeters ?? 0)
      : geometry.type === 'LineString'
        ? pathMeters(at(geometry.coordinates))
        : widestMeters(
            at(
              geometry.type === 'Polygon'
                ? (geometry.coordinates[0] ?? [])
                : geometry.coordinates.flatMap((part) => part[0] ?? []),
            ),
          );
  return meters > 0 ? meters : undefined;
}

/** An area that follows a shore: how much of it, and how far out it reaches. */
export interface DrawnShore {
  alongMeters: number;
  outMeters: number;
}

/** How far off a band's own size an end cut across it, and its sides, can be: they were rounded to be stored. */
const END_OFF = 0.02;
const SIDES_OFF = 0.15;
/** How far from the middle of an end the shore can go out through it, as a share of the end: it's the middle, rounded. */
const MIDDLE_OFF = 0.02;
/** The least the shore can turn from an end and still go out through it, as the sine: 6°. Under it, it runs along it. */
const ACROSS = 0.1;
/** More corners than anybody draws by hand: from here one square end says it, since the other can be left round. */
const DERIVED_CORNERS = 10;
/** A band goes as far up the land as out on the ice, so about half of it is lake: this much, round a bend or in a cove. */
const LAKE_LEAST = 0.2;
const LAKE_MOST = 0.8;

/** Twice the ground a ring goes round, whichever way it goes. */
const twiceRound = (ring: readonly XY[]): number =>
  Math.abs(
    ring.reduce((sum, [ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length] as XY;
      return sum + ax * by - bx * ay;
    }, 0),
  );

/**
 * An area that was drawn as a stretch of shore, by its own outline: it stops square, as wide there as the band
 * is, which is one of the depths there are to pick, and it's that wide all along. And the shore runs down it, so
 * what the lake left of it (`clippedFootprint`) is about half: a lead drawn out in the middle can be any shape,
 * and is never called the shore. `undefined` for any other area, and for a stretch neither end of which could be
 * cut square. (`shoreStretchOf` reads one back whole, but needs the lake's outline to do it, which a list of
 * hazards doesn't have.)
 */
export function drawnShore(
  { geometry }: HazardShape,
  onLake: Polygon | MultiPolygon | undefined,
): DrawnShore | undefined {
  // All of it on the water, so there's no shore in it.
  if (onLake === undefined) return undefined;
  if (geometry.type !== 'Polygon' || geometry.coordinates.length !== 1) return undefined;
  const ring = (geometry.coordinates[0] ?? []) as readonly number[][];
  const [origin] = ring;
  if (origin === undefined) return undefined;
  const M = 111_195;
  const [lng0 = 0, lat0 = 0] = origin;
  const cos = Math.cos((lat0 * Math.PI) / 180);
  const xy = ([lng = 0, lat = 0]: readonly number[]): XY => [
    (lng - lng0) * cos * M,
    (lat - lat0) * M,
  ];
  const flat = ring.map(xy);
  const area = twiceRound(flat) / 2;
  const parts = (onLake.type === 'Polygon' ? [onLake.coordinates] : onLake.coordinates).map(
    (rings) => rings.map((r) => r.map(xy)),
  );
  const lake = parts
    .map((rings) => rings.reduce((sum, r, i) => sum + (i === 0 ? 1 : -1) * twiceRound(r), 0))
    .reduce((sum, twice) => sum + twice / 2, 0);
  if (lake < area * LAKE_LEAST || lake > area * LAKE_MOST) return undefined;
  const shores = parts.flat();
  /**
   * Whether the shore goes out through the middle of a side, as it does where a stretch of it stops. A side along
   * the shore can be as long as a band is wide, and so can two ends in a line. By the edges of what the lake left
   * and not its corners: with somebody else's drawing in it too, or a margin, it goes on past the end.
   */
  const isEnd = (i: number, wide: number): boolean => {
    const [[ax, ay], [bx, by]] = [flat[i] as XY, flat[i + 1] as XY];
    const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
    return shores.some((ring) =>
      ring.some(([px, py], j) => {
        const [qx, qy] = ring[(j + 1) % ring.length] as XY;
        const [dx, dy] = [qx - px, qy - py];
        const long = Math.hypot(dx, dy);
        if (Math.abs(dx * (by - ay) - dy * (bx - ax)) <= ACROSS * long * wide) return false;
        const t = Math.min(1, Math.max(0, ((mx - px) * dx + (my - py) * dy) / long ** 2));
        return Math.hypot(px + t * dx - mx, py + t * dy - my) <= wide * MIDDLE_OFF;
      }),
    );
  };
  let round = 0;
  const sides: number[] = [];
  for (let i = 0; i + 1 < flat.length; i++) {
    const [ax, ay] = flat[i] as XY;
    const [bx, by] = flat[i + 1] as XY;
    const side = Math.hypot(bx - ax, by - ay);
    round += side;
    sides.push(side);
  }
  let best: (DrawnShore & { off: number }) | undefined;
  for (const outMeters of HAZARD_BUFFER_STEPS_M) {
    const wide = 2 * outMeters;
    const ends = sides.filter(
      (side, i) => Math.abs(side - wide) <= wide * END_OFF && isEnd(i, wide),
    ).length;
    if (ends < (sides.length < DERIVED_CORNERS ? 2 : 1)) continue;
    const alongMeters = area / wide;
    const off = Math.abs(round - 2 * (alongMeters + wide)) / round;
    if (off <= SIDES_OFF && off < (best?.off ?? Number.POSITIVE_INFINITY))
      best = { alongMeters, outMeters, off };
  }
  return best && { alongMeters: best.alongMeters, outMeters: best.outMeters };
}

/** What's said of how big a hazard is: the kind of drawing it's called, and the size that goes with that. */
export interface SaidSize {
  geometryKind: HazardShape['geometryKind'];
  extentMeters?: number;
  shore?: DrawnShore;
}

/** Past a drawing by more than this is farther out than it: under it, it's how the outline was rounded. */
const FARTHER_M = 0.5;
/** And this share of the drawing's own margin, which is grown a little unevenly along a line miles long. */
const FARTHER_SHARE = 0.01;
/** How close together an outline is looked at between its corners, and the most places along one that are. */
const LOOKED_AT_M = 5;
const LOOKED_AT_MOST = 1_000;

const ringsOf = (shape: Polygon | MultiPolygon): readonly (readonly number[][])[] =>
  shape.type === 'Polygon' ? shape.coordinates : shape.coordinates.flat();

/** How far round a drawing the map draws (`hazardFootprint`): never thinner than a meter, with no width of its own. */
const marginOf = ({ geometryKind, geometry, radiusMeters, bufferMeters }: HazardShape): number =>
  Math.max(
    geometry.type === 'Point' || geometry.type === 'LineString' ? 1 : 0,
    (geometryKind === 'point_radius' ? radiusMeters : bufferMeters) ?? 0,
  );

/** Whether any of this outline is more than `meters` from a drawing. Inside an area it isn't any way from it. */
function goesPast(
  geometry: HazardShape['geometry'],
  outline: Polygon | MultiPolygon,
  meters: number,
): boolean {
  const isArea = geometry.type === 'Polygon' || geometry.type === 'MultiPolygon';
  const drawn: readonly (readonly number[][])[] = isArea
    ? ringsOf(geometry)
    : [geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates];
  const [lng0 = 0, lat0 = 0] = drawn[0]?.[0] ?? [];
  const M = 111_195;
  const cos = Math.cos((lat0 * Math.PI) / 180);
  const flat = (rings: readonly (readonly number[][])[]): XY[][] =>
    rings.map((ring) =>
      ring.map(([lng = 0, lat = 0]) => [(lng - lng0) * cos * M, (lat - lat0) * M]),
    );
  const own = flat(drawn);
  const sides = own.flatMap((path) =>
    path.length === 1
      ? path.map((p) => [p, p] as const)
      : path.slice(1).map((to, i) => [path[i] as XY, to] as const),
  );
  const rings = flat(ringsOf(outline));
  // The side the last place was by. The next is nearly always by it too, or by the one after, and an outline can have
  // 8,000 corners beside a drawing of 500: looked at from the start each time, that's a second's work.
  let by = 0;
  const near = (p: XY, from: number, to: number): boolean => {
    for (let k = from; k < to; k++) {
      const side = (by + k) % sides.length;
      const [a, b] = sides[side] as readonly [XY, XY];
      if (toSegment(p, a, b) > meters) continue;
      by = side;
      return true;
    }
    return false;
  };
  const isPast = (p: XY): boolean =>
    !near(p, 0, Math.min(3, sides.length)) &&
    !(isArea && insideRings(p, own)) &&
    !near(p, 3, sides.length);
  let round = 0;
  for (const ring of rings)
    for (const [i, [x, y]] of ring.entries()) {
      const [nx, ny] = ring[i + 1] ?? [x, y];
      round += Math.hypot(nx - x, ny - y);
    }
  const apart = Math.max(LOOKED_AT_M, round / LOOKED_AT_MOST);
  return rings.some((ring) =>
    ring.some(([x, y], i) => {
      if (isPast([x, y])) return true;
      // Between its corners too: one that closes the mouth of a cove has every corner on the drawing.
      const [nx, ny] = ring[i + 1] ?? [x, y];
      const steps = Math.ceil(Math.hypot(nx - x, ny - y) / apart);
      for (let k = 1; k < steps; k++)
        if (isPast([x + ((nx - x) * k) / steps, y + ((ny - y) * k) / steps])) return true;
      return false;
    }),
  );
}

/** A line carried straight on past both its ends, this many meters. */
function carriedOn(line: LineString, meters: number): LineString {
  const past = (end: Position | undefined, before: Position | undefined): Position[] => {
    const [[lng = 0, lat = 0], [lngB = 0, latB = 0]] = [end ?? [], before ?? []];
    const long = haversineMeters({ lat, lng }, { lat: latB, lng: lngB });
    return long > 0
      ? [[lng + ((lng - lngB) * meters) / long, lat + ((lat - latB) * meters) / long]]
      : [];
  };
  const way = line.coordinates;
  return {
    type: 'LineString',
    coordinates: [...past(way[0], way[1]), ...way, ...past(way.at(-1), way.at(-2))],
  };
}

/**
 * How big a hazard is said to be, by its drawing and by its outline on the map (`clippedFootprint`).
 *
 * With nobody else's folded into it, the outline is the drawing's own, or what the lake left of it, and the words
 * are the drawing's. Folded into it, one that stays inside changes nothing. One that goes past it in any direction
 * makes the hazard more than was drawn, so it's "An area", as wide as the two together are: a depth read off the
 * first drawing would be less than the map shows (D616). A line stays one, as long as they come to, while what's
 * in it lies along it or carries it on: two people's ridges are never drawn in just the same place.
 *
 * Worked out as it's read and never stored, so a fold that's undone has the first drawing's words again.
 */
export function saidSize(
  shape: HazardShape,
  outline: Polygon | MultiPolygon | undefined,
): SaidSize {
  const extentMeters = drawnExtent(shape);
  const { geometryKind, geometry } = shape;
  const size = (kind: SaidSize['geometryKind'], meters: number | undefined): SaidSize => ({
    geometryKind: kind,
    ...(meters !== undefined ? { extentMeters: meters } : {}),
  });
  if (outline === undefined) return size(geometryKind, extentMeters);
  const margin = marginOf(shape);
  const rounded = FARTHER_M + margin * FARTHER_SHARE;
  if (!goesPast(geometry, outline, margin + rounded)) {
    const shore = drawnShore(shape, outline);
    return { ...size(geometryKind, extentMeters), ...(shore !== undefined ? { shore } : {}) };
  }
  const widest = widestMeters(
    ringsOf(outline)
      .flat()
      .map(([lng = 0, lat = 0]) => ({ lat, lng })),
  );
  if (
    geometry.type === 'LineString' &&
    !goesPast(carriedOn(geometry, widest), outline, 2 * margin + rounded)
  )
    return size('line', Math.max(extentMeters ?? 0, widest));
  // Never narrower than it was said to be before: some of its own drawing can be on land, and off the outline.
  const before =
    geometry.type === 'LineString'
      ? widestMeters(geometry.coordinates.map(([lng = 0, lat = 0]) => ({ lat, lng })))
      : (extentMeters ?? 0);
  return size('polygon', Math.max(before, widest));
}
