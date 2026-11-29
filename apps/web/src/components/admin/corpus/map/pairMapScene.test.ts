import { describe, expect, it } from 'vitest';

import { bayMapView, pairMapState } from './CorpusPairMap';
import {
  HEBRON_BAY,
  HEBRON_MARSH,
  MOORE_RESERVOIR,
  MOORE_RESERVOIR_OSM,
  NEWFOUND_LAKE,
} from './pairMapFixtures';
import { BAY_MAP_GROW, bayMapScene, pairMapScene, pairStyle } from './pairMapScene';

const A = { id: 'wba', name: 'Moore Reservoir', outline: MOORE_RESERVOIR_OSM };
const B = { id: 'wbb', name: 'Moore Reservoir', outline: MOORE_RESERVOIR };
const BAY = { id: 'wbbay', name: 'Hebron Bay', outline: HEBRON_BAY };
const LAKE = { id: 'wblake', name: 'Newfound Lake', outline: NEWFOUND_LAKE };
const MARSH = { id: 'wbmarsh', name: 'Hebron Marsh', outline: HEBRON_MARSH };

const styles = (view: ReturnType<typeof pairMapScene>) =>
  view.scene.items.map((i) => [i.id, i.kind === 'outline' ? i.style : i.kind]);

describe('the pair’s map (OutlinePair)', () => {
  it('draws the side on top as the shore and the other dashed over it; the switch swaps them', () => {
    expect(styles(pairMapScene({ a: A, b: B, top: 'a' }))).toEqual([
      ['a:wba', 'body'],
      ['b:wbb', 'candidate'],
    ]);
    expect(styles(pairMapScene({ a: A, b: B, top: 'b' }))).toEqual([
      ['a:wba', 'candidate'],
      ['b:wbb', 'body'],
    ]);
    expect(pairStyle('a', 'a')).toBe('body');
    expect(pairStyle('b', 'a')).toBe('candidate');
  });

  it('frames both outlines together; no reach past them', () => {
    const view = pairMapScene({ a: A, b: B, top: 'a' });
    const rings = [MOORE_RESERVOIR, MOORE_RESERVOIR_OSM].flatMap((p) => p.coordinates[0] ?? []);
    for (const [lng, lat] of rings as [number, number][]) {
      expect(lng).toBeGreaterThanOrEqual(view.frame.minLng);
      expect(lng).toBeLessThanOrEqual(view.frame.maxLng);
      expect(lat).toBeGreaterThanOrEqual(view.frame.minLat);
      expect(lat).toBeLessThanOrEqual(view.frame.maxLat);
    }
    expect(view.reach).toBeNull();
  });

  it('names each side in the legend by the stroke it is drawn in, the overlap under it', () => {
    const view = pairMapScene({
      a: A,
      b: B,
      top: 'b',
      labels: { a: 'A · OSM', b: 'B · NHD' },
      caption: 'Overlap 91 %',
    });
    expect(view.legend).toEqual([
      { label: 'A · OSM', stroke: { kind: 'outline', style: 'candidate' } },
      { label: 'B · NHD', stroke: { kind: 'outline', style: 'body' } },
    ]);
    expect(view.caption).toBe('Overlap 91 %');
    expect(pairMapScene({ a: A, b: B, top: 'a' }).legend).toEqual([]);
  });

  it('refuses to frame nothing', () => {
    const empty = { id: 'x', name: '', outline: { type: 'Polygon', coordinates: [] } } as never;
    expect(() => pairMapScene({ a: empty, b: empty, top: 'a' })).toThrow();
  });
});

