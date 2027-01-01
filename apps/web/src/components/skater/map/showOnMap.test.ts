import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '@/lib/lakeLabelLayout';
import { inPlainView, MARK_FACE, onceStill, panToShow, showOnMap } from './showOnMap';

const SIZE = { width: 1000, height: 800 };
/** The point's place once the map has panned `by`. */
const panned = (at: { x: number; y: number }, [x, y]: [number, number]) => ({
  x: at.x - x,
  y: at.y - y,
});

describe('inPlainView', () => {
  it('is all of the mark’s face, on the map and under nothing', () => {
    expect(inPlainView({ x: 500, y: 400 }, SIZE, [])).toBe(true);
    expect(inPlainView({ x: MARK_FACE, y: 400 }, SIZE, [])).toBe(true);
    expect(inPlainView({ x: MARK_FACE - 1, y: 400 }, SIZE, [])).toBe(false);
    expect(inPlainView({ x: 500, y: 801 }, SIZE, [])).toBe(false);
    const dock = { left: 940, top: 0, right: 1000, bottom: 300 };
    expect(inPlainView({ x: 935, y: 100 }, SIZE, [dock])).toBe(false);
    expect(inPlainView({ x: 925, y: 100 }, SIZE, [dock])).toBe(true);
  });
});

describe('panToShow', () => {
  it('moves nothing for a mark in plain view, however near the edge', () => {
    expect(panToShow({ x: 15, y: 400 }, SIZE, [])).toBeNull();
  });

  it('slides one off the edge just onto the map, straight across', () => {
    expect(panToShow({ x: 1300, y: 400 }, SIZE, [])).toEqual([340, 0]);
    expect(panToShow({ x: 500, y: -60 }, SIZE, [])).toEqual([0, -100]);
  });

  it('slides one under something out beside it, the shortest way', () => {
    const dock = { left: 940, top: 0, right: 1000, bottom: 300 };
    expect(panToShow({ x: 960, y: 100 }, SIZE, [dock])).toEqual([48, 0]);
    const plate = { left: 0, top: 740, right: 600, bottom: 800 };
    expect(panToShow({ x: 300, y: 770 }, SIZE, [plate])).toEqual([0, 58]);
  });

  it('keeps it on the strip of map a phone’s sheet leaves, however low that is', () => {
    for (const shows of [25, 48, 66, 80, 120]) {
      const sheet = { left: 0, top: shows, right: 360, bottom: 360 };
      const dock = { left: 300, top: 16, right: 344, bottom: 200 };
      const phone = { width: 360, height: 360 };
      for (const at of [
        { x: 180, y: 200 },
        { x: 320, y: 20 },
        { x: -40, y: 500 },
      ]) {
        const by = panToShow(at, phone, [sheet, dock]);
        expect(by, `${shows}`).not.toBeNull();
        if (by) expect(inPlainView(panned(at, by), phone, [sheet, dock]), `${shows}`).toBe(true);
      }
    }
  });

  it('takes the middle where nothing leaves room round it', () => {
    const all = { left: 0, top: 0, right: 1000, bottom: 800 };
    expect(panToShow({ x: 1300, y: 400 }, SIZE, [all])).toEqual([800, 0]);
  });

  it('wherever the mark is and whatever lies over the map, it ends up in plain view', () => {
    const cover = fc
      .record({
        left: fc.integer({ min: 0, max: 900 }),
        top: fc.integer({ min: 0, max: 700 }),
        width: fc.integer({ min: 1, max: 260 }),
        height: fc.integer({ min: 1, max: 260 }),
      })
      .map(
        ({ left, top, width, height }): Rect => ({
          left,
          top,
          right: left + width,
          bottom: top + height,
        }),
      );
    fc.assert(
      fc.property(
        fc.integer({ min: -4000, max: 4000 }),
        fc.integer({ min: -4000, max: 4000 }),
        // Two can't fill a map this size, so there's always room.
        fc.array(cover, { maxLength: 2 }),
        (x, y, covers) => {
          const at = { x, y };
          const by = panToShow(at, SIZE, covers);
          expect(by === null).toBe(inPlainView(at, SIZE, covers));
          if (by !== null) expect(inPlainView(panned(at, by), SIZE, covers)).toBe(true);
        },
      ),
    );
  });
});

/** A map that says it's moving until it's told to stop. */
function slidingMap(moving = false) {
  const stops = new Set<() => void>();
  const container = { clientWidth: SIZE.width, clientHeight: SIZE.height };
  return {
    getContainer: () => container,
    on: (_event: string, then: () => void) => stops.add(then),
    off: (_event: string, then: () => void) => stops.delete(then),
    panBy: vi.fn(),
    isMoving: () => moving,
    stop: () => {
      for (const then of [...stops]) then();
    },
    stops,
  };
}

describe('showOnMap', () => {
  it('pans to a mark that’s out of view, and leaves the map be for one that isn’t or isn’t there', () => {
    const map = slidingMap();
    showOnMap(map, { x: 500, y: 400 }, []);
    showOnMap(map, undefined, []);
    expect(map.panBy).not.toHaveBeenCalled();
    showOnMap(map, { x: 1300, y: 400 }, []);
    expect(map.panBy).toHaveBeenCalledExactlyOnceWith([340, 0]);
  });
});

describe('showOnMap, on a map that isn’t on the page', () => {
  it('moves nothing', () => {
    const map = { ...slidingMap(), getContainer: () => ({ clientWidth: 0, clientHeight: 0 }) };
    showOnMap(map, { x: 20, y: 20 }, []);
    expect(map.panBy).not.toHaveBeenCalled();
  });
});

describe('onceStill', () => {
  it('is at once on a map at rest', () => {
    const then = vi.fn();
    onceStill(slidingMap(), then)();
    expect(then).toHaveBeenCalledOnce();
  });

  it('waits for one that’s moving, once', () => {
    const map = slidingMap(true);
    const then = vi.fn();
    onceStill(map, then);
    expect(then).not.toHaveBeenCalled();
    map.stop();
    map.stop();
    expect(then).toHaveBeenCalledOnce();
  });

  it('never, where somebody takes hold of the map before it has stopped', () => {
    for (const hold of ['mousedown', 'touchstart']) {
      const heard = new Map<string, () => void>();
      const map = {
        ...slidingMap(true),
        on: (event: string, then: () => void) => heard.set(event, then),
        off: (event: string) => heard.delete(event),
      };
      const then = vi.fn();
      onceStill(map, then);
      heard.get(hold)?.();
      heard.get('moveend')?.();
      expect(then, hold).not.toHaveBeenCalled();
      expect(heard.size).toBe(0);
    }
  });

  it('can be called off', () => {
    const map = slidingMap(true);
    const then = vi.fn();
    onceStill(map, then)();
    map.stop();
    expect(then).not.toHaveBeenCalled();
    expect(map.stops.size).toBe(0);
  });
});
