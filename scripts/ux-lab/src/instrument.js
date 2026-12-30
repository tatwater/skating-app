// Runs in every page before the app does (an init script). It listens and counts, and every time it
// reports is the page's own clock. It changes two things, each said where it is done: the page doesn't
// bounce, and a link to another program opens none. Plain JavaScript: a compiler's helpers don't exist
// in the page.
(() => {
  if (window.top !== window || window.__uxlab) return;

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

  window.__uxlab = {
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
