import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';

import type { BoardCalls } from '../corpus/runBoard';
import { EnrichmentBoard } from './enrichmentBoard';
import {
  FAILED_LOAD_ID,
  HEAD_COUNTING,
  HEAD_COUNTING_NOT_HERE,
  HEAD_NONE,
  HEAD_WHOLE,
  noLadderView,
  RUNNING_ELEVATION_ID,
  STALLED_ACCESS_ID,
} from './enrichmentFixtures';

/**
 * Board 6.3 — Machinery › Enrichment in the console's frame at 1440 × 900, on the board's clock
 * (14:12 on Mon 12 Oct 2026, New York): the sidebar with *Enrichment* after Corpus, the head's five
 * coverage stats from the library's stored counts, the runs newest first with their topic chips
 * (*archive* and *derived* among them), and the open run's page — the board's failed depth load with
 * its Steps, failures by source key, log, What to check, Depth on file with *This run*, and *Run it
 * again*. Every state the brief lists, each with a four-up. Render one beside the board to compare.
 */
const meta = {
  title: 'Admin/Machinery/Enrichment',
  component: EnrichmentBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { head: HEAD_WHOLE, initialOpen: FAILED_LOAD_ID },
} satisfies Meta<typeof EnrichmentBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const maybe = (root: ParentNode, name: string) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const detailOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-pane="detail"]'));
const four = { parameters: { fourUp: true } } as const;
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
/** Nothing on the page may say or imply anything about the ice (D3). */
const NOT_ICE = /\b(ice|frozen|safe|skat|good to go|ready)\b/i;

