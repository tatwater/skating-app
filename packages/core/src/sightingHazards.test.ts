import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import outlines from './fixtures/outlines.json';
import { type LatLng, pointInPolygon } from './geometry';
import {
  HAZARD_MAX_VERTICES,
  hazardFootprint,
  isValidHazardShape,
  storableShape,
} from './hazardGeometry';
import { sectorFrame, sectorWitness } from './sectorGeometry';
import {
  answerPinWords,
  describeSightings,
  drawnCoversDerived,
  drawnHazardKey,
  drawnHazardOf,
  fitToVertexCap,
  hazardWordsNow,
  landmarkPointsOf,
  mayBeSameHazard,
  pinGroundOf,
  reportWhereSummary,
  SIGHTING_PIN_HINT,
  SIGHTING_PIN_REFUSED_HINT,
  SIGHTING_PIN_UNSURE_HINT,
  sightingHazardShape,
  sightingKey,
  sightingPin,
  sightingPinHints,
  sightingPinKey,
  sightingPinOutlook,
  sightingsMakePins,
  sightingsTakenBack,
  WHOLE_LAKE_PIN_HINT,
  whereNamesPinShape,
  wroteOnHazard,
} from './sightingHazards';
import { HAZARD_TYPES, type Sighting } from './types';
import type { Where } from './where';

type Fixture = { polygon: Polygon | MultiPolygon; interiorPoint: LatLng | null };
const WILLOUGHBY = (outlines as unknown as Record<string, Fixture>).willoughby as Fixture;
const ctx = {
  outline: WILLOUGHBY.polygon,
  ...(WILLOUGHBY.interiorPoint ? { interiorPoint: WILLOUGHBY.interiorPoint } : {}),
};

