import {
  SUPPORT_STAFF_REFUSAL_MESSAGES as SAYS,
  type SupportStaffRefusalCode,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must } from '@/components/kit/storyKit';
import { Toaster } from '@/components/kit/toast';
import {
  type StoryErase,
  type StoryHold,
  StoryTicketInspector,
  type StoryWrite,
} from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import {
  HOLD_NOTE,
  SAM_HELD,
  SAM_HELD_FORMER_ADMIN,
  SAM_HELD_GONE,
  SAM_HELD_MODERATOR,
  SAM_HOLDABLE,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';
import type { HoldAnswer } from './useTicketWrites';

/**
 * **A legal hold** — at the side's foot, where the Erase lever sits. An admin keeps a conversation
 * with a note (*Keep for a legal reason*, behind its dialog), and lifts it (*Lift the hold*); past the
 * account the lift erases it, and its action arms first. Every staffer reads the panel and its note;
 * a moderator has no lever. Each refusal is a toast in the server's words.
 *
 * Every read waits for the state to settle (`waitFor`); nothing is read from a node held across an
 * await.
 */
const onWrite = fn(async (_write: StoryWrite) => true);
const place = fn(async (_note: string): Promise<HoldAnswer> => ({ erased: false }));
const lift = fn(async (confirmErase: boolean): Promise<HoldAnswer> => ({ erased: confirmErase }));

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Legal hold',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  beforeEach: () => {
    forgetTicketDrafts();
    onWrite.mockReset();
    onWrite.mockImplementation(async () => true);
    place.mockReset();
    place.mockImplementation(async () => ({ erased: false }));
    lift.mockReset();
    lift.mockImplementation(async (confirmErase: boolean) => ({ erased: confirmErase }));
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (q: ParentNode, name: string) => q.querySelector<HTMLElement>(`[data-slot="${name}"]`);

/** One inspector, its toasts docked inside it. */
function Frame({ item, hold, erase }: { item: TicketItem; hold?: StoryHold; erase?: StoryErase }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setBox} className="relative" style={{ width: 788 }}>
      <StoryTicketInspector
        item={item}
        onWrite={onWrite}
        hold={hold ?? { place, lift }}
        {...(erase !== undefined && { erase })}
      />
      {box !== null && <Toaster contained container={box} />}
    </div>
  );
}

/** A refusal as the server throws it. */
const refuse = (code: SupportStaffRefusalCode) => async (): Promise<HoldAnswer> => {
  throw new ConvexError({ code, message: SAYS[code] });
};

async function openPlace(canvasElement: HTMLElement) {
  await userEvent.click(must(slot(canvasElement, 'ticket-hold-place')));
  return waitFor(() => must(slot(document.body, 'ticket-hold-confirm')));
}

async function openLift(canvasElement: HTMLElement) {
  await userEvent.click(must(slot(canvasElement, 'ticket-hold-lift')));
  return waitFor(() => must(slot(document.body, 'ticket-lift-confirm')));
}

/** Not kept: an admin's *Keep for a legal reason* beside *Erase*, and no panel. */
export const Holdable: Story = {
  render: () => <Frame item={SAM_HOLDABLE} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      expect(slot(canvasElement, 'ticket-hold-place')).toHaveTextContent(W.hold);
      expect(slot(canvasElement, 'ticket-erase')).not.toBeNull();
      expect(slot(canvasElement, 'ticket-hold-panel')).toBeNull();
    });
  },
};

