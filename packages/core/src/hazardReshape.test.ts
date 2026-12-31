import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type CrossableHazard, onCrossable } from './crossings';
import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_RESHAPE_WINDOW_H, hoursToMs } from './hazardDecay';
import type { HazardShape } from './hazardGeometry';
import {
  CROSSING_REACH_M,
  CROSSING_RIDGE_GONE_WORDS,
  carriedTo,
  closedWords,
  crossingAfter,
  crossingOnto,
  middleOfDrawing,
  movedLine,
  movedPlace,
  onlyCarried,
  RESHAPE_CLOSED,
  RESHAPE_CLOSED_WORDS,
  RESHAPE_OVERTAKEN_WORDS,
  type ReshapeFacts,
  reshapeClosed,
  reshapeEnded,
  reshapeUntil,
  SPOT_CLOSED_WORDS,
  SPOT_MOVES_ONLY_WORDS,
  sameDrawing,
} from './hazardReshape';
import { hazardOnWater } from './pinPlacement';
import { deriveShoreBand } from './shoreBand';

const POSTED = Date.UTC(2027, 0, 16, 17);
const OPEN: ReshapeFacts = {
  postedAt: POSTED,
  offMap: false,
  answered: false,
  crossed: false,
  joined: false,
  moderated: false,
  crowded: false,
};
const FLAGS = ['offMap', 'moderated', 'joined', 'answered', 'crossed', 'crowded'] as const;
const flags = fc.record(
  Object.fromEntries(FLAGS.map((flag) => [flag, fc.boolean()])) as Record<
    (typeof FLAGS)[number],
    fc.Arbitrary<boolean>
  >,
);

