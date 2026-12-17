import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import * as F from '../family/familyWords';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import { ListsBoard } from './listsBoard';
import {
  at,
  BUSY_SUMMARY,
  DRIFT_SUMMARY,
  DRIFT_TODAY,
  drainStrip,
  FAILED_SUMMARY,
  HEAD_BUSY,
  HEAD_CAPPED,
  HEAD_DRIFT,
  HEAD_PARKED,
  NOT_RECORDED_SUMMARY,
  PARKED_MANY,
  PARKED_SHORT,
  PARKED_SUMMARY,
  PARKED_THREE,
  RETRYING_SUMMARY,
  UNRECORDED_DAYS,
} from './listsFixtures';
import * as L from './listsWords';

/**
 * Machinery › Lists (board 6.12) in the console's frame at the board's size (1440 × 1590), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): the drain quiet with this morning's
 * burst (the board's default), *busy* after a coverage replacement, three bodies *parked*, the
 * Corpus tasks *drift* after a run that fixed three, the *season* turn idle until July; and the
 * States board's strips (not recorded, a sparse cron, failed three times, the Inbox drift retrying,
 * twenty parked, the parked read failing). In both modes, and at a phone's 360.
 */
const meta = {
  title: 'Admin/Machinery/Lists',
  component: ListsBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ListsBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const detailOf = (root: ParentNode) => slot(root, 'family-detail');
const pageOf = (root: ParentNode) => slot(root, 'machinery-family-page');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;
const drain = { initialJob: 'drain the bodies library queue' } as const;

/** Nothing on the page says or implies anything about the ice, and no dollar. */
async function noIceNoDollars(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
}

/** Every bar on the page: schedule only, no button. */
async function scheduleOnly(detail: HTMLElement) {
  const bar = slot(detail, 'family-actions');
  await expect(slot(bar, 'schedule-only')).toHaveTextContent(new RegExp(`^${SCHEDULE_ONLY} · `));
  await expect(within(bar).queryByRole('button')).toBeNull();
}

/** 6.12: the drain quiet, this morning's burst in its last six hours; the head's five numbers. */
export const Default: Story = {
  args: drain,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Lists');
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('5 crons · on Convex');
    const head = slot(canvasElement, 'lists-head');
    await expect(slot(head, 'head-queue')).toHaveTextContent(/0\s?bodies/);
    await expect(slot(head, 'head-queue')).toHaveTextContent('Drains 10 a minute');
    await expect(slot(head, 'head-drift')).toHaveTextContent('3½ days');
    await expect(slot(head, 'head-found')).toHaveTextContent(
      '1 Inbox item · 0 Corpus tasks · 0 library',
    );
    await expect(slot(head, 'head-lap')).toHaveTextContent('5 of 13');
    // The list: Jobs, Work done, the three groups in the board's words.
    await expect(within(canvasElement).getAllByRole('listbox')).toHaveLength(1);
    await expect(all(canvasElement, 'middle-list-section-label').map((h) => h.textContent)).toEqual(
      ['Bodies library', 'Inbox', 'Corpus tasks'],
    );
    await expect(canvasElement).toHaveTextContent('Work done · last 7 UTC days');
    await expect(canvasElement).toHaveTextContent('nothing queued · quiet ticks recorded hourly');
    await expect(canvasElement).toHaveTextContent(L.IDLE_UNTIL_JULY);
    await expect(canvasElement).toHaveTextContent('none found this week');
    // The detail: Waiting, Last busy, the strip, what queues a body; schedule only.
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'drain the bodies library queue');
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent('Nothing queued');
    await expect(slot(detail, 'stat-lastBusy')).toHaveTextContent('11:44');
    await expect(slot(detail, 'lists-strip')).toBeVisible();
    await expect(all(detail, 'cron-tick').length).toBeGreaterThan(0);
    await expect(slot(detail, 'cron-tick-legend')).toBeVisible();
    await expect(slot(detail, 'lists-queues')).toHaveTextContent('A corpus load');
    await expect(detail.querySelector('[data-slot="family-parked"]')).toBeNull();
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      `${SCHEDULE_ONLY} · It drains ten a minute on its own.`,
    );
    await scheduleOnly(detail);
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const DefaultLight: Story = { ...Default, ...light };

