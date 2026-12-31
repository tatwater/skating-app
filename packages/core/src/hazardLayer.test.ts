import { describe, expect, it } from 'vitest';
import { distanceToPolygonMeters } from './geometry';
import { applyDraftMapClick, draftForType, type HazardDraft, resizeDraft } from './hazardDraft';
import { type HazardShape, pointRadiusShape } from './hazardGeometry';
import {
  bodyFeaturesToFeatureCollection,
  CONFIRMED_HAZARD_FILTER,
  DRAFT_VERTEX_DOT_LIMIT,
  FRESHNESS_FILL_OPACITY,
  hazardColorExpression,
  hazardDraftToFeatureCollection,
  hazardFillOpacityExpression,
  hazardShapeToFeatureCollection,
  hazardsToFeatureCollection,
  type MappableHazard,
  PROVISIONAL_DASH_ARRAY,
  PROVISIONAL_HAZARD_FILTER,
} from './hazardLayer';

const A = { lat: 44.4759, lng: -73.2121 };
const B = { lat: 44.481, lng: -73.204 };

function hazard(overrides: Partial<MappableHazard> = {}): MappableHazard {
  return {
    _id: 'h1',
    type: 'open_water',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-73.21, 44.47] },
    radiusMeters: 50,
    freshness: 'fresh',
    provisional: false,
    ...overrides,
  };
}

describe('hazardsToFeatureCollection — consensus rendering (D80)', () => {
  /** Two 50 m pins ~40 m apart: their footprints overlap comfortably. */
  const pair: MappableHazard[] = [
    hazard({ _id: 'first', clusterMemberIds: ['first', 'second'] }),
    hazard({
      _id: 'second',
      geometry: { type: 'Point', coordinates: [-73.2095, 44.47] },
      clusterMemberIds: ['first', 'second'],
    }),
  ];

  it('draws overlapping duplicates as one outline, not two stacked halos', () => {
    const fc = hazardsToFeatureCollection(pair);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.properties?.clusterSize).toBe(2);
  });

  it('opens the earliest member — the first sighting, and the pin a merge would keep', () => {
    const fc = hazardsToFeatureCollection(pair);
    expect(fc.features[0]?.properties?.hazardId).toBe('first');
  });

  it('never shrinks the warned area: the union covers every member', () => {
    const consensus = hazardsToFeatureCollection(pair).features[0]?.geometry as
      | GeoJSON.Polygon
      | GeoJSON.MultiPolygon;
    for (const member of pair) {
      const alone = hazardsToFeatureCollection([{ ...member, clusterMemberIds: undefined }])
        .features[0]?.geometry as GeoJSON.Polygon;
      // Every vertex of each member's own footprint lies inside (or on) the consensus outline.
      for (const [lng, lat] of alone.coordinates[0] as [number, number][]) {
        expect(distanceToPolygonMeters({ lat, lng }, consensus)).toBeLessThan(1);
      }
    }
  });

  it('leaves a lone hazard exactly as it was', () => {
    const fc = hazardsToFeatureCollection([hazard()]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.properties?.clusterSize).toBe(1);
  });

  it('falls back to drawing pins individually when a member is missing from the list', () => {
    // A partial cache or a filtered view: unioning a cluster we only half hold would draw a shape
    // nobody's data supports. One honest pin beats a confident wrong one.
    const fc = hazardsToFeatureCollection([pair[0] as MappableHazard]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.properties?.clusterSize).toBe(1);
    expect(fc.features[0]?.properties?.hazardId).toBe('first');
  });

  it('still draws every member when one of them has unusable geometry', () => {
    const broken = hazard({
      _id: 'broken',
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: [] },
      bufferMeters: 10,
      clusterMemberIds: ['first', 'broken'],
    });
    const fc = hazardsToFeatureCollection([
      { ...(pair[0] as MappableHazard), clusterMemberIds: ['first', 'broken'] },
      broken,
    ]);
    // The good pin renders. Losing one hazard because a neighbor's geometry is malformed would be
    // the failure `safeFootprint` exists to prevent, one level up.
    expect(fc.features.map((f) => f.properties?.hazardId)).toContain('first');
  });

  it('names every pin a group stands for, and only a group carries them', () => {
    expect(hazardsToFeatureCollection(pair).features[0]?.properties?.memberIds).toEqual([
      'first',
      'second',
    ]);
    expect(hazardsToFeatureCollection([hazard()]).features[0]?.properties).not.toHaveProperty(
      'memberIds',
    );
  });

  it('reads as healing only once every pin in the group does', () => {
    const healing = (states: (string | undefined)[]) =>
      hazardsToFeatureCollection(
        pair.map((h, i) => ({ ...h, healingState: states[i] as MappableHazard['healingState'] })),
      ).features[0]?.properties?.healing;
    expect(healing(['healing_unsafe', undefined])).toBe(false);
    expect(healing([undefined, 'healing_unsafe'])).toBe(false);
    expect(healing(['healing_unsafe', 'healing_unsafe'])).toBe(true);
  });
});

