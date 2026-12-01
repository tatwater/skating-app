import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answersOrphanBay,
  BAY_FLOOR_SHARE,
  BAY_HOLDERS_KEPT,
  BAY_TOUCH_METERS,
  bayClipAreas,
  bayEvidence,
  bayFacetOf,
  bayMeasureOwed,
  bayOutlineFingerprint,
  bayOverlapOfSmaller,
  bboxGapMeters,
  clearsBayFloor,
  currentBayHolders,
  measureBayCandidate,
  measureBayCandidates,
  outlineGapMeters,
  rankBayHolders,
} from './corpusBays';
import { CORPUS_TASK_FACETS } from './corpusTasks';
import {
  coveredFraction as coveredFractionOf,
  polygonBBox,
  polygonDistanceMeters,
  surfaceAreaSqM,
} from './geometry';
import { WATER_BODY_CLASSES } from './types';

/** Whether the next clip throws, as the clipper does on two near-coincident shores. */
const clipper = vi.hoisted(() => ({ throws: false, throwsOnce: false }));
vi.mock('./geometry', async (importOriginal) => {
  const real = await importOriginal<typeof import('./geometry')>();
  return {
    ...real,
    coveredFraction: (...args: Parameters<typeof real.coveredFraction>) => {
      if (clipper.throws) throw new Error('unable to complete output ring');
      if (clipper.throwsOnce) {
        clipper.throwsOnce = false;
        throw new Error('unable to complete output ring');
      }
      return real.coveredFraction(...args);
    },
  };
});
afterEach(() => {
  clipper.throws = false;
  clipper.throwsOnce = false;
});

/** A lng/lat rectangle. */
function box(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

const LAKE = box(-71.8, 43.6, -71.7, 43.7);
/** Straddles the lake's east shore: the western 40 % inside. */
const BAY = box(-71.704, 43.65, -71.694, 43.655);

const outlineOf = (p: Polygon) => ({ bbox: polygonBBox(p), surfaceAreaSqM: surfaceAreaSqM(p) });

describe('bayOutlineFingerprint and bayEvidence', () => {
  it('is the box to five places and the area to the square meter', () => {
    expect(
      bayOutlineFingerprint({
        bbox: { minLat: 43.123456789, minLng: -71.5, maxLat: 43.2, maxLng: -71.4 },
        surfaceAreaSqM: 1234.6,
      }),
    ).toBe('43.12346,-71.50000,43.20000,-71.40000;1235');
  });

  it('holds across float noise and moves with the outline', () => {
    const a = outlineOf(BAY);
    const noisy = {
      bbox: { ...a.bbox, minLat: a.bbox.minLat + 1e-9 },
      surfaceAreaSqM: a.surfaceAreaSqM + 0.1,
    };
    expect(bayOutlineFingerprint(noisy)).toBe(bayOutlineFingerprint(a));
    expect(bayOutlineFingerprint(outlineOf(box(-71.704, 43.65, -71.69, 43.655)))).not.toBe(
      bayOutlineFingerprint(a),
    );
  });

  it('marks an area not on file, and has no fingerprint without a box', () => {
    expect(bayOutlineFingerprint({ bbox: polygonBBox(BAY) })).toMatch(/;\?$/);
    expect(bayOutlineFingerprint({ bbox: polygonBBox(BAY), surfaceAreaSqM: Number.NaN })).toMatch(
      /;\?$/,
    );
    expect(bayOutlineFingerprint({})).toBeNull();
  });

  it('is the evidence, or unrecorded with no box', () => {
    expect(bayEvidence(outlineOf(BAY))).toBe(`outline:${bayOutlineFingerprint(outlineOf(BAY))}`);
    expect(bayEvidence({ surfaceAreaSqM: 10 })).toBeNull();
  });
});

describe('the stored holders and the facet', () => {
  const outline = outlineOf(BAY);
  const fp = bayOutlineFingerprint(outline) as string;

  it('reads not recorded until measured, and again once the outline moves', () => {
    expect(bayFacetOf(outline)).toBe('notRecorded');
    expect(bayMeasureOwed(outline)).toBe(true);
    const measured = {
      ...outline,
      bayHolders: [{ waterBodyId: 'a', share: 0.4 }],
      bayHoldersFor: fp,
    };
    expect(currentBayHolders(measured)).toEqual([{ waterBodyId: 'a', share: 0.4 }]);
    expect(bayMeasureOwed(measured)).toBe(false);
    expect(bayFacetOf(measured)).toBe('partlyInside');
    const moved = { ...measured, surfaceAreaSqM: outline.surfaceAreaSqM + 500 };
    expect(currentBayHolders(moved)).toBeNull();
    expect(bayFacetOf(moved)).toBe('notRecorded');
    expect(bayMeasureOwed({ bayHolders: [], bayHoldersFor: fp })).toBe(true);
  });

  it('is outside everything when nothing holds any of it, measured', () => {
    expect(
      bayFacetOf({
        ...outline,
        bayHolders: [{ waterBodyId: 'a', share: 0, offMeters: 40 }],
        bayHoldersFor: fp,
      }),
    ).toBe('outsideEverything');
    expect(bayFacetOf({ ...outline, bayHolders: [], bayHoldersFor: fp })).toBe('outsideEverything');
  });

  it('only ever files a tab the lane has', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 3 }),
        fc.boolean(),
        (shares, current) => {
          const facet = bayFacetOf({
            ...outline,
            bayHolders: shares.map((share, i) => ({ waterBodyId: String(i), share })),
            bayHoldersFor: current ? fp : 'other',
          });
          expect(CORPUS_TASK_FACETS.orphanBays).toContain(facet);
        },
      ),
    );
  });
});

