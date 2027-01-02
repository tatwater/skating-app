import { type RefObject, useEffect } from 'react';
import { notAgainAt } from './useComesIntoView';

/** What a press or a typed letter is on. */
const CONTROL = 'button, input, textarea, select, a, [role="slider"]';
/** What words or a number are typed in. */
const TYPED_IN =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"])';
/** The way out of the question that's open, which a press on the map beside it leaves for next. */
const OPEN_QUESTION = '[data-attr="sheet-question-done"]';
/** What's asked, *Skip* and *Done*, up at the top of the column while the rest of the question goes by under it. */
const QUESTION_HEAD = '[data-slot="question-head"]';
/** One of the sheet's sections, or of the three questions at its top, which a question of where is in. */
const SECTION = '[data-slot="sheet-section"], [data-slot="sheet-question"]';
/** The form over the whole sheet that a hazard is drawn in: nothing pressed there answers a question under it. */
const FORM_OVER_IT = '[data-slot="hazard-sheet"]';
/** On a control that opens something above it: the nearest box around it with `HOLD_BOX` stays put, not it. */
const HOLDS_BOX = 'data-holds-box';
export const HOLD_BOX = 'data-hold-box';
/** On what one press answers for somebody else with: nothing that comes in over it moves it. */
export const STAYS_PUT = 'data-stays-put';
/** As long as somebody takes to press again without looking again: what they pressed comes first until then. */
const AGAIN_MS = 1000;

const WHATS_IN_IT = { childList: true, subtree: true };

/** What scrolls this: what does now, or what would once there's more in it. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  let first: HTMLElement | null = null;
  for (let at: HTMLElement | null = el; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    if (at.scrollHeight > at.clientHeight) return at;
    first ??= at;
  }
  return first;
}

const topOf = (at: Element) => at.getBoundingClientRect().top;
const lowest = (scroller: HTMLElement) => scroller.scrollHeight - scroller.clientHeight;

/**
 * Keeps what they're pressing or typing in where it is on the screen, when an answer changes what's
 * above it: a line that's gone, a box that has closed, a list with more in it. Without it a second press in
 * the same place lands on whatever moved into it, and answers something else. The column scrolls by as
 * much as they'd have been moved. An answer given on the map beside it moves the column too, so the open
 * question's *Done* is held then.
 *
 * What they pressed is held until they press something else or the column is scrolled by anything but this (a finger, a box
 * brought into view), however long the change takes to come: what an answer asks of the server lands a
 * second later. If what was pressed has gone, what it was in is held; and where that was a question's own head, up
 * over a question they had gone down past the start of, what's been answered is brought back to (D766): holding
 * what the question was in would leave them that far down among the ones after it. The browser's own scroll anchoring
 * is off meanwhile: it follows whichever row it picked, and took the form along with a list that re-sorted.
 *
 * **What's marked `STAYS_PUT` is held without being pressed**, for as long as any of it is on the screen: a
 * hazard they've put up, or taken back, lands over *Did you see any of these?* whenever it lands, and one press
 * there answers. The one nearest the finger is the one that doesn't move. What they pressed anywhere else comes
 * first for a second, for as long as the mouse is still on it, and while they're typing in it. Not once they've
 * pressed something out of here: a track is chosen beside it, and a hazard drawn over it, long after what they
 * last pressed in here. And what's pressed over it in the same column, which opens something there, holds nothing.
 */