describe('sightingHazardShape (D210) — the pin a located open or skim sighting implies', () => {
  it('open at the south end is an open_water polygon over the south end, a valid hazard shape', () => {
    const got = sightingHazardShape({ type: 'open', where: { sector: 'S' } }, ctx);
    expect(got?.type).toBe('open_water');
    expect(got?.shape.geometryKind).toBe('polygon');
    expect(got && isValidHazardShape(got.shape)).toBe(true);
    // It covers a point well inside the south end.
    const frame = sectorFrame(WILLOUGHBY.polygon, WILLOUGHBY.interiorPoint ?? undefined);
    if (!frame || !got) throw new Error('fixture has a frame');
    const south = sectorWitness(frame, ctx.outline, 'S');
    expect(south && pointInPolygon(south, hazardFootprint(got.shape))).toBe(true);
  });

  it('skim is thin_ice; the middle and an extent with a wedge still pin the wedge', () => {
    expect(sightingHazardShape({ type: 'skim', where: { sector: 'middle' } }, ctx)?.type).toBe(
      'thin_ice',
    );
    expect(
      sightingHazardShape({ type: 'open', where: { sector: 'N', extent: 'patches' } }, ctx)?.shape
        .geometryKind,
    ).toBe('polygon');
  });

  it('a place with next to no water is still pinned: the server files the band it draws as (D3)', () => {
    const [lng, lat] = [-72.05, 44.7];
    const speck = (m: number): Polygon => {
      const d = m / 111_320;
      return {
        type: 'Polygon',
        coordinates: [
          [
            [lng, lat],
            [lng + d, lat],
            [lng + d, lat + d],
            [lng, lat + d],
            [lng, lat],
          ],
        ],
      };
    };
    const seen = (m: number) =>
      sightingHazardShape(
        { type: 'open', where: { subAreaId: 'bay' } },
        { ...ctx, bays: { bay: speck(m) } },
      );
    const barely = seen(0.5);
    expect(barely?.type).toBe('open_water');
    expect(barely && storableShape(barely.shape)?.geometryKind).toBe('line');
    expect(seen(50)?.shape.geometryKind).toBe('polygon');
    // Two specks have no one line to be: nothing the server would file, so nothing to refuse a Report for.
    const specks: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [speck(0.5).coordinates, speck(0.4).coordinates],
    };
    expect(
      sightingHazardShape(
        { type: 'open', where: { subAreaId: 'bay' } },
        { ...ctx, bays: { bay: specks } },
      ),
    ).toBeNull();
  });

  it('a tapped point is its own circle', () => {
    const coord = { lat: 44.7, lng: -72.05 };
    expect(
      sightingHazardShape({ type: 'open', where: { point: { coord, radiusMeters: 80 } } }, ctx),
    ).toEqual({
      type: 'open_water',
      shape: {
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [coord.lng, coord.lat] },
        radiusMeters: 80,
      },
    });
  });

  it('a landmark chosen by name pins what the rest of its where names, never its label point (D202)', () => {
    const label = { lat: 44.7, lng: -72.05 };
    const withLandmarks = { ...ctx, landmarkPoints: { lm1: label } };
    const chosen = {
      coord: label,
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'lm1',
      byName: true,
    };
    // Named alone: nothing — the island is land.
    expect(
      sightingHazardShape({ type: 'open', where: { point: chosen } }, withLandmarks),
    ).toBeNull();
    // Named with a wedge: the wedge.
    expect(
      sightingHazardShape({ type: 'open', where: { point: chosen, sector: 'N' } }, withLandmarks)
        ?.shape.geometryKind,
    ).toBe('polygon');
    // A tap that took the name is the tap's circle.
    const tap = { ...chosen, coord: { lat: 44.701, lng: -72.05 } };
    expect(
      sightingHazardShape({ type: 'open', where: { point: tap } }, withLandmarks)?.shape
        .geometryKind,
    ).toBe('point_radius');
  });

  it('a tap that lands on the label is the tap’s circle — the picker says which, not the distance (Greptile P1 on #84)', () => {
    const label = { lat: 44.7, lng: -72.05 };
    const withLandmarks = { ...ctx, landmarkPoints: { lm1: label } };
    // pointFromTap's point for a thumb on the label: the coord *is* the label, and no flag.
    const tap = { coord: label, radiusMeters: 75, name: 'Apple Island', landmarkId: 'lm1' };
    expect(
      sightingHazardShape({ type: 'open', where: { point: tap } }, withLandmarks)?.shape
        .geometryKind,
    ).toBe('point_radius');
    expect(whereNamesPinShape({ point: tap }, withLandmarks.landmarkPoints)).toBe(true);
    // Chosen by name, but the landmark has moved since: the point is no longer on the label, so it
    // pins (the over-drawing direction), and a flag with no id is a plain spot.
    const moved = { ...tap, byName: true, coord: { lat: 44.71, lng: -72.05 } };
    expect(whereNamesPinShape({ point: moved }, withLandmarks.landmarkPoints)).toBe(true);
    const { landmarkId: _, ...unlinked } = { ...tap, byName: true };
    expect(whereNamesPinShape({ point: unlinked }, withLandmarks.landmarkPoints)).toBe(true);
  });

  it('a bay is the bay, a wedge of a bay is the bay’s wedge, an unknown bay is nothing', () => {
    const bay: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-72.07, 44.75],
          [-72.05, 44.75],
          [-72.05, 44.77],
          [-72.07, 44.77],
          [-72.07, 44.75],
        ],
      ],
    };
    const withBay = { ...ctx, bays: { b1: bay } };
    expect(
      sightingHazardShape({ type: 'open', where: { subAreaId: 'b1' } }, withBay)?.shape.geometry,
    ).toEqual(bay);
    expect(
      sightingHazardShape({ type: 'open', where: { subAreaId: 'b1', sector: 'head' } }, withBay)
        ?.shape.geometry,
    ).toEqual(bay);
    const wedge = sightingHazardShape(
      { type: 'open', where: { subAreaId: 'b1', sector: 'N' } },
      withBay,
    );
    expect(wedge?.shape.geometryKind).toBe('polygon');
    expect(wedge?.shape.geometry).not.toEqual(bay);
    expect(sightingHazardShape({ type: 'open', where: { subAreaId: 'gone' } }, withBay)).toBeNull();
  });

  it('works each part out once for a lake, and no differently for the ones asked before it', () => {
    const bay = sightingHazardShape({ type: 'open', where: { sector: 'S' } }, ctx)?.shape
      .geometry as Polygon;
    const lake = { ...ctx, bays: { bay, cove: bay } };
    const wheres = ['N', 'S', 'middle'].flatMap((sector) =>
      [undefined, 'bay', 'cove'].map((subAreaId) => ({
        sector: sector as 'N',
        ...(subAreaId ? { subAreaId } : {}),
      })),
    );
    for (const where of [...wheres, { subAreaId: 'bay' }]) {
      const open = sightingHazardShape({ type: 'open', where }, lake);
      expect(sightingHazardShape({ type: 'skim', where }, lake)?.shape).toBe(open?.shape);
      expect(open).toEqual(sightingHazardShape({ type: 'open', where }, { ...lake }));
    }
  });

  it('derives nothing where no shape is named, or the state is not a hazard', () => {
    expect(sightingHazardShape({ type: 'open' }, ctx)).toBeNull(); // the whole lake's state
    expect(sightingHazardShape({ type: 'open', where: { sector: 'near_shore' } }, ctx)).toBeNull();
    expect(sightingHazardShape({ type: 'open', where: { extent: 'patches' } }, ctx)).toBeNull();
    expect(sightingHazardShape({ type: 'frozen', where: { sector: 'S' } }, ctx)).toBeNull();
    expect(sightingHazardShape({ type: 'snow_covered', where: { sector: 'S' } }, ctx)).toBeNull();
  });
});

