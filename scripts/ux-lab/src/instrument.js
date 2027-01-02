// Runs in every page before the app does (an init script). It listens and counts, and every time it
// reports is the page's own clock. It changes three things, each said where it is done: the page doesn't
// bounce, a link to another program opens none, and a socket is closed when the signal goes or its host is
// blocked. Only when told to, it makes the page crash. Plain JavaScript: a compiler's helpers don't exist in
// the page.
(() => {
  if (window.top !== window || window.__uxlab) return;

  // Told it is offline, Chrome refuses a new socket but only holds an open one's messages back, and hands
  // them over when it's online again. A phone that loses its signal loses its sockets: what was open closes
  // as broken, and nothing sent or on its way comes through it later.
  const sockets = new Set();
  // And `lab RUN block` takes one host's away: what's open closes the same way, and a new one never opens.
  // The daemon keeps the list, on this page and on each one loaded after it.
  const isBarred = (socket) => {
    const host = new URL(socket.url).hostname;
    return (window.__uxlabBarred ?? []).some((h) => host === h || host.endsWith(`.${h}`));
  };
  window.WebSocket = class WebSocket extends window.WebSocket {
    #lost = false;
    #barred = false;
    constructor(...args) {
      super(...args);
      sockets.add(this);
      // First to hear each, so that nothing of the page's hears a lost socket.
      for (const type of ['open', 'message', 'error', 'close']) {
        this.addEventListener(type, (event) => {
          if (type === 'close') sockets.delete(this);
          if ((this.#lost || this.#barred) && event.isTrusted) event.stopImmediatePropagation();
        });
      }
      if (isBarred(this)) {
        // Given up before it opens, so that nothing is sent; told so a moment later, as it would be.
        this.#barred = true;
        super.close();
        setTimeout(() => this.lose(), 50);
      }
    }
    get readyState() {
      if (this.#lost) return WebSocket.CLOSED;
      return this.#barred ? WebSocket.CONNECTING : super.readyState;
    }
    send(data) {
      if (!this.#lost) super.send(data);
    }
    lose() {
      if (this.#lost) return;
      this.#lost = true;
      super.close();
      this.dispatchEvent(new Event('error'));
      this.dispatchEvent(new CloseEvent('close', { code: 1006, wasClean: false }));
    }
  };
  window.addEventListener('offline', (event) => {
    if (event.isTrusted) for (const socket of [...sockets]) socket.lose();
  });

  const WATCHED = [
    'pointerdown',
    'pointermove',
    'pointerup',
    'touchmove',
    'mousemove',
    'click',
    'dblclick',
    'contextmenu',
    'keydown',
    'wheel',
    'scroll',
    'popstate',
    'drop',
  ];

  let seen = {};
  let waiting = [];
  /** When each press of this step landed: a double tap's two say how far apart they were. */
  let landed = [];
  let frameTimes = null;
  let since = 0;
  let gestureSince = 0;
  const longTasks = [];
  const eventTimings = [];

  // A paint follows the frame's callbacks; a message posted from one arrives once it has been handed on.
  const channel = new MessageChannel();
  let painting = [];
  channel.port1.onmessage = () => {
    const now = performance.now();
    for (const { type, at } of painting) {
      const ms = Math.max(0, now - at);
      const entry = seen[type] ?? { count: 0, firstMs: ms, worstMs: 0 };
      entry.count += 1;
      entry.worstMs = Math.max(entry.worstMs, ms);
      seen[type] = entry;
    }
    painting = [];
  };
  const onFrame = () => {
    painting = painting.concat(waiting);
    waiting = [];
    channel.port2.postMessage(0);
  };
  const onEvent = (event) => {
    if (!event.isTrusted) return;
    if (event.type === 'pointerdown') landed.push(event.timeStamp);
    if (waiting.length === 0) requestAnimationFrame(onFrame);
    // A long press's menu event carries the moment the finger landed; what counts is when it was heard.
    const at = event.type === 'contextmenu' ? performance.now() : event.timeStamp;
    waiting.push({ type: event.type, at });
  };
  for (const type of WATCHED) {
    window.addEventListener(type, onEvent, { capture: true, passive: true });
  }

  // Chrome on a Mac bounces a page that a wheel turn pushes past its end, as a trackpad's does. When the
  // page is slow to answer, the lab's wheel leaves the picture stuck there, up to 75 px from where the
  // page is and where a click lands. A mouse's wheel never bounces a page, nor does Chrome elsewhere.
  const still = new CSSStyleSheet();
  still.replaceSync('html { overscroll-behavior: none }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];

  // A link to another program, an email's or a phone's, would open it on this computer. The fence can't
  // see those: no page is asked for.
  let stopped = [];
  const STAYS_HERE = new Set(['http:', 'https:', 'blob:', 'data:', 'javascript:', 'about:']);
  window.addEventListener(
    'click',
    (event) => {
      const link = event.composedPath().find((el) => el instanceof HTMLAnchorElement && el.href);
      if (!link || STAYS_HERE.has(link.protocol)) return;
      event.preventDefault();
      stopped.push(link.protocol);
    },
    { capture: true },
  );

  // Whether whatever is under a dragged file says it takes one, read once its own listeners have run.
  let dragTaken = false;
  window.addEventListener(
    'dragover',
    (event) => {
      setTimeout(() => {
        dragTaken = event.defaultPrevented;
      });
    },
    { capture: true, passive: true },
  );

  const observe = (type, into, more = {}) => {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.name !== 'contextmenu') into.push({ start: e.startTime, ms: e.duration });
        }
      });
      observer.observe({ type, buffered: true, ...more });
      return observer;
    } catch {
      return null;
    }
  };
  observe('longtask', longTasks);
  observe('event', eventTimings, { durationThreshold: 16 });

  const tick = () => {
    if (frameTimes === null) return;
    frameTimes.push(performance.now());
    requestAnimationFrame(tick);
  };

  const INTERACTIVE =
    'a[href], button, input:not([type=hidden]), select, textarea, summary, label, ' +
    '[role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], ' +
    '[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], ' +
    '[role=combobox], [role=slider], [role=spinbutton], [tabindex]:not([tabindex="-1"])';

  const nameOf = (el) => {
    const byId = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => (id ? (document.getElementById(id)?.textContent ?? '') : ''))
      .join(' ');
    const candidates = [
      byId,
      el.getAttribute('aria-label'),
      ...[...(el.labels ?? [])].map((l) => l.textContent),
      el.getAttribute('alt'),
      // As drawn, so words hidden from sight are left out of the name shown here.
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered words are the point
      el.innerText,
      el.querySelector?.('img[alt]')?.getAttribute('alt'),
      el.getAttribute('title'),
      el.getAttribute('placeholder'),
    ];
    const name = candidates.map((c) => (c ?? '').replace(/\s+/g, ' ').trim()).find((c) => c);
    return (name ?? '').slice(0, 80);
  };

  const CONTROL = INTERACTIVE.replace(' label,', '');

  // Pressing here presses `el`: the point lands on it and on no control inside it, or on a label that
  // hands the press over.
  const presses = (el, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const at = document.elementFromPoint(x, y);
    if (!at) return false;
    const control = at.closest(CONTROL);
    return control === el || (control === null && at.closest('label')?.control === el);
  };

  // The thing that has taken pinching for itself, a map say, or null where a pinch is the page's.
  // The outermost such: a canvas and the box it sits in are one map.
  const ownPinch = (el) => {
    let found = null;
    for (let at = el; at; at = at.parentElement) {
      const action = getComputedStyle(at).touchAction;
      if (action !== 'auto' && action !== 'manipulation' && !action.includes('pinch-zoom'))
        found = at;
    }
    return found;
  };
  /** Bigger than a pin: something a hand would see it was putting a finger on. */
  const PIN = 64;

  // ── A crash, when the lab is told to make one ──
  //
  // What a crash is to the app: a component throws while React draws it, and the boundary above draws the
  // crash screen instead. So one component that is on the page is swapped, in React's own record of it, for
  // one that only throws, and asked to draw. That record goes with everything else below the boundary, so
  // there is nothing to put back: *Try again* draws the app's own component. Nothing of the app's outside
  // what the boundary takes down is touched, nor any address, request or socket.

  const CRASH = 'Crashed by the UX lab (lab crash), which is no fault of the app’s';
  let crashed = null;
  const [CLASS, ROOT, HIDEABLE] = [1, 3, 22];
  /** React's record of an element, under a name of its own on the element. */
  const recordOf = (el) => {
    const key = Object.keys(el).find((k) => /^__react(Fiber|Container)\$/.test(k));
    return key ? el[key] : null;
  };
  /** Everything drawn from `top` down, in order, without going below what `stop` says yes to. */
  function* drawn(top, stop = () => false) {
    const left = [top];
    while (left.length > 0) {
      const at = left.pop();
      yield at;
      const below = [];
      // Kept but not shown, as a page that is being left is.
      const hidden = at.tag === HIDEABLE && at.memoizedState !== null;
      if (!hidden && (at === top || !stop(at))) {
        for (let child = at.child; child; child = child.sibling) below.push(child);
      }
      left.push(...below.reverse());
    }
  }
  const isBoundary = (at) =>
    at.tag === CLASS &&
    (typeof at.type.getDerivedStateFromError === 'function' ||
      typeof at.stateNode?.componentDidCatch === 'function');
  /** What a boundary has caught: Sentry's keeps the error, and the router's a list with the error in it. */
  const caughtBy = (at) => [at.stateNode?.state?.error].flat()[0];
  /** What React has on the page now, from `<body>` down: a boundary above that has no screen of the app's. */
  const page = () => {
    let at = [document, document.body, ...document.querySelectorAll('body *')]
      .map(recordOf)
      .find((record) => record !== null && record !== undefined);
    if (!at) return null;
    while (at.return) at = at.return;
    if (at.tag !== ROOT) return null;
    const top = at.stateNode.current;
    for (const one of drawn(top)) if (one.stateNode === document.body) return one;
    return top;
  };
  /** A component that can be asked to draw again: it has a `useState` or `useReducer` of its own. */
  const redrawOf = (at) => {
    // A function component, or one in a plain `memo`.
    if (at.tag !== 0 && at.tag !== 15) return null;
    for (let hook = at.memoizedState; hook; hook = hook.next) {
      const queue = hook.queue;
      if (typeof queue?.dispatch === 'function' && typeof queue.lastRenderedReducer === 'function')
        return queue.dispatch;
    }
    return null;
  };

  window.__uxlab = {
    /**
     * Makes the page throw while it draws: `app` under the outermost boundary, which takes everything
     * down, and `page` under the innermost of a route's own. Answers what kept it from it, if anything did.
     */
    crash(how) {
      const top = page();
      if (!top) return 'This page isn’t drawn by React, so there is nothing to crash.';
      const boundaries = [...drawn(top)].filter(isBoundary);
      const under =
        how === 'page'
          ? boundaries.filter((b) => b.memoizedProps?.errorComponent).at(-1)
          : boundaries[0];
      if (!under) return 'Nothing on this page catches a crash, so the lab didn’t make one.';
      if (boundaries.some((b) => caughtBy(b) && (b === under || how === 'page')))
        return 'A crash screen is up already.';
      for (const at of drawn(under, isBoundary)) {
        const redraw = redrawOf(at);
        if (!redraw) continue;
        const thrown = new Error(CRASH);
        crashed = thrown;
        const CrashedByTheLab = () => {
          throw thrown;
        };
        at.type = CrashedByTheLab;
        if (at.alternate) at.alternate.type = CrashedByTheLab;
        redraw({});
        return null;
      }
      return 'The lab found nothing there that it could make fail.';
    },
    /** What the crash's own boundary shows by now: its heading, or first words, and its buttons. */
    crashScreen() {
      const top = page();
      const caught = top && [...drawn(top)].find((b) => isBoundary(b) && caughtBy(b) === crashed);
      if (!crashed || !caught) return null;
      const elements = [...drawn(caught)]
        .map((at) => at.stateNode)
        .filter((n) => n instanceof Element);
      const seen = elements.filter((el) => {
        const { width, height } = el.getBoundingClientRect();
        return width > 0 && height > 0 && el.textContent.trim() !== '';
      });
      if (seen.length === 0) return null;
      const words =
        seen.find((el) => /^H[1-3]$/.test(el.tagName)) ??
        seen.find((el) => el.tagName === 'P') ??
        seen[0];
      return {
        shows: words.textContent.replace(/\s+/g, ' ').trim().slice(0, 120),
        buttons: seen.filter((el) => el.tagName === 'BUTTON').map(nameOf),
      };
    },
    /** Closes what is open to a host that has just been blocked, and says how many that was. */
    loseBarred() {
      const barred = [...sockets].filter(isBarred);
      for (const socket of barred) socket.lose();
      return barred.length;
    },
    dragBegin() {
      dragTaken = false;
    },
    dragTaken: () => dragTaken,
    /**
     * How far from (x, y), on a slant, two fingers can land and still be on the thing that is there, or
     * on a pin lying over it: from `reach` down to `least`. `together` is whether both are on the thing.
     */
    pinchRoom(x, y, reach, least) {
      // A page already magnified has its own coordinates; the fingers go where they were asked to.
      if ((window.visualViewport?.scale ?? 1) !== 1) return null;
      // Under a pin too: what is pinched is the map, whatever lies on it there.
      const stack = document.elementsFromPoint(x, y);
      const surface = stack.map(ownPinch).find((el) => el !== null) ?? null;
      const on = (r, side) => {
        const d = r * Math.SQRT1_2 * side;
        const el = document.elementFromPoint(x + d, y + d);
        if (!el) return 'off';
        if (ownPinch(el) === surface) return 'on';
        // Small, and placed anywhere on a layer as wide as the thing: a pin. A button in a corner's box
        // of buttons is one a hand sees and keeps off.
        const pin = el.closest(CONTROL);
        const box = pin?.getBoundingClientRect();
        const layer = pin?.offsetParent?.getBoundingClientRect().width ?? 0;
        const wide = surface?.getBoundingClientRect().width ?? innerWidth;
        return box && box.width <= PIN && box.height <= PIN && layer >= wide * 0.9 ? 'pin' : 'off';
      };
      let r = reach;
      while (r > least && (on(r, -1) === 'off' || on(r, 1) === 'off')) r -= 4;
      r = Math.max(r, least);
      return { reach: r, together: on(r, -1) !== 'off' && on(r, 1) !== 'off' };
    },
    pageScale: () => Math.round((window.visualViewport?.scale ?? 1) * 100) / 100,
    begin() {
      seen = {};
      landed = [];
      waiting = [];
      painting = [];
      since = performance.now();
    },
    /** The finger is down and about to move: time the move, not the press. */
    gestureBegin() {
      seen = {};
      gestureSince = performance.now();
      frameTimes = [];
      requestAnimationFrame(tick);
    },
    /** The gesture is over: stop counting its frames. */
    gestureEnd() {
      const times = frameTimes ?? [];
      frameTimes = null;
      const end = performance.now();
      let worst = 0;
      let prev = gestureSince;
      for (const t of [...times, end]) {
        worst = Math.max(worst, t - prev);
        prev = t;
      }
      return { frames: times.length, gestureMs: end - gestureSince, worstFrameGapMs: worst };
    },
    /** Links to other programs since this was last asked (`mailto:`), without the address. */
    stopped() {
      const were = stopped;
      stopped = [];
      return were;
    },
    end() {
      const tasks = longTasks.filter((t) => t.start + t.ms >= since);
      const events = eventTimings.filter((t) => t.start >= since - 1);
      longTasks.length = 0;
      eventTimings.length = 0;
      return {
        seen,
        inputToScreenMs: events.length > 0 ? Math.max(...events.map((e) => e.ms)) : null,
        pressesApartMs: landed.length === 2 ? landed[1] - landed[0] : null,
        longTasks: tasks.length,
        longestTaskMs: tasks.length > 0 ? Math.max(...tasks.map((t) => t.ms)) : 0,
      };
    },
    /**
     * What is still on its way: a transition with an end, or an endless spinner that this step
     * started. One already turning before it (a pulse on the map, say) holds nothing up.
     */
    moving() {
      return document.getAnimations().filter((a) => {
        if (a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline)) return false;
        const end = a.effect?.getComputedTiming().endTime;
        if (typeof end === 'number' && Number.isFinite(end)) return true;
        return typeof a.startTime === 'number' && a.startTime >= since;
      }).length;
    },
    twoFrames() {
      return new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
    },
    /** Everything pressable in view whose real press area, grown edges included, is under `min` square. */
    smallTargets(min) {
      const out = [];
      let checked = 0;
      for (const el of document.querySelectorAll(CONTROL)) {
        if (el.closest('[inert]') || el.disabled) continue;
        const box = el.getBoundingClientRect();
        let cx = box.left + box.width / 2;
        let cy = box.top + box.height / 2;
        if (!presses(el, cx, cy)) {
          // A control drawn by its label (a hidden checkbox): start from the label's middle instead.
          const label = [...(el.labels ?? [])].map((l) => l.getBoundingClientRect())[0];
          if (!label) continue;
          cx = label.left + label.width / 2;
          cy = label.top + label.height / 2;
          if (!presses(el, cx, cy)) continue;
        }
        checked += 1;
        const reach = (dx, dy) => {
          let n = 0;
          while (n < min && presses(el, cx + dx * (n + 1), cy + dy * (n + 1))) n += 1;
          return n;
        };
        const left = reach(-1, 0);
        const right = reach(1, 0);
        const up = reach(0, -1);
        const down = reach(0, 1);
        const hit = { width: left + right + 1, height: up + down + 1 };
        // Cut off by the edge of the screen: its size isn't known until it is scrolled in.
        const clipped =
          cx - left <= 1 ||
          cy - up <= 1 ||
          cx + right >= innerWidth - 1 ||
          cy + down >= innerHeight - 1;
        if ((hit.width < min || hit.height < min) && !clipped) {
          out.push({
            role: el.getAttribute('role') ?? el.tagName.toLowerCase(),
            name: nameOf(el),
            x: Math.round(cx),
            y: Math.round(cy),
            hit,
            box: {
              x: Math.round(box.x),
              y: Math.round(box.y),
              width: Math.round(box.width),
              height: Math.round(box.height),
            },
          });
        }
      }
      return { checked, small: out };
    },
  };
})();
