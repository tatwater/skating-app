/**
 * What every kit story shares: the kicker class a board labels itself with, a state-matrix table,
 * and the small DOM helpers a `play` function leans on. Story-only; nothing in the app imports it.
 */
import { type ReactNode, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

/**
 * Overlay stories open on a press, never on mount (the kit introduction's rule): a story shows the
 * trigger, its `play` presses it to check the open state, and closes it again before it ends, so
 * the page stays browsable. `openWith` is the press; `closeWithEscape` is the way out.
 */
export async function openWith(
  canvasElement: HTMLElement,
  name: string | RegExp,
  role: 'button' | 'combobox' = 'button',
): Promise<HTMLElement> {
  const trigger = within(canvasElement).getByRole(role, { name });
  await userEvent.click(trigger);
  return trigger;
}

/** Presses Esc and waits until `isOpen` reports the overlay gone. */
export async function closeWithEscape(isOpen: () => Element | null): Promise<void> {
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(isOpen()).toBeNull());
}

/** What an overlay root's `onOpenChange` hands over, as far as a quad needs it. */
type OpenChangeDetails = { reason: string; event?: Event | undefined };

/**
 * A four-up quad's overlay state, for a quad that renders its own trigger. Pressing (or focusing)
 * something in another quad doesn't close this one, so all four can stand open side by side to be
 * compared; Esc, the overlay's own close, and a press anywhere else still do. Pair it with a
 * non-modal root: four focus traps at once would fight.
 */
export function useQuadOpen(frame: HTMLElement | null) {
  const [open, setOpen] = useState(false);
  const onOpenChange = (next: boolean, details: OpenChangeDetails) => {
    // Whatever the reason (a press, focus leaving, a select's canceled open), a close that lands
    // in another quad is ignored. Esc is never ignored.
    if (!next && details.reason !== 'escape-key') {
      const event = details.event;
      const to = event instanceof FocusEvent ? event.relatedTarget : event?.target;
      const other = to instanceof Element ? to.closest('[data-theme-scope]') : null;
      if (other != null && other !== frame?.closest('[data-theme-scope]')) return;
    }
    setOpen(next);
  };
  return { open, onOpenChange };
}

/** The real pointer the story tests install (`src/test/storybook.setup.ts`). */
export type RealPointer = {
  /** Move the real mouse over `el`, so CSS `:hover` matches it. */
  hover: (el: Element) => Promise<void>;
  /** Press and let go on `el`, wherever it is: the browser moves the focus, as it does for a reader. */
  press: (el: Element) => Promise<void>;
  /** Move it off the page again. */
  park: () => Promise<void>;
  /**
   * Turn the wheel over a point of the window: down, for more than 0. The browser picks what scrolls,
   * so a box that takes the wheel and goes nowhere fails where setting `scrollTop` would pass.
   */
  wheel: (at: { x: number; y: number }, by: number) => Promise<void>;
};

declare global {
  var __kitRealPointer: RealPointer | undefined;
}

/**
 * The real pointer, for a story that tests CSS `:hover` — `userEvent.hover` dispatches events,
 * which never match it. Only the story tests have one, so such a story is tagged `!dev` (out of
 * the sidebar) and fails, never skips, when it runs without it.
 */
export function realPointer(): RealPointer {
  const pointer = globalThis.__kitRealPointer;
  // Only Storybook's own UI lacks the pointer, and the story tests always install it, so no test
  // can reach the throw; it's there so the UI says why instead of failing on `undefined`.
  /* v8 ignore next 3 */
  if (pointer === undefined) {
    throw new Error('This story drives the real pointer; it runs under the story tests only.');
  }
  return pointer;
}

/** The real keyboard the story tests install (`src/test/storybook.setup.ts`). */
export type RealKeyboard = {
  /**
   * Press `keys` (Testing Library's syntax: `{Enter>6}` holds ⏎ for six keydowns, the last five
   * repeats) with the browser's own keyboard, to whatever has focus — so the browser's default
   * actions run, as they don't for a dispatched event.
   */
  press: (keys: string) => Promise<void>;
};

declare global {
  var __kitRealKeyboard: RealKeyboard | undefined;
}

/**
 * The real keyboard, for a story that tests what a held key does — a dispatched keydown never
 * presses a focused button, a real one does. Like `realPointer`, such a story is tagged `!dev`.
 */
export function realKeyboard(): RealKeyboard {
  const keyboard = globalThis.__kitRealKeyboard;
  // As for `realPointer`: only Storybook's own UI lacks it, which no test runs.
  /* v8 ignore next 3 */
  if (keyboard === undefined) {
    throw new Error('This story drives the real keyboard; it runs under the story tests only.');
  }
  return keyboard;
}

