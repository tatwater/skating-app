import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { BOARD_7D_LANES, BOARD_PASS_SHAPES } from '../Recurrence/RecurrenceBoard.stories';
import {
  CRYSTAL_PIN,
  MOREY_LEFT_HIDDEN,
  PROMOTION_BOARD_ROWS,
  PROMOTION_DECIDED_ROWS,
  PROMOTION_ITEMS,
  PROMOTION_NOW,
} from './promotionFixtures';
import { StoryPromotion } from './promotionStory';

/**
 * Board 4.9: the Promotion candidates lane in the console's frame at the boards' 1440 × 900, on the
 * pinned clock, in the library's layout (the founder's "Yes", 2026-11-29) — the sidebar with the
 * Pre-Season Pass's card first, last winter's pins as the board's cards across the wide column (each
 * card's season line the row's width), and Crystal Lake's gas hole open in the handler's inspector at
 * the library's width (its map a still over the lake's real shore). Then each tab, the narrowest
 * three-column page (the list at its least, the boards' 420) and below it. Render it beside
 * `corpus-promotion-v5.html`.
 */

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['promotion', StoryPromotion]],
);

function listOf(query: TaskQuery): TaskListData {
  const rows =
    query.tab === null
      ? PROMOTION_BOARD_ROWS
      : (PROMOTION_DECIDED_ROWS[query.tab as keyof typeof PROMOTION_DECIDED_ROWS] ?? []);
  return { status: 'done', rows, pending: false };
}

const ITEMS: readonly CorpusTaskItemView[] = PROMOTION_ITEMS;

const meta = {
  title: 'Admin/Corpus/Task lane/Promotion candidates',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.promotion,
      tab: null,
      item: CRYSTAL_PIN.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7D_LANES,
    registry: REGISTRY,
    groupShapes: BOARD_PASS_SHAPES,
    status: [<span key="off">Last winter off the skater map since 1 Jul</span>],
    // The board's tab counts: Promoted 2 · Left hidden 1.
    tabCounts: { promoted: { count: 2, capped: false }, leftHidden: { count: 1, capped: false } },
    now: PROMOTION_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const width = (root: ParentNode, pane: string) =>
  must(root.querySelector<HTMLElement>(`[data-pane="${pane}"]`)).getBoundingClientRect().width;
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const grid = (root: HTMLElement) =>
  within(root).getByRole('grid', { name: 'Promotion candidates' });

/** The narrowest page that keeps three columns: the rail, the lanes, the list's least, the inspector. */
const NARROWEST = 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem)]';

/**
 * The cards as the frame draws them: one tab stop (the grid), each card inside its row, its season
 * line the card's width, nothing scrolling sideways.
 */
