import {
  deriveShoreBand,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_TYPES,
  type HazardShape,
  type HazardType,
  haversineMeters,
  type LatLng,
  offersShoreBand,
  SHORE_BAND_DEFAULT_HALF_WIDTH_M,
  sameDrawing,
} from '@skating/core';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';

import type { HazardDraft } from '@/stores/hazardDraftStore';

import { moveHandle } from './drawingEdit';
import {
  adjustLine,
  applyMapClick,
  bayOf,
  chooseDrawKind,
  chooseType,
  clearType,
  couldLoad,
  deriveShore,
  draftOfHazard,
  drawKindOf,
  drawKindsFor,
  drawnPoints,
  flipShore,
  HANDLED_POINTS,
  hasWork,
  isDense,
  isFull,
  isOffLake,
  mapModeFor,
  postBlocker,
  replaceLabel,
  resize,
  shapeOf,
  shapeOnLake,
  shoreToggleLabel,
  sizeCopy,
  startDraft,
  stepOf,
  stopPlacing,
  stretchLine,
  undoPlacement,
  whereLine,
} from './hazardFlowModel';

// Mascoma-ish: a ring of 24 shoreline vertices about 1.2 km across.
const CENTER = { lat: 43.63, lng: -72.15 };
function ring(n: number, radiusDeg = 0.008, jitter: number[] = []): LatLng[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    const r = radiusDeg * (1 + (jitter[i] ?? 0));
    return { lat: CENTER.lat + r * Math.sin(a), lng: CENTER.lng + (r * Math.cos(a)) / 0.72 };
  });
}
function polygonOf(points: LatLng[]): Polygon {
  const coords = points.map((p) => [p.lng, p.lat]);
  return { type: 'Polygon', coordinates: [[...coords, coords[0] as number[]]] };
}
const LAKE = ring(24);
const POLY = polygonOf(LAKE);

const base = startDraft('mascoma', false);
/** The corners tapped in turn. */
const tapped = (draft: HazardDraft, corners: LatLng[]) =>
  corners.reduce((d, c) => applyMapClick(d, c, null), draft);
const at = (lat: number, lng: number): LatLng => ({ lat, lng });

