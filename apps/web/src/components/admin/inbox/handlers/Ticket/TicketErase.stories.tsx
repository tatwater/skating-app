import { SUPPORT_STAFF_REFUSAL_MESSAGES } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must } from '@/components/kit/storyKit';
import { Toaster } from '@/components/kit/toast';
import type { EraseChoice, EraseScope } from './TicketErase';
import { type StoryErase, StoryTicketInspector, type StoryWrite } from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import { RESOLVED_ERASABLE, SAM_ERASABLE, SAM_MODERATOR } from './ticketFixtures';
import type { TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';
import type { EraseAnswer } from './useTicketWrites';

/**
 * **An admin's Erase** — *Erase this conversation* at the side's foot, behind the kit's confirm. It
 * erases the conversation pressed; an unticked box adds the address's others where the sender was
 * confirmed; a required box stands for each open conversation or kept appeal in what's selected,
 * and the action stays off until each is ticked. It arms on the first press, erases on the second,
 * and a toast says how many went. Refused, a toast in the server's words; a moderator sees none of
 * it.
 *
 * Every read waits for the state to settle (`waitFor`); nothing is read from a node held across an
 * await.
 */
const ONE: EraseAnswer = { conversations: 1, capped: false };
const onWrite = fn(async (_write: StoryWrite) => true);
const pressed = fn(async (_choice: EraseChoice): Promise<EraseAnswer> => ONE);

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Erase',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  beforeEach: () => {
    forgetTicketDrafts();
    onWrite.mockReset();
    onWrite.mockImplementation(async () => true);
    pressed.mockReset();
    pressed.mockImplementation(async () => ONE);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (q: ParentNode, name: string) => q.querySelector<HTMLElement>(`[data-slot="${name}"]`);

/** A scope: the one pressed (resolved, not a kept appeal, unless said), and the address's others. */
const scopeOf = (over: Partial<EraseScope> = {}): EraseScope => ({
  pressed: { open: false, heldAppeal: false },
  others: null,
  othersNotOffered: false,
  ...over,
});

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

const action = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: /^Erase/ });

/** Presses the action twice: the first arms it, the second erases. */
async function pressTwice(dialog: HTMLElement) {
  await userEvent.click(action(dialog));
  await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
  await expect(onWrite).not.toHaveBeenCalled();
  await userEvent.click(action(dialog));
}

/** One resolved conversation and nothing else from its address: no boxes, armed, erased. */
export const EraseOne: Story = {
  render: () => <Frame item={SAM_ERASABLE} erase={{ scope: scopeOf(), erase: pressed }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(
        within(dialog).getByRole('heading', { name: 'Erase this conversation for good?' }),
      ).toBeVisible();
      expect(dialog).toHaveTextContent(
        'Every message on it goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.',
      );
      // Nothing to add and nothing to confirm: no boxes, and no line about who sent it.
      expect(slot(dialog, 'ticket-erase-choices')).toBeNull();
      expect(slot(dialog, 'ticket-erase-unconfirmed')).toBeNull();
      expect(action(dialog)).toBeEnabled();
    });
    await pressTwice(dialog);
    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith({ act: 'erase' });
      expect(pressed).toHaveBeenCalledWith({
        includeAddress: false,
        confirmOpen: false,
        confirmHeldAppeal: false,
      });
      expect(slot(document.body, 'ticket-erase-confirm')).toBeNull();
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('Conversation erased.');
    });
  },
};

/** Still open: one box to say so, and the action stays off until it is ticked. */
export const EraseOpen: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{ scope: scopeOf({ pressed: { open: true, heldAppeal: false } }), erase: pressed }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const box = await waitFor(() => must(slot(dialog, 'ticket-erase-confirm-open')));
    await waitFor(() => {
      expect(within(dialog).getByRole('checkbox', { name: W.eraseConfirmOpen(false) })).toBe(box);
      expect(box).not.toBeChecked();
      expect(slot(dialog, 'ticket-erase-confirm-held')).toBeNull();
      expect(slot(dialog, 'ticket-erase-address')).toBeNull();
      expect(action(dialog)).toBeDisabled();
    });
    await userEvent.click(box);
    await waitFor(() => expect(action(dialog)).toBeEnabled());
    await pressTwice(dialog);
    await waitFor(() =>
      expect(pressed).toHaveBeenCalledWith({
        includeAddress: false,
        confirmOpen: true,
        confirmHeldAppeal: false,
      }),
    );
  },
};

