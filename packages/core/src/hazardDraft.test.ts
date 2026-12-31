import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LatLng } from './geometry';
import {
  applyDraftMapClick,
  draftForType,
  draftPlacementCount,
  draftToShape,
  draftVertices,
  HAZARD_BUFFER_STEPS_M,
  HAZARD_RADIUS_STEPS_M,
  type HazardDraft,
  isDraftSubmittable,
  pointDraftForType,
  resizeDraft,
  retypeDraft,
  stepSize,
  switchDraftKind,
  undoDraftPlacement,
} from './hazardDraft';
import {
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_DEFAULT_GEOMETRY_KIND,
  HAZARD_DEFAULT_RADIUS_M,
  isValidHazardShape,
} from './hazardGeometry';
import { HAZARD_TYPES, type HazardType } from './types';

const A: LatLng = { lat: 44.4759, lng: -73.2121 };
const B: LatLng = { lat: 44.481, lng: -73.208 };
const C: LatLng = { lat: 44.486, lng: -73.204 };

const arbCoord: fc.Arbitrary<LatLng> = fc.record({
  lat: fc.double({ min: 44.4, max: 44.55, noNaN: true }),
  lng: fc.double({ min: -73.3, max: -73.1, noNaN: true }),
});
const arbType = fc.constantFrom(...HAZARD_TYPES);

describe('draftForType', () => {
  it('starts the genuinely linear types as a line and everything else as a circle (D51)', () => {
    for (const type of HAZARD_TYPES) {
      const draft = draftForType(type);
      expect(draft.geometryKind, type).toBe(
        HAZARD_DEFAULT_GEOMETRY_KIND[type] === 'line' ? 'line' : 'point_radius',
      );
    }
  });

  it('adopts the type’s own default size', () => {
    const ridge = draftForType('pressure_ridge');
    expect(ridge).toEqual({
      geometryKind: 'line',
      vertices: [],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.pressure_ridge,
    });
    const hole = draftForType('drilled_hole');
    expect(hole).toEqual({
      geometryKind: 'point_radius',
      coord: null,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.drilled_hole,
    });
  });

  // On the ice, "committable after two taps" outranks primitive purity: one GPS fix is one vertex,
  // and a one-vertex line isn't storable, so a ridge flagged from the ice starts as a circle and
  // upgrades only if the skater chooses to trace it.
  it('starts every type as a circle on the on-ice path, including the linear ones', () => {
    for (const type of HAZARD_TYPES) {
      const draft = pointDraftForType(type);
      expect(draft.geometryKind, type).toBe('point_radius');
      expect(isDraftSubmittable(applyDraftMapClick(draft, A)), type).toBe(true);
    }
  });

  // The point of the state machine: a freshly-picked type is a legal value that simply isn't
  // storable yet. Nothing may crash on it, and nothing may offer to post it.
  it('is never submittable before anything has been placed', () => {
    fc.assert(
      fc.property(arbType, (type) => {
        const draft = draftForType(type);
        expect(isDraftSubmittable(draft)).toBe(false);
        expect(draftToShape(draft)).toBeNull();
        expect(draftPlacementCount(draft)).toBe(0);
        expect(draftVertices(draft)).toEqual([]);
      }),
    );
  });
});

describe('applyDraftMapClick', () => {
  it('sets, then moves, a circle’s center', () => {
    const placed = applyDraftMapClick(draftForType('open_water'), A);
    expect(draftPlacementCount(placed)).toBe(1);
    const moved = applyDraftMapClick(placed, B);
    expect(moved).toMatchObject({ coord: B });
    expect(draftPlacementCount(moved)).toBe(1);
  });

  it('exposes the placed center as a vertex, so a lone circle click is still visible', () => {
    expect(draftVertices(applyDraftMapClick(draftForType('open_water'), A))).toEqual([A]);
  });

  it('appends vertices to a line in tap order', () => {
    let draft = draftForType('pressure_ridge');
    for (const coord of [A, B, C]) draft = applyDraftMapClick(draft, coord);
    expect(draftVertices(draft)).toEqual([A, B, C]);
  });

  it('keeps the tuned size across a placement', () => {
    const sized = resizeDraft(resizeDraft(draftForType('thin_ice'), 1), 1);
    const placed = applyDraftMapClick(sized, A);
    expect(placed).toMatchObject({
      radiusMeters: (sized as { radiusMeters: number }).radiusMeters,
    });
  });

  it('never mutates the draft it was given', () => {
    const draft = draftForType('pressure_ridge');
    const before = structuredClone(draft);
    applyDraftMapClick(draft, A);
    expect(draft).toEqual(before);
  });
});