describe('whereNamesPinShape / sightingsMakePins — the hint promises a pin only where one is made (Greptile P2 on #82)', () => {
  const coord = { lat: 44.75, lng: -72.06 };
  const point = { coord, radiusMeters: 80 };

  it('names a shape for a point, a partition wedge, or a bay whole or by its wedge', () => {
    for (const where of [
      { point },
      { sector: 'S' as const },
      { sector: 'middle' as const },
      { subAreaId: 'b1' },
      { subAreaId: 'b1', sector: 'head' as const },
      { subAreaId: 'b1', sector: 'mouth' as const },
      { subAreaId: 'b1', sector: 'N' as const, extent: 'patches' as const },
    ]) {
      expect(whereNamesPinShape(where)).toBe(true);
    }
  });

  it('names none for near shore, an extent alone, or a bay-relative sector with no bay', () => {
    expect(whereNamesPinShape({ sector: 'near_shore' })).toBe(false);
    expect(whereNamesPinShape({ subAreaId: 'b1', sector: 'near_shore' })).toBe(false);
    expect(whereNamesPinShape({ extent: 'patches' })).toBe(false);
    expect(whereNamesPinShape({ sector: 'head' })).toBe(false);
  });

  it('promises no pin for a landmark chosen by name alone — the sheet and the server read one rule (D202)', () => {
    const label = { lat: 44.7, lng: -72.05 };
    const points = landmarkPointsOf({ landmarks: [{ _id: 'lm1', point: label }] });
    const chosen = {
      coord: label,
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'lm1',
      byName: true,
    };
    expect(whereNamesPinShape({ point: chosen }, points)).toBe(false);
    expect(whereNamesPinShape({ point: chosen, sector: 'N' }, points)).toBe(true);
    expect(sightingsMakePins([{ type: 'open', where: { point: chosen } }], points)).toBe(false);
    // A tap that took the name is still a tap; and without the points, a point reads as a tap.
    const tap = { ...chosen, coord: { lat: 44.701, lng: -72.05 } };
    expect(whereNamesPinShape({ point: tap }, points)).toBe(true);
    expect(whereNamesPinShape({ point: chosen })).toBe(true);
    expect(landmarkPointsOf({ landmarks: [] })).toBeUndefined();
    expect(landmarkPointsOf(null)).toBeUndefined();
  });

  it('agrees with the server: no hint for a placed sighting that derives nothing', () => {
    expect(sightingsMakePins([{ type: 'open', where: { sector: 'near_shore' } }])).toBe(false);
    expect(sightingsMakePins([{ type: 'skim', where: { extent: 'large_areas' } }])).toBe(false);
    expect(sightingsMakePins([{ type: 'open' }])).toBe(false);
    expect(sightingsMakePins([{ type: 'frozen', where: { sector: 'S' } }])).toBe(false);
    expect(
      sightingsMakePins([
        { type: 'open', where: { sector: 'near_shore' } },
        { type: 'skim', where: { sector: 'S' } },
      ]),
    ).toBe(true);
    for (const where of [{ sector: 'near_shore' as const }, { extent: 'patches' as const }]) {
      expect(sightingHazardShape({ type: 'open', where }, ctx)).toBeNull();
    }
    expect(sightingHazardShape({ type: 'open', where: { sector: 'S' } }, ctx)).not.toBeNull();
  });
});

describe('sightingKey', () => {
  const where = { sector: 'S' as const, extent: 'patches' as const };

  it('is the same however the place’s parts are ordered, as a stored one’s come back', () => {
    const stored = { extent: 'patches' as const, sector: 'S' as const };
    expect(sightingKey({ type: 'open', where })).toBe(sightingKey({ type: 'open', where: stored }));
    expect(sightingKey({ type: 'open' })).toBe(sightingKey({ type: 'open', where: undefined }));
  });

  it('tells the kind, the place and no place apart', () => {
    const keys = [
      sightingKey({ type: 'open', where }),
      sightingKey({ type: 'skim', where }),
      sightingKey({ type: 'open', where: { sector: 'S' } }),
      sightingKey({ type: 'open' }),
    ];
    expect(new Set(keys).size).toBe(4);
  });

  it('goes by where a point is, not by what the map calls it now', () => {
    const at = (lat: number, over = {}) =>
      sightingKey({
        type: 'open',
        where: { point: { coord: { lat, lng: -72 }, radiusMeters: 75, ...over } },
      });
    const named = at(44, { name: 'near Apple Island', landmarkId: 'lm1', byName: true });
    expect(at(44, { name: 'near Pear Island' })).toBe(named);
    expect(at(44)).toBe(named);
    expect(at(44.01)).not.toBe(named);
    expect(at(44, { radiusMeters: 150 })).not.toBe(named);
  });
});

describe('drawnCoversDerived — a drawn pin stands in for a derived one only when it covers it (Greptile P1 on #82)', () => {
  const frame = sectorFrame(ctx.outline, ctx.interiorPoint);
  if (!frame) throw new Error('the fixture has a frame');
  const derived = sightingHazardShape({ type: 'open', where: { sector: 'S' } }, ctx);
  if (!derived) throw new Error('the south end derives');
  const south = sectorWitness(frame, ctx.outline, 'S');
  if (!south) throw new Error('the south end has water');
  const smallPin = {
    type: 'open_water' as const,
    shape: {
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [south.lng, south.lat] },
      radiusMeters: 40,
    },
  };
  const wholeLake = {
    type: 'open_water' as const,
    shape: { geometryKind: 'polygon' as const, geometry: ctx.outline },
  };

  it('does not let a smaller pin inside the area stand in for it', () => {
    expect(drawnCoversDerived(derived, [smallPin])).toBe(false);
  });

  it('lets a pin of the same type covering the whole area stand in for it', () => {
    expect(drawnCoversDerived(derived, [wholeLake])).toBe(true);
    expect(drawnCoversDerived(derived, [smallPin, wholeLake])).toBe(true);
  });

  it('takes a tap on the drawing, or within what the map calls one spot of it, as that hazard', () => {
    const at = (metersNorth: number) => ({
      type: 'open_water' as const,
      shape: {
        geometryKind: 'point_radius' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [south.lng, south.lat + metersNorth / 111_195],
        },
        // The app's own guess around a tap, wider than what they drew.
        radiusMeters: 75,
      },
    });
    expect(drawnCoversDerived(at(0), [smallPin])).toBe(true);
    // 40 m out to its edge, and 25 past that.
    expect(drawnCoversDerived(at(60), [smallPin])).toBe(true);
    // Farther than that may be a second lead, so it goes on the map.
    expect(drawnCoversDerived(at(75), [smallPin])).toBe(false);
    expect(drawnCoversDerived(at(0), [{ ...smallPin, type: 'thin_ice' }])).toBe(false);
  });

  it('never counts another type, or nothing drawn', () => {
    expect(drawnCoversDerived(derived, [{ ...wholeLake, type: 'thin_ice' }])).toBe(false);
    expect(drawnCoversDerived(derived, [])).toBe(false);
  });

  it('fails open: a drawn shape the geometry cannot read covers nothing', () => {
    const broken = {
      type: 'open_water' as const,
      shape: {
        geometryKind: 'polygon' as const,
        geometry: { type: 'Polygon' as const, coordinates: [[[0, 0]]] },
      },
    };
    expect(drawnCoversDerived(derived, [broken, broken])).toBe(false); // the union fails
    const noRadius = {
      type: 'open_water' as const,
      shape: { ...smallPin.shape, radiusMeters: Number.NaN }, // the footprint throws
    };
    expect(drawnCoversDerived(derived, [noRadius])).toBe(false);
  });
});

