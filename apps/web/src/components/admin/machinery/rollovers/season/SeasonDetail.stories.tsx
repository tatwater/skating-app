import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { SeasonBoard } from './seasonBoard';
import {
  DRY_RUN_56,
  DRY_RUNNING,
  dormantPageOf,
  FIRST_YEAR,
  JULY_2026,
  JULY_FAILED_LATE,
  PAGE_56,
  PASS_COMPUTING,
  PASS_DONE,
  PASS_ENDED,
  PASS_OPEN,
  PASS_STOPPED,
  rowOf,
  SEED,
  SWEPT,
} from './seasonFixtures';
import * as W from './seasonWords';

/**
 * Machinery › Rollovers, a season's detail (board 6.7's right pane, under the head W-A draws): a
 * preview with today's dry run, the first year's list of 23,611 in 47 pages, a list swept past its
 * keep, last July's pass (a restarted one: 12 carried), a July pass that failed too late (it waits
 * for next July: amber, no press), the recurrence pass computing, stopped, opened and ended, a seed
 * from *By hand*, a page's failed read (a toast; the table holds its box), and a phone's 360. The
 * list's pages come from a fake read; nothing touches a deployment.
 */
const meta = {
  title: 'Admin/Machinery/Rollovers/Season detail',
  component: SeasonBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SeasonBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const boardOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="season-board"]'));
const slotIn = (root: HTMLElement, name: string) =>
  must(boardOf(root).querySelector<HTMLElement>(`[data-slot="${name}"]`));
const toggleOf = (root: HTMLElement) =>
  within(boardOf(root)).getByRole('button', { name: W.SHOW_LIST });
const toastOf = (root: HTMLElement) =>
  must(
    root.ownerDocument.body
      .querySelector<HTMLElement>('[data-slot="toast-title"]')
      ?.closest<HTMLElement>('[data-slot="toast"]'),
  );

const PREVIEW = rowOf(2027, { dryRun: DRY_RUN_56 });

/** The board's own: into 2027–28, today's dry run — 56 going dormant of 1,412, its list closed. */
export const Preview: Story = {
  args: { row: PREVIEW, pages: () => PAGE_56 },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(slotIn(canvasElement, 'season-stat-dormant')).toHaveTextContent('56');
    await expect(slotIn(canvasElement, 'season-stat-useFrom')).toHaveTextContent('1 Jul 2024');
    await expect(slotIn(canvasElement, 'standing-meta')).toHaveTextContent('8,334 pages');
    // Closed until asked: no page read.
    await expect(board).toHaveAttribute('data-asked', '');
    await expect(board).not.toHaveTextContent(/\bby (?!hand\b|use\b|a\b|the\b)[A-Za-z]+/);
  },
};
export const PreviewLight: Story = { ...light, args: Preview.args, play: Preview.play };

/** The list opened: its one page of 56, largest first. */
export const PreviewListOpen: Story = {
  args: { row: PREVIEW, pages: () => PAGE_56 },
  play: async ({ canvasElement }) => {
    await userEvent.click(toggleOf(canvasElement));
    await waitFor(() =>
      expect(boardOf(canvasElement).querySelectorAll('[data-slot="dormant-row"]')).toHaveLength(56),
    );
    await expect(boardOf(canvasElement)).toHaveAttribute('data-asked', '0');
    await expect(slotIn(canvasElement, 'dormant-pager')).toHaveTextContent('Page 1 of 1');
  },
};
export const PreviewListOpenLight: Story = {
  ...light,
  args: PreviewListOpen.args,
  play: PreviewListOpen.play,
};

/** The first year: 23,611 going dormant in 47 pages of up to 500 — paged to the last. */
export const FirstYear: Story = {
  args: {
    row: rowOf(2027, { dryRun: FIRST_YEAR }),
    pages: (p) => dormantPageOf(FIRST_YEAR, p, p === 46 ? 211 : 500),
  },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await userEvent.click(toggleOf(canvasElement));
    await waitFor(() =>
      expect(slotIn(canvasElement, 'dormant-page-of')).toHaveTextContent('Page 1 of 47'),
    );
    await userEvent.click(within(board).getByRole('button', { name: W.LAST }));
    await waitFor(() =>
      expect(slotIn(canvasElement, 'dormant-page-of')).toHaveTextContent('Page 47 of 47'),
    );
    await waitFor(() =>
      expect(board.querySelectorAll('[data-slot="dormant-row"]')).toHaveLength(211),
    );
    await expect(board).toHaveAttribute('data-asked', '0,46');
  },
};

/** A dry run past its 30 days: the list is gone, and says why. */
export const Swept: Story = {
  args: { row: rowOf(2027, { dryRun: SWEPT }), pages: () => null },
  play: async ({ canvasElement }) => {
    await userEvent.click(toggleOf(canvasElement));
    await waitFor(() =>
      expect(slotIn(canvasElement, 'dormant-swept')).toHaveTextContent('30 days'),
    );
  },
};