/** The real finger the story tests install (`src/test/storybook.setup.ts`). */
export type RealTouch = {
  /**
   * Land on `el` (its lowest point on screen) and drag `by` px: negative drags up, which scrolls
   * down. The browser picks what moves, as it does for a skater, so a box that takes the swipe and
   * goes nowhere fails here where setting `scrollTop` would pass.
   */
  swipe: (el: Element, by: number) => Promise<void>;
};

declare global {
  var __kitRealTouch: RealTouch | undefined;
}

/** The real finger, for a story that tests what a swipe scrolls. Such a story is tagged `!dev`. */
export function realTouch(): RealTouch {
  const touch = globalThis.__kitRealTouch;
  // As for `realPointer`: only Storybook's own UI lacks it, which no test runs.
  /* v8 ignore next 3 */
  if (touch === undefined) {
    throw new Error('This story drives a real finger; it runs under the story tests only.');
  }
  return touch;
}

/** The real screen the story tests install (`src/test/storybook.setup.ts`). */
export type RealScreen = {
  /** The window becomes a phone's: this size, worked by a finger. Undone when the story ends. */
  phone: (width: number, height: number) => Promise<void>;
  /** A laptop's: this size, worked by a mouse. Undone when the story ends. */
  laptop: (width: number, height: number) => Promise<void>;
};

declare global {
  var __kitRealScreen: RealScreen | undefined;
}

/**
 * Puts the story on a phone, for one that tests what the media queries do there: the width alone is
 * a narrow laptop window, and `(pointer: coarse)` needs the browser. Tagged `!dev`, as above; in
 * Storybook itself, the browser's own device mode shows the same thing.
 */
export async function phoneScreen(width = 390, height = 844): Promise<void> {
  const screen = globalThis.__kitRealScreen;
  /* v8 ignore next 3 */
  if (screen === undefined) {
    throw new Error('This story sets a phone’s screen; it runs under the story tests only.');
  }
  await screen.phone(width, height);
}

/** Puts the story in a window of this size, for one about what fits in it. Tagged `!dev`, as above. */
export async function laptopScreen(width = 1440, height = 900): Promise<void> {
  const screen = globalThis.__kitRealScreen;
  /* v8 ignore next 3 */
  if (screen === undefined) {
    throw new Error('This story sets a window’s size; it runs under the story tests only.');
  }
  await screen.laptop(width, height);
}

/** A finger's press: down at the first point, `hold` ms still, along the rest over `over` ms, up. */
export type RealFinger = (
  path: readonly { x: number; y: number }[],
  how?: { hold?: number; over?: number },
) => Promise<void>;

declare global {
  var __kitRealFinger: RealFinger | undefined;
}

/**
 * The real finger, for a story whose subject is a tap or a drag, after `phoneScreen()`. A dispatched
 * event can't stand in: nothing is clicked by it, scrolled by it or takes it away. Tagged `!dev`.
 */
export function realFinger(): RealFinger {
  const press = globalThis.__kitRealFinger;
  /* v8 ignore next 3 */
  if (press === undefined) {
    throw new Error('This story presses with a finger; it runs under the story tests only.');
  }
  return press;
}

/** Two presses in one place, `apart` ms from the first lifting to the second landing. */
export type RealPair = (
  at: { x: number; y: number },
  how: { by: 'mouse' | 'finger'; apart: number; hold?: number },
) => Promise<void>;

declare global {
  var __kitRealPair: RealPair | undefined;
}

/** A real double press, for a story that tests how quick two may be. By a finger, after `phoneScreen()`. */
export function realPair(): RealPair {
  const pair = globalThis.__kitRealPair;
  /* v8 ignore next 3 */
  if (pair === undefined) {
    throw new Error('This story presses twice; it runs under the story tests only.');
  }
  return pair;
}

/** A finger's way from one point to another, in even steps. */
export function fingerPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 8,
): { x: number; y: number }[] {
  return Array.from({ length: steps + 1 }, (_, i) => ({
    x: from.x + ((to.x - from.x) * i) / steps,
    y: from.y + ((to.y - from.y) * i) / steps,
  }));
}

