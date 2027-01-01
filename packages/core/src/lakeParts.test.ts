import area from '@turf/area';
import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { silhouetteRings } from './bodySilhouette';
import horseshoe from './fixtures/horseshoe.json';
import outlines from './fixtures/outlines.json';
import { bearingDegrees, type LatLng, pointInPolygon } from './geometry';
import {
  biggestPieceShare,
  hasMiddle,
  lakeParts,
  lakePartsOfRings,
  offeredParts,
  outlineReachMeters,
  PARTITION_SECTORS,
  PARTS_MAX_LENGTH_M,
  type PartitionSector,
  partNoun,
  reachOfRings,
  tooLongForParts,
} from './lakeParts';
import {
  compassSectorFor,
  partOfLake,
  sectorAt,
  sectorFrame,
  sectorPolygon,
  wayFromMiddle,
} from './sectorGeometry';
import { COMPASS_SECTORS } from './types';

const LAT = 44.2;
const LNG = -72.3;
const COS = Math.cos((LAT * Math.PI) / 180);

/** Kilometers east and north of a fixed point, as `[lng, lat]`. */
const at = (x: number, y: number): Position => [LNG + x / 111.32 / COS, LAT + y / 111.32];
const lake = (...points: [number, number][]): Polygon => {
  const ring = points.map(([x, y]) => at(x, y));
  return { type: 'Polygon', coordinates: [[...ring, ring[0] as Position]] };
};
const ringsOf = (geom: Polygon | MultiPolygon): Position[][] =>
  geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat(1);
const pointsOf = (geom: Polygon | MultiPolygon): Position[] => ringsOf(geom).flat(1);

/** The lake's farthest point along a compass word. */
function farthest(geom: Polygon | MultiPolygon, sector: (typeof COMPASS_SECTORS)[number]) {
  const rad = (COMPASS_SECTORS.indexOf(sector) * Math.PI) / 4;
  const along = ([lng, lat]: Position) =>
    (lng as number) * COS * Math.sin(rad) + (lat as number) * Math.cos(rad);
  const best = pointsOf(geom).reduce((a, b) => (along(b) > along(a) ? b : a));
  return { lng: best[0] as number, lat: best[1] as number };
}

/** Is a shore point in a shape, given the hair a shoreline point is out by? */
const holds = (shape: Polygon | MultiPolygon, { lat, lng }: LatLng) =>
  [0, 1e-7, -1e-7].some((dy) =>
    [0, 1e-7, -1e-7].some((dx) => pointInPolygon({ lat: lat + dy, lng: lng + dx }, shape)),
  );

const LONG_NS = lake([0, 0], [1, 0], [1, 8], [0, 8]);
const HORSESHOE = lake([0, 0], [6, 0], [6, 8], [4, 8], [4, 2], [2, 2], [2, 8], [0, 8]);
/** Two basins, one to the north and one to the south, joined by a narrow stretch. */
const TWO_BASINS = lake(
  [0, 0],
  [3, 0],
  [3, 2],
  [1.6, 2],
  [1.6, 5],
  [3, 5],
  [3, 8],
  [0, 8],
  [0, 5],
  [1.4, 5],
  [1.4, 2],
  [0, 2],
);

/** A lake along a bending line of uneven width, turned any way, perhaps with an island in it. */
const bentLake = fc
  .record({
    turn: fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
    bend: fc.double({ min: -2.4, max: 2.4, noNaN: true }),
    length: fc.double({ min: 1, max: 30, noNaN: true }),
    widths: fc.array(fc.double({ min: 0.03, max: 0.14, noNaN: true }), {
      minLength: 9,
      maxLength: 9,
    }),
    island: fc.boolean(),
  })
  .map(({ turn, bend, length, widths, island }): Polygon => {
    const spine: [number, number, number][] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < 9; i++) {
      const heading = turn + (bend * i) / 8;
      spine.push([x, y, heading]);
      x += (length / 8) * Math.sin(heading);
      y += (length / 8) * Math.cos(heading);
    }
    const bank = (side: 1 | -1) =>
      spine.map(([sx, sy, h], i) => {
        const w = (widths[i] as number) * length * side;
        return at(sx + w * Math.cos(h), sy - w * Math.sin(h));
      });
    const ring = [...bank(-1), ...bank(1).reverse()];
    const rings = [[...ring, ring[0] as Position]];
    if (island) {
      const [ix, iy] = spine[4] as [number, number, number];
      const r = (widths[4] as number) * length * 0.4;
      const hole = [
        [ix - r, iy],
        [ix, iy + r],
        [ix + r, iy],
        [ix, iy - r],
      ].map(([px, py]) => at(px as number, py as number));
      rings.push([...hole, hole[0] as Position]);
    }
    return { type: 'Polygon', coordinates: rings };
  });