describe('fitToVertexCap', () => {
  it('simplifies a polygon over the hazard vertex cap until it fits, keeping it closed', () => {
    const n = HAZARD_MAX_VERTICES * 2;
    const ring = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI;
      return [-72 + 0.02 * Math.cos(a), 44.7 + 0.02 * Math.sin(a)];
    });
    ring.push(ring[0] as number[]);
    const fitted = fitToVertexCap({ type: 'Polygon', coordinates: [ring] });
    expect(fitted).not.toBeNull();
    const out = (fitted as Polygon).coordinates[0] as number[][];
    expect(out.length).toBeLessThanOrEqual(HAZARD_MAX_VERTICES);
    expect(out[0]).toEqual(out[out.length - 1]);
    expect(isValidHazardShape({ geometryKind: 'polygon', geometry: fitted as Polygon })).toBe(true);
  });

  it('open water beside a narrow strait is on the map, though a shore made simpler would cross itself there (D3)', () => {
    // Meters. A spit's tip stands 3 m off a far bank that bows 8 m around it, and a ragged west shore has more
    // corners than a hazard may: simplified by 10 m, the bow goes and the bank lies across the spit.
    const ragged = Array.from({ length: 600 }, (_, k) => [-100 + (k % 2) * 8, -2 * (k + 1)]);
    const corners = [
      ...[[-100, 0], ...ragged, [-100, -1300], [0, -1300], [0, -100], [40, -100]],
      ...[
        [50, 5],
        [60, -100],
        [200, -100],
        [200, 0],
        [50, 8],
        [-100, 0],
      ],
    ] as [number, number][];
    const at = ([x, y]: [number, number]) => [-72.05 + x / 79_000, 44.7 + y / 111_195];
    const bay: Polygon = { type: 'Polygon', coordinates: [corners.map(at)] };
    const seen = sightingHazardShape(
      { type: 'open', where: { subAreaId: 'bay' } },
      { ...ctx, bays: { bay } },
    );
    expect(seen && storableShape(seen.shape)).toEqual(seen?.shape);
    const [lng, lat] = at([50, 6.5]) as [number, number];
    expect(pointInPolygon({ lat, lng }, seen?.shape.geometry as Polygon)).toBe(true);
  });

  it('passes over a simplification that can’t be stored for one that can, and is null when none can', () => {
    // A bowtie of a part: no corner put back uncrosses it, and it is gone once it is under the tolerance.
    const bowtie = (m: number): Polygon => {
      const d = m / 111_195;
      const [x, y] = [-72.05, 44.7];
      return {
        type: 'Polygon',
        coordinates: [
          [
            [x, y],
            [x + d, y + d],
            [x + d, y],
            [x, y + d],
            [x, y],
          ],
        ],
      };
    };
    const lake = (WILLOUGHBY.polygon as MultiPolygon).coordinates;
    const both = (m: number): MultiPolygon => ({
      type: 'MultiPolygon',
      coordinates: [...lake, bowtie(m).coordinates],
    });
    const fitted = fitToVertexCap(both(3)) as MultiPolygon;
    expect(fitted.coordinates).toHaveLength(lake.length);
    expect(isValidHazardShape({ geometryKind: 'polygon', geometry: fitted })).toBe(true);
    expect(fitToVertexCap(bowtie(2000))).toBeNull();
  });
});

describe('sightingPinKey (B07)', () => {
  it('is the Report’s key, its lake and the sighting: the same for the same, different for any change', () => {
    const north = { type: 'open' as const, where: { sector: 'N' as const } };
    const key = (r: string, s: Parameters<typeof sightingPinKey>[2]) =>
      sightingPinKey(r, 'wb-1', s);
    expect(key('r1', north)).toBe(key('r1', { ...north }));
    expect(key('r1', north)).toMatch(/^r1:pin:[0-9a-f]{16}$/);
    expect(key('r2', north)).not.toBe(key('r1', north));
    expect(key('r1', { ...north, where: { sector: 'S' } })).not.toBe(key('r1', north));
    expect(key('r1', { type: 'skim', where: north.where })).not.toBe(key('r1', north));
    expect(key('r1', { type: 'open' })).not.toBe(key('r1', north));
    // Another lake is another pin: a Report moved since is pinned afresh where it now is.
    expect(sightingPinKey('r1', 'wb-2', north)).not.toBe(key('r1', north));
    expect(sightingPinKey('r1', undefined, north)).not.toBe(key('r1', north));
  });
});