describe('hazardsToFeatureCollection', () => {
  it('buffers a point+radius hazard into a polygon footprint', () => {
    const fc = hazardsToFeatureCollection([hazard()]);
    expect(fc.features).toHaveLength(1);
    const geometry = fc.features[0]?.geometry;
    expect(geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon').toBe(true);
  });

  it('carries the styling properties the layer keys off', () => {
    const fc = hazardsToFeatureCollection([
      hazard({ freshness: 'aging', provisional: true, healingState: 'healing_unsafe' }),
    ]);
    expect(fc.features[0]?.properties).toMatchObject({
      hazardId: 'h1',
      hazardType: 'open_water',
      freshness: 'aging',
      provisional: true,
      healing: true,
      passage: false,
    });
  });

  it('a crossing somebody called worse is dicey, and never in the color of a hazard healing over', () => {
    const props = (over: Partial<MappableHazard>) =>
      hazardsToFeatureCollection([hazard({ healingState: 'healing_unsafe', ...over })]).features[0]
        ?.properties;
    expect(props({ type: 'ridge_crossing' })).toMatchObject({
      passage: true,
      healing: false,
      dicey: true,
    });
    expect(props({ type: 'pressure_ridge' })).toMatchObject({ healing: true, dicey: false });
  });

  it('marks a ridge crossing as a passage rather than a danger', () => {
    const fc = hazardsToFeatureCollection([hazard({ type: 'ridge_crossing' })]);
    expect(fc.features[0]?.properties?.passage).toBe(true);
  });

  // The body-clip drives the same shape into render that the distance math measures — otherwise the
  // drawn halo and the warned-about footprint would drift (Phase 09b).
  it('draws the stored clipped footprint instead of re-buffering the raw shape', () => {
    const clipped = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-73.21, 44.47],
          [-73.205, 44.47],
          [-73.205, 44.475],
          [-73.21, 44.475],
          [-73.21, 44.47],
        ],
      ],
    };
    const fc = hazardsToFeatureCollection([hazard({ clippedFootprint: clipped })]);
    expect(fc.features[0]?.geometry).toEqual(clipped);
  });

  it('falls back to the buffered footprint when a stored clip is non-areal (defensive)', () => {
    const fc = hazardsToFeatureCollection([
      // Only Polygon/MultiPolygon are ever stored; a stray type must not reach the renderer.
      hazard({ clippedFootprint: { type: 'Point', coordinates: [-73.21, 44.47] } }),
    ]);
    const geometry = fc.features[0]?.geometry;
    expect(geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon').toBe(true);
  });

  it('buffers a line hazard by its uncertainty half-width', () => {
    const fc = hazardsToFeatureCollection([
      hazard({
        geometryKind: 'line',
        geometry: {
          type: 'LineString',
          coordinates: [
            [-73.22, 44.47],
            [-73.2, 44.48],
          ],
        },
        radiusMeters: undefined,
        bufferMeters: 20,
      }),
    ]);
    expect(fc.features).toHaveLength(1);
  });

  // Losing one pin is bad; losing every pin on the lake because one row is malformed is a safety
  // failure — so a bad geometry is skipped and its neighbors still render.
  it('drops an unusable geometry without taking the rest of the layer down', () => {
    const fc = hazardsToFeatureCollection([
      hazard({
        _id: 'bad',
        geometryKind: 'line',
        geometry: { type: 'LineString', coordinates: [] },
        radiusMeters: undefined,
        bufferMeters: 10,
      }),
      hazard({ _id: 'good' }),
    ]);
    expect(fc.features.map((f) => f.properties?.hazardId)).toEqual(['good']);
  });

  it('drops a geometry type the footprint math cannot buffer', () => {
    const fc = hazardsToFeatureCollection([
      hazard({
        geometry: { type: 'MultiPoint', coordinates: [[-73.2, 44.4]] } as GeoJSON.Geometry,
      }),
    ]);
    expect(fc.features).toHaveLength(0);
  });

  it('returns an empty collection for no hazards', () => {
    expect(hazardsToFeatureCollection([]).features).toEqual([]);
  });
});

