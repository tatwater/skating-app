import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { BOARD_7C_LANES } from '../Refits/RefitsBoard.stories';
import {
  FLATS,
  FLATS_DISMISSED,
  HEROS,
  HEROS_PLACED,
  PLACE_BOARD_ROWS,
  PLACE_ITEMS,
  PLACES_NOW,
  rowOf,
} from './placeNamesFixtures';
import { StoryPlaceNames } from './placeNamesStory';

/**
 * Board 4.7: the Place names lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the names' list (most mentioned first, *Open · Placed · Dismissed*) at the list's 420, and
 * Hero's Welcome open in the handler's inspector. Render it beside `corpus-places-v5.html` (and
 * `?pick=flats`, the *TheFlats* story) to compare.
 */

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['placeNames', StoryPlaceNames]],
);

const ITEMS: readonly CorpusTaskItemView[] = PLACE_ITEMS;

function listOf(query: TaskQuery): TaskListData {
  const rows =
    query.tab === 'placed'
      ? [rowOf(HEROS_PLACED)]
      : query.tab === 'dismissed'
        ? [rowOf(FLATS_DISMISSED)]
        : // The server's order: most mentioned first, or fewest (the Mentions head turns it).
          query.order === 'asc'
          ? [...PLACE_BOARD_ROWS].reverse()
          : PLACE_BOARD_ROWS;
  return { status: 'done', rows, pending: false };
}

const ref = (item: CorpusTaskItemView) => itemRefOf(item);

const meta = {
  title: 'Admin/Corpus/Task lane/Place names',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.placeNames,
      tab: null,
      item: ref(HEROS),
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7C_LANES,
    registry: REGISTRY,
    now: PLACES_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.7 — Hero's Welcome open. */
export const PlaceNames: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Place names');
    await expect(slot(canvasElement, 'corpus-what')).toHaveTextContent(
      'From the community’s emails',
    );
    await expect(page.getByRole('button', { name: /^Place names/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const grid = page.getByRole('grid', { name: 'Place names' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(PLACE_BOARD_ROWS.length);
    await expect(within(grid).getAllByText('Pick a lake').length).toBeGreaterThan(0);
    await expect(within(grid).getAllByText('From the emails').length).toBeGreaterThan(0);
    await expect(within(grid).getAllByText('Already named')).toHaveLength(3);
    // Read afresh at each check: a node held across an await can be one a re-render replaced.
    const chosen = () => must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen()).toHaveTextContent('“Hero’s Welcome”');
    await expect(chosen()).toHaveTextContent('Met 3 lakes');
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    // A pixel of slack: a sub-pixel column width can round the scroll width up by one.
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  },
};

/** Board 4.7 in the light theme (the board draws the dark one). */
export const PlaceNamesLight: Story = {
  name: 'Place names, light',
  globals: { mode: 'light' },
};

/** Board `?pick=flats`: the flats open, four lakes met. */
export const TheFlats: Story = {
  name: 'The flats',
  args: {
    initialQuery: {
      lane: TASK_LANES.placeNames,
      tab: null,
      item: ref(FLATS),
      q: '',
      order: 'desc',
    },
  },
};

/** The flats, light. */
export const TheFlatsLight: Story = {
  name: 'The flats, light',
  args: {
    initialQuery: {
      lane: TASK_LANES.placeNames,
      tab: null,
      item: ref(FLATS),
      q: '',
      order: 'desc',
    },
  },
  globals: { mode: 'light' },
};

/** The *Dismissed* tab: the dismissed name open, *Reopen* its verb. */
export const DismissedTab: Story = {
  args: {
    initialQuery: {
      lane: TASK_LANES.placeNames,
      tab: 'dismissed',
      item: ref(FLATS_DISMISSED),
      q: '',
      order: 'desc',
    },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const grid = within(canvasElement).getByRole('grid', { name: 'Place names' });
    // The row says why it was dismissed.
    await expect(within(grid).getByText('Too vague')).toBeVisible();
    // No decided tail under a tab: Place names draws its decisions as tabs.
    await expect(canvasElement.querySelector('[data-slot="corpus-tail"]')).toBeNull();
    await expect(within(canvasElement).getByRole('button', { name: /Reopen/ })).toBeVisible();
  },
};

/** *Mentions* pressed: the list fewest first, the head's arrow turned; pressed again, most first. */
export const FewestFirst: Story = {
  name: 'Fewest first',
  args: {
    initialQuery: { lane: TASK_LANES.placeNames, tab: null, item: null, q: '', order: 'desc' },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    // Read afresh at each check: the list re-reads on each press, and a node held across an await
    // can be one a re-render replaced.
    const sort = () => within(canvasElement).getByRole('button', { name: /Mentions/ });
    const firstName = () =>
      within(canvasElement).getByRole('grid', { name: 'Place names' }).querySelector('tbody tr')
        ?.textContent ?? '';
    await expect(sort().closest('th')).toHaveAttribute('aria-sort', 'descending');
    await expect(firstName()).toContain('the Narrows');
    await userEvent.click(sort());
    await waitFor(() => expect(sort().closest('th')).toHaveAttribute('aria-sort', 'ascending'));
    await waitFor(() => expect(firstName()).not.toContain('the Narrows'));
    await userEvent.click(sort());
    await waitFor(() => expect(sort().closest('th')).toHaveAttribute('aria-sort', 'descending'));
    await waitFor(() => expect(firstName()).toContain('the Narrows'));
  },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
