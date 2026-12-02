import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { ThemePair } from '../../../../../.storybook/theme';
import {
  BUSY,
  CLOSED,
  FAILED_HEAD,
  KILLED,
  LONG,
  QUIET,
  RUNNING,
  STOPPED,
} from './cronChainFixtures';
import { pumpRuns } from './cronFixtures';
import { CronPaneBoard, type CronPaneBoardProps } from './cronPaneBoard';

/**
 * The runs in place (board 6.5's *Runs*, in the Weather page's detail pane): the drawer's list
 * without the sheet, the run's day and start in their own columns. A chain running (no end, no
 * duration, *Running · step 9*), one gone quiet (*no word since …*) and one past the action limit,
 * a closed one with five causes (its counts, its failures by cause, its log), a head that failed, a
 * chain cut off, a long run's log with its middle left out, a job that isn't chained (unchanged), and
 * an empty one. Dark and light, at the board's pane width (780) and a narrower one (660).
 */

const WIDTHS = [780, 660] as const;

function Pair(props: CronPaneBoardProps) {
  return (
    <ThemePair surface="admin" columns="one" heading>
      {() => (
        <div className="flex flex-col gap-(--space-10)">
          {WIDTHS.map((w) => (
            <div
              key={w}
              data-slot="story-width"
              data-width={w}
              className="px-gutter"
              style={{ width: w }}
            >
              <CronPaneBoard {...props} />
            </div>
          ))}
        </div>
      )}
    </ThemePair>
  );
}

const meta = {
  title: 'Admin/Machinery/Crons/Runs in place',
  component: Pair,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Pair>;

export default meta;
type Story = StoryObj<typeof meta>;

const all = (root: ParentNode, slot: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`),
];
/** The dark quad's pane at the board's width. */
const pane = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-mode="dark"] [data-width="780"]'));
const runRow = (root: HTMLElement, id: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="cron-run"][data-run="${id}"]`));
const outcome = (row: HTMLElement) =>
  must(row.querySelector('[data-slot="cron-run-outcome"]')).textContent;

export const RunningChain: Story = {
  args: { runs: [RUNNING, BUSY, CLOSED] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(3));
    // The board's section: Runs, newest first; the day and the start in their own columns.
    await expect(must(q.querySelector('[data-slot="section-chip"]'))).toHaveTextContent('Runs');
    await expect(q).toHaveTextContent('Newest first');
    for (const name of ['Day', 'Started', 'Took', 'Steps', 'Cells', 'Wtd calls']) {
      await expect(within(q).getByRole('columnheader', { name })).toBeVisible();
    }
    const running = runRow(q, RUNNING.id);
    await expect(running.dataset.chain).toBe('open');
    await expect(running.dataset.tone).toBe('live');
    await expect(outcome(running)).toBe('Running · step 9');
    // No end and no duration while it is open.
    await expect(must(running.querySelector('[data-slot="cron-run-took"]'))).toHaveTextContent('—');
    await expect(must(running.querySelector('[data-slot="cron-run-day"]'))).toHaveTextContent(
      'Today',
    );
    await expect(must(running.querySelector('[data-slot="cron-run-started"]'))).toHaveTextContent(
      '14:00',
    );
    await expect(must(running.querySelector('[data-slot="cron-run-steps"]'))).toHaveTextContent(
      '9',
    );
    // Weighted calls are stored ×10: 360 cells × 1.2 is 432.
    await expect(running).toHaveTextContent('432');
    await expect(must(running.querySelector('[data-slot="cron-run-pressed"]'))).toHaveTextContent(
      'Run now · Teagan',
    );
    // A busy press is a plain row: no chain, no steps.
    const busy = runRow(q, BUSY.id);
    await expect(busy.dataset.chain).toBeUndefined();
    await expect(outcome(busy)).toBe('A run of this job is already going');
    await expect(must(busy.querySelector('[data-slot="cron-run-steps"]')).textContent).toBe('');
    // Opening the running chain's log: live, its counts and its one cause so far.
    await userEvent.click(within(running).getByRole('button', { name: /^Log · / }));
    await waitFor(() => expect(all(q, 'cron-run-detail')).toHaveLength(1));
    await expect(all(q, 'cron-cause').map((c) => c.dataset.cause)).toEqual(['timeout']);
  },
};

