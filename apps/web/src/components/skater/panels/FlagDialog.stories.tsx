import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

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
    sentAt: Date.now() - 2 * HOUR,
    canTakeBack: true,
    emailedStaff: true,
  },
  {
    flagId: 'f2',
    reason: 'harassment',
    sentAt: Date.now() - 5 * 60_000,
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
        onSubmit={async (reason, note) =>
          setSent((was) => [
            ...was,
            {
              flagId: `f${was.length + 1}`,
              reason,
              sentAt: Date.now(),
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