describe('choosing what you saw (3.1)', () => {
  it('a line type starts as a line, and the map starts listening', () => {
    const d = chooseType(base, 'pressure_ridge');
    expect(d.drawKind).toBe('line');
    expect(d.placing).toBe(true);
    expect(d.step).toBe('where');
    expect(mapModeFor(d)).toEqual({
      mode: 'Tracing a line',
      line: 'Click along it, then Done',
      step: '0 points',
      // The bar's exit puts the drawing down, so it says Done, as the flow's own button does.
      exitLabel: 'Done',
    });
  });

  it('a retype keeps what was placed', () => {
    const placed = applyMapClick(chooseType(base, 'thin_ice'), at(43.63, -72.15), POLY);
    expect(placed.placing).toBe(false);
    const retyped = chooseType(placed, 'drain_hole');
    expect(retyped.shape).toMatchObject({ geometryKind: 'point_radius', coord: at(43.63, -72.15) });
    expect(retyped.placing).toBe(false);
    expect(retyped.step).toBe('details');
  });

  const banded = () =>
    applyMapClick(
      applyMapClick(chooseDrawKind(chooseType(base, 'thin_ice'), 'shore'), LAKE[0] as LatLng, POLY),
      LAKE[3] as LatLng,
      POLY,
    );

  it('a stretch of shore goes with the kinds drawn along one, and no other takes its shape', () => {
    const stretch = resize(banded(), 1, POLY);
    expect(stretch.shore).toMatchObject({ halfWidthMeters: 40, refusal: null });
    for (const type of HAZARD_TYPES) {
      const picking = clearType(stretch);
      expect(stretchLine(picking, true)).toBe(
        'The stretch of shore you drew only goes with thin ice or open water. For anything else you’ll mark where it is again.',
      );
      const other = chooseType(picking, type);
      if (offersShoreBand(type)) {
        expect(other, type).toMatchObject({ drawKind: 'shore', placing: false, step: 'details' });
        expect(shapeOf(other), type).toEqual(shapeOf(stretch));
        expect(stretchLine(other, true), type).toBeNull();
        continue;
      }
      expect(drawnPoints(other), type).toEqual([]);
      expect(other, type).toMatchObject({ shore: null, placing: true, step: 'where' });
      expect(stretchLine(other, true), type).toBe(
        'This kind isn’t drawn along the shore, so the stretch you drew was left out. Undo brings it back.',
      );
      expect(stretchLine(other, false), type).toMatch(
        /Pick thin ice or open water to have it back/,
      );
      expect(hasWork(other), type).toBe(true);
      // By way of any other kind, the first one has it back, as it was.
      const back = chooseType(clearType(chooseType(clearType(other), 'drilled_hole')), 'thin_ice');
      expect(shapeOf(back), type).toEqual(shapeOf(stretch));
      expect(back, type).toMatchObject({ drawKind: 'shore', shore: stretch.shore });
      expect(back.stretch, type).toBeUndefined();
    }
  });

  it('something drawn since is what’s kept, not the stretch left behind', () => {
    const ridge = stopPlacing(
      tapped(chooseType(clearType(banded()), 'pressure_ridge'), [
        at(43.63, -72.15),
        at(43.631, -72.15),
      ]),
    );
    expect(stretchLine(ridge, true)).toBeNull();
    const thin = chooseType(clearType(ridge), 'thin_ice');
    expect(thin.drawKind).toBe('line');
    expect(shapeOf(thin)?.geometry).toEqual(shapeOf(ridge)?.geometry);
  });

  it('a stretch half picked is carried on with, or starts as the new kind is drawn', () => {
    const one = applyMapClick(
      chooseDrawKind(chooseType(base, 'thin_ice'), 'shore'),
      LAKE[0] as LatLng,
      POLY,
    );
    const water = chooseType(clearType(one), 'open_water');
    expect(water).toMatchObject({ drawKind: 'shore', placing: true });
    expect(water.shore?.taps).toHaveLength(1);
    const ridge = chooseType(clearType(one), 'pressure_ridge');
    expect(ridge).toMatchObject({ drawKind: 'line', placing: true, shore: null });
  });

  it('whatever is drawn is kept by every kind for every other', () => {
    const [a, b, c] = [at(43.625, -72.155), at(43.635, -72.15), at(43.625, -72.145)];
    const shapes: Record<string, (type: HazardType) => HazardDraft> = {
      spot: (type) => applyMapClick(chooseDrawKind(chooseType(base, type), 'spot'), a, POLY),
      line: (type) =>
        stopPlacing(tapped(chooseDrawKind(chooseType(base, type), 'line'), [a, b, c])),
      area: (type) =>
        stopPlacing(tapped(chooseDrawKind(chooseType(base, type), 'area'), [a, b, c])),
    };
    for (const [kind, drawn] of Object.entries(shapes))
      for (const from of HAZARD_TYPES)
        for (const to of HAZARD_TYPES) {
          const draft = drawn(from);
          const kept = chooseType(clearType(draft), to);
          expect(kept.drawKind, `${kind}: ${from} to ${to}`).toBe(kind);
          expect(drawnPoints(kept), `${kind}: ${from} to ${to}`).toEqual(drawnPoints(draft));
          expect(kept.placing, `${kind}: ${from} to ${to}`).toBe(false);
        }
  });

  it('an area half drawn goes on being drawn, and a size somebody set is theirs', () => {
    const open = tapped(chooseDrawKind(chooseType(base, 'thin_ice'), 'area'), [
      at(43.625, -72.155),
      at(43.635, -72.15),
    ]);
    const on = chooseType(clearType(stopPlacing(open)), 'overflow_slush');
    expect(on).toMatchObject({ drawKind: 'area', ringOpen: true, placing: true });
    const spot = applyMapClick(chooseType(base, 'thin_ice'), at(43.63, -72.15), POLY);
    const sizeOf = (d: HazardDraft) =>
      d.shape?.geometryKind === 'point_radius' ? d.shape.radiusMeters : null;
    expect(sizeOf(chooseType(clearType(spot), 'drilled_hole'))).toBe(
      HAZARD_DEFAULT_RADIUS_M.drilled_hole,
    );
    const bigger = resize(spot, 1, POLY);
    expect(sizeOf(chooseType(clearType(bigger), 'drilled_hole'))).toBe(sizeOf(bigger));
  });

  it('the × goes back to every type and stops listening, keeping the shape', () => {
    const d = clearType(chooseType(base, 'pressure_ridge'));
    expect(d.hazardType).toBeNull();
    expect(d.placing).toBe(false);
    expect(d.step).toBe('what');
    expect(d.shape).not.toBeNull();
    expect(mapModeFor(d)).toBeNull();
  });

  it('shore is offered only to the shore-shaped types', () => {
    expect(drawKindsFor(null)).toEqual(['spot', 'line', 'area']);
    expect(drawKindsFor('thin_ice')).toContain('shore');
    expect(drawKindsFor('open_water')).toContain('shore');
    expect(drawKindsFor('pressure_ridge')).not.toContain('shore');
    expect(chooseDrawKind(chooseType(base, 'pressure_ridge'), 'shore').drawKind).toBe('line');
    expect(chooseDrawKind(base, 'line')).toBe(base);
  });
});