export function useHoldStill(within: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = within.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    /** What was pressed, and everything around it, each with where its top was. */
    let held: {
      at: { node: Element; top: number }[];
      scroller: HTMLElement;
      known: number;
      /** The question it's in the head of and where that starts, when that's off the top. */
      past: { question: Element; start: number } | null;
    } | null = null;
    /** Room added under everything, where there wasn't enough left to scroll to, and what it's on top of. */
    let room = 0;
    let own = 0;
    /** What stays put, on the screen now, as it was when last looked at. */
    let steady: {
      at: { node: Element; top: number }[];
      scroller: HTMLElement;
      known: number;
    } | null = null;
    let pressedAt = Number.NEGATIVE_INFINITY;
    /** Whether their last press was outside this, with no answer in it for a question in here. */
    let away = false;
    let finger: { x: number; y: number; mouse: boolean } | null = null;
    let taken = () => {};

    const drop = () => {
      if (held !== null) held.scroller.style.overflowAnchor = '';
      held = null;
    };
    const setRoom = (px: number) => {
      const next = Math.max(0, Math.ceil(px));
      if (next === room) return;
      if (room === 0) own = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
      room = next;
      el.style.paddingBottom = next === 0 ? '' : `${own + next}px`;
    };
    const holdOn = (control: Element) => {
      drop();
      const scroller = scrollerOf(el);
      if (scroller === null) return;
      const box = control.hasAttribute(HOLDS_BOX) ? control.closest(`[${HOLD_BOX}]`) : null;
      const at = [];
      for (let node: Element | null = box ?? control; node !== null; node = node.parentElement) {
        at.push({ node, top: topOf(node) });
        if (node === el) break;
      }
      const question = control.closest(QUESTION_HEAD)?.parentElement ?? null;
      const start = question === null ? 0 : topOf(question);
      held = {
        at,
        scroller,
        known: scroller.scrollTop,
        past: question !== null && start < topOf(scroller) - 1 ? { question, start } : null,
      };
      scroller.style.overflowAnchor = 'none';
    };
    const look = () => {
      // Where one was, and not the part of a pixel off it that a column can be scrolled to: those add up.
      const before = new Map(steady?.at.map(({ node, top }) => [node, top]));
      steady = null;
      const marked = el.querySelectorAll(`[${STAYS_PUT}]`);
      const scroller = marked.length === 0 ? null : scrollerOf(el);
      if (scroller === null) return;
      const view = scroller.getBoundingClientRect();
      const at = [...marked].flatMap((node) => {
        const { top, bottom, height } = node.getBoundingClientRect();
        if (height === 0 || bottom <= view.top || top >= view.bottom) return [];
        const was = before.get(node);
        return [{ node, top: was !== undefined && Math.abs(was - top) < 1 ? was : top }];
      });
      if (at.length > 0) steady = { at, scroller, known: scroller.scrollTop };
    };
    /** Whether the mouse hasn't left it. A finger that's been lifted says nothing of where the next press is. */
    const mouseOn = ({ node, top: was }: { node: Element; top: number }) => {
      if (finger?.mouse !== true) return false;
      const { left, right, top, bottom } = node.getBoundingClientRect();
      const { x, y } = finger;
      // Where it was before what has just come in moved it.
      const by = was - top;
      return x >= left && x <= right && y >= top + by && y <= bottom + by;
    };
    /** Whether it's what stays put that is held, over a control pressed a while ago. */
    const rowsFirst = () => {
      if (steady === null) return false;
      if (held === null || away) return true;
      if (performance.now() - pressedAt <= AGAIN_MS) return false;
      const control = held.at.find(({ node }) => node.isConnected);
      if (control === undefined) return true;
      // Words being typed don't go off down the page, unless the mouse has gone to an answer meanwhile.
      const typing = control.node === document.activeElement && control.node.matches(TYPED_IN);
      return !mouseOn(control) && !(typing && !steady.at.some(mouseOn));
    };
    const hold = (e: Event) => {
      away = false;
      pressedAt = performance.now();
      const control = e.target instanceof Element ? e.target.closest(CONTROL) : null;
      if (control === null) drop();
      else holdOn(control);
      look();
    };
    const pointed = (e: PointerEvent) => {
      finger = { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' };
    };
    // Put there by the sheet, too: it's going to a question, and the page goes with it.
    const focused = () => {
      pressedAt = performance.now();
    };
    const inSight = (control: Element) => {
      const view = scrollerOf(el)?.getBoundingClientRect();
      const { top, bottom } = control.getBoundingClientRect();
      return view !== undefined && bottom > view.top && top < view.bottom;
    };
    const answeredBeside = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      const control = el.querySelector(OPEN_QUESTION);
      if (e.target instanceof Node && scrollerOf(el)?.contains(e.target)) {
        away = true;
        return drop();
      }
      const over = e.target instanceof Element && e.target.closest(FORM_OVER_IT) !== null;
      away = control === null || over || !inSight(control);
      if (control === null || over) return;
      pressedAt = performance.now();
      holdOn(control);
    };
    /** Whether something else has scrolled it: not this, and not the end of it coming up to meet it. */
    const elsewhere = ({ scroller, known }: { scroller: HTMLElement; known: number }) =>
      Math.abs(scroller.scrollTop - known) > 1 &&
      !(scroller.scrollTop < known && scroller.scrollTop >= lowest(scroller) - 1);

    // Told once a change is made or laid out and before it's painted, so nobody sees it move and come back.
    const putBack = (scroller: HTMLElement, by: number) => {
      if (Math.abs(by) < 0.5) return;
      const wanted = scroller.scrollTop + by;
      if (wanted > lowest(scroller)) setRoom(room + wanted - lowest(scroller));
      scroller.scrollTop = wanted;
    };
    const settle = () => {
      if (steady !== null && rowsFirst()) settleRows(steady);
      else settlePressed();
      look();
    };
    const settleRows = ({ at, scroller, known }: NonNullable<typeof steady>) => {
      if (elsewhere({ scroller, known })) return;
      const near = finger?.y ?? 0;
      const still = at
        .filter(({ node }) => node.isConnected)
        .sort((a, b) => Math.abs(a.top - near) - Math.abs(b.top - near))[0];
      if (still !== undefined) putBack(scroller, topOf(still.node) - still.top);
    };
    const settlePressed = () => {
      if (held === null) return;
      if (elsewhere(held)) return drop();
      const still = held.at.find(({ node }) => node.isConnected);
      if (still === undefined) return drop();
      if (held.past !== null && !held.past.question.isConnected) {
        const { scroller, past } = held;
        // Where the question was, under as much of its section as there's room for.
        const was = topOf(still.node) + past.start - still.top;
        const view = topOf(scroller);
        const section = still.node.closest(SECTION)?.getBoundingClientRect();
        const room = scroller.clientHeight;
        const fits = section !== undefined && section.height <= room;
        putBack(scroller, (fits ? section.top : was - room / 4) - view);
        // *Done* pressed twice would fold the section it has come back to.
        taken();
        if (finger !== null) taken = notAgainAt(finger);
        return drop();
      }
      putBack(held.scroller, topOf(still.node) - still.top);
      held.known = held.scroller.scrollTop;
    };
    const scrolled = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(el)) look();
      const scroller = held?.scroller ?? (room > 0 ? scrollerOf(el) : null);
      if (scroller === null || e.target !== scroller) return;
      if (held !== null) {
        if (!elsewhere(held)) return;
        drop();
      }
      // The added room goes as it's scrolled out of sight.
      if (room > 0) setRoom(room - (lowest(scroller) - scroller.scrollTop));
    };
    const settling = new ResizeObserver(settle);
    settling.observe(el);
    // What's over all of it in the same column pushes it down as well, and Safari keeps nothing where it was.
    let column: HTMLElement | null = null;
    const watched = new WeakSet<Element>();
    const watchAbove = () => {
      const now = scrollerOf(el);
      if (now !== column || now === null) changed.observe(now ?? el, WHATS_IN_IT);
      column = now;
      if (column === null) return;
      for (
        let node: Element | null = el;
        node !== null && node !== column;
        node = node.parentElement
      )
        for (let up = node.previousElementSibling; up !== null; up = up.previousElementSibling) {
          if (watched.has(up)) continue;
          watched.add(up);
          settling.observe(up);
        }
    };
    // A list with the same rows in another order is the same size.
    const changed = new MutationObserver(() => {
      watchAbove();
      settle();
    });
    watchAbove();
    look();
    // A window made as narrow as a phone scrolls something else.
    const resized = () => {
      watchAbove();
      look();
    };
    window.addEventListener('resize', resized);
    document.addEventListener('pointermove', pointed, { capture: true, passive: true });
    document.addEventListener('pointerdown', pointed, { capture: true, passive: true });
    el.addEventListener('focusin', focused, true);
    // Before the press does anything: what it does is React's, and that listens further out.
    el.addEventListener('click', hold, true);
    el.addEventListener('input', hold, true);
    document.addEventListener('click', answeredBeside, true);
    document.addEventListener('input', answeredBeside, true);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      taken();
      drop();
      setRoom(0);
      settling.disconnect();
      changed.disconnect();
      window.removeEventListener('resize', resized);
      document.removeEventListener('pointermove', pointed, true);
      document.removeEventListener('pointerdown', pointed, true);
      el.removeEventListener('focusin', focused, true);
      el.removeEventListener('click', hold, true);
      el.removeEventListener('input', hold, true);
      document.removeEventListener('click', answeredBeside, true);
      document.removeEventListener('input', answeredBeside, true);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [within]);
}
