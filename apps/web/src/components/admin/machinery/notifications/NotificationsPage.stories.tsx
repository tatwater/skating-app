import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { NotificationsBoard } from './notificationsBoard';
import {
  DAYS_NEW,
  DIGEST_TICK,
  PARKED_SUMMARY,
  QUEUE_BEHIND,
  TODAY_EMPTY,
  UNREPORTED_TICK,
} from './notificationsFixtures';
import * as N from './notificationsWords';
import * as W from './staff/staffWords';

/**
 * Machinery › Notifications (board 6.6) in the console's frame at the board's size (1440 × 1400), on
 * the cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): last night's digest followed through
 * its receipts (the board's default), a tick still waiting on its receipts, one whose receipt check
 * never reported back (amber on an OK run), a quiet day, a flush behind, a read failure's toast, the
 * runs drawer; in both modes, and at a phone's 360. Counts and kinds only: no name on any story.
 */
const meta = {
  title: 'Admin/Machinery/Notifications',
  component: NotificationsBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof NotificationsBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const pageOf = (root: ParentNode) => slot(root, 'notifications-page');
const detailOf = (root: ParentNode) => slot(root, 'tick-detail');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;

/** Nothing about the ice, no dollar, and no person (the fixtures name none: N2). */
async function plainPage(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
  await expect(root).not.toHaveTextContent(/\bread\b at|\bread since\b|live phones|take email/i);
}

/** 6.6: last night's digest, end to end; the head's five tiles; the three cards. */
export const Digest: Story = {
  args: { initialRun: DIGEST_TICK.id },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent(N.TITLE);
    await expect(slot(canvasElement, 'notifications-kicker')).toHaveTextContent(N.KICKER);
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EDT');
    await expect(slot(canvasElement, 'tile-push')).toHaveTextContent('Push · today, UTC');
    await expect(slot(canvasElement, 'tile-queue')).toHaveTextContent(/4\s*rows/);
    await expect(slot(canvasElement, 'tile-queue')).toHaveTextContent(
      '1 settling · 3 wait for 8 pm',
    );
    await expect(slot(canvasElement, 'tile-inboxes')).toHaveTextContent(
      '1 dropped at the re-check · 0 expired',
    );
    await expect(slot(canvasElement, 'tile-push')).toHaveTextContent(/7\s*of 7 tickets ok/);
    await expect(slot(canvasElement, 'tile-parked')).toHaveTextContent(N.PROMPTS_RETRIED_ON);
    await expect(all(canvasElement, 'cron-card').map((c) => c.dataset.job)).toEqual([
      'flush notification queue',
      'retry parked notifications',
      'prompt unreported skates',
      'invite watch skates',
    ]);
    await expect(slot(canvasElement, 'cron-strip')).not.toHaveTextContent(/receipts/i);
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-title')).toHaveTextContent('Digest, helpful, comment');
    await expect(slot(detail, 'detail-badge')).toHaveTextContent('Written · 1 phone retired');
    await expect(slot(detail, 'plate-email')).toHaveTextContent(
      '1 skipped: no address or unsubscribe link on file',
    );
    await expect(all(detail, 'kind-row').map((r) => r.dataset.type)).toEqual([
      'nearby_report_digest',
      'report_rated',
      'report_commented',
    ]);
    await plainPage(canvasElement);
  },
};
export const DigestLight: Story = { ...Digest, ...light };

/** The newest tick still owes its receipts: *Waiting on receipts*, due by its clock; never cut off. */
export const WaitingOnReceipts: Story = {
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-badge')).toHaveTextContent('Written · Waiting on receipts');
    await expect(slot(detail, 'detail-badge')).not.toHaveTextContent(/cut off/i);
    await expect(slot(detail, 'plate-receipts')).toHaveTextContent('Receipts due by 14:51');
  },
};
export const WaitingOnReceiptsLight: Story = { ...WaitingOnReceipts, ...light };

/** A receipt check never reported back: an amber count on an OK tick, never red. */
export const NeverReportedBack: Story = {
  args: { initialRun: UNREPORTED_TICK.id },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    const badge = slot(detail, 'detail-badge');
    await expect(badge).toHaveTextContent('Written · 1 never reported back');
    await expect(badge).toHaveAttribute('data-tone', 'warn');
    await expect(slot(detail, 'plate-unreported')).toHaveAttribute('data-tone', 'warn');
    await expect(detail.querySelector('[data-tone="bad"]')).toBeNull();
    const row = within(canvasElement).getByRole('option', { name: /New report on a favorite/ });
    await expect(slot(row, 'tick-amber')).toHaveTextContent('1 never reported back');
  },
};
export const NeverReportedBackLight: Story = { ...NeverReportedBack, ...light };