describe('placing (3.2–3.6): a sub-mode is left by a click', () => {
  it('a spot takes one click and the mode ends', () => {
    const d = chooseDrawKind(chooseType(base, 'pressure_ridge'), 'spot');
    expect(mapModeFor(d)).toEqual({
      mode: 'Placing a spot',
      line: 'Click where it is',
      exitLabel: 'Done',
    });
    const placed = applyMapClick(d, at(43.627, -72.147), POLY);
    expect(placed.placing).toBe(false);
    expect(whereLine(placed)).toBe('Placed on the map.');
    expect(replaceLabel(placed)).toBe('Move on map');
    // A click after the mode ended is not the flow's.
    expect(applyMapClick(placed, at(1, 1), POLY)).toBe(placed);
  });

  it('a spot off the lake isn’t taken, and one a step up the bank is brought to the shore (D508)', () => {
    const d = chooseType(base, 'thin_ice');
    // The lake's east shore is about 890 m out from its middle.
    const inland = at(CENTER.lat, CENTER.lng + 0.013);
    expect(applyMapClick(d, inland, POLY)).toBe(d);
    const bank = at(CENTER.lat, (LAKE[0] as LatLng).lng + 0.0001);
    const placed = applyMapClick(d, bank, POLY);
    expect(placed.placing).toBe(false);
    expect(
      haversineMeters((placed.shape as { coord: LatLng }).coord, LAKE[0] as LatLng),
    ).toBeLessThan(0.5);
    // With no outline yet it's taken as tapped: the server has one.
    expect(applyMapClick(d, inland, null).shape).toMatchObject({ coord: inland });
  });

  it('a line off the lake says so once it’s put down, and can’t be posted', () => {
    const off = [at(CENTER.lat, CENTER.lng + 0.015), at(CENTER.lat, CENTER.lng + 0.017)];
    let d = chooseType(base, 'pressure_ridge');
    for (const p of off) d = applyMapClick(d, p, POLY);
    expect(isOffLake(d, POLY)).toBe(true);
    expect(isOffLake(d, null)).toBe(false);
    expect(shapeOnLake(d, POLY)).toBeNull();
    expect(whereLine(d, 'tap', true)).toMatch(
      /^About [\d,.]+ (ft|miles?) long, through 2 points\.$/,
    );
    expect(whereLine(stopPlacing(d), 'tap', true)).toMatch(/off the lake/);
    expect(postBlocker(d, true)).toMatch(/off the lake/);
    // On to the water, it's a hazard on the lake.
    d = applyMapClick(d, CENTER, POLY);
    expect(isOffLake(d, POLY)).toBe(false);
    expect(shapeOnLake(d, POLY)).toEqual(shapeOf(d));
    expect(isOffLake(base, POLY)).toBe(false);
  });

  it('names the bay the whole of it is in, the smallest where they nest', () => {
    const box = (name: string, lat0: number, lat1: number) => ({
      name,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72.16, lat0],
            [-72.14, lat0],
            [-72.14, lat1],
            [-72.16, lat1],
            [-72.16, lat0],
          ],
        ],
      },
    });
    const bays = [box('Whiteface Bay', 43.62, 43.64), box('Inner Cove', 43.62, 43.631)];
    const spot = applyMapClick(chooseType(base, 'thin_ice'), CENTER, POLY);
    expect(bayOf(spot, bays, POLY)).toBe('Inner Cove');
    expect(whereLine(spot, 'click', false, 'Inner Cove')).toBe('Placed in Inner Cove.');
    expect(whereLine(spot)).toBe('Placed on the map.');
    let line = applyMapClick(chooseType(base, 'pressure_ridge'), CENTER, POLY);
    line = applyMapClick(line, at(43.6325, -72.15), POLY);
    expect(bayOf(line, bays, POLY)).toBe('Whiteface Bay');
    expect(whereLine(line, 'click', false, 'Whiteface Bay')).toMatch(
      /through 2 points, in Whiteface Bay\.$/,
    );
    // Out of one bay is in none.
    line = applyMapClick(line, at(43.6305, -72.1393), POLY);
    expect(bayOf(line, bays, POLY)).toBeNull();
    expect(bayOf(base, bays, POLY)).toBeNull();
  });

  it('a bay is named for all of a drawing, not for its points: neither a way round nor a side leaves it', () => {
    // A square lake whose bay is a U along its west, south and east: open water in the middle.
    const poly = (...points: [number, number][]): Polygon =>
      polygonOf(points.map(([x, y]) => at(43.6 + y / 1000, -72.2 + x / 1000)));
    const lake = poly([0, 0], [30, 0], [30, 30], [0, 30]);
    const bays = [
      {
        name: 'Crook Bay',
        polygon: poly([0, 0], [30, 0], [30, 9], [20, 9], [20, 4], [10, 4], [10, 9], [0, 9]),
      },
    ];
    const spot = (x: number, y: number) => at(43.6 + y / 1000, -72.2 + x / 1000);
    const drawn = (d: HazardDraft, ...points: LatLng[]) =>
      points.reduce((so, p) => applyMapClick(so, p, lake), d);
    const line = chooseType(base, 'pressure_ridge');
    expect(bayOf(drawn(line, spot(5, 2), spot(25, 2)), bays, lake)).toBe('Crook Bay');
    expect(bayOf(drawn(line, spot(5, 8), spot(25, 8)), bays, lake)).toBeNull();
    // One begun on the bank is in the bay it goes on into.
    expect(bayOf(drawn(line, spot(5, -1), spot(5, 2)), bays, lake)).toBe('Crook Bay');
    expect(bayOf(drawn(line, spot(5, -1), spot(5, 2)), bays, null)).toBeNull();
    // An area's last side is drawn by closing it.
    const area = drawn(
      chooseDrawKind(chooseType(base, 'thin_ice'), 'area'),
      ...[spot(5, 8), spot(5, 2), spot(25, 2), spot(25, 8)],
    );
    expect(bayOf(area, bays, lake)).toBe('Crook Bay');
    expect(bayOf(stopPlacing(area), bays, lake)).toBeNull();
    const shore = chooseDrawKind(chooseType(base, 'thin_ice'), 'shore');
    expect(bayOf(drawn(shore, spot(5, 0)), bays, lake)).toBe('Crook Bay');
    const short = drawn(shore, spot(5, 0), spot(25, 0));
    expect(bayOf(short, bays, lake)).toBe('Crook Bay');
    expect(bayOf(flipShore(short, lake), bays, lake)).toBeNull();
  });

  it('a line appends until Done, and undo steps back one point', () => {
    let d = chooseType(base, 'pressure_ridge');
    d = applyMapClick(d, at(43.628, -72.153), POLY);
    expect(whereLine(d)).toBe('Traced with 1 point — a line needs at least two.');
    expect(postBlocker(d)).toBe('Place it on the map first');
    d = applyMapClick(d, at(43.629, -72.149), POLY);
    d = applyMapClick(d, at(43.6298, -72.146), POLY);
    expect(whereLine(d)).toMatch(/^About [\d,.]+ (ft|miles?) long, through 3 points\.$/);
    expect(mapModeFor(d)?.step).toBe('3 points');
    expect(d.placing).toBe(true);
    d = undoPlacement(d);
    expect(whereLine(d)).toMatch(/^About [\d,.]+ (ft|miles?) long, through 2 points\.$/);
    expect(replaceLabel(d)).toBeNull();
    d = stopPlacing(d);
    expect(mapModeFor(d)).toBeNull();
    expect(replaceLabel(d)).toBe('Keep tracing');
    expect(postBlocker(d)).toBeNull();
    expect(chooseDrawKind(d, 'line').placing).toBe(true);
  });

  it('an area takes a corner a click, wherever each lands, and only Done closes it', () => {
    let d = chooseDrawKind(chooseType(base, 'thin_ice'), 'area');
    expect(mapModeFor(d)?.line).toBe('Click each corner, then Done');
    expect(replaceLabel(stopPlacing(d))).toBe('Draw on map');
    // The fourth is a step from the first, and the fifth a step from the fourth: corners, both.
    const first = at(43.6135, -72.1324);
    const beside = at(43.6134, -72.1325);
    d = tapped(d, [first, at(43.6128, -72.1285), at(43.6097, -72.1293), beside]);
    d = tapped(d, [at(43.61348, -72.13248)]);
    expect(whereLine(d)).toMatch(
      /^About [\d,.]+ (ft|miles?) across at its widest, with 5 corners\.$/,
    );
    expect(mapModeFor(d)).toMatchObject({
      line: 'Click the next corner, or the first one to close it',
      step: '5 corners',
    });
    expect(d).toMatchObject({ placing: true, ringOpen: true });
    const done = stopPlacing(d);
    expect(done).toMatchObject({ placing: false, ringOpen: false });
    // Its corners are there to move, so there's nothing to go back to the map for.
    expect(replaceLabel(done)).toBeNull();
    expect(chooseDrawKind(done, 'area').placing).toBe(false);
  });

  it('a hazard holds as many points as the server takes, and no more', () => {
    const full = Array.from({ length: 499 }, (_, i) => at(43.62 + i * 1e-5, -72.15));
    const line = tapped(chooseType(base, 'pressure_ridge'), full);
    expect(isFull(line)).toBe(true);
    expect(shapeOf(line)).not.toBeNull();
    expect(applyMapClick(line, at(43.63, -72.14), POLY)).toBe(line);
    const area = tapped(chooseDrawKind(chooseType(base, 'thin_ice'), 'area'), full);
    expect(applyMapClick(area, at(43.63, -72.14), POLY)).toBe(area);
  });

  it('the shore takes two clicks, derives, and stops', () => {
    let d = chooseDrawKind(chooseType(base, 'open_water'), 'shore');
    expect(whereLine(d)).toBe('Picking a stretch of shore.');
    expect(mapModeFor(d)).toMatchObject({ line: 'Click one end of the stretch', step: '0 of 2' });
    d = applyMapClick(d, LAKE[2] as LatLng, POLY);
    expect(whereLine(d)).toBe('Now click the other end.');
    expect(mapModeFor(d)).toMatchObject({ line: 'Click the other end', step: '1 of 2' });
    d = applyMapClick(d, LAKE[5] as LatLng, POLY);
    expect(d.placing).toBe(false);
    expect(whereLine(d)).toMatch(/^Following about [\d,]+ ft of shoreline\.$/);
    // Drawn and posted as wide as it says, with nothing added past where it was marked.
    expect(shapeOf(d)).toMatchObject({ geometryKind: 'polygon', bufferMeters: 0 });
    expect(replaceLabel(d)).toBe('Pick a different stretch');
    // A third click (after re-arming) starts the pick again.
    const again = applyMapClick({ ...d, placing: true }, LAKE[9] as LatLng, POLY);
    expect(again.shore?.taps).toEqual([LAKE[9]]);
  });

  it('a refused band names the reason, empties the shape, and keeps the width live', () => {
    let d = chooseDrawKind(chooseType(base, 'thin_ice'), 'shore');
    d = applyMapClick(d, LAKE[1] as LatLng, POLY);
    d = applyMapClick(d, LAKE[1] as LatLng, POLY);
    expect(d.shore?.refusal).toBe('degenerate_arc');
    expect(whereLine(d)).toBe('Both ends are picked.');
    expect(shapeOf(d)).toBeNull();
    expect(sizeCopy(d)?.question).toBe('How far out from shore?');
    const narrowed = resize(d, -1, POLY);
    expect(narrowed.shore?.halfWidthMeters).toBeLessThan(SHORE_BAND_DEFAULT_HALF_WIDTH_M);
    // No outline at all is its own refusal.
    const none = deriveShore(
      {
        ...d,
        shore: {
          ...(d.shore as NonNullable<HazardDraft['shore']>),
          taps: [LAKE[1] as LatLng, LAKE[4] as LatLng],
        },
      },
      null,
    );
    expect(none.shore?.refusal).toBe('no_boundary');
    // Nothing to derive yet ⇒ unchanged.
    expect(deriveShore(base, POLY)).toBe(base);
    expect(flipShore(base, POLY)).toBe(base);
  });
});

