import {
  carried,
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_TYPES,
  type HazardType,
  haversineMeters,
  type LatLng,
  offersShoreBand,
} from '@skating/core';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';

import type { HazardDraft } from '@/stores/hazardDraftStore';

import {
  besidePoint,
  besidePointOver,
  canClose,
  canRedo,
  canUndo,
  clearOfHandles,
  closeArea,
  drewSomething,
  farFrom,
  type Handle,
  moveHandle,
  NO_HISTORY,
  previewHandle,
  pulledEdge,
  redo,
  remember,
  removePoint,
  resizeSpot,
  SPOT_RADIUS_RANGE_M,
  sidesOf,
  undo,
} from './drawingEdit';
import {
  adjustLine,
  applyMapClick,
  chooseDrawKind,
  chooseType,
  clearType,
  drawnPoints,
  flipShore,
  resize,
  shapeOf,
  startDraft,
  stopPlacing,
} from './hazardFlowModel';

const at = (lat: number, lng: number): LatLng => ({ lat, lng });
/** A square lake, about 2 km on a side. */
const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.16, 43.62],
      [-72.14, 43.62],
      [-72.14, 43.64],
      [-72.16, 43.64],
      [-72.16, 43.62],
    ],
  ],
};
const fresh = startDraft('mascoma', false);
const tapped = (draft: HazardDraft, points: LatLng[]) =>
  points.reduce((d, p) => applyMapClick(d, p, LAKE), draft);
const [A, B, C, D] = [
  at(43.63, -72.155),
  at(43.635, -72.15),
  at(43.63, -72.145),
  at(43.625, -72.15),
];
const spot = tapped(chooseType(fresh, 'thin_ice'), [A]);
const line = stopPlacing(tapped(chooseType(fresh, 'pressure_ridge'), [A, B, C]));
const area = stopPlacing(
  tapped(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'area'), [A, B, C, D]),
);
const shore = tapped(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'shore'), [
  at(43.62, -72.155),
  at(43.62, -72.15),
]);
const point = (index: number): Handle => ({ role: 'point', index });

describe('moving a handle', () => {
  it('moves the one point it’s on, and nothing else', () => {
    const to = at(43.632, -72.148);
    expect(drawnPoints(moveHandle(line, point(1), to, LAKE) as HazardDraft)).toEqual([A, to, C]);
    expect(drawnPoints(moveHandle(area, point(3), to, LAKE) as HazardDraft)).toEqual([A, B, C, to]);
    expect(moveHandle(spot, point(0), to, LAKE)?.shape).toMatchObject({ coord: to });
  });

  it('a spot off the lake isn’t taken, and one a step up the bank comes to the shore', () => {
    expect(moveHandle(spot, point(0), at(43.63, -72.17), LAKE)).toBeNull();
    const bank = moveHandle(spot, point(0), at(43.63, -72.16001), LAKE);
    expect(drawnPoints(bank as HazardDraft)[0]?.lng).toBeCloseTo(-72.16, 6);
    // With no outline yet it's taken where it is: the server has one.
    expect(moveHandle(spot, point(0), at(43.7, -72.17), null)).not.toBeNull();
  });

  it('an end of a stretch of shore slides along the shore, and the stretch with it', () => {
    const longer = moveHandle(shore, point(1), at(43.6204, -72.145), LAKE) as HazardDraft;
    expect(drawnPoints(longer)[1]).toEqual({ lat: 43.62, lng: expect.closeTo(-72.145, 9) });
    expect(longer.shore?.arcLengthMeters).toBeGreaterThan(
      (shore.shore?.arcLengthMeters as number) * 1.9,
    );
    // Out in the middle is no part of the shore, and both ends in one place is no stretch of it.
    expect(moveHandle(shore, point(1), at(43.63, -72.15), LAKE)).toBeNull();
    const none = moveHandle(shore, point(1), at(43.62, -72.155), LAKE) as HazardDraft;
    expect(none.shore?.refusal).toBe('degenerate_arc');
    expect(shapeOf(none)).toBeNull();
    // Held, it follows the pointer; the band is worked out when it's let go.
    const held = previewHandle(shore, point(0), at(43.63, -72.15), at(43.62, -72.155));
    expect(held.shore?.taps[0]).toEqual(at(43.63, -72.15));
    expect(held.shape).toBe(shore.shape);
    const slid = previewHandle(shore, { role: 'whole' }, at(43.62, -72.15), at(43.62, -72.155));
    expect(slid.shore?.taps[1]?.lng).toBeCloseTo(-72.145, 9);
  });

  it('a side’s middle becomes a point when it’s taken hold of, an area’s last side too', () => {
    const to = at(43.633, -72.1535);
    expect(sidesOf(line).map((s) => s.index)).toEqual([0, 1]);
    expect(sidesOf(area).map((s) => s.index)).toEqual([0, 1, 2, 3]);
    expect(sidesOf(spot)).toEqual([]);
    expect(sidesOf(shore)).toEqual([]);
    const added = moveHandle(line, { role: 'between', index: 0 }, to, LAKE) as HazardDraft;
    expect(drawnPoints(added)).toEqual([A, to, B, C]);
    const out = at(43.626, -72.154);
    const last = moveHandle(area, { role: 'between', index: 3 }, out, LAKE) as HazardDraft;
    expect(drawnPoints(last)).toEqual([A, B, C, D, out]);
    expect(shapeOf(last)).not.toBeNull();
  });

  it('a hazard with every point it can hold offers no more', () => {
    const many = Array.from({ length: 499 }, (_, i) => at(43.62 + i * 1e-5, -72.15));
    const full = {
      ...line,
      shape: { geometryKind: 'line' as const, vertices: many, bufferMeters: 8 },
    };
    expect(sidesOf(full)).toEqual([]);
  });

  it('has nothing to move before there’s anything drawn', () => {
    expect(moveHandle(fresh, point(0), A, LAKE)).toBeNull();
    expect(moveHandle(spot, { role: 'size' }, A, LAKE)).toBeNull();
    expect(previewHandle(fresh, point(0), A, A)).toBe(fresh);
  });
});

