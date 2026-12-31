import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { stillSurface } from '@/lib/mapSurface';
import type { LngLatBox } from './instrumentFeatures';
import { reachOf } from './instrumentFeatures';
import { boxAround, furthestOut, heldOver, LEAST_OF_PANE, PAST_THE_EDGE } from './lakeLimits';

const ROOM = { top: 84, right: 48, bottom: 54, left: 48 };
const LONG: LngLatBox = [
  [-69.2, 45.6],
  [-69.1, 45.62],
];

/** The lake in the pane, px. */
const drawn = (
  [[w, s], [e, n]]: LngLatBox,
  pane: { width: number; height: number },
  camera: { center: { lng: number; lat: number }; zoom: number },
) => {
  const still = stillSurface(pane.width, pane.height, camera);
  const [nw, se] = [still.project([w, n]), still.project([e, s])];
  return { left: nw.x, top: nw.y, right: se.x, bottom: se.y };
};

const paneArb = fc.record({
  width: fc.integer({ min: 200, max: 2400 }),
  height: fc.integer({ min: 150, max: 1600 }),
});
/** Lakes from some 30 m to 100 km, anywhere we draw them. */
const lakeArb = fc
  .record({
    w: fc.double({ min: -100, max: -60, noNaN: true }),
    s: fc.double({ min: 30, max: 60, noNaN: true }),
    dx: fc.double({ min: 0.0004, max: 1, noNaN: true }),
    dy: fc.double({ min: 0.0004, max: 1, noNaN: true }),
  })
  .map(
    ({ w, s, dx, dy }): LngLatBox => [
      [w, s],
      [w + dx, s + dy],
    ],
  );

describe('how far out the map goes', () => {
  it('leaves the lake a third of the pane, by whichever way it fills more of it', () => {
    fc.assert(
      fc.property(lakeArb, paneArb, (lake, pane) => {
        const [[w, s], [e, n]] = lake;
        const center = { lng: (w + e) / 2, lat: (s + n) / 2 };
        // With no room asked round it, only the third counts.
        const zoom = furthestOut(lake, lake, pane, { top: 0, right: 0, bottom: 0, left: 0 });
        const box = drawn(lake, pane, { center, zoom });
        const share = Math.max(
          (box.right - box.left) / pane.width,
          (box.bottom - box.top) / pane.height,
        );
        expect(share).toBeCloseTo(LEAST_OF_PANE, 6);
      }),
    );
  });

  it('goes further for a lot up the road, till that’s in the pane too', () => {
    const pane = { width: 1000, height: 700 };
    const near = furthestOut(LONG, LONG, pane, ROOM);
    const reach = boxAround(LONG, [{ lat: 45.9, lng: -69.15 }]);
    const far = furthestOut(LONG, reach, pane, ROOM);
    expect(far).toBeLessThan(near);
    const center = { lng: -69.15, lat: 45.76 };
    const box = drawn(reach, pane, { center, zoom: far });
    expect(box.bottom - box.top).toBeLessThanOrEqual(700 - 84 - 54 + 1);
  });
});

describe('how far the map is dragged', () => {
  const anywhere = fc.record({
    lng: fc.double({ min: -170, max: 170, noNaN: true }),
    lat: fc.double({ min: -80, max: 80, noNaN: true }),
  });

  it('always leaves a quarter of the pane on the lake’s box, or all of it where it’s smaller', () => {
    fc.assert(
      fc.property(
        lakeArb,
        paneArb,
        anywhere,
        fc.double({ min: 0, max: 6, noNaN: true }),
        (lake, pane, asked, closer) => {
          const zoom = Math.min(22, furthestOut(lake, lake, pane, ROOM) + closer);
          const center = heldOver(lake, pane, asked, zoom);
          const box = drawn(lake, pane, { center, zoom });
          const seen = (from: number, to: number, size: number) =>
            Math.min(to, size) - Math.max(from, 0);
          for (const [from, to, size] of [
            [box.left, box.right, pane.width],
            [box.top, box.bottom, pane.height],
          ] as const) {
            expect(seen(from, to, size)).toBeGreaterThanOrEqual(
              Math.min(to - from, size * PAST_THE_EDGE) - 0.5,
            );
          }
        },
      ),
    );
  });

  it('lets go of nothing inside the lake', () => {
    const at = { lng: -69.12, lat: 45.615 };
    expect(heldOver(LONG, { width: 1000, height: 700 }, at, 15)).toBe(at);
  });

  it('has nothing to say of a pane with no size', () => {
    const at = { lng: 10, lat: 10 };
    expect(heldOver(LONG, { width: 0, height: 700 }, at, 15)).toBe(at);
  });
});

describe('what the map can get to', () => {
  it('is the lake, its launches and lots, what’s chosen, the photos and the track', () => {
    const pins = [
      { id: 'l', coord: { lat: 45.7, lng: -69.15 }, name: '', kind: 'parking' as const },
    ];
    expect(
      reachOf(LONG, {
        pins,
        chosen: [{ lat: 45.61, lng: -69.3 }],
        track: [
          [-69.15, 45.5],
          [-69, 45.61],
        ],
      }),
    ).toEqual([
      [-69.3, 45.5],
      [-69, 45.7],
    ]);
    const photos = [{ id: 'p', coord: { lat: 45.8, lng: -69.15 } }];
    expect(reachOf(LONG, { pins: [], photos, point: { lat: 45.61, lng: -69.4 } })).toEqual([
      [-69.4, 45.6],
      [-69.1, 45.8],
    ]);
    expect(reachOf(LONG, { pins: [] })).toEqual(LONG);
    expect(reachOf(null, { pins })).toBeNull();
  });
});