describe('size copy, in feet (3.7)', () => {
  it('says each primitive’s size as an estimate', () => {
    const spot = applyMapClick(chooseType(base, 'thin_ice'), at(43.62, -72.14), POLY);
    expect(sizeCopy(spot)).toMatchObject({ question: 'Roughly how big?', narrower: 'Smaller' });
    // How far across, which is how a person sizes a hole: twice the radius it is stored as.
    const radiusMeters = 40;
    expect(
      sizeCopy({ ...spot, shape: { geometryKind: 'point_radius', coord: null, radiusMeters } })
        ?.value,
    ).toBe('about 260 ft across');
    expect(
      sizeCopy(
        { ...spot, shape: { geometryKind: 'point_radius', coord: null, radiusMeters } },
        'metric',
      )?.value,
    ).toBe('about 80 m across');
    const line = chooseType(base, 'pressure_ridge');
    expect(sizeCopy(line)).toMatchObject({ question: 'Roughly how wide?', wider: 'Wider' });
    const area = chooseDrawKind(chooseType(base, 'thin_ice'), 'area');
    expect(sizeCopy(area)?.value).toMatch(/of give around the edge$/);
    expect(sizeCopy(base)).toBeNull();
  });

  it('says when it’s at either end, and then the step does nothing', () => {
    const words = (d: HazardDraft) => sizeCopy(d)?.end ?? null;
    const walk = (from: HazardDraft, direction: 1 | -1) => {
      let d = from;
      for (let i = 0; i < 12 && words(d)?.at !== direction; i++) {
        const next = resize(d, direction, POLY);
        // Anywhere short of the end, a press changes what's said.
        expect(sizeCopy(next)?.value).not.toBe(sizeCopy(d)?.value);
        d = next;
      }
      expect(sizeCopy(resize(d, direction, POLY))?.value).toBe(sizeCopy(d)?.value);
      return words(d)?.words;
    };
    const spot = applyMapClick(chooseType(base, 'thin_ice'), at(43.62, -72.14), POLY);
    expect(words(spot)).toBeNull();
    expect(walk(spot, -1)).toBe('That’s the smallest it goes.');
    expect(walk(spot, 1)).toBe('That’s the biggest it goes.');
    expect(walk(chooseType(base, 'pressure_ridge'), -1)).toBe('That’s the narrowest it goes.');
    let shore = chooseDrawKind(chooseType(base, 'thin_ice'), 'shore');
    for (const i of [1, 4]) shore = applyMapClick(shore, LAKE[i] as LatLng, POLY);
    expect(walk(shore, -1)).toBe('That’s the narrowest it goes.');
    expect(walk(shore, 1)).toBe('That’s the widest it goes.');
  });

  it('steps the draft’s own size', () => {
    const spot = applyMapClick(chooseType(base, 'thin_ice'), at(43.62, -72.14), POLY);
    const bigger = resize(spot, 1, POLY);
    expect(bigger.shape).not.toEqual(spot.shape);
    expect(resize(base, 1, POLY)).toBe(base);
  });
});

