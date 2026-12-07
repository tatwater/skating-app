import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { ThemePair } from '../../../.storybook/theme';
import { type MetricDay, MetricDays } from './metric-days';
import { must } from './storyKit';

/**
 * A number's recent days — dark and light, in a wide container (a column a day) and a phone's
 * (a row a day). Two weeks of reports filed, with a day nothing was written and one saved with no
 * number; then the edges: nothing written at all, one huge day, and the held box.
 */

const WEEKDAYS = ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'] as const;

/** Fourteen days from 1 Oct, each value or a gap. */
function fortnight(values: readonly (number | 'notWritten' | 'notRecorded')[]): MetricDay[] {
  return values.map((v, i) => {
    const date = i + 1;
    const weekday = WEEKDAYS[i % 7] ?? '';
    const day = `${weekday} ${date} Oct`;
    const key = `2026-10-${String(date).padStart(2, '0')}`;
    if (v === 'notWritten') {
      return {
        key,
        day,
        short: [weekday, String(date)],
        value: null,
        figure: 'Not written',
        note: true,
      };
    }
    if (v === 'notRecorded') {
      return {
        key,
        day,
        short: [weekday, String(date)],
        value: null,
        figure: 'Not recorded',
        note: true,
      };
    }
    return {
      key,
      day,
      short: [weekday, String(date)],
      value: v,
      figure: v.toLocaleString('en-US'),
    };
  });
}

const REPORTS = fortnight([1, 0, 3, 7, 'notWritten', 12, 24, 18, 9, 'notRecorded', 4, 6, 15, 3]);

const meta = {
  title: 'Kit/MetricDays',
  component: MetricDays,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: {
    heading: 'The last 14 days',
    'aria-label': 'Reports filed, the last 14 days',
    days: REPORTS,
  },
} satisfies Meta<typeof MetricDays>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The caller's container decides the layout: columns from 36 rem, rows under it. Dark over light,
 *  so the wide one has its room. */
const WIDTHS = [
  { key: 'wide', px: 720 },
  { key: 'narrow', px: 328 },
] as const;

const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

const pair = (args: Parameters<typeof MetricDays>[0]) => (
  <ThemePair surface="admin" columns="one" heading>
    {() => (
      <div className="flex flex-col gap-(--space-8)">
        {WIDTHS.map((w) => (
          <div
            key={w.key}
            data-width={w.key}
            className="@container"
            style={{ width: w.px, maxWidth: '100%' }}
          >
            <MetricDays {...args} />
          </div>
        ))}
      </div>
    )}
  </ThemePair>
);

const dayEls = (box: HTMLElement) => [
  ...box.querySelectorAll<HTMLElement>('[data-slot="metric-day"]'),
];

/**
 * Two weeks: wide, the days stand in one row of columns, each bar as tall as its share of the
 * largest; narrow, they lie in rows, each bar as long. The gaps draw no bar.
 */
