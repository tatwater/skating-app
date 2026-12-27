import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { type BBox, pointInPolygon } from './geometry';
import {
  ALERT_AREA,
  alertCoversBody,
  alertPolygonForStorage,
  alertZoneIdsIn,
  arealGeometry,
  areaTouchesBox,
  type BodyAlertPlace,
  nwsZoneRef,
  zoneShapeForStorage,
  zoneTestBox,
} from './nwsAlertArea';

/** A rectangle as a closed ring, west-south to east-north. */
function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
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

function box(minLng: number, minLat: number, maxLng: number, maxLat: number): BBox {
  return { minLng, minLat, maxLng, maxLat };
}

/** A lake about 1 km across at 44°N, 72°W. */
const LAKE = box(-72.006, 43.996, -71.994, 44.004);

/** A ring that runs out along a line through the lake and back: a box, and no area. */
const FOLDED: Position[] = [
  [-72.5, 43.5],
  [-71.5, 44.5],
  [-72.5, 43.5],
  [-71.5, 44.5],
  [-72.5, 43.5],
];

/** A ring that crosses itself at the lake, its two halves wound against each other: they cancel. */
const BOW_TIE: Position[] = [
  [-72.5, 43.5],
  [-71.5, 44.5],
  [-71.5, 43.5],
  [-72.5, 44.5],
  [-72.5, 43.5],
];

function place(over: Partial<BodyAlertPlace> = {}): BodyAlertPlace {
  return { bbox: LAKE, placed: new Set(), touching: new Set(), ...over };
}

describe('nwsZoneRef', () => {
  it('reads a forecast zone and a county', () => {
    expect(nwsZoneRef('NYZ034')).toEqual({ state: 'NY', kind: 'forecast' });
    expect(nwsZoneRef('MAC005')).toEqual({ state: 'MA', kind: 'county' });
  });

  it.each(['033009', 'ANZ150x', 'NYF034', 'nyz034', '', 'NYZ03'])(
    'is null for %j, which is no land zone id',
    (id) => {
      expect(nwsZoneRef(id)).toBeNull();
    },
  );
});

describe('alertZoneIdsIn', () => {
  it('keeps the body’s own states’ zones, each once, and no SAME number', () => {
    const ids = alertZoneIdsIn(
      { zones: ['NYZ065', 'CTZ001', 'MAZ001', 'NYZ065', '036027', 'NJZ002'] },
      ['NY', 'MA'],
    );
    expect(ids).toEqual(['NYZ065', 'MAZ001']);
  });

  it('is empty for an alert naming none of the body’s states', () => {
    expect(alertZoneIdsIn({ zones: ['CTZ001', '009005'] }, ['NY'])).toEqual([]);
  });
});

describe('arealGeometry', () => {
  it('takes a polygon and a multipolygon', () => {
    const one = rect(0, 0, 1, 1);
    const many: MultiPolygon = { type: 'MultiPolygon', coordinates: [one.coordinates] };
    expect(arealGeometry(one)).toEqual(one);
    expect(arealGeometry(many)).toEqual(many);
  });

  it.each([
    ['nothing', null],
    ['a string', 'Polygon'],
    ['a point', { type: 'Point', coordinates: [0, 0] }],
    ['a polygon with no rings', { type: 'Polygon', coordinates: [] }],
    [
      'a ring of three positions',
      {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [0, 0],
          ],
        ],
      },
    ],
    [
      'a position that is no number',
      {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, Number.NaN],
            [0, 0],
          ],
        ],
      },
    ],
    ['a position that is no pair', { type: 'Polygon', coordinates: [[[0], [1], [2], [0]]] }],
    ['a multipolygon with no parts', { type: 'MultiPolygon', coordinates: [] }],
    ['a multipolygon whose part is no ring list', { type: 'MultiPolygon', coordinates: [7] }],
    ['a collection', { type: 'GeometryCollection', geometries: [] }],
  ])('is null for %s', (_what, geometry) => {
    expect(arealGeometry(geometry)).toBeNull();
  });
});

