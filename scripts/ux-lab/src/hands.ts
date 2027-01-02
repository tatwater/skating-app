/**
 * What a hand does to the glass or the mouse: presses, drags, pinches, wheel turns and dropped files.
 * Every one is Chrome's own input, sent to a point on the screen as a device would send it, so the page
 * decides what was hit. `lab start --control` runs the same hands on a page of the lab's own.
 */

import type { CDPSession, Page } from 'playwright';

export type Point = [number, number];

export interface Gesture {
  frames: number;
  gestureMs: number;
  worstFrameGapMs: number;
}

const FRAME_MS = 16;
/** How long each press of a double tap stays down, and the longest gap a computer takes for one. */
const TAP_MS = 40;
const DOUBLE_CLICK_MS = 500;
/** And the farthest apart in place, px. */
const DOUBLE_CLICK_PX = 4;
/** Two fingertips can't come closer than this, nor a hand spread much wider, in px from the middle. */
const FINGERS_CLOSE = 14;
const FINGERS_WIDE = 150;
/** The second finger of a pinch lands this long after the first. */
const SECOND_FINGER_MS = 24;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Hands {
  constructor(
    private page: Page,
    private cdp: CDPSession,
    private phone: boolean,
    private screen: { width: number; height: number },
  ) {}

  private touch(type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Point[]) {
    return this.cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 0.5 })),
    });
  }

  private mouse(
    type: 'mousePressed' | 'mouseReleased' | 'mouseMoved',
    x: number,
    y: number,
    down: boolean,
    clickCount = type === 'mouseMoved' ? 0 : 1,
  ) {
    return this.cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: type === 'mouseMoved' && !down ? 'none' : 'left',
      buttons: down ? 1 : 0,
      clickCount,
    });
  }

  private begin = () => this.page.evaluate('window.__uxlab?.gestureBegin()');
  private end = async () => (await this.page.evaluate('window.__uxlab?.gestureEnd()')) as Gesture;

  hover([x, y]: Point) {
    return this.mouse('mouseMoved', x, y, false);
  }

  async press([x, y]: Point, holdMs: number): Promise<void> {
    if (this.phone) {
      await this.touch('touchStart', [[x, y]]);
      await sleep(holdMs);
      await this.touch('touchEnd', []);
      return;
    }
    await this.mouse('mouseMoved', x, y, false);
    await this.mouse('mousePressed', x, y, true);
    await sleep(holdMs);
    await this.mouse('mouseReleased', x, y, false);
  }

  /**
   * Two presses, the second landing `gapMs` after the first, where it was or at a point of its own, as
   * two taps in a hurry are. They are sent on the clock and only their answers waited for at the end, as
   * a finger doesn't wait for the page: answered one by one, a slow page would stretch the gap by as long
   * as it took. Answers the gap as it was sent; what the page heard is its own to say (`instrument.js`).
   */
  async twice(a: Point, gapMs: number, b: Point = a): Promise<number> {
    if (!this.phone) await this.hover(a);
    // A computer calls a slower second click, or one somewhere else, a click of its own. For a finger
    // the page decides.
    const close = Math.hypot(b[0] - a[0], b[1] - a[1]) <= DOUBLE_CLICK_PX;
    const second = gapMs <= DOUBLE_CLICK_MS && close ? 2 : 1;
    const down = ([x, y]: Point, n: number) =>
      this.phone ? this.touch('touchStart', [[x, y]]) : this.mouse('mousePressed', x, y, true, n);
    const up = ([x, y]: Point, n: number) =>
      this.phone ? this.touch('touchEnd', []) : this.mouse('mouseReleased', x, y, false, n);
    const from = Date.now();
    let apart = 0;
    const answers: Promise<unknown>[] = [];
    const at = async (ms: number, send: () => Promise<unknown>) => {
      await sleep(Math.max(0, from + ms - Date.now()));
      const answer = send();
      // Heard at the end; until then a page that went away must not bring the lab down.
      answer.catch(() => {});
      answers.push(answer);
    };
    await at(0, () => down(a, 1));
    await at(TAP_MS, () => up(a, 1));
    if (!this.phone && b !== a) await at(TAP_MS, () => this.hover(b));
    await at(gapMs, () => {
      apart = Date.now() - from;
      return down(b, second);
    });
    await at(gapMs + TAP_MS, () => up(b, second));
    await Promise.all(answers);
    return apart;
  }

  async longpress([x, y]: Point, ms: number): Promise<void> {
    if (!this.phone) return this.press([x, y], ms);
    // Chrome's own gesture: plain touch events held still end in a click, which a phone never does.
    await this.cdp.send('Input.synthesizeTapGesture', {
      x,
      y,
      duration: ms,
      gestureSourceType: 'touch',
    });
  }

  /**
   * One finger, two, or the held mouse along a path, a point a frame. A hand doesn't wait for the page
   * to catch up, so the moves are sent on the clock and only their answers are waited for at the end.
   */
  private async along(
    path: readonly Point[][],
    ms: number,
    holdMs: number,
    /** Still before it lifts, this long; null lets go while moving. */
    restMs: number | null,
  ): Promise<Gesture> {
    const first = path[0];
    const last = path.at(-1);
    if (!first?.[0] || !last?.[0]) throw new Error('Nowhere to go.');
    const [x, y] = first[0];
    if (this.phone) {
      // Fingers land one after another, as they do on glass.
      for (let n = 1; n <= first.length; n++) {
        if (n > 1) await sleep(SECOND_FINGER_MS);
        await this.touch('touchStart', first.slice(0, n));
      }
    } else {
      await this.mouse('mouseMoved', x, y, false);
      await this.mouse('mousePressed', x, y, true);
    }
    await sleep(holdMs);
    // Counted from the first move: the hold is stillness.
    await this.begin();
    const answers: Promise<unknown>[] = [];
    const from = Date.now();
    for (const [i, at] of path.slice(1).entries()) {
      const due = from + ((i + 1) * ms) / (path.length - 1);
      await sleep(Math.max(0, due - Date.now()));
      const [mx, my] = at[0] as Point;
      answers.push(
        this.phone ? this.touch('touchMove', at) : this.mouse('mouseMoved', mx, my, true),
      );
    }
    const [lx, ly] = last[0];
    const lift = () =>
      this.phone ? this.touch('touchEnd', []) : this.mouse('mouseReleased', lx, ly, false);
    // Sent behind the last move without waiting for the page: a wait would be a rest, and throw nothing.
    if (restMs === null) answers.push(lift());
    await Promise.all(answers);
    const gesture = await this.end();
    if (restMs !== null) {
      // A finger that rests before it lifts throws nothing: the page stops where it was put.
      await sleep(restMs);
      await lift();
    }
    return gesture;
  }

  /** A flick: at one speed to the end, and let go there. */
  swipe(a: Point, b: Point, ms: number): Promise<Gesture> {
    const n = Math.max(2, Math.round(ms / FRAME_MS));
    const path = Array.from({ length: n + 1 }, (_, i): Point[] => [
      [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n],
    ]);
    return this.along(path, ms, 0, null);
  }

  drag(a: Point, b: Point, ms: number, holdMs: number, restMs = 60): Promise<Gesture> {
    const n = Math.max(2, Math.round(ms / FRAME_MS));
    const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
    const path = Array.from({ length: n + 1 }, (_, i): Point[] => {
      const t = ease(i / n);
      return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]];
    });
    return this.along(path, ms, holdMs, restMs);
  }

  /**
   * Two fingers on a slant, moving apart or together around a point. They keep to the thing the point is
   * on: a hand pinching a map doesn't put a finger on the panel below it. A pin under a finger is left
   * under it, since a hand can't help that. Answers whether both ended up on the same thing.
   */
  async pinch([x, y]: Point, factor: number): Promise<Gesture & { together: boolean }> {
    const { width, height } = this.screen;
    const edge = (Math.min(x, width - x, y, height - y) - 6) / Math.SQRT1_2;
    const reach = Math.max(FINGERS_CLOSE * 2, Math.min(FINGERS_WIDE, edge));
    const room = (await this.page.evaluate(
      `window.__uxlab?.pinchRoom(${x}, ${y}, ${reach}, ${FINGERS_CLOSE * 2}) ?? null`,
    )) as { reach: number; together: boolean } | null;
    const wide = room?.reach ?? reach;
    const narrow = Math.max(FINGERS_CLOSE, wide / Math.max(factor, 1 / factor));
    const [from, to] = factor > 1 ? [narrow, wide] : [wide, narrow];
    const n = 30;
    const path = Array.from({ length: n + 1 }, (_, i): Point[] => {
      const r = from * (to / from) ** (i / n) * Math.SQRT1_2;
      return [
        [x - r, y - r],
        [x + r, y + r],
      ];
    });
    return { ...(await this.along(path, n * FRAME_MS, 0, 60)), together: room?.together ?? true };
  }

  /** The wheel, turned with the pointer at the point. */
  async wheel([x, y]: Point, dx: number, dy: number, ticks: number): Promise<Gesture> {
    await this.hover([x, y]);
    await this.begin();
    const answers: Promise<unknown>[] = [];
    for (let i = 0; i < ticks; i++) {
      answers.push(
        this.cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x,
          y,
          deltaX: dx / ticks,
          deltaY: dy / ticks,
        }),
      );
      await sleep(40);
    }
    await Promise.all(answers);
    return this.end();
  }

  /**
   * Files dragged in from the computer and let go at the point. A page that doesn't take them there is
   * left before the drop, where a real browser would open the file in the page's place.
   */
  async drop([x, y]: Point, files: string[]): Promise<boolean> {
    const data = { items: [], files, dragOperationsMask: 1 };
    const send = (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel') =>
      this.cdp.send('Input.dispatchDragEvent', { type, x, y, data });
    await this.page.evaluate('window.__uxlab?.dragBegin()');
    await send('dragEnter');
    // Held there a moment, as a hand does while the page shows where it may be dropped.
    for (let i = 0; i < 6; i++) {
      await send('dragOver');
      await sleep(50);
    }
    const taken = (await this.page.evaluate('window.__uxlab?.dragTaken() ?? true')) as boolean;
    await send(taken ? 'drop' : 'dragCancel');
    return taken;
  }
}