/** Busy: a coverage replacement queued 312; the drain's progress, its pace, the queue's minutes. */
export const Busy: Story = {
  args: {
    ...drain,
    summary: BUSY_SUMMARY,
    head: HEAD_BUSY,
    busyRuns: true,
    strip: drainStrip([at(11, 42), at(11, 43), at(11, 44), at(14, 9), at(14, 10), at(14, 11)]),
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-queue')).toHaveTextContent('About 29 minutes left');
    await expect(canvasElement).toHaveTextContent('282 waiting');
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'lists-progress')).toHaveTextContent('30 of 312 refreshed');
    await expect(slot(detail, 'stat-pace')).toHaveTextContent('About 29 minutes left');
    await expect(slot(detail, 'stat-failed')).toHaveTextContent('None this drain');
    await expect(detail.querySelector('[data-slot="stat-lastBusy"]')).toBeNull();
    await scheduleOnly(detail);
    await noIceNoDollars(canvasElement);
  },
};
export const BusyLight: Story = { ...Busy, ...light };

/** Parked: three bodies out of tries; the daily retry, Open in Body, the bar names the retry. */
export const Parked: Story = {
  args: { ...drain, summary: PARKED_SUMMARY, head: HEAD_PARKED, parked: PARKED_THREE },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-parked')).toHaveTextContent(/3\s?bodies/);
    await expect(slot(canvasElement, 'family-counts')).toBeVisible();
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-parked')).toHaveTextContent('Out of tries since');
    await expect(slot(detail, 'stat-dailyRetry')).toHaveTextContent(/Next .*05:50/);
    const parked = slot(detail, 'family-parked');
    await expect(all(parked, 'parked-row')).toHaveLength(3);
    await expect(parked).toHaveTextContent('Lake Champlain');
    await expect(parked).toHaveTextContent(L.NOT_LISTED_YET);
    await expect(parked).toHaveTextContent(L.EARLIER);
    await expect(all(parked, 'open-in-body')).toHaveLength(3);
    await expect(slot(parked, 'parked-note')).toHaveTextContent('daily retry');
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      'Parked bodies are tried again daily at 05:50, with the other parked work.',
    );
    await expect(within(slot(detail, 'family-actions')).queryByRole('button')).toBeNull();
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const ParkedLight: Story = { ...Parked, ...light };

/** Drift: the Corpus tasks repair fixed three; what was out of step, Corpus →. */
export const Drift: Story = {
  args: {
    initialJob: 'repair corpus tasks drift',
    summary: DRIFT_SUMMARY,
    head: HEAD_DRIFT,
    today: DRIFT_TODAY,
    busyRuns: true,
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-found')).toHaveTextContent(/4\s?rows/);
    await expect(slot(canvasElement, 'head-found')).toHaveTextContent(
      '3 Corpus tasks · 1 Inbox item · 0 library',
    );
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lap')).toHaveTextContent('5 of 13');
    const sec = slot(detail, 'lists-out-of-step');
    await expect(all(sec, 'drift-row')).toHaveLength(5);
    await expect(slot(sec, 'corpus-link')).toHaveTextContent(L.CORPUS_LINK);
    await expect(sec).toHaveTextContent(L.OUT_OF_STEP_NOTE);
    await scheduleOnly(detail);
    await noIceNoDollars(canvasElement);
  },
};
export const DriftLight: Story = { ...Drift, ...light };

/** The season turn: idle until July, its note, the next turn a named UTC day. */
export const Season: Story = {
  args: { initialJob: 'turn the bodies library season' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-nextTurn')).toHaveTextContent('Thu 1 July');
    await expect(slot(detail, 'lists-season-note')).toHaveTextContent(
      'Any other hour it reads nothing.',
    );
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      'Outside early July it reads nothing.',
    );
    await scheduleOnly(detail);
    await noIceNoDollars(canvasElement);
  },
};
export const SeasonLight: Story = { ...Season, ...light };

// ── States ─────────────────────────────────────────────────────────────────────────────────────

/** Not recorded yet: the drain before its first recorded tick. */
export const NotRecorded: Story = {
  args: { ...drain, summary: NOT_RECORDED_SUMMARY },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'family-nothing-yet')).toBeVisible();
    await scheduleOnly(detailOf(canvasElement));
  },
};
export const NotRecordedLight: Story = { ...NotRecorded, ...light };

/** A job that ticks every minute or two: its quiet ticks kept hourly, its strip says so. */
export const Sparse: Story = {
  args: { initialJob: 'repair bodies library drift' },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('option', { name: /Repair Bodies library drift/i }),
    ).toHaveTextContent('quiet ticks recorded hourly');
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lap')).toHaveTextContent('3½ days');
    await scheduleOnly(detail);
  },
};