describe('zoneShapeForStorage', () => {
  it('keeps a shape with its box, trimmed to five places', () => {
    const stored = zoneShapeForStorage(rect(-72.1234567, 43.9, -71.9, 44.1));
    expect(stored?.bbox).toEqual({ minLng: -72.12346, minLat: 43.9, maxLng: -71.9, maxLat: 44.1 });
    expect(stored?.polygon.coordinates[0]?.[0]).toEqual([-72.12346, 43.9]);
  });

  it('simplifies a detailed boundary and keeps where it runs', () => {
    // A square whose south side wobbles by 20 m every 50 m: detail far under the tolerance.
    const south: Position[] = [];
    for (let i = 0; i <= 400; i++) south.push([-72 + i * 0.0005, 44 + (i % 2) * 0.0002]);
    const detailed: Polygon = {
      type: 'Polygon',
      coordinates: [[...south, [-71.8, 44.2], [-72, 44.2], south[0] as Position]],
    };
    const stored = zoneShapeForStorage(detailed);
    expect(stored?.polygon.coordinates[0]?.length).toBeLessThan(20);
    expect(stored?.bbox.minLat).toBeCloseTo(44, 2);
    expect(stored?.bbox.maxLng).toBeCloseTo(-71.8, 5);
  });

  it('holds no shape for a zone NWS sent no areal geometry for', () => {
    expect(zoneShapeForStorage(null)).toBeNull();
    expect(zoneShapeForStorage({ type: 'Point', coordinates: [0, 0] })).toBeNull();
  });

  it('holds no shape for a ring the simplifier refuses', () => {
    // Four positions on one spot: well-formed to read, no area to keep.
    const dot = {
      type: 'Polygon',
      coordinates: [
        [
          [1, 1],
          [1, 1],
          [1, 1],
          [1, 1],
        ],
      ],
    };
    expect(zoneShapeForStorage(dot)).toBeNull();
  });

  it('holds no shape for one with more parts than an array may carry', () => {
    const part = rect(0, 0, 1, 1).coordinates;
    const many: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: Array.from({ length: 8193 }, () => part),
    };
    expect(zoneShapeForStorage(many)).toBeNull();
  });

  it('holds no shape for one still too large after simplifying', () => {
    // 7,000 squares a degree apart: 35,000 positions that no tolerance removes.
    const many: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: Array.from({ length: 7000 }, (_, i) => {
        const x = (i % 100) * 0.5 - 25;
        const y = Math.floor(i / 100) * 0.5 - 20;
        return rect(x, y, x + 0.25, y + 0.25).coordinates;
      }),
    };
    expect(zoneShapeForStorage(many)).toBeNull();
  });

  it('holds no shape for one that encloses nothing, which would place its alerts on no lake', () => {
    // Each has a box over the lake and no area: clipped to any lake's box it never touches.
    expect(zoneShapeForStorage({ type: 'Polygon', coordinates: [FOLDED] })).toBeNull();
    expect(zoneShapeForStorage({ type: 'Polygon', coordinates: [BOW_TIE] })).toBeNull();
    // A part with area beside it keeps the zone.
    const withLand = zoneShapeForStorage({
      type: 'MultiPolygon',
      coordinates: [[FOLDED], rect(-72.1, 43.9, -71.9, 44.1).coordinates],
    });
    expect(withLand?.bbox).toEqual({ minLng: -72.5, minLat: 43.5, maxLng: -71.5, maxLat: 44.5 });
  });
});

