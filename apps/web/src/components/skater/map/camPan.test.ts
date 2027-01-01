import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Rect } from '@/lib/lakeLabelLayout';
import { BESIDE_CARD, type CamOnScreen, type CamRoom, camPan } from './camPan';

const rect = (left: number, top: number, right: number, bottom: number): Rect => ({
  left,
  top,
  right,
  bottom,
});
const MARK = 16;
/** A camera at a point, its wedge reaching this far each way. */
const cam = (x: number, y: number, by: Partial<Rect> = {}): CamOnScreen => ({
  mark: rect(x - MARK, y - MARK, x + MARK, y + MARK),
  view: rect(
    x - Math.max(MARK, by.left ?? 0),
    y - Math.max(MARK, by.top ?? 0),
    x + Math.max(MARK, by.right ?? 0),
    y + Math.max(MARK, by.bottom ?? 0),
  ),
});
const moved = (r: Rect, [x, y]: readonly [number, number]): Rect =>
  rect(r.left + x, r.top + y, r.right + x, r.bottom + y);
const inside = (r: Rect, room: Rect) =>
  r.left >= room.left - 1e-6 &&
  r.top >= room.top - 1e-6 &&
  r.right <= room.right + 1e-6 &&
  r.bottom <= room.bottom + 1e-6;

/** A desktop's map with the plate at its lower left, and a phone's with a sheet over its foot. */
const DESK: CamRoom = {
  free: rect(40, 40, 900, 790),
  card: rect(16, 290, 544, 830),
  least: 16,
};
const PHONE: CamRoom = {
  free: rect(24, 24, 322, 800),
  card: rect(0, 330, 390, 844),
  least: 40,
};

describe('camPan', () => {
  it('moves nothing for a camera that’s clear already, above the card too', () => {
    expect(camPan(cam(700, 500, { right: 60 }), DESK)).toBeNull();
    expect(camPan(cam(200, 100, { right: 60 }), DESK)).toBeNull();
    expect(camPan(cam(200, 100, { top: 60 }), PHONE)).toBeNull();
  });

  it('brings one from under the card to a hundred px from it, by the shorter way', () => {
    expect(camPan(cam(500, 600), DESK)).toEqual([544 + BESIDE_CARD + MARK - 500, 0]);
    expect(camPan(cam(300, 300), DESK)).toEqual([0, 290 - BESIDE_CARD - MARK - 300]);
    expect(camPan(cam(200, 500), PHONE)).toEqual([0, 330 - BESIDE_CARD - MARK - 500]);
  });

  it('gives a wedge that looks at the card more room than one that looks away', () => {
    expect(camPan(cam(600, 600, { left: 60 }), DESK)?.[0]).toBe(104);
    expect(camPan(cam(600, 600, { right: 60 }), DESK)?.[0]).toBe(60);
  });

  it('comes nearer the card where there isn’t a hundred px to spare', () => {
    const low: CamRoom = { ...PHONE, card: rect(0, 180, 390, 844) };
    // 24 to 180 holds the 76 px of it, and 80 over.
    expect(camPan(cam(200, 300, { top: 60 }), low)).toEqual([0, 180 - 80 - MARK - 300]);
  });

  it('keeps the mark, and what fits of the wedge, where both can’t', () => {
    const narrow: CamRoom = { free: rect(0, 0, 100, 400), card: null, least: 0 };
    const by = camPan(cam(300, 200, { right: 200 }), narrow);
    expect(by).toEqual([-284, 0]);
  });

  it('leaves the map where it is when nowhere has room for the mark', () => {
    expect(camPan(cam(200, 600), { ...PHONE, card: rect(0, 50, 390, 844) })).toBeNull();
  });

  describe('wherever the camera is, and whatever is over the map', () => {
    const px = (min: number, max: number) => fc.integer({ min, max });
    const anyCam = fc
      .tuple(px(-2000, 3000), px(-2000, 3000), px(0, 90), px(0, 90), px(0, 90), px(0, 90))
      .map(([x, y, left, top, right, bottom]) => cam(x, y, { left, top, right, bottom }));
    const anyRoom = fc
      .tuple(px(320, 1800), px(300, 1200), px(0, 60), fc.boolean(), px(0, 100), px(0, 100))
      .map(([w, h, edge, phone, across, up]): CamRoom => {
        const top = h - (h * up) / 100;
        const right = phone ? w : (w * across) / 100;
        return {
          free: rect(edge, edge, w - edge, h - edge),
          card: rect(0, top, right, h),
          least: 16,
        };
      });
    const roomFor = ({ free, card, least }: CamRoom) =>
      [
        { ...free, left: Math.max(free.left, (card?.right ?? 0) + least) },
        { ...free, bottom: Math.min(free.bottom, (card?.top ?? 0) - least) },
      ] as const;
    const holds = (to: Rect) => to.right - to.left >= 2 * MARK && to.bottom - to.top >= 2 * MARK;

    it('the mark ends up clear of all of it, if there’s anywhere that is', () => {
      fc.assert(
        fc.property(anyCam, anyRoom, (at, room) => {
          const clear = roomFor(room).filter(holds);
          fc.pre(clear.length > 0);
          const mark = moved(at.mark, camPan(at, room) ?? [0, 0]);
          expect(clear.some((to) => inside(mark, to))).toBe(true);
        }),
      );
    });

    it('so does the whole wedge, wherever one side has room for it', () => {
      fc.assert(
        fc.property(anyCam, anyRoom, (at, room) => {
          const [w, h] = [at.view.right - at.view.left, at.view.bottom - at.view.top];
          const clear = roomFor(room).filter(
            (to) => to.right - to.left >= w && to.bottom - to.top >= h,
          );
          fc.pre(clear.length > 0);
          const view = moved(at.view, camPan(at, room) ?? [0, 0]);
          expect(clear.some((to) => inside(view, to))).toBe(true);
        }),
      );
    });

    it('once is enough: it never moves again from where it put it', () => {
      fc.assert(
        fc.property(anyCam, anyRoom, (at, room) => {
          const by = camPan(at, room);
          fc.pre(by !== null);
          const there = { mark: moved(at.mark, by ?? [0, 0]), view: moved(at.view, by ?? [0, 0]) };
          const again = camPan(there, room) ?? [0, 0];
          expect(Math.hypot(...again)).toBeLessThan(1e-6);
        }),
      );
    });

    it('never goes farther than it takes: a px less along either axis isn’t clear', () => {
      fc.assert(
        fc.property(anyCam, anyRoom, (at, room) => {
          const by = camPan(at, room);
          fc.pre(by !== null);
          const [x, y] = by ?? [0, 0];
          const short = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - 1);
          for (const less of [
            [short(x), y],
            [x, short(y)],
          ] as const) {
            if (less[0] === x && less[1] === y) continue;
            const there = { mark: moved(at.mark, less), view: moved(at.view, less) };
            expect(camPan(there, room)).not.toBeNull();
          }
        }),
      );
    });
  });
});