describe('property: a drawing moved whole keeps its shape', () => {
  const near = fc.record({
    lat: fc.double({ min: 43, max: 45, noNaN: true }),
    lng: fc.double({ min: -73, max: -71, noNaN: true }),
  });
  it('every point stays as far from every other on the ground', () => {
    fc.assert(
      fc.property(
        near,
        fc.array(
          fc.tuple(
            fc.double({ min: -0.01, max: 0.01, noNaN: true }),
            fc.double({ min: -0.01, max: 0.01, noNaN: true }),
          ),
          { minLength: 2, maxLength: 6 },
        ),
        fc.double({ min: -0.2, max: 0.2, noNaN: true }),
        fc.double({ min: -0.2, max: 0.2, noNaN: true }),
        (from, offsets, up, over) => {
          const points = offsets.map(([a, b]) => at(from.lat + a, from.lng + b));
          const moved = carried(points, from, at(from.lat + up, from.lng + over));
          for (let i = 1; i < points.length; i++) {
            const was = haversineMeters(points[0] as LatLng, points[i] as LatLng);
            const is = haversineMeters(moved[0] as LatLng, moved[i] as LatLng);
            expect(Math.abs(is - was)).toBeLessThanOrEqual(was * 0.001 + 0.01);
          }
        },
      ),
    );
  });
});

describe('a spot’s size', () => {
  it('is what it’s pulled to, within the steps’ own ends', () => {
    expect(resizeSpot(spot, 42).shape).toMatchObject({ radiusMeters: 42 });
    expect(resizeSpot(spot, 0).shape).toMatchObject({ radiusMeters: SPOT_RADIUS_RANGE_M.min });
    expect(resizeSpot(spot, 9_999).shape).toMatchObject({ radiusMeters: SPOT_RADIUS_RANGE_M.max });
    expect(resizeSpot(line, 42)).toBe(line);
    // And the steps carry on from there.
    expect(resize(resizeSpot(spot, 42), 1, LAKE).shape).toMatchObject({ radiusMeters: 50 });
  });
});

describe('a spot’s edge, pulled by its handle', () => {
  const px = fc.double({ min: 0, max: 500, noNaN: true });
  const spotEdge = fc
    .tuple(px, px)
    .map(([a, b]) => ({ edge: Math.min(a, b), stood: Math.max(a, b, 1) }));

  it('property: in is never bigger, out never smaller, and let go where it stood is the same', () => {
    fc.assert(
      fc.property(spotEdge, px, ({ edge, stood }, pulled) => {
        expect(pulledEdge(edge, stood, stood)).toBeCloseTo(edge, 6);
        const now = pulledEdge(edge, stood, pulled);
        if (pulled <= stood) expect(now).toBeLessThanOrEqual(edge + 1e-9);
        else expect(now).toBeGreaterThanOrEqual(edge);
      }),
    );
  });

  it('property: further out is never smaller, and an edge under its handle goes where it’s put', () => {
    fc.assert(
      fc.property(spotEdge, px, px, ({ edge, stood }, a, b) => {
        const [near, far] = [Math.min(a, b), Math.max(a, b)];
        expect(pulledEdge(edge, stood, near)).toBeLessThanOrEqual(
          pulledEdge(edge, stood, far) + 1e-9,
        );
        expect(pulledEdge(stood, stood, a)).toBeCloseTo(a, 6);
      }),
    );
  });
});