export const QuietChain: Story = {
  args: { runs: [QUIET, STOPPED, CLOSED] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(3));
    const quiet = runRow(q, QUIET.id);
    await expect(quiet.dataset.tone).toBe('warn');
    await expect(outcome(quiet)).toBe('Step 12 · no word since 13:50');
    const stopped = runRow(q, STOPPED.id);
    await expect(stopped.dataset.tone).toBe('bad');
    await expect(outcome(stopped)).toBe('Cut off after step 4');
  },
};

export const ClosedWithCauses: Story = {
  args: { runs: [CLOSED] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(1));
    const closed = runRow(q, CLOSED.id);
    await expect(closed.dataset.chain).toBe('closed');
    // Met failures on the way: amber, never a clean run.
    await expect(closed.dataset.tone).toBe('warn');
    await expect(outcome(closed)).toBe('Done · 18 failed');
    await expect(must(closed.querySelector('[data-slot="cron-run-took"]'))).toHaveTextContent(
      '48 m 12',
    );
    await userEvent.click(within(closed).getByRole('button', { name: /^Log · / }));
    await waitFor(() => expect(all(q, 'cron-cause')).toHaveLength(5));
    // Its counts in words; a duration and the ×10 weight read as such.
    const count = (key: string) =>
      must(q.querySelector<HTMLElement>(`[data-slot="cron-run-count"][data-key="${key}"]`));
    await expect(count('cellsStored')).toHaveTextContent('Cells stored3,025');
    await expect(count('weighted')).toHaveTextContent('Weighted calls3,651.6');
    await expect(count('fetchMsMax')).toHaveTextContent('Slowest fetch8.2 s');
    // The causes in the server's order, in words, each with its count — never color alone.
    const causes = all(q, 'cron-cause');
    await expect(causes.map((c) => c.dataset.cause)).toEqual([
      'timeout',
      'rateLimit',
      'serverError',
      'unreachable',
      'emptyAnswer',
    ]);
    const first = must(causes[0]);
    const trigger = within(first).getByRole('button', { name: 'Timed out, 6' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() =>
      expect(must(first.querySelector('[data-slot="cron-cause-text"]'))).toHaveTextContent(
        'didn’t answer within 30 s',
      ),
    );
    await expect(must(first.querySelector('[data-slot="cron-cause-key"]'))).toHaveTextContent(
      'c:44.122,-71.402',
    );
  },
};

export const FailedHead: Story = {
  args: { runs: [FAILED_HEAD, CLOSED] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(2));
    const failed = runRow(q, FAILED_HEAD.id);
    await expect(failed.dataset.tone).toBe('bad');
    await expect(outcome(failed)).toBe(
      'The first batch failed: Open-Meteo answered 503 Service Unavailable',
    );
    // A failed run's log opens by itself, its one cause above it.
    await waitFor(() => expect(all(q, 'cron-run-detail')).toHaveLength(1));
    await expect(all(q, 'cron-cause').map((c) => c.dataset.cause)).toEqual(['serverError']);
  },
};

export const KilledChain: Story = {
  args: { runs: [KILLED] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(1));
    const killed = runRow(q, KILLED.id);
    await expect(outcome(killed)).toBe('Cut off before it finished');
    // Its log opens by itself; the run's own reason sits over it.
    await waitFor(() => expect(all(q, 'cron-run-error')).toHaveLength(1));
    await expect(must(all(q, 'cron-run-error')[0])).toHaveTextContent('No word after step 2');
  },
};

export const LongLog: Story = {
  args: { runs: [LONG] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(1));
    await userEvent.click(within(runRow(q, LONG.id)).getByRole('button', { name: /^Log · / }));
    await waitFor(() => expect(q).toHaveTextContent('40 lines left out'));
    // A clean closed run: no causes drawn.
    await expect(all(q, 'cron-causes')).toHaveLength(0);
  },
};

