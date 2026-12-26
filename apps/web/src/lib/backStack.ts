import { flushSync } from 'react-dom';

/**
 * **Back puts away what's open before it leaves the page** (D507). On a phone, Back (the button, or
 * the swipe from the edge) is how anything on top is put away; an overlay that isn't in the history
 * let that press fall through to the page under it, or out of the site.
 *
 * So while anything is open, one history entry is held over the page: the same address, with a flag
 * in its state. One for all of them, however many are open: Back closes the top one, and if more is
 * open beneath it (or it asked something instead of closing) the entry is stepped back on to.
 *
 * **The router never hears of it.** The entry is pushed past it, and a step on or off is kept from
 * it, so an overlay reloads nothing, scrolls nothing and asks no blocker. What the router does while
 * the entry is held is made to come out as if it weren't there:
 * - **A new page** takes the entry's place, so Back from it is the page the overlay was over.
 * - **A changed address** (`replace`) reaches the page's own entry once the held one is gone.
 * - **`history.back()`** goes past it.
 *
 * It's stepped off, never pushed again after a Back: Chrome on Android skips an entry a page adds
 * without being touched since, and the next Back would leave the page.
 */

/** One open thing. */
export interface BackLayer {
  /** Puts it away the way Esc would. It may ask first, or refuse: it's still here if so. */
  close: () => void;
  /** What it was opened from, if that's a layer too: drawn over it, whichever was added first. */
  within: BackLayer | null;
}

export interface BackStack {
  /** It's open; the returned function says it isn't any more. */
  add: (layer: BackLayer) => () => void;
}

/** What this needs of the router, whose own history it holds an entry over. */
export interface BackRouter {
  history: { location: { state: unknown }; flush: () => void; _ignoreSubscribers?: boolean };
  subscribe: (event: 'onResolved', listener: () => void) => () => void;
}

/** Marks the held entry, for a reload or a Forward that comes upon it with nothing open. */
const HELD = 'overlayEntry';
/**
 * A step the browser never answered: what waited on it goes ahead. It isn't asked for again, since
 * one that was only slow would then be two, and off the page.
 */
const LOST_MS = 3000;

type EntryState = Record<string, unknown> | null;
const keyOf = (state: unknown) => (state as EntryState)?.__TSR_key;
const placeOf = (state: unknown) => {
  const index = (state as EntryState)?.__TSR_index;
  return typeof index === 'number' ? index : null;
};
const isHeld = (state: unknown) => (state as EntryState)?.[HELD] === true;

/** A page's own state: what a caller copied off the held entry must not mark another as held. */
function plain(state: unknown): unknown {
  if (!isHeld(state)) return state;
  const { [HELD]: _, ...rest } = state as Record<string, unknown>;
  return rest;
}

/** Who hears a Back or a Forward ahead of the router, or `null` while nobody asks to. */
let heardFirst: ((event: PopStateEvent) => void) | null = null;
let listening = false;

/**
 * Listens for Back and Forward ahead of the router, which can then be kept from hearing one. Called
 * before the router is made: Chromium runs the window's own listeners in the order they were added,
 * and one that asks to capture gets no head start there.
 */
export function hearBackFirst(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('popstate', (event) => heardFirst?.(event), true);
}

