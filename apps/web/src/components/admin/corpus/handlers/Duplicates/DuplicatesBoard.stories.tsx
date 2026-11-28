import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { BOARD_LANES } from '../../corpusBoardFixtures';
import type { CorpusLanesView, CorpusTaskItemView } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import {
  CRYSTAL_TWICE,
  DUPLICATE_BOARD_ROWS,
  DUPLICATES_NOW,
  FAIRLEE_PAIRS,
  MOORE,
  SOLO,
} from './duplicatesFixtures';
import { StoryDuplicates } from './duplicatesStory';

/**
 * Board 4.1: the Duplicates lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the sidebar with the lane in it, the pairs' list as the board's table at the list's 420,
 * and Moore Reservoir open in the handler's inspector (its map a still). Render it beside
 * `corpus-v5.html` to compare.
 */

/** The lanes with the boards' figures: 283 pairs, 61 orphan bays. */
export const BOARD_7B_LANES: CorpusLanesView = {
  ...BOARD_LANES,
  lanes: {
    ...BOARD_LANES.lanes,
    duplicates: { open: 283, facets: { nearCertain: 41, suspected: 230, catalogTwice: 12 } },
    orphanBays: { open: 61, facets: { partlyInside: 44, outsideEverything: 9 } },
  },
};

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['duplicates', StoryDuplicates]],
);

const ITEMS: readonly CorpusTaskItemView[] = [MOORE, CRYSTAL_TWICE, SOLO];

function listOf(query: TaskQuery): TaskListData {
  const all = query.q === 'fairlee' ? FAIRLEE_PAIRS : DUPLICATE_BOARD_ROWS;
  const rows = all.filter((r) => query.tab === null || r.facet === query.tab);
  return { status: 'done', rows, pending: false };
}

const meta = {
  title: 'Admin/Corpus/Task lane/Duplicates',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: { lane: TASK_LANES.duplicates, tab: null, item: MOORE.taskId, q: '' },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => i.taskId === id) ?? null,
    lanes: BOARD_7B_LANES,
    registry: REGISTRY,
    now: DUPLICATES_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.1 — Moore Reservoir open. */
export const Duplicates: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Duplicates');
    await expect(slot(canvasElement, 'corpus-kicker')).toHaveTextContent('283 pairs');
    await expect(page.getByRole('button', { name: /^Duplicates/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const grid = page.getByRole('grid', { name: 'Duplicates' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(DUPLICATE_BOARD_ROWS.length);
    const chosen = must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen).toHaveTextContent('Moore Reservoir');
    await expect(chosen).toHaveTextContent('91 %');
    await expect(chosen).toHaveTextContent('External id, place, states');
    await expect(chosen).toHaveTextContent('Reports 4 on A');
    // The list is the boards' 420; nothing in it scrolls sideways.
    const list = must(canvasElement.querySelector<HTMLElement>('[data-pane="middle"]'));
    await expect(Math.round(list.getBoundingClientRect().width)).toBe(420);
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
  },
};

/** A three-body group is its three pairs, each a task (searched by its name). */
export const GroupAsPairs: Story = {
  args: {
    initialQuery: { lane: TASK_LANES.duplicates, tab: null, item: null, q: 'fairlee' },
  },
  play: async ({ canvasElement }) => {
    const grid = within(canvasElement).getByRole('grid', { name: 'Duplicates' });
    const rows = within(grid).getAllByRole('row');
    await expect(rows).toHaveLength(3);
    await expect(
      rows.map((r) => r.querySelectorAll('[data-slot="corpus-pair-side"]').length),
    ).toEqual([2, 2, 2]);
  },
};

/** One catalog's feature twice, open: no B, *Looks right* only. */
export const CatalogTwice: Story = {
  args: {
    initialQuery: { lane: TASK_LANES.duplicates, tab: null, item: CRYSTAL_TWICE.taskId, q: '' },
  },
};

/** Board 4.1 in the light theme (the board draws the dark one). */
export const DuplicatesLight: Story = {
  name: 'Duplicates, light',
  globals: { mode: 'light' },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
