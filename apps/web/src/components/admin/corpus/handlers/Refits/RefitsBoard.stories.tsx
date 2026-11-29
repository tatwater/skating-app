import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusLanesView, type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { BOARD_7B_LANES } from '../Duplicates/DuplicatesBoard.stories';
import {
  ALTON,
  REFIT_BOARD_ROWS,
  REFIT_DECIDED_ROWS,
  REFIT_ITEMS,
  REFITS_NOW,
} from './refitsFixtures';
import { StoryRefits, StoryRefitsExpanded } from './refitsStory';

/**
 * Board 4.6: the Chord re-fits lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the sidebar with the lane in it, the re-fits' list (each bay's thumbnail, what the campaign
 * did, its age; the decided tail under it) at the list's 420, and Alton Bay open in the handler's
 * inspector (its map a still over the lake's real shore). Render it beside `corpus-refits-v5.html`
 * (and `?map=1`, the *MapOpen* story) to compare.
 */

/** The lanes with the boards' figures: 7 re-fits, 237 place names. */
export const BOARD_7C_LANES: CorpusLanesView = {
  ...BOARD_7B_LANES,
  lanes: {
    ...BOARD_7B_LANES.lanes,
    chordRefits: { open: 7, facets: { heldBack: 5, appliedUnseen: 2 } },
    placeNames: { open: 237, facets: {} },
  },
};

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['chordRefits', StoryRefits]],
);

const ITEMS: readonly CorpusTaskItemView[] = REFIT_ITEMS;

function listOf(query: TaskQuery): TaskListData {
  const rows = REFIT_BOARD_ROWS.filter((r) => query.tab === null || r.facet === query.tab);
  return { status: 'done', rows, pending: false };
}

const meta = {
  title: 'Admin/Corpus/Task lane/Chord re-fits',
  component: CorpusBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.chordRefits,
      tab: null,
      item: ALTON.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    tail: { rows: REFIT_DECIDED_ROWS },
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7C_LANES,
    registry: REGISTRY,
    now: REFITS_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.6 — Alton Bay open. */
export const ChordRefits: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Chord re-fits');
    await expect(slot(canvasElement, 'corpus-kicker')).toHaveTextContent(
      '7 waiting for a moderator',
    );
    await expect(page.getByRole('button', { name: /^Chord re-fits/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const grid = page.getByRole('grid', { name: 'Chord re-fits' });
    await expect(within(grid).getAllByRole('row').length).toBe(
      REFIT_BOARD_ROWS.length + REFIT_DECIDED_ROWS.length + 1,
    );
    await expect(within(grid).getAllByText('Re-fit held back')).toHaveLength(5);
    await expect(within(grid).getAllByText('Re-fit applied unseen')).toHaveLength(2);
    // A decided row names who decided, never what the campaign did.
    await expect(within(grid).getByText('Re-fit taken')).toBeVisible();
    await expect(within(grid).getByText('Teagan')).toBeVisible();
    const chosen = must(grid.querySelector<HTMLElement>('[aria-selected="true"]'));
    await expect(chosen).toHaveTextContent('Alton Bay');
    await expect(chosen).toHaveTextContent('The re-fit would be 1.7× the bay');
    await expect(chosen.querySelector('[data-slot="refit-thumb"] svg')).not.toBeNull();
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
  },
};

/** Board 4.6 in the light theme (the board draws the dark one). */
export const ChordRefitsLight: Story = {
  name: 'Chord re-fits, light',
  globals: { mode: 'light' },
};

/** Board 4.6's `?map=1`: Expand opens the map large, the campaign's act and the choice beside it. */
export const MapOpen: Story = {
  name: 'Map open',
  args: {
    registry: new Map<CorpusTaskLane, CorpusHandler>([
      ...STORY_REGISTRY,
      ['chordRefits', StoryRefitsExpanded],
    ]),
  },
  play: async () => {
    const viewer = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="refit-viewer"]')),
    );
    const v = within(viewer);
    await expect(v.getByText('Alton Bay')).toBeVisible();
    await expect(v.getByText(/^Drew it /)).toBeVisible();
    await expect(v.getByText(/653 → 1,125 ac/)).toBeVisible();
    await expect(v.getByText('West end moved 130 m north')).toBeVisible();
    await expect(v.getByRole('button', { name: /Take the re-fit/ })).toBeVisible();
  },
};

/** Map open, light. */
export const MapOpenLight: Story = {
  ...MapOpen,
  name: 'Map open, light',
  globals: { mode: 'light' },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};

/** Expand from the inspector opens the viewer; Close puts it away. */
export const ExpandAndClose: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Expand the map' }));
    const viewer = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="refit-viewer"]')),
    );
    await userEvent.click(within(viewer).getByRole('button', { name: /Close/ }));
    await waitFor(() => expect(document.querySelector('[data-slot="refit-viewer"]')).toBeNull());
  },
};