/** An appeal being kept while the ban stands: its own box, reached from the keyboard too. */
export const EraseHeldAppeal: Story = {
  render: () => (
    <Frame
      item={RESOLVED_ERASABLE}
      erase={{ scope: scopeOf({ pressed: { open: false, heldAppeal: true } }), erase: pressed }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const box = await waitFor(() => must(slot(dialog, 'ticket-erase-confirm-held')));
    await waitFor(() => {
      expect(box).toHaveAccessibleName(W.eraseConfirmHeld(false));
      expect(slot(dialog, 'ticket-erase-confirm-open')).toBeNull();
      expect(action(dialog)).toBeDisabled();
    });
    box.focus();
    await userEvent.keyboard(' ');
    await waitFor(() => {
      expect(box).toBeChecked();
      expect(action(dialog)).toBeEnabled();
    });
    await pressTwice(dialog);
    await waitFor(() =>
      expect(pressed).toHaveBeenCalledWith({
        includeAddress: false,
        confirmOpen: false,
        confirmHeldAppeal: true,
      }),
    );
  },
};

const ADDRESS = scopeOf({ others: { count: 2, capped: false, open: 1, heldAppeals: 1 } });

/**
 * The address's others, offered and unticked: their sub-line says what's open or kept. Ticked, the
 * title counts them and a box stands for each condition among them; unticked again, the boxes go.
 */
export const EraseAddress: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{ scope: ADDRESS, erase: async () => ({ conversations: 3, capped: false }) }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const address = await waitFor(() => must(slot(dialog, 'ticket-erase-address')));
    await waitFor(() => {
      expect(address).toHaveAccessibleName(
        /^Also erase the 2 other conversations from this address/,
      );
      expect(address).not.toBeChecked();
      expect(dialog).toHaveTextContent('1 is still open. 1 is an appeal we’re keeping.');
      // Unticked, the one pressed is all that goes, and it needs nothing confirmed.
      expect(slot(dialog, 'ticket-erase-confirm-open')).toBeNull();
      expect(action(dialog)).toBeEnabled();
    });
    // Armed for the one, then widened: the arming lapses, so the next press can't take three.
    await userEvent.click(action(dialog));
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    await userEvent.click(address);
    await waitFor(() => {
      expect(slot(dialog, 'alert-dialog-again')).toBeNull();
      expect(
        within(dialog).getByRole('heading', {
          name: 'Erase all 3 conversations from this address for good?',
        }),
      ).toBeVisible();
      expect(must(slot(dialog, 'ticket-erase-confirm-open'))).toHaveAccessibleName(
        W.eraseConfirmOpen(true),
      );
      expect(must(slot(dialog, 'ticket-erase-confirm-held'))).toHaveAccessibleName(
        W.eraseConfirmHeld(true),
      );
      expect(action(dialog)).toBeDisabled();
    });
    // Focus runs address, open, held, then Cancel and the action.
    await userEvent.tab();
    await waitFor(() => expect(slot(dialog, 'ticket-erase-confirm-open')).toHaveFocus());
    await userEvent.keyboard(' ');
    await waitFor(() => expect(action(dialog)).toBeDisabled());
    await userEvent.tab();
    await waitFor(() => expect(slot(dialog, 'ticket-erase-confirm-held')).toHaveFocus());
    await userEvent.keyboard(' ');
    await waitFor(() => expect(action(dialog)).toBeEnabled());
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('3 conversations erased.'),
    );
  },
};

/**
 * The confirm's boxes sit in its body: inset from the dialog's edge, in line with the title, and
 * clear of the rules above and below them. In both themes.
 */
export const EraseChoicesInset: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{ scope: ADDRESS, erase: async () => ({ conversations: 3, capped: false }) }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await userEvent.click(await waitFor(() => must(slot(dialog, 'ticket-erase-address'))));
    await waitFor(() => {
      const edge = dialog.getBoundingClientRect();
      const title = must(slot(dialog, 'alert-dialog-title')).getBoundingClientRect();
      const head = must(slot(dialog, 'alert-dialog-header')).getBoundingClientRect();
      const foot = must(slot(dialog, 'dialog-footer')).getBoundingClientRect();
      const rows = [
        'ticket-erase-address',
        'ticket-erase-confirm-open',
        'ticket-erase-confirm-held',
      ].map((name) => must(slot(dialog, name)).getBoundingClientRect());
      for (const row of rows) {
        expect(row.left).toBeGreaterThan(edge.left + 8);
        expect(row.left).toBeCloseTo(title.left, 0);
      }
      expect(must(rows[0]).top).toBeGreaterThan(head.bottom + 8);
      expect(must(rows[2]).bottom).toBeLessThan(foot.top - 8);
    });
  },
};
export const EraseChoicesInsetLight: Story = {
  ...EraseChoicesInset,
  globals: { surface: 'admin', mode: 'light' },
};

