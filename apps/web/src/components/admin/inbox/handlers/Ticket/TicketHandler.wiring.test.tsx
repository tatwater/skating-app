import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { KeysProvider, modKey } from '@/lib/keys';
import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { UndoProvider } from '../../../shell/undo';
import { LANES } from '../../list/inboxFixtures';
import type { InboxItemView } from '../../list/inboxTypes';
import {
  asRole,
  harness as h,
  installInboxRouteMocks,
  must,
  resetHarness,
} from '../../testing/routeHarness';
import { forgetTicketDrafts } from './ticketDrafts';
import {
  asItem,
  EMAILED_ONE_IMAGE,
  KATE_BUG,
  RESOLVED,
  ROB_APPEAL,
  SAM_ERASABLE,
  SAM_HELD_GONE,
  SAM_HOLDABLE,
  SAM_MODERATOR,
  TICKET_NOW,
  WITH_SETTLING,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';

/**
 * **The ticket handler through the real route and view** (the shared harness: only the router, the
 * role and the read layer stood in, plus the mutations and the undo server): a `ticket` item opens
 * this handler, not the placeholder; *Send reply* (and ⌘⏎), *Add note*, *Resolve* (and R) and
 * *Reopen* each call their write with the open item's ticket id — never the item's own id, the
 * person's, or the ticket opened before; a settling reply's *Cancel* and a note's *Remove* call
 * `support.cancelReply` / `support.removeNote` with that message's own id; a refusal reaches a toast in the server's words and keeps the draft; a
 * resolved ticket drops the bar and the dock; a viewer without support's read sees no lever.
 */

// ── What the harness doesn't stand in ────────────────────────────────────────────────────────
const writes = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  /** A write's answer by name; throws to refuse. */
  answer: {} as Record<string, (args: Record<string, unknown>) => unknown>,
}));
const undos = vi.hoisted(() => ({ run: [] as { actionId: string; reason?: string }[] }));

vi.doMock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useMutation: (ref: never) => {
    const name = getFunctionName(ref);
    return async (args: Record<string, unknown>) => {
      writes.calls.push({ name, args });
      const answer = writes.answer[name];
      return answer
        ? answer(args)
        : {
            ...args,
            messageId: 'm_new',
            actionId: 'ma_wired',
            undoable: true,
            undoNeedsReason: false,
          };
    };
  },
}));

const { Route } = await installInboxRouteMocks();

const ui = () => (
  <Toaster>
    <UndoProvider
      server={{
        latestOwn: async () => null,
        run: async (args) => {
          undos.run.push(args);
        },
      }}
    >
      <Route />
    </UndoProvider>
  </Toaster>
);
const mount = () => render(ui(), { wrapper: KeysProvider });

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () =>
      ({
        cancel() {},
        pause() {},
        play() {},
        currentTime: 0,
        finished: Promise.resolve(),
      }) as unknown as Animation,
  });
  stubJsdomAnimations();
});

const open = (item: TicketItem) => {
  h.lanes = LANES;
  h.search = { lane: 'support', item: item.itemId };
  h.answers['inbox:item'] = () => ({ item: asItem(item), pending: false });
};

beforeEach(() => {
  resetHarness();
  writes.calls = [];
  writes.answer = {};
  undos.run = [];
  forgetTicketDrafts();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllTimers();
});

const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const called = (name: string) => writes.calls.filter((c) => c.name === name);
/** ⌘ on a Mac, Ctrl elsewhere — as the keys layer reads the platform. */
const MOD = modKey() === 'Meta' ? { metaKey: true } : { ctrlKey: true };
const field = () => within(inspector()).getByRole('textbox', { name: /^Your (reply|note)$/ });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

