import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { StaffBoard } from './staffBoard';
import {
  IMAGERY,
  NOBODY,
  SEASON_IMAGERY,
  SMUGGLED_ADDRESS,
  SMUGGLED_NAME,
  STAFF_MAIL,
  STAFF_MAIL_EMPTY,
  STAFF_MAIL_MORE,
  STAFF_MAIL_PENDING,
  STAFF_MAIL_SMUGGLED,
  SUPPORT,
  TEST_NOTHING,
} from './staffFixtures';
import * as W from './staffWords';

/**
 * Machinery › Notifications, *To staff* (board 6.6 | Staff): the list and the detail at the size the
 * page gives them on the 1440 × 900 board (1140 × 672), on the cron pieces' clock (14:12 on Wed 14
 * Oct 2026, New York) — every kind, a test pending and done, nobody configured, an empty month, more
 * than the list, a read failure; in both modes, and at a phone's 360. Counts and kinds only: no name,
 * address, subject or body anywhere. Render one beside its board to compare.
 */
const meta = {
  title: 'Admin/Machinery/Notifications/To staff',
  component: StaffBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof StaffBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;
const listOf = (root: HTMLElement) => within(root).getByRole('listbox');

/** Nothing on the tab says or implies anything about the ice, no dollar, no person. */
async function plain(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go)\b/i);
  await expect(root).not.toHaveTextContent('@');
}

/** Every kind, the newest (a test, done) open. */
export const EveryKind: Story = {
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    const rows = within(listOf(board)).getAllByRole('option');
    await expect(rows).toHaveLength(STAFF_MAIL.mail.length);
    await expect(rows[0]).toHaveAttribute('aria-selected', 'true');
    await expect(slot(board, 'staff-detail-title')).toHaveTextContent('Test send');
    await expect(slot(board, 'stat-push')).toHaveTextContent(/2\s*phones/);
    await expect(slot(board, 'staff-detail-badge')).toHaveTextContent('Sent');
    // The two columns side by side at the board's size, the list the token's width.
    await expect(board.querySelector('[data-narrow]')).toBeNull();
    const list = must(board.querySelector<HTMLElement>('[data-pane="middle"]'));
    await expect(Math.round(list.getBoundingClientRect().width)).toBe(360);
    await plain(board);
    await expectNoSidewaysScroll(board);
  },
};

export const EveryKindLight: Story = { ...light, play: EveryKind.play };

/** A broadcast one admin's address missed: amber, never red. */
export const OneMissed: Story = {
  args: { initial: SEASON_IMAGERY.id },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(slot(board, 'staff-detail-title')).toHaveTextContent(
      'Season watch · Time to start imagery',
    );
    const badge = slot(board, 'staff-detail-badge');
    await expect(badge).toHaveTextContent('Sent · 2 of 3');
    await expect(badge).toHaveAttribute('data-tone', 'warn');
    await expect(slot(board, 'stat-people')).toHaveTextContent('Admins and moderators');
    // *Time to start imagery* asks for Start imagery: it points where its own button does.
    await userEvent.click(slot(board, 'staff-link'));
    await expect(board).toHaveAttribute('data-linked', '/admin/machinery/imagery');
  },
};

export const OneMissedLight: Story = { ...light, args: OneMissed.args, play: OneMissed.play };

/** An alert about an Inbox item: its link opens the item. */
export const SupportTicket: Story = {
  args: { initial: SUPPORT.id },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(slot(board, 'staff-detail-audience')).toHaveTextContent(
      'Every active staff member',
    );
    await userEvent.click(slot(board, 'staff-link'));
    await expect(board).toHaveAttribute('data-linked', '/admin/inbox');
  },
};

/** A test just pressed: still sending. */
export const TestPending: Story = {
  args: { read: STAFF_MAIL_PENDING },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(slot(board, 'staff-detail-badge')).toHaveTextContent(W.BADGE_SENDING);
    await expect(slot(board, 'staff-test-note')).toHaveTextContent(W.SENDING_NOTE);
    const first = within(listOf(board)).getAllByRole('option')[0];
    await expect(first).toHaveTextContent(W.STILL_SENDING);
  },
};

export const TestPendingLight: Story = { ...light, args: TestPending.args, play: TestPending.play };

/** A test done with nothing accepted (or stopped partway): plain, never an error. */
export const TestNothingAccepted: Story = {
  args: { initial: TEST_NOTHING.id },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(slot(board, 'staff-detail-badge')).toHaveTextContent(W.BADGE_NOTHING);
    await expect(slot(board, 'staff-detail-badge')).toHaveAttribute('data-tone', 'dim');
    await expect(slot(board, 'staff-test-note')).toHaveTextContent(W.NOTHING_NOTE);
    await expect(board).not.toHaveTextContent(/fail|error/i);
  },
};

