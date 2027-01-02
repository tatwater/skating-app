// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Flights, keepFlights, TAKES_OVER } from './flight';

/** MapLibre's half of the bargain: a send is a flight, any press or wheel it hears ends it, and every end is a `moveend`. */
class FlyingMap {
  on_ = new Map<string, ((e: object) => void)[]>();
  surface = document.createElement('div');
  canvas = document.createElement('canvas');
  size = { clientWidth: 1000, clientHeight: 800 };
  moving = false;
  reduced = false;
  sends = 0;
  constructor() {
    this.surface.append(this.canvas);
    document.body.append(this.surface);
    for (const e of ['mousedown', 'touchstart', 'wheel'])
      this.surface.addEventListener(e, () => this.stop());
  }
  on(name: string, f: (e: object) => void) {
    this.on_.set(name, [...(this.on_.get(name) ?? []), f]);
  }
  off() {}
  fire(name: string, e = {}) {
    for (const f of this.on_.get(name) ?? []) f(e);
  }
  stop() {
    if (!this.moving) return;
    this.moving = false;
    this.fire('moveend');
  }
  /** What `fitBounds` does: ends the last move, then is on its way. */
  go = () => {
    this.stop();
    this.sends += 1;
    if (this.reduced) return this.fire('moveend');
    this.moving = true;
    this.fire('movestart');
  };
  isMoving = () => this.moving;
  getCanvasContainer = () => this.surface;
  getContainer = () => this.size;
}

let map: FlyingMap;
let flights: Flights;
const taken = vi.fn();

const mouse = (type: string, x = 0, init: MouseEventInit = {}) =>
  map.canvas.dispatchEvent(
    new MouseEvent(type, { bubbles: true, clientX: x, buttons: 1, ...init }),
  );
const touch = (type: string, ...fingers: [id: number, x: number][]) => {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, {
    changedTouches: fingers.map(([identifier, clientX]) => ({ identifier, clientX, clientY: 0 })),
  });
  map.canvas.dispatchEvent(e);
};
const wheel = (deltaY: number, init: WheelEventInit = {}, on: Element = map.canvas) => {
  const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ...init });
  on.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  vi.useFakeTimers();
  taken.mockReset();
  map = new FlyingMap();
  flights = keepFlights(map as never, taken);
});
afterEach(() => {
  map.fire('remove');
  map.surface.remove();
  vi.useRealTimers();
});
/** Past the pause that ends a scroll. */
const settle = () => vi.advanceTimersByTime(TAKES_OVER.scrollPauseMs + 1);