describe('measureBayCandidate', () => {
  it('measures the share of the bay inside, and no distance where it overlaps', () => {
    const m = measureBayCandidate(BAY, LAKE);
    expect(m.share).toBeGreaterThan(0.38);
    expect(m.share).toBeLessThan(0.42);
    expect(m).toMatchObject({ offMeters: null, touching: true, approximate: false });
  });

  it('is whole for a bay wholly inside', () => {
    expect(measureBayCandidate(box(-71.75, 43.65, -71.74, 43.66), LAKE).share).toBe(1);
  });

  it('says how far off a body holding none of it lies, and whether it touches', () => {
    // ~800 m east of the lake's shore.
    const far = measureBayCandidate(box(-71.69, 43.65, -71.68, 43.66), LAKE);
    expect(far.share).toBe(0);
    expect(far.offMeters).toBeGreaterThan(700);
    expect(far.offMeters).toBeLessThan(900);
    expect(far.touching).toBe(false);
    // Edge to edge along the shore.
    const touching = measureBayCandidate(box(-71.7, 43.65, -71.69, 43.66), LAKE);
    expect(touching.share).toBe(0);
    expect(touching.offMeters).toBeLessThanOrEqual(BAY_TOUCH_METERS);
    expect(touching.touching).toBe(true);
  });

  it('falls back to the bay’s vertices when the clipper throws', () => {
    clipper.throws = true;
    const inside = measureBayCandidate(box(-71.75, 43.65, -71.74, 43.66), LAKE);
    expect(inside).toMatchObject({ share: 1, approximate: true, touching: true });
    const half = measureBayCandidate(box(-71.705, 43.65, -71.695, 43.66), LAKE);
    expect(half.share).toBe(0.5);
    expect(half.approximate).toBe(true);
  });

  it('reads a multipolygon bay', () => {
    const multi = {
      type: 'MultiPolygon' as const,
      coordinates: [box(-71.75, 43.65, -71.74, 43.66).coordinates, BAY.coordinates],
    };
    const m = measureBayCandidate(multi, LAKE);
    expect(m.share).toBeGreaterThan(0.5);
    expect(m.share).toBeLessThan(1);
  });

  it('keeps every share in [0, 1], rounded to four places (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -71.85, max: -71.65, noNaN: true }),
        fc.double({ min: 43.55, max: 43.75, noNaN: true }),
        fc.double({ min: 0.001, max: 0.05, noNaN: true }),
        (lng, lat, size) => {
          const m = measureBayCandidate(box(lng, lat, lng + size, lat + size / 2), LAKE);
          expect(m.share).toBeGreaterThanOrEqual(0);
          expect(m.share).toBeLessThanOrEqual(1);
          expect(Math.round(m.share * 10_000)).toBeCloseTo(m.share * 10_000, 6);
          expect(m.share > 0 ? m.offMeters === null : (m.offMeters ?? -1) >= 0).toBe(true);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('rankBayHolders', () => {
  it('keeps the larger shares, then the nearer of those holding none, then the order given', () => {
    const ranked = rankBayHolders([
      { id: 'far', share: 0, offMeters: 900 },
      { id: 'small', share: 0.1, offMeters: null },
      { id: 'near', share: 0, offMeters: 40 },
      { id: 'big', share: 0.6, offMeters: null },
      { id: 'tie', share: 0.1, offMeters: null },
    ]);
    expect(ranked.map((h) => h.id)).toEqual(['big', 'small', 'tie']);
    expect(BAY_HOLDERS_KEPT).toBe(3);
    expect(
      rankBayHolders(
        [
          { id: 'far', share: 0, offMeters: 900 },
          { id: 'near', share: 0, offMeters: 40 },
        ],
        5,
      ).map((h) => h.id),
    ).toEqual(['near', 'far']);
  });
});

describe('the clip and the floor', () => {
  it('splits the bay’s area by the share', () => {
    expect(bayClipAreas(0.25, 400)).toEqual({ keepsSqM: 100, dropsSqM: 300 });
    expect(bayClipAreas(2, 400)).toEqual({ keepsSqM: 400, dropsSqM: 0 });
    expect(bayClipAreas(0.5, Number.NaN)).toEqual({ keepsSqM: 0, dropsSqM: 0 });
  });

  it('clears the floor at a quarter', () => {
    expect(BAY_FLOOR_SHARE).toBe(0.25);
    expect(clearsBayFloor(0.25)).toBe(true);
    expect(clearsBayFloor(0.2499)).toBe(false);
  });
});

describe('bayOverlapOfSmaller', () => {
  it('reads a small orphan inside a large bay, and a large orphan around a small one, as whole', () => {
    const big = box(-71.76, 43.64, -71.73, 43.67);
    const small = box(-71.75, 43.65, -71.745, 43.655);
    expect(bayOverlapOfSmaller(small, big)).toBeCloseTo(1, 6);
    expect(bayOverlapOfSmaller(big, small)).toBeCloseTo(1, 6);
  });

  it('is a fraction for two outlines of one bay, and 0 for shapes apart or empty', () => {
    const a = box(-71.75, 43.65, -71.74, 43.66);
    const b = box(-71.745, 43.65, -71.735, 43.66);
    expect(bayOverlapOfSmaller(a, b)).toBeCloseTo(0.5, 2);
    expect(bayOverlapOfSmaller(a, box(-71.7, 43.65, -71.69, 43.66))).toBe(0);
    const flat = box(-71.75, 43.65, -71.75, 43.66);
    expect(bayOverlapOfSmaller(flat, a)).toBe(0);
  });

  it('counts the orphan’s vertices when the clipper throws', () => {
    clipper.throws = true;
    expect(bayOverlapOfSmaller(box(-71.75, 43.65, -71.745, 43.655), LAKE)).toBe(1);
  });
});

describe('facetOf for an orphan bay', () => {
  it('files the measured holders’ tab', async () => {
    const { facetOf } = await import('./corpusFacets');
    const outline = outlineOf(BAY);
    const fp = bayOutlineFingerprint(outline) as string;
    const base = { name: 'Hebron Bay', type: 'bay' as const, ...outline };
    expect(facetOf('orphanBays', base)).toBe('notRecorded');
    expect(
      facetOf('orphanBays', {
        ...base,
        bayHolders: [{ waterBodyId: 'a', share: 0.43 }],
        bayHoldersFor: fp,
      }),
    ).toBe('partlyInside');
  });
});

describe('outlineGapMeters', () => {
  it('agrees with polygonDistanceMeters for outlines apart (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.0005, max: 0.2, noNaN: true }),
        fc.double({ min: -0.05, max: 0.05, noNaN: true }),
        fc.double({ min: 0.001, max: 0.03, noNaN: true }),
        fc.double({ min: 0.001, max: 0.03, noNaN: true }),
        (gapDeg, slide, w, h) => {
          const a = box(-71.75, 43.65, -71.75 + w, 43.65 + h);
          const b = box(
            -71.75 + w + gapDeg,
            43.65 + slide,
            -71.75 + 2 * w + gapDeg,
            43.65 + slide + h,
          );
          const fast = outlineGapMeters(a, b);
          const slow = polygonDistanceMeters(a, b);
          expect(Math.abs(fast - slow)).toBeLessThanOrEqual(1 + slow * 0.005);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('is 0 where edges meet, and reads a lake with an island ring', () => {
    expect(outlineGapMeters(box(-71.7, 43.65, -71.69, 43.66), LAKE)).toBe(0);
    const crossing = box(-71.71, 43.65, -71.69, 43.66);
    expect(outlineGapMeters(crossing, LAKE)).toBe(0);
    const withIsland: Polygon = {
      type: 'Polygon',
      coordinates: [
        LAKE.coordinates[0] ?? [],
        box(-71.76, 43.64, -71.74, 43.66).coordinates[0] ?? [],
      ],
    };
    // A bay in the island's middle lies about 800 m from the island's shore.
    const inIsland = outlineGapMeters(box(-71.7501, 43.6499, -71.7499, 43.6501), withIsland);
    expect(inIsland).toBeGreaterThan(700);
    expect(inIsland).toBeLessThan(900);
  });

  it('widens its window until it reaches a far outline, and has none for an empty one', () => {
    const far = outlineGapMeters(
      box(-71.75, 43.65, -71.74, 43.66),
      box(-71.3, 43.65, -71.29, 43.66),
    );
    expect(far).toBeGreaterThan(35_000);
    expect(outlineGapMeters({ type: 'Polygon', coordinates: [] }, LAKE)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });
});

describe('the clip, narrowed to the bay’s window', () => {
  /** An L-shaped lake with two islands, one near the bay and one far. */
  const L_LAKE: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-71.8, 43.6],
        [-71.7, 43.6],
        [-71.7, 43.64],
        [-71.76, 43.64],
        [-71.76, 43.7],
        [-71.8, 43.7],
        [-71.8, 43.6],
      ],
      box(-71.745, 43.61, -71.735, 43.62).coordinates[0] ?? [],
      box(-71.79, 43.68, -71.785, 43.685).coordinates[0] ?? [],
    ],
  };

  it('measures what the whole outline measures (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -71.82, max: -71.7, noNaN: true }),
        fc.double({ min: 43.59, max: 43.7, noNaN: true }),
        fc.double({ min: 0.002, max: 0.04, noNaN: true }),
        (lng, lat, size) => {
          const bay = box(lng, lat, lng + size, lat + size / 2);
          const windowed = measureBayCandidate(bay, L_LAKE);
          let whole = 0;
          try {
            whole = Math.round(coveredFractionOf(bay, L_LAKE) * 10_000) / 10_000;
          } catch {
            return;
          }
          expect(Math.abs(windowed.share - whole)).toBeLessThanOrEqual(0.0002);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('reads a multipolygon lake, dropping the parts outside the window', () => {
    const two = {
      type: 'MultiPolygon' as const,
      coordinates: [LAKE.coordinates, box(-71.5, 43.6, -71.4, 43.7).coordinates],
    };
    expect(measureBayCandidate(BAY, two).share).toBeCloseTo(
      measureBayCandidate(BAY, LAKE).share,
      4,
    );
  });

  it('falls back to the whole outline when the window’s cut edges choke the clipper', () => {
    clipper.throwsOnce = true;
    const m = measureBayCandidate(BAY, LAKE);
    expect(m.approximate).toBe(false);
    expect(m.share).toBeGreaterThan(0.38);
  });
});

describe('measureBayCandidates — the distance exact only where it can matter', () => {
  it('ranks the same holders as measuring every distance exactly (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            lng: fc.double({ min: -71.75, max: -71.6, noNaN: true }),
            lat: fc.double({ min: 43.6, max: 43.7, noNaN: true }),
            size: fc.double({ min: 0.001, max: 0.02, noNaN: true }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (specs) => {
          const candidates = specs.map((c, i) => ({
            ref: i,
            polygon: box(c.lng, c.lat, c.lng + c.size, c.lat + c.size),
          }));
          const fast = rankBayHolders(measureBayCandidates(BAY, candidates, 3));
          const slow = rankBayHolders(
            candidates.map((c) => ({ ref: c.ref, ...measureBayCandidate(BAY, c.polygon) })),
          );
          expect(fast.map((m) => [m.ref, m.share, m.offMeters])).toEqual(
            slow.map((m) => [m.ref, m.share, m.offMeters]),
          );
          expect(fast.every((m) => m.offExact)).toBe(true);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('measures none edge to edge past touching when asked for none, and says so', () => {
    const [far, touching] = measureBayCandidates(
      BAY,
      [
        { ref: 'far', polygon: box(-71.6, 43.65, -71.59, 43.66) },
        { ref: 'touching', polygon: box(-71.694, 43.65, -71.69, 43.66) },
      ],
      0,
    );
    expect(far).toMatchObject({ ref: 'far', share: 0, touching: false, offExact: false });
    expect(far?.offMeters).toBeGreaterThan(7000);
    expect(touching).toMatchObject({ ref: 'touching', share: 0, touching: true, offExact: true });
  });

  it('reads the gap between two boxes, 0 where they meet', () => {
    const a = polygonBBox(box(-71.75, 43.65, -71.74, 43.66));
    expect(bboxGapMeters(a, a)).toBe(0);
    const east = polygonBBox(box(-71.73, 43.65, -71.72, 43.66));
    expect(bboxGapMeters(a, east)).toBeGreaterThan(780);
    expect(bboxGapMeters(a, east)).toBeLessThan(820);
    expect(bboxGapMeters(east, a)).toBeCloseTo(bboxGapMeters(a, east), 6);
  });
});

describe('the classes that answer an orphan bay (Co39)', () => {
  it('a body of its own answers it; bay and unclassified never do', () => {
    for (const cls of WATER_BODY_CLASSES) {
      expect(answersOrphanBay(cls), cls).toBe(cls !== 'bay' && cls !== 'unclassified');
    }
  });
});