/** Failed three times in a row: the tick itself threw; red, nothing drains. */
export const FailedThreeTimes: Story = {
  args: { ...drain, summary: FAILED_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(/failed 3 times/i);
    await scheduleOnly(detail);
  },
};
export const FailedThreeTimesLight: Story = { ...FailedThreeTimes, ...light };

/** The Inbox drift retrying: amber, never parked; it tries again next lap. */
export const InboxRetrying: Story = {
  args: { initialJob: 'repair inbox items drift', summary: RETRYING_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    const failing = slot(detail, 'stat-failing');
    await expect(failing).toHaveTextContent('Tries again next lap');
    await expect(failing.querySelector('[data-tone="warn"]')).not.toBeNull();
    await expect(slot(canvasElement, 'family-retrying')).toBeVisible();
    await expect(canvasElement.querySelector('[data-slot="family-needs-hand"]')).toBeNull();
    await scheduleOnly(detail);
  },
};
export const InboxRetryingLight: Story = { ...InboxRetrying, ...light };

/** More than twenty parked: the count stops at 20+, the table lists twenty. */
export const ParkedAtScale: Story = {
  args: {
    ...drain,
    summary: PARKED_SUMMARY,
    head: { ...HEAD_PARKED, queue: { ...HEAD_PARKED.queue, parked: { count: 20, capped: true } } },
    parked: PARKED_MANY,
  },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-parked')).toHaveTextContent('20+');
    await expect(all(slot(detail, 'family-parked'), 'parked-row')).toHaveLength(20);
  },
};

/** Fewer named than parked: the table says it lists the first ones. */
export const ParkedShorterThanCount: Story = {
  args: { ...drain, summary: PARKED_SUMMARY, head: HEAD_PARKED, parked: PARKED_SHORT },
  play: async ({ canvasElement }) => {
    const parked = slot(detailOf(canvasElement), 'family-parked');
    await expect(all(parked, 'parked-row')).toHaveLength(3);
    await expect(slot(parked, 'parked-note')).toHaveTextContent(L.parkedFirst(3));
    await expect(slot(parked, 'parked-note')).toHaveTextContent('daily retry');
    await noIceNoDollars(canvasElement);
  },
};

/** The parked read fails: a toast, and Try again where the section would be. */
export const ParkedReadFails: Story = {
  args: { ...drain, summary: PARKED_SUMMARY, head: HEAD_PARKED, failedRead: 'parked' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        L.PARKED_FAILED,
      ),
    );
    const failed = slot(detailOf(canvasElement), 'family-read-failed');
    await expect(failed).toHaveTextContent(L.STAT_PARKED);
    await expect(within(failed).getByRole('button', { name: F.TRY_AGAIN })).toBeVisible();
    await expect(canvasElement).not.toHaveTextContent(L.PARKED_FAILED);
  },
};
export const ParkedReadFailsLight: Story = { ...ParkedReadFails, ...light };

/** The head read fails: a toast; its numbers read —, never zero. */
export const HeadReadFails: Story = {
  args: { ...drain, failedRead: 'head' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        L.HEAD_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'head-queue')).toHaveTextContent('—');
    await expect(detailOf(canvasElement).querySelector('[data-slot="stat-waiting"]')).toBeNull();
  },
};

/** Past every read's cap: *500+*, never a made-up exact figure. */
export const Capped: Story = {
  args: { ...drain, head: HEAD_CAPPED },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-queue')).toHaveTextContent('500+');
    await expect(canvasElement).toHaveTextContent('500+ waiting');
  },
};

/** The first days after the day counter began: *Drift found* a floor, never a quiet zero. */
export const DaysNotKeptYet: Story = {
  args: { ...drain, days: UNRECORDED_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-found')).toHaveTextContent(/at least/i);
  },
};

/** A phone: the head and the jobs, then a job chosen takes the page. */
export const Phone: Story = {
  args: { ...phone, summary: PARKED_SUMMARY, head: HEAD_PARKED, parked: PARKED_THREE },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(
      within(canvasElement).getByRole('option', { name: /Drain the Bodies library queue/i }),
    );
    await within(canvasElement).findByRole('button', { name: F.BACK_TO_LIST });
    await expect(slot(detailOf(canvasElement), 'schedule-only')).toBeVisible();
    await expect(slot(detailOf(canvasElement), 'family-parked')).toBeVisible();
    await expect(slot(detailOf(canvasElement), 'cron-tick-legend')).not.toBeVisible();
    // The parked table's six columns scroll their own row sideways on a phone, by design.
    await expectNoSidewaysScroll(pageOf(canvasElement), { except: ['lists-parked-scroll'] });
  },
};
export const PhoneLight: Story = { ...Phone, ...light };
