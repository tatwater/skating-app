import { hazardsToFeatureCollection } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MARK_BOX } from '@/components/kit/map-marks';
import {
  CROWD_PX,
  HAZARD_NUDGE_MAX_M,
  placeHazards,
  standsFor,
  worstTone,
  worthZoomingTo,
} from './hazardCrowds';
import { type HazardMarkModel, hazardMarksFrom } from './mapDerive';

const M_PER_DEG = 111_320;

const mark = (id: string, over: Partial<HazardMarkModel> = {}): HazardMarkModel => ({
  id,
  hazardType: 'open_water',
  lng: 0,
  lat: 0,
  tone: 'danger',
  provisional: false,
  bodyId: 'mascoma',
  ...over,
});
/** A map at the equator, where a degree is as long either way, at this many meters to a px. */
const at =
  (metersPerPx: number) =>
  ([lng, lat]: [number, number]) => ({
    x: 500 + (lng * M_PER_DEG) / metersPerPx,
    y: 500 - (lat * M_PER_DEG) / metersPerPx,
  });
/** `east` meters along, `north` meters up. */
const spot = (id: string, east: number, north = 0, over: Partial<HazardMarkModel> = {}) =>
  mark(id, { lng: east / M_PER_DEG, lat: north / M_PER_DEG, ...over });