describe('mayBeSameHazard — whether to ask, never whether it is', () => {
  const [lng, lat] = [-72.05, 44.75];
  const spot = (type: 'open_water' | 'thin_ice', east = 0, radiusMeters = 40) => ({
    type,
    shape: {
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [lng + east / 79_000, lat] },
      radiusMeters,
    },
  });
  const seen = spot('open_water');

  it('asks about one of the same kind that covers it, however much bigger', () => {
    expect(mayBeSameHazard(seen, spot('open_water', 10))).toBe(true);
    expect(mayBeSameHazard(seen, spot('open_water', 500, 900))).toBe(true);
  });

  it('not of another kind, nor beside it, nor over only some of it', () => {
    expect(mayBeSameHazard(seen, spot('thin_ice', 10))).toBe(false);
    expect(mayBeSameHazard(seen, spot('open_water', 90))).toBe(false);
    expect(mayBeSameHazard(spot('open_water', 0, 300), spot('open_water', 310, 40))).toBe(false);
  });

  it('a side of the lake is asked about only of one that covers it all', () => {
    const south = sightingHazardShape({ type: 'open', where: { sector: 'S' } }, ctx);
    if (!south) throw new Error('fixture has a south end');
    const over = (polygon: Polygon | MultiPolygon) => ({
      type: south.type,
      shape: { geometryKind: 'polygon' as const, geometry: polygon },
    });
    expect(mayBeSameHazard(south, over(WILLOUGHBY.polygon))).toBe(true);
    expect(mayBeSameHazard(south, spot('open_water'))).toBe(false);
    const north = sightingHazardShape({ type: 'open', where: { sector: 'N' } }, ctx);
    if (!north) throw new Error('fixture has a north end');
    expect(mayBeSameHazard(south, north)).toBe(false);
    // One that can't be measured is asked about by nobody.
    expect(mayBeSameHazard(south, over({ type: 'Polygon', coordinates: [[]] }))).toBe(false);
  });

  it('counts what it shows as, too: the ice a fold gave it', () => {
    const wide = hazardFootprint(spot('open_water', 200, 260).shape);
    const small = spot('open_water', 400, 20);
    expect(mayBeSameHazard(seen, small)).toBe(false);
    expect(mayBeSameHazard(seen, { ...small, shown: wide })).toBe(true);
  });
});

describe('describeSightings', () => {
  const at = (type: 'open' | 'frozen', sector: 'N' | 'S') => ({ type, where: { sector } });
  const seen = [at('open', 'N'), at('frozen', 'S')];
  const plain = describeSightings({ sightings: seen });

  it('says each once, where it was', () => {
    expect(plain).toEqual([expect.stringMatching(/north/), expect.stringMatching(/south/)]);
    expect(describeSightings({ sightings: [...seen, at('open', 'N')] })).toEqual(plain);
  });

  it('counts the spots one line is for, and never says two are one', () => {
    const spot = (lat: number, radiusMeters = 75) => ({
      type: 'open' as const,
      where: { subAreaId: 'bay1', point: { coord: { lat, lng: -73 }, radiusMeters } },
    });
    const names = { bay1: 'Mill Cove' };
    expect(describeSightings({ sightings: [spot(44)] }, names)).toEqual([
      'Open water, Mill Cove, at one spot',
    ]);
    expect(describeSightings({ sightings: [spot(44), spot(44.1), spot(44)] }, names)).toEqual([
      'Open water, Mill Cove, at 2 spots',
    ]);
    // A card has no bay names, and a mark made bigger is another thing to say.
    expect(describeSightings({ sightings: [spot(44), spot(44.1), spot(44.2, 400)] })).toEqual([
      'Open water, at 2 spots',
      'Open water, in one area',
    ]);
    // One moved on the map since isn't counted among those that are where they were put.
    expect(
      describeSightings({
        sightings: [spot(44), spot(44.1)],
        movedSightings: [sightingKey(spot(44))],
      }),
    ).toEqual(['Open water, part of the lake', 'Open water, at one spot']);
  });

  it('is told from a hazard somebody wrote on, by what it says where nothing else does', () => {
    expect(hazardWordsNow('Seen, not skated: Still open, north end')).toBe(
      'Seen, not skated: Open water, north end',
    );
    // Somebody's own words are theirs.
    expect(hazardWordsNow('Still open by the bridge')).toBe('Still open by the bridge');
    const description = answerPinWords('Open water, north end');
    expect(wroteOnHazard({ description })).toBeUndefined();
    expect(wroteOnHazard({ description: 'Anything', fromSighting: 'open' })).toBeUndefined();
    expect(wroteOnHazard({ description: '' })).toBeUndefined();
    expect(wroteOnHazard({})).toBeUndefined();
    expect(wroteOnHazard({ description: 'Seen from the road' })).toBe('Seen from the road');
  });

  it('has the ones their author moved and then took off the map, each once, by what it was', () => {
    const [open, frozen] = [at('open', 'N'), at('frozen', 'S')];
    const report = {
      sightings: [open, frozen, open, at('open', 'S')],
      // Frozen over puts nothing on the map, whatever a row says.
      movedThenTakenBack: [sightingKey(open), sightingKey(frozen)],
    };
    expect(sightingsTakenBack(report)).toEqual([
      { key: sightingKey(open), label: 'Open water / lead' },
    ]);
    expect(sightingsTakenBack({ sightings: seen })).toEqual([]);
  });

  it('has each one filed with the form that went the same way, by what it was and nothing of where', () => {
    const [ridge, hole] = [drawnHazardKey('pressure_ridge'), drawnHazardKey('open_water')];
    const open = at('open', 'N');
    const back = sightingsTakenBack({
      sightings: [open],
      movedThenTakenBack: [hole, sightingKey(open), ridge, hole],
    });
    expect(back.map((one) => one.label)).toEqual([
      'Open water / lead',
      'Open water / lead',
      'Pressure ridge',
      'Open water / lead',
    ]);
    expect(new Set(back.map((one) => one.key)).size).toBe(4);
    // An answer's key is never read as one of these, nor the other way.
    expect(HAZARD_TYPES.map((type) => drawnHazardOf(drawnHazardKey(type)))).toEqual([
      ...HAZARD_TYPES,
    ]);
    for (const key of [sightingKey(open), 'drawn:', 'drawn:nothing'])
      expect(drawnHazardOf(key)).toBeUndefined();
  });

  it('says no place for one whose hazard was moved since, and still never the whole lake', () => {
    const movedSightings = [sightingKey(at('open', 'N'))];
    expect(describeSightings({ sightings: seen, movedSightings })).toEqual([
      'Open water, part of the lake',
      plain[1],
    ]);
  });
});