describe('how long a hazard’s drawing can change', () => {
  it('a day, and not a moment past it', () => {
    expect(HAZARD_RESHAPE_WINDOW_H).toBe(24);
    expect(reshapeUntil(POSTED)).toBe(POSTED + hoursToMs(24));
    expect(reshapeClosed(OPEN, POSTED)).toBeNull();
    expect(reshapeClosed(OPEN, reshapeUntil(POSTED) - 1)).toBeNull();
    expect(reshapeClosed(OPEN, reshapeUntil(POSTED))).toBe('time');
  });

  it('any one reason is enough, whatever else is so', () => {
    fc.assert(
      fc.property(flags, fc.integer({ min: 0, max: 72 * 3_600_000 }), (facts, after) => {
        const why = reshapeClosed({ ...OPEN, ...facts }, POSTED + after);
        const anything = FLAGS.some((flag) => facts[flag]) || after >= hoursToMs(24);
        expect(why !== null).toBe(anything);
      }),
    );
  });

  it('once closed, waiting never opens it', () => {
    fc.assert(
      fc.property(flags, fc.nat(1e9), fc.nat(1e9), (facts, after, later) => {
        const all = { ...OPEN, ...facts };
        if (reshapeClosed(all, POSTED + after) === null) return;
        expect(reshapeClosed(all, POSTED + after + later)).not.toBeNull();
      }),
    );
  });

  it('says it was a crossing somebody marked only where that’s all anybody said', () => {
    expect(reshapeClosed({ ...OPEN, crossed: true }, POSTED)).toBe('crossed');
    expect(reshapeClosed({ ...OPEN, crossed: true, answered: true }, POSTED)).toBe('answered');
    expect(RESHAPE_CLOSED_WORDS.crossed).toBe(
      'Someone else has marked a crossing on this one, so its shape stays put.',
    );
  });

  it('a clock that can’t be read is no time left', () => {
    expect(reshapeClosed(OPEN, Number.NaN)).toBe('time');
    expect(reshapeClosed({ ...OPEN, postedAt: Number.NaN }, POSTED)).toBe('time');
  });

  it('every reason has one line, which says nothing of the ice or of who', () => {
    expect(Object.keys(RESHAPE_CLOSED_WORDS).sort()).toEqual([...RESHAPE_CLOSED].sort());
    expect(RESHAPE_CLOSED_WORDS.time).toContain('more than a day');
    for (const words of [
      ...Object.values(RESHAPE_CLOSED_WORDS),
      RESHAPE_OVERTAKEN_WORDS,
      CROSSING_RIDGE_GONE_WORDS,
    ])
      expect(words).not.toMatch(/safe|skateable|good to go|all clear|D\d|§/i);
  });

  it('on the spot where someone went through, says only that it stays, and never who or whose fault', () => {
    expect(Object.keys(SPOT_CLOSED_WORDS).sort()).toEqual([...RESHAPE_CLOSED].sort());
    for (const why of RESHAPE_CLOSED) {
      expect(closedWords(why, { type: 'thin_ice', spot: true })).toBe(SPOT_CLOSED_WORDS[why]);
      expect(closedWords(why, { type: 'thin_ice' })).toBe(RESHAPE_CLOSED_WORDS[why]);
    }
    for (const words of [...Object.values(SPOT_CLOSED_WORDS), SPOT_MOVES_ONLY_WORDS]) {
      expect(words).toMatch(/spot/i);
      expect(words).not.toMatch(
        /safe|skateable|good to go|all clear|wrong|mistake|fault|sorry|!|\bice\b|D\d|§/i,
      );
    }
  });

  it('a crossing is a crossing, and has no shape to stay put', () => {
    for (const why of RESHAPE_CLOSED) {
      const words = closedWords(why, { type: 'ridge_crossing' });
      expect(words).toMatch(/crossing/);
      expect(words).not.toMatch(/shape|safe|heal|there’s still/i);
    }
  });

  it('a ridge held by what was said of its crossing says it was the crossing', () => {
    const held = { type: 'pressure_ridge', onCrossing: true } as const;
    expect(closedWords('answered', held)).toBe(
      'Someone else has answered on the crossing you marked on this one, so neither can be moved now.',
    );
    expect(closedWords('moderated', held)).toMatch(/looked at the crossing you marked/);
    // Any other reason is the ridge's own.
    expect(closedWords('time', held)).toBe(RESHAPE_CLOSED_WORDS.time);
  });

  it('knows a no about the hazard from any other', () => {
    expect(reshapeEnded({ data: { code: 'reshape_closed', message: 'No' } })).toBe(true);
    expect(reshapeEnded({ data: { code: 'reshape_overtaken', message: 'No' } })).toBe(true);
    for (const other of [
      { data: { code: 'rate_limited' } },
      { data: 'That’s off the lake' },
      new Error('offline'),
      null,
      undefined,
    ])
      expect(reshapeEnded(other)).toBe(false);
  });
});

describe('what other skaters are told of a move', () => {
  const ago = (ms: number) => `at ${ms}`;
  const other = { own: false, accident: false };

  it('that it moved, by whom and when, and a redraw in place by its own name', () => {
    expect(movedLine({}, other, ago)).toBeNull();
    expect(movedLine({ movedAt: 5, redrawnAt: 5 }, other, ago)).toBe(
      'Moved by the person who reported it, at 5',
    );
    expect(movedLine({ redrawnAt: 7 }, other, ago)).toBe(
      'Redrawn by the person who reported it, at 7',
    );
    // A move is still the news after it was redrawn where it stands, at the time it was moved.
    expect(movedLine({ movedAt: 5, redrawnAt: 7 }, { ...other, own: true }, ago)).toBe(
      'Moved by you, at 5',
    );
    expect(movedLine({ movedAt: 5 }, { own: false, accident: true }, ago)).toBe(
      'Spot moved by the person who reported it, at 5',
    );
  });

  it('is never a word of seeing it, or of the ice', () => {
    for (const own of [true, false])
      for (const accident of [true, false])
        for (const at of [{ movedAt: 1 }, { redrawnAt: 1 }])
          expect(movedLine(at, { own, accident }, () => 'just now')).not.toMatch(
            /seen|saw|confirm|check|fresh|recent|still|ice|safe|D\d|§/i,
          );
  });
});