/** A star-shaped lake, lobes and points every way. */
const lobedLake = fc
  .array(fc.double({ min: 0.3, max: 3, noNaN: true }), { minLength: 5, maxLength: 16 })
  .map((radii): Polygon => {
    const ring = radii.map((r, i) => {
      const a = (2 * Math.PI * i) / radii.length;
      return at(r * Math.sin(a), r * Math.cos(a));
    });
    return { type: 'Polygon', coordinates: [[...ring, ring[0] as Position]] };
  });

const realLake = fc.constantFrom(
  ...Object.values(outlines as Record<string, { polygon: unknown }>).map(
    (o) => o.polygon as Polygon | MultiPolygon,
  ),
);
const twoPonds = fc.tuple(lobedLake, lobedLake).map(
  ([a, b]): MultiPolygon => ({
    type: 'MultiPolygon',
    coordinates: [
      a.coordinates,
      b.coordinates.map((ring) =>
        ring.map(([lng, lat]) => [(lng as number) + 0.12, lat as number]),
      ),
    ],
  }),
);
const anyLake = fc.oneof(bentLake, lobedLake, twoPonds, realLake);

const areaOf = (geom: Polygon | MultiPolygon | null) => (geom ? area(feature(geom)) : 0);

/**
 * How much of a part is on its lake. `null` where the library can't cut one by the other: it gives up
 * on some outlines whose edges lie a hair's width apart, as a part's do on the lake it was cut from.
 */
function shareOnLake(part: Polygon | MultiPolygon | null, geom: Polygon | MultiPolygon) {
  if (!part) return 0;
  try {
    const both = intersect(featureCollection([feature(part), feature(geom)]));
    return areaOf(both?.geometry ?? null) / areaOf(part);
  } catch {
    return null;
  }
}

