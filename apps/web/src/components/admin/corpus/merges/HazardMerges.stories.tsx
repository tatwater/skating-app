import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import type { Loadable } from '../../reads/consoleReads';
import { MergesBoard } from './mergesBoard';
import {
  DONE_ROWS,
  ERASED_SHAPES,
  LAST_ROWS,
  MASCOMA_BY_SARAH,
  MASCOMA_DONE,
  MASCOMA_RIDGE,
  MASCOMA_THIN,
  NOW_ROWS,
  REASON,
  RIDGE_SHAPES,
  SUNAPEE_ERASED,
  THIN_SHAPES,
  THIN_SHAPES_APART,
} from './mergesFixtures';
import type { MergeShapes, MergeView } from './mergesModel';

/**
 * Board *Corpus · Hazard merges* (`corpus-hazard-merges-v5.html`): the season's automatic merges in
 * the console's frame at 1440 × 900, on the board's clock, its maps stills. Each story is a board or
 * one of the States board's frames; render it beside the board to compare.
 */
const meta = {
  title: 'Admin/Corpus/Hazard merges',
  component: MergesBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    rows: NOW_ROWS,
    open: MASCOMA_THIN.actionId,
    shapesFor: shapesOf,
  },
} satisfies Meta<typeof MergesBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

function shapesOf(view: MergeView): Loadable<MergeShapes | null> {
  if (view.actionId === MASCOMA_RIDGE.actionId) return RIDGE_SHAPES;
  if (view.actionId === SUNAPEE_ERASED.actionId) return ERASED_SHAPES;
  if (view.actionId !== MASCOMA_THIN.actionId) return null;
  return view.state.kind === 'unmerged' ? THIN_SHAPES_APART : THIN_SHAPES;
}

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
/** The inspector's bar's Unmerge, if drawn (the *Unmerged* tab shares the word). */
const unmergeIn = (root: HTMLElement) =>
  within(must(root.querySelector<HTMLElement>('[data-pane="detail"]'))).queryByRole('button', {
    name: /^Unmerge/,
  });

/** The board as it opens: this winter, the Mascoma merge open, Unmerge in the bar. */
export const ThisSeason: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Hazard merges');
    await expect(slot(canvasElement, 'merges-count')).toHaveTextContent(
      '2 merges · folded automatically when two pins overlap',
    );
    await expect(slot(canvasElement, 'merges-end')).toHaveTextContent('All 2');
    await expect(slot(canvasElement, 'merge-where')).toHaveTextContent(
      'Mascoma Lake · North basin · Enfield, NH',
    );
    // The type on each pin.
    const types = canvasElement.querySelectorAll('[data-slot="merge-pin-type"]');
    await expect([...types].map((t) => t.textContent)).toEqual(['Thin ice', 'Thin ice']);
    await expect(unmergeIn(canvasElement)).toBeVisible();
  },
};

/** *?b=last*: last winter, 34 merges, the ridge on Mascoma open — Unmerge still offered. */
export const LastSeason: Story = {
  args: { season: 2025, rows: LAST_ROWS, open: MASCOMA_RIDGE.actionId },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merges-season')).toHaveTextContent('Winter 2025–26');
    await expect(slot(canvasElement, 'merge-where')).toHaveTextContent(
      'Mascoma Lake · North basin · Enfield, NH · Winter 2025–26',
    );
    await expect(slot(canvasElement, 'merge-if')).toHaveTextContent(
      'Neither comes back: last season’s pins left it on 1 Jul',
    );
  },
};

/** *?b=confirm*: Unmerge pressed, the bar opened into the reason and the confirm. */
export const Confirm: Story = {
  args: { openWith: REASON },
  play: async ({ canvasElement }) => {
    const field = slot(canvasElement, 'reason-bar-field') as HTMLInputElement;
    await expect(field.value).toBe(REASON);
    await waitFor(() => expect(document.activeElement).toBe(field));
  },
};

/** *?b=done*: after the press, the row reads Unmerged and the pins stand apart. */
export const Done: Story = {
  args: { rows: DONE_ROWS, open: MASCOMA_DONE.actionId },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merge-unmerged')).toHaveTextContent('Teagan');
    await expect(slot(canvasElement, 'merge-reason')).toHaveTextContent(REASON);
    await expect(canvasElement.querySelector('[data-slot="action-bar"]')).toBeNull();
  },
};