const ORIGIN: LatLng = { lat: 43.6, lng: -72.1 };
const at = (east: number, north: number): LatLng => ({
  lat: ORIGIN.lat + north / 111_195,
  lng: ORIGIN.lng + east / (111_195 * Math.cos((ORIGIN.lat * Math.PI) / 180)),
});
const pos = (east: number, north: number) => [at(east, north).lng, at(east, north).lat];
const line = (...points: [number, number][]): HazardShape => ({
  geometryKind: 'line',
  geometry: { type: 'LineString', coordinates: points.map(([e, n]) => pos(e, n)) },
});
const ridge = (shape: HazardShape, id = 'r'): CrossableHazard => ({
  id,
  type: 'pressure_ridge',
  shape: shape as CrossableHazard['shape'],
});

describe('a crossing whose ridge was redrawn', () => {
  it('goes to the nearest place on it, and nowhere if it went too far off', () => {
    const moved = ridge(line([0, 60], [400, 60]));
    const on = crossingOnto(at(200, 0), [moved])?.at as LatLng;
    expect(haversineMeters(on, at(200, 60))).toBeLessThan(0.5);
    expect(crossingOnto(at(200, 0), [ridge(line([0, 101], [400, 101]))])).toBeNull();
  });

  it('of a ridge drawn as several, is on whichever it stands nearest, and the first where they’re one', () => {
    const drawn = [ridge(line([0, 0], [1000, 0]), 'first'), ridge(line([0, 3], [1200, 3]), 'next')];
    expect(crossingOnto(at(1190, 0), drawn)?.id).toBe('next');
    expect(crossingOnto(at(500, 0), drawn)?.id).toBe('first');
    expect(crossingOnto(at(500, 0), [drawn[0], { ...drawn[0], id: 'twin' }] as never)?.id).toBe(
      'first',
    );
    expect(crossingOnto(at(1190, 0), drawn.slice(0, 1))).toBeNull();
  });

  it('never goes on something nobody crosses', () => {
    const shape = line([0, 0], [400, 0]) as never;
    expect(crossingOnto(at(200, 0), [{ id: 'w', type: 'open_water', shape }])).toBeNull();
  });

  it('is never put further off than reach, and always on the line', () => {
    const meters = fc.double({ min: -300, max: 300, noNaN: true });
    fc.assert(
      fc.property(fc.array(fc.tuple(meters, meters), { minLength: 2, maxLength: 6 }), (points) => {
        const drawn = ridge(line(...points));
        const mark = at(0, 0);
        const on = crossingOnto(mark, [drawn])?.at;
        if (on === undefined) return;
        expect(haversineMeters(mark, on)).toBeLessThanOrEqual(CROSSING_REACH_M);
        expect(onCrossable(on, [drawn], 0.5)).not.toBeNull();
      }),
    );
  });
});

describe('what a crossing does when its ridge is redrawn', () => {
  const type = 'pressure_ridge' as const;
  const mark = { ...at(200, 0), radiusMeters: 8 };
  /** Open water 1 km around, south of a shore this many meters up. */
  const waterBelow = (north: number) => ({
    type: 'Polygon' as const,
    coordinates: [
      [pos(-1000, -1000), pos(1000, -1000), pos(1000, north), pos(-1000, north), pos(-1000, -1000)],
    ],
  });

  it('stays, goes along, or comes off with the reason why', () => {
    const goes = (north: number, shore: number) =>
      crossingAfter(mark, { type, shape: line([0, north], [400, north]) }, waterBelow(shore));
    expect(goes(0, 500)).toEqual({ how: 'stays' });
    expect(goes(60, 500)).toMatchObject({ how: 'along', shape: { radiusMeters: 8 } });
    expect(goes(150, 500)).toEqual({ how: 'off', why: 'far' });
    expect(goes(60, 40)).toEqual({ how: 'off', why: 'ashore' });
    // A few steps up the bank it's still the water's: its middle comes to the shore, as any mark's does.
    const held = goes(60, 55);
    if (held.how !== 'along') throw new Error(held.how);
    const [lng, lat] = held.shape.geometry.coordinates as [number, number];
    expect(haversineMeters({ lat, lng }, at(200, 55))).toBeLessThan(1);
  });

  it('is never said to be on land before the lake’s outline is here', () => {
    const shape = line([0, 60], [400, 60]);
    expect(crossingAfter(mark, { type, shape }, null).how).toBe('along');
  });

  it('never ends up off its lake, or further than reach', () => {
    const meters = fc.double({ min: -200, max: 200, noNaN: true });
    fc.assert(
      fc.property(meters, meters, meters, (a, b, shore) => {
        const outline = waterBelow(shore);
        const goes = crossingAfter(mark, { type, shape: line([0, a], [400, b]) }, outline);
        if (goes.how !== 'along') return;
        expect(hazardOnWater(goes.shape, outline)).not.toBeNull();
      }),
    );
  });
});