describe('the screen’s order', () => {
  it('what → where → details, and confirm while the nudge is up', () => {
    expect(stepOf(base)).toBe('what');
    expect(postBlocker(base)).toBe('Pick what you saw, then place it on the map');
    const d = chooseType(base, 'thin_ice');
    expect(stepOf(d)).toBe('where');
    const placed = applyMapClick(d, at(43.627, -72.147), POLY);
    expect(stepOf(placed)).toBe('details');
    expect(stepOf({ ...placed, nearbyHazardId: 'h1' })).toBe('confirm');
    // Another kind for the same spot: it's on the map already.
    expect(postBlocker(clearType(placed))).toBe('Pick what you saw');
  });

  it('copy for nothing placed', () => {
    expect(whereLine(base)).toBe('Not placed yet.');
    expect(replaceLabel(base)).toBeNull();
    const spot = chooseDrawKind(chooseType(base, 'pressure_ridge'), 'spot');
    expect(whereLine(spot)).toBe('Not placed yet.');
    expect(replaceLabel(stopPlacing(spot))).toBe('Place on map');
    expect(replaceLabel(stopPlacing(chooseType(base, 'pressure_ridge')))).toBe('Trace on map');
    expect(drawKindOf({ geometryKind: 'polygon', vertices: [], bufferMeters: 8 })).toBe('area');
  });

  it('tells a finger to tap, wherever it tells a mouse to click', () => {
    const line = chooseType(base, 'pressure_ridge');
    expect(mapModeFor(line, 'tap')?.line).toBe('Tap along it, then Done');
    expect(mapModeFor(chooseDrawKind(line, 'area'), 'tap')?.line).toBe(
      'Tap each corner, then Done',
    );
    expect(mapModeFor(chooseDrawKind(line, 'spot'), 'tap')?.line).toBe('Tap where it is');
    const shore = chooseDrawKind(chooseType(base, 'open_water'), 'shore');
    expect(mapModeFor(shore, 'tap')?.line).toBe('Tap one end of the stretch');
    // The chip's tooltip, where there's no hover for it.
    expect(whereLine(shore, 'tap')).toBe(
      'Follows the lake’s own outline between two taps — no tracing.',
    );
  });

  it('the shore toggle reads what the next click does', () => {
    const shore = {
      taps: [],
      halfWidthMeters: 25,
      theOtherWay: false,
      refusal: null,
      arcLengthMeters: null,
    };
    expect(shoreToggleLabel(shore)).toBe('Long way around');
    expect(shoreToggleLabel({ ...shore, theOtherWay: true })).toBe('Shortest distance');
  });
});

