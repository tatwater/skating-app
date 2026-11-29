import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusLanesView, type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { BOARD_7C_LANES } from '../Refits/RefitsBoard.stories';
import {
  DEMOTED_ITEMS,
  FAIRLEE_DEMOTED,
  FEATURE_ITEMS,
  FEATURES_NOW,
  NORTH_COVE,
  rowOf,
} from './featuresFixtures';
import { StoryFeatures } from './featuresStory';

/**
 * Board 4.10: the Known features lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the features' cards (each its shape's thumbnail, its kind, its title, where it came from) at
 * the list's 420, and North cove open in the handler's inspector (its map a still over the lake's real
 * shore). Render it beside `corpus-features-v5.html` to compare.
 */

/** The lanes with Known features' figure: 6 on the map. */
const BOARD_7D_LANES: CorpusLanesView = {
  ...BOARD_7C_LANES,
  lanes: { ...BOARD_7C_LANES.lanes, knownFeatures: { open: FEATURE_ITEMS.length, facets: {} } },
};

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['knownFeatures', StoryFeatures]],
);

const ITEMS: readonly CorpusTaskItemView[] = [...FEATURE_ITEMS, ...DEMOTED_ITEMS];

function listOf(query: TaskQuery): TaskListData {
  const rows = (query.tab === 'demoted' ? DEMOTED_ITEMS : FEATURE_ITEMS).map(rowOf);
  return { status: 'done', rows, pending: false };
}

const meta = {
  title: 'Admin/Corpus/Task lane/Known features',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.knownFeatures,
      tab: null,
      item: itemRefOf(NORTH_COVE),
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7D_LANES,
    registry: REGISTRY,
    now: FEATURES_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.10 — North cove open. */
export const KnownFeatures: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Known features');
    const grid = within(canvasElement).getByRole('grid', { name: 'Known features' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(FEATURE_ITEMS.length);
    await expect(within(grid).getAllByRole('img', { name: /its shape/ })).toHaveLength(
      FEATURE_ITEMS.length,
    );
    const chosen = must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen).toHaveTextContent('North cove');
    await expect(chosen).toHaveTextContent('From a pattern · 3 of 4 winters');
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
  },
};

/** Board 4.10 in the light theme (the board draws the dark one). */
export const KnownFeaturesLight: Story = {
  name: 'Known features, light',
  globals: { mode: 'light' },
};

/** The *Demoted* tab: the demoted feature open, *Reactivate* its verb. */
export const DemotedTab: Story = {
  args: {
    initialQuery: {
      lane: TASK_LANES.knownFeatures,
      tab: 'demoted',
      item: itemRefOf(FAIRLEE_DEMOTED),
      q: '',
      order: 'desc',
    },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const grid = within(canvasElement).getByRole('grid', { name: 'Known features' });
    await expect(within(grid).getByText('Demoted · Nov 2026')).toBeVisible();
    await expect(canvasElement.querySelector('[data-slot="corpus-tail"]')).toBeNull();
    await expect(within(canvasElement).getByRole('button', { name: /Reactivate/ })).toBeVisible();
  },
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
 * The list at 420 (the lane's width until the founder sets another): its two tabs, *On the map ·
 * Demoted*, on one row with the slack to spare; the lanes 236.
 */
export const ListWidth: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const page = slot(canvasElement, 'corpus-task-page');
    const width = (pane: string) =>
      must(page.querySelector<HTMLElement>(`[data-pane="${pane}"]`)).getBoundingClientRect().width;
    await expect(Math.abs(width('middle') - 420)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width('lanes') - 236)).toBeLessThanOrEqual(1);
    const tools = slot(canvasElement, 'corpus-tools');
    const style = getComputedStyle(tools);
    const room =
      tools.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const group = must(tools.querySelector<HTMLElement>('[data-slot="toggle-group"]'));
    await expect(oneRowWidth(group) + TAB_SLACK).toBeLessThanOrEqual(room);
    // The kicker and the search hint are drawn whole.
    const kicker = slot(canvasElement, 'corpus-kicker');
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
    const search = within(tools).getByRole('searchbox') as HTMLInputElement;
    await expect(search.scrollWidth).toBeLessThanOrEqual(search.clientWidth + 1);
  },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