describe('two drawings', () => {
  const spot = (east: number, radiusMeters: number): HazardShape => ({
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: pos(east, 0) },
    radiusMeters,
  });
  it('are one only when every position and size is', () => {
    expect(sameDrawing(spot(0, 10), spot(0, 10))).toBe(true);
    expect(sameDrawing(spot(0, 10), spot(1, 10))).toBe(false);
    expect(sameDrawing(spot(0, 10), spot(0, 11))).toBe(false);
    const drawn = line([0, 0], [9, 9]);
    expect(sameDrawing(drawn, { ...drawn, bufferMeters: 4 })).toBe(false);
    expect(sameDrawing(drawn, spot(0, 10))).toBe(false);
  });

  const ring = [pos(0, 0), pos(40, 0), pos(40, 30), pos(0, 0)];
  const area = (coordinates: number[][][]): HazardShape => ({
    geometryKind: 'polygon',
    geometry: { type: 'Polygon', coordinates },
    bufferMeters: 4,
  });
  const both: HazardShape = {
    ...area([]),
    geometry: {
      type: 'MultiPolygon',
      coordinates: [[ring], [ring.map(([x = 0, y = 0]) => [x + 1, y])]],
    },
  };
  const drawings = [spot(0, 10), line([0, 0], [90, 20], [160, -40]), area([ring, ring]), both];

  it('one carried goes where it’s put, and is the same drawing there (property)', () => {
    const meters = fc.double({ min: -5000, max: 5000, noNaN: true });
    fc.assert(
      fc.property(fc.constantFrom(...drawings), meters, meters, (was, east, north) => {
        const now = carriedTo(was, at(east, north));
        expect(haversineMeters(middleOfDrawing(now), at(east, north))).toBeLessThan(1);
        expect(onlyCarried(was, now)).toBe(true);
        expect(onlyCarried(now, was)).toBe(true);
      }),
    );
  });

  it('one redrawn, resized or made something else isn’t only carried', () => {
    const [mark, drawn] = [spot(0, 10), line([0, 0], [90, 20], [160, -40])];
    const others: [HazardShape, HazardShape][] = [
      [mark, spot(50, 11)],
      [drawn, { ...drawn, bufferMeters: 9 }],
      [drawn, line([0, 0], [90, 20])],
      [drawn, line([0, 0], [90, 22], [160, -40])],
      [drawn, { ...drawn, geometryKind: 'polygon' }],
      [area([ring]), { ...area([ring]), geometry: both.geometry }],
      [drawn, line()],
      [mark, drawn],
    ];
    for (const [was, now] of others) {
      expect(onlyCarried(was, now)).toBe(false);
      expect(onlyCarried(now, was)).toBe(false);
    }
  });

  it('one carried anywhere has moved, whatever it is, and one left alone hasn’t (property)', () => {
    const meters = fc.double({ min: -5000, max: 5000, noNaN: true });
    fc.assert(
      fc.property(fc.constantFrom(...drawings), meters, meters, (was, east, north) => {
        const { lat, lng } = middleOfDrawing(was);
        const to = {
          lat: lat + at(0, north).lat - at(0, 0).lat,
          lng: lng + at(east, 0).lng - at(0, 0).lng,
        };
        const far = haversineMeters(middleOfDrawing(was), to);
        fc.pre(Math.abs(far - 0.5) > 0.1);
        expect(movedPlace(was, carriedTo(was, to))).toBe(far > 0.5);
        expect(movedPlace(was, was)).toBe(false);
      }),
    );
  });

  it('one made bigger, smaller or wider where it stands is redrawn, whatever it is', () => {
    const resized: [HazardShape, HazardShape][] = [
      [spot(0, 10), spot(0, 90)],
      [line([0, 0], [90, 0]), { ...line([0, 0], [90, 0]), bufferMeters: 40 }],
      // Carried on another 400 m past its end, and then with a corner put in it.
      [line([0, 0], [100, 0]), line([0, 0], [100, 0], [500, 0])],
      [
        { ...line([0, 0], [50, 0], [100, 0]), bufferMeters: 12 },
        { ...line([0, 0], [50, 20], [100, 0]), bufferMeters: 12 },
      ],
      // Where the corners bunch counts for no more than the length they're on.
      [line([0, 0], [300, 0]), line([0, 0], [300, 0], [300, 20], [310, 40], [320, 60])],
      [area([ring]), area([[pos(0, 0), pos(400, 0), pos(400, 300), pos(0, 0)]])],
    ];
    for (const [was, now] of resized) {
      expect(movedPlace(was, now)).toBe(false);
      expect(movedPlace(now, was)).toBe(false);
    }
  });

  it('one drawn again on other ice has moved, and so has a spot, resized or not', () => {
    const elsewhere: [HazardShape, HazardShape][] = [
      [spot(0, 10), spot(60, 90)],
      [spot(0, 10), spot(2, 11)],
      [line([0, 0], [100, 0]), line([0, 300], [100, 310], [200, 320])],
      [line([0, 0], [100, 0]), area([[pos(900, 0), pos(950, 0), pos(950, 40), pos(900, 0)]])],
      [spot(0, 10), line([500, 0], [600, 0])],
      // Swung round one end of it, and an area turned over one corner: half their corners are where they were.
      [line([0, 0], [200, 0]), line([0, 0], [-200, 0])],
      [
        area([[pos(0, 0), pos(300, 0), pos(300, 300), pos(0, 0)]]),
        area([[pos(0, 0), pos(-300, 0), pos(-300, -300), pos(0, 0)]]),
      ],
    ];
    for (const [was, now] of elsewhere) {
      expect(movedPlace(was, now)).toBe(true);
      expect(movedPlace(now, was)).toBe(true);
    }
  });

  it('a stretch of shore that only comes out further, or not as far, hasn’t moved (property)', () => {
    const lake = {
      type: 'Polygon' as const,
      coordinates: [[pos(0, 0), pos(900, 0), pos(900, 900), pos(400, 780), pos(0, 900), pos(0, 0)]],
    };
    // Each depth is drawn once: drawing is nearly all this costs, and two hundred of them for the
    // fifty-six depths there are ran past the time limit on a slow machine.
    const drawn = new Map<number, HazardShape | null>();
    const stretch = (halfWidthMeters: number): HazardShape | null => {
      const already = drawn.get(halfWidthMeters);
      if (already !== undefined) return already;
      const band = deriveShoreBand(lake, at(700, 0), at(300, 810), { halfWidthMeters });
      const shape = band.ok
        ? area([
            [...band.band.vertices, band.band.vertices[0] as LatLng].map((p) => [p.lng, p.lat]),
          ])
        : null;
      drawn.set(halfWidthMeters, shape);
      return shape;
    };
    const depth = fc.integer({ min: 5, max: 60 });
    fc.assert(
      fc.property(depth, depth, (from, to) => {
        const [was, now] = [stretch(from), stretch(to)];
        fc.pre(was !== null && now !== null);
        expect(movedPlace(was as HazardShape, now as HazardShape)).toBe(false);
      }),
    );
  });
});