/** Board 6.3: the counts whole, the failed depth load open with its ladder's moves. */
export const Board: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Enrichment');
    await expect(slot(canvasElement, 'enrichment-kicker')).toHaveTextContent(
      'Loaders on your machine · runs recorded on Convex',
    );
    // The sidebar: Enrichment after Corpus, Local, its tail red; no dollars, no Health.
    const nav = page.getByRole('navigation', { name: 'Machinery' });
    const lanes = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    await expect(lanes.findIndex((t) => t.startsWith('Enrichment'))).toBe(
      lanes.findIndex((t) => t.startsWith('Corpus')) + 1,
    );
    const enrichment = within(nav).getByRole('button', { name: /^Enrichment/ });
    await expect(enrichment).toHaveAttribute('aria-current', 'true');
    await expect(enrichment).toHaveTextContent('Local');
    await expect(enrichment).toHaveTextContent('stalled');
    await expect(canvasElement).not.toHaveTextContent(/\$/);
    // The head: the board's figures, a share floored to a tenth.
    const head = slot(canvasElement, 'enrichment-head');
    await expect(head).toHaveAttribute('data-state', 'whole');
    await expect(slot(head, 'stat-elevation')).toHaveTextContent('99.5');
    await expect(slot(head, 'stat-elevation')).toHaveTextContent('24,834 of 24,953 listed');
    await expect(slot(head, 'stat-wind')).toHaveTextContent('11,114');
    await expect(slot(head, 'stat-depth')).toHaveTextContent('24.2');
    await expect(slot(head, 'stat-depth')).toHaveTextContent('6,039 bodies · from 9 sources');
    await expect(slot(head, 'stat-contours')).toHaveTextContent('2,287 of 24,953 listed');
    await expect(slot(head, 'stat-waiting')).toHaveTextContent('58');
    await expect(slot(head, 'waiting-link')).toHaveTextContent('See them in Bodies');
    await expect(maybe(canvasElement, 'enrichment-counting')).toBeNull();
    // No region-stats or weather-cell button anywhere (the founder's rulings).
    await expect(
      page.queryByRole('button', { name: /region stats|weather cells|recompute/i }),
    ).toBeNull();
    // The list: the topics, both leftover chips.
    const list = page.getByRole('listbox', { name: 'Enrichment runs' });
    const kinds = within(list)
      .getAllByRole('option')
      .map((o) => slot(o, 'run-row-kind').textContent);
    await expect(kinds).toContain('archive');
    await expect(kinds).toContain('derived');
    await expect(kinds).toContain('region stats');
    const first = must(within(list).getAllByRole('option')[2]);
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(slot(first, 'run-row-title')).toHaveTextContent('Depth load');
    await expect(slot(first, 'run-row-state')).toHaveTextContent('failed');
    // The open run.
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-title')).toHaveTextContent('Depth load');
    await expect(slot(detail, 'run-kicker')).toHaveTextContent('Depth · dev');
    await expect(slot(detail, 'run-state')).toHaveTextContent('Failed');
    await expect(slot(detail, 'run-stat-updated')).toHaveTextContent('64 / 67');
    await expect(slot(detail, 'run-stat-batches')).toHaveTextContent('8 / 9');
    await expect(slot(detail, 'run-stat-batches')).toHaveTextContent('1 batch failed');
    await expect(slot(detail, 'run-stat-failures')).toHaveTextContent('3');
    // Failures by the source's key, never a lake's name.
    const failures = slots(detail, 'failure').map((f) => f.textContent ?? '');
    await expect(failures).toHaveLength(3);
    await expect(must(failures[0])).toContain('vt-anr/champlain-main');
    // The ladder: nine rungs best first, the run's moves signed with a true minus.
    const rungs = slots(detail, 'ladder-rung');
    await expect(rungs).toHaveLength(9);
    await expect(must(rungs[1])).toHaveTextContent('State survey');
    await expect(slot(must(rungs[1]), 'ladder-bodies')).toHaveTextContent('1,964');
    await expect(slot(must(rungs[1]), 'ladder-move')).toHaveTextContent('+41');
    await expect(slot(must(rungs[3]), 'ladder-move')).toHaveTextContent('−29');
    await expect(slot(must(rungs[0]), 'ladder-move')).toHaveTextContent('');
    await expect(maybe(detail, 'ladder-not-recorded')).toBeNull();
    // What to check names the read limit; Run it again carries the input file and one per batch.
    await expect(slot(detail, 'what-to-check')).toHaveTextContent('16 MB');
    await expect(slot(detail, 'run-again')).toHaveTextContent(
      'pnpm --filter @skating/lake-depth load scripts/bathymetry/.scratch/state-agency-depths.ndjson --batch=1',
    );
    await expect(canvasElement).not.toHaveTextContent(NOT_ICE);
    expectNoSidewaysScroll(canvasElement);
  },
};
export const BoardLight: Story = { ...light };
export const BoardFourUp: Story = { name: 'Board · four-up', ...four };

/** Steps of every state beside the open run: done, never run, failed, no row, running, late, stalled. */
export const StepsMix: Story = {
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    const state = (step: string) =>
      slot(must(detail.querySelector<HTMLElement>(`[data-step="${step}"]`)), 'step-state')
        .textContent;
    await expect(state('ALSC snapshot')).toBe('done');
    await expect(state('CSLAP snapshot')).toBe('no run yet');
    await expect(state('NH bands snapshot')).toBe('failed');
    await expect(state('Transform')).toBe('no row recorded');
    await expect(state('State-agency depths')).toBe('running');
    await expect(state('Bay depths')).toBe('late');
    await expect(state('Depth load')).toBe('failed');
    await expect(state('OSM depth tags')).toBe('stalled');
    await expect(must(detail.querySelector('[data-step="Depth load"]'))).toHaveAttribute(
      'data-current',
      '',
    );
    // A step that runs as it stands has its copy; one that needs a file or flags no run records
    // (the load, the transform) has none — Run it again fills this run's own.
    await expect(
      within(detail).getByRole('button', { name: 'Copy the command for ALSC snapshot' }),
    ).toBeVisible();
    await expect(
      within(detail).queryByRole('button', { name: 'Copy the command for Depth load' }),
    ).toBeNull();
    await expect(
      within(detail).queryByRole('button', { name: 'Copy the command for Transform' }),
    ).toBeNull();
  },
};
export const StepsMixFourUp: Story = { name: 'Steps mix · four-up', ...four };

