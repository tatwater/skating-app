import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  dragAxis,
  fitted,
  inBounds,
  MAX_ZOOM,
  swipeCloses,
  swipeStep,
  WHOLE,
  zoomAbout,
} from './photoGestures';

const side = fc.double({ min: 40, max: 4000, noNaN: true });
const box = fc.record({ width: side, height: side });
const at = fc.double({ min: -3000, max: 3000, noNaN: true });
const point = fc.record({ x: at, y: at });
const view = fc.record({ scale: fc.double({ min: 1, max: MAX_ZOOM, noNaN: true }), x: at, y: at });

describe('fitted', () => {
  it('fits the whole photo, touching the stage one way, in its own shape', () => {
    fc.assert(
      fc.property(box, box, (photo, stage) => {
        const fit = fitted(photo, stage);
        expect(fit.width).toBeLessThanOrEqual(stage.width * 1.000001);
        expect(fit.height).toBeLessThanOrEqual(stage.height * 1.000001);
        expect(
          Math.min(Math.abs(fit.width - stage.width), Math.abs(fit.height - stage.height)),
        ).toBeLessThan(0.001);
        expect(fit.width / fit.height / (photo.width / photo.height)).toBeCloseTo(1, 5);
      }),
    );
  });

  it('is the stage while the photo’s size isn’t known', () => {
    expect(fitted({ width: 0, height: 0 }, { width: 390, height: 600 })).toEqual({
      width: 390,
      height: 600,
    });
  });
});

describe('inBounds', () => {
  it('never lets an edge of a photo come in past the stage’s, nor zooms past its limits', () => {
    fc.assert(
      fc.property(view, box, box, (v, photo, stage) => {
        const fit = fitted(photo, stage);
        const kept = inBounds({ ...v, scale: v.scale * 2 - 1 }, fit, stage);
        expect(kept.scale).toBeGreaterThanOrEqual(1);
        expect(kept.scale).toBeLessThanOrEqual(MAX_ZOOM);
        const room = (fit.width * kept.scale - stage.width) / 2;
        expect(Math.abs(kept.x)).toBeLessThanOrEqual(Math.max(0, room) + 1e-6);
      }),
    );
  });

  it('brings a photo at rest to the middle', () => {
    const stage = { width: 390, height: 600 };
    expect(inBounds({ scale: 0.5, x: -80, y: 200 }, fitted(stage, stage), stage)).toEqual(WHOLE);
  });
});

describe('zoomAbout', () => {
  it('keeps what was under the fingers under them', () => {
    fc.assert(
      fc.property(view, fc.double({ min: 1, max: MAX_ZOOM, noNaN: true }), point, (v, scale, p) => {
        const next = zoomAbout(v, scale, p);
        // The same spot of the photo, before and after.
        expect((p.x - next.x) / next.scale).toBeCloseTo((p.x - v.x) / v.scale, 4);
        expect((p.y - next.y) / next.scale).toBeCloseTo((p.y - v.y) / v.scale, 4);
      }),
    );
  });

  it('carries it along when the fingers move together', () => {
    expect(zoomAbout(WHOLE, 1, { x: 0, y: 0 }, { x: 30, y: -10 })).toEqual({
      scale: 1,
      x: 30,
      y: -10,
    });
  });
});

describe('what a drag meant', () => {
  it('waits until it has gone far enough to tell which way', () => {
    expect(dragAxis(4, 5)).toBeNull();
    expect(dragAxis(-20, 5)).toBe('across');
    expect(dragAxis(5, 20)).toBe('down');
  });

  it('steps for a long swipe or a quick one, and stays for a short slow one', () => {
    expect(swipeStep(-120, 900, 390)).toBe(1);
    expect(swipeStep(120, 900, 390)).toBe(-1);
    expect(swipeStep(-40, 60, 390)).toBe(1);
    expect(swipeStep(-40, 600, 390)).toBe(0);
    expect(swipeStep(-3, 1, 390)).toBe(0);
  });

  it('closes for a pull or a flick down, never for one up', () => {
    expect(swipeCloses(140, 900)).toBe(true);
    expect(swipeCloses(60, 80)).toBe(true);
    expect(swipeCloses(60, 900)).toBe(false);
    expect(swipeCloses(-300, 80)).toBe(false);
  });
});