async function expectCards(root: HTMLElement) {
  const g = grid(root);
  await expect(g).toHaveAttribute('tabindex', '0');
  await expect(g.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
  for (const row of within(g).getAllByRole('row')) {
    const card = must(row.querySelector<HTMLElement>('[data-slot="corpus-row-candidate"]'));
    const box = card.getBoundingClientRect();
    const line = must(card.querySelector<HTMLElement>('[data-slot="season-line-box"]'));
    await expect(Math.abs(line.getBoundingClientRect().width - box.width)).toBeLessThanOrEqual(1);
    for (const child of card.querySelectorAll<HTMLElement>('*')) {
      if (child.closest('svg') !== null) continue;
      await expect(child.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 1);
    }
  }
  const scroll = slot(root, 'corpus-task-scroll');
  await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
}

/** The three tabs on one row, with at least 16 px to spare (Linux Chromium's glyphs run wider). */
async function expectTabsOneRow(root: HTMLElement) {
  const tools = slot(root, 'corpus-tools');
  const group = must(tools.querySelector<HTMLElement>('[role="group"]'));
  const items = [...group.children] as HTMLElement[];
  await expect(items).toHaveLength(3);
  const tops = new Set(items.map((i) => Math.round(i.getBoundingClientRect().top)));
  await expect(tops.size).toBe(1);
  const style = getComputedStyle(tools);
  const room = tools.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const used =
    must(items.at(-1)).getBoundingClientRect().right - must(items[0]).getBoundingClientRect().left;
  await expect(room - used).toBeGreaterThanOrEqual(16);
}

/** Board 4.9 — Crystal Lake's gas hole open. */
export const PromotionCandidates: Story = {
  name: 'Promotion candidates',
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    const grid = page.getByRole('grid', { name: 'Promotion candidates' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(PROMOTION_BOARD_ROWS.length);
    await expect(within(grid).getByText('Also a pattern · 2 of 4 winters')).toBeVisible();
    await expect(within(grid).getAllByText('No one voted it gone')).toHaveLength(2);
    await expect(within(grid).getByText('1 voted it gone')).toBeVisible();
    await expect(within(grid).getAllByRole('img', { name: /The pin’s shape/ })).toHaveLength(3);
    const pageEl = slot(canvasElement, 'corpus-task-page');
    await expect(pageEl).toHaveAttribute('data-layout', 'library');
    await expect(pageEl).not.toHaveAttribute('data-narrow');
    // The lanes at the console's 236, the inspector at the library's 380, the list the rest.
    await expect(Math.abs(width(canvasElement, 'lanes') - 236)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(1);
    await expect(width(canvasElement, 'middle')).toBeGreaterThan(26.25 * rem());
    await expectCards(canvasElement);
    await expectTabsOneRow(canvasElement);
    const kicker = slot(canvasElement, 'corpus-kicker');
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
    await expectNoSidewaysScroll(pageEl);
  },
};

export const PromotionCandidatesLight: Story = {
  name: 'Promotion candidates, light',
  globals: { mode: 'light' },
};

/** The *Promoted* tab: this pass's promotions, who decided each. */
export const PromotedTab: Story = {
  name: 'Promoted tab',
  args: {
    initialQuery: {
      lane: TASK_LANES.promotion,
      tab: 'promoted',
      item: null,
      q: '',
      order: 'desc',
    },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(within(grid(canvasElement)).getByText(/promoted · by Sarah Berman/)).toBeVisible();
    await expectCards(canvasElement);
    await expectTabsOneRow(canvasElement);
  },
};

/** The *Left hidden* tab: this pass's pins left hidden, *Reopen* in the open one's bar. */
export const LeftHiddenTab: Story = {
  name: 'Left hidden tab',
  args: {
    initialQuery: {
      lane: TASK_LANES.promotion,
      tab: 'leftHidden',
      item: MOREY_LEFT_HIDDEN.taskId,
      q: '',
      order: 'desc',
    },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(within(grid(canvasElement)).getByText(/left hidden · by/)).toBeVisible();
    await expectCards(canvasElement);
    await expectTabsOneRow(canvasElement);
    await expect(within(canvasElement).getByRole('button', { name: /Reopen/ })).toBeVisible();
  },
};

/**
 * The narrowest page that keeps three columns: the list at its least (the boards' 420, the cards as
 * they drew there before), the inspector at the library's width, and scrolled to its end the reason
 * clear of the action bar.
 */
export const Narrowest: Story = {
  args: { className: NARROWEST },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'corpus-task-page')).not.toHaveAttribute('data-narrow');
    await expect(Math.abs(width(canvasElement, 'middle') - 420)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(1);
    await expectCards(canvasElement);
    await expectTabsOneRow(canvasElement);
    const scroll = slot(canvasElement, 'inbox-inspector-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
    scroll.scrollTop = scroll.scrollHeight;
    await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(0));
    const bar = must(
      [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="promotion-actions"]')].find(
        (t) => t.closest('[data-slot="action-bar-measure"]') === null,
      ),
    );
    // A pixel's slack: a scroll offset and a measured bar both land on fractions of one.
    await waitFor(() =>
      expect(
        slot(canvasElement, 'promotion-reason').getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(bar.getBoundingClientRect().top + 1),
    );
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

/** Below three columns: the open pin takes the page, its way back above it. */
export const BelowThreeColumns: Story = {
  name: 'Below three columns',
  args: { className: 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem-1rem)]' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'corpus-task-page')).toHaveAttribute('data-narrow');
    await expect(
      within(canvasElement).getByRole('button', { name: 'Back to the list' }),
    ).toBeVisible();
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};

/** The narrowest three-column page in all four maps. */
export const NarrowestFourUp: Story = {
  name: 'Narrowest, four-up',
  args: { className: NARROWEST },
  parameters: { fourUp: true },
};
