import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type CrossableHazard, crossedName, onCrossable } from './crossings';
import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_TYPES } from './types';

const ORIGIN: LatLng = { lat: 43.6, lng: -72.1 };
const at = (east: number, north: number): LatLng => ({
  lat: ORIGIN.lat + north / 111_195,
  lng: ORIGIN.lng + east / (111_195 * Math.cos((ORIGIN.lat * Math.PI) / 180)),
});
const pos = (east: number, north: number) => [at(east, north).lng, at(east, north).lat];
const ridge: CrossableHazard = {
  id: 'ridge',
  type: 'pressure_ridge',
  shape: {
    geometryKind: 'line',
    geometry: { type: 'LineString', coordinates: [pos(0, 0), pos(400, 0), pos(400, 400)] },
  },
};
const square: CrossableHazard = {
  id: 'heave',
  type: 'ice_heave',
  shape: {
    geometryKind: 'polygon',
    geometry: {
      type: 'Polygon',
      coordinates: [[pos(0, 0), pos(100, 0), pos(100, 100), pos(0, 100), pos(0, 0)]],
    },
  },
};
const spot = (type: CrossableHazard['type']): CrossableHazard => ({
  id: 'spot',
  type,
  shape: {
    geometryKind: 'point_radius',
    radiusMeters: 20,
    geometry: { type: 'Point', coordinates: pos(0, 0) },
  },
});
const near = (a: LatLng | undefined, b: LatLng, meters = 0.5) =>
  expect(haversineMeters(a as LatLng, b)).toBeLessThan(meters);

describe('a mark for where somebody got across', () => {
  it('beside a ridge goes on its line, and beyond reach stays where it was put', () => {
    near(onCrossable(at(200, 12), [ridge], 15)?.at, at(200, 0));
    // Off its end, on its end.
    near(onCrossable(at(-8, 0), [ridge], 15)?.at, at(0, 0));
    expect(onCrossable(at(200, 16), [ridge], 15)).toBeNull();
    expect(onCrossable(at(200, 16), [], 15)).toBeNull();
  });

  it('anywhere on one drawn wide goes on its line, however near the press has to be', () => {
    const wide = { ...ridge, id: 'wide', shape: { ...ridge.shape, bufferMeters: 30 } };
    near(onCrossable(at(200, 29), [wide], 5)?.at, at(200, 0));
    expect(onCrossable(at(200, 31), [wide], 5)).toBeNull();
    // The nearer of two is still the one, though the other is wider.
    const thin = {
      ...ridge,
      id: 'thin',
      shape: {
        ...ridge.shape,
        geometry: { type: 'LineString' as const, coordinates: [pos(0, 25), pos(400, 25)] },
      },
    };
    expect(onCrossable(at(200, 21), [wide, thin], 5)?.id).toBe('thin');
    expect(onCrossable(at(200, 21), [thin, wide], 5)?.id).toBe('thin');
  });

  it('on one drawn as an area or a spot stays there, and beside it goes to its edge', () => {
    expect(onCrossable(at(50, 50), [square], 0)).toMatchObject({ at: at(50, 50), id: 'heave' });
    near(onCrossable(at(110, 50), [square], 15)?.at, at(100, 50));
    const many = {
      ...square,
      shape: {
        ...square.shape,
        geometry: {
          type: 'MultiPolygon' as const,
          coordinates: [
            (square.shape.geometry as { coordinates: number[][][] }).coordinates,
            [[pos(300, 0), pos(400, 0), pos(400, 100), pos(300, 0)]],
          ],
        },
      },
    };
    near(onCrossable(at(110, 50), [many], 15)?.at, at(100, 50));
    expect(onCrossable(at(5, 5), [spot('wet_crack')], 0)?.at).toEqual(at(5, 5));
    near(onCrossable(at(30, 0), [spot('wet_crack')], 15)?.at, at(20, 0));
  });

  it('goes to the nearest of several, and never to what nobody crosses', () => {
    expect(onCrossable(at(108, 4), [square, ridge], 30)?.id).toBe('ridge');
    expect(onCrossable(at(5, 5), [spot('open_water')], 30)).toBeNull();
    expect(HAZARD_TYPES.filter((t) => crossedName(t) !== null)).toEqual([
      'wet_crack',
      'pressure_ridge',
      'ice_heave',
    ]);
  });

  it('answers nothing for a shape with nowhere to be', () => {
    const empty = (geometry: CrossableHazard['shape']['geometry']): CrossableHazard => ({
      ...ridge,
      shape: { geometryKind: 'line', geometry },
    });
    expect(onCrossable(ORIGIN, [empty({ type: 'LineString', coordinates: [] })], 30)).toBeNull();
    expect(onCrossable(ORIGIN, [empty({ type: 'Polygon', coordinates: [] })], 30)).toBeNull();
    expect(onCrossable(ORIGIN, [empty({ type: 'MultiPoint', coordinates: [] })], 30)).toBeNull();
  });

  it('never moves a mark further than its reach, and once on a ridge leaves it there', () => {
    const off = fc.integer({ min: -600, max: 1000 });
    fc.assert(
      fc.property(off, off, fc.integer({ min: 0, max: 300 }), (e, n, reach) => {
        const mark = at(e, n);
        const on = onCrossable(mark, [ridge, square], reach);
        if (on === null) return;
        expect(haversineMeters(mark, on.at)).toBeLessThanOrEqual(reach);
        near(onCrossable(on.at, [ridge, square], 1)?.at, on.at, 1);
      }),
    );
  });
});
