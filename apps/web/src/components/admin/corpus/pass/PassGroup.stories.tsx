import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { faceLoaded, KICKER, must } from '@/components/kit/storyKit';

import { LANE_COUNTS } from '../../bodies/bodiesFixtures';
import { CorpusLanes } from '../CorpusLanes';
import { BOARD_LANES } from '../corpusBoardFixtures';
import type { CorpusPassView } from '../corpusTypes';
import { STORY_ZONE } from '../handlers/CorpusInspectorStory';
import { sidebarLanes } from '../useCorpusSidebar';
import {
  lanesWithPass,
  PASS_STATE_NAMES,
  PASS_STATES,
  type PassStateName,
  WIDEST_DONE,
} from './passFixtures';
import { passGroupShape } from './passGroup';
import { passGroupView } from './passModel';
import { PASS_WORDS } from './passWords';

/**
 * **The Corpus sidebar's Pre-Season Pass, in every state the season's pass can be in** (B01-7d, GR38,
 * GR43, D302 amended, FQ5 (c)) — the real `CorpusLanes` at the console's 236, its lanes from the
 * lanes read: no group while hidden; the bracketed card first while it waits on a person, its meter
 * and line at its foot (red where the run didn't start or finish); one plain line at the foot below
 * *Standing* once done, with nothing to decide, or ended — the date alone, *0 tasks*, *Ended* beside
 * the kicker, the long form its accessible name. Each state four-up (both surfaces' modes), and the
 * nine side by side as the plates.
 */
const meta = {
  title: 'Admin/Corpus/Pre-Season Pass',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The sidebar as the route holds it: the collapsed group's open state is the caller's. */
function Sidebar({
  pass,
  initialOpen = false,
  selected = 'active',
}: {
  pass: CorpusPassView;
  initialOpen?: boolean;
  selected?: string;
}) {
  const [open, setOpen] = useState(initialOpen);
  const view = passGroupView(pass, STORY_ZONE);
  const shape = passGroupShape(view, open, setOpen);
  return (
    <CorpusLanes
      lanes={sidebarLanes(lanesWithPass(BOARD_LANES, pass), LANE_COUNTS)}
      groupShapes={shape === null ? {} : { [PASS_WORDS.name]: shape }}
      selected={selected}
      onSelect={() => {}}
    />
  );
}

/** A column of the console's sidebar: its width, a hairline on its right, the board's height. */
function Column({
  caption,
  children,
  height = '46rem',
}: {
  caption: string;
  children: ReactNode;
  height?: string;
}) {
  return (
    <figure data-plate={caption} className="m-0 flex w-lanes flex-col gap-(--space-2_5)">
      <figcaption className={`${KICKER} min-h-[2lh]`}>{caption}</figcaption>
      <div
        data-column=""
        className="flex w-lanes flex-col border-0 border-r border-solid border-line bg-bg"
        style={{ height }}
      >
        {children}
      </div>
    </figure>
  );
}

const CAPTIONS: Record<PassStateName, string> = {
  hidden: 'Hidden',
  startsThisWeek: 'Starts this week',
  notStarted: 'Not started (red)',
  computing: 'Being computed',
  notComputed: 'Not computed (red)',
  open: 'Open, 3 of 10',
  done: 'Done 14 Sep',
  nothingToDecide: 'Nothing to decide',
  ended: 'Ended with 3',
};

const nav = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('nav[aria-label="Corpus"]'));
const groups = (root: HTMLElement) => [
  ...nav(root).querySelectorAll<HTMLElement>('[data-slot="lanes-group"]'),
];
const passGroupOf = (root: HTMLElement) =>
  groups(root).find((g) => g.textContent?.includes(PASS_WORDS.name));

/**
 * The room a line keeps for Linux Chromium's glyph rounding, px: CI's renderer rounds each run's
 * advance up (*Pre-Season Pass* is 124 px there, 123.6 here), so a line that fits here by less than
 * this could be cut there. A tolerance, never a zero-pixel assert.
 */
