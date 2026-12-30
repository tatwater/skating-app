import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { keepInSight } from './keepInSight';

/** A map a px to the degree, `size` px: what's drawn, and where it's drawn after. */
function drawnOn(size: [number, number], points: [number, number][]) {
  const panBy = vi.fn();
  keepInSight(
    {
      project: ([x, y]: [number, number]) => ({ x, y }),
      getContainer: () => ({ clientWidth: size[0], clientHeight: size[1] }),
      panBy,
    } as never,
    {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } },
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'GeometryCollection', geometries: [] },
        },
      ],
    },
  );
  const [[dx, dy] = [0, 0]] = panBy.mock.calls[0] ?? [];
  return { moved: panBy.mock.calls.length > 0, at: points.map(([x, y]) => [x - dx, y - dy]) };
}

describe('keepInSight', () => {
  it('brings up a spot the pane shrank away from, and no further', () => {
    expect(drawnOn([390, 260], [[200, 380]])).toEqual({ moved: true, at: [[200, 228]] });
    expect(drawnOn([390, 260], [[-10, 100]])).toEqual({ moved: true, at: [[32, 100]] });
  });

  it('leaves the map alone where it can all be seen, or nothing is drawn', () => {
    expect(drawnOn([390, 260], [[200, 100]]).moved).toBe(false);
    expect(drawnOn([390, 260], []).moved).toBe(false);
  });

  it('leaves something longer than the pane as they have it while any of it shows', () => {
    // Zoomed in on one end of a ridge, and the pane got shorter.
    expect(
      drawnOn(
        [390, 260],
        [
          [150, 100],
          [2_000, 180],
        ],
      ).moved,
    ).toBe(false);
    expect(
      drawnOn(
        [390, 260],
        [
          [600, 100],
          [2_000, 180],
        ],
      ),
    ).toEqual({
      moved: true,
      at: [
        [-505, 100],
        [895, 180],
      ],
    });
  });

  it('whatever was drawn: all of it inside the pane, or some of it where it can’t all be', () => {
    const at = fc.tuple(fc.integer({ min: -900, max: 900 }), fc.integer({ min: -900, max: 900 }));
    fc.assert(
      fc.property(fc.array(at, { minLength: 1, maxLength: 6 }), (points) => {
        const size: [number, number] = [390, 260];
        const { at: after } = drawnOn(size, points);
        for (const axis of [0, 1] as const) {
          const along = after.map((p) => p[axis] as number);
          const [low, high] = [Math.min(...along), Math.max(...along)];
          if (high - low <= size[axis] - 64) {
            expect(low).toBeGreaterThanOrEqual(32);
            expect(high).toBeLessThanOrEqual(size[axis] - 32);
          } else {
            expect(low).toBeLessThanOrEqual(size[axis] - 32);
            expect(high).toBeGreaterThanOrEqual(32);
          }
        }
      }),
    );
  });
});
