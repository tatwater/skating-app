import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import * as F from '../family/familyWords';
import { NOTHING_PARKED } from '../health/healthWords';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import { GeometryBoard } from './geometryBoard';
import {
  COMPUTE_RUNNING_PARKED_SUMMARY,
  CUT_OFF_SUMMARY,
  FAILED_SUMMARY,
  LATE_SUMMARY,
  MANY_PARKED,
  MANY_PARKED_OVERVIEW,
  PARKED_OVERVIEW,
  PARKED_SUMMARY,
  RETRY_RUNNING_SUMMARY,
  RUNNING_OVERVIEW,
  RUNNING_SUMMARY,
  STOPPED_WALK_OVERVIEW,
  UNRECORDED_SUMMARY,
} from './geometryFixtures';
import * as G from './geometryWords';

/**
 * Machinery › Geometry (board 6.14) in the console's frame at the board's size (1440 × 1500), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): the computation after Saturday's corpus
 * load (the default), mid-run, with three bodies parked, the drift check and why rows were behind,
 * the weekly walk; and the States board's strips — not recorded yet, cut off, failed three times in
 * a row, the drift late, the retry running (its press off), a press refused, the parked read failing,
 * *20+* parked. In both modes, and at a phone's 360.
 */
const meta = {
  title: 'Admin/Machinery/Geometry',
  component: GeometryBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof GeometryBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const detailOf = (root: ParentNode) => slot(root, 'family-detail');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const parked = { summary: PARKED_SUMMARY, overview: PARKED_OVERVIEW } as const;

/** The toast's own title (a screen reader's announcement repeats its words elsewhere). */
const toastTitle = () => document.body.querySelector('[data-slot="toast-title"]');

/** Nothing on the page says or implies anything about the ice, and no dollar. */
async function noIceNoDollars(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
}

/** 6.14: the computation on time, what a body's facts hold, its runs; the head's five counts. */
export const Compute: Story = {
  args: { initialJob: 'compute body geometry facts' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent(G.TITLE);
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('4 crons · on Convex');
    const head = slot(canvasElement, 'geometry-head-stats');
    await expect(slot(head, 'head-due')).toHaveTextContent(/Due for a recompute.*0.*bodies/);
    await expect(slot(head, 'head-parked')).toHaveTextContent(/Parked.*0/);
    await expect(slot(head, 'head-notComputed')).toHaveTextContent('0 / 24,953');
    await expect(slot(head, 'head-drift')).toHaveTextContent(/1,920.*a day.*about every 13 days/);
    await expect(slot(head, 'head-missing')).toHaveTextContent(/0.*found/);
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-title')).toHaveTextContent('Compute body geometry facts');
    await expect(slot(detail, 'stat-due')).toHaveTextContent(G.NOTHING_WAITING);
    await expect(slot(detail, 'geometry-facts-hold')).toHaveTextContent('Touching bodies');
    await expect(slot(detail, 'family-actions')).toHaveTextContent(SCHEDULE_ONLY);
    await expect(slot(detail, 'family-actions')).toHaveTextContent(G.COMPUTE_REASON);
    // The row's sub-line: today's work.
    await expect(canvasElement).toHaveTextContent('6 computed today, UTC');
    await noIceNoDollars(canvasElement);
  },
};
export const ComputeLight: Story = { ...Compute, ...light };

/** 6.14 · Running: the computation mid-run, its badge lit; *200+* due during the load. */
export const Running: Story = {
  args: { summary: RUNNING_SUMMARY, overview: RUNNING_OVERVIEW },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveAttribute('data-state', 'running');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(/Running/);
    await expect(slot(detail, 'stat-due')).toHaveTextContent('200+');
    await expect(slot(canvasElement, 'head-notComputed')).toHaveTextContent('112+ / 24,953');
  },
};
export const RunningLight: Story = { ...Running, ...light };

