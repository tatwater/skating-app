import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { drawsSegment, SplitBar, type SplitPart, splitFill } from './split-bar';

/** The split bar: which parts draw, their shares, their inks, and a key that always says every part. */

const PARTS: SplitPart[] = [
  { key: 'use', label: 'Kept by use', value: 2_211 },
  { key: 'boost', label: 'A boost', value: 0 },
  { key: 'putIn', label: 'A put-in', value: 340 },
  { key: 'failed', label: 'Couldn’t decide', value: 4, tone: 'warn' },
  { key: 'rest', label: 'Goes dormant', value: 21_056, tone: 'hatched', trailing: true },
];

const bar = (parts: readonly SplitPart[] = PARTS) =>
  render(<SplitBar label="What kept each one" parts={parts} />);

const segments = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('[data-slot="split-part"]'),
];
const keyOf = (root: HTMLElement, key: string) =>
  root.querySelector<HTMLElement>(`[data-slot="split-key"][data-key="${key}"]`);

describe('drawsSegment', () => {
  it('draws a positive, finite count only', () => {
    expect([1, 0.5, 0, -1, Number.NaN, Number.POSITIVE_INFINITY].map(drawsSegment)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('splitFill', () => {
  it('takes the gray ramp by position, line2 past its end', () => {
    expect([0, 1, 2, 3, 4, 9].map((i) => splitFill({}, i))).toEqual([
      'bg-fg1',
      'bg-fg2',
      'bg-fg3',
      'bg-line2',
      'bg-line2',
      'bg-line2',
    ]);
  });
  it('lets a tone step out of the ramp', () => {
    expect(splitFill({ tone: 'warn' }, 0)).toBe('bg-warn');
    expect(splitFill({ tone: 'hatched' }, 0)).toContain('repeating-linear-gradient');
  });
});

describe('SplitBar', () => {
  it('is one picture to a reader, named by its label', () => {
    bar();
    expect(screen.getByRole('img', { name: 'What kept each one' })).toBeInTheDocument();
  });

  it('draws a segment per part with a count, each growing by its count from a zero basis', () => {
    const { container } = bar();
    const segs = segments(container);
    expect(segs.map((s) => s.dataset.key)).toEqual(['use', 'putIn', 'failed', 'rest']);
    expect(segs.map((s) => s.style.flexGrow)).toEqual(['2211', '340', '4', '21056']);
    for (const s of segs) expect(s.style.flexBasis).toBe('0px');
  });

  it('keeps a part of 0 in the key, with its 0', () => {
    const { container } = bar();
    expect(keyOf(container, 'boost')?.textContent).toBe('A boost0');
  });

  it('inks each segment and its key swatch alike, by position unless toned', () => {
    const { container } = bar();
    const [use, putIn, failed, rest] = segments(container);
    expect(use).toHaveClass('bg-fg1');
    // Position counts every part, drawn or not: the put-in is third.
    expect(putIn).toHaveClass('bg-fg3');
    expect(failed).toHaveClass('bg-warn');
    expect(rest?.className).toContain('repeating-linear-gradient');
    const swatch = keyOf(container, 'putIn')?.querySelector('i');
    expect(swatch).toHaveClass('bg-fg3');
  });

  it('turns a warn part’s label amber and sends a trailing key to the far end', () => {
    const { container } = bar();
    expect(keyOf(container, 'failed')?.querySelector('dt')).toHaveClass('text-warn');
    expect(keyOf(container, 'use')?.querySelector('dt')).toHaveClass('text-fg3');
    expect(keyOf(container, 'rest')).toHaveClass('sm:ms-auto');
    expect(keyOf(container, 'use')).not.toHaveClass('sm:ms-auto');
  });

  it('writes counts with en-US grouping unless told otherwise, and a sub-line when given', () => {
    const { container, unmount } = bar([
      { key: 'a', label: 'A', value: 21_056, sub: '12 from an earlier try' },
    ]);
    expect(keyOf(container, 'a')?.textContent).toBe('A21,05612 from an earlier try');
    unmount();
    const custom = render(
      <SplitBar label="L" parts={[{ key: 'a', label: 'A', value: 3 }]} format={(v) => `${v}×`} />,
    );
    expect(keyOf(custom.container, 'a')?.textContent).toBe('A3×');
  });

  it('draws an empty bar, never a full one, when every part is 0', () => {
    const { container } = bar([
      { key: 'a', label: 'A', value: 0 },
      { key: 'b', label: 'B', value: 0 },
    ]);
    expect(segments(container)).toHaveLength(0);
    expect(container.querySelectorAll('[data-slot="split-key"]')).toHaveLength(2);
  });
});