describe('a place in words, and the hazard (D210)', () => {
  const words = 'off the red barn';
  const spot = { coord: { lat: 44.74, lng: -72.06 }, radiusMeters: 75 };

  it('words alone put nothing on the map; beside a place, the place does', () => {
    expect(sightingHazardShape({ type: 'open', where: { words } }, ctx)).toBeNull();
    expect(sightingHazardShape({ type: 'open', where: { words, point: spot } }, ctx)).toEqual(
      sightingHazardShape({ type: 'open', where: { point: spot } }, ctx),
    );
    expect(sightingsMakePins([{ type: 'open', where: { words } }])).toBe(false);
  });

  it('two said differently are two answers, and two hazards filed', () => {
    const open = (where: Where) => ({ type: 'open' as const, where });
    expect(sightingKey(open({ words }))).not.toBe(sightingKey(open({ words: 'past the culvert' })));
    expect(sightingKey(open({ words }))).not.toBe(sightingKey({ type: 'open' }));
    expect(sightingPinKey('r', 'b', open({ words }))).not.toBe(
      sightingPinKey('r', 'b', open({ words: 'past the culvert' })),
    );
  });

  it('beside a picked place they change neither key, so a hazard already up isn’t taken back for a typo', () => {
    for (const where of [{ point: spot }, { sector: 'N' }, { subAreaId: 'b' }] as Where[]) {
      const bare = { type: 'open' as const, where };
      const said = { type: 'open' as const, where: { ...where, words } };
      expect(sightingKey(said)).toBe(sightingKey(bare));
      expect(sightingPinKey('r', 'b', said)).toBe(sightingPinKey('r', 'b', bare));
    }
  });
});

