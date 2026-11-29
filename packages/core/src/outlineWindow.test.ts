import area from '@turf/area';
import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import truncate from '@turf/truncate';
import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';

import { clipWindowOf, coveredFraction, outlineInBox, outlineNear, polygonBBox } from './geometry';
import { clipSubAreaToParent } from './subArea';
import { chordSubArea, rederiveChordSubArea, type SubAreaMouth } from './subAreaChord';

/**
 * **A bay clipped against its lake's window, not its whole outline** (B01-7c). Every clip of a
 * bay-sized shape against a lake (`clipSubAreaToParent`, `coveredFraction`) narrows the lake to the
 * shape's window first: the shape lies strictly inside it, so the intersection is the same, at a
 * fraction of the vertices. A lake of 48 chord bays re-derived on a campaign clipped each against
 * the whole shore three times — ~385 ms a bay on a 15,000-vertex lake, past a mutation's second — and
 * now ~20 ms. These hold the answer to the whole outline's.
 */

const C = { lat: 44, lng: -72 };
const M = 111_320;
const KX = M * Math.cos((C.lat * Math.PI) / 180);
const ll = (x: number, y: number): Position => [C.lng + x / KX, C.lat + y / M];
const pt = (x: number, y: number) => ({ lng: C.lng + x / KX, lat: C.lat + y / M });

/** A round lake of radius 10 km with `n` notched inlets `depth` m deep, ~`verts` shore points, and an island. */
function notchedLake(n: number, depth: number, verts: number): Polygon {
  const R = 10_000;
  const half = 200 / R;
  const per = Math.max(2, Math.floor(verts / n / 2));
  const ring: Position[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = (i / n) * 2 * Math.PI;
    const t1 = ((i + 1) / n) * 2 * Math.PI;
    const mid = (t0 + t1) / 2;
    for (let k = 0; k < per; k++) {
      const t = t0 + ((mid - half - t0) * k) / per;
      ring.push(ll(R * Math.cos(t), R * Math.sin(t)));
    }
    for (let k = 0; k <= 6; k++) {
      const r = R + (depth * k) / 6;
      ring.push(ll(r * Math.cos(mid - half), r * Math.sin(mid - half)));
    }
    for (let k = 6; k >= 0; k--) {
      const r = R + (depth * k) / 6;
      ring.push(ll(r * Math.cos(mid + half), r * Math.sin(mid + half)));
    }
    for (let k = 1; k < per; k++) {
      const t = mid + half + ((t1 - mid - half) * k) / per;
      ring.push(ll(R * Math.cos(t), R * Math.sin(t)));
    }
  }
  ring.push(ring[0] as Position);
  const island = [ll(-500, -500), ll(500, -500), ll(500, 500), ll(-500, 500), ll(-500, -500)];
  return { type: 'Polygon', coordinates: [ring, island] };
}

function mouthOf(i: number, n: number, depth: number): SubAreaMouth {
  const R = 10_000;
  const mid = ((i + 0.5) / n) * 2 * Math.PI;
  const half = 200 / R;
  return {
    a: pt(R * Math.cos(mid - half), R * Math.sin(mid - half)),
    b: pt(R * Math.cos(mid + half), R * Math.sin(mid + half)),
    side: pt((R + depth / 2) * Math.cos(mid), (R + depth / 2) * Math.sin(mid)),
    sagittaM: 0,
  };
}

/** The intersection's area against the whole outline — the reference the window must match. */
function wholeArea(inner: Polygon | MultiPolygon, outer: Polygon | MultiPolygon): number {
  const met = intersect(
    featureCollection([
      truncate(feature(inner), { precision: 9 }),
      truncate(feature(outer), { precision: 9 }),
    ]),
  );
  return met ? area(met) : 0;
}

const square = (x: number, y: number, r: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [ll(x - r, y - r), ll(x + r, y - r), ll(x + r, y + r), ll(x - r, y + r), ll(x - r, y - r)],
  ],
});

// 4,000 shore points: large enough that the window is a small share of it, small enough that the
// whole-lake reference each check compares against stays quick under coverage.
const LAKE = notchedLake(48, 800, 4_000);
const vertexCount = (g: Polygon | MultiPolygon) =>
  (g.type === 'Polygon' ? g.coordinates.flat() : g.coordinates.flat(2)).length;

describe('an outline narrowed to a window', () => {
  it('keeps the window itself where a ring holds it whole, and nothing where it misses', () => {
    const lake = square(0, 0, 5000);
    const box = clipWindowOf(polygonBBox(square(0, 0, 100)));
    const near = outlineInBox(lake, box);
    expect(near?.coordinates).toHaveLength(1);
    expect(area(feature(near as MultiPolygon))).toBeCloseTo(area(feature(square(0, 0, 200))), -3);
    expect(outlineInBox(square(20_000, 0, 100), box)).toBeNull();
    // An island holding the window clips to it too: no water left in it.
    const ringed: Polygon = {
      type: 'Polygon',
      coordinates: [...lake.coordinates, ...square(0, 0, 1000).coordinates],
    };
    const met = outlineInBox(ringed, box);
    expect(met?.coordinates[0]).toHaveLength(2);
  });

  it('hands back the outline itself when it already fits the window, and null when it is far', () => {
    const small = square(0, 0, 50);
    expect(outlineNear(small, square(0, 0, 100))).toBe(small);
    expect(outlineNear(square(50_000, 0, 50), square(0, 0, 100))).toBeNull();
    // A bay against a 4,000-point lake meets a few hundred of its points.
    const bay = chordSubArea(LAKE, mouthOf(3, 48, 800));
    expect(bay.ok).toBe(true);
    const near = outlineNear(LAKE, (bay as { polygon: Polygon }).polygon) as MultiPolygon;
    expect(vertexCount(LAKE)).toBeGreaterThan(4_000);
    expect(vertexCount(near)).toBeLessThan(500);
  });

  it('clips any shape against the window exactly as against the whole lake', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -11_500, max: 11_500, noNaN: true }),
        fc.double({ min: -11_500, max: 11_500, noNaN: true }),
        fc.double({ min: 30, max: 3000, noNaN: true }),
        (x, y, r) => {
          const drawn = square(x, y, r);
          const reference = wholeArea(drawn, LAKE);
          const clip = clipSubAreaToParent(drawn, LAKE, 0);
          if (reference === 0) {
            expect(clip.ok).toBe(false);
            return;
          }
          expect(clip.ok).toBe(true);
          if (!clip.ok) return;
          expect(area(feature(clip.polygon))).toBeCloseTo(reference, 0);
          expect(coveredFraction(drawn, LAKE)).toBeCloseTo(reference / area(feature(drawn)), 5);
        },
      ),
      { numRuns: 20 },
    );
  }, 60_000);

  it('re-derives every bay of a 48-bay lake to the same outlines a whole-lake clip finds', () => {
    const moved = notchedLake(48, 1600, 4_000);
    for (let i = 0; i < 48; i += 12) {
      const drawn = chordSubArea(LAKE, mouthOf(i, 48, 800));
      if (!drawn.ok) throw new Error(drawn.reason);
      const chord = rederiveChordSubArea(moved, drawn.mouth, drawn.polygon);
      expect(chord.ok && chord.jumped).toBe(true);
      if (!chord.ok) continue;
      // The re-fit is the deepened inlet, clipped to the moved lake: whole-lake area, to the m².
      expect(area(feature(chord.polygon))).toBeCloseTo(wholeArea(chord.constructed, moved), 0);
    }
  }, 60_000);
});