export const NotChained: Story = {
  args: {
    runs: pumpRuns(),
    columns: [
      { key: 'checked', label: 'Checked' },
      { key: 'started', label: 'Started' },
    ],
  },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run').length).toBe(9));
    // No chain, no steps column; outcomes as the drawer writes them.
    await expect(within(q).queryByRole('columnheader', { name: 'Steps' })).toBeNull();
    await expect(all(q, 'cron-run-detail')).toHaveLength(0);
    await expect(outcome(must(all(q, 'cron-run')[0]))).toBe('2 still cutting');
  },
};

export const FailedFilter: Story = {
  args: { runs: [FAILED_HEAD, KILLED, CLOSED], filter: 'failed', filters: true },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(1));
    // The honesty note: a run cut off is under All.
    await expect(must(q.querySelector('[data-slot="cron-runs-killed-note"]'))).toHaveTextContent(
      'They’re under All',
    );
  },
};

export const Empty: Story = {
  args: { runs: [] },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-runs-empty')).toHaveLength(1));
    await expect(q).toHaveTextContent('No runs yet');
  },
};

export const Loading: Story = {
  args: { runs: 'loading' },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-runs-loading')).toHaveLength(1));
  },
};

/**
 * A phone's pane (296 wide): one column for the run, its outcome wrapping under its time beside the
 * log button — no count or duration columns, nothing sideways, a long failure wrapped in full.
 */
export const Narrow: Story = {
  args: { runs: [FAILED_HEAD, RUNNING, CLOSED], narrow: true },
  render: (args) => (
    <ThemePair surface="admin" columns="one" heading>
      {() => (
        <div data-slot="story-width" data-width="296" className="px-gutter" style={{ width: 296 }}>
          <CronPaneBoard {...args} />
        </div>
      )}
    </ThemePair>
  ),
  play: async ({ canvasElement }) => {
    const q = must(
      canvasElement.querySelector<HTMLElement>('[data-mode="dark"] [data-width="296"]'),
    );
    await waitFor(() => expect(all(q, 'cron-run')).toHaveLength(3));
    for (const name of ['Took', 'Steps', 'Cells', 'Outcome', 'Day']) {
      await expect(within(q).queryByRole('columnheader', { name })).toBeNull();
    }
    await expect(within(q).getByRole('columnheader', { name: 'Run' })).toBeVisible();
    const failed = runRow(q, FAILED_HEAD.id);
    await expect(outcome(failed)).toBe(
      'The first batch failed: Open-Meteo answered 503 Service Unavailable',
    );
    // Wrapped, not cut: the outcome runs onto more than one line.
    const out = must(failed.querySelector<HTMLElement>('[data-slot="cron-run-outcome"]'));
    const line = parseFloat(getComputedStyle(out).lineHeight);
    await expect(out.getBoundingClientRect().height).toBeGreaterThan(line * 1.5);
    await expectNoSidewaysScroll(q);
    const table = must(q.querySelector('table'));
    await expect(table.getBoundingClientRect().width).toBeLessThanOrEqual(
      q.getBoundingClientRect().width,
    );
  },
};

/** A page's own words for an empty list, by filter (a family's *Did something*). */
export const EmptyLabel: Story = {
  args: {
    runs: [],
    filter: 'worked',
    filters: true,
    emptyLabel: { worked: 'Nothing changed in the last 30 days' },
  },
  play: async ({ canvasElement }) => {
    const q = pane(canvasElement);
    await waitFor(() => expect(all(q, 'cron-runs-empty')).toHaveLength(1));
    await expect(q).toHaveTextContent('Nothing changed in the last 30 days');
    await expect(q).not.toHaveTextContent('No runs yet');
  },
};

/** The render-compare frame: board 6.5's detail pane, dark, 780 wide in a 1440 × 900 frame. */
export const Board: Story = {
  render: () => (
    <div data-slot="story-board" className="relative h-[900px] w-[1440px] overflow-hidden bg-bg">
      <div className="absolute top-0 left-[660px] w-[780px] px-gutter pt-(--space-5_5)">
        <CronPaneBoard runs={[RUNNING, CLOSED, LONG, FAILED_HEAD, KILLED]} />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(all(canvasElement, 'cron-run')).toHaveLength(5));
  },
};
