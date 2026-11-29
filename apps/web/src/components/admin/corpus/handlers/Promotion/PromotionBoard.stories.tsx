import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { BOARD_7D_LANES, BOARD_PASS_SHAPES } from '../Recurrence/RecurrenceBoard.stories';
import {
  CRYSTAL_PIN,
  PROMOTION_BOARD_ROWS,
  PROMOTION_DECIDED_ROWS,
  PROMOTION_ITEMS,
  PROMOTION_NOW,
} from './promotionFixtures';
import { StoryPromotion } from './promotionStory';

/**
 * Board 4.9: the Promotion candidates lane in the console's frame at the boards' 1440 × 900, on the
 * pinned clock — the sidebar with the Pre-Season Pass's card first, last winter's pins as the board's
 * cards in the list at the boards' 420, and Crystal Lake's gas hole open in the handler's inspector
 * (its map a still over the lake's real shore). Render it beside `corpus-promotion-v5.html`.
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
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    const kicker = slot(canvasElement, 'corpus-kicker');
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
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
    const grid = within(canvasElement).getByRole('grid', { name: 'Promotion candidates' });
    await expect(within(grid).getByText(/promoted · by Sarah Berman/)).toBeVisible();
  },
};

export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