/** The two presses: U opens the bar, Esc closes it, ⌘⏎ sends what was typed. */
export const TwoPresses: Story = {
  args: { onUnmerge: fn(async () => false) },
  play: async ({ canvasElement, args }) => {
    const pane = must(canvasElement.querySelector<HTMLElement>('[data-pane="detail"]'));
    pane.focus();
    await userEvent.keyboard('u');
    const field = slot(canvasElement, 'reason-bar-field');
    await waitFor(() => expect(document.activeElement).toBe(field));
    await userEvent.keyboard('{Escape}');
    await expect(canvasElement.querySelector('[data-slot="reason-bar"]')).toBeNull();
    // Esc closed the bar, and nothing else: the merge is still open.
    await expect(slot(canvasElement, 'merge-where')).toBeVisible();
    pane.focus();
    await userEvent.keyboard('u');
    await userEvent.type(slot(canvasElement, 'reason-bar-field'), 'Two hazards');
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect(args.onUnmerge).toHaveBeenCalledWith('Two hazards');
    // Refused: the bar stays open over what was typed.
    await expect((slot(canvasElement, 'reason-bar-field') as HTMLInputElement).value).toBe(
      'Two hazards',
    );
  },
};

// ── The States board ────────────────────────────────────────────────────────────────────────────

/** Nothing merged this season. */
export const NothingMerged: Story = {
  args: { rows: [], open: null, count: { count: 0, capped: false } },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merges-end')).toHaveTextContent('None yet');
    await expect(slot(canvasElement, 'merges-empty')).toHaveTextContent(
      'Nothing has been folded together this season',
    );
  },
};

/** The first read. */
export const Loading: Story = {
  args: { status: 'loading', count: null, inspector: { kind: 'loading' } },
};

/** The list doesn't load (its toast is the route's). */
export const ListFailed: Story = {
  args: { status: 'error', count: null, open: null },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merges-list-error')).toHaveTextContent(
      'The hazard merges didn’t load.',
    );
  },
};

/** Someone unmerged it first: the page read again shows who; the bar is gone. */
export const UnmergedFirst: Story = {
  args: { rows: [MASCOMA_BY_SARAH, ...NOW_ROWS.slice(1)], open: MASCOMA_BY_SARAH.actionId },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merge-unmerged')).toHaveTextContent('Sarah Berman');
    await expect(canvasElement.querySelector('[data-slot="merge-reason"]')).toBeNull();
  },
};

/** The folded pin was erased since: nothing of it shown, nothing to unmerge. */
export const Erased: Story = {
  args: { season: 2025, rows: [SUNAPEE_ERASED], open: SUNAPEE_ERASED.actionId },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merge-pin-erased')).toHaveTextContent(
      'Erased after its author withdrew it',
    );
    await expect(unmergeIn(canvasElement)).toBeNull();
    // The map names it, dimmed, and draws nothing of it.
    const rows = [...canvasElement.querySelectorAll('[data-slot="map-legend-item"]')];
    await expect(rows.map((r) => r.textContent)).toEqual([
      'Kept · Jamie’s pin',
      'Folded in · erased, not drawn',
    ]);
    await expect(rows[1]).toHaveAttribute('data-dim', '');
  },
};

/** A viewer who can read but not unmerge: no bar, everything else the same. */
export const ReadOnly: Story = {
  args: { may: false },
  play: async ({ canvasElement }) => {
    await expect(unmergeIn(canvasElement)).toBeNull();
    await expect(slot(canvasElement, 'merge-if')).toBeVisible();
  },
};

/** The map doesn't load: Try again where it would be; the pins and Unmerge still stand. */
export const MapFailed: Story = {
  args: { shapesFor: () => ({ failed: true, pending: false, retry: () => {} }) },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'merge-map-failed')).toHaveTextContent(
      'The map for this merge didn’t load.',
    );
    await expect(unmergeIn(canvasElement)).toBeVisible();
  },
};