// ── Properties: the safety-adjacent geometry ──────────────────────────────────────────────────

function arcKey(p: LatLng) {
  return `${p.lat.toFixed(9)},${p.lng.toFixed(9)}`;
}
function pathLength(path: readonly LatLng[]) {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++)
    total += haversineMeters(path[i] as LatLng, path[i + 1] as LatLng);
  return total;
}

describe('property: the shore toggle’s two arcs partition the shoreline', () => {
  it('for any lake and two distinct ends: the arcs share only their ends, cover every vertex, sum to the perimeter, and the default is the shorter', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 40 }).chain((n) =>
          fc.record({
            n: fc.constant(n),
            jitter: fc.array(fc.double({ min: -0.25, max: 0.25, noNaN: true }), {
              minLength: n,
              maxLength: n,
            }),
            a: fc.integer({ min: 0, max: n - 1 }),
            b: fc.integer({ min: 0, max: n - 1 }),
          }),
        ),
        ({ n, jitter, a, b }) => {
          fc.pre(a !== b);
          const lake = ring(n, 0.008, jitter);
          const poly = polygonOf(lake);
          const opts = { halfWidthMeters: 4 };
          const short = deriveShoreBand(poly, lake[a] as LatLng, lake[b] as LatLng, opts);
          const long = deriveShoreBand(poly, lake[a] as LatLng, lake[b] as LatLng, {
            ...opts,
            theOtherWay: true,
          });
          fc.pre(short.ok && long.ok);
          if (!short.ok || !long.ok) return;
          const s = short.band.arc.map(arcKey);
          const l = long.band.arc.map(arcKey);
          const ends = new Set([arcKey(lake[a] as LatLng), arcKey(lake[b] as LatLng)]);
          // Shared vertices are exactly the two ends.
          const shared = s.filter((k) => l.includes(k));
          expect(new Set(shared)).toEqual(ends);
          // Together they cover every shoreline vertex.
          const all = new Set([...s, ...l]);
          expect(all.size).toBe(n);
          // And their lengths are the perimeter.
          const perimeter = pathLength([...lake, lake[0] as LatLng]);
          expect(short.band.arcLengthMeters + long.band.arcLengthMeters).toBeCloseTo(perimeter, 3);
          expect(short.band.arcLengthMeters).toBeLessThanOrEqual(long.band.arcLengthMeters + 1e-6);
        },
      ),
      { numRuns: 150 },
    );
  });

  it('flipping twice through the flow lands back on the same band', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 23 }), (a, b) => {
        fc.pre(a !== b);
        let d: HazardDraft = chooseDrawKind(chooseType(base, 'thin_ice'), 'shore');
        d = applyMapClick(applyMapClick(d, LAKE[a] as LatLng, POLY), LAKE[b] as LatLng, POLY);
        const flipped = flipShore(d, POLY);
        expect(flipped.shore?.theOtherWay).toBe(true);
        expect(flipShore(flipped, POLY).shape).toEqual(d.shape);
      }),
      { numRuns: 60 },
    );
  });
});