describe('submittability', () => {
  // A circle is committable the instant it has a center — the two-tap guarantee the on-ice flow
  // depends on (a mitten-fumble that hits Done early must still produce a useful pin).
  it('accepts a circle as soon as it has a center', () => {
    expect(isDraftSubmittable(applyDraftMapClick(draftForType('open_water'), A))).toBe(true);
  });

  it('rejects a line until it has two distinct vertices', () => {
    let draft = draftForType('wet_crack');
    expect(isDraftSubmittable(draft)).toBe(false);
    draft = applyDraftMapClick(draft, A);
    expect(isDraftSubmittable(draft)).toBe(false);
    draft = applyDraftMapClick(draft, B);
    expect(isDraftSubmittable(draft)).toBe(true);
  });

  // Two taps in the same spot is exactly what a stationary GPS or a double-click produces, and it's
  // the degenerate input Turf's buffer throws on rather than returning empty.
  it('rejects a line whose vertices are all the same point', () => {
    let draft = draftForType('wet_crack');
    draft = applyDraftMapClick(draft, A);
    draft = applyDraftMapClick(draft, A);
    expect(isDraftSubmittable(draft)).toBe(false);
  });

  it('only ever produces shapes the storage validator accepts', () => {
    fc.assert(
      fc.property(arbType, fc.array(arbCoord, { maxLength: 6 }), (type, coords) => {
        let draft = draftForType(type);
        for (const coord of coords) draft = applyDraftMapClick(draft, coord);
        const shape = draftToShape(draft);
        if (shape !== null) expect(isValidHazardShape(shape)).toBe(true);
      }),
    );
  });

  it('carries the tuned size into the shape it produces', () => {
    const draft = resizeDraft(applyDraftMapClick(draftForType('open_water'), A), 1);
    expect(draftToShape(draft)).toMatchObject({
      geometryKind: 'point_radius',
      radiusMeters: (draft as { radiusMeters: number }).radiusMeters,
    });
    let line = draftForType('pressure_ridge');
    line = applyDraftMapClick(applyDraftMapClick(line, A), B);
    expect(draftToShape(resizeDraft(line, -1))).toMatchObject({
      geometryKind: 'line',
      bufferMeters:
        HAZARD_BUFFER_STEPS_M[
          HAZARD_BUFFER_STEPS_M.indexOf(
            HAZARD_DEFAULT_BUFFER_M.pressure_ridge as (typeof HAZARD_BUFFER_STEPS_M)[number],
          ) - 1
        ],
    });
  });
});

describe('undoDraftPlacement', () => {
  it('drops one vertex at a time and bottoms out empty', () => {
    let draft: HazardDraft = draftForType('pressure_ridge');
    draft = applyDraftMapClick(applyDraftMapClick(draft, A), B);
    draft = undoDraftPlacement(draft);
    expect(draftVertices(draft)).toEqual([A]);
    draft = undoDraftPlacement(draft);
    expect(draftVertices(draft)).toEqual([]);
    expect(undoDraftPlacement(draft)).toEqual(draft); // undoing nothing is a no-op, not a crash
  });

  it('clears a circle’s center without losing its size', () => {
    const draft = resizeDraft(applyDraftMapClick(draftForType('thin_ice'), A), 1);
    const undone = undoDraftPlacement(draft);
    expect(undone).toEqual({
      geometryKind: 'point_radius',
      coord: null,
      radiusMeters: (draft as { radiusMeters: number }).radiusMeters,
    });
  });

  it('undo after a click returns to the previous state', () => {
    fc.assert(
      fc.property(arbType, arbCoord, (type, coord) => {
        const draft = draftForType(type);
        expect(undoDraftPlacement(applyDraftMapClick(draft, coord))).toEqual(draft);
      }),
    );
  });
});

