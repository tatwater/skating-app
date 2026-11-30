import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { SwitchRow } from '@/components/kit/switch';

import { RACK_WIDTHS, rackWidth } from './BodyMapPane';
import { measureTextIn, summerAerialCreditLine, summerAerialShortYears } from './summerAerial';

/**
 * **Does the summer aerial's date fit one line under its switch?** (F-13; the founder, 2026-11-29:
 * the date line left-aligned with the switch's left edge across the row's whole inner width, always
 * one line — a range's short years, *NAIP Jun ’21 – Aug ’23*, where the whole doesn't fit, cut with
 * an ellipsis where even they don't.) Measured, never estimated: the rack's *Summer aerial* row at
 * the rack's width with that row in it (`rackWidth`) and at its old 9rem, the line from the
 * switch's left edge to the row's inner right edge, and every credit set in the line's own type
 * (the assist size) once the fonts have loaded — through the same measure and the same rule
 * (`summerAerialCreditLine`) the credit draws with. Every month pair of the region's years, both
 * forms.
 *
 * What it found on macOS Chromium (Saira, 12 px; `window.__creditFit` holds the numbers): the line is
 * 153 px at the rack's 10.5rem and 129 px at its first 9rem; a single month 72.8–89.5 px; a range
 * 129.6–159.1 px whole and 104.1–133.6 px in short years (the widest *NAIP May ’20 – May ’26*, the
 * narrowest *NAIP Jan ’11 – Jul ’11*). At 10.5rem every short form fits with 19 px to spare and the
 * narrower whole ranges (the pilot's Champlain range, 145.5 px) fit whole; at 9rem the widest short
 * forms miss by up to 4.6 px and would be cut.
 */
const meta = {
  title: 'Admin/Body/Aerial credit fit',
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The program years the region's archive can hold. */
const YEARS = Array.from({ length: 16 }, (_, i) => 2011 + i);

function Rack({ width, slot }: { width: string; slot: string }) {
  return (
    <div className={`m-(--space-5) ${width} rounded-control bg-plate`}>
      <SwitchRow label="Summer aerial" checked onCheckedChange={() => {}} />
      {/* The date line as the credit sets it: the assist size, at the switch's left edge. */}
      <div className="px-[0.75em] text-kick">
        <span data-slot={slot} className="block text-assist leading-none text-fg2">
          NAIP
        </span>
      </div>
    </div>
  );
}

/** Every range of the region's years, as words: each month pair, the widest years and the narrowest. */
function ranges(): string[] {
  const out: string[] = [];
  for (const a of MONTHS)
    for (const b of MONTHS)
      for (const [y1, y2] of [
        [2020, 2022],
        [2011, 2011],
        [2018, 2020],
        [2024, 2025],
      ] as const) {
        if (a === b && y1 === y2) continue;
        out.push(`NAIP ${a} ${y1} – ${b} ${y2}`);
      }
  for (const y1 of YEARS)
    for (const y2 of YEARS) if (y1 < y2) out.push(`NAIP May ${y1} – May ${y2}`);
  return out;
}

const span = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];

const play: Story['play'] = async ({ canvasElement }) => {
  await document.fonts.ready;
  await expect(document.fonts.check(`12px "Saira Variable"`)).toBe(true);
  const found: Record<string, unknown> = {};
  for (const slot of ['fit-line', 'fit-line-9rem']) {
    const line = must(canvasElement.querySelector<HTMLElement>(`[data-slot="${slot}"]`));
    const rack = must(line.closest<HTMLElement>('.rounded-control'));
    const row = must(rack.querySelector<HTMLElement>('[data-slot="switch-row"]'));
    const track = must(rack.querySelector<HTMLElement>('[data-slot="switch-track"]'));
    // The line starts where the switch does and runs to the row's inner edge.
    const box = line.getBoundingClientRect();
    await expect(Math.abs(box.left - track.getBoundingClientRect().left)).toBeLessThan(1);
    const available = box.width;
    const inner =
      row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight);
    await expect(Math.abs(box.right - inner)).toBeLessThan(1);
    const measure = measureTextIn(line);
    const months = MONTHS.flatMap((m) => YEARS.map((y) => `NAIP ${m} ${y}`));
    const whole = ranges();
    const short = whole.map((r) => summerAerialShortYears(r) as string);
    const shortWidths = short.map(measure);
    found[slot] = {
      available,
      month: span(months.map(measure)),
      range: span(whole.map(measure)),
      short: span(shortWidths),
      widestShort: short[shortWidths.indexOf(Math.max(...shortWidths))],
      narrowestShort: short[shortWidths.indexOf(Math.min(...shortWidths))],
      shortCut: shortWidths.filter((w) => w > available + 0.5).length,
      ranges: whole.length,
      states: ['Didn’t load', 'None in view', 'Zoom in', 'Part didn’t load'].map((w) =>
        measure(`NAIP · ${w}`),
      ),
    };
    (window as unknown as { __creditFit: unknown }).__creditFit = found;
    // A single month is always whole on one line.
    for (const m of months)
      await expect(summerAerialCreditLine(m, available, measure)).toEqual({ shown: m, cut: false });
    // Every range shows one line: whole, or its short years — and at the rack's width those always
    // fit (at the first 9rem the widest miss by a few pixels and are cut).
    for (const r of whole) {
      const got = summerAerialCreditLine(r, available, measure);
      await expect([r, summerAerialShortYears(r)]).toContain(got.shown);
      if (slot === 'fit-line') await expect(got.cut).toBe(false);
    }
    // The states' words, each with *NAIP ·* before it, fit whole.
    for (const state of ['Didn’t load', 'None in view', 'Zoom in', 'Part didn’t load'])
      await expect(summerAerialCreditLine(`NAIP · ${state}`, available, measure).cut).toBe(false);
  }
  (window as unknown as { __creditFit: unknown }).__creditFit = found;
};

function Racks() {
  return (
    <div className="flex flex-wrap">
      <Rack width={rackWidth([], true)} slot="fit-line" />
      <Rack width={RACK_WIDTHS.narrow} slot="fit-line-9rem" />
    </div>
  );
}

/** Dark: the rack as the console draws it most. */
export const Measured: Story = { render: () => <Racks />, play };

/** Light: the same type and the same widths. */
export const MeasuredLight: Story = {
  render: () => <Racks />,
  globals: { mode: 'light' },
  play,
};
