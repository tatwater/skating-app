import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { BOARD_LANES } from '../../corpusBoardFixtures';
import { type CorpusLanesView, type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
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
  // The lanes' figures are exported for the next lane's board, not a story of their own.
  excludeStories: /^BOARD_/,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.duplicates,
      tab: null,
      item: MOORE.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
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
    // Read afresh at each check: a node held across an await can be one a re-render replaced.
    const chosen = () => must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen()).toHaveTextContent('Moore Reservoir');
    await expect(chosen()).toHaveTextContent('91 %');
    // A row compares what both library rows carry (GR5): here, the states.
    await expect(chosen()).toHaveTextContent('States');
    // B's catalog isn't on its library row: its tag is drawn blank, never guessed.
    const sides = () => chosen().querySelectorAll('[data-slot="corpus-pair-side"]');
    await expect(sides()[0]?.querySelector('[data-slot="corpus-row-tag"]')).toHaveTextContent(
      'OSM',
    );
    await expect(sides()[1]?.querySelector('[data-slot="corpus-row-tag"]')).toBeNull();
    await expect(chosen()).toHaveTextContent('Reports 4 on A');
    // Nothing in the list scrolls sideways.
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    // A pixel of slack: a sub-pixel column width can round the scroll width up by one.
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  },
};

/** A three-body group is its three pairs, each a task (searched by its name). */
export const GroupAsPairs: Story = {
  args: {
    initialQuery: {
      lane: TASK_LANES.duplicates,
      tab: null,
      item: null,
      q: 'fairlee',
      order: 'desc',
    },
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
    initialQuery: {
      lane: TASK_LANES.duplicates,
      tab: null,
      item: CRYSTAL_TWICE.taskId,
      q: '',
      order: 'desc',
    },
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

/** The slack the tabs keep on their row for Linux Chromium's wider glyph rounding, px. */
const TAB_SLACK = 16;

/** The tabs' width on one row, measured on a copy that may not wrap (read and removed at once). */
function oneRowWidth(group: HTMLElement): number {
  const copy = group.cloneNode(true) as HTMLElement;
  copy.style.cssText =
    'position:absolute;visibility:hidden;flex-wrap:nowrap;width:max-content;max-width:none';
  group.parentElement?.append(copy);
  const width = copy.getBoundingClientRect().width;
  copy.remove();
  return width;
}

/**
 * The lane's own list width (the founder's (c)): Duplicates' four tabs on one row with room to
 * spare, the search hint whole, the lanes still 236, and only the inspector narrower.
 */
export const ListWidth: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const page = slot(canvasElement, 'corpus-task-page');
    const width = (pane: string) =>
      must(page.querySelector<HTMLElement>(`[data-pane="${pane}"]`)).getBoundingClientRect().width;
    // 28 rem, 4 rem past the other lanes' 420; tolerance for subpixel layout, never zero.
    await expect(Math.abs(width('middle') - 448)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width('lanes') - 236)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width('detail') - (1440 - 64 - 236 - 448))).toBeLessThanOrEqual(2);
    const tools = slot(canvasElement, 'corpus-tools');
    const tabs = within(tools).getAllByRole('button');
    await expect(tabs).toHaveLength(4);
    // Every tab on one row: their tops agree within a pixel.
    const tops = tabs.map((t) => t.getBoundingClientRect().top);
    await expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    // …with the slack to spare: the row as drawn here, plus the slack, fits the tools' room.
    const style = getComputedStyle(tools);
    const room =
      tools.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const group = must(tools.querySelector<HTMLElement>('[data-slot="toggle-group"]'));
    await expect(oneRowWidth(group) + TAB_SLACK).toBeLessThanOrEqual(room);
    // The search hint is drawn whole.
    const search = within(tools).getByRole('searchbox') as HTMLInputElement;
    await expect(search.scrollWidth).toBeLessThanOrEqual(search.clientWidth + 1);
  },
};

/**
 * The narrowest page that keeps the three columns (the lanes, the list, the inspector's least: the
 * console's narrow rule), Moore Reservoir open: nothing in the inspector is clipped or runs sideways,
 * and once scrolled to its end, the bar covers none of the table.
 */
export const Narrowest: Story = {
  args: { className: 'h-[56.25rem] w-[calc(4rem+14.75rem+28rem+23.75rem)]' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const page = slot(canvasElement, 'corpus-task-page');
    await expect(page).not.toHaveAttribute('data-narrow');
    const scroll = slot(canvasElement, 'inbox-inspector-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
    scroll.scrollTop = scroll.scrollHeight;
    await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(0));
    const bar = must(
      [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="duplicates-actions"]')].find(
        (t) => t.closest('[data-slot="action-bar-measure"]') === null,
      ),
    );
    const last = must(
      slot(canvasElement, 'duplicates-also').lastElementChild as HTMLElement | null,
    );
    await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      bar.getBoundingClientRect().top,
    );
    const table = slot(canvasElement, 'compare-table');
    await expect(table.scrollWidth).toBeLessThanOrEqual(table.clientWidth + 1);
  },
};