describe('switchDraftKind', () => {
  it('is a no-op when the primitive is unchanged', () => {
    const draft = applyDraftMapClick(draftForType('open_water'), A);
    expect(switchDraftKind(draft, 'point_radius', 'open_water')).toBe(draft);
  });

  it('seeds a line with the circle’s center — the spot you already knew', () => {
    const draft = applyDraftMapClick(draftForType('open_water'), A);
    expect(switchDraftKind(draft, 'line', 'open_water')).toEqual({
      geometryKind: 'line',
      vertices: [A],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.open_water,
    });
  });

  // The *first* vertex, not the last: it's where the person started describing the hazard, so it
  // survives undoing everything drawn after it.
  it('collapses a line to its first vertex', () => {
    let draft = draftForType('pressure_ridge');
    draft = applyDraftMapClick(applyDraftMapClick(draft, A), B);
    expect(switchDraftKind(draft, 'point_radius', 'pressure_ridge')).toEqual({
      geometryKind: 'point_radius',
      coord: A,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.pressure_ridge,
    });
  });

  it('leaves an unplaced draft unplaced in either direction', () => {
    expect(
      switchDraftKind(draftForType('pressure_ridge'), 'point_radius', 'pressure_ridge'),
    ).toEqual({
      geometryKind: 'point_radius',
      coord: null,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.pressure_ridge,
    });
    expect(switchDraftKind(draftForType('open_water'), 'line', 'open_water')).toEqual({
      geometryKind: 'line',
      vertices: [],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.open_water,
    });
  });

  it('always lands on the primitive it was asked for', () => {
    fc.assert(
      fc.property(
        arbType,
        fc.constantFrom('point_radius' as const, 'line' as const),
        fc.array(arbCoord, { maxLength: 4 }),
        (type, kind, coords) => {
          let draft = draftForType(type);
          for (const coord of coords) draft = applyDraftMapClick(draft, coord);
          expect(switchDraftKind(draft, kind, type).geometryKind).toBe(kind);
        },
      ),
    );
  });
});

describe('retypeDraft', () => {
  it('keeps the placement and adopts the new type’s size within one primitive', () => {
    const draft = applyDraftMapClick(draftForType('drilled_hole'), A);
    expect(retypeDraft(draft, 'thawed_rotten')).toEqual({
      geometryKind: 'point_radius',
      coord: A,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.thawed_rotten,
    });
  });

  it('a spot stays a spot when the new type is usually a line', () => {
    const draft = applyDraftMapClick(draftForType('open_water'), A);
    expect(retypeDraft(draft, 'pressure_ridge')).toEqual({
      geometryKind: 'point_radius',
      coord: A,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.pressure_ridge,
    });
  });

  it('one tap of a line is carried on with as the new type is drawn', () => {
    const draft = applyDraftMapClick(draftForType('pressure_ridge'), A);
    expect(retypeDraft(draft, 'drilled_hole')).toEqual({
      geometryKind: 'point_radius',
      coord: A,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.drilled_hole,
    });
    expect(retypeDraft(draftForType('pressure_ridge'), 'thin_ice')).toEqual(
      draftForType('thin_ice'),
    );
  });

  it('one tap of a line that stays one is as wide as the new type is, unless somebody said', () => {
    const tapped = applyDraftMapClick(draftForType('wet_crack'), A);
    const line = (bufferMeters: number) => ({ geometryKind: 'line', vertices: [A], bufferMeters });
    expect(retypeDraft(tapped, 'pressure_ridge', 'wet_crack')).toEqual(
      line(HAZARD_DEFAULT_BUFFER_M.pressure_ridge),
    );
    const wider = resizeDraft(tapped, 1);
    expect(retypeDraft(wider, 'pressure_ridge', 'wet_crack')).toEqual(wider);
    // The first corner of an area, as a kind that's usually a line.
    const corner: HazardDraft = {
      geometryKind: 'polygon',
      vertices: [A],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.wet_crack,
    };
    expect(retypeDraft(corner, 'pressure_ridge', 'wet_crack')).toEqual(
      line(HAZARD_DEFAULT_BUFFER_M.pressure_ridge),
    );
  });

  it('changes the buffer when re-typing between two linear types', () => {
    let draft = draftForType('wet_crack');
    draft = applyDraftMapClick(applyDraftMapClick(draft, A), B);
    expect(retypeDraft(draft, 'pressure_ridge')).toEqual({
      geometryKind: 'line',
      vertices: [A, B],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.pressure_ridge,
    });
  });

  it('keeps every shape for every pair of types, and a size somebody set (property)', () => {
    const drawn = fc.constantFrom<HazardDraft>(
      { geometryKind: 'point_radius', coord: A, radiusMeters: 0 },
      { geometryKind: 'line', vertices: [A, B], bufferMeters: 0 },
      { geometryKind: 'polygon', vertices: [A, B, { lat: A.lat, lng: B.lng }], bufferMeters: 0 },
    );
    const sized = (draft: HazardDraft, size: number): HazardDraft =>
      draft.geometryKind === 'point_radius'
        ? { ...draft, radiusMeters: size }
        : { ...draft, bufferMeters: size };
    const usual = (draft: HazardDraft, type: HazardType) =>
      (draft.geometryKind === 'point_radius' ? HAZARD_DEFAULT_RADIUS_M : HAZARD_DEFAULT_BUFFER_M)[
        type
      ];
    fc.assert(
      fc.property(drawn, arbType, arbType, fc.boolean(), (shape, from, to, tuned) => {
        const own = usual(shape, from);
        const draft = sized(shape, tuned ? own + 1 : own);
        const kept = retypeDraft(draft, to, from);
        expect(kept).toEqual(tuned ? draft : sized(shape, usual(shape, to)));
        // And back again, it's what it was.
        expect(retypeDraft(kept, from, to)).toEqual(
          tuned && own + 1 === usual(shape, to) ? sized(shape, own) : draft,
        );
      }),
    );
  });
});