describe('the orphan bay’s map', () => {
  it('draws the bay dashed over the holder picked (the shore) and the others quiet', () => {
    const view = bayMapScene({ bay: BAY, holders: [LAKE, MARSH], picked: 'wblake' });
    expect(styles(view)).toEqual([
      ['holder:wblake', 'body'],
      ['holder:wbmarsh', 'neighbor'],
      ['bay:wbbay', 'candidate'],
    ]);
    // Nothing picked: every holder quiet.
    expect(
      styles(bayMapScene({ bay: BAY, holders: [LAKE], picked: null })).map((s) => s[1]),
    ).toEqual(['neighbor', 'candidate']);
  });

  it('frames the bay with half its size round it; the holders only widen the reach', () => {
    const view = bayMapScene({ bay: BAY, holders: [LAKE], picked: 'wblake' });
    expect(BAY_MAP_GROW).toBe(0.5);
    // Newfound Lake runs miles south of the bay: inside the reach, outside the frame.
    const lakeSouth = Math.min(...(NEWFOUND_LAKE.coordinates[0] ?? []).map((c) => c[1] as number));
    expect(view.frame.minLat).toBeGreaterThan(lakeSouth);
    expect(view.reach?.minLat).toBeLessThanOrEqual(lakeSouth);
    expect(bayMapScene({ bay: BAY, holders: [], picked: null }).reach).toBeNull();
  });

  it('names the bay, the pick and each other holder in the legend, nothing on the water', () => {
    const view = bayMapScene({
      bay: BAY,
      holders: [LAKE, MARSH],
      picked: 'wblake',
      labels: { bay: 'Hebron Bay · 112 ac', picked: 'Newfound Lake · the shore' },
    });
    expect(view.legend).toEqual([
      { label: 'Hebron Bay · 112 ac', stroke: { kind: 'outline', style: 'candidate' } },
      { label: 'Newfound Lake · the shore', stroke: { kind: 'outline', style: 'body' } },
      { label: 'Hebron Marsh', stroke: { kind: 'outline', style: 'neighbor' } },
    ]);
    expect(view.scene.items.every((i) => i.kind === 'outline')).toBe(true);
    // A holder with no outline isn't drawn, or named.
    const bare = {
      id: 'wbbare',
      name: 'Bare',
      outline: { type: 'Polygon', coordinates: [] },
    } as never;
    expect(
      bayMapScene({ bay: BAY, holders: [bare], picked: null, labels: { bay: 'x' } }).legend,
    ).toEqual([{ label: 'x', stroke: { kind: 'outline', style: 'candidate' } }]);
  });
});

/** `waterBodies.get`'s answer for a body with the given outline. */
const got = (id: string, polygon: unknown) =>
  ({ available: true, body: { _id: id, name: id, polygon } }) as never;
const failed = { failed: true, pending: false, retry: () => {} } as const;

describe('the maps’ reads, as their states', () => {
  it('a pair waits for both sides; either failing says so; either missing draws no map', () => {
    expect(pairMapState(undefined, got('b', MOORE_RESERVOIR))).toBeUndefined();
    expect(pairMapState(got('a', MOORE_RESERVOIR_OSM), failed)).toBe(failed);
    expect(pairMapState(failed, undefined)).toBe(failed);
    expect(pairMapState(got('a', MOORE_RESERVOIR_OSM), { available: false } as never)).toBeNull();
    expect(pairMapState(null as never, got('b', MOORE_RESERVOIR))).toBeNull();
    const both = pairMapState(
      got('a', MOORE_RESERVOIR_OSM),
      got('b', MOORE_RESERVOIR),
      { a: 'A', b: 'B' },
      'Overlap 91 %',
    );
    expect(both).toMatchObject({ a: { id: 'a' }, b: { id: 'b' }, caption: 'Overlap 91 %' });
  });

  it('a bay’s map: the bay decides it; a holder failing or gone is simply not drawn', () => {
    expect(bayMapView(undefined, [], null)).toBeUndefined();
    expect(bayMapView(failed, [], null)).toBe(failed);
    expect(bayMapView({ available: false } as never, [], null)).toBeNull();
    const view = bayMapView(
      got('bay', HEBRON_BAY),
      [got('lake', NEWFOUND_LAKE), failed, undefined, { available: false } as never],
      'lake',
      { bay: 'Hebron Bay' },
    );
    expect(view && 'scene' in view && view.scene.items.map((i) => i.id)).toEqual([
      'holder:lake',
      'bay:bay',
    ]);
  });
});
