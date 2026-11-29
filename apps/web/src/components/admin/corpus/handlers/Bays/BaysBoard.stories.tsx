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
import { BOARD_7B_LANES } from '../Duplicates/DuplicatesBoard.stories';
import { BAY_BOARD_ROWS, BAYS_NOW, HEBRON } from './baysFixtures';
import { StoryBays } from './baysStory';

/**
 * Board 4.5: the Orphan bays lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the bays' list at the list's 420, and Hebron Bay open in the handler's inspector (its map a
 * still, its candidates `bayParents`' fixture). Render it beside `corpus-bays-v5.html` to compare.
 */

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['orphanBays', StoryBays]],
);

const ITEMS: readonly CorpusTaskItemView[] = [HEBRON];

function listOf(query: TaskQuery): TaskListData {
  const rows = BAY_BOARD_ROWS.filter((r) => query.tab === null || r.facet === query.tab);
  return { status: 'done', rows, pending: false };
}

const meta = {
  title: 'Admin/Corpus/Task lane/Orphan bays',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.orphanBays,
      tab: null,
      item: HEBRON.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7B_LANES,
    registry: REGISTRY,
    now: BAYS_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.5 — Hebron Bay open. */
export const OrphanBays: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Orphan bays');
    await expect(slot(canvasElement, 'corpus-kicker')).toHaveTextContent('61 bays');
    const grid = page.getByRole('grid', { name: 'Orphan bays' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(BAY_BOARD_ROWS.length);
    await expect(within(grid).getAllByText('Nothing we carry')).toHaveLength(2);
    await expect(within(grid).getByText('0 % · 40 m off')).toBeVisible();
    await expect(within(grid).getByText('Being measured')).toBeVisible();
    // Read afresh at each check: a node held across an await can be one a re-render replaced.
    const chosen = () => must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen()).toHaveTextContent('Hebron Bay');
    await expect(chosen()).toHaveTextContent('43 %');
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    // A pixel of slack: a sub-pixel column width can round the scroll width up by one.
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  },
};

/** Board 4.5 in the light theme (the board draws the dark one). */
export const OrphanBaysLight: Story = {
  name: 'Orphan bays, light',
  globals: { mode: 'light' },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