describe('what the sheet says will be on the map', () => {
  const box = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  });
  const point = { lat: 44.52, lng: -72.9 };
  const lake = {
    polygon: box(-73, 44, -72.95, 44.05),
    bays: [
      { id: 'bay', polygon: box(-73, 44, -72.98, 44.02) },
      { id: 'dry', polygon: box(-71, 44, -70.98, 44.02) },
      { id: 'named-only' },
    ],
    landmarks: [{ _id: 'lm', point }],
  };
  const ground = pinGroundOf(lake);
  const spot = (lat: number, lng: number): Where => ({
    point: { coord: { lat, lng }, radiusMeters: 75 },
  });
  const byName: Where = {
    point: { coord: point, radiusMeters: 75, name: 'The Point', landmarkId: 'lm', byName: true },
  };
  const outlook = (where: Where | undefined, on = ground) =>
    sightingPinOutlook({ type: 'open', ...(where ? { where } : {}) }, on);

  it('is the same rule the server files by, for every kind of place', () => {
    const wheres: [Where, 'pin' | 'no_pin'][] = [
      [{ sector: 'N' }, 'pin'],
      [{ subAreaId: 'bay' }, 'pin'],
      [{ subAreaId: 'bay', sector: 'S' }, 'pin'],
      [{ subAreaId: 'dry' }, 'no_pin'],
      [spot(44.02, -72.97), 'pin'],
      [spot(44.5, -72.97), 'no_pin'],
      [byName, 'no_pin'],
      [{ ...byName, subAreaId: 'bay' }, 'pin'],
      [{ sector: 'near_shore' }, 'no_pin'],
      [{ extent: 'patches' }, 'no_pin'],
      [{ words: 'off the red barn' }, 'no_pin'],
    ];
    for (const [where, want] of wheres) {
      expect(outlook(where), JSON.stringify(where)).toBe(want);
      const filed = sightingPin({ type: 'open', where }, { ...ground, outline: lake.polygon });
      expect(filed !== null, JSON.stringify(where)).toBe(want === 'pin');
    }
    expect(outlook(undefined)).toBe('no_pin');
  });

  it('a part too jagged to store is said to be off the map, not promised', () => {
    // Every tooth is taller than the coarsest simplifying, so no part of the shore fits the cap.
    const teeth = Array.from({ length: 1_400 }, (_, i): [number, number] => [
      -73 + i * 0.0002,
      44.1 + (i % 2) * 0.01,
    ]);
    const jagged: Polygon = {
      type: 'Polygon',
      coordinates: [[[-73, 44], ...teeth, [-72.72, 44], [-73, 44]]],
    };
    expect(outlook({ sector: 'N' }, { outline: jagged })).toBe('no_pin');
  });

  it('with no outline to check it by, it’s unsure; what could never be a hazard is still no', () => {
    const blind = pinGroundOf({ ...lake, polygon: null });
    expect(outlook({ sector: 'N' }, blind)).toBe('unsure');
    expect(outlook(spot(44.02, -72.97), blind)).toBe('unsure');
    expect(outlook(byName, blind)).toBe('no_pin');
    // A landmark nobody here knows could be one that's gone, whose point is then only a spot.
    expect(outlook(byName, pinGroundOf({ ...lake, landmarks: [] }))).toBe('unsure');
    expect(outlook({ words: 'off the red barn' }, blind)).toBe('no_pin');
    expect(outlook({ sector: 'N' }, pinGroundOf(null))).toBe('unsure');
    expect(outlook({ subAreaId: 'named-only' })).toBe('unsure');
    expect(outlook({ ...spot(44.02, -72.97), subAreaId: 'named-only' })).toBe('pin');
  });

  it('says it of every one that won’t be there, by name, and never says nothing', () => {
    const yes = { type: 'open' as const, where: { subAreaId: 'bay' } };
    const no = { type: 'open' as const, where: byName };
    const skim = { type: 'skim' as const, where: { words: 'off the red barn' } };
    const off = (label: string) =>
      `“${label}” won’t be on the map yet. Mark the water to put it there.`;
    expect(sightingPinHints([yes], ground)).toEqual([SIGHTING_PIN_HINT]);
    expect(sightingPinHints([no], ground)).toEqual([off('Open water')]);
    expect(sightingPinHints([yes, skim], ground)).toEqual([SIGHTING_PIN_HINT, off('Skim ice')]);
    expect(sightingPinHints([yes, no], ground)).toEqual([
      SIGHTING_PIN_HINT,
      '1 of your 2 places for “Open water” won’t be on the map yet. Mark the water to put it there.',
    ]);
    expect(sightingPinHints([yes], pinGroundOf(null))).toEqual([SIGHTING_PIN_UNSURE_HINT]);
    expect(sightingPinHints([{ type: 'open' }], ground)).toEqual([off('Open water')]);
    // Someone who can't post hazards is promised none, wherever it was.
    expect(sightingPinHints([yes, skim], ground, false)).toEqual([SIGHTING_PIN_REFUSED_HINT]);
    expect(sightingPinHints([{ type: 'frozen' }], ground, false)).toEqual([]);
    // What nobody could go into is no hazard, wherever it is, and nothing is said of it.
    expect(sightingPinHints([{ type: 'frozen', where: { sector: 'N' } }], ground)).toEqual([]);
  });

  it('the whole lake is no place on the map, and says so without asking for one (D695)', () => {
    const whole: { type: Sighting; where: Where } = { type: 'open', where: { extent: 'whole' } };
    expect(sightingPinOutlook(whole, ground)).toBe('no_pin');
    expect(sightingPinHints([whole], ground)).toEqual([WHOLE_LAKE_PIN_HINT]);
    expect(
      sightingPinHints([{ type: 'open', where: { subAreaId: 'bay' } }, whole], ground),
    ).toEqual([SIGHTING_PIN_HINT, WHOLE_LAKE_PIN_HINT]);
    expect(sightingPinHints([whole], ground, false)).toEqual([SIGHTING_PIN_REFUSED_HINT]);
    // What it put aside is said on the end of whichever line there is.
    expect(sightingPinHints([whole], ground, true, 'Aside.')).toEqual([
      `${WHOLE_LAKE_PIN_HINT} Aside.`,
    ]);
    expect(sightingPinHints([whole], ground, false, 'Aside.')).toEqual([
      `${SIGHTING_PIN_REFUSED_HINT} Aside.`,
    ]);
  });

  it('a bay or a part with a landmark in it goes up whole for now, and says so', () => {
    const named = pinGroundOf({
      ...lake,
      bays: [
        { ...lake.bays[0], id: 'bay', name: 'Mill Bay' },
        { id: 'dry', polygon: box(-71, 44, -70.98, 44.02) },
      ],
    });
    const hints = (where: Where, on = named) => sightingPinHints([{ type: 'open', where }], on);
    const all = (part: string) => [
      SIGHTING_PIN_HINT,
      `All of ${part} goes on the map for now. Mark the water to show just the part you mean.`,
    ];
    const inBay: Where = { ...byName, subAreaId: 'bay' };
    expect(hints(inBay)).toEqual(all('Mill Bay'));
    expect(hints({ ...inBay, sector: 'head' })).toEqual(all('Mill Bay'));
    expect(hints({ ...inBay, sector: 'middle' })).toEqual(all('the middle of Mill Bay'));
    expect(hints({ ...byName, sector: 'N' })).toEqual(all('the north end'));
    expect(hints(inBay, ground)).toEqual(all('that bay'));
    expect(hints({ ...inBay, sector: 'middle' }, pinGroundOf(lake))).toEqual(
      all('the middle of that bay'),
    );
    // Said of both, it's one thing to do about one place.
    const both = (['open', 'skim'] as const).map((type) => ({ type, where: inBay }));
    expect(sightingPinHints(both, named)).toEqual(all('Mill Bay'));
    // The circle is the hazard once it's marked; until then, all of the bay.
    const shapeOf = (where: Where) =>
      sightingPin({ type: 'open', where }, { ...named, outline: lake.polygon })?.shape.geometryKind;
    expect(shapeOf(inBay)).toBe('polygon');
    expect(shapeOf({ ...spot(44.01, -72.99), subAreaId: 'bay' })).toBe('point_radius');
    // Marked, or never narrowed: what goes up is what they meant.
    expect(hints({ ...spot(44.01, -72.99), subAreaId: 'bay' })).toEqual([SIGHTING_PIN_HINT]);
    expect(hints({ subAreaId: 'bay' })).toEqual([SIGHTING_PIN_HINT]);
    expect(hints({ sector: 'N' })).toEqual([SIGHTING_PIN_HINT]);
    // One that can't go up whole is off the map, as it was.
    expect(hints({ ...byName, subAreaId: 'dry' })).toEqual([
      '“Open water” won’t be on the map yet. Mark the water to put it there.',
    ]);
  });

  it('nobody means all of a bay too long for its own parts', () => {
    const long = pinGroundOf({
      polygon: box(-73, 44, -72.8, 44.5),
      bays: [{ id: 'sea', name: 'Inland Sea', polygon: box(-73, 44, -72.9, 44.4) }],
      landmarks: [],
    });
    const hint = (where: Where) => sightingPinHints([{ type: 'open', where }], long)[1];
    expect(hint({ subAreaId: 'sea' })).toMatch(/^All of Inland Sea goes on the map for now\./);
    expect(hint({ subAreaId: 'sea', sector: 'N' })).toMatch(/^All of the north end of Inland Sea /);
  });
});