export function createBackStack(router: BackRouter): BackStack & { destroy: () => void } {
  const { history } = window;
  // Past the router's (and analytics') own wrappers, which sit on `history` itself.
  const native = History.prototype;
  const outer = {
    pushState: history.pushState,
    replaceState: history.replaceState,
    back: history.back,
    go: history.go,
  };

  const layers: BackLayer[] = [];
  /** The held entry, while the browser is on it: its page's own key and place. */
  let held: { key: unknown; place: number } | null = null;
  /** The address the page changed to while its entry was under the held one. */
  let carry: { state: unknown; url: string } | null = null;
  /** Where the browser stands, by the router's count. */
  let at = placeOf(history.state);
  /**
   * A step of our own that the browser hasn't made yet; it answers a beat later, as an event. An
   * entry changed in between would be the wrong one, so whatever wants the history waits.
   */
  let step: { to: (state: unknown) => boolean; landed: () => void; lost: number } | null = null;
  const waiting: Array<() => void> = [];
  /** The app itself is going back, rather than the person: not a press to close anything. */
  let leaving = false;
  /** The page is changing: what's open is mostly on its way out with it, so nothing is held yet. */
  let changing = false;

  function take(to: (state: unknown) => boolean, delta: number, landed: () => void): void {
    const lost = window.setTimeout(() => {
      step = null;
      held = null;
      resume();
    }, LOST_MS);
    step = { to, landed, lost };
    native.go.call(history, delta);
  }

  function resume(): void {
    while (step === null) {
      const next = waiting.shift();
      if (next === undefined) break;
      next();
    }
    settle();
  }

  /** The page's own entry takes the address it changed to while it was held over. */
  function bringAddress(): void {
    if (carry === null) return;
    native.replaceState.call(history, carry.state, '', carry.url);
    carry = null;
  }

  /** Off the held entry, on to its page. `tell`: the router is somewhere else, and must hear of it. */
  function stepOff(key: unknown, tell = false): void {
    take(
      (state) => !isHeld(state) && keyOf(state) === key,
      -1,
      () => {
        held = null;
        bringAddress();
        if (tell) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      },
    );
  }

  /** Holds an entry while something is open, and lets go of it once nothing is. */
  function settle(): void {
    if (step !== null || changing) return;
    // The router writes a beat after it's asked: a link pressed as its menu closes comes first.
    router.history.flush();
    if (step !== null || changing) return;
    if (layers.length === 0) {
      if (held !== null) stepOff(held.key);
      return;
    }
    if (held !== null) return;
    const { state } = history;
    const place = placeOf(state);
    // The browser is off the page the router is on: a Back that is waiting on an answer (the leave
    // question). An entry added here would cut off the way back to it.
    if (place === null || keyOf(state) !== keyOf(router.history.location.state)) return;
    native.pushState.call(history, { ...state, [HELD]: true }, '', window.location.href);
    held = { key: keyOf(state), place };
  }

  // Once, after whatever else is happening: one overlay closing as another opens is one entry.
  let settling = false;
  function settleSoon(): void {
    if (settling) return;
    settling = true;
    queueMicrotask(() => {
      settling = false;
      settle();
    });
  }

  function closeTop(): void {
    const top = layers.at(-1);
    // Drawn before we go on: whether it closed decides where Back leaves the browser.
    if (top !== undefined) flushSync(() => top.close());
  }

  // ── Back and Forward ──────────────────────────────────────────────────────────────────────────

  function onPop(event: PopStateEvent): void {
    const { state } = history;
    const place = placeOf(state);
    const from = at;
    at = place;
    const app = leaving;
    leaving = false;
    /** Ours alone: the router is where it was. */
    const swallow = () => event.stopImmediatePropagation();

    if (step !== null) {
      const { to, landed, lost } = step;
      window.clearTimeout(lost);
      step = null;
      if (to(state)) {
        swallow();
        landed();
        resume();
        return;
      }
      // A press of the person's own got in first, and went further.
      held = null;
      carry = null;
      window.setTimeout(resume);
      return;
    }

    if (held !== null) {
      const { key, place: page } = held;
      held = null;
      if (!isHeld(state) && keyOf(state) === key) {
        swallow();
        bringAddress();
        if (app) return;
        closeTop();
        if (layers.length > 0) onto(1, keyOf(history.state), page);
        return;
      }
      // Further than the page: the browser skipped it, or an older one was picked.
      if (!app && layers.length > 0 && place !== null && place < page) {
        swallow();
        onto(page - place + 1, key, page, closeTop);
        return;
      }
      carry = null;
      changing = layers.length > 0;
      return;
    }

    if (isHeld(state)) {
      // Forward, on to one left behind.
      const key = keyOf(state);
      swallow();
      stepOff(key, keyOf(router.history.location.state) !== key);
      return;
    }

    // Something open that no entry could be held for (above, `settle`): put back where it was, then
    // closed, since closing it is what lets the router finish.
    if (!app && !changing && layers.length > 0 && from !== null && place !== null && place < from) {
      swallow();
      take((s) => placeOf(s) === from, from - place, closeTop);
      return;
    }
    // Refused by a page that asks before it's left: we're on it still, with whatever was open.
    if (keyOf(state) === keyOf(router.history.location.state)) {
      changing = false;
      settleSoon();
    }
  }

  /** Back on to the held entry. */
  function onto(delta: number, key: unknown, place: number, then?: () => void): void {
    take(isHeld, delta, () => {
      held = { key, place };
      then?.();
    });
  }

  // ── What the router does meanwhile ────────────────────────────────────────────────────────────

  const wait = (run: () => void): boolean => {
    if (step === null) return false;
    // The router keeps its own calls from its own ears, and has stopped by the time this runs.
    const quiet = router.history._ignoreSubscribers === true;
    waiting.push(() => {
      router.history._ignoreSubscribers = quiet;
      run();
      router.history._ignoreSubscribers = false;
    });
    return true;
  };

  history.pushState = (state, title, url) => {
    // The page's own entry is owed the address it changed to, before it's one to go back to.
    if (step === null && held !== null && carry !== null) stepOff(held.key);
    if (wait(() => history.pushState(state, title, url))) return;
    leaving = false;
    changing = layers.length > 0;
    outer[held === null ? 'pushState' : 'replaceState'].call(history, plain(state), title, url);
    held = null;
    at = placeOf(history.state);
  };

  history.replaceState = (state, title, url) => {
    if (wait(() => history.replaceState(state, title, url))) return;
    if (held === null) {
      outer.replaceState.call(history, plain(state), title, url);
    } else {
      outer.replaceState.call(history, { ...(state as object), [HELD]: true }, title, url);
      carry = { state: plain(state), url: window.location.href };
    }
    at = placeOf(history.state);
  };

  history.go = (delta = 0) => {
    if (wait(() => history.go(delta))) return;
    leaving = delta < 0;
    outer.go.call(history, held !== null && delta < 0 ? delta - 1 : delta);
  };
  history.back = () => history.go(-1);

  hearBackFirst();
  heardFirst = onPop;
  const stop = router.subscribe('onResolved', () => {
    changing = false;
    settleSoon();
  });

  // A reload with something open comes back to the entry, and to nothing open.
  if (isHeld(history.state)) stepOff(keyOf(history.state));

  return {
    add(layer) {
      const over = layers.findIndex((other) => isWithin(other, layer));
      layers.splice(over === -1 ? layers.length : over, 0, layer);
      changing = false;
      settleSoon();
      return () => {
        const i = layers.indexOf(layer);
        if (i !== -1) layers.splice(i, 1);
        settleSoon();
      };
    },
    destroy() {
      if (heardFirst === onPop) heardFirst = null;
      Object.assign(history, outer);
      if (step !== null) window.clearTimeout(step.lost);
      stop();
    },
  };
}

function isWithin(layer: BackLayer, outer: BackLayer): boolean {
  for (let at = layer.within; at !== null; at = at.within) if (at === outer) return true;
  return false;
}