describe('a flight', () => {
  beforeEach(() => {
    settle();
    flights.begin(map.go);
  });

  it('is over where it lands', () => {
    expect(flights.underWay()).toBe(true);
    map.stop();
    expect(flights.underWay()).toBe(false);
    expect(map.sends).toBe(1);
  });

  it('goes on after a click, or a press that wobbles', () => {
    for (const wobble of [0, TAKES_OVER.dragPx - 1]) {
      const before = map.sends;
      mouse('mousedown');
      mouse('mousemove', wobble);
      expect(map.moving).toBe(false);
      mouse('mouseup');
      vi.runAllTimers();
      expect(map.moving).toBe(true);
      expect(map.sends).toBe(before + 1);
      expect(flights.pressedInFlight()).toBe(true);
    }
    expect(taken).not.toHaveBeenCalled();
  });

  it('goes on after a tap', () => {
    touch('touchstart', [1, 50]);
    touch('touchmove', [1, 55]);
    touch('touchend', [1, 55]);
    vi.runAllTimers();
    expect(map.moving).toBe(true);
    expect(taken).not.toHaveBeenCalled();
  });

  it('waits for the last of two fingers', () => {
    touch('touchstart', [1, 50]);
    touch('touchstart', [2, 90]);
    touch('touchend', [1, 50]);
    vi.runAllTimers();
    expect(map.moving).toBe(false);
    touch('touchcancel', [2, 90]);
    vi.runAllTimers();
    expect(map.moving).toBe(true);
  });

  it('is given up to a drag, once, and stays given up', () => {
    mouse('mousedown');
    mouse('mousemove', TAKES_OVER.dragPx);
    mouse('mousemove', TAKES_OVER.dragPx * 2);
    mouse('mouseup');
    vi.runAllTimers();
    expect(taken).toHaveBeenCalledOnce();
    expect(flights.underWay()).toBe(false);
    expect(map.sends).toBe(1);
  });

  it('is given up to a pinch of two fingers', () => {
    touch('touchstart', [1, 50], [2, 90]);
    touch('touchmove', [2, 90 + TAKES_OVER.dragPx]);
    touch('touchend', [1, 50], [2, 110]);
    vi.runAllTimers();
    expect(taken).toHaveBeenCalledOnce();
    expect(map.moving).toBe(false);
  });

  it('never lets the map hear a brushed trackpad', () => {
    expect(wheel(5).defaultPrevented).toBe(true);
    wheel(-TAKES_OVER.scrollPx / 2);
    expect(map.moving).toBe(true);
    // One that starts again is counted again.
    settle();
    wheel(TAKES_OVER.scrollPx - 1);
    expect(map.moving).toBe(true);
    expect(taken).not.toHaveBeenCalled();
  });

  it.each([
    ['a notch of a wheel', 100, {}],
    ['three of Firefox’s lines', 3, { deltaMode: WheelEvent.DOM_DELTA_LINE }],
    ['a page of a wheel that turns by the page', 1, { deltaMode: WheelEvent.DOM_DELTA_PAGE }],
    ['a pinch on a trackpad', -TAKES_OVER.pinchPx, { ctrlKey: true }],
  ])('is given up to %s', (_, deltaY, init) => {
    expect(wheel(deltaY, init).defaultPrevented).toBe(false);
    expect(taken).toHaveBeenCalledOnce();
    expect(map.moving).toBe(false);
  });

  it('leaves a scroll that isn’t over the map alone', () => {
    expect(wheel(5, {}, document.body).defaultPrevented).toBe(false);
  });

  it('is replaced by a move of the app’s own, in the air or while it waits', () => {
    map.go();
    expect(flights.underWay()).toBe(false);
    flights.begin(map.go);
    mouse('mousedown');
    mouse('mouseup');
    // The press was a button's, and its click sent the map somewhere.
    map.go();
    const { sends } = map;
    vi.runAllTimers();
    expect(map.sends).toBe(sends);
    expect(flights.underWay()).toBe(false);
  });

  it('goes again where the map changed size on the way', () => {
    map.size = { clientWidth: 700, clientHeight: 800 };
    map.stop();
    vi.runAllTimers();
    expect(map.sends).toBe(2);
    map.stop();
    vi.runAllTimers();
    expect(map.sends).toBe(2);
    expect(flights.underWay()).toBe(false);
  });

  it('doesn’t go again over a move of the app’s own, whatever size the map is', () => {
    map.size = { clientWidth: 700, clientHeight: 800 };
    map.go();
    vi.runAllTimers();
    expect(map.sends).toBe(2);
    expect(flights.underWay()).toBe(false);
  });

  it('goes on where the release was never heard', () => {
    mouse('mousedown');
    mouse('mousemove', 2, { buttons: 0 });
    vi.runAllTimers();
    expect(map.moving).toBe(true);
    mouse('mousedown');
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    expect(map.moving).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(map.sends).toBe(3);
  });

  /** A press of the map takes the focus from whatever had it, just after. */
  const pressFromAField = () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    mouse('mousedown');
    button.blur();
    button.remove();
    vi.runAllTimers();
  };

  it('is given up to a drag that took the focus from a field', () => {
    pressFromAField();
    mouse('mousemove', TAKES_OVER.dragPx);
    mouse('mouseup');
    vi.runAllTimers();
    expect(taken).toHaveBeenCalledOnce();
    expect(map.sends).toBe(1);
  });

  it('isn’t sent on by a field losing focus to the press, only by letting go', () => {
    pressFromAField();
    expect(map.sends).toBe(1);
    mouse('mousemove', 5);
    mouse('mouseup');
    vi.runAllTimers();
    expect(map.sends).toBe(2);
    expect(map.moving).toBe(true);
  });

  it('doesn’t count a right click, or a press beside the map', () => {
    mouse('mousedown', 0, { button: 2 });
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    touch('touchend', [9, 0]);
    expect(flights.pressedInFlight()).toBe(false);
  });

  it('ends with its map', () => {
    map.fire('remove');
    expect(flights.underWay()).toBe(false);
    expect(wheel(5).defaultPrevented).toBe(false);
  });
});

describe('setting off', () => {
  it('is there at once for anyone who asks for less motion', () => {
    map.reduced = true;
    flights.begin(map.go);
    expect(flights.underWay()).toBe(false);
  });

  it('holds back what’s left of a scroll for as long as it lasts, past the landing too', () => {
    settle();
    wheel(300);
    vi.advanceTimersByTime(50);
    flights.begin(map.go);
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(50);
      expect(wheel(60).defaultPrevented).toBe(true);
      if (i === 10) map.stop();
    }
    expect(taken).not.toHaveBeenCalled();
    settle();
    expect(wheel(60).defaultPrevented).toBe(false);
  });

  it('waits for a hand that’s on the map, however far it’s dragged, and then goes', () => {
    mouse('mousedown');
    mouse('mousemove', 300);
    flights.begin(map.go);
    mouse('mousemove', 400);
    expect(map.sends).toBe(0);
    mouse('mouseup');
    vi.runAllTimers();
    expect(map.sends).toBe(1);
    expect(flights.pressedInFlight()).toBe(false);
    expect(taken).not.toHaveBeenCalled();
  });

  it('to a second lake replaces the first', () => {
    flights.begin(map.go);
    const second = vi.fn(map.go);
    flights.begin(second);
    expect(second).toHaveBeenCalledOnce();
    expect(flights.underWay()).toBe(true);
    map.stop();
    expect(flights.underWay()).toBe(false);
  });
});
