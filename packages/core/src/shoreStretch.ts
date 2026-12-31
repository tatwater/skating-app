/**
 * **A stretch of shore, known again from its drawing.** Two ends and a depth go in (`deriveShoreBand`) and an
 * ordinary area comes out, which is all that's stored. Opened again to be changed, that area had forty corners,
 * or two hundred, and nothing to change it by: its ends and how far out it goes were gone.
 *
 * They're all still in it. A band's outline is everywhere its own depth from the shore it follows, on the land
 * side as much as the water's, and the shore goes in at one end and out at the other. So this reads the two
 * ends off the lake's outline, and the depth off the band's, and then holds every corner to them. Nothing a
 * person draws by hand stands up to that, and one that doesn't is an area, as it was.
 *
 * Read back rather than stored beside it, so it's as true of one posted by the phone, or before anyone thought
 * to ask, and there's still one kind of area everywhere else.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { LatLng } from './geometry';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
import { boundaryRings, deriveShoreBand, pathLengthMeters } from './shoreBand';

export interface ShoreStretch {
  /** Where it starts and stops, on the shore. */
  ends: [LatLng, LatLng];
  /** How far from the shoreline it goes. */
  halfWidthMeters: number;
  /** It goes the long way round between them. */
  theOtherWay: boolean;
  /** How much shore it follows. */
  arcLengthMeters: number;
}

type XY = readonly [x: number, y: number];

/** How far a corner may be from the depth it should be at: a shoreline is simplified by a sixteenth of it. */
const OFF_SHARE = 0.15;
const OFF_LEAST_M = 0.75;
/** Corners that needn't be at that depth, only within it: where an end was cut across a bend. */
const INSIDE_SHARE = 0.1;
const INSIDE_LEAST = 2;
/** Separate runs of shore inside one band that are tried: a wiggle leaves it and comes back. */
const RUNS_TRIED = 6;
/**
 * Pairs of ends drawn again, each from both, to see if the same band comes out: the slow way to ask, a quarter of
 * a second a pair on a long one, with the screen waiting. Of 500 read back this way it was always the first.
 */
const DRAWN_AGAIN = 2;
/**
 * How far a square end may be from its band's own width, and the shore from the middle of it. An end is cut
 * square to the shore as it is, and a long band follows a simpler one, so the cut can be 20° off, and that much
 * longer. Only one with a square corner either side is let be that far out: any side of a band can be about as
 * long as it's wide.
 */
const SQUARE_SHARE = { cut: 0.1, any: 0.05 };
const MIDDLE_SHARE = { cut: 0.05, any: 0.02 };
/** The least a corner turns to be a square one, as the sine of it: 32° either way. */
const SQUARE_CORNER = 0.85;

const crossOf = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

function inside([x, y]: XY, ring: readonly XY[]): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as XY;
    const [xj, yj] = ring[j] as XY;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

function toSegment([x, y]: XY, [ax, ay]: XY, [bx, by]: XY): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
  return Math.hypot(ax + t * dx - x, ay + t * dy - y);
}

/** How far a point is from a path, or from a ring when it closes. */
function toPath(p: XY, path: readonly XY[]): number {
  let least = path.length === 1 ? toSegment(p, path[0] as XY, path[0] as XY) : Infinity;
  for (let i = 0; i + 1 < path.length; i++)
    least = Math.min(least, toSegment(p, path[i] as XY, path[i + 1] as XY));
  return least;
}