const SLACK = 2;
/**
 * A collapsed line's slack: what its kicker has to spare beside the word on this renderer. CI's Linux
 * Chromium rounds each glyph's advance up to a whole pixel (what cut *Done 14 Sep*'s kicker in
 * B01-7a), so on macOS, where glyphs run narrower, the finished words leave 8 px — the margin that
 * predicts Linux. On Linux the story *is* the wider renderer, measured directly, so it keeps the
 * same tolerance as every other fit here ({@link SLACK}); *28 May* there leaves ~8 px of ink room.
 */
const LINE_SLACK = /Mac/.test(navigator.userAgent) ? 8 : SLACK;

/** A text's ink, measured whatever it is cut to. */
function inkWidth(el: Element): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().width;
}

/** A state four-up, with what it must draw. */
function stateStory(name: PassStateName, play: Story['play']): Story {
  return {
    name: CAPTIONS[name],
    parameters: { fourUp: true },
    render: () => (
      <Column caption={CAPTIONS[name]}>
        <Sidebar pass={PASS_STATES[name]} />
      </Column>
    ),
    play,
  };
}

/** No pass this season: no group, no pass lane. */
export const Hidden = stateStory('hidden', async ({ canvasElement }) => {
  await expect(passGroupOf(canvasElement)).toBeUndefined();
  await expect(within(canvasElement).queryAllByText('Recurrence')).toHaveLength(0);
});

/** Dressed and first; its line under the meter; no counts on its queues yet. */
async function expectDressed(root: HTMLElement, line: string, alarm: boolean) {
  for (const n of [...root.querySelectorAll<HTMLElement>('nav[aria-label="Corpus"]')]) {
    const first = must(n.querySelector<HTMLElement>('[data-slot="lanes-group"]'));
    await expect(first).toHaveAttribute('data-dress', 'bracketed');
    await expect(first).toHaveTextContent(PASS_WORDS.name);
    const words = must(first.querySelector<HTMLElement>('[data-slot="pass-line"]'));
    await expect(words).toHaveTextContent(line);
    await expect(words.hasAttribute('data-alarm')).toBe(alarm);
    // The line fits the card's foot on one line, with room for Linux Chromium's rounding.
    await faceLoaded(words, line);
    const foot = must(first.querySelector<HTMLElement>('[data-slot="lanes-group-foot"]'));
    const st = getComputedStyle(foot);
    const room =
      foot.getBoundingClientRect().width - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    await expect(inkWidth(words) + SLACK).toBeLessThanOrEqual(room + 0.5);
  }
}

export const StartsThisWeek = stateStory('startsThisWeek', async ({ canvasElement }) => {
  await expectDressed(canvasElement, PASS_WORDS.startsThisWeek, false);
});
export const NotStarted = stateStory('notStarted', async ({ canvasElement }) => {
  await expectDressed(canvasElement, PASS_WORDS.notStarted, true);
});
export const BeingComputed = stateStory('computing', async ({ canvasElement }) => {
  await expectDressed(canvasElement, PASS_WORDS.computing, false);
  // No count on the pass's queues while it is computed; Known features is a record, counted.
  const lanes = within(must(passGroupOf(canvasElement)));
  await expect(
    lanes.getByRole('button', { name: 'Recurrence' }).querySelector('[data-slot="lane-count"]'),
  ).toBeNull();
});
export const NotComputed = stateStory('notComputed', async ({ canvasElement }) => {
  await expectDressed(canvasElement, PASS_WORDS.notComputed, true);
});
export const Open = stateStory('open', async ({ canvasElement }) => {
  await expectDressed(canvasElement, '3 of 10 decided', false);
  const group = must(passGroupOf(canvasElement));
  await expect(within(group).getByRole('meter', { name: 'Decided' })).toHaveAttribute(
    'aria-valuenow',
    '3',
  );
});

