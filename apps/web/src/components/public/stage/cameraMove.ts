import { Component, type ReactNode, type RefObject, useEffect, useMemo, useRef } from 'react';

import type { StageState } from './stageState';

/** How long the camera takes across the land. `stage.module.css` states the same. */
export const MOVE_MS = 950;
/** A little past the end, so the last frame has drawn before what left is taken away. */
export const SETTLE_MS = MOVE_MS + 80;

/** The parts of the stage a move handles, none of them drawn by React while it's under way. */
export interface StageParts {
  stage: RefObject<HTMLDivElement | null>;
  /** The whole stage's scroller, and a reading page's own on the wide layout. */
  scroller: RefObject<HTMLDivElement | null>;
  pageScroller: RefObject<HTMLDivElement | null>;
  /** Where the page on show is drawn, and where a copy of the one leaving goes, on each side. */
  words: RefObject<HTMLDivElement | null>;
  wordsLeaving: RefObject<HTMLDivElement | null>;
  page: RefObject<HTMLDivElement | null>;
  pageLeaving: RefObject<HTMLDivElement | null>;
}

const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A page as it looked when it was left: what someone typed included, and nothing that acts. No ids
 * (the next page has its own), no names (a copied radio would take its group's choice), no frames.
 */
export function stillOf(live: HTMLElement): DocumentFragment {
  const copy = live.cloneNode(true) as HTMLElement;
  const typed = live.querySelectorAll<HTMLInputElement>('input, textarea, select');
  for (const [i, field] of copy
    .querySelectorAll<HTMLInputElement>('input, textarea, select')
    .entries()) {
    field.value = typed[i]?.value ?? '';
  }
  for (const el of copy.querySelectorAll('iframe, script')) el.remove();
  for (const el of copy.querySelectorAll('[id], [name]')) {
    el.removeAttribute('id');
    el.removeAttribute('name');
  }
  const still = document.createDocumentFragment();
  still.append(...copy.childNodes);
  return still;
}

/**
 * **What a move needs beyond CSS.** The camera itself is a transition per layer, driven by the
 * stage's `data-state`; this keeps the page that's leaving on screen while it slides away (the
 * router has already taken it down), and starts the new one at its top.
 *
 * `leave` runs as the old page still stands, before React changes anything (`BeforeSwap`). It turns
 * the transitions on for the length of the move; interrupted, they stay on and each layer turns
 * around from where it is. Arriving somewhere already scrolled, it stands still.
 */
export function useCameraMove() {
  const stage = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pageScroller = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const wordsLeaving = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const pageLeaving = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = useRef(0);

  const move = useMemo(() => {
    const clear = () => {
      wordsLeaving.current?.replaceChildren();
      pageLeaving.current?.replaceChildren();
      stage.current?.style.removeProperty('--left-at');
    };
    const settle = () => {
      clear();
      stage.current?.removeAttribute('data-moving');
    };
    const leave = (from: StageState, to: StageState) => {
      if (!stage.current || !scroller.current || !pageScroller.current) return;
      const down = scroller.current.scrollTop;
      const moves = (from === 'reading') !== (to === 'reading');
      if (moves) {
        clearTimeout(timer.current);
        cancelAnimationFrame(frame.current);
        clear();
        if (prefersStill()) settle();
        else {
          const [live, leaving] = from === 'reading' ? [page, pageLeaving] : [words, wordsLeaving];
          if (live.current) leaving.current?.replaceChildren(stillOf(live.current));
          stage.current.style.setProperty('--left-at', `${-down}px`);
          stage.current.setAttribute('data-moving', '');
          timer.current = setTimeout(settle, SETTLE_MS);
          // Back to a page left part way down: the router has put it there by now, before the first
          // frame is drawn. What the move would show is off screen that far down, so there'd be only
          // text sliding in from nowhere. On the wide layout a reading page's column scrolls, not
          // the stage, and the camera moves as ever.
          frame.current = requestAnimationFrame(() => {
            if (!scroller.current?.scrollTop) return;
            clearTimeout(timer.current);
            settle();
          });
        }
      }
      scroller.current.scrollTop = 0;
      // Leaving a reading page, its copy stays as far down as it was read.
      if (to === 'reading' || !moves || prefersStill()) pageScroller.current.scrollTop = 0;
    };
    return { leave };
  }, []);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  const parts: StageParts = {
    stage,
    scroller,
    pageScroller,
    words,
    wordsLeaving,
    page,
    pageLeaving,
  };
  return { parts, leave: move.leave };
}

interface BeforeSwapProps {
  path: string;
  state: StageState;
  leave: (from: StageState, to: StageState) => void;
  children: ReactNode;
}

/**
 * Calls `leave` in the moment a new address is about to be drawn, with the old page still in the
 * document. A class, because `getSnapshotBeforeUpdate` is React's only way in there.
 */
export class BeforeSwap extends Component<BeforeSwapProps> {
  override getSnapshotBeforeUpdate(previous: BeforeSwapProps): null {
    if (previous.path !== this.props.path) this.props.leave(previous.state, this.props.state);
    return null;
  }

  // React asks for one beside a snapshot.
  override componentDidUpdate(): void {}

  override render(): ReactNode {
    return this.props.children;
  }
}