/** A shoreline as a path that goes round and round: a place on it is an edge and how far along it. */
class Shore {
  /** How far round it each corner is. */
  private readonly upTo: number[] = [0];
  constructor(readonly ring: readonly XY[]) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i] as XY;
      const [bx, by] = ring[(i + 1) % ring.length] as XY;
      this.upTo.push((this.upTo[i] as number) + Math.hypot(bx - ax, by - ay));
    }
  }
  /** How much shore there is between two places. */
  meters(from: number, to: number): number {
    const n = this.ring.length;
    const at = (place: number) => {
      const [turns, edge] = [Math.floor(place / n), Math.floor(place) % n];
      const [low, high] = [this.upTo[edge] as number, this.upTo[edge + 1] as number];
      return turns * (this.upTo[n] as number) + low + (place - Math.floor(place)) * (high - low);
    };
    return at(to) - at(from);
  }
  at(place: number): XY {
    const n = this.ring.length;
    const edge = Math.floor(place);
    const along = place - edge;
    const [ax, ay] = this.ring[((edge % n) + n) % n] as XY;
    if (along === 0) return [ax, ay];
    const [bx, by] = this.ring[(((edge + 1) % n) + n) % n] as XY;
    return [ax + along * (bx - ax), ay + along * (by - ay)];
  }
  /** The shore from one place on to a later one, both ends in it. */
  between(from: number, to: number): XY[] {
    const out = [this.at(from)];
    for (let i = Math.floor(from) + 1; i < to; i++) out.push(this.at(i));
    out.push(this.at(to));
    return out;
  }
  /** The first place `meters` from `from` in a straight line, going on (`1`) or back (`-1`), short of `until`. */
  away(from: number, meters: number, way: 1 | -1, until: number): number | null {
    const start = this.at(from);
    const far = (place: number) => {
      const [x, y] = this.at(place);
      return Math.hypot(x - start[0], y - start[1]);
    };
    let near = from;
    while (way * (until - near) > 0) {
      const corner = way > 0 ? Math.floor(near) + 1 : Math.ceil(near) - 1;
      const next = way > 0 ? Math.min(corner, until) : Math.max(corner, until);
      if (far(next) >= meters) {
        // It gets further from there on along one edge, near enough: halved down to a hair.
        let [low, high] = [near, next];
        for (let i = 0; i < 40; i++) {
          const middle = (low + high) / 2;
          if (far(middle) >= meters) high = middle;
          else low = middle;
        }
        return high;
      }
      near = next;
    }
    return null;
  }
}

/** Where a shoreline goes into or out of a band: how wide the band's side is there, if it's cut square. */
interface Crossing {
  place: number;
  /** Half the side it goes through, when it goes through the middle of it. */
  squareAt: number | null;
  /** That side has a square corner at each end, both turning the same way, as where a band is cut. */
  cut: boolean;
}

function isCut(band: readonly XY[], side: number): boolean {
  const n = band.length;
  const way = (i: number): XY => {
    const [[ax, ay], [bx, by]] = [band[(i + n) % n] as XY, band[(i + 1 + n) % n] as XY];
    const length = Math.hypot(bx - ax, by - ay);
    return [(bx - ax) / length, (by - ay) / length];
  };
  const [before, along, after] = [way(side - 1), way(side), way(side + 1)];
  const [into, out] = [crossOf(...before, ...along), crossOf(...along, ...after)];
  return into * out > 0 && Math.min(Math.abs(into), Math.abs(out)) > SQUARE_CORNER;
}