/** The dialog asks for the note; *Keep it* stays off until there is one, then the toast says so. */
export const PlaceDialog: Story = {
  render: () => <Frame item={SAM_HOLDABLE} />,
  play: async ({ canvasElement }) => {
    const dialog = await openPlace(canvasElement);
    const action = () => within(dialog).getByRole('button', { name: W.holdConfirm });
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { name: W.holdDialogTitle })).toBeVisible();
      expect(dialog).toHaveTextContent(W.holdDialogBody);
      expect(dialog).toHaveTextContent(W.holdNoteHelp('six years'));
      expect(action()).toBeDisabled();
    });
    await userEvent.type(within(dialog).getByRole('textbox', { name: W.holdNote }), HOLD_NOTE);
    await waitFor(() => expect(action()).toBeEnabled());
    await userEvent.click(action());
    await waitFor(() => {
      expect(place).toHaveBeenCalledWith(HOLD_NOTE);
      expect(onWrite).toHaveBeenCalledWith({ act: 'placeHold' });
      expect(slot(document.body, 'ticket-hold-confirm')).toBeNull();
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(W.held);
    });
  },
};

/**
 * The note's field sits in the dialog's body: inset from its edge, in line with the title, and clear
 * of the rules above and below it. In both themes.
 */
export const PlaceDialogInset: Story = {
  render: () => <Frame item={SAM_HOLDABLE} />,
  play: async ({ canvasElement }) => {
    const dialog = await openPlace(canvasElement);
    await waitFor(() => {
      const edge = dialog.getBoundingClientRect();
      const title = must(slot(dialog, 'alert-dialog-title')).getBoundingClientRect();
      const head = must(slot(dialog, 'alert-dialog-header')).getBoundingClientRect();
      const foot = must(slot(dialog, 'dialog-footer')).getBoundingClientRect();
      const field = must(slot(dialog, 'field')).getBoundingClientRect();
      const input = within(dialog)
        .getByRole('textbox', { name: W.holdNote })
        .getBoundingClientRect();
      for (const left of [field.left, input.left]) {
        expect(left).toBeGreaterThan(edge.left + 8);
        expect(left).toBeCloseTo(title.left, 0);
      }
      expect(input.right).toBeLessThan(edge.right - 8);
      expect(field.top).toBeGreaterThan(head.bottom + 8);
      expect(field.bottom).toBeLessThan(foot.top - 8);
    });
  },
};
export const PlaceDialogInsetLight: Story = {
  ...PlaceDialogInset,
  globals: { surface: 'admin', mode: 'light' },
};

/** A note too long: refused in a toast, the dialog stays open with the words, to trim. */
export const PlaceRefusedTooLong: Story = {
  render: () => (
    <Frame item={SAM_HOLDABLE} hold={{ place: refuse('support_hold_note_too_long') }} />
  ),
  play: async ({ canvasElement }) => {
    const dialog = await openPlace(canvasElement);
    await userEvent.type(within(dialog).getByRole('textbox', { name: W.holdNote }), 'Too long');
    await userEvent.click(within(dialog).getByRole('button', { name: W.holdConfirm }));
    await waitFor(() => {
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(
        `${W.theHold}: ${SAYS.support_hold_note_too_long}`,
      );
      expect(slot(document.body, 'ticket-hold-confirm')).not.toBeNull();
    });
  },
};

/** Each of the place's other refusals, as its toast says it. */
const placeRefusal = (code: SupportStaffRefusalCode): Story => ({
  render: () => <Frame item={SAM_HOLDABLE} hold={{ place: refuse(code) }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openPlace(canvasElement);
    await userEvent.type(within(dialog).getByRole('textbox', { name: W.holdNote }), 'A note');
    await userEvent.click(within(dialog).getByRole('button', { name: W.holdConfirm }));
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(`${W.theHold}: ${SAYS[code]}`),
    );
  },
});
export const PlaceRefusedAdminOnly = placeRefusal('support_hold_admin_only');
export const PlaceRefusedNoteRequired = placeRefusal('support_hold_note_required');
export const PlaceRefusedAlready = placeRefusal('support_hold_already');

