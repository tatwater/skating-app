import { describe, expect, it } from 'vitest';

import { CHAMPLAIN_OUTLINE } from './lakeCardFixtures';
import { outlinePath } from './outlinePath';

describe('a lake’s outline thumbnail', () => {
  it('fits the outline inside the square with room round it, north up', () => {
    const d = outlinePath(CHAMPLAIN_OUTLINE, 118);
    const nums = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    expect(nums.length).toBeGreaterThan(10);
    for (const n of nums) {
      expect(n).toBeGreaterThanOrEqual(118 * 0.08 - 0.1);
      expect(n).toBeLessThanOrEqual(118 * 0.92 + 0.1);
    }
    // Champlain runs north–south: its longer span fills the height.
    const ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(118 * 0.8);
  });

  it('draws nothing for an outline with no points, and drops a ring too short', () => {
    expect(outlinePath({ type: 'Polygon', coordinates: [] }, 118)).toBe('');
    expect(
      outlinePath(
        {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
              ],
            ],
            [[[5, 5]]],
          ],
        },
        100,
      ).match(/M/g),
    ).toHaveLength(1);
  });
});