/** The runs of a shoreline that are inside a band, in order round it. */
function runsInside(shore: Shore, band: readonly XY[]): { from: Crossing; to: Crossing }[] {
  const [minX, minY, maxX, maxY] = band.reduce(
    ([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const { ring } = shore;
  const crossings: Crossing[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i] as XY;
    const [bx, by] = ring[(i + 1) % ring.length] as XY;
    if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) continue;
    if (Math.max(ay, by) < minY || Math.min(ay, by) > maxY) continue;
    for (let j = 0; j < band.length; j++) {
      const [cx, cy] = band[j] as XY;
      const [dx, dy] = band[(j + 1) % band.length] as XY;
      const turn = crossOf(bx - ax, by - ay, dx - cx, dy - cy);
      if (turn === 0) continue;
      const t = crossOf(cx - ax, cy - ay, dx - cx, dy - cy) / turn;
      const u = crossOf(cx - ax, cy - ay, bx - ax, by - ay) / turn;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const half = Math.hypot(dx - cx, dy - cy) / 2;
      const cut = isCut(band, j);
      const middle = Math.abs(u - 0.5) < MIDDLE_SHARE[cut ? 'cut' : 'any'];
      crossings.push({ place: i + t, squareAt: middle ? half : null, cut });
    }
  }
  crossings.sort((a, b) => a.place - b.place);
  const runs: { from: Crossing; to: Crossing }[] = [];
  for (const [i, from] of crossings.entries()) {
    const next = crossings[(i + 1) % crossings.length] as Crossing;
    const to = i + 1 < crossings.length ? next : { ...next, place: next.place + ring.length };
    if (to.place - from.place < 1e-9) continue;
    if (inside(shore.at((from.place + to.place) / 2), band)) runs.push({ from, to });
  }
  return runs;
}

/** Is this what a band along `arc`, that far out on both sides, looks like? */
function follows(band: readonly XY[], arc: readonly XY[], halfWidth: number): boolean {
  const off = Math.max(OFF_LEAST_M, halfWidth * OFF_SHARE);
  let short = Math.max(INSIDE_LEAST, Math.floor(band.length * INSIDE_SHARE));
  for (const corner of band) {
    const out = toPath(corner, arc);
    if (out > halfWidth + off) return false;
    if (out < halfWidth - off && --short < 0) return false;
  }
  // The other way about, or a band along half of it would pass for one along the whole.
  return covers(band, arc, off);
}

const covers = (band: readonly XY[], arc: readonly XY[], off: number): boolean => {
  const round = [...band, band[0] as XY];
  return arc.every((p) => inside(p, band) || toPath(p, round) <= off);
};

/**
 * The stretch of this lake's shore an area follows, or `null` when it isn't one: drawn by hand, or on an
 * outline that has been put right since.
 */
export function shoreStretchOf(
  body: Polygon | MultiPolygon,
  /** The area's corners, unclosed, as a draft holds them. */
  corners: readonly LatLng[],
): ShoreStretch | null {
  const [origin] = corners;
  if (origin === undefined || corners.length < 4) return null;
  const M = 111_195;
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  const xy = ({ lat, lng }: LatLng): XY => [(lng - origin.lng) * cos * M, (lat - origin.lat) * M];
  const latLng = ([x, y]: XY): LatLng => ({
    lat: origin.lat + y / M,
    lng: origin.lng + x / (cos * M),
  });
  const band = corners.map(xy);

  const known = (
    shore: Shore,
    { from, to }: { from: number; to: number },
    halfWidthMeters: number,
  ): ShoreStretch => {
    const arcLengthMeters = pathLengthMeters(shore.between(from, to).map(latLng));
    const rest = pathLengthMeters(shore.between(to, from + shore.ring.length).map(latLng));
    return {
      ends: [latLng(shore.at(from)), latLng(shore.at(to))],
      halfWidthMeters,
      theOtherWay: arcLengthMeters > rest,
      arcLengthMeters,
    };
  };

  const again: { stretch: ShoreStretch; cuts: number }[] = [];
  for (const { ring } of boundaryRings(body)) {
    const shore = new Shore(ring.map(xy));
    const runs = runsInside(shore, band);
    // One run and those after it, however many: a shore that comes near again past an end is inside the band
    // too, and no part of the stretch. The likeliest first, which has the most in it and the least left out.
    const long = runs.map(({ from, to }) => shore.meters(from.place, to.place));
    const tries = runs
      .flatMap(({ from }, i) => {
        let within = 0;
        return runs.map((_, k) => {
          const at = (i + k) % runs.length;
          const { to } = runs[at] as (typeof runs)[number];
          within += long[at] as number;
          const place = to.place + (i + k >= runs.length ? ring.length : 0);
          const outside = shore.meters(from.place, place) - within;
          return { from, to: { ...to, place }, likely: within - 2 * outside };
        });
      })
      .filter(({ from, to }) => to.place - from.place <= ring.length)
      .sort((a, b) => b.likely - a.likely);

    // Both ends cut square, and as wide as each other: those are the ends, whatever's between them.
    for (const { from, to } of tries) {
      const width = HAZARD_BUFFER_STEPS_M.find(
        (step) => isSquare(from, step) && isSquare(to, step),
      );
      if (width === undefined) continue;
      const run = { from: from.place, to: to.place };
      if (follows(band, shore.between(run.from, run.to), width)) return known(shore, run, width);
      again.push({ stretch: known(shore, run, width), cuts: Number(from.cut) + Number(to.cut) });
    }

    for (const { from, to } of tries.slice(0, RUNS_TRIED)) {
      const whole = shore.between(from.place, to.place);
      const outs = band.map((corner) => toPath(corner, whole)).sort((a, b) => a - b);
      const typical = outs[Math.floor(outs.length * 0.6)] as number;
      for (const step of HAZARD_BUFFER_STEPS_M) {
        const asWide = isSquare(from, step) || isSquare(to, step);
        if (!asWide && Math.abs(typical - step) > Math.max(1.5, step * 0.35)) continue;
        // An end that couldn't be cut square was left round, which runs its own depth past where it stops.
        const starts = [shore.away(from.place, step, 1, to.place), from.place];
        const stops = [shore.away(to.place, step, -1, from.place), to.place];
        if (isSquare(from, step)) starts.reverse();
        if (isSquare(to, step)) stops.reverse();
        for (const start of starts) {
          for (const stop of stops) {
            if (start === null || stop === null || stop <= start) continue;
            const [atFrom, atTo] = [start === from.place, stop === to.place];
            // Asked above.
            if (atFrom && atTo && isSquare(from, step) && isSquare(to, step)) continue;
            const run = { from: start, to: stop };
            if (follows(band, shore.between(start, stop), step)) return known(shore, run, step);
            again.push({
              stretch: known(shore, run, step),
              cuts: Number(from.cut && atFrom) + Number(to.cut && atTo),
            });
          }
        }
      }
    }
  }

  // A long stretch of a detailed shore is kept simpler than the shore is, so it's a way off it in places.
  // Drawn again from the same two ends it comes out the same, which nothing else would. From the same one
  // first, too: a shore is made simpler from the end it starts at, and the other way about it can keep other
  // corners. Nothing says which was marked first, so both are drawn. A shore that keeps leaving its band crosses
  // it hundreds of times, so the pairs with the most cut ends go first: that's where a band stops.
  again.sort((a, b) => b.cuts - a.cuts);
  for (const { stretch } of again.slice(0, DRAWN_AGAIN)) {
    const [one, other] = stretch.ends;
    for (const ends of [[one, other] as const, [other, one] as const]) {
      const drawn: ShoreStretch = { ...stretch, ends: [...ends] };
      if (isDrawnFrom(body, drawn, band, xy)) return drawn;
    }
  }
  return null;
}

const isSquare = ({ squareAt, cut }: Crossing, halfWidth: number): boolean =>
  squareAt !== null &&
  Math.abs(squareAt - halfWidth) <= halfWidth * SQUARE_SHARE[cut ? 'cut' : 'any'];

function isDrawnFrom(
  body: Polygon | MultiPolygon,
  { ends, halfWidthMeters, theOtherWay }: ShoreStretch,
  band: readonly XY[],
  xy: (p: LatLng) => XY,
): boolean {
  const drawn = deriveShoreBand(body, ends[0], ends[1], { halfWidthMeters, theOtherWay });
  if (!drawn.ok) return false;
  const ring = drawn.band.vertices.map(xy);
  const round = [...ring, ring[0] as XY];
  const off = Math.max(OFF_LEAST_M, halfWidthMeters * OFF_SHARE);
  return (
    band.every((corner) => toPath(corner, round) <= off) &&
    ring.every((corner) => toPath(corner, [...band, band[0] as XY]) <= off)
  );
}