/** An alert sent while no alert address was set. */
export const NobodyConfigured: Story = {
  args: { initial: NOBODY.id },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(slot(board, 'staff-detail-badge')).toHaveTextContent(W.BADGE_NOBODY);
    await expect(slot(board, 'stat-people')).toHaveTextContent(W.NOBODY);
  },
};

export const NobodyConfiguredLight: Story = {
  ...light,
  args: NobodyConfigured.args,
  play: NobodyConfigured.play,
};

/** A quiet month. */
export const EmptyMonth: Story = {
  args: { read: STAFF_MAIL_EMPTY },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(listOf(board)).toHaveTextContent(W.EMPTY);
    await expect(slot(board, 'staff-none')).toHaveTextContent(W.NOTHING_OPEN);
  },
};

export const EmptyMonthLight: Story = { ...light, args: EmptyMonth.args, play: EmptyMonth.play };

/** The window held more than the list. */
export const MoreThanListed: Story = {
  args: { read: STAFF_MAIL_MORE },
  play: async ({ canvasElement }) => {
    await expect(listOf(slot(canvasElement, 'staff-board'))).toHaveTextContent(
      W.moreThanListed(STAFF_MAIL.mail.length),
    );
  },
};

/** The read failed: its toast (with Try again), and no list that claims nothing went out. */
export const ReadFailure: Story = {
  args: { status: 'failed' },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await expect(board.querySelector('[role="listbox"]')).toBeNull();
    await expect(board).not.toHaveTextContent(W.EMPTY);
    await expect(board).not.toHaveTextContent(W.READ_FAILED);
    // The toast itself (a screen reader's announcement repeats its words elsewhere).
    const title = () =>
      canvasElement.ownerDocument.body.querySelector<HTMLElement>('[data-slot="toast-title"]');
    await waitFor(() => expect(title()).toHaveTextContent(W.READ_FAILED));
    const toast = must(title()?.closest<HTMLElement>('[data-slot="toast"]'));
    await expect(slot(toast, 'toast-action')).toHaveTextContent('Try again');
  },
};

export const ReadFailureLight: Story = { ...light, args: ReadFailure.args, play: ReadFailure.play };

/** A name and an address smuggled into references: neither is drawn, in any row or detail. */
export const NothingPersonal: Story = {
  args: { read: STAFF_MAIL_SMUGGLED },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    const rows = within(listOf(board)).getAllByRole('option');
    for (const row of rows) {
      await userEvent.click(row);
      await expect(board).not.toHaveTextContent(SMUGGLED_NAME);
      await expect(board).not.toHaveTextContent(SMUGGLED_ADDRESS);
      await plain(board);
    }
  },
};

/** A phone: the list alone, a row takes the pane, Back returns. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await waitFor(() => expect(board.querySelector('[data-narrow]')).not.toBeNull());
    const detail = must(board.querySelector<HTMLElement>('[data-pane="detail"]'));
    await expect(detail).not.toBeVisible();
    await userEvent.click(
      within(listOf(board)).getByRole('option', { name: /Imagery needs a look/ }),
    );
    await waitFor(() => expect(detail).toBeVisible());
    await expect(slot(board, 'staff-detail-title')).toHaveTextContent('Imagery needs a look');
    await expect(slot(board, 'staff-detail')).toHaveAttribute('data-kind', IMAGERY.kind);
    await expectNoSidewaysScroll(board);
    await userEvent.click(slot(board, 'staff-back'));
    await waitFor(() => expect(listOf(board)).toBeVisible());
    await expect(detail).not.toBeVisible();
  },
};

export const PhoneLight: Story = { ...light, args: Phone.args, play: Phone.play };

/** A phone: the browser's Back to a URL without `mail` closes the record, back to the list. */
export const PhoneBrowserBack: Story = {
  args: { ...phone, browserBack: true },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await waitFor(() => expect(board.querySelector('[data-narrow]')).not.toBeNull());
    const detail = must(board.querySelector<HTMLElement>('[data-pane="detail"]'));
    await userEvent.click(
      within(listOf(board)).getByRole('option', { name: /Imagery needs a look/ }),
    );
    await waitFor(() => expect(detail).toBeVisible());
    await userEvent.click(slot(canvasElement, 'browser-back'));
    await waitFor(() => expect(listOf(board)).toBeVisible());
    await expect(detail).not.toBeVisible();
  },
};

/** A phone opened on a record (the page's *Send a test* opens To staff on its test). */
export const PhoneOnARecord: Story = {
  args: { ...phone, read: STAFF_MAIL_PENDING, initial: STAFF_MAIL_PENDING.mail[0]?.id ?? '' },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'staff-board');
    await waitFor(() => expect(slot(board, 'staff-detail')).toBeVisible());
    await expect(slot(board, 'staff-detail-badge')).toHaveTextContent(W.BADGE_SENDING);
    await expectNoSidewaysScroll(board);
  },
};