/** Ticked and unticked again: the boxes it asked for go, and the one alone is erased. */
export const EraseAddressUnticked: Story = {
  render: () => <Frame item={SAM_ERASABLE} erase={{ scope: ADDRESS, erase: pressed }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const address = await waitFor(() => must(slot(dialog, 'ticket-erase-address')));
    await userEvent.click(address);
    await waitFor(() => expect(slot(dialog, 'ticket-erase-confirm-open')).not.toBeNull());
    await userEvent.click(must(slot(dialog, 'ticket-erase-confirm-open')));
    await userEvent.click(address);
    await waitFor(() => {
      expect(slot(dialog, 'ticket-erase-confirm-open')).toBeNull();
      expect(slot(dialog, 'ticket-erase-confirm-held')).toBeNull();
      expect(
        within(dialog).getByRole('heading', { name: 'Erase this conversation for good?' }),
      ).toBeVisible();
    });
    await pressTwice(dialog);
    await waitFor(() =>
      expect(pressed).toHaveBeenCalledWith({
        includeAddress: false,
        confirmOpen: false,
        confirmHeldAppeal: false,
      }),
    );
  },
};

/**
 * A yes given for the one pressed never carries to the address: ticking the address box (or
 * unticking it) unticks every confirmation, so the others need their own yes.
 */
export const EraseYesDoesNotCarry: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: scopeOf({
          pressed: { open: true, heldAppeal: false },
          others: { count: 2, capped: false, open: 2, heldAppeals: 0 },
        }),
        erase: pressed,
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const openBox = () => must(slot(dialog, 'ticket-erase-confirm-open'));
    await waitFor(() => expect(openBox()).toHaveAccessibleName(W.eraseConfirmOpen(false)));
    await userEvent.click(openBox());
    await waitFor(() => expect(action(dialog)).toBeEnabled());
    // Widened: the same condition, now for three, asks again.
    await userEvent.click(must(slot(dialog, 'ticket-erase-address')));
    await waitFor(() => {
      expect(openBox()).toHaveAccessibleName(W.eraseConfirmOpen(true));
      expect(openBox()).not.toBeChecked();
      expect(action(dialog)).toBeDisabled();
    });
    // And narrowed again: a yes for three isn't kept for one either.
    await userEvent.click(openBox());
    await waitFor(() => expect(action(dialog)).toBeEnabled());
    await userEvent.click(must(slot(dialog, 'ticket-erase-address')));
    await waitFor(() => {
      expect(openBox()).toHaveAccessibleName(W.eraseConfirmOpen(false));
      expect(openBox()).not.toBeChecked();
      expect(action(dialog)).toBeDisabled();
    });
    await expect(pressed).not.toHaveBeenCalled();
  },
};

/**
 * Armed for the one, then the address added where nothing needs a yes: the next press only arms
 * again, so the press that erases is one made after the wider title was shown.
 */
export const EraseArmedForOneNeverTakesTheAddress: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: scopeOf({ others: { count: 2, capped: false, open: 0, heldAppeals: 0 } }),
        erase: pressed,
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await userEvent.click(action(dialog));
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    const armedAt = performance.now();
    await userEvent.click(must(slot(dialog, 'ticket-erase-address')));
    // Nothing to confirm among the others, so the action stays on: only the key disarms it, and
    // well inside the arm's own 3 s window, so the lapse can't be what did it.
    await waitFor(
      () => {
        expect(slot(dialog, 'alert-dialog-again')).toBeNull();
        expect(action(dialog)).toBeEnabled();
      },
      { timeout: 500 },
    );
    await expect(performance.now() - armedAt).toBeLessThan(2000);
    await userEvent.click(action(dialog));
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
    await expect(pressed).not.toHaveBeenCalled();
    await userEvent.click(action(dialog));
    await waitFor(() =>
      expect(pressed).toHaveBeenCalledWith({
        includeAddress: true,
        confirmOpen: false,
        confirmHeldAppeal: false,
      }),
    );
  },
};