export const Fortnight: Story = {
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    await expect(quads(canvasElement)).toHaveLength(2);
    const max = 24;
    for (const q of quads(canvasElement)) {
      const wide = must(q.querySelector<HTMLElement>('[data-width="wide"]'));
      const narrow = must(q.querySelector<HTMLElement>('[data-width="narrow"]'));
      await expect(dayEls(wide)).toHaveLength(14);
      await expect(wide.querySelectorAll('[data-slot="day-bar"]')).toHaveLength(12);
      // Wide: one line of columns; each bar's height its share of the tallest's track.
      await waitFor(() => {
        const days = dayEls(wide);
        const tops = new Set(days.map((d) => Math.round(d.getBoundingClientRect().top)));
        expect(tops.size).toBe(1);
        const bars = days.map((d) => d.querySelector<HTMLElement>('[data-slot="day-bar"]'));
        const track = must(bars[6]?.parentElement).getBoundingClientRect().height;
        REPORTS.forEach((d, i) => {
          if (d.value === null) {
            expect(bars[i]).toBeNull();
            return;
          }
          const want = Math.max(d.value / max, 0.02) * track;
          expect(Math.abs(must(bars[i]).getBoundingClientRect().height - want)).toBeLessThanOrEqual(
            1,
          );
        });
      });
      // Narrow: a row a day, stacked, each bar's length its share.
      await waitFor(() => {
        const days = dayEls(narrow);
        const tops = days.map((d) => d.getBoundingClientRect().top);
        expect(tops.every((t, i) => i === 0 || t > (tops[i - 1] ?? 0))).toBe(true);
        const tallest = must(
          days[6]?.querySelector('[data-slot="day-bar"]'),
        ).getBoundingClientRect();
        const lane = must(
          days[6]?.querySelector('[data-slot="day-bar"]')?.parentElement,
        ).getBoundingClientRect();
        expect(Math.abs(tallest.width - lane.width)).toBeLessThanOrEqual(1);
      });
      await expect(narrow.scrollWidth).toBeLessThanOrEqual(narrow.clientWidth);
      await expect(wide.scrollWidth).toBeLessThanOrEqual(wide.clientWidth);
    }
  },
};

/** Nothing written in two weeks: every day a dotted rule and its words, never a row of zeros. */
export const NothingWritten: Story = {
  args: { days: fortnight(Array.from({ length: 14 }, () => 'notWritten' as const)) },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-slot="day-bar"]')).toHaveLength(0);
    await expect(canvasElement.querySelectorAll('[data-slot="metric-day"]')).toHaveLength(56);
  },
};

/** One huge day beside quiet ones: the quiet days stand as slivers, never vanish. */
export const OneBigDay: Story = {
  args: { days: fortnight([2, 0, 1, 3, 1, 0, 148_000, 2, 1, 0, 4, 1, 2, 3]) },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    const wide = must(canvasElement.querySelector<HTMLElement>('[data-width="wide"]'));
    await waitFor(() => {
      for (const bar of wide.querySelectorAll<HTMLElement>('[data-slot="day-bar"]')) {
        expect(bar.getBoundingClientRect().height).toBeGreaterThan(0);
      }
    });
    await expect(wide.scrollWidth).toBeLessThanOrEqual(wide.clientWidth);
  },
};

/** A week, not two: seven columns share the whole width, none left empty. */
export const Week: Story = {
  args: {
    heading: 'The last 7 days',
    'aria-label': 'Reports filed, the last 7 days',
    days: fortnight([3, 0, 5, 'notWritten', 9, 2, 4]),
  },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const wide = must(q.querySelector<HTMLElement>('[data-width="wide"]'));
      await waitFor(() => {
        const days = dayEls(wide);
        expect(days).toHaveLength(7);
        const list = must(wide.querySelector('ol')).getBoundingClientRect();
        const last = must(days[6]).getBoundingClientRect();
        expect(Math.abs(last.right - list.right)).toBeLessThanOrEqual(1);
        expect(new Set(days.map((d) => Math.round(d.getBoundingClientRect().top))).size).toBe(1);
      });
    }
  },
};

/** On its way: the held box, busy. */
export const Loading: Story = {
  args: { state: 'loading' },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    const held = [...canvasElement.querySelectorAll('[data-slot="metric-days-held"]')];
    await expect(held).toHaveLength(4);
    for (const h of held) await expect(h).toHaveAttribute('aria-busy', 'true');
    await expect(canvasElement.querySelectorAll('[data-slot="metric-day"]')).toHaveLength(0);
  },
};

/** Its read failed (a toast said so): the same box, still, and no days. */
export const Failed: Story = {
  args: { state: 'failed' },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    const held = [...canvasElement.querySelectorAll('[data-slot="metric-days-held"]')];
    await expect(held).toHaveLength(4);
    for (const h of held) await expect(h).toHaveAttribute('data-state', 'failed');
  },
};