/** Two fingers, one on each element, drawn apart; `Input` sends one finger only in these tests. */
export async function pinch(one: Element, two: Element) {
  const targets = [one, two];
  const from = targets.map((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  const side = (from[0]?.x ?? 0) <= (from[1]?.x ?? 0) ? -1 : 1;
  const touches = (out: number, count = 2) =>
    targets.slice(0, count).map((target, i) => {
      const { x = 0, y = 0 } = from[i] ?? {};
      const dir = i === 0 ? side : -side;
      // Two fingers on one mark don't land on one point.
      return new Touch({ identifier: i, target, clientX: x + dir * (8 + out), clientY: y });
    });
  const send = (type: string, target: Element, now: Touch[], changed = now) =>
    target.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: now,
        targetTouches: now.filter((t) => t.target === target),
        changedTouches: changed,
      }),
    );
  send('touchstart', one, touches(0, 1));
  send('touchstart', two, touches(0));
  for (let i = 1; i <= 6; i++) {
    send('touchmove', one, touches(i * 10));
    await new Promise((done) => setTimeout(done, 20));
  }
  send('touchend', two, touches(60, 1), touches(60).slice(1));
  send('touchend', one, [], touches(60, 1));
}

/**
 * Resolves once every animation and transition running on `el` has finished (a canceled one
 * counts as done), so what's read next is the state's color, not a frame of the way there.
 */
export async function settled(el: Element): Promise<void> {
  await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined)));
}

/** Scrolled nowhere for this long, a scroller has stopped, ms: several frames of a slow machine. */
const STILL_MS = 200;

/**
 * Resolves once `scroller` has stopped. A finger lifted from a quick drag leaves it running for half a second
 * or so, and a tap meanwhile may only stop it: where a browser takes it so, nothing is pressed.
 */
export async function stopped(scroller: Element): Promise<void> {
  const place = () => `${scroller.scrollLeft} ${scroller.scrollTop}`;
  let was = place();
  let since = performance.now();
  while (performance.now() - since < STILL_MS) {
    await new Promise(requestAnimationFrame);
    if (place() === was) continue;
    was = place();
    since = performance.now();
  }
}

/**
 * What `read` says once the real pointer is over `target` and `watch`'s transitions have settled —
 * for a story that checks what CSS `:hover` does (and doesn't) change.
 */
export async function underPointer(
  target: Element,
  read: () => string,
  watch: Element = target,
): Promise<string> {
  await realPointer().hover(target);
  await settled(watch);
  return read();
}

/** The kicker a board's row and column labels wear. */
export const KICKER = 'text-kick leading-none font-semibold tracking-kick text-fg3 uppercase';

/** The element a story rendered, or a failed test that says it's missing. */
export function must<T>(el: T | null | undefined): T {
  if (el == null) throw new Error('The story did not render the element under test.');
  return el;
}

/**
 * Nothing on the page wider than its box: no sideways scroll anywhere in it — the page, its panes
 * (`data-pane`), and every scroller inside them (a box that scrolls one way scrolls the other too, so
 * their overflow stays inside them, out of the panes' measure). What isn't drawn is skipped, and so
 * is a part that scrolls its own row sideways by design (`except`, by `data-slot`: the map key's
 * row on a phone). Read until the layout settles: a measure taken before the fonts land is a
 * fallback's.
 */
export async function expectNoSidewaysScroll(
  root: HTMLElement,
  { except = [] }: { except?: readonly string[] } = {},
): Promise<void> {
  await waitFor(() => {
    const boxes = [root, ...root.querySelectorAll<HTMLElement>('*')].filter((el) => {
      if (except.includes(el.dataset.slot ?? '')) return false;
      if (el === root || el.dataset.pane !== undefined) return true;
      const { overflowX } = getComputedStyle(el);
      return overflowX === 'auto' || overflowX === 'scroll';
    });
    for (const el of boxes) {
      if (el.getClientRects().length === 0) continue;
      expect(el.scrollWidth, el.dataset.pane ?? el.dataset.slot ?? 'page').toBeLessThanOrEqual(
        el.clientWidth + 1,
      );
    }
  });
}

/**
 * Every control drawn in `pane` lies inside `root`'s box from side to side — none clipped off the
 * edge of a page that hides its sideways overflow, so none is out of reach.
 */
export async function expectControlsInside(root: HTMLElement, pane: HTMLElement): Promise<void> {
  const box = root.getBoundingClientRect();
  const controls = pane.querySelectorAll<HTMLElement>(
    'button, a[href], input, textarea, select, [role="tab"], [role="slider"], [tabindex="0"]',
  );
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    // Not drawn, or a primitive's visually hidden form input (a radio's, a checkbox's): no control.
    if (r.width <= 1 || r.height <= 1 || el.closest('[aria-hidden="true"]') !== null) continue;
    const name = el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName;
    await expect(r.left, name).toBeGreaterThanOrEqual(box.left - 1);
    await expect(r.right, name).toBeLessThanOrEqual(box.right + 1);
  }
}

