import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { SwitchRow } from '@/components/kit/switch';

import { CREDIT_FIT_SLACK_PX, measureTextIn, summerAerialCreditLines } from './summerAerial';

/**
 * **Does the summer aerial's date fit one line under its switch?** (F-13; the founder, 2026-11-29:
 * the date line left-aligned with the switch's left edge, across the row's whole inner width.)
 * Measured, never estimated: the rack's *Summer aerial* row at the rack's 9rem, the line from the
 * switch's left edge to the row's inner right edge, and the credits set in the line's own type
 * (the assist size) once the fonts have loaded — read through the same measure and the same rule
 * (`summerAerialCreditLines`) the credit draws with.
 *
 * What it found on macOS Chromium (Saira, 12 px): 129 px of line; a single month 85–89.5 px (the
 * widest, *NAIP May 2020*); the pilot's ranges 145.5 and 146 px and the widest pair 159 px, 153.5 px
 * with the dash unspaced — so a month is one line, a range wraps at its dash (its lines at most
 * 98 and 58.5 px), and no small change (the dash's spacing) brings a range onto one line.
 */
const meta = {
  title: 'Admin/Body/Aerial credit fit',
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The months NAIP flies in this region (§2.1's season, its off-season fallbacks included). */
const MONTHS = ['May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'];
/** The program years the region's archive can hold. */
const YEARS = Array.from({ length: 16 }, (_, i) => String(2011 + i));

function Rack() {
  return (
    <div className="m-(--space-5) w-[9rem] rounded-control bg-plate">
      <SwitchRow label="Summer aerial" checked onCheckedChange={() => {}} />
      {/* The date line as the credit sets it: the assist size, at the switch's left edge. */}
      <div className="px-[0.75em] text-kick">
        <span data-slot="fit-line" className="block text-assist leading-none text-fg2">
          NAIP
        </span>
      </div>
    </div>
  );
}

/** The widest of `words` as `line`'s type draws them. */
const widest = (measure: (t: string) => number, words: string[]) =>
  words.reduce((a, b) => (measure(b) > measure(a) ? b : a));

const play: Story['play'] = async ({ canvasElement }) => {
  await document.fonts.ready;
  const line = must(canvasElement.querySelector<HTMLElement>('[data-slot="fit-line"]'));
  await expect(document.fonts.check(`12px "Saira Variable"`)).toBe(true);
  const row = must(canvasElement.querySelector<HTMLElement>('[data-slot="switch-row"]'));
  const track = must(canvasElement.querySelector<HTMLElement>('[data-slot="switch-track"]'));
  // The line starts where the switch does and runs to the row's inner edge.
  const lineBox = line.getBoundingClientRect();
  await expect(Math.abs(lineBox.left - track.getBoundingClientRect().left)).toBeLessThan(1);
  const available = line.clientWidth;
  const rowInner =
    row.getBoundingClientRect().right -
    Number.parseFloat(getComputedStyle(row).paddingRight) -
    lineBox.left;
  await expect(Math.abs(available - rowInner)).toBeLessThan(1);
  await expect(available).toBeGreaterThan(120);
  await expect(available).toBeLessThan(140);

  const measure = measureTextIn(line);
  const month = widest(measure, MONTHS);
  const year = widest(measure, YEARS);
  const widestMonth = `NAIP ${month} ${year}`;
  const widestRange = `NAIP ${month} ${year} – ${month} ${year}`;
  const lines = (credit: string) => summerAerialCreditLines(credit, available, measure);

  // A single month fits with room to spare on any machine — one line.
  await expect(measure(widestMonth) + CREDIT_FIT_SLACK_PX).toBeLessThanOrEqual(available);
  await expect(lines(widestMonth)).toEqual([widestMonth]);
  await expect(lines('NAIP Sep 2023')).toEqual(['NAIP Sep 2023']);
  // Every range is too wide even without the slack — so it wraps at its dash everywhere, and the
  // wider of its two lines fits.
  for (const range of ['NAIP Jun 2021 – Aug 2023', 'NAIP Jul 2024 – Aug 2025', widestRange]) {
    await expect(measure(range)).toBeGreaterThan(available);
    const [first, second] = lines(range);
    await expect(first?.endsWith(' –')).toBe(true);
    await expect(Math.max(measure(first ?? ''), measure(second ?? ''))).toBeLessThan(available);
  }
  // Unspacing the dash buys too little to matter.
  await expect(measure(widestRange.replace(' – ', '–'))).toBeGreaterThan(available);
  // The states' words, each with *NAIP ·* before it, are one line.
  for (const state of ['Didn’t load', 'None in view', 'Zoom in']) {
    await expect(lines(`NAIP · ${state}`)).toHaveLength(1);
  }
  await expect(lines('Part didn’t load')).toHaveLength(1);
};

/** Dark: the rack as the console draws it most. */
export const Measured: Story = { render: () => <Rack />, play };

/** Light: the same type and the same widths. */
export const MeasuredLight: Story = {
  render: () => <Rack />,
  globals: { mode: 'light' },
  play,
};