describe('bodyFeaturesToFeatureCollection', () => {
  it('buffers a point feature by its radius', () => {
    const fc = bodyFeaturesToFeatureCollection([
      {
        _id: 'bf1',
        type: 'spring_current',
        geometry: { type: 'Point', coordinates: [-73.21, 44.47] },
        radiusMeters: 30,
      },
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.properties).toMatchObject({
      bodyFeatureId: 'bf1',
      featureType: 'spring_current',
    });
  });
});

describe('freshness styling', () => {
  // The visual half of "decay is confidence, not safety": a stale hazard fades, but never to
  // invisible — the fade means "unverified", not "probably gone" (D3).
  it('never fades a stale hazard to nothing', () => {
    expect(FRESHNESS_FILL_OPACITY.stale).toBeGreaterThan(0.1);
  });

  it('orders opacity fresh > aging > stale', () => {
    expect(FRESHNESS_FILL_OPACITY.fresh).toBeGreaterThan(FRESHNESS_FILL_OPACITY.aging);
    expect(FRESHNESS_FILL_OPACITY.aging).toBeGreaterThan(FRESHNESS_FILL_OPACITY.stale);
  });

  it('builds a match expression covering every freshness with a stale fallback', () => {
    const expr = hazardFillOpacityExpression();
    expect(JSON.stringify(expr)).toContain('fresh');
    expect(JSON.stringify(expr)).toContain('aging');
    expect(expr[0]).toBe('*');
  });
});

describe('hazardColorExpression', () => {
  const palette = { danger: '#d00', healing: '#fa0', passage: '#0a0', feature: '#00f' };

  // The D3-critical ordering: `passage` is checked before everything else, so a `ridge_crossing`
  // (which is also never a danger) can never fall through to the danger color. A `case` expression
  // is first-match-wins, so this asserts the arm order, not just presence.
  it('checks passage first so a crossing never reads as danger', () => {
    const expr = hazardColorExpression(palette);
    expect(expr[0]).toBe('case');
    // First a crossing somebody has since warned about, in the caution's color; then every other one.
    expect(JSON.stringify(expr[1])).toMatch(/"passage".*"dicey".*"disputed"/);
    expect(expr[2]).toBe(palette.healing);
    expect(expr[3]).toEqual(['get', 'passage']);
    expect(expr[4]).toBe(palette.passage);
    // healing is the next condition, danger is the final fallback.
    expect(expr[5]).toEqual(['get', 'healing']);
    expect(expr[6]).toBe(palette.healing);
    expect(expr[expr.length - 1]).toBe(palette.danger);
  });
});

describe('hazardDraftToFeatureCollection', () => {
  it('renders nothing when nothing is being authored', () => {
    expect(hazardDraftToFeatureCollection(null, null).features).toEqual([]);
  });

  it('shows a vertex the moment it is clicked, before any shape exists', () => {
    const draft = applyDraftMapClick(draftForType('pressure_ridge'), A);
    const fc = hazardDraftToFeatureCollection(draft, 'pressure_ridge');
    // One vertex is not yet a line, so there is no footprint — but the click must still be visible,
    // or a polyline would begin with no feedback at all.
    expect(fc.features.map((f) => f.properties?.role)).toEqual(['vertex']);
    expect(fc.features[0]?.geometry.type).toBe('Point');
  });

  it('adds the buffered band once the line is storable, keeping the vertices', () => {
    const draft = applyDraftMapClick(applyDraftMapClick(draftForType('pressure_ridge'), A), B);
    const fc = hazardDraftToFeatureCollection(draft, 'pressure_ridge');
    expect(fc.features.map((f) => f.properties?.role)).toEqual(['footprint', 'vertex', 'vertex']);
    const footprint = fc.features[0]?.geometry;
    expect(footprint?.type === 'Polygon' || footprint?.type === 'MultiPolygon').toBe(true);
  });

  it('draws a whole hazard that no drawing tool could take up, everywhere it is', () => {
    const square = (west: number) => [
      [west, 44.47],
      [west + 0.001, 44.47],
      [west + 0.001, 44.471],
      [west, 44.471],
      [west, 44.47],
    ];
    const pieces: HazardShape = {
      geometryKind: 'polygon',
      geometry: { type: 'MultiPolygon', coordinates: [[square(-73.21)], [square(-73.2)]] },
      bufferMeters: 5,
    };
    const [drawn, ...more] = hazardShapeToFeatureCollection(pieces, 'thin_ice').features;
    expect(more).toEqual([]);
    expect(drawn).toMatchObject({
      geometry: { type: 'MultiPolygon' },
      properties: { role: 'footprint', passage: false },
    });
    const spot = hazardShapeToFeatureCollection(pointRadiusShape(A, 40), 'thin_ice');
    expect(spot.features.map((f) => f.properties?.role)).toEqual(['footprint', 'vertex']);
  });

  // The preview must be the shape that would be *saved*, at the width that would be saved — this is
  // the whole reason the draft goes through the same `hazardFootprint` the server and the proximity
  // evaluator use.
  it('grows the previewed band when the width stepper is pressed', () => {
    let draft = applyDraftMapClick(applyDraftMapClick(draftForType('wet_crack'), A), B);
    const narrow = hazardDraftToFeatureCollection(draft, 'wet_crack');
    draft = resizeDraft(draft, 1);
    const wide = hazardDraftToFeatureCollection(draft, 'wet_crack');
    expect(area(wide)).toBeGreaterThan(area(narrow));
  });

  it('renders a placed circle as its metric footprint', () => {
    const draft = applyDraftMapClick(draftForType('open_water'), A);
    const fc = hazardDraftToFeatureCollection(draft, 'open_water');
    expect(fc.features.map((f) => f.properties?.role)).toEqual(['footprint', 'vertex']);
  });

  // Watching yourself draw a warning while marking a way *across* a ridge would be actively wrong,
  // so the draft carries `passage` into the same color expression saved hazards use (research §4).
  it('flags a ridge_crossing draft as a passage marker, not a danger', () => {
    const draft = applyDraftMapClick(draftForType('ridge_crossing'), A);
    for (const f of hazardDraftToFeatureCollection(draft, 'ridge_crossing').features) {
      expect(f.properties).toMatchObject({ passage: true, healing: false });
    }
    const danger = applyDraftMapClick(draftForType('open_water'), A);
    for (const f of hazardDraftToFeatureCollection(danger, 'open_water').features) {
      expect(f.properties).toMatchObject({ passage: false });
    }
  });

  /**
   * Vertex dots are feedback for taps a person made. A snapped shore band (A05b) is a buffered,
   * simplified shoreline arc — routinely 130+ corners nobody placed — and a dot on each one covers the
   * band it is supposed to be clarifying.
   */
  describe(`the ${DRAFT_VERTEX_DOT_LIMIT}-corner dot limit (A05b)`, () => {
    /** A ring of `n` corners around A, as a polygon draft. */
    function ringDraft(n: number): HazardDraft {
      return {
        geometryKind: 'polygon',
        vertices: Array.from({ length: n }, (_, i) => {
          const a = (2 * Math.PI * i) / n;
          return { lat: A.lat + 0.01 * Math.sin(a), lng: A.lng + 0.01 * Math.cos(a) };
        }),
        bufferMeters: 10,
      };
    }

    it('dots every corner of a hand-tapped ring', () => {
      const fc = hazardDraftToFeatureCollection(ringDraft(5), 'thawed_rotten');
      expect(fc.features.filter((f) => f.properties?.role === 'vertex')).toHaveLength(5);
    });

    it('drops the dots on a derived ring, keeping the footprint that is the honest preview', () => {
      const fc = hazardDraftToFeatureCollection(ringDraft(DRAFT_VERTEX_DOT_LIMIT + 1), 'thin_ice');
      // Nothing is lost: a ring this size is long past storable, so the footprint — the shape that
      // would actually be saved — is already on the map.
      expect(fc.features.map((f) => f.properties?.role)).toEqual(['footprint']);
    });

    it('keeps dotting right up to the limit', () => {
      const fc = hazardDraftToFeatureCollection(ringDraft(DRAFT_VERTEX_DOT_LIMIT), 'thin_ice');
      expect(fc.features.filter((f) => f.properties?.role === 'vertex')).toHaveLength(
        DRAFT_VERTEX_DOT_LIMIT,
      );
    });

    // The affordance the dots exist for is the one that must never be traded away: a single tap with
    // no shape yet has nothing but its dot.
    it('still shows the first tap of a line, which has no footprint yet', () => {
      const fc = hazardDraftToFeatureCollection(
        applyDraftMapClick(draftForType('pressure_ridge'), A),
        'pressure_ridge',
      );
      expect(fc.features.map((f) => f.properties?.role)).toEqual(['vertex']);
    });
  });
});

/**
 * The provisional/confirmed outline split (D54), which exists because `line-dasharray` accepts no
 * data expression — the native renderer refuses one and drops the property, taking the distinction
 * with it. The two layers are only correct if their filters *partition* the source: every hazard
 * drawn exactly once, no hazard drawn twice, and none dropped because a property was missing.
 */
describe('hazard outline filters', () => {
  /**
   * Just enough of MapLibre's filter grammar to evaluate the two expressions we ship — `==` / `!=`
   * over a `['get', key]`. A missing property is `undefined`, which is what the absent case tests.
   */
  function evaluate(filter: unknown[], properties: Record<string, unknown>): boolean {
    const [op, lhs, rhs] = filter as [string, ['get', string], unknown];
    const value = properties[lhs[1]];
    return op === '==' ? value === rhs : value !== rhs;
  }

  const cases: Array<[string, Record<string, unknown>]> = [
    ['a confirmed hazard', { provisional: false }],
    ['a provisional hazard', { provisional: true }],
    // Not reachable through `hazardsToFeatureCollection`, which always writes the property — this is
    // the defensive case, and the one where the two filters could silently disagree.
    ['a hazard missing the property', {}],
  ];

  for (const [label, properties] of cases) {
    it(`draws ${label} exactly once`, () => {
      const drawn = [PROVISIONAL_HAZARD_FILTER, CONFIRMED_HAZARD_FILTER].filter((f) =>
        evaluate(f, properties),
      );
      expect(drawn).toHaveLength(1);
    });
  }

  // The conservative direction: a solid outline claims independent confirmation, so anything that
  // isn't explicitly confirmed gets the soft dashed line (D3).
  it('treats a missing property as provisional, not confirmed', () => {
    expect(evaluate(PROVISIONAL_HAZARD_FILTER, {})).toBe(true);
  });

  it('keeps the dash pattern a literal, since an expression here is silently dropped', () => {
    expect(PROVISIONAL_DASH_ARRAY.every((n) => typeof n === 'number')).toBe(true);
  });
});

/** Crude bbox area of a feature collection — enough to compare a narrow band against a wide one. */
function area(fc: GeoJSON.FeatureCollection): number {
  const coords = fc.features.flatMap((f) =>
    f.geometry.type === 'Polygon' ? f.geometry.coordinates.flat() : [],
  );
  const lngs = coords.map(([lng]) => lng ?? 0);
  const lats = coords.map(([, lat]) => lat ?? 0);
  return (Math.max(...lngs) - Math.min(...lngs)) * (Math.max(...lats) - Math.min(...lats));
}