/** Kept: the panel with who and when and the note, *Lift the hold*, and no Erase lever. */
export const Held: Story = {
  render: () => <Frame item={SAM_HELD} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const panel = must(slot(canvasElement, 'ticket-hold-panel'));
      expect(panel).toHaveTextContent(W.holdTitle);
      expect(must(slot(panel, 'ticket-hold-by'))).toHaveTextContent(/^Kept by /);
      expect(must(slot(panel, 'ticket-hold-note'))).toHaveTextContent(HOLD_NOTE);
      expect(slot(panel, 'ticket-hold-gone')).toBeNull();
      expect(slot(canvasElement, 'ticket-hold-lift')).toHaveTextContent(W.liftHold);
      expect(slot(canvasElement, 'ticket-erase')).toBeNull();
    });
  },
};

/** Kept by an admin no longer here: the byline says "a former staffer", never a blank. */
export const HeldByFormerAdmin: Story = {
  render: () => <Frame item={SAM_HELD_FORMER_ADMIN} />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(must(slot(canvasElement, 'ticket-hold-by'))).toHaveTextContent(
        /^Kept by a former staffer · /,
      ),
    );
  },
};

/** Lifting while the account stands: back to the usual rules, one press, a toast. */
export const LiftDialog: Story = {
  render: () => <Frame item={SAM_HELD} />,
  play: async ({ canvasElement }) => {
    const dialog = await openLift(canvasElement);
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { name: W.liftTitle })).toBeVisible();
      expect(dialog).toHaveTextContent(W.liftBody);
    });
    await userEvent.click(within(dialog).getByRole('button', { name: W.liftConfirm }));
    await waitFor(() => {
      expect(lift).toHaveBeenCalledWith(false);
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(W.lifted);
    });
  },
};

/** Past its account: the panel says why it's still here, and no reply can be sent. */
export const HeldPastAccount: Story = {
  render: () => <Frame item={SAM_HELD_GONE} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      expect(must(slot(canvasElement, 'ticket-hold-gone'))).toHaveTextContent(W.holdAccountGone);
      expect(canvasElement).toHaveTextContent(SAYS.support_conversation_account_gone);
    });
  },
};

/** Lifting past the account erases it: the dialog says so, and the action arms first. */
export const LiftErasesDialog: Story = {
  render: () => <Frame item={SAM_HELD_GONE} />,
  play: async ({ canvasElement }) => {
    const dialog = await openLift(canvasElement);
    const action = () => within(dialog).getByRole('button', { name: /^Lift and erase/ });
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { name: W.liftEraseTitle })).toBeVisible();
      expect(dialog).toHaveTextContent(W.liftEraseBody);
    });
    await userEvent.click(action());
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    await expect(lift).not.toHaveBeenCalled();
    await userEvent.click(action());
    await waitFor(() => {
      expect(lift).toHaveBeenCalledWith(true);
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(W.liftedErased);
    });
  },
};

/** Each of the lift's refusals, as its toast says it. */
const liftRefusal = (code: SupportStaffRefusalCode): Story => ({
  render: () => <Frame item={SAM_HELD} hold={{ lift: refuse(code) }} />,
  play: async ({ canvasElement }) => {
    const dialog = await openLift(canvasElement);
    await userEvent.click(within(dialog).getByRole('button', { name: W.liftConfirm }));
    await waitFor(() =>
      expect(must(slot(canvasElement, 'toast'))).toHaveTextContent(`${W.theLift}: ${SAYS[code]}`),
    );
  },
});
export const LiftRefusedNotHeld = liftRefusal('support_hold_not_held');
export const LiftRefusedChanged = liftRefusal('support_hold_changed');

/** A moderator reads the panel and its note, and has no lever. */
export const ModeratorReadsTheHold: Story = {
  render: () => <Frame item={SAM_HELD_MODERATOR} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      expect(must(slot(canvasElement, 'ticket-hold-note'))).toHaveTextContent(HOLD_NOTE);
      expect(slot(canvasElement, 'ticket-hold-lift')).toBeNull();
      expect(slot(canvasElement, 'ticket-hold-place')).toBeNull();
      expect(canvasElement).not.toHaveTextContent(SAYS.support_hold_admin_only);
    });
  },
};