/** An email whose sender couldn't be confirmed: no box for the others, and a line says why. */
export const EraseUnconfirmedSender: Story = {
  render: () => (
    <Frame item={SAM_ERASABLE} erase={{ scope: scopeOf({ othersNotOffered: true }) }} />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(
        within(dialog).getByRole('heading', { name: 'Erase this conversation for good?' }),
      ).toBeVisible();
      expect(must(slot(dialog, 'ticket-erase-unconfirmed'))).toHaveTextContent(
        'We couldn’t confirm who sent this, so only this conversation can go, not the others from this address.',
      );
      expect(slot(dialog, 'ticket-erase-address')).toBeNull();
    });
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('Conversation erased.'),
    );
  },
};

/** More than one read can check: a floor, never a total, and both boxes are asked for. */
export const EraseCapped: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: scopeOf({ others: { count: 50, capped: true, open: 0, heldAppeals: 0 } }),
        erase: async () => ({ conversations: 50, capped: true }),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    const address = await waitFor(() => must(slot(dialog, 'ticket-erase-address')));
    await waitFor(() => {
      expect(address).toHaveAccessibleName(
        /^Also erase the 50\+ other conversations from this address/,
      );
      expect(dialog).toHaveTextContent(
        'Past the first 50 we haven’t checked, so you’ll confirm both below.',
      );
    });
    await userEvent.click(address);
    await waitFor(() =>
      expect(
        within(dialog).getByRole('heading', {
          name: 'Erase all 50+ conversations from this address for good?',
        }),
      ).toBeVisible(),
    );
    await userEvent.click(must(slot(dialog, 'ticket-erase-confirm-open')));
    await userEvent.click(must(slot(dialog, 'ticket-erase-confirm-held')));
    await waitFor(() => expect(action(dialog)).toBeEnabled());
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent('50+ conversations erased.'),
    );
  },
};

/** Until the scope is read, the action waits: nothing can be erased on a guess. */
export const EraseCounting: Story = {
  render: () => <Frame item={SAM_ERASABLE} erase={{ scope: undefined }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() => expect(action(dialog)).toBeDisabled());
    await expect(onWrite).not.toHaveBeenCalled();
  },
};

/** Cancel closes the confirm and erases nothing; opened again, every box starts unticked. */
export const EraseCanceled: Story = {
  render: () => <Frame item={RESOLVED_ERASABLE} erase={{ scope: ADDRESS, erase: pressed }} />,
  play: async ({ canvasElement }) => {
    // A resolved ticket offers it too, under Reopen.
    await waitFor(() => expect(slot(canvasElement, 'ticket-reopen')).not.toBeNull());
    let dialog = await openConfirm(canvasElement);
    await userEvent.click(must(slot(dialog, 'ticket-erase-address')));
    await waitFor(() => expect(slot(dialog, 'ticket-erase-address')).toBeChecked());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(slot(document.body, 'ticket-erase-confirm')).toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
    dialog = await openConfirm(canvasElement);
    await waitFor(() => {
      expect(slot(dialog, 'ticket-erase-address')).not.toBeChecked();
      expect(slot(dialog, 'ticket-erase-confirm-open')).toBeNull();
    });
  },
};

/** Refused (another admin erased it first): a toast in the server's words, naming whose ticket. */
export const EraseRefused: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: scopeOf(),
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

/** It changed while the confirm was open (reopened, or a ban began): refused, and a toast says so. */
export const EraseChanged: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: scopeOf(),
        erase: async () => {
          throw new ConvexError({
            code: 'support_erase_changed',
            message: SUPPORT_STAFF_REFUSAL_MESSAGES.support_erase_changed,
          });
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await pressTwice(dialog);
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(
        `${W.theErase}: This changed while you were looking. Check it and try again.`,
      ),
    );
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

/** Some of the address's conversations are kept for a legal reason: the confirm says they stay. */
export const EraseAddressLeavesKept: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{
        scope: { ...ADDRESS, othersKept: { count: 2, capped: false } },
        erase: pressed,
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() =>
      expect(must(slot(dialog, 'ticket-erase-kept'))).toHaveTextContent(
        '2 are kept for a legal reason and won’t be erased.',
      ),
    );
  },
};

/** One kept, and past the bound "50+": said as the confirm counts everything else. */
export const EraseAddressLeavesKeptCounts: Story = {
  render: () => (
    <Frame
      item={SAM_ERASABLE}
      erase={{ scope: { ...ADDRESS, othersKept: { count: 1, capped: false } } }}
    />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openConfirm(canvasElement);
    await waitFor(() =>
      expect(must(slot(dialog, 'ticket-erase-kept'))).toHaveTextContent(
        '1 is kept for a legal reason and won’t be erased.',
      ),
    );
    await expect(W.eraseKept(50, true)).toBe(
      '50+ are kept for a legal reason and won’t be erased.',
    );
  },
};
