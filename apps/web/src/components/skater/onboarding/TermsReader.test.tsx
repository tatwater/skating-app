import { act, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryScreen } from './EntryScreen';
import { endShown, readingRoot, TermsReader } from './TermsReader';

/** Every observer the reader makes, with its root, so a test can say what it saw. */
class Watcher {
  static all: Watcher[] = [];
  live = true;
  targets: Element[] = [];
  readonly root: Element | null;
  constructor(
    readonly callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.root = (options?.root as Element | null | undefined) ?? null;
    Watcher.all.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  disconnect() {
    this.live = false;
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
  /** The end marker inside this observer's root: all of it, or `ratio` of it. */
  see(ratio = 1) {
    this.callback([sighting(ratio)], this as unknown as IntersectionObserver);
  }
}

/** What an observer says of an 11 px marker with `ratio` of it on screen. */
function sighting(ratio: number, size = { width: 350, height: 11 }): IntersectionObserverEntry {
  return {
    isIntersecting: ratio > 0,
    intersectionRatio: ratio,
    boundingClientRect: size,
  } as IntersectionObserverEntry;
}

/** The layout's resize notices, fired by hand when the test flips the layout. */
class Layout {
  static all: Layout[] = [];
  live = true;
  constructor(readonly callback: ResizeObserverCallback) {
    Layout.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.live = false;
  }
  static resize() {
    for (const l of Layout.all) {
      if (l.live) l.callback([], l as unknown as ResizeObserver);
    }
  }
}

/**
 * jsdom lays nothing out: each box's scroll sizes come from the layout the test picks. On a desk the
 * reader's window scrolls and the page doesn't; on a phone the window is no box at all, which
 * measures nothing, and the page scrolls.
 */
let layout: 'desk' | 'phone' = 'desk';
function sizes(el: HTMLElement): { scrollHeight: number; clientHeight: number } {
  const slot = el.dataset.slot;
  if (slot === 'scroll-area-viewport') {
    return layout === 'desk'
      ? { scrollHeight: 4000, clientHeight: 300 }
      : { scrollHeight: 0, clientHeight: 0 };
  }
  if (slot === 'entry-body') {
    return layout === 'desk'
      ? { scrollHeight: 900, clientHeight: 900 }
      : { scrollHeight: 4400, clientHeight: 700 };
  }
  return { scrollHeight: 0, clientHeight: 0 };
}

beforeAll(() => {
  if (!('getAnimations' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getAnimations', { value: () => [] });
  }
  Element.prototype.scrollTo ??= () => {};
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return sizes(this).scrollHeight;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return sizes(this).clientHeight;
    },
  });
});

beforeEach(() => {
  Watcher.all = [];
  Layout.all = [];
  layout = 'desk';
  vi.stubGlobal('IntersectionObserver', Watcher);
  vi.stubGlobal('ResizeObserver', Layout);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
/** The observers still watching the inline end (the full-screen reader's never mounts here). */
const watching = () => Watcher.all.filter((w) => w.live);

function inScreen(onEnd: () => void) {
  return (
    <EntryScreen width="terms" head={null} actions={null} email={null} onSignOut={() => {}}>
      <TermsReader read={false} armed onEnd={onEnd} />
    </EntryScreen>
  );
}

describe('readingRoot', () => {
  it('is the window when it scrolls, else the page, and nothing before the page is known', () => {
    const own = document.createElement('div');
    own.dataset.slot = 'scroll-area-viewport';
    const page = document.createElement('div');
    page.dataset.slot = 'entry-body';
    layout = 'desk';
    expect(readingRoot(own, page)).toBe(own);
    layout = 'phone';
    expect(readingRoot(own, page)).toBe(page);
    expect(readingRoot(own, null)).toBeNull();
    expect(readingRoot(null, null)).toBeNull();
  });
});

describe('endShown', () => {
  it('counts the marker, and one a rounded pixel short of whole', () => {
    // Safari rested at 97 to 98.9% of it, on a page scrolled as far as it goes.
    for (const ratio of [1, 0.989, 0.97, 0.91]) expect(endShown(sighting(ratio))).toBe(true);
  });

  it('never counts part of a line, one off screen, or one that was never laid out', () => {
    for (const ratio of [0.85, 0.5, 0.01, 0]) expect(endShown(sighting(ratio))).toBe(false);
    // An empty box in view is reported as wholly in view.
    expect(endShown(sighting(1, { width: 0, height: 0 }))).toBe(false);
    expect(endShown(sighting(1, { width: 350, height: 0 }))).toBe(false);
  });
});

describe('where the inline end is watched', () => {
  it('watches nothing on a phone-width mount until the page is known: never the window', () => {
    layout = 'phone';
    // No screen around it: no page to read in.
    render(<TermsReader read={false} armed onEnd={() => {}} />);
    expect(Watcher.all).toEqual([]);
  });

  it('unlocks on a sliver short of the whole marker, never on half of it', () => {
    layout = 'phone';
    const onEnd = vi.fn();
    render(inScreen(onEnd));
    act(() => watching()[0]?.see(0.5));
    expect(onEnd).not.toHaveBeenCalled();
    act(() => watching()[0]?.see(0.97));
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('watches the page on a phone, never the window, which is no box there', () => {
    layout = 'phone';
    render(inScreen(() => {}));
    expect(watching().map((w) => w.root)).toEqual([slot('entry-body')]);
    expect(Watcher.all.some((w) => w.root === slot('scroll-area-viewport'))).toBe(false);
  });

  it('re-roots when the layout flips from a desk to a phone, and the old root’s sighting never counts', () => {
    const onEnd = vi.fn();
    render(inScreen(onEnd));
    const desk = watching();
    expect(desk.map((w) => w.root)).toEqual([slot('scroll-area-viewport')]);
    // The card narrows: the window lets go of its height. Before the resize notice re-roots the
    // watch, the old observer — rooted at a window that now holds the whole text — reports the
    // end "in view". It must not count.
    layout = 'phone';
    act(() => desk[0]?.see());
    expect(onEnd).not.toHaveBeenCalled();
    act(() => Layout.resize());
    expect(watching().map((w) => w.root)).toEqual([slot('entry-body')]);
    // Its last word can still land after the page took over: about the window, so it counts no more
    // than before.
    act(() => desk[0]?.see());
    expect(onEnd).not.toHaveBeenCalled();
    // Scrolled to the end of the page: that counts.
    act(() => watching()[0]?.see());
    expect(onEnd).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledWith('inline');
  });

  it('re-roots when the layout flips from a phone to a desk', () => {
    layout = 'phone';
    render(inScreen(() => {}));
    expect(watching().map((w) => w.root)).toEqual([slot('entry-body')]);
    layout = 'desk';
    act(() => Layout.resize());
    expect(watching().map((w) => w.root)).toEqual([slot('scroll-area-viewport')]);
  });
});