/** 6.14 · Parked: three bodies out of tries, the lockup, the table by name, *Retry parked now*. */
export const Parked: Story = {
  args: parked,
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(canvasElement, 'head-parked')).toHaveTextContent('3');
    await expect(slot(detail, 'stat-parked')).toHaveTextContent(/Out of tries since/);
    const lockup = slot(detail, 'geometry-parked-lockup');
    await expect(lockup).toHaveTextContent(/Parked · .*3 \/ 3 tries spent/);
    await expect(lockup).toHaveTextContent('The outline was too big to test in one go');
    await expect(lockup).toHaveTextContent('RangeError · Moosehead Lake');
    const rows = all(detail, 'parked-row');
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent(/Lake Winnipesaukee.*NH.*3 \/ 3/);
    await expect(rows[1]).toHaveTextContent(/Ran past its read limit.*OverBudget/);
    await expect(rows[2]).toHaveTextContent(F.NOT_YET_RETRIED);
    await expect(all(detail, 'open-in-body')).toHaveLength(3);
    const bar = slot(detail, 'family-actions');
    await expect(bar).toHaveTextContent(G.RETRY_NOUN);
    const press = within(bar).getByRole('button', { name: new RegExp(G.RETRY_LABEL) });
    await expect(press).not.toHaveAttribute('aria-disabled', 'true');
    // The retry's row says what its last run did.
    await expect(canvasElement).toHaveTextContent('tried 3 at 09:12, freed 0');
  },
};
export const ParkedLight: Story = { ...Parked, ...light };

/** 6.14 · Drift: the lap, why rows were behind (the last run and the week), the pill. */
export const Drift: Story = {
  args: { initialJob: 'repair body geometry drift' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lap')).toHaveTextContent(
      /60\s*%.*Since Tue 6 Oct · about 13 days a lap/,
    );
    const why = slot(detail, 'geometry-why-behind');
    const rows = all(why, 'why-behind-row');
    await expect(rows.map((r) => r.dataset.reason)).toEqual([
      'outline',
      'neighbor',
      'places',
      'rule',
      'gone',
    ]);
    await expect(rows[0]).toHaveTextContent(/Its outline changed\s*1/);
    await expect(why).toHaveTextContent(G.BEHIND_ASSIST);
    await expect(slot(detail, 'family-actions')).toHaveTextContent(G.driftReason(40));
  },
};
export const DriftLight: Story = { ...Drift, ...light };

/** 6.14 · Missing walk: this morning's walk, the last one that found any, *Runs on schedule only*. */
export const MissingWalk: Story = {
  args: { initialJob: 'find bodies missing geometry' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-walk')).toHaveTextContent(
      /Nothing missing.*24,953 checked · 50 pages/,
    );
    await expect(slot(detail, 'stat-found')).toHaveTextContent(
      /Wed 23 Sep.*2 bodies with no facts row/,
    );
    await expect(slot(detail, 'geometry-what-its-for')).toHaveTextContent('500 a page');
    await expect(slot(detail, 'family-actions')).toHaveTextContent(/on Wednesdays at 01:00/);
    await expect(canvasElement).toHaveTextContent(/This morning’s walk · 01:00/);
  },
};
export const MissingWalkLight: Story = { ...MissingWalk, ...light };

/**
 * A walk the switch cut short (B07 §2.3): *Stopped after page 12*, in the stat and the head — never
 * *Walking*, never *Nothing missing*.
 */
export const MissingWalkStopped: Story = {
  args: { initialJob: 'find bodies missing geometry', overview: STOPPED_WALK_OVERVIEW },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-walk')).toHaveTextContent(
      /Stopped after page 12 · it doesn’t run here now.*6,000 checked · 12 pages/,
    );
    await expect(canvasElement).not.toHaveTextContent(/Walking · page/);
    await expect(slot(detail, 'stat-walk')).not.toHaveTextContent('Nothing missing');
  },
};

// ── The States board ───────────────────────────────────────────────────────────────────────────

/** Before the first tick: quiet, never red; nothing to do yet. */
export const NotRecordedYet: Story = {
  args: { summary: UNRECORDED_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveAttribute('data-state', 'notRecorded');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(F.NOT_YET);
    await expect(slot(detail, 'family-nothing-yet')).toBeInTheDocument();
  },
};
export const NotRecordedYetLight: Story = { ...NotRecordedYet, ...light };

/** The computation cut off once: amber, the next run picks up. */
export const CutOff: Story = {
  args: { summary: CUT_OFF_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(/Cut off/);
    await expect(slot(detail, 'detail-state')).toHaveAttribute('data-state', 'retrying');
  },
};
export const CutOffLight: Story = { ...CutOff, ...light };

