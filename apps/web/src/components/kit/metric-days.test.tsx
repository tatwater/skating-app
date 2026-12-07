import { render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

import { DAY_SLIVER, dayHeights, type MetricDay, MetricDays } from './metric-days';

/** A number's recent days: heights against the largest, gaps never zeros, and the held box. */

beforeAll(() => {
  // jsdom has no Web Animations: the held box's skeleton shimmers.
  Element.prototype.animate ??= (() => ({ cancel: () => {} })) as never;
});

describe('dayHeights', () => {
  it('stands each day against the largest, the largest whole', () => {
    expect(dayHeights([2, 8, 4])).toEqual([0.25, 1, 0.5]);
  });
  it('keeps a day without a number out of the scale, as null', () => {
    expect(dayHeights([null, 10, null, 5])).toEqual([null, 1, null, 0.5]);
  });
  it('stands a day of 0, or less, as a sliver — counted, never missing', () => {
    expect(dayHeights([0, 10, -3])).toEqual([DAY_SLIVER, 1, DAY_SLIVER]);
  });
  it('stands every day a sliver when none is above 0', () => {
    expect(dayHeights([0, 0])).toEqual([DAY_SLIVER, DAY_SLIVER]);
    expect(dayHeights([-1, null])).toEqual([DAY_SLIVER, null]);
  });
  it('keeps a number that isn’t finite out of the scale, as a day without one', () => {
    expect(dayHeights([Number.NaN, 4, Number.POSITIVE_INFINITY])).toEqual([null, 1, null]);
  });
  it('never lets a tiny day under the sliver', () => {
    expect(dayHeights([1, 1_000])).toEqual([DAY_SLIVER, 1]);
  });
  it('holds for any days: null stays null, the rest within sliver–1, the largest whole', () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: -1_000, max: 1_000_000 }), { nil: null }), {
          maxLength: 30,
        }),
        (values) => {
          const heights = dayHeights(values);
          expect(heights).toHaveLength(values.length);
          const max = Math.max(0, ...values.map((v) => v ?? 0));
          values.forEach((v, i) => {
            const h = heights[i];
            if (v === null) {
              expect(h).toBeNull();
              return;
            }
            expect(h).toBeGreaterThanOrEqual(DAY_SLIVER);
            expect(h).toBeLessThanOrEqual(1);
            if (max > 0 && v === max) expect(h).toBe(1);
          });
        },
      ),
    );
  });
});

const DAYS: MetricDay[] = [
  { key: '2026-10-12', day: 'Mon 12 Oct', short: ['Mon', '12'], value: 4, figure: '4' },
  {
    key: '2026-10-13',
    day: 'Tue 13 Oct',
    short: ['Tue', '13'],
    value: null,
    figure: 'Not written',
    note: true,
    kind: 'gap',
  },
  { key: '2026-10-14', day: 'Wed 14 Oct', short: ['Wed', '14'], value: 8, figure: '8' },
];

const days = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>('[data-slot="metric-day"]'),
];

describe('MetricDays', () => {
  it('is a section named for a reader, its kicker the caller’s', () => {
    render(
      <MetricDays heading="The last 3 days" aria-label="Reports, the last 3 days" days={DAYS} />,
    );
    expect(screen.getByRole('region', { name: 'Reports, the last 3 days' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('The last 3 days');
  });

  it('draws a bar for a day with a number, at its height, and a dotted rule for one without', () => {
    const { container } = render(<MetricDays heading="T" aria-label="L" days={DAYS} />);
    const [mon, tue, wed] = days(container);
    const h = (el?: HTMLElement) =>
      el?.querySelector<HTMLElement>('[data-slot="day-bar"]')?.style.getPropertyValue('--h');
    expect(h(mon)).toBe('0.5');
    expect(h(wed)).toBe('1');
    expect(tue?.querySelector('[data-slot="day-bar"]')).toBeNull();
    expect(tue?.querySelector('.border-dotted')).not.toBeNull();
  });

  it('says a number in the mono and words about a day in prose ink', () => {
    const { container } = render(<MetricDays heading="T" aria-label="L" days={DAYS} />);
    const [mon, tue] = days(container);
    expect(mon?.querySelector('[data-slot="day-figure"]')).toHaveClass('text-mono-sm');
    expect(tue?.querySelector('[data-slot="day-figure"]')).toHaveClass('text-assist', 'text-fg3');
    expect(tue?.querySelector('[data-slot="day-figure"]')).not.toHaveClass('text-mono-sm');
  });

  it('titles each day with its words and figure, and carries its key and kind', () => {
    const { container } = render(<MetricDays heading="T" aria-label="L" days={DAYS} />);
    const [mon, tue] = days(container);
    expect(tue).toHaveAttribute('title', 'Tue 13 Oct · Not written');
    expect(tue).toHaveAttribute('data-date', '2026-10-13');
    expect(tue).toHaveAttribute('data-kind', 'gap');
    expect(mon?.hasAttribute('data-kind')).toBe(false);
  });

  it('draws the day’s words for rows and its two short lines for columns', () => {
    const { container } = render(<MetricDays heading="T" aria-label="L" days={DAYS} />);
    const [mon] = days(container);
    expect(mon?.querySelector('[data-slot="day-words"]')?.textContent).toBe('Mon 12 Oct');
    expect(mon?.querySelector('[aria-hidden="true"]')?.textContent).toBe('Mon12');
  });

  it('gives each day a column, however many days there are', () => {
    const { container } = render(<MetricDays heading="T" aria-label="L" days={DAYS} />);
    expect(container.querySelector('ol')?.style.getPropertyValue('--days')).toBe(
      'repeat(3, minmax(0, 1fr))',
    );
  });

  it('holds its box while on its way, busy, with no days', () => {
    const { container } = render(
      <MetricDays heading="T" aria-label="L" days={DAYS} state="loading" />,
    );
    const held = container.querySelector('[data-slot="metric-days-held"]');
    expect(held).toHaveAttribute('data-state', 'loading');
    expect(held).toHaveAttribute('aria-busy', 'true');
    expect(days(container)).toHaveLength(0);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('holds its box after a failure, not busy, with no days', () => {
    const { container } = render(
      <MetricDays heading="T" aria-label="L" days={[]} state="failed" />,
    );
    const held = container.querySelector('[data-slot="metric-days-held"]');
    expect(held).toHaveAttribute('data-state', 'failed');
    expect(held?.hasAttribute('aria-busy')).toBe(false);
    expect(days(container)).toHaveLength(0);
  });
});
