import { FLAG_NOTE_MAX_CHARS } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { BOARD_NOON } from '@/test/boardNow';
import { expectControlsInside, must, phoneScreen } from '../../kit/storyKit';
import { Toaster } from '../../kit/toast';
import { FlagDialogView } from './FlagDialogView';
import type { SentFlag } from './SentFlags';

/**
 * Flagging something this reader has flagged before. It opens on what they sent, each with *Take it back*,
 * and *Say more* is the form. An email that went to staff can't be taken back, and it says so.
 */
const meta = {
  title: 'Skater/Panels/Flag dialog',
  component: FlagDialogView,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof FlagDialogView>;

export default meta;
type Story = StoryObj<typeof meta>;

const HOUR = 60 * 60_000;
const SENT: SentFlag[] = [
  {
    flagId: 'f1',
    reason: 'unsafe_false_report',
    note: 'I was at the Narrows an hour after this and there was open water from the bridge to the point.\n\nSomeone else has put a lead on the map there since.',
    sentAt: BOARD_NOON - 2 * HOUR,
    canTakeBack: true,
    emailedStaff: true,
  },
  {
    flagId: 'f2',
    reason: 'harassment',
    sentAt: BOARD_NOON - 5 * 60_000,
    canTakeBack: true,
    emailedStaff: false,
  },
];

function Flag({ already = SENT }: { already?: SentFlag[] }) {
  const [sent, setSent] = useState(already);
  return (
    <div className="p-(--space-5)">
      <FlagDialogView
        target="report"
        sent={sent}
        now={BOARD_NOON}
        onSubmit={async (reason, note) =>
          setSent((was) => [
            ...was,
            {
              flagId: `f${was.length + 1}`,
              reason,
              sentAt: BOARD_NOON,
              canTakeBack: true,
              emailedStaff: false,
              ...(note !== undefined ? { note } : {}),
            },
          ])
        }
        onTakeBack={async (id) => setSent((was) => was.filter((f) => f.flagId !== id))}
      />
      <Toaster placement="edge" />
    </div>
  );
}

/** The dialog, open and done fading. */
async function opened() {
  await userEvent.click(within(document.body).getByRole('button', { name: 'Flag' }));
  const dialog = await within(document.body).findByRole('dialog', { name: 'Flag this report' });
  await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
  return dialog;
}

const already = (size?: readonly [number, number]): Story => ({
  args: {} as never,
  ...(size ? { tags: ['!dev'] } : {}),
  render: () => <Flag />,
  play: async () => {
    if (size) await phoneScreen(...size);
    const dialog = await opened();
    const d = within(dialog);
    // The dialog has the focus, so the first Tab is the first thing in it.
    await waitFor(() => expect(dialog).toHaveFocus());
    const backs = d.getAllByRole('button', { name: /^Take it back/ });
    await expect(backs).toHaveLength(2);
    await expectControlsInside(dialog, dialog);
    await userEvent.tab();
    await expect(backs[0]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const said = await d.findByText(/^Taken back: Dangerously false/);
    await waitFor(() => expect(dialog).toHaveFocus());
    await expect(said).toHaveTextContent('can’t be undone');
    await expect(d.getAllByRole('listitem')).toHaveLength(1);

    await userEvent.click(d.getByRole('button', { name: 'Say more' }));
    await expect(dialog).toHaveFocus();
    await userEvent.click(d.getByRole('button', { name: 'See what you sent' }));
    await expect(must(d.getAllByRole('listitem')[0])).toHaveTextContent('Harassment');
  },
});

export const AlreadyFlagged: Story = already();
export const AlreadyFlaggedPhone: Story = already([390, 844]);
export const AlreadyFlaggedPhone320: Story = already([320, 568]);

/**
 * A flag the server says no to, with a phone's keyboard up (D673): the toast that says why is along the
 * top, and *Send* is there to be pressed again.
 */
export const RefusedOverAKeyboard: Story = {
  args: {} as never,
  tags: ['!dev'],
  render: () => (
    <div className="p-(--space-5)">
      <FlagDialogView
        target="report"
        onSubmit={async () => {
          throw new ConvexError('That’s a lot of flags for one day. Try again tomorrow.');
        }}
      />
      <Toaster placement="edge" />
    </div>
  ),
  play: async () => {
    await phoneScreen(390, 480);
    const d = within(await opened());
    await userEvent.click(d.getByRole('radio', { name: 'Spam' }));
    await userEvent.type(d.getByRole('textbox'), 'Same post three times.');
    const send = d.getByRole('button', { name: 'Send' });
    await userEvent.click(send);
    const toast = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="toast"]')),
    );
    await waitFor(() => expect(getComputedStyle(toast).opacity).toBe('1'));
    await waitFor(() => expect(send).not.toHaveAttribute('aria-busy', 'true'));
    await expect(toast.getBoundingClientRect().bottom).toBeLessThan(
      send.getBoundingClientRect().top,
    );
    await expect(send).toBeVisible();
    await expect(send.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
  },
};

const FULL = 'n'.repeat(FLAG_NOTE_MAX_CHARS);

/** Adding to a flag whose note is full: what to do is said where the box would be. */
export const NoRoomLeft: Story = {
  args: {} as never,
  render: () => <Flag already={[{ ...must(SENT[1]), note: FULL }]} />,
  play: async () => {
    const dialog = await opened();
    const d = within(dialog);
    await userEvent.click(d.getByRole('button', { name: 'Say more' }));
    await userEvent.click(d.getByRole('radio', { name: 'Harassment' }));
    await expect(d.getByText(/You can say the rest under another reason/)).toBeVisible();
    await expect(d.queryByRole('textbox')).toBeNull();
    await expectControlsInside(dialog, dialog);
  },
};

/** A person, flagged with the same form from beside their name: the reason for a photo isn't among them. */
export const APerson: Story = {
  args: {} as never,
  render: () => (
    <div className="p-(--space-5)">
      <FlagDialogView target="user" onSubmit={async () => {}} />
    </div>
  ),
  play: async () => {
    await userEvent.click(within(document.body).getByRole('button', { name: 'Flag' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'Flag this profile' });
    await expect(within(dialog).getAllByRole('radio')).toHaveLength(5);
    await expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  },
};

/**
 * Opened with the keyboard, the box has the focus and no reason does: the first one emails the staff, and
 * a space bar pressed again would have picked it.
 */
export const OpenedByKeyboard: Story = {
  args: {} as never,
  render: () => (
    <div className="p-(--space-5)">
      <FlagDialogView target="report" onSubmit={async () => {}} />
    </div>
  ),
  play: async () => {
    const body = within(document.body);
    for (const key of [' ', '{Enter}']) {
      body.getByRole('button', { name: 'Flag' }).focus();
      await userEvent.keyboard(key);
      const dialog = await body.findByRole('dialog', { name: 'Flag this report' });
      await waitFor(() => expect(dialog).toHaveFocus());
      await userEvent.keyboard(' ');
      await userEvent.keyboard('{Enter}');
      for (const reason of within(dialog).getAllByRole('radio')) {
        await expect(reason).not.toBeChecked();
      }
      await expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(body.getByRole('button', { name: 'Flag' })).toHaveFocus());
    }
  },
};
