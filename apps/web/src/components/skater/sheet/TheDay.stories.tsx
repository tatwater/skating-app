import {
  openPostSheet,
  type SheetReport,
  sheetReducer,
  timelineFraction,
  timelineModel,
  type WindowHour,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { EndTimePanel } from './EndTimePanel';
import { Timeline } from './Timeline';
import type { SheetBody } from './useSheetBody';
import { WeatherBand } from './WeatherBand';

/** The day on a desk: its ruler, the weather under it, and *When* beside it. */
/** Five hours behind all year, so the clocks changing never makes it another time. */
const TZ = 'Etc/GMT+5';
const HOUR = 3_600_000;
/** The midnight of a day gone by. */
const DAY = Date.UTC(2026, 0, 16, 5);
const SUN = { sunriseMs: DAY + 7.35 * HOUR, sunsetMs: DAY + 16.33 * HOUR };

const reportFrom = (startMs: number, endMs: number): SheetReport => {
  const post = openPostSheet('body', { waterBodyId: 'b0', bodyName: 'Lake' }, DAY, () => 'r0');
  const first = post.reports[0] as SheetReport;
  const ended = sheetReducer(first.sheet, {
    type: 'select',
    field: 'endTime',
    key: 'chosen',
    value: { ms: endMs, precision: 'minute' },
  });
  const sheet = sheetReducer(ended, { type: 'giveLength', startMs, ms: endMs - startMs });
  return { ...first, sheet: { ...sheet, collapsed: { ...sheet.collapsed, endTime: false } } };
};

const hourly = (startMs: number, endMs: number): WindowHour[] =>
  Array.from({ length: Math.round((endMs - startMs) / HOUR) + 1 }, (_, i) => ({
    localHour: (((startMs - DAY) / HOUR + i) % 24) + (startMs < DAY ? 24 : 0),
    startMs: startMs + i * HOUR,
    temperatureC: -1 - (i % 4),
    windSpeedKph: 14 + (i % 5),
    windDirectionDeg: 315,
  }));

/** The ruler and the cards, as wide as a laptop's pane gives them. */
function TheDay({ startMs, endMs }: { startMs: number; endMs: number }) {
  const report = reportFrom(startMs, endMs);
  const hours = hourly(startMs, endMs);
  const model = timelineModel({ timeZone: TZ, nowMs: DAY + 72 * HOUR, startMs, endMs, sun: SUN });
  return (
    <div className="w-[56.5rem] bg-bg">
      <Timeline model={model} onSetEnd={() => {}} onSetStart={() => {}} pair />
      <WeatherBand
        hours={hours}
        windowHours={hours}
        endMs={endMs}
        timeZone={TZ}
        sun={SUN}
        fractionOf={(ms) => timelineFraction(model, ms)}
        report={report}
        dispatch={() => {}}
      />
    </div>
  );
}

const meta = {
  title: 'Skater/The day',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;

/** No card is over the next, no words of one are past its edge, and the sun's words are over its ticks. */
async function readable(canvasElement: HTMLElement) {
  const cards = within(canvasElement).getAllByRole('listitem');
  const boxes = cards.map((card) => card.getBoundingClientRect());
  for (const [i, box] of boxes.entries()) {
    const next = boxes[i + 1];
    if (next !== undefined) await expect(next.left).toBeGreaterThanOrEqual(box.right - 1);
    for (const words of must(cards[i]).children) {
      const said = words.getBoundingClientRect();
      if (said.width === 0) continue;
      await expect(said.left).toBeGreaterThanOrEqual(box.left - 1);
      await expect(said.right).toBeLessThanOrEqual(box.right + 1);
    }
  }
  for (const word of ['SUNRISE 7:21', 'SUNSET 4:19']) {
    const said = within(canvasElement).getByText(word);
    const box = said.getBoundingClientRect();
    const tick = must(said.parentElement).getBoundingClientRect();
    await expect(Math.abs((box.left + box.right) / 2 - tick.left)).toBeLessThan(2);
  }
  // Every word over the line has room of its own.
  const words = [...canvasElement.querySelectorAll<HTMLElement>('fieldset span')]
    .filter((el) => /^(SUN|START|END)/.test(el.textContent ?? ''))
    .map((el) => el.getBoundingClientRect());
  await expect(words).toHaveLength(4);
  for (const [i, a] of words.entries())
    for (const b of words.slice(i + 1))
      await expect(
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top + 1 || b.bottom <= a.top + 1,
      ).toBe(true);
}

/** 23 hours, ending twenty minutes before sunset. */
export const NearlyADay: StoryObj = {
  render: () => <TheDay startMs={DAY - 7 * HOUR} endMs={DAY + 16 * HOUR} />,
  play: async ({ canvasElement }) => {
    await readable(canvasElement);
    await expect(within(canvasElement).getByText('START 5:00')).toBeVisible();
  },
};

/** An afternoon: each card is under its own hour. */
export const AnAfternoon: StoryObj = {
  render: () => <TheDay startMs={DAY + 13 * HOUR} endMs={DAY + 16 * HOUR} />,
  play: async ({ canvasElement }) => {
    await readable(canvasElement);
    const card = within(canvasElement).getAllByRole('listitem')[0];
    const tick = within(canvasElement).getByText('1 PM', { selector: '[data-hour-label]' });
    await expect(
      Math.abs(
        must(card).getBoundingClientRect().left -
          must(tick.parentElement).getBoundingClientRect().left,
      ),
    ).toBeLessThan(2);
  },
};

function WhenBesideIt() {
  const [report, setReport] = useState(() =>
    reportFrom(DAY + 11 * HOUR, DAY + 13 * HOUR + 7 * 60_000),
  );
  return (
    <div className="w-[26.25rem] bg-bg max-lg:w-[19rem]">
      <EndTimePanel
        report={report}
        body={{ sunAt: () => SUN, timeZone: TZ } as unknown as SheetBody}
        dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing
        timeZone={TZ}
        photoEnd={null}
      />
    </div>
  );
}

/** A time on none of the chips is said under them, and three times and *Another time* are one line. */
export const When: StoryObj = {
  render: () => <WhenBesideIt />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    // Beside a laptop's map, and in the narrower column a tablet has for it, where one steps out.
    for (const [width, count] of [
      [1280, 4],
      [900, 3],
    ] as const) {
      await phoneScreen(width, 844);
      const lines = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="time-chips"]')];
      await expect(lines.length).toBeGreaterThanOrEqual(1);
      for (const line of lines) {
        const boxes = within(line)
          .getAllByRole('button')
          .map((chip) => chip.getBoundingClientRect())
          .filter((box) => box.width > 0);
        await expect(boxes).toHaveLength(count);
        await expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(1);
        const edge = must(line.parentElement).getBoundingClientRect().right;
        await expect(must(boxes.at(-1)).right).toBeLessThanOrEqual(edge + 0.5);
      }
    }
    await expect(c.getByText('1:07 PM')).toBeVisible();
    must(c.getAllByRole('button', { name: 'Reset' })[0]).click();
    await expect(await c.findByText(/^Your end time is off/)).toBeVisible();
    await expect(c.getByText(/Jan 16/, { selector: 'button *, button' })).toBeVisible();
  },
};