/** Proper segment intersection (shared endpoints don't count). */
function segmentsCross(p1: LatLng, p2: LatLng, p3: LatLng, p4: LatLng): boolean {
  const d = (a: LatLng, b: LatLng, c: LatLng) =>
    (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

describe('property: a drawn area is closed and never self-intersecting', () => {
  const arbCoord = fc.record({
    lat: fc.double({ min: 43.6, max: 43.66, noNaN: true }),
    lng: fc.double({ min: -72.2, max: -72.1, noNaN: true }),
  });
  it('for any corners tapped, the postable shape is a closed simple ring or nothing', () => {
    fc.assert(
      fc.property(
        fc.array(arbCoord, { minLength: 0, maxLength: 9 }),
        fc.constantFrom(...HAZARD_TYPES),
        (corners, type) => {
          const d = tapped(chooseDrawKind(chooseType(base, type), 'area'), corners);
          const shape = shapeOf(d);
          if (shape === null) return;
          expect(shape.geometry.type).toBe('Polygon');
          const r = (shape.geometry as Polygon).coordinates[0] as number[][];
          expect(r[0]).toEqual(r[r.length - 1]);
          const pts = r.map(([lng = 0, lat = 0]) => ({ lat, lng }));
          for (let i = 0; i + 1 < pts.length; i++) {
            for (let j = i + 2; j + 1 < pts.length; j++) {
              if (i === 0 && j + 1 === pts.length - 1) continue; // the closing edge's neighbor
              expect(
                segmentsCross(
                  pts[i] as LatLng,
                  pts[i + 1] as LatLng,
                  pts[j] as LatLng,
                  pts[j + 1] as LatLng,
                ),
              ).toBe(false);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('an area half drawn', () => {
  const area = chooseDrawKind(chooseType(base, 'thin_ice'), 'area');
  const [a, b, c] = [at(43.63, -72.15), at(43.631, -72.15), at(43.631, -72.149)];

  it('two corners are two corners: Post sleeps, and the drawing carries on from them', () => {
    const d = stopPlacing(tapped(area, [a, b]));
    expect(whereLine(d)).toBe('Drawn with 2 corners — an area needs at least three.');
    expect(postBlocker(d)).toBe('Place it on the map first');
    expect(replaceLabel(d)).toBe('Keep drawing');
    expect(chooseDrawKind(d, 'area')).toMatchObject({
      placing: true,
      ringOpen: true,
      shape: { vertices: [a, b] },
    });
  });

  it('three corners, then Done, closes it: Post wakes, and the corners can be dragged', () => {
    const open = tapped(area, [a, b, c]);
    const done = stopPlacing(open);
    expect(done).toMatchObject({ step: 'details', ringOpen: false });
    expect(postBlocker(done)).toBeNull();
    expect(adjustLine(done)).toBe(
      'Drag a corner to move it, or the middle of a side to add one. If a side has nothing to drag, zoom in.',
    );
  });

  it('corners along a line are no area: it says so, and is drawn again from nothing', () => {
    const d = stopPlacing(tapped(area, [a, b, at(43.632, -72.15)]));
    expect(postBlocker(d)).toMatch(/^That doesn’t make an area/);
    expect(replaceLabel(d)).toBe('Draw it again');
    expect(chooseDrawKind(d, 'area')).toMatchObject({ placing: true, shape: { vertices: [] } });
  });

  it('a spot turned into an area is not its first corner', () => {
    const spot = applyMapClick(chooseType(base, 'thin_ice'), a, POLY);
    expect(chooseDrawKind(spot, 'area').ringOpen).toBeFalsy();
    expect(chooseDrawKind(chooseDrawKind(spot, 'area'), 'spot').shape).toMatchObject({ coord: a });
  });
});

describe('property: what can wake Post', () => {
  // A small grid, so repeats, lines and triangles all turn up. A step is about 10 meters.
  const corner = fc
    .tuple(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }))
    .map(([x, y]) => at(43.63 + y * 1e-4, -72.15 + x * 1e-4));
  const corners = fc.array(corner, { maxLength: 7 });
  const apart = (points: LatLng[]) => new Set(points.map((p) => `${p.lat},${p.lng}`)).size;
  /** Does any corner stand off the line through two others? By whole grid steps, so exactly. */
  const hasGround = (points: LatLng[]) => {
    const g = points.map((p) => [
      Math.round((p.lng + 72.15) * 1e4),
      Math.round((p.lat - 43.63) * 1e4),
    ]) as [number, number][];
    return g.some(([ax, ay]) =>
      g.some(([bx, by]) => g.some(([cx, cy]) => (bx - ax) * (cy - ay) !== (cx - ax) * (by - ay))),
    );
  };

  it('an area only with three corners of its own and ground between them, closed or left open', () => {
    fc.assert(
      fc.property(corners, fc.boolean(), (points, open) => {
        const area = chooseDrawKind(chooseType(base, 'thin_ice'), 'area');
        const drawn = tapped(area, points);
        const d = open ? drawn : stopPlacing(drawn);
        if (postBlocker(d) === null) {
          expect(apart(points)).toBeGreaterThanOrEqual(3);
          expect(hasGround(points)).toBe(true);
        }
      }),
    );
  });

  it('any three corners with ground between them do', () => {
    fc.assert(
      fc.property(fc.tuple(corner, corner, corner), (points) => {
        const area = chooseDrawKind(chooseType(base, 'thin_ice'), 'area');
        const d = stopPlacing(tapped(area, points));
        expect(postBlocker(d) === null).toBe(hasGround(points));
      }),
    );
  });

  it('a line only with two points of its own', () => {
    fc.assert(
      fc.property(corners, (points) => {
        const line = chooseType(base, 'pressure_ridge');
        const d = stopPlacing(points.reduce((on, p) => applyMapClick(on, p, POLY), line));
        expect(postBlocker(d) === null).toBe(apart(points) >= 2);
      }),
    );
  });
});

describe('a hazard that’s up, opened to be changed (D543)', () => {
  const pt = (p: LatLng) => [p.lng, p.lat];
  const stored: [HazardType, HazardShape, string][] = [
    [
      'thin_ice',
      {
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: pt(CENTER) },
        radiusMeters: 40,
      },
      'spot',
    ],
    [
      'pressure_ridge',
      {
        geometryKind: 'line',
        geometry: { type: 'LineString', coordinates: LAKE.slice(0, 4).map(pt) },
        bufferMeters: 25,
      },
      'line',
    ],
    [
      'open_water',
      { geometryKind: 'polygon', geometry: polygonOf(LAKE.slice(0, 5)), bufferMeters: 0 },
      'area',
    ],
  ];

  it('comes in as it was drawn, points and size, and says it again unchanged', () => {
    for (const [type, shape, kind] of stored) {
      const draft = draftOfHazard('mascoma', type, shape);
      expect(draft).toMatchObject({
        waterBodyId: 'mascoma',
        hazardType: type,
        drawKind: kind,
        placing: false,
      });
      expect(stepOf(draft)).toBe('details');
      expect(sameDrawing(shapeOf(draft) as HazardShape, shape)).toBe(true);
      expect(couldLoad(type, shape)).toBe(true);
      expect(isDense(draft)).toBe(false);
    }
  });

  it('one stored with no size of its own has its kind’s', () => {
    const [, spot] = stored[0] as (typeof stored)[number];
    const { radiusMeters: _, ...bare } = spot;
    expect(shapeOf(draftOfHazard('mascoma', 'thin_ice', bare))?.radiusMeters).toBeGreaterThan(0);
  });

  it('one in pieces, or with a hole, has to be drawn again: nothing is quietly left out of it', () => {
    const [outer, inner] = [polygonOf(LAKE), polygonOf(ring(6, 0.002))];
    const hole: HazardShape = {
      geometryKind: 'polygon',
      geometry: {
        type: 'Polygon',
        coordinates: [outer.coordinates[0], inner.coordinates[0]] as never,
      },
      bufferMeters: 0,
    };
    const pieces: HazardShape = {
      geometryKind: 'polygon',
      geometry: { type: 'MultiPolygon', coordinates: [outer.coordinates, inner.coordinates] },
      bufferMeters: 0,
    };
    for (const shape of [hole, pieces]) {
      expect(couldLoad('open_water', shape)).toBe(false);
      const draft = draftOfHazard('mascoma', 'open_water', shape);
      expect(drawnPoints(draft)).toEqual([]);
      expect(postBlocker(draft)).not.toBeNull();
    }
    // One piece is one piece, whichever way it's written.
    expect(
      couldLoad('open_water', {
        ...pieces,
        geometry: { type: 'MultiPolygon', coordinates: [outer.coordinates] },
      }),
    ).toBe(true);
  });

  it('one with more points than a finger can tell apart moves whole, or is drawn again', () => {
    const many: HazardShape = {
      geometryKind: 'polygon',
      geometry: polygonOf(ring(HANDLED_POINTS + 1)),
      bufferMeters: 0,
    };
    const draft = draftOfHazard('mascoma', 'open_water', many);
    expect(isDense(draft)).toBe(true);
    expect(sameDrawing(shapeOf(draft) as HazardShape, many)).toBe(true);
    expect(adjustLine(draft)).toBe(
      'It has too many points to move one by one. Drag it whole, or draw it again.',
    );
    expect(replaceLabel(draft)).toBe('Draw it again');
    const again = chooseDrawKind(draft, 'area');
    expect(again.placing).toBe(true);
    expect(drawnPoints(again)).toEqual([]);
  });

  it.each([
    ['as they go up now, with no margin', undefined, 'just what’s drawn'],
    ['posted before, with the one it had', 10, 'about 35 ft of give around the edge'],
  ])('a stretch of shore is drawn as it’s stored: %s', (_, margin, size) => {
    let picked = chooseDrawKind(chooseType(base, 'open_water'), 'shore');
    for (const end of [LAKE[0], LAKE[3]]) picked = applyMapClick(picked, end as LatLng, POLY);
    const posted = shapeOnLake(picked, POLY) as HazardShape;
    expect(posted.bufferMeters).toBe(0);
    const up = margin === undefined ? posted : { ...posted, bufferMeters: margin };
    const opened = draftOfHazard('mascoma', 'open_water', up);
    expect(sameDrawing(shapeOnLake(opened, POLY) as HazardShape, up)).toBe(true);
    expect(sizeCopy(opened)?.value).toBe(size);
    // Carried whole, every point goes the same way and its margin is what it was.
    const [from, to] = [LAKE[0] as LatLng, LAKE[1] as LatLng];
    const moved = moveHandle(opened, { role: 'whole' }, to, null, from) as HazardDraft;
    expect(shapeOf(moved)?.bufferMeters).toBe(up.bufferMeters);
  });

  it('a line with that many points has an end to carry on from, and keeps what’s traced', () => {
    const coordinates = ring(HANDLED_POINTS + 1).map((p) => [p.lng, p.lat]);
    const many: HazardShape = {
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates },
      bufferMeters: 10,
    };
    const draft = draftOfHazard('mascoma', 'pressure_ridge', many);
    expect(isDense(draft)).toBe(true);
    expect(adjustLine(draft)).toBe(
      'It has too many points to move one by one. Drag it whole, or keep tracing from its end.',
    );
    expect(replaceLabel(draft)).toBe('Keep tracing');
    const on = chooseDrawKind(draft, 'line');
    expect(on.placing).toBe(true);
    expect(drawnPoints(on)).toEqual(drawnPoints(draft));
  });

  it('property: opening a line or an area and saving it untouched never moves it', () => {
    const arbPoints = fc.uniqueArray(fc.integer({ min: 0, max: 23 }), {
      minLength: 3,
      maxLength: 12,
    });
    fc.assert(
      fc.property(arbPoints, fc.constantFrom('line', 'polygon'), (picks, geometryKind) => {
        // In order round the lake, so an area of them never crosses itself.
        const corners = picks.sort((a, b) => a - b).map((i) => LAKE[i] as LatLng);
        const shape: HazardShape =
          geometryKind === 'line'
            ? {
                geometryKind,
                geometry: { type: 'LineString', coordinates: corners.map(pt) },
                bufferMeters: 10,
              }
            : { geometryKind: 'polygon', geometry: polygonOf(corners), bufferMeters: 0 };
        const type = geometryKind === 'line' ? 'pressure_ridge' : 'open_water';
        const out = shapeOf(draftOfHazard('mascoma', type, shape));
        expect(out !== null && sameDrawing(out, shape)).toBe(true);
      }),
    );
  });
});
