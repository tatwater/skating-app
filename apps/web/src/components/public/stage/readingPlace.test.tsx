import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { placeAt } from './readingPlace';
import { SignedOutStage } from './SignedOutStage';

/**
 * The reader's place as a window changes shape. jsdom lays nothing out, so the two layouts are played
 * here: the tall one scrolls the stage and sets each paragraph 400 high under a 300-high title, the
 * wide one scrolls the column and sets it 100 high, its reading line under a 100-high header.
 */
const PARAGRAPHS = 20;
let wide = false;
const flips = new Set<() => void>();

const scroller = () =>
  document.querySelector<HTMLElement>('[data-scroll-restoration-id="page:/privacy"]');
const column = () => document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
const live = () => (wide ? column() : scroller()) as HTMLElement;

/** The window turned over: the old scroller lets go of its place, then the media query speaks. */
function turn(scrollEventFirst = false) {
  const old = live();
  wide = !wide;
  old.scrollTop = 0;
  if (scrollEventFirst) old.dispatchEvent(new Event('scroll'));
  act(() => {
    for (const flip of flips) flip();
  });
  live().dispatchEvent(new Event('scroll'));
}

function read(to: number) {
  live().scrollTop = to;
  live().dispatchEvent(new Event('scroll'));
}

beforeEach(() => {
  wide = false;
  flips.clear();
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const layout = query.includes('min-aspect-ratio');
    return {
      get matches() {
        return layout && wide;
      },
      addEventListener: (_: string, run: () => void) => layout && flips.add(run),
      removeEventListener: (_: string, run: () => void) => flips.delete(run),
    } as unknown as MediaQueryList;
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.tagName === 'HEADER') return new DOMRect(0, 0, 1000, 100);
    const i = [...document.querySelectorAll('[data-slot="stage-reading"] p')].indexOf(this);
    if (i < 0) return new DOMRect(0, 0, 1000, 800);
    const [start, height] = wide ? [200, 100] : [300, 400];
    return new DOMRect(0, start + i * height - live().scrollTop, 300, height);
  });
});
afterEach(() => vi.restoreAllMocks());

const privacy = (
  <SignedOutStage path="/privacy" signedIn={false}>
    {Array.from({ length: PARAGRAPHS }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
      <p key={i}>Paragraph {i}</p>
    ))}
  </SignedOutStage>
);

describe('the reader’s place, when the window turns', () => {
  it.each([
    ['', false],
    [', the old layout’s last scroll heard first', true],
  ])('is the same line of the same paragraph, there and back%s', (_, scrollEventFirst) => {
    render(privacy);
    // Half way through the seventh: 300 + 6 × 400 + 200.
    read(2900);
    turn(scrollEventFirst);
    // The same half, at the line under the wide header: 200 + 6 × 100 + 50 − 150.
    expect(column()?.scrollTop).toBe(700);
    turn(scrollEventFirst);
    expect(scroller()?.scrollTop).toBe(2900);
  });

  it('is where they read on to, after a turn', () => {
    render(privacy);
    read(2900);
    turn();
    read(1050);
    turn();
    // The tenth paragraph's end is the eleventh's start: 300 + 10 × 400.
    expect(scroller()?.scrollTop).toBe(4300);
  });

  it('is the top for someone who hasn’t started', () => {
    render(privacy);
    read(120);
    turn();
    expect(column()?.scrollTop).toBe(0);
  });

  it('is nobody’s business off a reading page', () => {
    const { rerender, unmount } = render(privacy);
    expect(flips.size).toBe(1);
    rerender(
      <SignedOutStage path="/" signedIn={false}>
        <h1>Find wild ice.</h1>
      </SignedOutStage>,
    );
    expect(flips.size).toBe(0);
    unmount();
  });
});

describe('placeAt', () => {
  it('has none past the end, or on a page with no words', () => {
    render(privacy);
    expect(placeAt([], 0)).toBeNull();
    expect(placeAt(document.querySelectorAll('[data-slot="stage-reading"] p'), 1e6)).toBeNull();
  });
});
