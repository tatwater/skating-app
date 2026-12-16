import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { KeysProvider } from '@/lib/keys';
import { ReplyDock, type ReplyDockMode } from './reply-dock';
import { must } from './storyKit';

/** A reply docked under a thread (board 2.8): two modes, each with its own cap and foot. */
const MODES: ReplyDockMode<'reply' | 'note'>[] = [
  {
    id: 'reply',
    label: 'Reply by email',
    to: 'To Rob Tremblay',
    field: 'Your reply',
    foot: 'Sent from the support address.',
    send: 'Send reply',
    max: 40,
    tooLong: (n) => `${n - 40} characters over`,
  },
  {
    id: 'note',
    label: 'Note',
    to: 'Staff only',
    field: 'Your note',
    foot: 'Seen only by staff.',
    send: 'Add note',
    max: 20,
    tooLong: (n) => `${n - 20} characters over`,
  },
];

const onSend = fn();

/** The reply mode with standing lines under its field: the last sits right above Send. */
const WITH_NOTICES: ReplyDockMode<'reply' | 'note'>[] = MODES.map((m) =>
  m.id === 'reply'
    ? {
        ...m,
        notices: (
          <>
            <span data-story="standing">Email can’t prove who’s writing.</span>
            <span data-story="last">This looks like an automated sender</span>
          </>
        ),
      }
    : m,
);

function Dock({
  initial = '',
  notices = false,
  signed = false,
}: {
  initial?: string;
  notices?: boolean;
  signed?: boolean;
}) {
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [value, setValue] = useState(initial);
  const [signoff, setSignoff] = useState('Teagan');
  const base = notices ? WITH_NOTICES : MODES;
  // The reply closes with a sign-off the writer may edit; a note has none.
  const modes = signed
    ? base.map((m) =>
        m.id === 'reply'
          ? { ...m, signoff: { label: 'Signed', value: signoff, onChange: setSignoff, max: 60 } }
          : m,
      )
    : base;
  return (
    <KeysProvider>
      <ReplyDock
        className="max-w-[32rem]"
        modes={modes}
        mode={mode}
        onModeChange={setMode}
        modesLabel="Answer as"
        value={value}
        onValueChange={setValue}
        onSend={onSend}
        sending={false}
      />
    </KeysProvider>
  );
}

const meta = {
  title: 'Kit/ReplyDock',
  component: Dock,
  parameters: { fourUp: true },
} satisfies Meta<typeof Dock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourUp: Story = {
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      await waitFor(() => {
        const field = within(q).getByRole('textbox', { name: 'Your reply' });
        // The mode's cap, as the field's own.
        expect(field).toHaveAttribute('maxlength', '40');
        // Nothing to send: the button waits.
        expect(within(q).getByRole('button', { name: /Send reply/ })).toBeDisabled();
        // No standing lines unless the mode has some.
        expect(q.querySelector('[data-slot="reply-dock-notices"]')).toBeNull();
      });
    }
  },
};

/** A mode's standing lines sit between the field and the foot, the last right above Send; Send still sends. */
export const WithNotices: Story = {
  args: { notices: true, initial: 'Thanks for writing.' },
  play: async ({ canvasElement }) => {
    onSend.mockClear();
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const notices = await waitFor(() =>
      must(quad.querySelector<HTMLElement>('[data-slot="reply-dock-notices"]')),
    );
    const field = within(quad).getByRole('textbox', { name: 'Your reply' });
    const foot = must(quad.querySelector('[data-slot="reply-dock-foot"]'));
    await expect(
      field.compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect(
      notices.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect(notices.lastElementChild).toHaveTextContent('This looks like an automated sender');
    await userEvent.click(within(quad).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('Thanks for writing.'));
    // The note mode carries none.
    await userEvent.click(within(quad).getByRole('button', { name: 'Note' }));
    await waitFor(() => expect(quad.querySelector('[data-slot="reply-dock-notices"]')).toBeNull());
  },
};

/** A reply's sign-off: one line under the field, prefilled and the writer's to change; a note has none. */
export const Signed: Story = {
  args: { signed: true, initial: 'Thanks for writing.' },
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const signed = await within(quad).findByRole('textbox', { name: 'Signed' });
    await expect(signed).toHaveValue('Teagan');
    await userEvent.clear(signed);
    await userEvent.type(signed, 'Teagan and the Gli team');
    await expect(signed).toHaveValue('Teagan and the Gli team');
    await userEvent.click(within(quad).getByRole('button', { name: 'Note' }));
    await waitFor(() => expect(within(quad).queryByRole('textbox', { name: 'Signed' })).toBeNull());
  },
};

/** Words carried into a mode with a smaller cap are kept, the check says so, and the send waits. */
export const OverTheCap: Story = {
  args: { initial: 'Thirty characters of words, ok' },
  play: async ({ canvasElement }) => {
    onSend.mockClear();
    const [q] = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    const quad = must(q);
    await userEvent.click(within(quad).getByRole('button', { name: 'Note' }));
    const field = await within(quad).findByRole('textbox', { name: 'Your note' });
    await expect(field).toHaveValue('Thirty characters of words, ok');
    await waitFor(() => {
      expect(quad.querySelector('[data-slot="reply-dock-check"]')).toHaveTextContent(
        '10 characters over',
      );
      expect(within(quad).getByRole('button', { name: /Add note/ })).toBeDisabled();
      expect(onSend).not.toHaveBeenCalled();
    });
  },
};