describe('a ticket, through the route and the view', () => {
  it('opens the ticket handler, not the placeholder, with the item read by its ref', () => {
    open(ROB_APPEAL);
    mount();
    expect(inspector().querySelector('[data-slot="ticket-handler"]')).not.toBeNull();
    expect(inspector().querySelector('[data-slot="inbox-placeholder-facts"]')).toBeNull();
    expect(h.asked.some((a) => a.name === 'inbox:item' && a.args.ref === ROB_APPEAL.itemId)).toBe(
      true,
    );
    // The thread: the ticket's words, then Matt's note in the staff box.
    expect(within(inspector()).getByText(/The suspension says my reports are false/)).toBeVisible();
    expect(inspector().querySelector('[data-slot="ticket-note"][data-staff]')).not.toBeNull();
  });

  it('opens a ticket from a server one deploy older, with no legal hold on the item: no panel, no lever', () => {
    // The web ships minutes before its backend: the older item has no `legalHold` and no hold verbs.
    const { legalHold: _gone, ...older } = SAM_ERASABLE.ticket;
    const { hold: _h, liftHold: _l, ...can } = SAM_ERASABLE.can as Record<string, string | null>;
    open({ ...SAM_ERASABLE, ticket: older, can } as TicketItem);
    mount();
    expect(inspector().querySelector('[data-slot="ticket-handler"]')).not.toBeNull();
    // The thread and the side draw: the person's words, and the Erase lever below where the hold sits.
    expect(within(inspector()).getByText(/Can you help me get back in\?/)).toBeVisible();
    expect(inspector().querySelector('[data-slot="ticket-erase"]')).not.toBeNull();
    expect(inspector().querySelector('[data-slot="ticket-hold-panel"]')).toBeNull();
    expect(inspector().querySelector('[data-slot="ticket-hold-place"]')).toBeNull();
  });

  it('Send reply calls support.reply with the ticket’s id and the trimmed words, then clears them', async () => {
    open(ROB_APPEAL);
    mount();
    type('  Thanks for writing.  ');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() =>
      expect(called('support:reply')).toEqual([
        {
          name: 'support:reply',
          args: {
            ticketId: ROB_APPEAL.ticket.ticketId,
            // Closed with the staffer's first name, the dock's sign-off.
            body: 'Thanks for writing.\n\nTeagan',
            clientKey: expect.any(String),
          },
        },
      ]),
    );
    // Never the item's own id or the person's.
    expect(called('support:reply')[0]?.args.ticketId).not.toBe(ROB_APPEAL.itemId);
    await waitFor(() => expect(field()).toHaveValue(''));
    expect(writes.calls.map((c) => c.name)).toEqual(['support:reply']);
  });

  it('⌘⏎ in the field sends; an empty field sends nothing', async () => {
    open(ROB_APPEAL);
    mount();
    fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter', ...MOD });
    await act(async () => {});
    expect(writes.calls).toEqual([]);
    type('On it.');
    field().focus();
    fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter', ...MOD });
    await waitFor(() => expect(called('support:reply')).toHaveLength(1));
    expect(called('support:reply')[0]?.args).toEqual({
      ticketId: ROB_APPEAL.ticket.ticketId,
      body: 'On it.\n\nTeagan',
      clientKey: expect.any(String),
    });
  });

  it('a reply goes with the sign-off as edited, and alone when it is cleared', async () => {
    open(ROB_APPEAL);
    mount();
    const signed = within(inspector()).getByRole('textbox', { name: 'Signed' });
    fireEvent.change(signed, { target: { value: '' } });
    type('On it.');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')[0]?.args.body).toBe('On it.'));
  });

  it('Note mode calls support.addNote with the ticket’s id', async () => {
    open(ROB_APPEAL);
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Note' }));
    type('Checked his reports.');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Add note/ }));
    await waitFor(() =>
      expect(called('support:addNote')).toEqual([
        {
          name: 'support:addNote',
          args: {
            ticketId: ROB_APPEAL.ticket.ticketId,
            body: 'Checked his reports.',
            clientKey: expect.any(String),
          },
        },
      ]),
    );
    expect(called('support:reply')).toEqual([]);
  });

  it('Resolve (the button and R) calls support.resolve with the ticket’s id', async () => {
    open(ROB_APPEAL);
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: /Resolve/ }));
    await waitFor(() =>
      expect(called('support:resolve')).toEqual([
        { name: 'support:resolve', args: { ticketId: ROB_APPEAL.ticket.ticketId } },
      ]),
    );
    // R in the pane does the same; never while typing in the field.
    field().focus();
    fireEvent.keyDown(field(), { key: 'r', code: 'KeyR' });
    await act(async () => {});
    expect(called('support:resolve')).toHaveLength(1);
    inspector().focus();
    fireEvent.keyDown(inspector(), { key: 'r', code: 'KeyR' });
    await waitFor(() => expect(called('support:resolve')).toHaveLength(2));
  });

  it('a reply still out stays out across leaving and coming back: one call, the dock busy', async () => {
    // The reviewer's probe: hold the reply open, pass through loading both ways (Rob → Kate → Rob),
    // press again — the store, not the remounted handler, knows a send is out for Rob's ticket.
    let release: (answer: unknown) => void = () => {};
    writes.answer['support:reply'] = (args) =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            ...args,
            messageId: 'm_new',
            actionId: 'ma_wired',
            undoable: true,
            undoNeedsReason: false,
            status: 'settling',
          });
      });
    const byRef: Record<string, InboxItemView> = {
      [ROB_APPEAL.itemId]: asItem(ROB_APPEAL),
      [KATE_BUG.itemId]: asItem(KATE_BUG),
    };
    let loading = false;
    h.lanes = LANES;
    h.search = { lane: 'support', item: ROB_APPEAL.itemId };
    h.answers['inbox:item'] = (args) =>
      loading ? undefined : { item: byRef[args.ref as string] ?? null, pending: false };
    const page = mount();
    type('Thanks for writing.');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')).toHaveLength(1));
    // Away through loading to Kate, and back through loading to Rob.
    for (const item of [KATE_BUG.itemId, ROB_APPEAL.itemId]) {
      loading = true;
      h.search = { lane: 'support', item };
      page.rerender(ui());
      loading = false;
      page.rerender(ui());
    }
    await waitFor(() => expect(field()).toHaveValue('Thanks for writing.'));
    // Still out: the dock is busy for this ticket, and neither the button nor ⌘⏎ sends again.
    expect(field()).toHaveAttribute('readonly');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    field().focus();
    fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter', ...MOD });
    expect(called('support:reply')).toHaveLength(1);
    // It lands: the words that went are cleared, and the dock is free again.
    await act(async () => release(undefined));
    await waitFor(() => expect(field()).toHaveValue(''));
    expect(field()).not.toHaveAttribute('readonly');
    expect(called('support:reply')).toHaveLength(1);
  });

  it('a refused press retried with the same words reuses its key; new words take a new one', async () => {
    let refuse = true;
    writes.answer['support:reply'] = (args) => {
      if (refuse) throw new ConvexError('Try again in a moment.');
      return { ...args, messageId: 'm_new', actionId: 'ma_wired', undoable: false };
    };
    open(ROB_APPEAL);
    mount();
    type('Same words');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')).toHaveLength(1));
    await waitFor(() => expect(field()).not.toHaveAttribute('readonly'));
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')).toHaveLength(2));
    const [first, second] = called('support:reply').map((c) => c.args.clientKey);
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(second).toBe(first);
    await waitFor(() => expect(field()).not.toHaveAttribute('readonly'));
    type('Other words');
    refuse = false;
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')).toHaveLength(3));
    expect(called('support:reply')[2]?.args.clientKey).not.toBe(first);
  });

  it('sends the open item’s ids, never the ticket opened before it', async () => {
    const byRef: Record<string, InboxItemView> = {
      [ROB_APPEAL.itemId]: asItem(ROB_APPEAL),
      [KATE_BUG.itemId]: asItem(KATE_BUG),
    };
    h.lanes = LANES;
    h.search = { lane: 'support', item: ROB_APPEAL.itemId };
    h.answers['inbox:item'] = (args) => ({
      item: byRef[args.ref as string] ?? null,
      pending: false,
    });
    const page = mount();
    type('For Rob');
    h.search = { lane: 'support', item: KATE_BUG.itemId };
    page.rerender(ui());
    // Kate's ticket opens with its own (empty) draft; Rob's words wait on his.
    await waitFor(() => expect(field()).toHaveValue(''));
    type('For Kate');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() => expect(called('support:reply')).toHaveLength(1));
    expect(called('support:reply')[0]?.args).toEqual({
      ticketId: KATE_BUG.ticket.ticketId,
      body: 'For Kate\n\nTeagan',
      clientKey: expect.any(String),
    });
    fireEvent.click(within(inspector()).getByRole('button', { name: /Resolve/ }));
    await waitFor(() => expect(called('support:resolve')).toHaveLength(1));
    expect(called('support:resolve')[0]?.args).toEqual({ ticketId: KATE_BUG.ticket.ticketId });
    // Back on Rob's ticket, his draft is still there.
    h.search = { lane: 'support', item: ROB_APPEAL.itemId };
    page.rerender(ui());
    await waitFor(() => expect(field()).toHaveValue('For Rob'));
  });

  it('a refused reply reaches a toast in the server’s words, never the pane, and keeps the draft', async () => {
    open(ROB_APPEAL);
    writes.answer['support:reply'] = () => {
      throw new ConvexError('This ticket was resolved a moment ago.');
    };
    mount();
    type('Thanks for writing.');
    fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
    await waitFor(() =>
      expect(
        screen.getAllByText('The reply: This ticket was resolved a moment ago.').length,
      ).toBeGreaterThan(0),
    );
    expect(within(inspector()).queryByText(/resolved a moment ago/)).toBeNull();
    expect(field()).toHaveValue('Thanks for writing.');
  });

  it('a refused resolve reaches a toast in the server’s words', async () => {
    open(ROB_APPEAL);
    writes.answer['support:resolve'] = () => {
      throw new ConvexError('This has already been decided.');
    };
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: /Resolve/ }));
    await waitFor(() =>
      expect(
        screen.getAllByText('The decision: This has already been decided.').length,
      ).toBeGreaterThan(0),
    );
    expect(within(inspector()).queryByText(/already been decided/)).toBeNull();
  });

  it('a draft outlives the dock: resolved under the moderator, then reopened, it comes back', async () => {
    let item: TicketItem = ROB_APPEAL;
    h.lanes = LANES;
    h.search = { lane: 'support', item: ROB_APPEAL.itemId };
    h.answers['inbox:item'] = () => ({ item: asItem(item), pending: false });
    const page = mount();
    type('Half a thought');
    item = RESOLVED;
    page.rerender(ui());
    await waitFor(() =>
      expect(
        within(inspector()).queryByRole('textbox', { name: /^Your (reply|note)$/ }),
      ).toBeNull(),
    );
    item = ROB_APPEAL;
    page.rerender(ui());
    await waitFor(() => expect(field()).toHaveValue('Half a thought'));
  });

  it('a settling reply’s Cancel calls support.cancelReply with that reply’s own id', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: TICKET_NOW });
    open(WITH_SETTLING);
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(called('support:cancelReply')).toEqual([
        {
          name: 'support:cancelReply',
          args: { messageId: WITH_SETTLING.messages[1]?.messageId },
        },
      ]),
    );
    expect(undos.run).toEqual([]);
  });

  it('a note’s Remove calls support.removeNote with that note’s id; a refusal is a toast', async () => {
    open(ROB_APPEAL);
    writes.answer['support:removeNote'] = () => {
      throw new ConvexError('This note was already removed.');
    };
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(called('support:removeNote')).toEqual([
        { name: 'support:removeNote', args: { messageId: ROB_APPEAL.messages[0]?.messageId } },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText('Removing the note: This note was already removed.').length,
      ).toBeGreaterThan(0),
    );
    expect(within(inspector()).queryByText(/already removed/)).toBeNull();
  });

  it('an image’s Delete, confirmed, calls support.deleteImage with that image’s id; a refusal is a toast', async () => {
    const image = must(EMAILED_ONE_IMAGE.messages[0]?.inbound?.images[0], 'the image');
    open(EMAILED_ONE_IMAGE);
    writes.answer['support:deleteImage'] = () => {
      throw new ConvexError({ code: 'support_image_gone', message: 'That image is already gone.' });
    };
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(writes.calls).toEqual([]);
    const action = within(confirm).getByRole('button', { name: /Delete/ });
    // A destructive action arms on its first press and acts on its second.
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() =>
      expect(called('support:deleteImage')).toEqual([
        { name: 'support:deleteImage', args: { imageId: image.imageId } },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText('Deleting the image: That image is already gone.').length,
      ).toBeGreaterThan(0),
    );
    expect(within(inspector()).queryByText(/already gone/)).toBeNull();
    expect(writes.calls.map((c) => c.name)).toEqual(['support:deleteImage']);
  });

  it('an admin’s Erase reads what it takes while open, then sends the ticket’s id with what the confirm chose', async () => {
    open(SAM_ERASABLE);
    h.answers['supportErase:scope'] = () => ({
      pressed: { open: true, heldAppeal: false },
      others: { count: 2, capped: false, open: 0, heldAppeals: 1 },
      othersNotOffered: false,
    });
    writes.answer['supportErase:erase'] = () => ({
      ticketId: SAM_ERASABLE.ticket.ticketId,
      actionId: 'ma_erase',
      undoable: false,
      conversations: 3,
      capped: false,
    });
    mount();
    // Nothing is read about it until its confirm opens.
    expect(h.asked.some((a) => a.name === 'supportErase:scope')).toBe(false);
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Erase this conversation' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText('Erase this conversation for good?')).toBeVisible();
    expect(within(confirm).queryByText(/couldn’t confirm who sent this/)).toBeNull();
    expect(h.asked.find((a) => a.name === 'supportErase:scope')?.args).toEqual({
      ticketId: SAM_ERASABLE.ticket.ticketId,
    });
    const action = within(confirm).getByRole('button', { name: /Erase/ });
    // The pressed one is open: its box is asked for before anything can be sent.
    expect(action).toBeDisabled();
    fireEvent.click(
      within(confirm).getByRole('checkbox', {
        name: /^Also erase the 2 other conversations from this address/,
      }),
    );
    expect(
      within(confirm).getByText('Erase all 3 conversations from this address for good?'),
    ).toBeVisible();
    fireEvent.click(within(confirm).getByRole('checkbox', { name: /may still be open/ }));
    expect(action).toBeDisabled();
    fireEvent.click(within(confirm).getByRole('checkbox', { name: /may be appeals/ }));
    expect(action).toBeEnabled();
    fireEvent.click(action);
    expect(writes.calls).toEqual([]);
    fireEvent.click(action);
    await waitFor(() =>
      expect(called('supportErase:erase')).toEqual([
        {
          name: 'supportErase:erase',
          args: {
            ticketId: SAM_ERASABLE.ticket.ticketId,
            includeAddress: true,
            confirmOpen: true,
            confirmHeldAppeal: true,
          },
        },
      ]),
    );
    await waitFor(() =>
      expect(screen.getAllByText('3 conversations erased.').length).toBeGreaterThan(0),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('an admin keeps a conversation with a note, and a lift past its account sends the erase’s yes', async () => {
    open(SAM_HOLDABLE);
    writes.answer['supportHold:place'] = () => ({
      ticketId: SAM_HOLDABLE.ticket.ticketId,
      actionId: 'ma_hold',
      undoable: false,
      erased: false,
    });
    const { unmount } = mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Keep for a legal reason' }));
    const dialog = await screen.findByRole('alertdialog');
    const keep = within(dialog).getByRole('button', { name: 'Keep it' });
    expect(keep).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Why it’s being kept' }), {
      target: { value: 'County records request' },
    });
    fireEvent.click(keep);
    await waitFor(() =>
      expect(called('supportHold:place')).toEqual([
        {
          name: 'supportHold:place',
          args: { ticketId: SAM_HOLDABLE.ticket.ticketId, note: 'County records request' },
        },
      ]),
    );
    await waitFor(() =>
      expect(screen.getAllByText('Kept for a legal reason.').length).toBeGreaterThan(0),
    );
    unmount();
    open(SAM_HELD_GONE);
    writes.answer['supportHold:lift'] = () => {
      throw new ConvexError({
        code: 'support_hold_changed',
        message: 'This changed while you were looking. Check it and try again.',
      });
    };
    mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Lift the hold' }));
    const lift = await screen.findByRole('alertdialog');
    const action = within(lift).getByRole('button', { name: /Lift and erase/ });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() =>
      expect(called('supportHold:lift')).toEqual([
        {
          name: 'supportHold:lift',
          args: { ticketId: SAM_HELD_GONE.ticket.ticketId, confirmErase: true },
        },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText(
          'Lifting the hold: This changed while you were looking. Check it and try again.',
        ).length,
      ).toBeGreaterThan(0),
    );
  });

  it('a refused erase is a toast in the server’s words; a moderator is offered none', async () => {
    open(SAM_ERASABLE);
    h.answers['supportErase:scope'] = () => ({
      pressed: { open: false, heldAppeal: false },
      others: null,
      othersNotOffered: true,
    });
    writes.answer['supportErase:erase'] = () => {
      throw new ConvexError({
        code: 'support_conversation_gone',
        message: 'This conversation is already gone.',
      });
    };
    const { unmount } = mount();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Erase this conversation' }));
    const confirm = await screen.findByRole('alertdialog');
    // The server's answer says the sender wasn't confirmed: the confirm says why only this one goes.
    await waitFor(() =>
      expect(
        within(confirm).getByText(
          'We couldn’t confirm who sent this, so only this conversation can go, not the others from this address.',
        ),
      ).toBeVisible(),
    );
    const action = within(confirm).getByRole('button', { name: /Erase/ });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() =>
      expect(
        screen.getAllByText('Erasing the conversation: This conversation is already gone.').length,
      ).toBeGreaterThan(0),
    );
    unmount();
    open(SAM_MODERATOR);
    mount();
    expect(
      within(inspector()).queryByRole('button', { name: 'Erase this conversation' }),
    ).toBeNull();
    expect(within(inspector()).queryByText('Only admins can erase a conversation.')).toBeNull();
  });

  it.each([
    {
      status: 'settling' as const,
      failedWhy: null,
      says: 'It sends in about a minute unless it is canceled',
      never: 'Reply saved, not sent',
    },
    {
      status: 'failed' as const,
      failedWhy: 'seed' as const,
      says: 'It won’t be emailed: a test person’s ticket: test people are never emailed',
      never: 'It sends in about a minute unless it is canceled',
    },
  ])(
    'a reply’s receipt is what support.reply answered ($status)',
    async ({ status, failedWhy, says, never }) => {
      // Through the real useTicketWrites: the toast reads the write's own answer, not the item.
      writes.answer['support:reply'] = (args) => ({
        ...args,
        messageId: 'm_new',
        actionId: 'ma_wired',
        undoable: status === 'settling',
        undoNeedsReason: false,
        status,
        failedWhy,
      });
      open(ROB_APPEAL);
      mount();
      type('Thanks for writing.');
      fireEvent.click(within(inspector()).getByRole('button', { name: /Send reply/ }));
      await waitFor(() => expect(screen.getAllByText(says).length).toBeGreaterThan(0));
      expect(screen.queryByText(never)).toBeNull();
    },
  );

  it('Cancel’s and Reopen’s controls go with their write: focus moves to the pane, never the page', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: TICKET_NOW });
    let item: TicketItem = WITH_SETTLING;
    h.lanes = LANES;
    h.search = { lane: 'support', item: item.itemId };
    h.answers['inbox:item'] = () => ({ item: asItem(item), pending: false });
    const page = mount();
    const cancel = within(inspector()).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    await waitFor(() => expect(called('support:cancelReply')).toHaveLength(1));
    // The read redraws the reply canceled: its Cancel is gone, with focus on it.
    const settling = must(WITH_SETTLING.messages[1], 'the settling reply');
    item = {
      ...WITH_SETTLING,
      messages: [
        must(WITH_SETTLING.messages[0], 'the note'),
        {
          ...settling,
          reply: {
            ...must(settling.reply, 'its reply'),
            status: 'canceled',
            cancel: 'This reply was already canceled.',
          },
        },
      ],
    };
    page.rerender(ui());
    await waitFor(() => expect(inspector()).toHaveFocus());
    vi.useRealTimers();
    // Reopen: its button goes once the ticket reads open again.
    item = RESOLVED;
    page.rerender(ui());
    const reopen = await within(inspector()).findByRole('button', { name: 'Reopen' });
    reopen.focus();
    fireEvent.click(reopen);
    await waitFor(() => expect(called('support:reopen')).toHaveLength(1));
    item = ROB_APPEAL;
    page.rerender(ui());
    await waitFor(() =>
      expect(within(inspector()).queryByRole('button', { name: 'Reopen' })).toBeNull(),
    );
    await waitFor(() => expect(inspector()).toHaveFocus());
  });

  it('a reply that just became settling first draws against the time now, never a stale clock', async () => {
    // Opened five minutes before the reply was written: the handler's clock was taken then.
    vi.useFakeTimers({ toFake: ['Date'], now: TICKET_NOW - 300_000 });
    let item: TicketItem = ROB_APPEAL;
    h.lanes = LANES;
    h.search = { lane: 'support', item: item.itemId };
    h.answers['inbox:item'] = () => ({ item: asItem(item), pending: false });
    const page = mount();
    // Every text the reply's state ever held, its first commit included (a text replaced later is
    // seen as an old value).
    const seen: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.oldValue) seen.push(r.oldValue);
        for (const n of r.addedNodes) seen.push(n.textContent ?? '');
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
    });
    vi.setSystemTime(TICKET_NOW);
    item = WITH_SETTLING;
    page.rerender(ui());
    const state = await waitFor(() =>
      must(
        inspector().querySelector<HTMLElement>('[data-slot="ticket-reply-state"]'),
        'the reply’s state',
      ),
    );
    seen.push(
      ...observer
        .takeRecords()
        .flatMap((r) => [r.oldValue ?? '', ...[...r.addedNodes].map((n) => n.textContent ?? '')]),
    );
    observer.disconnect();
    expect(state).toHaveTextContent('Sending in 42 s');
    expect(seen.join('\n')).not.toMatch(/Sending in 342 s/);
  });

  it('a resolved ticket drops the bar and the dock, and Reopen calls support.reopen', async () => {
    open(RESOLVED);
    mount();
    expect(within(inspector()).queryByRole('toolbar')).toBeNull();
    expect(within(inspector()).queryByRole('textbox', { name: /^Your (reply|note)$/ })).toBeNull();
    expect(inspector().querySelector('[data-slot="inbox-inspector-lock"]')).not.toBeNull();
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Reopen' }));
    await waitFor(() =>
      expect(called('support:reopen')).toEqual([
        { name: 'support:reopen', args: { ticketId: RESOLVED.ticket.ticketId } },
      ]),
    );
  });

  it('a moderator opens a ticket with every lever: the dock and Resolve', () => {
    open(ROB_APPEAL);
    h.can = asRole('moderator');
    mount();
    expect(inspector().querySelector('[data-slot="ticket-handler"]')).not.toBeNull();
    expect(
      within(inspector()).getByRole('textbox', { name: /^Your (reply|note)$/ }),
    ).toBeInTheDocument();
    expect(within(inspector()).getAllByRole('button', { name: /Resolve/ }).length).toBeGreaterThan(
      0,
    );
    expect(h.asked.some((a) => a.name === 'inbox:item' && a.args.ref === ROB_APPEAL.itemId)).toBe(
      true,
    );
  });

  it('a role below moderator opens no ticket and asks nothing', () => {
    open(ROB_APPEAL);
    h.can = asRole('member');
    mount();
    expect(inspector().querySelector('[data-slot="ticket-handler"]')).toBeNull();
    expect(within(inspector()).queryByRole('textbox', { name: /^Your (reply|note)$/ })).toBeNull();
    expect(h.asked.some((a) => a.name === 'inbox:item' && a.args.ref !== null)).toBe(false);
  });

  it('a viewer without support’s read gets the refusal’s words and no lever, and asks nothing', () => {
    open(ROB_APPEAL);
    h.search = { lane: 'support', item: `ticket:${ROB_APPEAL.ticket.ticketId}` };
    h.can = (c) => c !== 'inbox.support.read' && c !== 'inbox.support';
    mount();
    expect(inspector().querySelector('[data-slot="ticket-handler"]')).toBeNull();
    expect(within(inspector()).queryByRole('textbox', { name: /^Your (reply|note)$/ })).toBeNull();
    expect(within(inspector()).queryByRole('button', { name: /Resolve|Send reply/ })).toBeNull();
    expect(h.asked.some((a) => a.name === 'inbox:item' && a.args.ref !== null)).toBe(false);
  });

  it('an item served with no verbs draws no lever', () => {
    open({ ...ROB_APPEAL, can: {} } as TicketItem);
    mount();
    expect(within(inspector()).queryByRole('textbox', { name: /^Your (reply|note)$/ })).toBeNull();
    expect(within(inspector()).queryByRole('toolbar')).toBeNull();
    expect(within(inspector()).queryByRole('button', { name: /Reopen|Resolve/ })).toBeNull();
  });
});
