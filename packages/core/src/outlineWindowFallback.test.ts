import type { FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { coveredFraction } from './geometry';
import { clipSubAreaToParent } from './subArea';

/**
 * **The window's fallback** (B01-7c): a clip against a lake narrowed to the shape's window can throw
 * on the window's cut edges, and then the clip runs against the whole lake — the same answer, never a
 * refusal the whole lake wouldn't give. The clipper is made to choke here: on the narrowed outline
 * (always a MultiPolygon) and, for the last case, on everything.
 */
const choke = vi.hoisted(() => ({ on: 'never' as 'never' | 'window' | 'always' }));
vi.mock('@turf/intersect', async (importOriginal) => {
  const real = ((await importOriginal()) as { default: (...args: unknown[]) => unknown }).default;
  return {
    default: (collection: FeatureCollection<Polygon | MultiPolygon>, ...rest: unknown[]) => {
      const against = collection.features[1]?.geometry.type;
      if (choke.on === 'always' || (choke.on === 'window' && against === 'MultiPolygon')) {
        throw new Error('the clipper choked');
      }
      return real(collection, ...rest);
    },
  };
});

const C = { lat: 44, lng: -72 };
const M = 111_320;
const KX = M * Math.cos((C.lat * Math.PI) / 180);
const ll = (x: number, y: number): Position => [C.lng + x / KX, C.lat + y / M];
const square = (x: number, y: number, r: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [ll(x - r, y - r), ll(x + r, y - r), ll(x + r, y + r), ll(x - r, y + r), ll(x - r, y - r)],
  ],
});

/** A 10 km lake; the bay straddles its east shore, so the clip removes about half of it. */
const LAKE = square(0, 0, 5000);
const BAY = square(5000, 0, 200);

afterEach(() => {
  choke.on = 'never';
});

describe('a clip whose window chokes the clipper', () => {
  it('clips against the whole lake instead, to the same outline and fraction', () => {
    const plain = clipSubAreaToParent(BAY, LAKE, 0);
    const plainFraction = coveredFraction(BAY, LAKE);
    choke.on = 'window';
    const fallen = clipSubAreaToParent(BAY, LAKE, 0);
    expect(fallen).toEqual(plain);
    expect(fallen.ok && fallen.clipped).toBe(true);
    expect(coveredFraction(BAY, LAKE)).toBe(plainFraction);
    expect(plainFraction).toBeCloseTo(0.5, 2);
  });

  it('refuses as a clip failure only when the whole lake chokes it too', () => {
    choke.on = 'always';
    expect(clipSubAreaToParent(BAY, LAKE, 0)).toEqual({
      ok: false,
      reason: 'clip_failed',
      retainedFraction: 0,
    });
    // The covered fraction has no refusal to give: the whole lake's throw is the caller's.
    expect(() => coveredFraction(BAY, LAKE)).toThrow('the clipper choked');
  });

  it('has nothing to fall back from when the lake already fits the window', () => {
    const pond = square(0, 0, 150);
    const over = square(0, 0, 200);
    choke.on = 'always';
    expect(clipSubAreaToParent(pond, over, 0)).toMatchObject({ ok: false, reason: 'clip_failed' });
    expect(() => coveredFraction(pond, over)).toThrow('the clipper choked');
  });
});