/** Collapsed at the foot, below *Standing*: the kicker whole, the short word, the long form named. */
async function expectCollapsed(root: HTMLElement, summary: string, long: string) {
  for (const n of [...root.querySelectorAll<HTMLElement>('nav[aria-label="Corpus"]')]) {
    const all = [...n.querySelectorAll<HTMLElement>('[data-slot="lanes-group"]')];
    const last = must(all.at(-1));
    await expect(last).toHaveAttribute('data-collapsible');
    const line = must(last.querySelector<HTMLElement>('[data-slot="lanes-line"]'));
    const kicker = must(line.querySelector<HTMLElement>('[id]'));
    const word = must(line.querySelector<HTMLElement>('[data-slot="lanes-line-summary"]'));
    await expect(word).toHaveTextContent(summary);
    await expect(line).toHaveAttribute('aria-label', PASS_WORDS.lineLabel(long));
    await faceLoaded(kicker, kicker.textContent ?? undefined);
    // The kicker is never the part cut (FQ5 (c)), with room for Linux Chromium's rounding: its
    // ink, the gap and the word fit the line's room.
    const st = getComputedStyle(line);
    const room =
      line.getBoundingClientRect().width - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const gap = parseFloat(st.columnGap) || 0;
    // The kicker's range ends on its last letter's tracking, which paints nothing: not ink (as the
    // kit's own measure has it).
    const tracking = parseFloat(getComputedStyle(kicker).letterSpacing) || 0;
    const slack = room - (inkWidth(kicker) - tracking + gap + inkWidth(word));
    await expect(slack, `the kicker's slack beside ${summary}`).toBeGreaterThanOrEqual(LINE_SLACK);
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
  }
}

export const Done = stateStory('done', async ({ canvasElement }) => {
  await expectCollapsed(canvasElement, '14 Sep', PASS_WORDS.doneLong('14 Sep'));
});
export const NothingToDecide = stateStory('nothingToDecide', async ({ canvasElement }) => {
  await expectCollapsed(canvasElement, PASS_WORDS.nothingShort, PASS_WORDS.nothingLong);
});
export const Ended = stateStory('ended', async ({ canvasElement }) => {
  await expectCollapsed(canvasElement, PASS_WORDS.endedShort, PASS_WORDS.endedLong(3));
});

/** The widest date of the year beside the kicker (FQ5's measure), four-up. */
export const DoneWidestDate: Story = {
  name: 'Done, widest date',
  parameters: { fourUp: true },
  render: () => (
    <Column caption="Done 28 May">
      <Sidebar pass={WIDEST_DONE} />
    </Column>
  ),
  play: async ({ canvasElement }) => {
    await expectCollapsed(canvasElement, '28 May', PASS_WORDS.doneLong('28 May'));
  },
};

/** Done, opened: its lanes under the line; the line's long form still its name. */
export const DoneOpened: Story = {
  name: 'Done, opened',
  parameters: { fourUp: true },
  render: () => (
    <Column caption="Done, opened">
      <Sidebar pass={PASS_STATES.done} initialOpen />
    </Column>
  ),
  play: async ({ canvasElement }) => {
    const group = must(passGroupOf(canvasElement));
    await expect(within(group).getByRole('button', { name: /^Recurrence/ })).toBeVisible();
    await expect(within(group).getByRole('button', { name: /Known features/ })).toBeVisible();
  },
};

/** Done, closed, holding the chosen lane: the line takes its name, as the kit's rule says. */
export const DoneHoldingTheLane: Story = {
  name: 'Done, holding the chosen lane',
  render: () => (
    <Column caption="Done, Recurrence chosen">
      <Sidebar pass={PASS_STATES.done} selected="recurrence" />
    </Column>
  ),
  play: async ({ canvasElement }) => {
    const line = must(canvasElement.querySelector<HTMLElement>('[data-slot="lanes-line"]'));
    await expect(line).toHaveAttribute('data-holds-selected');
    await expect(line).not.toHaveAttribute('aria-label');
    await userEvent.click(line);
    await expect(line).toHaveAttribute('aria-expanded', 'true');
  },
};

/** The nine states side by side: the sidebar's plates. */
export const EveryState: Story = {
  name: 'Every state',
  render: () => (
    <div className="flex flex-wrap gap-(--space-5) bg-bg p-(--space-5)">
      {PASS_STATE_NAMES.map((n) => (
        <Column key={n} caption={CAPTIONS[n]}>
          <Sidebar pass={PASS_STATES[n]} />
        </Column>
      ))}
    </div>
  ),
};

/** The plates in the light theme. */
export const EveryStateLight: Story = {
  ...EveryState,
  name: 'Every state, light',
  globals: { mode: 'light' },
};