describe('alertPolygonForStorage', () => {
  it('keeps NWS’s outline as drawn, trimmed', () => {
    const drawn = rect(-71.7000001, 43.75, -71.65, 43.8);
    expect(alertPolygonForStorage(drawn)?.coordinates[0]?.[0]).toEqual([-71.7, 43.75]);
  });

  it('is absent for an alert with no outline', () => {
    expect(alertPolygonForStorage(null)).toBeUndefined();
    expect(alertPolygonForStorage(undefined)).toBeUndefined();
  });

  it('is absent for an outline too large to keep on the row', () => {
    const ring: Position[] = [];
    for (let i = 0; i < ALERT_AREA.maxPolygonPositions; i++) {
      const turn = (i / ALERT_AREA.maxPolygonPositions) * 2 * Math.PI;
      ring.push([Math.cos(turn), Math.sin(turn)]);
    }
    ring.push(ring[0] as Position);
    expect(alertPolygonForStorage({ type: 'Polygon', coordinates: [ring] })).toBeUndefined();
  });

  it('is absent for one with more parts than an array may carry', () => {
    const part = rect(0, 0, 1, 1).coordinates;
    expect(
      alertPolygonForStorage({
        type: 'MultiPolygon',
        coordinates: Array.from({ length: 8193 }, () => part),
      }),
    ).toBeUndefined();
  });

  /**
   * The direction that must never fail: an outline with no area touches no lake's box, so keeping
   * it would hide the alert from every lake. Not kept, the alert is placed by its zones.
   */
  it('is absent for an outline that encloses nothing', () => {
    const dot: Position[] = [
      [-72, 44],
      [-72, 44],
      [-72, 44],
      [-72, 44],
    ];
    // Four positions along one line, left unclosed as a sender might leave them.
    const line: Position[] = [
      [-72.02, 43.99],
      [-72, 44],
      [-71.98, 44.01],
      [-71.96, 44.02],
    ];
    // Under a meter across: it trims to one spot.
    const speck: Position[] = [
      [-72.000001, 44.000001],
      [-72.000002, 44.000004],
      [-72.000004, 44.000002],
      [-72.000001, 44.000001],
    ];
    for (const ring of [dot, line, speck, FOLDED, BOW_TIE]) {
      expect(alertPolygonForStorage({ type: 'Polygon', coordinates: [ring] })).toBeUndefined();
    }
    // One part with area is an outline, whatever is beside it.
    expect(
      alertPolygonForStorage({
        type: 'MultiPolygon',
        coordinates: [[dot], rect(-72.1, 43.9, -71.9, 44.1).coordinates],
      }),
    ).toBeDefined();
  });

  it('keeps an outline whose ring is left unclosed', () => {
    const open: Position[] = [
      [-72.1, 43.9],
      [-71.9, 43.9],
      [-71.9, 44.1],
      [-72.1, 44.1],
    ];
    const kept = alertPolygonForStorage({ type: 'Polygon', coordinates: [open] }) as Polygon;
    expect(kept.coordinates[0]).toEqual(open);
    expect(alertCoversBody({ zones: [], polygon: kept }, ['VT'], place())).toBe(true);
  });
});

describe('areaTouchesBox', () => {
  const zone = rect(-73, 43, -72, 45);

  it('touches a box inside the shape, across its edge, and around it', () => {
    expect(areaTouchesBox(zone, box(-72.6, 44, -72.5, 44.1))).toBe(true);
    expect(areaTouchesBox(zone, box(-72.1, 44, -71.9, 44.1))).toBe(true);
    expect(areaTouchesBox(zone, box(-74, 42, -71, 46))).toBe(true);
  });

  it('does not touch a box clear of the shape', () => {
    expect(areaTouchesBox(zone, box(-71.9, 44, -71.8, 44.1))).toBe(false);
  });

  it('does not touch a box the shape only wraps around', () => {
    // A "C" open to the east; the box sits in its mouth, inside the C's own box.
    const c: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [3, 0],
          [3, 1],
          [1, 1],
          [1, 2],
          [3, 2],
          [3, 3],
          [0, 3],
          [0, 0],
        ],
      ],
    };
    expect(areaTouchesBox(c, box(1.5, 1.25, 2.5, 1.75))).toBe(false);
    expect(areaTouchesBox(c, box(0.5, 1.25, 2.5, 1.75))).toBe(true);
  });

  it('touches when any part of a multipolygon does, and skips a part with no ring', () => {
    const islands: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [
        [],
        rect(10, 10, 11, 11).coordinates,
        rect(-72.01, 43.99, -71.99, 44.01).coordinates,
      ],
    };
    expect(areaTouchesBox(islands, LAKE)).toBe(true);
    expect(areaTouchesBox(islands, box(20, 20, 21, 21))).toBe(false);
  });

  it('reads a box wholly inside a hole as touching: the showing direction', () => {
    const holed: Polygon = {
      type: 'Polygon',
      coordinates: [
        zone.coordinates[0] as Position[],
        rect(-72.8, 43.5, -72.2, 44.5).coordinates[0] as Position[],
      ],
    };
    expect(areaTouchesBox(holed, box(-72.6, 44, -72.5, 44.1))).toBe(true);
  });

  /**
   * The direction that must never fail: a shape that holds a corner of the box is never read as
   * clear of it. (The converse is allowed to over-show.)
   */
  it('never misses a shape that holds one of the box’s corners', () => {
    const coordinate = fc.double({ min: -10, max: 10, noNaN: true });
    const span = fc.double({ min: 0.01, max: 5, noNaN: true });
    // A star-shaped ring around a center: any simple polygon, concave ones included.
    const shape = fc
      .tuple(
        coordinate,
        coordinate,
        fc.array(fc.double({ min: 0.5, max: 6, noNaN: true }), { minLength: 3, maxLength: 12 }),
      )
      .map(([cx, cy, radii]): Polygon => {
        const ring: Position[] = radii.map((r, i) => {
          const turn = (i / radii.length) * 2 * Math.PI;
          return [cx + r * Math.cos(turn), cy + r * Math.sin(turn)];
        });
        return { type: 'Polygon', coordinates: [[...ring, ring[0] as Position]] };
      });
    fc.assert(
      fc.property(shape, coordinate, coordinate, span, span, (area, x, y, w, h) => {
        const b = box(x, y, x + w, y + h);
        const corners = [
          { lng: b.minLng, lat: b.minLat },
          { lng: b.maxLng, lat: b.minLat },
          { lng: b.maxLng, lat: b.maxLat },
          { lng: b.minLng, lat: b.maxLat },
        ];
        // Strictly inside: a corner exactly on the boundary may clip to nothing.
        const inside = corners.some(
          (c) =>
            pointInPolygon(c, area) &&
            pointInPolygon({ lng: c.lng + 1e-7, lat: c.lat + 1e-7 }, area) &&
            pointInPolygon({ lng: c.lng - 1e-7, lat: c.lat - 1e-7 }, area),
        );
        return !inside || areaTouchesBox(area, b);
      }),
      { numRuns: 500 },
    );
  });
});