describe('reportWhereSummary', () => {
  it('draws the first located chip’s where whole — its sector and bay together', () => {
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { extent: 'patches' } }, { where: { sector: 'N', subAreaId: 'b1' } }],
        surfaceTags: [{ where: { sector: 'S' } }],
        iceThickness: { readings: [{ where: { subAreaId: 'b2' } }] },
      }),
    ).toEqual({ sector: 'N', subAreaId: 'b1' });
    expect(reportWhereSummary({ iceTypes: [], surfaceTags: [] })).toEqual({});
  });

  it('never composes a sector from one chip with a bay from another', () => {
    // "Black ice, south" then a reading in bay b2: the south wedge alone — not "the south end of b2".
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { extent: 'patches' } }, { where: { sector: 'S' } }],
        surfaceTags: [],
        iceThickness: { readings: [{ where: { subAreaId: 'b2' } }] },
      }),
    ).toEqual({ sector: 'S' });
    // A bay alone is the ring alone, even when a later chip names a sector.
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { subAreaId: 'b1' } }],
        surfaceTags: [{ where: { sector: 'E' } }],
      }),
    ).toEqual({ subAreaId: 'b1' });
    // A point-only where is not a highlight; the next located chip is.
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { point: { coord: { lat: 0, lng: 0 }, radiusMeters: 50 } } }],
        surfaceTags: [{ where: { sector: 'W' } }],
      }),
    ).toEqual({ sector: 'W' });
  });

  it('draws the place its words name: what was seen, never a reading’s beside it', () => {
    const report = {
      iceTypes: [{ where: { sector: 'E' as const } }],
      surfaceTags: [],
      iceThickness: { readings: [{ where: { sector: 'S' as const } }] },
    };
    const frozen = { type: 'frozen' as const, where: { sector: 'N' as const } };
    expect(describeSightings({ sightings: [frozen] })).toEqual(['Frozen over, north end']);
    expect(reportWhereSummary({ ...report, sightings: [frozen] })).toEqual({ sector: 'N' });
    // The words name no part, so none is drawn: another's would be taken for it.
    for (const where of [undefined, { extent: 'whole' as const }, { extent: 'mostly' as const }]) {
      const open = { type: 'open' as const, ...(where ? { where } : {}) };
      expect(reportWhereSummary({ ...report, sightings: [open] })).toEqual({});
    }
    expect(reportWhereSummary({ ...report, sighting: 'open' })).toEqual({});
    expect(reportWhereSummary({ ...report, sightings: [] })).toEqual({ sector: 'E' });
  });

  it('never draws where a hazard was before its author moved it, as its words don’t say it', () => {
    const open = { type: 'open' as const, where: { sector: 'N' as const } };
    const frozen = { type: 'frozen' as const, where: { subAreaId: 'b1' } };
    const moved = { iceTypes: [], surfaceTags: [], movedSightings: [sightingKey(open)] };
    expect(reportWhereSummary({ ...moved, sightings: [open] })).toEqual({});
    expect(reportWhereSummary({ ...moved, sightings: [open, frozen] })).toEqual({
      subAreaId: 'b1',
    });
  });
});
