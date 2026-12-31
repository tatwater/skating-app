import { hazardsToFeatureCollection } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MARK_BOX } from '@/components/kit/map-marks';
import {
  CROWD_PX,
  HAZARD_NUDGE_MAX_M,
  HAZARDS_HERE_MAX_M,
  HIDDEN_PX,
  placeHazards,
  standsFor,
  together,
  worstTone,
  worthZoomingTo,
  zoomsToPart,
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
      expect(one).toEqual({ id: 'a', ids: ['a', 'b', 'c'], spread: false, ...at(zoom)([0, 0]) });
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
    // A number over two crossings is the color of the one somebody warned about.
    expect(worstTone([way, spot('dicey', 0, 0, { tone: 'dicey' })])).toBe('dicey');
    // Twenty px from one to the next, down a lake: each has a mark, over its neighbor's edge.
    const line = Array.from({ length: 6 }, (_, i) => spot(`${i}`, i * 200));
    expect(placeHazards(at(10), line, null).map((m) => m.ids)).toEqual(line.map((h) => [h.id]));
    // Ten px apart, each other one does, and says they're not all here.
    expect(placeHazards(at(20), line, null).every((m) => m.spread)).toBe(true);
    expect(placeHazards(at(20), line, null).map((m) => m.ids)).toEqual([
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

  it('one a kilometer off is never called here, and has a mark of its own while one can be seen', () => {
    const three = [spot('a', 0), spot('b', 10), spot('far', 1200)];
    // 22 px off, over the edge of the others' one mark.
    const placed = placeHazards(at(55), three, null);
    expect(placed.map((m) => [m.ids, m.spread])).toEqual([
      [['a', 'b'], false],
      [['far'], false],
    ]);
    expect(placed[1]).toMatchObject(at(55)([1200 / M_PER_DEG, 0]));
    // Eight px off, it would be drawn on top of them.
    expect(placeHazards(at(150), three, null)).toMatchObject([
      { ids: ['a', 'b', 'far'], spread: true },
    ]);
  });

  it('here is as far as someone at the mark could see, and no further', () => {
    const pair = (meters: number) => [spot('a', 0), spot('b', meters)] as const;
    expect(together(...pair(HAZARDS_HERE_MAX_M * 0.95))).toBe(true);
    expect(placeHazards(at(30), pair(HAZARDS_HERE_MAX_M * 0.95), null)).toMatchObject([
      { spread: false },
    ]);
    expect(placeHazards(at(30), pair(HAZARDS_HERE_MAX_M * 1.05), null)).toMatchObject([
      { spread: true },
    ]);
  });

  it('a hazard is on its own ice, in a mark that says here, or in one that says it isn’t (property)', () => {
    const arbitrary = fc.uniqueArray(
      fc.record({
        id: fc.integer({ min: 0, max: 40 }).map(String),
        east: fc.integer({ min: -300, max: 300 }),
        north: fc.integer({ min: -300, max: 300 }),
        tone: fc.constantFrom(
          'danger' as const,
          'healing' as const,
          'passage' as const,
          'dicey' as const,
        ),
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
            // One for several is on the point of one, and says here only of what is.
            if (others.length > 0 || m.id === openId) expect(off).toBeCloseTo(0, 5);
            else expect(off).toBeLessThanOrEqual(HAZARD_NUDGE_MAX_M + 1e-6);
            for (const id of others) {
              expect(Math.abs(own(id).x - m.x)).toBeLessThan(CROWD_PX);
              expect(Math.abs(own(id).y - m.y)).toBeLessThan(CROWD_PX);
              const ground = Math.hypot(own(id).x - m.x, own(id).y - m.y) * zoom;
              if (!m.spread) expect(ground).toBeLessThan(HAZARDS_HERE_MAX_M * 1.01);
            }
          }
          // Never on top of each other: a neighbor's edge is the most one covers.
          for (const [i, a] of placed.entries())
            for (const b of placed.slice(i + 1))
              expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(
                HIDDEN_PX - 1e-6,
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

describe('zoomsToPart', () => {
  it('how much closer in the nearest two that aren’t together stand apart', () => {
    const three = [spot('a', 0), spot('b', 10), spot('far', 1000)];
    // Ten px apart now; 52 wanted.
    expect(zoomsToPart(at(100), three, 10)).toBeCloseTo(Math.log2((2 * CROWD_PX) / (990 / 100)));
    // Nor when the map can't get that close.
    expect(zoomsToPart(at(100), three, 1)).toBeNull();
    // Together, they're chosen between.
    expect(zoomsToPart(at(100), three.slice(0, 2), 10)).toBeNull();
  });
  it('going that close does part them (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 900 }), fc.integer({ min: 0, max: 900 })), {
          minLength: 2,
          maxLength: 6,
        }),
        fc.double({ min: 60, max: 400, noNaN: true }),
        (places, zoom) => {
          const marks = places.map(([e, n], i) => spot(`${i}`, e, n));
          const closer = zoomsToPart(at(zoom), marks, 30);
          if (closer === null) return;
          for (const m of placeHazards(at(zoom / 2 ** closer), marks, null))
            expect(m.spread).toBe(false);
        },
      ),
    );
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