/** A page whose read failed: a toast with Try again; the table holds its box, never an empty list. */
export const PageFailed: Story = {
  args: { row: PREVIEW, pages: () => 'fail' },
  play: async ({ canvasElement }) => {
    await userEvent.click(toggleOf(canvasElement));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.LIST_FAILED));
    await expect(slotIn(canvasElement, 'dormant-held')).toBeTruthy();
    await expect(boardOf(canvasElement)).not.toHaveTextContent(W.listEmpty(false));
  },
};

/** A dry run on its way: running, page 4,100. */
export const DryRunRunning: Story = {
  args: { row: rowOf(2027, { dryRun: DRY_RUNNING }) },
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'standing-live')).toHaveTextContent('page 4,100');
  },
};

/** Last July's pass (into 2026–27): done; 71 made dormant, 12 carried from a killed try. */
export const JulyPast: Story = {
  args: {
    selection: { kind: 'season', season: 2026 },
    row: rowOf(2026, { pass: PASS_DONE, standing: JULY_2026 }),
    pages: () => dormantPageOf(JULY_2026, 0, 71),
  },
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'season-stat-when')).toHaveTextContent('Done');
    await expect(boardOf(canvasElement)).toHaveTextContent('12 from an earlier try');
    await expect(slotIn(canvasElement, 'dormant-now')).toHaveTextContent(W.DORMANT_NOW);
    await expect(slotIn(canvasElement, 'recurrence-link')).toHaveTextContent(W.CORPUS_DECISIONS);
  },
};
export const JulyPastLight: Story = { ...light, args: JulyPast.args, play: JulyPast.play };

/** A July pass that failed on 14 July after its check: amber, it waits for next July, no press. */
export const JulyFailedLate: Story = {
  args: {
    selection: { kind: 'season', season: 2026 },
    row: rowOf(2026, { pass: PASS_DONE, standing: JULY_FAILED_LATE }),
  },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(slotIn(canvasElement, 'standing-trouble')).toHaveTextContent(W.RETRY_NEXT_JULY);
    await expect(slotIn(canvasElement, 'season-standing')).toHaveAttribute('data-state', 'trouble');
    await expect(
      within(board).queryByRole('button', { name: /Dry run now|Resume the pass/ }),
    ).toBeNull();
  },
};

const recurrence = (pass: typeof PASS_DONE) => ({
  selection: { kind: 'season' as const, season: 2026 },
  row: rowOf(2026, { pass, standing: JULY_2026 }),
});

export const RecurrenceComputing: Story = {
  args: recurrence(PASS_COMPUTING),
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'recurrence-line')).toHaveTextContent('Being computed');
  },
};
/** Stopped: amber; *Resume the pass* is on the job row (the presses' stories). */
export const RecurrenceStopped: Story = {
  args: recurrence(PASS_STOPPED),
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'season-recurrence')).toHaveAttribute('data-tone', 'warn');
    await expect(slotIn(canvasElement, 'recurrence-line')).toHaveTextContent(W.PASS_STOPPED);
  },
};
export const RecurrenceStoppedLight: Story = {
  ...light,
  args: RecurrenceStopped.args,
  play: RecurrenceStopped.play,
};
export const RecurrenceOpened: Story = {
  args: recurrence(PASS_OPEN),
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'recurrence-link')).toHaveTextContent(W.CORPUS_DECIDE);
  },
};
export const RecurrenceEnded: Story = {
  args: recurrence(PASS_ENDED),
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'recurrence-line')).toHaveTextContent(
      'Ended with 3 undecided',
    );
  },
};

/** A seed picked from *By hand*: its label, status and counts as the script wrote them. */
export const Seed: Story = {
  args: { selection: { kind: 'walk', runId: SEED.runId }, row: null, seed: SEED },
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'seed-counts')).toHaveTextContent('23,520');
  },
};

/** A phone's 360: nothing sideways; the list's table scrolls in its own box, the split's key wraps. */
export const Phone: Story = {
  args: { row: PREVIEW, pages: () => PAGE_56, className: 'h-[48rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    await userEvent.click(toggleOf(canvasElement));
    await waitFor(() =>
      expect(boardOf(canvasElement).querySelectorAll('[data-slot="dormant-row"]')).toHaveLength(56),
    );
    const detail = slotIn(canvasElement, 'season-detail');
    await expect(detail.scrollWidth).toBeLessThanOrEqual(detail.clientWidth + 1);
  },
};
export const PhoneLight: Story = { ...light, args: Phone.args, play: Phone.play };

/** On a phone, the browser's Back closes the detail (W-A's URL; stood in here). */
export const PhoneBack: Story = {
  args: { row: PREVIEW, browserBack: true, className: 'h-[48rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    await expect(slotIn(canvasElement, 'season-detail')).toBeTruthy();
    await userEvent.click(
      must(canvasElement.ownerDocument.querySelector<HTMLElement>('[data-slot="browser-back"]')),
    );
    await waitFor(() =>
      expect(boardOf(canvasElement).querySelector('[data-slot="season-detail"]')).toBeNull(),
    );
  },
};