describe('alertCoversBody', () => {
  const states = ['VT'];

  it('places an alert with its own outline by the outline alone', () => {
    // The lake's zone is one the alert names, and the outline is 40 km away: not this lake's.
    const far = { zones: ['VTC017', '050017'], polygon: rect(-71.6, 43.7, -71.5, 43.8) };
    const here = { zones: ['VTC017', '050017'], polygon: rect(-72.1, 43.9, -71.9, 44.1) };
    const known = place({ placed: new Set(['VTC017']), touching: new Set(['VTC017']) });
    expect(alertCoversBody(far, states, known)).toBe(false);
    expect(alertCoversBody(here, states, known)).toBe(true);
  });

  it('counts a lake beside the outline, within the pad', () => {
    // The outline ends 1.2 km east of the lake's box (0.015° of longitude at 44°N).
    const beside = { zones: [], polygon: rect(-71.979, 43.9, -71.9, 44.1) };
    expect(alertCoversBody(beside, states, place())).toBe(true);
    // And 4 km east is past it.
    const past = { zones: [], polygon: rect(-71.944, 43.9, -71.9, 44.1) };
    expect(alertCoversBody(past, states, place())).toBe(false);
  });

  it('keeps an alert whose zone the lake touches, and drops one whose zones it does not', () => {
    const known = place({
      placed: new Set(['VTZ001', 'VTZ002', 'VTZ003']),
      touching: new Set(['VTZ002']),
    });
    expect(alertCoversBody({ zones: ['VTZ001', 'VTZ002'] }, states, known)).toBe(true);
    expect(alertCoversBody({ zones: ['VTZ001', 'VTZ003'] }, states, known)).toBe(false);
  });

  it('keeps an alert naming a zone we hold no shape for', () => {
    const known = place({ placed: new Set(['VTZ001']) });
    expect(alertCoversBody({ zones: ['VTZ001', 'VTZ009'] }, states, known)).toBe(true);
  });

  it('keeps an alert naming no zone of the body’s states', () => {
    expect(alertCoversBody({ zones: ['050007'] }, states, place())).toBe(true);
    expect(alertCoversBody({ zones: ['NHZ001'] }, states, place())).toBe(true);
  });

  it('is not widened by another state’s zones or by SAME numbers', () => {
    // New York's zone is unknown to us and not the body's: it must not force the alert on.
    const known = place({ placed: new Set(['VTZ001']) });
    expect(alertCoversBody({ zones: ['VTZ001', 'NYZ035', '050007'] }, states, known)).toBe(false);
  });
});

describe('zoneTestBox', () => {
  it('grows the body’s box by the zone pad on every side', () => {
    const grown = zoneTestBox(LAKE);
    // 500 m is about 0.0045° of latitude.
    expect(LAKE.minLat - grown.minLat).toBeCloseTo(0.0045, 4);
    expect(grown.maxLat - LAKE.maxLat).toBeCloseTo(0.0045, 4);
    expect(LAKE.minLng - grown.minLng).toBeGreaterThan(0.0045);
    expect(grown.maxLng - LAKE.maxLng).toBeGreaterThan(0.0045);
  });
});
