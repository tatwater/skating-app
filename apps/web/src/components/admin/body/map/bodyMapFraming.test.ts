import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type BBoxLike, fitCamera, type Padding, stillSurface } from '@/lib/mapSurface';
import { MASCOMA_BBOX } from '../frame/mascomaFixtures';
import { fenceOf, frameInRealBox, stretchedTo } from './bodyMapFraming';

/** The console's room for its chrome (`FIT_PADDING`; that module needs MapLibre, this one Node). */
const CONSOLE_PADDING: Padding = { top: 30, right: 70, bottom: 90, left: 200 };

type Fence = [[number, number], [number, number]];

/**
 * A map that lands the camera as MapLibre's `mercatorConstrain` does under `maxBounds`: a view
 * taller or wider than the fence is zoomed in until it fits, and its center snapped to the fence's.
 */
class ConstrainedMap {
  zoom = 11;
  center = { lng: 0, lat: 0 };
  constructor(
    public fence: Fence,
    private box: { clientWidth: number; clientHeight: number },
  ) {}
  getContainer() {
    return this.box;
  }
  setMinZoom() {}
  setMaxZoom() {}
  setMaxBounds(fence: Fence) {
    this.fence = fence;
  }
  jumpTo({ center, zoom }: { center: [number, number]; zoom: number }) {
    const { clientWidth: w, clientHeight: h } = this.box;
    const [[west, south], [east, north]] = this.fence;
    // The fence's size in px at this zoom: an unproject's inverse, read off a still surface.
    const at = stillSurface(w, h, { center: { lng: center[0], lat: center[1] }, zoom });
    const nw = at.project([west, north]);
    const se = at.project([east, south]);
    const scale = Math.max(1, w / (se.x - nw.x), h / (se.y - nw.y));
    this.zoom = zoom + Math.log2(scale);
    this.center = { lng: center[0], lat: center[1] };
  }
}

describe('stretchedTo', () => {
  it('always fences the point in, leaves a fence that holds it alone, and never shrinks', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (dLat, dLng) => {
          const p = { lat: MASCOMA_BBOX.minLat + dLat, lng: MASCOMA_BBOX.minLng + dLng };
          const reach = stretchedTo(MASCOMA_BBOX, null, p);
          const [[west, south], [east, north]] = fenceOf(reach ?? MASCOMA_BBOX);
          expect(p.lng).toBeGreaterThanOrEqual(west);
          expect(p.lng).toBeLessThanOrEqual(east);
          expect(p.lat).toBeGreaterThanOrEqual(south);
          expect(p.lat).toBeLessThanOrEqual(north);
          expect(stretchedTo(MASCOMA_BBOX, reach, p)).toBe(reach);
          if (reach !== null) expect(reach.maxLng).toBeGreaterThanOrEqual(MASCOMA_BBOX.maxLng);
        },
      ),
    );
  });
});

describe('frameInRealBox', () => {
  it('frames the body at the console’s narrowest (a 316 × 830 map), not zoomed past it by the fence', () => {
    const box = { clientWidth: 316, clientHeight: 830 };
    const map = new ConstrainedMap(fenceOf(MASCOMA_BBOX), box);
    frameInRealBox(map, MASCOMA_BBOX, CONSOLE_PADDING, { current: null });
    const fit = fitCamera(MASCOMA_BBOX, 316, 830, CONSOLE_PADDING);
    expect(map.zoom).toBeCloseTo(fit.zoom, 6);
    // The body sits in the room the chrome leaves it: right of the rack, clear of the right edge.
    const at = stillSurface(316, 830, { center: map.center, zoom: map.zoom });
    const east = at.project([MASCOMA_BBOX.maxLng, MASCOMA_BBOX.minLat]).x;
    const west = at.project([MASCOMA_BBOX.minLng, MASCOMA_BBOX.minLat]).x;
    expect(west).toBeGreaterThanOrEqual(CONSOLE_PADDING.left - 1e-6);
    expect(east).toBeLessThanOrEqual(316 - CONSOLE_PADDING.right + 1e-6);
  });

  it('keeps the body’s own fence where the framed view already fits in it (the wide console)', () => {
    const map = new ConstrainedMap(fenceOf(MASCOMA_BBOX), { clientWidth: 656, clientHeight: 830 });
    frameInRealBox(map, MASCOMA_BBOX, CONSOLE_PADDING, { current: null });
    expect(map.fence).toEqual(fenceOf(MASCOMA_BBOX));
  });

  it('lands on the framing it computes, for any box and any body: the fence always holds the view', () => {
    const body = fc
      .record({
        lng: fc.double({ min: -170, max: 170, noNaN: true }),
        lat: fc.double({ min: -70, max: 70, noNaN: true }),
        w: fc.double({ min: 1e-4, max: 2, noNaN: true }),
        h: fc.double({ min: 1e-4, max: 2, noNaN: true }),
      })
      .map(
        ({ lng, lat, w, h }): BBoxLike => ({
          minLng: lng,
          maxLng: lng + w,
          minLat: lat,
          maxLat: lat + h,
        }),
      );
    // Boxes with room inside the chrome's padding, as every console map has (its narrowest is 316
    // wide). A box narrower than its padding fits the body into one pixel (`fitCamera`), a camera so
    // far out the view runs past the world's latitude limit, and the unprojected fence with it.
    const { top, right, bottom, left } = CONSOLE_PADDING;
    fc.assert(
      fc.property(
        body,
        fc.integer({ min: left + right + 16, max: 2400 }),
        fc.integer({ min: top + bottom + 16, max: 2400 }),
        (bbox, clientWidth, clientHeight) => {
          const box = { clientWidth, clientHeight };
          const map = new ConstrainedMap(fenceOf(bbox), box);
          frameInRealBox(map, bbox, CONSOLE_PADDING, { current: null });
          const fit = fitCamera(bbox, clientWidth, clientHeight, CONSOLE_PADDING);
          expect(map.zoom).toBeCloseTo(Math.min(17, fit.zoom), 6);
        },
      ),
    );
    // A box with no room inside the padding (a window narrower than any console) still gets a
    // fence MapLibre accepts — finite, latitudes in range — that holds the body's own.
    fc.assert(
      fc.property(
        body,
        fc.integer({ min: 1, max: left + right + 16 }),
        fc.integer({ min: 1, max: top + bottom + 16 }),
        (bbox, clientWidth, clientHeight) => {
          const map = new ConstrainedMap(fenceOf(bbox), { clientWidth, clientHeight });
          frameInRealBox(map, bbox, CONSOLE_PADDING, { current: null });
          const [[west, south], [east, north]] = map.fence;
          const [[bw, bs], [be, bn]] = fenceOf(bbox);
          for (const v of [west, south, east, north]) expect(Number.isFinite(v)).toBe(true);
          expect(south).toBeGreaterThanOrEqual(-90);
          expect(north).toBeLessThanOrEqual(90);
          expect(west).toBeLessThanOrEqual(bw);
          expect(south).toBeLessThanOrEqual(bs);
          expect(east).toBeGreaterThanOrEqual(be);
          expect(north).toBeGreaterThanOrEqual(bn);
        },
      ),
    );
  });
});