describe('taking a point out', () => {
  it('leaves the rest, and goes back to drawing when too few are left', () => {
    expect(drawnPoints(removePoint(line, 1))).toEqual([A, C]);
    expect(removePoint(line, 1).placing).toBe(false);
    const one = removePoint(removePoint(line, 1), 1);
    expect(one).toMatchObject({ placing: true, shape: { vertices: [A] } });
    expect(removePoint(area, 0)).toMatchObject({ placing: false, ringOpen: false });
    const two = removePoint(removePoint(area, 0), 0);
    expect(two).toMatchObject({ placing: true, ringOpen: true });
    expect(drawnPoints(applyMapClick(two, A, LAKE))).toEqual([C, D, A]);
    expect(removePoint(line, 9)).toBe(line);
    expect(removePoint(spot, 0)).toBe(spot);
  });
});

describe('closing an area', () => {
  it('takes three corners and somebody closing it', () => {
    const open = tapped(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'area'), [A, B]);
    expect(canClose(open)).toBe(false);
    expect(closeArea(open)).toBe(open);
    const three = applyMapClick(open, C, LAKE);
    expect(canClose(three)).toBe(true);
    expect(closeArea(three)).toMatchObject({ ringOpen: false, placing: false, step: 'details' });
    expect(canClose(line)).toBe(false);
  });
});

describe('what the handles are for', () => {
  it('is said once there’s something to take hold of', () => {
    expect(adjustLine(fresh)).toBeNull();
    expect(adjustLine(spot)).toMatch(/its edge to change its size/);
    expect(adjustLine(line)).toMatch(/^Drag a point/);
    expect(adjustLine(shore)).toBe('Drag either end to move it.');
    expect(adjustLine(chooseDrawKind(line, 'line'))).toBeNull();
    const one = tapped(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'shore'), [at(43.62, -72.15)]);
    expect(adjustLine({ ...one, placing: false })).toBeNull();
  });
});

// ── Steps back and forward ────────────────────────────────────────────────────────────────────

/** Anything a hand can do to a drawing, by a number from 0 to 1 for where. */
type Act = [what: number, u: number, v: number];
const onLake = (u: number, v: number) => at(43.6201 + u * 0.0198, -72.1599 + v * 0.0198);

function act(draft: HazardDraft, [what, u, v]: Act): HazardDraft {
  const points = drawnPoints(draft);
  const index = Math.min(points.length - 1, Math.floor(u * points.length));
  const to = onLake(u, v);
  switch (what) {
    case 0:
    case 1:
      return applyMapClick(draft, to, LAKE);
    case 2:
      return points.length === 0 ? draft : (moveHandle(draft, point(index), to, LAKE) ?? draft);
    case 3:
      return removePoint(draft, index);
    case 4:
      return stopPlacing(draft);
    case 5:
      return resize(draft, u > 0.5 ? 1 : -1, LAKE);
    case 6:
      return chooseDrawKind(
        draft,
        (['spot', 'line', 'area', 'shore'] as const)[Math.floor(u * 3.99)] ?? 'spot',
      );
    case 7:
      return flipShore(draft, LAKE);
    case 8: {
      const side = sidesOf(draft)[0];
      return side === undefined
        ? draft
        : (moveHandle(draft, { role: 'between', index: side.index }, to, LAKE) ?? draft);
    }
    default:
      return closeArea(draft);
  }
}
const drawn = ({ drawKind, shape, shore: ends, ringOpen }: HazardDraft) => ({
  drawKind,
  shape,
  shore: ends,
  ringOpen: ringOpen === true,
});