/**
 * Loads the face `el` is set in — its own weight, size and lead family, which is the name the
 * app's copy of the face registers under — and fails unless a face loaded, so text measured next
 * is the face readers get. `fonts.ready` alone can resolve before a face is even requested, and
 * `fonts.load` resolves to no faces, silently, for a family nothing registers: either way the
 * measurement would be taken in the fallback.
 */
export async function faceLoaded(el: Element, text = '0'): Promise<void> {
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(el);
  const lead = fontFamily.split(',')[0]?.trim() ?? '';
  const faces = await document.fonts.load(`${fontWeight} ${fontSize} ${lead}`, text);
  await expect(faces.length).toBeGreaterThan(0);
  await document.fonts.ready;
}

/** The first family in a `font-family` list, unquoted: what the browser tries first. */
export function leadFamily(fontFamily: string): string {
  return (fontFamily.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '');
}

/**
 * Every code element in `root` (`code`, `kbd`, `samp`, `pre`) is set in the kit's mono — the lead
 * family of `--family-mono` (Martian Mono) — never the default mono stack Tailwind's preflight gives
 * those elements (SF Mono, Menlo). Fails when `root` holds none, so a story can't pass vacuously.
 */
export async function expectKitMono(root: ParentNode): Promise<void> {
  const mono = leadFamily(
    getComputedStyle(document.documentElement).getPropertyValue('--family-mono'),
  );
  await expect(mono).toMatch(/^Martian Mono/);
  const els = [...root.querySelectorAll<HTMLElement>('code, kbd, samp, pre')];
  await expect(els.length).toBeGreaterThan(0);
  for (const el of els) {
    await expect(leadFamily(getComputedStyle(el).fontFamily), el.textContent ?? el.tagName).toBe(
      mono,
    );
  }
}

/** The root font size in px: what a rem token resolves against. */
export function rootPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize);
}

/**
 * A labeled grid of variants (rows) × states (columns), each cell rendered by `cell`. The states a
 * board draws are forced with the pseudo-states addon by `data-state` (see each story's
 * `parameters.pseudo`).
 */
export function StateMatrix<R extends string, S extends string>({
  rows,
  states,
  cell,
}: {
  rows: ReadonlyArray<{ key: R; label: string }>;
  states: ReadonlyArray<{ key: S; label: string }>;
  cell: (row: R, state: S) => ReactNode;
}) {
  return (
    <table className="border-separate border-spacing-x-6 border-spacing-y-4 text-left">
      <thead>
        <tr>
          <th />
          {states.map(({ key, label }) => (
            <th key={key} scope="col" className={KICKER}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key: row, label }) => (
          <tr key={row}>
            <th scope="row" className={KICKER}>
              {label}
            </th>
            {states.map(({ key: state }) => (
              <td key={state}>{cell(row, state)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The pseudo-states addon's selectors for the hover / focus / pressed columns of a matrix. */
export const PSEUDO_STATES = {
  pseudo: {
    hover: ['[data-state="hover"]'],
    focusVisible: ['[data-state="focus"]'],
    active: ['[data-state="active"]'],
  },
} as const;

/** The lines a browser drew these words on, top to bottom: by where each word is, not by the text. */
export function drawnLines(el: Element): string[] {
  const lines = new Map<number, string[]>();
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode())
    for (const { 0: word, index } of (node.textContent ?? '').matchAll(/\S+/g)) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      for (const { bottom } of range.getClientRects()) {
        const line = [...lines.keys()].find((at) => Math.abs(at - bottom) < 4) ?? bottom;
        lines.set(line, [...(lines.get(line) ?? []), word]);
      }
    }
  return [...lines].sort(([a], [b]) => a - b).map(([, words]) => words.join(' '));
}

/**
 * No line these words are drawn on has a "safe" without its "not", at the usual size of text and at twice it (D3),
 * and none of them runs off its side, nor off the screen where it's a phone's.
 */
export async function expectNotBySafe(el: HTMLElement, onPhone = false): Promise<void> {
  const root = document.documentElement;
  try {
    for (const size of ['', '200%']) {
      root.style.fontSize = size;
      const safe = drawnLines(el).filter((line) => /\bsafe\b/.test(line));
      await expect(safe.length, `${size} ${el.textContent}`).toBe(1);
      await expect(safe[0]).toMatch(/\b(not|never)\b.*\bsafe\b/);
      const { left, right } = el.getBoundingClientRect();
      for (const box of [...el.querySelectorAll('*')].map((part) => part.getBoundingClientRect()))
        await expect(box.left >= left - 1 && box.right <= right + 1).toBe(true);
      if (onPhone) await expect(left >= 0 && right <= window.innerWidth).toBe(true);
      await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    }
  } finally {
    root.style.fontSize = '';
  }
}
