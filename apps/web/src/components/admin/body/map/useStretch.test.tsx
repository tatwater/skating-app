import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useStretch } from './useStretch';

/** The camera's reach while a tool's point is far from its body. */

const POND = { minLat: 43, maxLat: 43.01, minLng: -72.01, maxLng: -72 };
const NEAR = { lat: 43.015, lng: -72.005 };
const TRAILHEAD = { lat: 43.05, lng: -72.005 };

describe('useStretch', () => {
  it('goes out to a point past the fence, and stays out for the body', () => {
    type P = { bbox: typeof POND; points: ({ lat: number; lng: number } | null | undefined)[] };
    const { result, rerender } = renderHook(({ bbox, points }: P) => useStretch(bbox, points), {
      initialProps: { bbox: POND, points: [null, undefined] } as P,
    });
    expect(result.current).toBeNull();
    rerender({ bbox: POND, points: [NEAR, null] });
    expect(result.current).toBeNull();
    rerender({ bbox: POND, points: [NEAR, TRAILHEAD] });
    const out = result.current;
    expect(out).toEqual({ ...POND, maxLat: TRAILHEAD.lat });
    // The task over, the map isn't pulled back; the same box, so nothing is framed again.
    rerender({ bbox: POND, points: [null, null] });
    expect(result.current).toBe(out);
    // Another body starts from its own.
    rerender({ bbox: { ...POND, minLat: 42.99 }, points: [null, null] });
    expect(result.current).toBeNull();
  });
});
