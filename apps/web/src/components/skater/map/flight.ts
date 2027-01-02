import type * as maplibregl from 'maplibre-gl';

/**
 * **Getting a chosen lake framed, whatever brushes the map on the way** (D780).
 *
 * MapLibre stops a flight at any press, any finger and any scroll, however small, and says nothing of it: a
 * click, or a trackpad still running on after the hand has left it, leaves the map halfway to a lake whose
 * page is already open. So a flight is kept here until it lands:
 *
 * - **A press** stops the map, and when it's let go the map goes on to where it was going.
 * - **A scroll** is held back from the map, which never hears it.
 * - **Somebody who means it** ({@link TAKES_OVER}) has the map from then on, and nothing takes it back.
 *
 * A move of the app's own (a card's frame, a button's) simply replaces the flight.
 */

/** Where an accident ends and a hand on the map begins. The one place to tune it. */
export const TAKES_OVER = {
  /** How far a press or a finger goes before it's a drag, px. A click's wobble is a few. */
  dragPx: 20,
  /** How much is scrolled before it's a zoom, px. One notch of a wheel is 100 or more; a brushed trackpad, a few. */
  scrollPx: 80,
  /** The same for a trackpad's pinch, which nobody makes by accident and which counts in smaller steps. */
  pinchPx: 10,
  /** Scrolling that pauses this long has ended, ms: what comes after is a new one. */
  scrollPauseMs: 200,
} as const;

type FlyingMap = Pick<
  maplibregl.Map,
  'on' | 'off' | 'stop' | 'isMoving' | 'getCanvasContainer' | 'getContainer'
>;

export interface Flights {
  /** Goes somewhere, by `go`, and goes again if it's stopped by accident. Waits for a hand that's on the map. */
  begin(go: () => void): void;
  /** Whether the map is on its way, or waiting to be. */
  underWay(): boolean;
  /** Whether the press now ending began on a map that was on its way: it was aimed at nothing. */
  pressedInFlight(): boolean;
}

interface Point {
  x: number;
  y: number;
}

