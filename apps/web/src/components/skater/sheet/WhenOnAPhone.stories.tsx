import { type ObservedFrom, openPostSheet, type SheetReport, sheetReducer } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef, useState } from 'react';
import { expect, fireEvent, waitFor, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { EndTimePanel } from './EndTimePanel';
import { SHEET_COLUMN } from './sheetFrame';
import { useHoldStill } from './useHoldStill';
import type { SheetBody } from './useSheetBody';

/**
 * *When*, under a finger: what's being pressed or typed in is where it was once it's answered, whatever
 * opened or closed over it. A second press in the same place was landing on another question.
 */
/** Five hours behind all year, so the clocks changing never makes it another time. */
const TZ = 'Etc/GMT+5';
const HOUR = 3_600_000;
/** The midnight of a day gone by, on a report being edited: those aren't held to the week. */
const DAY = Date.UTC(2026, 0, 16, 5);
const BODY = {
  sunAt: () => ({ sunriseMs: DAY + 7.3 * HOUR, sunsetMs: DAY + 16.3 * HOUR }),
  timeZone: TZ,
} as unknown as SheetBody;

function Column({
  above,
  below,
  endMs = DAY + 13 * HOUR + 23 * 60_000,
  seen = 'on_ice',
}: {
  above: string;
  below: string;
  endMs?: number;
  seen?: ObservedFrom;
}) {
  const [report, setReport] = useState<SheetReport>(() => {
    const post = openPostSheet('body', { waterBodyId: 'b0', bodyName: 'Lake' }, DAY, () => 'r0');
    const first = post.reports[0] as SheetReport;
    const said = sheetReducer(first.sheet, {
      type: 'select',
      field: 'observedFrom',
      key: seen,
      value: seen,
    });
    const sheet = sheetReducer(said, {
      type: 'select',
      field: 'endTime',
      key: 'chosen',
      value: { ms: endMs, precision: 'minute' },
    });
    return {
      ...first,
      sheet: { ...sheet, collapsed: { ...sheet.collapsed, endTime: false } },
    };
  });
  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);
  return (
    <div data-phone="" className="flex h-svh flex-col bg-bg">
      <div data-slot="sheet-column" className={SHEET_COLUMN}>
        <div className="shrink-0" style={{ height: above }} />
        <div ref={sections} className="flex shrink-0 flex-col px-(--space-4)">
          <EndTimePanel
            report={report}
            body={BODY}
            dispatch={(action) =>
              setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))
            }
            setReport={(update) => setReport(update)}
            gaps={new Set()}
            editing
            timeZone={TZ}
            photoEnd={null}
          />
        </div>
        <div className="shrink-0" style={{ height: below }} />
      </div>
    </div>
  );
}

const meta = {
  title: 'Skater/When on a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;

const column = () => must(document.querySelector<HTMLElement>('[data-slot="sheet-column"]'));
const top = (el: Element) => el.getBoundingClientRect().top;
/** The frame a change is laid out in, and the one after it. */
const drawn = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** What `act` does leaves `control` where it was, and still the thing under a finger there. */
async function stays(control: HTMLElement, act: () => void) {
  const was = control.getBoundingClientRect();
  act();
  await drawn();
  await expect(Math.abs(top(control) - was.top)).toBeLessThan(1);
  const there = document.elementFromPoint(was.left + 8, was.top + was.height / 2);
  await expect(there !== null && control.contains(there)).toBe(true);
}

const pressing = (above: string, below: string, from: number): StoryObj => ({
  render: () => <Column above={above} below={below} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    const other = () => c.getAllByRole('button', { name: 'Another time' }).at(-1) as HTMLElement;
    const length = () => c.getByRole('button', { name: /^(How long|\d+ h \d\d)$/ });
    column().scrollTop = from;
    await drawn();
    await expect(column().scrollTop > 0).toBe(from > 0);

    // The start typed in its box, and then the length pressed under it, twice.
    await stays(other(), () => other().click());
    const start = await c.findByLabelText('The minute you got on the ice');
    fireEvent.change(start, { target: { value: '12:07' } });
    await waitFor(() => expect(length()).toHaveTextContent('1 h 16'));
    column().scrollTop = from;
    await drawn();
    await stays(length(), () => length().click());
    await expect(c.getByLabelText(/^How long you were/)).toBeVisible();
    await expect(start).toBeVisible();
    await stays(length(), () => length().click());
  },
});
/** Nothing to scroll: it opens in place. */
export const HowLongAtTheTop: StoryObj = pressing('0px', '0px', 0);
export const HowLongPartWayDown: StoryObj = pressing('60svh', '100svh', 300);
/** At the sheet's end there's nothing under it to take up the difference. */
export const HowLongAtTheEnd: StoryObj = pressing('80svh', '0px', 10_000);

/** Times that take the most room there is: 12:30 PM and its neighbors, chosen or not. */
const WIDEST = DAY + 13 * HOUR + 7 * 60_000;

/** One line of times and *Another time* at every phone's width, with nothing past the edge. */
export const TimesOnOneLine: StoryObj = {
  render: () => <Column above="0px" below="0px" endMs={WIDEST} />,
  play: async ({ canvasElement }) => {
    for (const width of [360, 390, 412]) {
      await phoneScreen(width, 844);
      await drawn();
      const lines = [...canvasElement.querySelectorAll('[data-slot="time-chips"]')];
      await expect(lines).toHaveLength(2);
      for (const line of lines) {
        const chips = within(line as HTMLElement)
          .getAllByRole('button')
          .map((chip) => chip.getBoundingClientRect())
          .filter((box) => box.width > 0);
        await expect(chips.length).toBeGreaterThanOrEqual(width >= 390 ? 4 : 3);
        await expect(new Set(chips.map((box) => Math.round(box.top))).size).toBe(1);
        const edge = must(line.parentElement).getBoundingClientRect().right;
        await expect(Math.max(...chips.map((box) => box.right))).toBeLessThanOrEqual(edge + 0.5);
        await expect(within(line as HTMLElement).getByText('Another time')).toBeVisible();
      }
    }
  },
};

/** From shore, or told: the question, a day and one time, and nothing of a skate nobody had. */
const look = (seen: ObservedFrom, question: string): StoryObj => ({
  render: () => <Column above="0px" below="0px" seen={seen} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    await expect(c.getByText(question)).toBeVisible();
    await expect(c.getByText('Time')).toBeVisible();
    await expect(canvasElement.querySelectorAll('[data-slot="time-chips"]')).toHaveLength(1);
    for (const gone of ['End', 'Started', 'How long']) await expect(c.queryByText(gone)).toBeNull();
    await expect(canvasElement).not.toHaveTextContent(/(off|on) the ice/);
  },
});
export const LookedFromShore = look('shore', 'When did you look?');
export const Told = look('secondhand', 'When was it seen?');

/** A length typed: the start's row of times becomes the one time over it, and the box stays put. */
export const TypingHowLong: StoryObj = {
  render: () => <Column above="60svh" below="100svh" />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    column().scrollTop = 200;
    await drawn();
    c.getByRole('button', { name: 'How long' }).click();
    const box = await c.findByLabelText(/^How long you were/);
    await drawn();
    await stays(box, () => fireEvent.change(box, { target: { value: '47' } }));
  },
};
