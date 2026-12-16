import { SUPPORT_STAFF_REFUSAL_MESSAGES } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must } from '@/components/kit/storyKit';
import { Toaster } from '@/components/kit/toast';
import { type StoryErase, StoryTicketInspector, type StoryWrite } from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import { RESOLVED_ERASABLE, SAM_ERASABLE, SAM_MODERATOR } from './ticketFixtures';
import type { TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * **An admin's Erase** — *Erase this conversation* at the side's foot, behind the kit's confirm:
 * its title says how many conversations go (one, or every one from the address, a floor said as
 * one), its action waits for that count, arms on the first press and erases on the second, and a
 * toast says how many went. Refused, a toast in the server's words; a moderator sees none of it.
 *
 * Every read waits for the state to settle (`waitFor`); nothing is read from a node held across an
 * await.
 */
const onWrite = fn(async (_write: StoryWrite) => true);

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Erase',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  beforeEach: () => {
    forgetTicketDrafts();
    onWrite.mockReset();
    onWrite.mockImplementation(async () => true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (q: ParentNode, name: string) => q.querySelector<HTMLElement>(`[data-slot="${name}"]`);

/** One inspector, its toasts docked inside it. */
function Frame({ item, erase }: { item: TicketItem; erase?: StoryErase }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setBox} className="relative" style={{ width: 788 }}>
      <StoryTicketInspector item={item} onWrite={onWrite} {...(erase !== undefined && { erase })} />
      {box !== null && <Toaster contained container={box} />}
    </div>
  );
}

/** Opens the confirm and hands it back once it is drawn. */
async function openConfirm(canvasElement: HTMLElement) {
  await userEvent.click(must(slot(canvasElement, 'ticket-erase')));
  return waitFor(() => must(slot(document.body, 'ticket-erase-confirm')));
}

/** Presses the action twice: the first arms it, the second erases. */
async function pressTwice(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('button', { name: /^Erase/ }));
  await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
  await expect(onWrite).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole('button', { name: /^Erase/ }));
}

/** One conversation: asked for good, armed, erased, and said in a toast. */
export const EraseOne: Story = {
  render: () => <Frame item={SAM_ERASABLE} />,
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(
        within(dialog).getByRole('heading', { name: 'Erase this conversation for good?' }),
      ).toBeVisible();
      expect(dialog).toHaveTextContent(
        'Every message on it goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.',
      );
      // A confirmed sender, or an app ticket: no line about who sent it.
      expect(slot(dialog, 'ticket-erase-unconfirmed')).toBeNull();
    });
    await pressTwice(dialog);
    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith({ act: 'erase' });
      expect(slot(document.body, 'ticket-erase-confirm')).toBeNull();
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('Conversation erased.');
    });
  },
};

/** Every conversation from the address: the title says how many, and so does the toast. */
export const EraseAddress: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: { conversations: 3, capped: false, senderUnconfirmed: false },
        erase: async () => ({ conversations: 3, capped: false }),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(
        within(dialog).getByRole('heading', {
          name: 'Erase all 3 conversations from this address for good?',
        }),
      ).toBeVisible();
      // The body follows the title's plural.
      expect(dialog).toHaveTextContent(
        'Every message on them goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.',
      );
    });
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('3 conversations erased.'),
    );
  },
};

/** An email whose sender couldn't be confirmed: that conversation alone, and the confirm says why. */
export const EraseUnconfirmedSender: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: { conversations: 1, capped: false, senderUnconfirmed: true },
        erase: async () => ({ conversations: 1, capped: false }),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(
        within(dialog).getByRole('heading', { name: 'Erase this conversation for good?' }),
      ).toBeVisible();
      expect(must(slot(dialog, 'ticket-erase-unconfirmed'))).toHaveTextContent(
        'We couldn’t confirm who sent this, so only this conversation goes.',
      );
    });
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('Conversation erased.'),
    );
  },
};

/** A count that stopped at its bound is said as a floor, never a total. */
export const EraseCapped: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: { conversations: 50, capped: true, senderUnconfirmed: false },
        erase: async () => ({ conversations: 50, capped: true }),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() =>
      expect(
        within(dialog).getByRole('heading', {
          name: 'Erase all 50+ conversations from this address for good?',
        }),
      ).toBeVisible(),
    );
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('50+ conversations erased.'),
    );
  },
};

/** Until the count is read, the action waits: nothing can be erased on a guess. */
export const EraseCounting: Story = {
  render: () => <Frame item={SAM_ERASABLE} erase={{ scope: undefined }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /^Erase/ })).toBeDisabled(),
    );
    await expect(onWrite).not.toHaveBeenCalled();
  },
};

/** Cancel closes the confirm and erases nothing. */
export const EraseCanceled: Story = {
  render: () => <Frame item={RESOLVED_ERASABLE} />,
  play: async ({ canvasElement }) => {
    // A resolved ticket offers it too, under Reopen.
    await waitFor(() => expect(slot(canvasElement, 'ticket-reopen')).not.toBeNull());
    const dialog = await openConfirm(canvasElement);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(slot(document.body, 'ticket-erase-confirm')).toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
  },
};

/** Refused (another admin erased it first): a toast in the server's words, naming whose ticket. */
export const EraseRefused: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        erase: async () => {
          throw new ConvexError({
            code: 'support_conversation_gone',
            message: SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_gone,
          });
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await pressTwice(dialog);
    await waitFor(() => {
      const toast = must(slot(canvasElement, 'toast'));
      expect(toast).toHaveTextContent(`${W.theErase}: This conversation is already gone.`);
      expect(slot(document.body, 'ticket-erase-confirm')).toBeNull();
    });
  },
};

/** A moderator: no lever, and the server's refusal is never said in place. */
export const ModeratorSeesNone: Story = {
  render: () => <Frame item={SAM_MODERATOR} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(slot(canvasElement, 'ticket-handler')).not.toBeNull());
    await expect(slot(canvasElement, 'ticket-erase')).toBeNull();
    await expect(canvasElement).not.toHaveTextContent('Only admins can erase a conversation.');
  },
};