describe('stepSize / resizeDraft', () => {
  it('walks the ladder in both directions', () => {
    expect(stepSize(25, HAZARD_RADIUS_STEPS_M, 1)).toBe(50);
    expect(stepSize(25, HAZARD_RADIUS_STEPS_M, -1)).toBe(10);
  });

  it('clamps at the ends rather than wrapping', () => {
    const [first] = HAZARD_RADIUS_STEPS_M;
    const last = HAZARD_RADIUS_STEPS_M[HAZARD_RADIUS_STEPS_M.length - 1] ?? first;
    expect(stepSize(first, HAZARD_RADIUS_STEPS_M, -1)).toBe(first);
    expect(stepSize(last, HAZARD_RADIUS_STEPS_M, 1)).toBe(last);
  });

  // Per-type defaults (5, 15, 20, 30, 60 m …) deliberately don't all sit on the ladder, so the
  // first press has to snap to the neighboring rung instead of jumping to an end or standing still.
  it('snaps an off-ladder default inward on the first press', () => {
    expect(stepSize(60, HAZARD_RADIUS_STEPS_M, 1)).toBe(100);
    expect(stepSize(60, HAZARD_RADIUS_STEPS_M, -1)).toBe(50);
    expect(stepSize(3, HAZARD_BUFFER_STEPS_M, 1)).toBe(4);
    expect(stepSize(3, HAZARD_BUFFER_STEPS_M, -1)).toBe(2);
  });

  it('always yields a positive size, so a resized draft never becomes unstorable', () => {
    fc.assert(
      fc.property(
        arbType,
        fc.array(fc.constantFrom(1 as const, -1 as const), { maxLength: 12 }),
        (type, presses) => {
          let draft = applyDraftMapClick(applyDraftMapClick(draftForType(type), A), B);
          for (const press of presses) draft = resizeDraft(draft, press);
          const size =
            draft.geometryKind === 'point_radius' ? draft.radiusMeters : draft.bufferMeters;
          expect(size).toBeGreaterThan(0);
          expect(isDraftSubmittable(draft)).toBe(true);
        },
      ),
    );
  });

  it('resizes the buffer on a line and the radius on a circle', () => {
    const line = resizeDraft(draftForType('pressure_ridge'), 1);
    expect(line).toMatchObject({ geometryKind: 'line' });
    expect((line as { bufferMeters: number }).bufferMeters).toBeGreaterThan(
      HAZARD_DEFAULT_BUFFER_M.pressure_ridge,
    );
    const circle = resizeDraft(draftForType('open_water'), 1);
    expect((circle as { radiusMeters: number }).radiusMeters).toBeGreaterThan(
      HAZARD_DEFAULT_RADIUS_M.open_water,
    );
  });

  it('returns the input unchanged for an empty ladder', () => {
    expect(stepSize(12, [], 1)).toBe(12);
    expect(stepSize(12, [], -1)).toBe(12);
  });
});