/** Keeps one map's flights. `onTaken` is told when somebody takes the map over. Lasts as long as the map. */
export function keepFlights(map: FlyingMap, onTaken: () => void): Flights {
  let flight: { go: () => void; width: number; height: number } | null = null;
  /** Stopped by a press, or not begun for one: it goes when that's let go. */
  let waiting = false;
  /** The map is being sent, and what it says of stopping is about what it was doing before. */
  let sending = false;

  /** The press that's down, by finger (`-1` for a mouse), each where it began. */
  const down = new Map<number, Point>();
  let meant = false;
  let inFlight = false;

  let scrolledAt = Number.NEGATIVE_INFINITY;
  let scrolled = 0;
  /**
   * This scroll was running before the map set off. It's what's left of one, for as long as it lasts. One begun
   * off the map counts too: the tail of a scroll over search's results lands on the map once they've closed.
   */
  let leftover = false;

  const surface = map.getCanvasContainer();
  const onMap = (e: Event) => e.target instanceof Node && surface.contains(e.target);

  const send = () => {
    if (flight === null) return;
    const { clientWidth, clientHeight } = map.getContainer();
    flight = { go: flight.go, width: clientWidth, height: clientHeight };
    waiting = false;
    sending = true;
    // Forgets the end of a scroll and a drag's glide, either of which would stop the map again in a moment.
    map.stop();
    flight.go();
    sending = false;
    // There already, for anyone who asks for less motion.
    if (!map.isMoving()) flight = null;
  };

  const taken = () => {
    flight = null;
    waiting = false;
    onTaken();
  };

  const stopped = () => {
    if (flight === null || waiting || sending) return;
    if (down.size > 0) {
      waiting = true;
      return;
    }
    // It was sent to a map of another size, so it isn't where it should be.
    const { clientWidth, clientHeight } = map.getContainer();
    if (clientWidth === flight.width && clientHeight === flight.height) {
      flight = null;
      return;
    }
    // In a moment, as what ended it may be the app sending the map somewhere else.
    waiting = true;
    letGo();
  };

  /** The app has sent the map somewhere else while this one waited. */
  const started = (e: { originalEvent?: unknown }) => {
    if (waiting && !sending && !e.originalEvent) flight = null;
  };

  const press = (id: number, at: Point) => {
    if (down.size === 0) {
      meant = false;
      inFlight = flight !== null;
    }
    down.set(id, at);
  };
  const drag = (id: number, at: Point) => {
    const from = down.get(id);
    if (from === undefined || meant) return;
    if (Math.hypot(at.x - from.x, at.y - from.y) < TAKES_OVER.dragPx) return;
    meant = true;
    // One that was down before the map set off holds it up, and doesn't call it off: the lake was asked for.
    if (inFlight && flight !== null) taken();
  };
  const letGo = () => {
    if (down.size > 0 || !waiting) return;
    // After the press's own click, which may be a button that sends the map somewhere itself.
    setTimeout(() => {
      if (waiting && down.size === 0) send();
    }, 0);
  };

  const mousedown = (e: MouseEvent) => {
    // MapLibre stops for no other, and a right click's release may never be heard.
    if (e.button === 0 && !e.ctrlKey && onMap(e)) press(-1, { x: e.clientX, y: e.clientY });
  };
  const mouseup = () => {
    if (down.delete(-1)) letGo();
  };
  const mousemove = (e: MouseEvent) => {
    if (!down.has(-1)) return;
    // Let go where the page couldn't hear it.
    if (e.buttons === 0) mouseup();
    else drag(-1, { x: e.clientX, y: e.clientY });
  };
  const touchstart = (e: TouchEvent) => {
    if (!onMap(e)) return;
    for (const t of Array.from(e.changedTouches))
      press(t.identifier, { x: t.clientX, y: t.clientY });
  };
  const touchmove = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches))
      drag(t.identifier, { x: t.clientX, y: t.clientY });
  };
  const touchend = (e: TouchEvent) => {
    let lifted = false;
    for (const t of Array.from(e.changedTouches)) lifted = down.delete(t.identifier) || lifted;
    if (lifted) letGo();
  };
  const blur = (e: FocusEvent) => {
    // Heard for anything on the page that loses focus, as a field does to a press of the map. Only the window's
    // own means the release may never be heard.
    if (e.target !== e.currentTarget || down.size === 0) return;
    down.clear();
    letGo();
  };

  const pxPer = (deltaMode: number) => {
    if (deltaMode === WheelEvent.DOM_DELTA_LINE) return 40;
    return deltaMode === WheelEvent.DOM_DELTA_PAGE ? map.getContainer().clientHeight : 1;
  };
  const wheel = (e: WheelEvent) => {
    const at = performance.now();
    if (at - scrolledAt > TAKES_OVER.scrollPauseMs) {
      scrolled = 0;
      leftover = false;
    }
    scrolledAt = at;
    if (!onMap(e) || (flight === null && !leftover)) return;
    if (!leftover) {
      scrolled += Math.abs(e.deltaY) * pxPer(e.deltaMode);
      if (scrolled >= (e.ctrlKey ? TAKES_OVER.pinchPx : TAKES_OVER.scrollPx)) return taken();
    }
    e.preventDefault();
    e.stopPropagation();
  };

  map.on('moveend', stopped);
  map.on('movestart', started);

  // On the window, before the map's own: what it was doing when a press landed is only known then.
  const controller = new AbortController();
  const hear = { capture: true, signal: controller.signal };
  window.addEventListener('mousedown', mousedown, hear);
  window.addEventListener('mousemove', mousemove, hear);
  window.addEventListener('mouseup', mouseup, hear);
  window.addEventListener('touchstart', touchstart, { ...hear, passive: true });
  window.addEventListener('touchmove', touchmove, { ...hear, passive: true });
  window.addEventListener('touchend', touchend, hear);
  window.addEventListener('touchcancel', touchend, hear);
  window.addEventListener('blur', blur, hear);
  window.addEventListener('wheel', wheel, { ...hear, passive: false });
  map.on('remove', () => {
    controller.abort();
    flight = null;
  });

  return {
    begin(go) {
      flight = { go, width: 0, height: 0 };
      leftover = performance.now() - scrolledAt <= TAKES_OVER.scrollPauseMs;
      scrolled = 0;
      if (down.size > 0) {
        inFlight = false;
        waiting = true;
      } else send();
    },
    underWay: () => flight !== null,
    pressedInFlight: () => inFlight,
  };
}
