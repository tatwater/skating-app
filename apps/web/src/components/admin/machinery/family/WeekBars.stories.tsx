import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { computedColor, sameColor } from '@/components/kit/measure';
import { must } from '@/components/kit/storyKit';

import { type WeekBar, WeekBars } from './WeekBars';

/**
 * A kit candidate (proposed, not promoted): a row's week of bars — seven days, oldest first, each as
 * tall as its count against the week's largest; a zero day a hairline stub, a day with trouble red or
 * amber and always standing, a day nobody recorded a dotted stub.
 */
const meta = {
  title: 'Admin/Machinery/Family scaffold/Week bars',
  component: WeekBars,
  globals: { surface: 'admin', mode: 'dark' },
  args: {
    label: 'Removed, last 7 days: 0, 2, 5, 1, 0, 3, 4',
    bars: [
      { value: 0, tone: 'ok' },
      { value: 2, tone: 'ok' },
      { value: 5, tone: 'ok' },
      { value: 1, tone: 'amber' },
      { value: 0, tone: 'ok' },
      { value: 3, tone: 'red' },
      { value: 4, tone: 'ok' },
    ],
  },
} satisfies Meta<typeof WeekBars>;

export default meta;
type Story = StoryObj<typeof meta>;

const INK = { ok: 'var(--fg2)', amber: 'var(--warn)', red: 'var(--bad)' } as const;

const bars = (root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>('[data-slot="week-bar"]'),
];

/** A week: heights by count, the tones by meaning; one image for a reader. */
export const AWeek: Story = {
  play: async ({ canvasElement, args }) => {
    const strip = must(canvasElement.querySelector<HTMLElement>('[data-slot="week-bars"]'));
    await expect(strip).toHaveAttribute('role', 'img');
    await expect(strip).toHaveAccessibleName(args.label);
    // Read and judged in one retry, from a fresh query (a sample taken early is judged late otherwise).
    await waitFor(() => {
      const drawn = bars(canvasElement);
      const h = drawn.map((b) => b.getBoundingClientRect().height);
      const box = must(drawn[2]).parentElement?.getBoundingClientRect().height ?? 0;
      // The week's largest fills the strip; 2 of 5 is two-fifths of it.
      expect(must(h[2])).toBeCloseTo(box, 0);
      expect(must(h[1])).toBeCloseTo((box * 2) / 5, 0);
      // A zero day is a hairline, not a bar.
      expect(must(h[0])).toBeLessThanOrEqual(2);
    });
    for (const b of bars(canvasElement)) {
      const tone = b.dataset.tone as WeekBar['tone'];
      if (tone === 'none' || b.dataset.value === '0') continue;
      await expect(getComputedStyle(b).backgroundColor).toEqual(
        sameColor(computedColor(b, INK[tone])),
      );
    }
  },
};
export const AWeekLight: Story = { globals: { surface: 'admin', mode: 'light' } };
export const AWeekFourUp: Story = { name: 'A week · four-up', parameters: { fourUp: true } };

/** Nothing recorded for two days, then a quiet week: dotted stubs, then solid ones. */
export const NotRecorded: Story = {
  args: {
    label: 'Removed, last 7 days: not recorded, not recorded, 0, 0, 0, 0, 0',
    bars: [
      { value: 0, tone: 'none' },
      { value: 0, tone: 'none' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
    ],
  },
  play: async ({ canvasElement }) => {
    const drawn = bars(canvasElement);
    await expect(getComputedStyle(must(drawn[0])).borderBottomStyle).toBe('dotted');
    await expect(getComputedStyle(must(drawn[2])).borderBottomStyle).toBe('solid');
  },
};

/** A day with trouble stands up even when it changed nothing: the color is the point. */
export const TroubleOnAQuietDay: Story = {
  args: {
    label: 'Removed, last 7 days: 0, 0, 0, 0, 0, 0, 0',
    bars: [
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'ok' },
      { value: 0, tone: 'red' },
      { value: 0, tone: 'red' },
      { value: 0, tone: 'amber' },
    ],
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const drawn = bars(canvasElement);
      const tall = drawn.map((b) => b.getBoundingClientRect().height);
      expect(must(tall[4])).toBeGreaterThan(8);
      expect(must(tall[0])).toBeLessThanOrEqual(2);
    });
  },
};