describe('polygon drafts (A05b)', () => {
  /** A polygon draft with `n` corners tapped, reached the only way one can be: by switching. */
  function polygonDraft(n: number, type: HazardType = 'thawed_rotten'): HazardDraft {
    let draft = switchDraftKind(draftForType(type), 'polygon', type);
    for (const coord of [A, B, C].slice(0, n)) draft = applyDraftMapClick(draft, coord);
    return draft;
  }

  it('is never a type’s default primitive — it is only ever opted into (D51/A05b Decision 5)', () => {
    for (const type of HAZARD_TYPES) {
      expect(HAZARD_DEFAULT_GEOMETRY_KIND[type]).not.toBe('polygon');
      expect(draftForType(type).geometryKind).not.toBe('polygon');
    }
  });

  it('needs three corners before it is postable', () => {
    expect(isDraftSubmittable(polygonDraft(2))).toBe(false);
    expect(isDraftSubmittable(polygonDraft(3))).toBe(true);
  });

  // A glove taps twice: three corners by the count, two on the ice.
  it('isn’t postable while a corner only repeats another', () => {
    let draft = polygonDraft(2);
    const last = draftVertices(draft)[1] as LatLng;
    draft = applyDraftMapClick(draft, last);
    expect(draftPlacementCount(draft)).toBe(3);
    expect(draftToShape(draft)).toBeNull();
  });

  it('takes taps and undoes them exactly as a line does', () => {
    const three = polygonDraft(3);
    expect(draftPlacementCount(three)).toBe(3);
    expect(draftVertices(three)).toEqual([A, B, C]);
    // An undo pops a corner the skater placed, never the position that closes the ring.
    expect(draftVertices(undoDraftPlacement(three))).toEqual([A, B]);
  });

  it('carries the width across a line ⇄ polygon switch instead of resetting it', () => {
    // Both primitives size on `bufferMeters`, so resetting would hand back a different number for
    // the same intent — a width the skater already tuned, silently thrown away.
    let line = draftForType('pressure_ridge');
    line = applyDraftMapClick(applyDraftMapClick(line, A), B);
    const widened = resizeDraft(resizeDraft(line, 1), 1);
    const width = widened.geometryKind === 'point_radius' ? 0 : widened.bufferMeters;
    const asPolygon = switchDraftKind(widened, 'polygon', 'pressure_ridge');
    expect(asPolygon).toEqual({ geometryKind: 'polygon', vertices: [A, B], bufferMeters: width });
    expect(switchDraftKind(asPolygon, 'line', 'pressure_ridge')).toEqual(widened);
  });

  it('collapses to the first corner when switched back to a circle', () => {
    expect(switchDraftKind(polygonDraft(3), 'point_radius', 'thawed_rotten')).toEqual({
      geometryKind: 'point_radius',
      coord: A,
      radiusMeters: HAZARD_DEFAULT_RADIUS_M.thawed_rotten,
    });
  });

  // A polygon is the one primitive nobody reaches by accident: no type defaults to it, so getting
  // there took an opt-in plus at least three placements. Dragging it back to the new type's default
  // would punish exactly the skater who took the most care.
  it('survives a re-type, adopting only the new type’s width', () => {
    const retyped = retypeDraft(polygonDraft(3), 'open_water');
    expect(retyped).toEqual({
      geometryKind: 'polygon',
      vertices: [A, B, C],
      bufferMeters: HAZARD_DEFAULT_BUFFER_M.open_water,
    });
  });

  it('resizes the halo, and stays postable through any sequence of presses (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(1 as const, -1 as const), { maxLength: 12 }),
        (presses) => {
          let draft = polygonDraft(3);
          for (const press of presses) draft = resizeDraft(draft, press);
          const size =
            draft.geometryKind === 'point_radius' ? draft.radiusMeters : draft.bufferMeters;
          expect(size).toBeGreaterThan(0);
          expect(isDraftSubmittable(draft)).toBe(true);
        },
      ),
    );
  });

  it('refuses a ring the skater crossed over itself', () => {
    // Tap-to-place has no engine stopping this (terra-draw does, on web) — four corners in the wrong
    // order is one mis-tap away, and a bowtie footprint is not a claim about where anything is.
    let draft = switchDraftKind(draftForType('thin_ice'), 'polygon', 'thin_ice');
    for (const coord of [
      { lat: 44.47, lng: -73.22 },
      { lat: 44.48, lng: -73.21 },
      { lat: 44.47, lng: -73.21 },
      { lat: 44.48, lng: -73.22 },
    ]) {
      draft = applyDraftMapClick(draft, coord);
    }
    expect(isDraftSubmittable(draft)).toBe(false);
  });
});