/**
 * The board's dev run on production's console: *Run it again* says where it ran instead of a
 * command, and a step's own copy carries `--prod`, the deployment this console reaches.
 */
export const OnProductionsConsole: Story = {
  args: { consoleTier: 'production', onCopyCommand: fn(() => true) },
  play: async ({ canvasElement, args }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-again-none')).toHaveTextContent(
      'This step ran on dev, so you’ll run it again from dev’s console.',
    );
    await userEvent.click(
      within(detail).getByRole('button', { name: 'Copy the command for ALSC snapshot' }),
    );
    await expect(args.onCopyCommand).toHaveBeenCalledWith(
      'pnpm --filter @skating/lake-depth snapshot-alsc --prod',
    );
  },
};

/** A console that can't tell which deployment it's on: no command to copy for a step that records. */
export const ConsoleUnknown: Story = {
  args: { consoleTier: 'unknown' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-again-none')).toHaveTextContent(
      'This console can’t tell which deployment it’s on, so it offers no commands to copy.',
    );
    await expect(
      within(detail).queryByRole('button', { name: 'Copy the command for ALSC snapshot' }),
    ).toBeNull();
  },
};

/** The counts filling: every coverage figure held back, the note saying how far along. */
export const Counting: Story = {
  args: { head: HEAD_COUNTING },
  play: async ({ canvasElement }) => {
    const head = slot(canvasElement, 'enrichment-head');
    await expect(head).toHaveAttribute('data-state', 'counting');
    await expect(slot(head, 'enrichment-counting')).toHaveTextContent(
      'Counting · 12,400 of 24,953 bodies so far',
    );
    await expect(slot(head, 'enrichment-counting')).toHaveTextContent('within about a week');
    for (const s of ['stat-elevation', 'stat-wind', 'stat-depth', 'stat-contours']) {
      await expect(slot(head, s)).toHaveTextContent('—');
      await expect(slot(head, s)).not.toHaveTextContent('%');
    }
    // Waiting is a count kept before the coverage keys: whole while the rest fill.
    await expect(slot(head, 'stat-waiting')).toHaveTextContent('58');
    // The ladder's bodies wait too; the run's own moves still show.
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'ladder-counting')).toBeVisible();
    await expect(slots(detail, 'ladder-bodies').every((b) => b.textContent === '—')).toBe(true);
    await expect(slot(must(slots(detail, 'ladder-rung')[1]), 'ladder-move')).toHaveTextContent(
      '+41',
    );
  },
};
/**
 * Counting where the drift repair doesn't run (B07 §2.3: dev after the cutover): the note says so
 * and promises no week.
 */
export const CountingNotRunHere: Story = {
  args: { head: HEAD_COUNTING_NOT_HERE },
  play: async ({ canvasElement }) => {
    const note = slot(slot(canvasElement, 'enrichment-head'), 'enrichment-counting');
    await expect(note).toHaveTextContent('doesn’t run on this deployment');
    await expect(note).not.toHaveTextContent(/week|days/);
  },
};
export const CountingFourUp: Story = {
  name: 'Counting · four-up',
  args: { head: HEAD_COUNTING },
  ...four,
};

/** Nothing counted yet (the deploy's first minutes). */
export const NotCounted: Story = {
  args: { head: HEAD_NONE },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'enrichment-head')).toHaveAttribute(
      'data-state',
      'notCounted',
    );
    await expect(slot(canvasElement, 'enrichment-not-counted')).toBeVisible();
    await expect(slot(canvasElement, 'stat-waiting')).toHaveTextContent('—');
  },
};