describe('property: undo and redo', () => {
  const acts = fc.array(
    fc.tuple(
      fc.integer({ min: 0, max: 9 }),
      fc.double({ min: 0, max: 0.999, noNaN: true }),
      fc.double({ min: 0, max: 0.999, noNaN: true }),
    ),
    { maxLength: 14 },
  );
  it('undo takes back one act at a time to the start, and redo brings every one of them again', () => {
    fc.assert(
      fc.property(fc.constantFrom<HazardType>('thin_ice', 'pressure_ridge'), acts, (type, all) => {
        let draft = chooseType(fresh, type);
        let history = NO_HISTORY;
        const states = [drawn(draft)];
        for (const each of all) {
          const next = act(draft, each);
          if (drewSomething(draft, next)) {
            history = remember(history, draft);
            states.push(drawn(next));
          }
          draft = next;
        }
        const listens = () => {
          // Never a drawing that's unfinished with the map deaf to the rest of it.
          if (
            shapeOf(draft) === null &&
            draft.shore?.refusal == null &&
            drawnPoints(draft).length < 2
          )
            expect(draft.placing).toBe(true);
        };
        for (let i = states.length - 2; i >= 0; i--) {
          expect(canUndo(history, draft)).toBe(true);
          ({ history, draft } = undo(history, draft));
          expect(drawn(draft)).toEqual(states[i]);
          listens();
        }
        for (let i = 1; i < states.length; i++) {
          expect(canRedo(history)).toBe(true);
          ({ history, draft } = redo(history, draft));
          expect(drawn(draft)).toEqual(states[i]);
        }
        expect(canRedo(history)).toBe(false);
        expect(redo(history, draft)).toEqual({ history, draft });
      }),
      { numRuns: 200 },
    );
  });

  it('a drawing come back to has its last point to take back, and it can be put back', () => {
    const half = tapped(chooseType(fresh, 'pressure_ridge'), [A, B]);
    expect(canUndo(NO_HISTORY, half)).toBe(true);
    const back = undo(NO_HISTORY, half);
    expect(drawnPoints(back.draft)).toEqual([A]);
    expect(drawnPoints(redo(back.history, back.draft).draft)).toEqual([A, B]);
    // One that's finished, or a spot, has nothing to step back to.
    for (const done of [line, spot, area, shore, fresh]) {
      expect(canUndo(NO_HISTORY, done)).toBe(false);
      expect(undo(NO_HISTORY, done)).toEqual({ history: NO_HISTORY, draft: done });
    }
  });

  it('a new change after a step back is the way on from there', () => {
    const history = remember(NO_HISTORY, spot);
    const back = undo(history, resizeSpot(spot, 42));
    expect(canRedo(back.history)).toBe(true);
    expect(canRedo(remember(back.history, back.draft))).toBe(false);
    // And only so many are held.
    let long = NO_HISTORY;
    for (let i = 0; i < 150; i++) long = remember(long, spot);
    expect(long.past).toHaveLength(100);
  });
});

describe('a step back past another kind', () => {
  const from: HazardType = 'wet_crack';
  const wide = (draft: HazardDraft) =>
    draft.shape?.geometryKind === 'line' ? draft.shape.bufferMeters : null;

  it('is drawn as wide as the kind it is now, there and back', () => {
    const one = tapped(chooseType(fresh, from), [A]);
    const history = remember(NO_HISTORY, one);
    const two = chooseType(clearType(tapped(one, [B])), 'pressure_ridge');
    expect(wide(two)).toBe(HAZARD_DEFAULT_BUFFER_M.pressure_ridge);
    const back = undo(history, two);
    expect(drawnPoints(back.draft)).toEqual([A]);
    expect(back.draft.hazardType).toBe('pressure_ridge');
    expect(wide(back.draft)).toBe(HAZARD_DEFAULT_BUFFER_M.pressure_ridge);
    const crack = chooseType(clearType(back.draft), from);
    const on = redo(back.history, crack);
    expect(drawnPoints(on.draft)).toEqual([A, B]);
    expect(wide(on.draft)).toBe(HAZARD_DEFAULT_BUFFER_M[from]);
    // While another's being picked, it's still the last one's.
    expect(wide(undo(history, clearType(two)).draft)).toBe(HAZARD_DEFAULT_BUFFER_M.pressure_ridge);
  });

  it('keeps a width somebody set', () => {
    const wider = resize(tapped(chooseType(fresh, from), [A, B]), 1, LAKE);
    const history = remember(NO_HISTORY, wider);
    const three = chooseType(tapped(wider, [C]), 'pressure_ridge');
    expect(wide(undo(history, three).draft)).toBe(wide(wider));
  });
});