describe('the parts of a lake', () => {
  it('an end or a side reaches the lake’s farthest point that way, whatever its shape (property)', () => {
    fc.assert(
      fc.property(anyLake, (geom) => {
        const parts = lakeParts(geom);
        if (!parts) throw new Error('a lake with water has parts');
        for (const sector of COMPASS_SECTORS) {
          // A corner of a long lake is its end's share of its side, not its own direction's tip.
          const bearing = COMPASS_SECTORS.indexOf(sector) * 45;
          if (parts.axisDeg !== null && parts.axisDeg % 90 === 0 && bearing % 90 !== 0) continue;
          expect(holds(parts.shapes[sector], farthest(geom, sector)), sector).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('every word marks some water, all of it on the lake (property)', () => {
    fc.assert(
      fc.property(anyLake, (geom) => {
        const frame = sectorFrame(geom);
        if (!frame) return;
        for (const sector of PARTITION_SECTORS) {
          const part = sectorPolygon(frame, geom, sector);
          expect(areaOf(part), sector).toBeGreaterThan(0);
          expect(shareOnLake(part, geom) ?? 1, sector).toBeGreaterThan(0.999);
        }
      }),
      { numRuns: 40 },
    );
  }, 60_000);

  it('two ponds of one lake are each split down their own middle', () => {
    const pond = (lng: number, lat: number, half: number): Position[][] => [
      [
        [lng - half, lat - half],
        [lng + half, lat - half],
        [lng + half, lat + half],
        [lng - half, lat + half],
        [lng - half, lat - half],
      ],
    ];
    // The far one is small, and wholly north of the big one's middle.
    const ponds: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [pond(-72.3, 44.19, 0.01), pond(-72.2, 44.203, 0.004)],
    };
    const frame = sectorFrame(ponds);
    if (!frame) throw new Error('two ponds have a frame');
    const share = (s: PartitionSector) =>
      areaOf(sectorPolygon(frame, ponds, s)) /
      areaOf({ type: 'Polygon', coordinates: pond(-72.2, 44.203, 0.004) });
    expect(share('SE')).toBeCloseTo(0.5, 1);
    expect(share('NE')).toBeCloseTo(0.5, 1);
  });

  it('opposite words never share water (property)', () => {
    fc.assert(
      fc.property(anyLake, (geom) => {
        const parts = lakeParts(geom);
        if (!parts) return;
        const pairs: [PartitionSector, PartitionSector][] = [
          ['N', 'S'],
          ['E', 'W'],
          ['NE', 'SW'],
          ['NW', 'SE'],
        ];
        for (const [a, b] of pairs) {
          const shared = intersect(
            featureCollection([feature(parts.shapes[a]), feature(parts.shapes[b])]),
          );
          expect(areaOf(shared?.geometry ?? null), `${a} and ${b}`).toBeLessThan(
            1e-4 * areaOf(parts.shapes[a]),
          );
        }
      }),
      { numRuns: 200 },
    );
  });

  it('a long lake’s ends are its last thirds, its sides its halves', () => {
    const frame = sectorFrame(LONG_NS);
    if (!frame) throw new Error('a rectangle has a frame');
    expect(frame.parts.axisDeg).toBe(0);
    const share = (s: PartitionSector) =>
      areaOf(sectorPolygon(frame, LONG_NS, s)) / areaOf(LONG_NS);
    expect(share('N')).toBeCloseTo(1 / 3, 2);
    expect(share('S')).toBeCloseTo(1 / 3, 2);
    expect(share('W')).toBeCloseTo(1 / 2, 2);
    expect(share('NW')).toBeCloseTo(1 / 6, 2);
    expect(share('middle')).toBeGreaterThan(0.25);
  });

  it('reads the axis of a lake that lies east–west, or corner to corner', () => {
    expect(lakeParts(lake([0, 0], [8, 0], [8, 1], [0, 1]))?.axisDeg).toBe(90);
    expect(lakeParts(lake([0, 0], [1, 0], [6, 5], [5, 5]))?.axisDeg).toBe(45);
    expect(lakeParts(lake([5, 0], [6, 0], [1, 5], [0, 5]))?.axisDeg).toBe(135);
    expect(lakeParts(lake([0, 0], [4, 0], [4, 4], [0, 4]))?.axisDeg).toBeNull();
  });

  it('gives a card’s simplified rings the parts the full outline gave', () => {
    for (const { polygon } of Object.values(
      outlines as unknown as Record<string, { polygon: MultiPolygon }>,
    )) {
      const full = lakeParts(polygon);
      const small = lakePartsOfRings(silhouetteRings(polygon).rings);
      expect(small?.axisDeg).toBe(full?.axisDeg);
      const a = full?.shapes.S as Polygon;
      const b = small?.shapes.S as Polygon;
      const shared = intersect(featureCollection([feature(a), feature(b)]));
      expect(areaOf(shared?.geometry ?? null) / areaOf(a)).toBeGreaterThan(0.95);
    }
  });

  it('has nothing to say about rings that hold no water', () => {
    expect(lakePartsOfRings([])).toBeNull();
    expect(lakePartsOfRings([[at(0, 0), at(1, 1)]])).toBeNull();
    expect(lakePartsOfRings([[at(0, 0), at(0, 0), at(0, 0)]])).toBeNull();
    expect(lakePartsOfRings([[at(0, 0), at(1, 0), at(2, 0)]])).toBeNull();
    expect(offeredParts([])).toEqual([]);
  });

  it('splits specks of water between the stations at the middle of their reach', () => {
    const speck = (x: number, y: number) =>
      lake([x, y], [x + 0.2, y], [x + 0.2, y + 0.01], [x, y + 0.01]).coordinates;
    const parts = lakePartsOfRings([...speck(0, 0.5), ...speck(0, 100)]);
    // Either there's water on a line and every word has a shape, or none and there are no words.
    if (parts) expect(Object.keys(parts.shapes)).toHaveLength(9);
    else expect(offeredParts([...speck(0, 0.5), ...speck(0, 100)])).toEqual([]);
  });
});

describe('what a part is called', () => {
  const words = (axisDeg?: number | null) =>
    COMPASS_SECTORS.map((s) => partNoun(s, axisDeg)).join(' ');

  it('an end along the lake, a side across it, a corner between', () => {
    //                          N    NE     E    SE     S   SW     W    NW
    expect(words(0)).toBe('end corner side corner end corner side corner');
    expect(words(90)).toBe('side corner end corner side corner end corner');
    // One that runs northeast: its northwest is the whole of that long shore.
    expect(words(45)).toBe('end end side side end end side side');
    expect(words(135)).toBe('end side side end end side side end');
    expect(words(null)).toBe('end side side side end side side side');
  });

  it('with no lake to go by, a word between two is only a part', () => {
    expect(words()).toBe('end part side part end part side part');
  });

  it('is what’s shaded: a side runs the lake’s length, an end and a corner don’t (property)', () => {
    fc.assert(
      fc.property(anyLake, (geom) => {
        const parts = lakeParts(geom);
        if (!parts || parts.axisDeg === null) return;
        const rad = (parts.axisDeg * Math.PI) / 180;
        const reachOf = (points: Position[]) => {
          const along = points.map(
            ([lng, lat]) => (lng as number) * COS * Math.sin(rad) + (lat as number) * Math.cos(rad),
          );
          return Math.max(...along) - Math.min(...along);
        };
        const length = reachOf(pointsOf(geom));
        for (const sector of COMPASS_SECTORS) {
          const noun = partNoun(sector, parts.axisDeg);
          const share = reachOf(pointsOf(parts.shapes[sector])) / length;
          // On a lake that runs corner to corner, north is how far north it goes, not a part of a shore.
          if (noun === 'side' && (COMPASS_SECTORS.indexOf(sector) * 45 - parts.axisDeg) % 90 === 0)
            expect(share, sector).toBeGreaterThan(0.99);
          if (noun === 'corner') expect(share, sector).toBeLessThan(0.5);
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe('the words worth offering', () => {
  it('offers all nine on every real lake', () => {
    for (const { polygon } of Object.values(
      outlines as unknown as Record<string, { polygon: MultiPolygon }>,
    )) {
      expect(offeredParts(silhouetteRings(polygon).rings)).toEqual([...PARTITION_SECTORS]);
    }
  });

  it('a horseshoe has no one north end, and no middle', () => {
    const offered = offeredParts(HORSESHOE.coordinates);
    expect(offered).not.toContain('N');
    expect(offered).not.toContain('middle');
    expect(offered).toEqual(expect.arrayContaining(['S', 'E', 'W', 'NE', 'NW']));
  });

  it('a real one, open to the south: no south, and no middle', () => {
    const offered = offeredParts(horseshoe.polygon.coordinates);
    expect(offered).toEqual(PARTITION_SECTORS.filter((s) => s !== 'S' && s !== 'middle'));
  });

  it('a lake that is a ring round its island has every side of it, and no middle', () => {
    const around = (r: number) =>
      Array.from({ length: 49 }, (_, i) => {
        const a = (2 * Math.PI * (i % 48)) / 48;
        return at(r * Math.cos(a), r * Math.sin(a));
      });
    const offered = offeredParts([around(4), around(2)]);
    expect(offered).toEqual([...COMPASS_SECTORS]);
    // One with a small island in the middle still has one.
    expect(offeredParts([around(4), around(0.3)])).toContain('middle');
  });

  it('two basins joined by a narrow stretch keep their north, their south and their middle', () => {
    expect(offeredParts(TWO_BASINS.coordinates)).toEqual(
      expect.arrayContaining(['N', 'S', 'middle']),
    );
  });

  it('only offers a word whose water is mostly in one place (property)', () => {
    fc.assert(
      fc.property(anyLake, (geom) => {
        const rings = ringsOf(geom);
        const parts = lakePartsOfRings(rings);
        if (!parts) return;
        for (const sector of offeredParts(rings)) {
          expect(biggestPieceShare(rings, parts.shapes[sector])).toBeGreaterThanOrEqual(0.6);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('a part that misses the water altogether has no piece to offer', () => {
    expect(
      biggestPieceShare(LONG_NS.coordinates, lake([20, 20], [21, 20], [21, 21], [20, 21])),
    ).toBe(0);
    expect(biggestPieceShare(LONG_NS.coordinates, lake([20, 0], [21, 0], [21, 1], [20, 1]))).toBe(
      0,
    );
  });
});

describe('the word for a point', () => {
  it('names the end a point is at on a bent lake, not its bearing from the center', () => {
    // An L: the east arm's tip is far to the southeast of the middle, and it is the east end.
    const bent = lake([0, 0], [8, 0], [8, 1.5], [1.5, 1.5], [1.5, 7], [0, 7]);
    const frame = sectorFrame(bent);
    if (!frame) throw new Error('an L has a frame');
    const [lng, lat] = at(0.7, 6.8) as [number, number];
    expect(['N', 'NW']).toContain(sectorAt(frame, { lat, lng }));
    const { center } = frame.parts.middle;
    expect(sectorAt(frame, center)).toBe('middle');
  });

  it('falls back to the bearing for a point in no part', () => {
    const square = lake([0, 0], [4, 0], [4, 4], [0, 4]);
    const frame = sectorFrame(square);
    if (!frame) throw new Error('a square has a frame');
    const [lng, lat] = at(2, 40) as [number, number];
    expect(sectorAt(frame, { lat, lng })).toBe('N');
  });
});

describe('which way a spot lies from the middle', () => {
  /** A lake bent like an arch: up, over the top, and down the other side and off to the east. */
  const ARCH = lake([0, 0], [1, 0], [3, 6], [5, 6], [12, 0], [15, 0], [7, 8], [2, 8]);
  const spotsOn = (geom: Polygon | MultiPolygon) => {
    const ring = ringsOf(geom)[0] as Position[];
    const [lngs, lats] = [0, 1].map((i) => ring.map((p) => p[i] as number)) as [number[], number[]];
    const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
    const [south, north] = [Math.min(...lats), Math.max(...lats)];
    return fc
      .tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }))
      .map(([x, y]) => ({ lng: west + x * (east - west), lat: south + y * (north - south) }))
      .filter((p) => pointInPolygon(p, geom));
  };

  it('is never the side of a bend, which can be the other way', () => {
    const frame = sectorFrame(ARCH);
    if (!frame) throw new Error('an arch has a frame');
    // Along the south shore of the top of the arch: as far north as the lake goes, nearly.
    const [lng, lat] = at(5.2, 6.5) as [number, number];
    expect(sectorAt(frame, { lat, lng })).toBe('S');
    expect(wayFromMiddle(frame, { lat, lng })).toBe('NW');
  });

  it('on a horseshoe is from the hollow between its arms, not from one of them', () => {
    // So narrow that the water nearest the hollow is out on the west arm.
    const shoe = lake([0, 0], [3, 0], [3, 4], [2.6, 4], [2.6, 0.4], [0.4, 0.4], [0.4, 4], [0, 4]);
    const frame = sectorFrame(shoe);
    if (!frame) throw new Error('a horseshoe has a frame');
    const way = (x: number, y: number) => {
      const [lng, lat] = at(x, y) as [number, number];
      return wayFromMiddle(frame, { lat, lng });
    };
    expect([way(0.2, 1.5), way(2.8, 1.5), way(1.5, 0.2)]).toEqual(['W', 'E', 'S']);
  });

  it('is the part of the lake, but near the center of one too long for a middle, or off it altogether', () => {
    const frame = sectorFrame(lake([0, 0], [3, 0], [3, 60], [0, 60]));
    if (!frame) throw new Error('a long lake has a frame');
    const spot = (x: number, y: number) => {
      const [lng, lat] = at(x, y) as [number, number];
      return { lat, lng };
    };
    const part = (x: number, y: number) => partOfLake(frame, spot(x, y));
    expect([part(0.2, 39), part(1.5, 55), part(1.5, 4)]).toEqual([null, 'N', 'S']);
    // A lot there is still some way from the center, and a lot back from the water is too.
    expect(wayFromMiddle(frame, spot(0.2, 39))).toBe('N');
    expect(wayFromMiddle(frame, spot(100, 30))).toBe('E');
    // 21 km from end to end, and under 20 along any compass line.
    const slant = sectorFrame(lake([0, 0], [0.9, -0.4], [8.9, 19], [8, 19.4]));
    if (!slant) throw new Error('a slanting lake has a frame');
    expect(slant.parts.middle.radiusM * 6).toBeLessThan(20_000);
    expect(partOfLake(slant, slant.parts.middle.center)).toBeNull();
    // A pin filed under a lake it isn't on.
    expect(part(100, 30)).toBeNull();
  });

  it.each([
    ['a long thin lake', LONG_NS],
    ['a horseshoe', HORSESHOE],
    ['an arch', ARCH],
    ['two basins', TWO_BASINS],
  ])('on %s is the part it’s in, or its bearing where the part is another way', (_, geom) => {
    const frame = sectorFrame(geom);
    if (!frame) throw new Error('each has a frame');
    fc.assert(
      fc.property(spotsOn(geom), (spot) => {
        const [part, way] = [sectorAt(frame, spot), wayFromMiddle(frame, spot)];
        if (hasMiddle(frame.parts)) expect(way === 'middle').toBe(part === 'middle');
        else expect(way).not.toBe('middle');
        if (way === 'middle') return;
        expect(partOfLake(frame, spot)).toBe(way);
        const bearing = bearingDegrees(frame.parts.middle.balance, spot);
        const off = Math.abs(((bearing - COMPASS_SECTORS.indexOf(way) * 45 + 540) % 360) - 180);
        expect(off).toBeLessThanOrEqual(45);
        if (way !== part) expect(way).toBe(compassSectorFor(bearing));
      }),
    );
  });
});

describe('how far a lake reaches, and when its parts stop being places', () => {
  /** A box `lengthKm` by `widthKm`, its long way turned `bearing` from north. */
  const box = (lengthKm: number, widthKm: number, bearing: number): Polygon => {
    const rad = (bearing * Math.PI) / 180;
    const [l, w] = [lengthKm / 2, widthKm / 2];
    const corners = [
      [-w, -l],
      [w, -l],
      [w, l],
      [-w, l],
    ] as const;
    return lake(
      ...corners.map(([x, y]): [number, number] => [
        x * Math.cos(rad) + y * Math.sin(rad),
        y * Math.cos(rad) - x * Math.sin(rad),
      ]),
    );
  };

  it('is corner to corner, whichever way it lies (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.2, max: 60, noNaN: true }),
        fc.double({ min: 0.05, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 180, noNaN: true }),
        (length, ratio, bearing) => {
          const width = length * ratio;
          const far = outlineReachMeters(box(length, width, bearing));
          const truth = Math.hypot(length, width) * 1000;
          // A scale for longitude taken at another latitude is the most of it: 60 km is half a degree.
          expect(Math.abs(far - truth) / truth).toBeLessThan(0.006);
        },
      ),
    );
  });

  it('is never more than its shore allows, and a point more on the shore changes nothing (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.double({ min: 0, max: 30, noNaN: true }),
            fc.double({ min: 0, max: 30, noNaN: true }),
          ),
          { minLength: 3, maxLength: 12 },
        ),
        fc.double({ min: 0.1, max: 0.9, noNaN: true }),
        (points, t) => {
          const ring = points.map(([x, y]) => at(x, y));
          const far = reachOfRings([ring]);
          expect(far).toBeLessThanOrEqual(Math.hypot(30, 30) * 1000 * 1.01);
          const [a, b] = [ring[0] as Position, ring[1] as Position];
          const between = [0, 1].map(
            (i) => (a[i] as number) + ((b[i] as number) - (a[i] as number)) * t,
          );
          expect(reachOfRings([[a, between, ...ring.slice(1)]])).toBeCloseTo(far, 3);
        },
      ),
    );
  });

  it('a lake is too long past the line and not on the near side of it, and its drawn shape says the same', () => {
    // A lake lying between two compass lines is a tenth longer than either says.
    for (const bearing of [0, 22.5, 45, 67.5, 90, 157.5]) {
      const under = box(19.8, 1, bearing);
      const over = box(20.2, 1, bearing);
      expect(tooLongForParts(under)).toBe(false);
      expect(tooLongForParts(over)).toBe(true);
      expect(reachOfRings(silhouetteRings(under).rings)).toBeLessThan(PARTS_MAX_LENGTH_M);
      expect(reachOfRings(silhouetteRings(over).rings)).toBeGreaterThan(PARTS_MAX_LENGTH_M);
    }
  });

  it('real lakes: the drawn shape is as long as the whole outline, near enough', () => {
    for (const { polygon } of Object.values(
      outlines as unknown as Record<string, { polygon: Polygon | MultiPolygon }>,
    )) {
      const far = outlineReachMeters(polygon);
      expect(Math.abs(reachOfRings(silhouetteRings(polygon).rings) - far) / far).toBeLessThan(0.01);
    }
  });

  it('no water reaches nowhere', () => {
    expect(reachOfRings([])).toBe(0);
    expect(reachOfRings([[at(0, 0), at(1, 1)]])).toBe(0);
  });
});
