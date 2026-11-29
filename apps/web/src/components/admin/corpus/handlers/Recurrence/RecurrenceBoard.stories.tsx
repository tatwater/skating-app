import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusLanesView, type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { lanesWithPass, PASS_STATES } from '../../pass/passFixtures';
import { passGroupShape } from '../../pass/passGroup';
import { passGroupView } from '../../pass/passModel';
import { PASS_WORDS } from '../../pass/passWords';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery } from '../../taskSearch';
import { STORY_ZONE } from '../CorpusInspectorStory';
import { BOARD_7C_LANES } from '../Refits/RefitsBoard.stories';
import {
  MASCOMA,
  ONE_WINTER,
  PROMOTED_PATTERN,
  RECURRENCE_BOARD_ROWS,
  RECURRENCE_ITEMS,
  RECURRENCE_NOW,
  rowOf,
  STALE_PATTERN,
  SUPPRESSED,
} from './recurrenceFixtures';
import { StoryRecurrence } from './recurrenceStory';

/**
 * Board 4.8: the Recurrence lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock — the sidebar with the Pre-Season Pass's card first (3 of 10 decided), the patterns' list at
 * the boards' 420 (each with its winters' strip), and Mascoma Lake's ridge open in the handler's
 * inspector (its map a still over the lake's real shore). Render it beside
 * `corpus-recurrence-v5.html` to compare.
 */

/** The lanes with the boards' figures and the pass open, 3 of 10 decided. */
export const BOARD_7D_LANES: CorpusLanesView = lanesWithPass(BOARD_7C_LANES, PASS_STATES.open);

/** The pass group's shape as the sidebar draws it, open. */
export const BOARD_PASS_SHAPES = (() => {
  const shape = passGroupShape(passGroupView(PASS_STATES.open, STORY_ZONE), false, () => {});
  return shape === null ? {} : { [PASS_WORDS.name]: shape };
})();

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['recurrence', StoryRecurrence]],
);

const READ_ONLY = {
  oneWinter: [rowOf(ONE_WINTER)],
  suppressed: [rowOf(SUPPRESSED)],
  promoted: [rowOf(PROMOTED_PATTERN)],
  stale: [rowOf(STALE_PATTERN)],
} as const;

function listOf(query: TaskQuery): TaskListData {
  const rows =
    query.tab === null
      ? RECURRENCE_BOARD_ROWS
      : (READ_ONLY[query.tab as keyof typeof READ_ONLY] ?? []);
  return { status: 'done', rows, pending: false };
}

const ITEMS: readonly CorpusTaskItemView[] = RECURRENCE_ITEMS;

const meta = {
  title: 'Admin/Corpus/Task lane/Recurrence',
  component: CorpusBoard,
  excludeStories: /^BOARD_/,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.recurrence,
      tab: null,
      item: MASCOMA.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listOf,
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7D_LANES,
    registry: REGISTRY,
    groupShapes: BOARD_PASS_SHAPES,
    status: [<span key="computed">Recurrence computed 2 Jul</span>],
    // The board's tab counts: 1 winter 38 · Suppressed 4 · Promoted 3 · Stale 1.
    tabCounts: {
      oneWinter: { count: 38, capped: false },
      suppressed: { count: 4, capped: false },
      promoted: { count: 3, capped: false },
      stale: { count: 1, capped: false },
    },
    now: RECURRENCE_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Board 4.8 — Mascoma Lake's ridge open. */
export const Recurrence: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Recurrence');
    await expect(page.getByRole('button', { name: /^Recurrence/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    // The pass's card leads the sidebar.
    const first = must(canvasElement.querySelector<HTMLElement>('[data-slot="lanes-group"]'));
    await expect(first).toHaveAttribute('data-dress', 'bracketed');
    await expect(first).toHaveTextContent('3 of 10 decided');
    const grid = page.getByRole('grid', { name: 'Recurrence' });
    await expect(within(grid).getAllByRole('row')).toHaveLength(RECURRENCE_BOARD_ROWS.length);
    await expect(within(grid).getByText('Also a candidate')).toBeVisible();
    await expect(
      within(grid).getAllByRole('img', { name: /2024–25: no pins/ }).length,
    ).toBeGreaterThan(0);
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    // The list at the boards' 420, the lanes at the console's 236; the kicker drawn whole.
    const width = (pane: string) =>
      must(
        canvasElement.querySelector<HTMLElement>(`[data-pane="${pane}"]`),
      ).getBoundingClientRect().width;
    await expect(Math.abs(width('middle') - 420)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width('lanes') - 236)).toBeLessThanOrEqual(1);
    const kicker = slot(canvasElement, 'corpus-kicker');
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
  },
};

/** Board 4.8 in the light theme (the board draws the dark one). */
export const RecurrenceLight: Story = {
  name: 'Recurrence, light',
  globals: { mode: 'light' },
};

/** The Suppressed tab: a pattern with no task, *Unsuppress* in its inspector. */
export const SuppressedTab: Story = {
  name: 'Suppressed tab',
  args: {
    initialQuery: {
      lane: TASK_LANES.recurrence,
      tab: 'suppressed',
      item: itemRefOf(SUPPRESSED),
      q: '',
      order: 'desc',
    },
  },
  play: async ({ canvasElement }) => {
    const grid = within(canvasElement).getByRole('grid', { name: 'Recurrence' });
    await expect(within(grid).getByText('Suppressed')).toBeVisible();
    await expect(within(canvasElement).getByRole('button', { name: /Unsuppress/ })).toBeVisible();
  },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};