describe('a stretch of shore and the kind it is', () => {
  it('no step, back or forward, leaves another kind in the shape of a shoreline (property)', () => {
    const step = fc.oneof(
      fc.constantFrom(...HAZARD_TYPES).map((type) => ({ type })),
      fc.constantFrom('undo' as const, 'redo' as const),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        let now = shore;
        let history = NO_HISTORY;
        for (const each of steps) {
          if (each === 'undo') ({ history, draft: now } = undo(history, now));
          else if (each === 'redo') ({ history, draft: now } = redo(history, now));
          else {
            const picking = clearType(now);
            const next = chooseType(picking, each.type);
            if (now.drawKind === 'shore' && next.drawKind !== 'shore')
              history = remember(history, picking);
            now = next;
          }
          const along = now.hazardType !== null && offersShoreBand(now.hazardType);
          if (along) expect(now.shape).toEqual(shore.shape);
          else expect(drawnPoints(now)).toEqual([]);
          expect(now.drawKind === 'shore').toBe(along);
        }
      }),
    );
  });
});

describe('beside a point', () => {
  const MAP = { width: 390, height: 285 };
  const SIZE = { width: 150, height: 40 };
  const handleAt = ([x, y]: readonly [number, number]) => ({
    left: x - 22,
    top: y - 22,
    width: 44,
    height: 44,
  });
  const apart = (at: { left: number; top: number }, box: ReturnType<typeof handleAt>) =>
    at.left + SIZE.width <= box.left ||
    box.left + box.width <= at.left ||
    at.top + SIZE.height <= box.top ||
    box.top + box.height <= at.top;

  it('stands over it, and under it where there’s no room', () => {
    expect(besidePoint([195, 140], SIZE, 30, [], MAP)).toEqual({ left: 120, top: 70 });
    expect(besidePoint([195, 20], SIZE, 30, [], MAP)).toEqual({ left: 120, top: 50 });
    expect(besidePoint([195, 140], SIZE, 30, [handleAt([195, 80])], MAP)).toEqual({
      left: 120,
      top: 170,
    });
  });

  it('is whole on the map and over no other handle, wherever they are (property)', () => {
    const place = fc.tuple(fc.integer({ min: 0, max: 390 }), fc.integer({ min: 0, max: 285 }));
    fc.assert(
      fc.property(place, fc.array(place, { maxLength: 6 }), (point, others) => {
        const at = besidePoint(point, SIZE, 30, others.map(handleAt), MAP);
        expect(at.left).toBeGreaterThanOrEqual(0);
        expect(at.top).toBeGreaterThanOrEqual(0);
        expect(at.left + SIZE.width).toBeLessThanOrEqual(MAP.width);
        expect(at.top + SIZE.height).toBeLessThanOrEqual(MAP.height);
        // Six fingers' worth can leave nowhere clear; then it covers as little as it can.
        const free = [];
        for (let left = 0; left <= 240; left += 8)
          for (let top = 0; top <= 245; top += 8)
            if ([point, ...others].every((p) => apart({ left, top }, handleAt(p)))) free.push(left);
        fc.pre(free.length > 200);
        for (const other of others) expect(apart(at, handleAt(other))).toBe(true);
      }),
    );
  });

  it('near an edge with handles about, it’s as near its point as there’s room for', () => {
    // A corner in the map's own corner, its two sides' handles by it and one of the map's buttons.
    const taken = [handleAt([330, 250]), handleAt([375, 190])];
    const at = besidePoint([370, 262], SIZE, 30, taken, MAP);
    for (const box of taken) expect(apart(at, box)).toBe(true);
    const past = (from: number, size: number, to: number) =>
      Math.max(from - to, 0, to - from - size);
    const off = (box: { left: number; top: number }) =>
      Math.hypot(past(box.left, SIZE.width, 370), past(box.top, SIZE.height, 262));
    for (let left = 0; left <= 240; left += 8)
      for (let top = 0; top <= 245; top += 8)
        if ([handleAt([370, 262]), ...taken].every((box) => apart({ left, top }, box)))
          expect(off(at)).toBeLessThanOrEqual(off({ left, top }) + 0.001);
  });

  it('has the place of one thing that can wait, only when it would be out of reach else', () => {
    // A flat line in the top corner, its first point chosen: the handle for the whole of it is right under.
    const point = [15, 30] as const;
    const whole = handleAt([57, 70]);
    const far = (at: { left: number; top: number }) => farFrom(point, { ...at, ...SIZE });
    const sides = [handleAt([57, 30]), handleAt([99, 30])];
    expect(far(besidePoint(point, SIZE, 30, [...sides, whole], MAP))).toBeGreaterThan(45);
    const at = besidePointOver(point, SIZE, 30, sides, whole, MAP);
    expect(at.over).toBe(true);
    expect(far(at)).toBeLessThanOrEqual(30);
    // With room above it, or nothing to give way, it's where it was.
    const low = besidePointOver([195, 140], SIZE, 30, sides, handleAt([195, 180]), MAP);
    expect(low).toEqual({ left: 120, top: 70, over: false });
    expect(besidePointOver(point, SIZE, 30, sides, null, MAP).over).toBe(false);
  });

  it('with nowhere clear it’s still on the map', () => {
    const wall = [{ left: 0, top: 0, width: 390, height: 285 }];
    const at = besidePoint([380, 280], SIZE, 30, wall, MAP);
    expect(at.left + SIZE.width).toBeLessThanOrEqual(MAP.width);
    expect(at.top + SIZE.height).toBeLessThanOrEqual(MAP.height);
  });
});