describe('placeHazards', () => {
  it('three within a dozen meters: one mark for all until they stand apart within their few meters', () => {
    const three = [spot('a', 0), spot('b', 6), spot('c', 12)];
    // The whole of a small lake, down to a cove of it.
    for (const zoom of [50, 10, 2, 0.8]) {
      const [one, ...rest] = placeHazards(at(zoom), three, null);
      expect(rest).toEqual([]);
      expect(one).toEqual({ id: 'a', ids: ['a', 'b', 'c'], ...at(zoom)([0, 0]) });
    }
    const near = placeHazards(at(0.5), three, null);
    expect(near.map((m) => m.ids)).toEqual([['a'], ['b'], ['c']]);
    expect((near[1]?.x ?? 0) - (near[0]?.x ?? 0)).toBeCloseTo(MARK_BOX);
    // With room, each on its own point.
    const own = placeHazards(at(0.2), three, null);
    for (const [i, m] of own.entries()) expect(m.x).toBeCloseTo(500 + (i * 6) / 0.2);
  });

  it('a hazard its author moved is marked where it stands now, at every zoom', () => {
    const drawn = (id: string, east: number) => ({
      _id: id,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [east / M_PER_DEG, 0] },
      radiusMeters: 20,
      freshness: 'fresh' as const,
      provisional: false,
    });
    const marksOf = (movedTo: number) =>
      hazardMarksFrom(hazardsToFeatureCollection([drawn('a', 0), drawn('moved', movedTo)]));
    for (const zoom of [50, 10, 2, 0.5, 0.2]) {
      // It was with the other; now it's 3 km off, by itself.
      expect(placeHazards(at(zoom), marksOf(4), null).flatMap((m) => m.ids)).toHaveLength(2);
      const placed = placeHazards(at(zoom), marksOf(3000), null);
      expect(placed.map((m) => m.ids)).toEqual([['a'], ['moved']]);
      expect(placed[1]?.x).toBeCloseTo(at(zoom)([3000 / M_PER_DEG, 0]).x, 0);
    }
  });

  it('a crossing in with its ridge never covers for it', () => {
    const pair = [spot('crossing', 0, 0, { tone: 'passage' }), spot('ridge', 8)];
    const [one, ...rest] = placeHazards(at(20), pair, null);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ id: 'ridge', ids: ['ridge', 'crossing'] });
    expect(worstTone(pair)).toBe('danger');
  });

  it('the open one is on its own point, whatever crowds it', () => {
    const three = [spot('a', 0), spot('b', 6), spot('c', 12)];
    for (const zoom of [50, 2, 0.4, 0.2]) {
      const placed = placeHazards(at(zoom), three, 'b');
      const open = placed.find((m) => m.id === 'b');
      expect(open).toMatchObject(at(zoom)([6 / M_PER_DEG, 0]));
    }
  });

  it('the most dangerous is the one the mark stands on, and its color; a line of them is not one mark', () => {
    const way = spot('way', 0, 0, { tone: 'passage' });
    const healing = spot('healing', 4, 0, { tone: 'healing' });
    const water = spot('water', 8);
    expect(placeHazards(at(10), [way, healing, water], null)).toMatchObject([
      { id: 'water', ids: ['water', 'healing', 'way'] },
    ]);
    expect(worstTone([way, healing, water])).toBe('danger');
    expect(worstTone([way, healing])).toBe('healing');
    expect(worstTone([way])).toBe('passage');
    // Twenty px from one to the next, down a lake: each other one has a mark.
    const line = Array.from({ length: 6 }, (_, i) => spot(`${i}`, i * 200));
    expect(placeHazards(at(10), line, null).map((m) => m.ids)).toEqual([
      ['0', '1'],
      ['2', '3'],
      ['4', '5'],
    ]);
  });

  it('never stands side by side over a neighbor', () => {
    // The two would fit, but `far` is where one of them would go.
    const crowd = [spot('a', 0), spot('b', 0), spot('far', 28 * 0.4)];
    expect(placeHazards(at(0.4), crowd, null).map((m) => m.ids)).toEqual([['a', 'b'], ['far']]);
  });

  it('every hazard has one mark, never far from it, and no two marks cover each other (property)', () => {
    const arbitrary = fc.uniqueArray(
      fc.record({
        id: fc.integer({ min: 0, max: 40 }).map(String),
        east: fc.integer({ min: -300, max: 300 }),
        north: fc.integer({ min: -300, max: 300 }),
        tone: fc.constantFrom('danger' as const, 'healing' as const, 'passage' as const),
      }),
      { selector: (h) => h.id, maxLength: 12 },
    );
    fc.assert(
      fc.property(
        arbitrary,
        fc.double({ min: 0.05, max: 200, noNaN: true }),
        fc.option(fc.integer({ min: 0, max: 40 }).map(String)),
        (rows, zoom, openId) => {
          const hazards = rows.map((r) => spot(r.id, r.east, r.north, { tone: r.tone }));
          const project = at(zoom);
          const own = (id: string) => {
            const h = hazards.find((one) => one.id === id) as HazardMarkModel;
            return project([h.lng, h.lat]);
          };
          const placed = placeHazards(project, hazards, openId);
          expect(placed.flatMap((m) => m.ids).sort()).toEqual(hazards.map((h) => h.id).sort());
          for (const m of placed) {
            const [first, ...others] = m.ids;
            expect(first).toBe(m.id);
            const off = Math.hypot(m.x - own(m.id).x, m.y - own(m.id).y) * zoom;
            // One for several is on the point of one, and within a mark of the rest.
            if (others.length > 0 || m.id === openId) expect(off).toBeCloseTo(0, 5);
            else expect(off).toBeLessThanOrEqual(HAZARD_NUDGE_MAX_M + 1e-6);
            for (const id of others) {
              expect(Math.abs(own(id).x - m.x)).toBeLessThan(CROWD_PX);
              expect(Math.abs(own(id).y - m.y)).toBeLessThan(CROWD_PX);
            }
          }
          for (const [i, a] of placed.entries())
            for (const b of placed.slice(i + 1))
              expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(
                CROWD_PX - 1e-6,
              );
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('standsFor', () => {
  it('is the hazard’s own mark, or that of the one it was folded into', () => {
    const both = mark('a', { memberIds: ['a', 'x'] });
    expect(standsFor(both, 'a')).toBe(true);
    expect(standsFor(both, 'x')).toBe(true);
    expect(standsFor(both, 'b')).toBe(false);
    expect(standsFor(mark('a'), 'x')).toBe(false);
    expect(standsFor(both, null)).toBe(false);
  });
});

describe('worthZoomingTo', () => {
  const two = [spot('a', 0), spot('b', 900, 0, { bodyId: 'crystal' })];
  it('hazards on two lakes are gone to, where the map can still show each by itself', () => {
    expect(worthZoomingTo(at(100), two, 5)).toBe(true);
    expect(worthZoomingTo(at(100), [spot('a', 0), spot('b', 0, 900, { bodyId: 'x' })], 5)).toBe(
      true,
    );
    expect(worthZoomingTo(at(100), two, 1)).toBe(false);
  });
  it('one lake’s are chosen between', () => {
    expect(worthZoomingTo(at(100), [spot('a', 0), spot('b', 900)], 5)).toBe(false);
  });
});