/** A quiet day: nothing counted yet today (zeros, not a failure), no ticks kept, a new counter. */
export const QuietDay: Story = {
  args: { ticks: [], today: TODAY_EMPTY, days: DAYS_NEW },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'tile-inboxes')).toHaveTextContent(N.NOTHING_YET_TODAY);
    await expect(slot(canvasElement, 'tile-inboxes')).toHaveTextContent(/Last 30 days · at least/);
    await expect(slot(canvasElement, 'no-ticks-hint')).toHaveTextContent(N.NO_TICKS_HINT);
    await expect(slot(canvasElement, 'no-tick')).toHaveTextContent(N.NO_TICKS);
  },
};
export const QuietDayLight: Story = { ...QuietDay, ...light };

/** The flush behind: due rows in amber, the queue past its cap, parked rows. */
export const FlushBehind: Story = {
  args: { queue: QUEUE_BEHIND, summary: PARKED_SUMMARY },
  play: async ({ canvasElement }) => {
    const tile = slot(canvasElement, 'tile-queue');
    await expect(tile).toHaveTextContent('100+');
    await expect(within(tile).getByText(N.dueBehind(96))).toHaveClass('text-warn');
    await expect(slot(canvasElement, 'tile-parked')).toHaveTextContent('1 skate prompt');
  },
};
export const FlushBehindLight: Story = { ...FlushBehind, ...light };

/** The queue read failed: a toast with *Try again*; its tiles a dash, never a zero, never inline. */
export const ReadFailure: Story = {
  args: { failed: 'queue' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        N.QUEUE_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'tile-queue')).toHaveTextContent(N.UNKNOWN);
    await expect(canvasElement).not.toHaveTextContent(N.QUEUE_FAILED);
  },
};
export const ReadFailureLight: Story = { ...ReadFailure, ...light };

/** 6.6 | Runs: the strip's *Runs* opens the drawer on the flush; its tabs are Flush · Retry · Prompt. */
export const Runs: Story = {
  args: { drawer: 'flush notification queue' },
  play: async () => {
    const drawer = await waitFor(() =>
      must(document.body.querySelector<HTMLElement>('[role="dialog"]')),
    );
    await expect(drawer).toHaveTextContent('Notifications runs');
    await expect(drawer).not.toHaveTextContent(/Receipts/);
    await expect(slot(drawer, 'drawer-schedule-only')).toHaveTextContent(
      N.SCHEDULE_ONLY_REASON['flush notification queue'],
    );
  },
};
export const RunsLight: Story = { ...Runs, ...light };

/** A phone: the ticks alone, then a tick chosen takes the page; nothing sideways. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(
      within(canvasElement).getByRole('option', { name: /Digest, helpful, comment/ }),
    );
    await within(canvasElement).findByRole('button', { name: N.BACK_TO_LIST });
    await expect(slot(detailOf(canvasElement), 'tick-flow')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** 6.6 | Staff: *To staff* under the page's head and tabs, the press floating at its foot. */
export const Staff: Story = {
  args: { initialTab: 'staff' },
  play: async ({ canvasElement }) => {
    const page = pageOf(canvasElement);
    await expect(page).toHaveAttribute('data-tab', 'staff');
    // The tabs carry no count.
    await expect(slot(canvasElement, 'tab-staff')).toHaveTextContent(
      new RegExp(`^${N.TAB_STAFF}$`),
    );
    await expect(slot(canvasElement, 'staff-mail')).toBeVisible();
    await expect(slot(canvasElement, 'send-test-bar')).toBeVisible();
    await plainPage(canvasElement);
  },
};
export const StaffLight: Story = { ...Staff, ...light };

/** The press lands: its receipt, and the page opens *To staff* on the test's record. */
export const SendATest: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: W.SEND_TEST }));
    await waitFor(() => expect(pageOf(canvasElement)).toHaveAttribute('data-tab', 'staff'));
    await waitFor(() =>
      expect(slot(canvasElement, 'staff-detail-badge')).toHaveTextContent(W.BADGE_SENDING),
    );
  },
};

/** A viewer without `machinery.notifications` (a moderator): no press on either tab. */
export const NoPress: Story = {
  args: { canNotify: false, initialTab: 'staff' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'staff-mail')).toBeVisible();
    await expect(canvasElement.querySelector('[data-slot="send-test-bar"]')).toBeNull();
  },
};

/** *To staff* on a phone: the list, a record chosen takes the page; nothing sideways. */
export const StaffPhone: Story = {
  args: { ...phone, initialTab: 'staff' },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const StaffPhoneLight: Story = { ...StaffPhone, ...light };