/** A depth load from a laptop that hadn't pulled: *This run* reads not recorded. */
export const NoLadderRecorded: Story = {
  args: { viewFor: () => noLadderView() },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'ladder-not-recorded')).toBeVisible();
    await expect(slots(detail, 'ladder-move').every((m) => m.textContent === '—')).toBe(true);
  },
};
export const NoLadderRecordedFourUp: Story = {
  name: 'No ladder recorded · four-up',
  args: { viewFor: () => noLadderView() },
  ...four,
};

/** A stalled put-ins load: the bar offers Mark failed, and pressing it sends the run. */
export const Stalled: Story = {
  args: { initialOpen: STALLED_ACCESS_ID, calls: { marks: [], waits: [], undone: [] } },
  play: async ({ canvasElement, args }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-state')).toHaveAttribute('data-tone', 'bad');
    await expect(slot(detail, 'run-title')).toHaveTextContent('Put-ins');
    await expect(slot(detail, 'what-to-check')).toHaveTextContent('Is the process still alive?');
    await expect(maybe(detail, 'depth-on-file')).toBeNull();
    const calls = args.calls as BoardCalls;
    const [mark] = await waitFor(() => {
      const found = within(canvasElement).queryAllByRole('button', { name: /^Mark failed/ });
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    await expect(
      within(canvasElement).queryAllByRole('button', { name: /Wait 30 minutes/ }).length,
    ).toBeGreaterThan(0);
    await userEvent.click(must(mark));
    const dialog = await within(document.body).findByRole('alertdialog');
    await expect(dialog).toHaveTextContent('Mark Put-ins failed?');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Laptop slept.');
    await userEvent.click(
      must(dialog.querySelector<HTMLElement>('[data-slot="alert-dialog-action"]')),
    );
    await waitFor(() =>
      expect(calls.marks).toEqual([{ runId: STALLED_ACCESS_ID, reason: 'Laptop slept.' }]),
    );
  },
};
export const StalledFourUp: Story = {
  name: 'Stalled · four-up',
  args: { initialOpen: STALLED_ACCESS_ID },
  ...four,
};

/** A reader without `machinery.enrichment`: the stalled run's page, and no bar. */
export const ReadOnly: Story = {
  args: { initialOpen: STALLED_ACCESS_ID, readOnly: true },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'run-state')).toHaveAttribute('data-tone', 'bad');
    await expect(maybe(canvasElement, 'run-actions')).toBeNull();
    await expect(within(canvasElement).queryByRole('button', { name: /Mark failed/ })).toBeNull();
  },
};
export const ReadOnlyFourUp: Story = {
  name: 'Read only · four-up',
  args: { initialOpen: STALLED_ACCESS_ID, readOnly: true },
  ...four,
};

/** A running elevation snapshot: its heartbeat, Elapsed, the provider's rerun words. */
export const Running: Story = {
  args: { initialOpen: RUNNING_ELEVATION_ID },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    // An elevation fetch has no set pace: open, never on time or stalled, its heartbeat saying so.
    await expect(slot(detail, 'run-state')).toHaveTextContent('Open · no set pace');
    await expect(slot(detail, 'heartbeat')).toHaveTextContent('can’t tell slow from stuck');
    await expect(slot(detail, 'run-stat-archived')).toHaveTextContent('9,712 / 9,750');
    await expect(slot(detail, 'run-again')).toHaveTextContent('snapshot-elevation');
    await expect(slot(detail, 'run-again')).toHaveTextContent('provider');
  },
};

/** Nothing listed yet: the list says so; nothing open. */
export const NothingListed: Story = {
  args: { rows: [], initialOpen: null },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'run-list-end')).toHaveTextContent('No runs yet');
    await expect(slot(canvasElement, 'run-detail-none')).toHaveTextContent(
      'Choose a run to see its steps and its log.',
    );
  },
};
export const NothingListedFourUp: Story = {
  name: 'Nothing listed · four-up',
  args: { rows: [], initialOpen: null },
  ...four,
};