describe('the handle that moves the whole drawing', () => {
  const ROOM = { left: 44, right: 346, top: 44, bottom: 210 };
  const SPAN = 44;
  const over = ([x, y]: readonly number[], [a, b]: readonly [number, number]) =>
    Math.abs((x ?? 0) - a) < SPAN && Math.abs((y ?? 0) - b) < SPAN;

  it('stands under the drawing where nothing else is', () => {
    expect(clearOfHandles([195, 150], SPAN, [[195, 100]], ROOM)).toEqual([195, 150]);
  });

  it('goes beside the points of a tall shape on the map’s foot, not over the lowest', () => {
    // Its lowest point is on the foot, so the place under it is the place it's in.
    const at = clearOfHandles(
      [195, 210],
      SPAN,
      [
        [195, 205],
        [195, 60],
      ],
      ROOM,
    );
    expect(over(at, [195, 205])).toBe(false);
    expect(Math.hypot(at[0] - 195, at[1] - 210)).toBeLessThan(2 * SPAN);
  });

  it('is on the map and over no other handle wherever there’s room in reach (property)', () => {
    const place = fc.tuple(fc.integer({ min: 0, max: 390 }), fc.integer({ min: 0, max: 285 }));
    const under = fc.tuple(fc.integer({ min: 44, max: 346 }), fc.integer({ min: 44, max: 210 }));
    fc.assert(
      fc.property(under, fc.array(place, { maxLength: 4 }), (want, handles) => {
        const at = clearOfHandles(want, SPAN, handles, ROOM);
        expect(at[0]).toBeGreaterThanOrEqual(ROOM.left);
        expect(at[0]).toBeLessThanOrEqual(ROOM.right);
        expect(at[1]).toBeGreaterThanOrEqual(ROOM.top);
        expect(at[1]).toBeLessThanOrEqual(ROOM.bottom);
        // Four can't fill the map, so there's always somewhere, and it's in reach of the drawing.
        for (const handle of handles) expect(over(at, handle)).toBe(false);
        expect(Math.hypot(at[0] - want[0], at[1] - want[1])).toBeLessThanOrEqual(5 * SPAN);
      }),
    );
  });

  it('doesn’t jump for a hair’s breadth', () => {
    // What a point's place and a span come to on a map that's moving: (y + 44) - y.
    expect(clearOfHandles([195, 143.99999999999997], SPAN, [[195, 100]], ROOM)).toEqual([
      195, 143.99999999999997,
    ]);
  });

  it('keeps off the map’s own buttons where it can, and off the points first', () => {
    const buttons = { left: 330, top: 60, width: 56, height: 100 };
    const [x, y] = clearOfHandles([340, 100], SPAN, [[340, 60]], ROOM, [buttons]);
    expect(x + SPAN / 2 <= buttons.left || y - SPAN / 2 >= 160).toBe(true);
    expect(over([x, y], [340, 60])).toBe(false);
    const everywhere = { left: 0, top: 0, width: 390, height: 300 };
    const at = clearOfHandles([195, 100], SPAN, [[195, 90]], ROOM, [everywhere]);
    expect(over(at, [195, 90])).toBe(false);
  });

  it('with nowhere clear in reach, stays where it would like to be', () => {
    const wall = Array.from({ length: 200 }, (_, i) => [(i % 20) * 20, Math.floor(i / 20) * 30]);
    expect(clearOfHandles([195, 150], SPAN, wall as [number, number][], ROOM)).toEqual([195, 150]);
  });
});