/** The run itself threw three times running: red, a person's. */
export const FailedThreeTimes: Story = {
  args: { summary: FAILED_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveAttribute('data-state', 'failed');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(/failed 3 times in a row/);
  },
};
export const FailedThreeTimesLight: Story = { ...FailedThreeTimes, ...light };

/** The drift check late: amber at worst. */
export const DriftLate: Story = {
  args: { summary: LATE_SUMMARY, initialJob: 'repair body geometry drift' },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'detail-state')).toHaveAttribute(
      'data-state',
      'late',
    );
  },
};
export const DriftLateLight: Story = { ...DriftLate, ...light };

/** The retry running: its press off, and why (its word still *parked*, the bodies still are). */
export const RetryRunning: Story = {
  args: { ...parked, summary: RETRY_RUNNING_SUMMARY, initialJob: 'retry parked body geometry' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    // Its word stays *parked* (the bodies still are); the press reads the run itself.
    await expect(slot(detail, 'detail-state')).toHaveAttribute('data-state', 'parked');
    const bar = slot(detail, 'family-actions');
    const press = within(bar).getByRole('button', { name: new RegExp(G.RETRY_LABEL) });
    // Off but focusable, so its tooltip can say why.
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    const why = must(document.getElementById(must(press.getAttribute('aria-describedby'))));
    await expect(why).toHaveTextContent(G.RETRY_BUSY);
  },
};
export const RetryRunningLight: Story = { ...RetryRunning, ...light };

/** While the computation runs, the retry's press stays live: the two walk different bodies. */
export const ComputeRunningRetryLive: Story = {
  args: { ...parked, summary: COMPUTE_RUNNING_PARKED_SUMMARY, overview: PARKED_OVERVIEW },
  play: async ({ canvasElement }) => {
    const bar = slot(detailOf(canvasElement), 'family-actions');
    await expect(
      within(bar).getByRole('button', { name: new RegExp(G.RETRY_LABEL) }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  },
};

/**
 * Nothing parked: the press off with Health's reason as its tooltip, as on every family's retry (the
 * founder, 2026-12-12); a click sends nothing.
 */
export const NothingParked: Story = {
  args: {
    overview: { ...PARKED_OVERVIEW, parked: { n: 0, capped: false } },
    initialJob: 'retry parked body geometry',
  },
  play: async ({ canvasElement }) => {
    const bar = slot(detailOf(canvasElement), 'family-actions');
    const press = within(bar).getByRole('button', { name: new RegExp(G.RETRY_LABEL) });
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    const why = must(document.getElementById(must(press.getAttribute('aria-describedby'))));
    await expect(why).toHaveTextContent(NOTHING_PARKED);
    await userEvent.click(press);
    await expect(document.body.querySelector('[data-slot="toast"]')).toBeNull();
  },
};
export const NothingParkedLight: Story = { ...NothingParked, ...light };

/** The parked read fails: its toast, and *Try again* where the section would be. */
export const ParkedReadFails: Story = {
  args: { ...parked, failedRead: 'parked' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'family-read-failed')).toHaveTextContent(F.TRY_AGAIN);
    await waitFor(() => expect(toastTitle()).toHaveTextContent(G.PARKED_FAILED));
  },
};
export const ParkedReadFailsLight: Story = { ...ParkedReadFails, ...light };

/** More parked than the head counts: *20+*, the first 50 listed. */
export const ManyParked: Story = {
  args: { summary: PARKED_SUMMARY, overview: MANY_PARKED_OVERVIEW, parked: MANY_PARKED },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-parked')).toHaveTextContent('20+');
    const detail = detailOf(canvasElement);
    await expect(all(detail, 'parked-row')).toHaveLength(50);
    await expect(slot(detail, 'parked-note')).toHaveTextContent(G.parkedMore(50));
  },
};
export const ManyParkedLight: Story = { ...ManyParked, ...light };

/** The overview fails: its toast, and the head's counts unknown, never zero. */
export const OverviewReadFails: Story = {
  args: { failedRead: 'overview' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-due')).toHaveTextContent(G.UNKNOWN);
    await waitFor(() => expect(toastTitle()).toHaveTextContent(G.OVERVIEW_FAILED));
  },
};

/** At a phone's 360: nothing sideways. */
export const Phone: Story = {
  args: { ...parked, className: 'h-[50rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(slot(canvasElement, 'machinery-family-page'));
  },
};
export const PhoneLight: Story = { ...Phone, ...light };
