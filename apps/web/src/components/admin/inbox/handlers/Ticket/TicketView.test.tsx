import { MAX_SUPPORT_NOTE_LENGTH, MAX_SUPPORT_REPLY_LENGTH } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { useRef } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { must } from '@/components/kit/storyKit';
import { KeysProvider, modKey } from '@/lib/keys';
import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { InspectorProvider } from '../../../inspector/inspectorContext';
import { TicketView, type TicketViewProps } from './TicketView';
import type { TicketDraft } from './ticketDrafts';
import {
  APP_AUTOMATED,
  APP_WITH_EMAIL,
  BEFORE_EMAIL_FIELDS,
  BEING_ERASED_TICKET,
  CANCEL_REFUSED,
  COLLEAGUE_SETTLING,
  EMAILED_ANSWERS,
  EMAILED_AUTOMATED,
  EMAILED_BANNED,
  EMAILED_EXCERPT,
  EMAILED_FAILED,
  EMAILED_FAILED_HINT,
  EMAILED_IMAGES_DELETE_REFUSED,
  EMAILED_IMAGES_PENDING,
  EMAILED_MATCH_GONE,
  EMAILED_NO_HINT,
  EMAILED_OLD_SERVER,
  EMAILED_OWN_DOMAIN,
  EMAILED_STRAY,
  EMAILED_SUSPENDED,
  EMAILED_TWO_ACCOUNTS,
  EVERY_STATE,
  GONE,
  IMAGES_BEFORE_FIELDS,
  KATE_FEEDBACK,
  LONG_THREAD,
  LONG_WORDS,
  MANY_WHOLE,
  NO_PROFILE,
  NO_RESOLVE,
  NO_SENDER,
  NOTES_ONLY,
  OWN_TICKET,
  RELATED_CAPPED,
  ROB_APPEAL,
  SAM_ADDRESS,
  SAM_EMAILED,
  SEED_TICKET,
  SUPPORT_FROM,
  TICKET_NOW,
  TICKET_TZ,
  UNANSWERED,
  WITH_SETTLING,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';

/**
 * **Board 2.8 from props** (jsdom): the thread in order with each reply's state, the cut line from
 * the server's flag, the dock's modes and caps from `can` and core, the person never named once
 * gone, every refusal said in place and never a button, and ⌘⏎ bound to the dock alone.
 */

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

const MOD = modKey() === 'Meta' ? { metaKey: true } : { ctrlKey: true };

function View({
  item,
  draft = { text: '', mode: 'reply', signoff: null, sending: false },
  ...over
}: Partial<TicketViewProps> & { item: TicketItem; draft?: TicketDraft }) {
  const pane = useRef<HTMLElement | null>(null);
  return (
    <section ref={pane} tabIndex={-1} data-pane="inspector" aria-label="Inspector">
      <InspectorProvider
        value={{ pane, decidedOnOpen: false, now: TICKET_NOW, timeZone: TICKET_TZ }}
      >
        <TicketView
          item={item}
          locked={null}
          now={TICKET_NOW}
          clock={TICKET_NOW}
          timeZone={TICKET_TZ}
          // biome-ignore lint/a11y/useAnchorContent: the view renders its label into it
          personLink={(id) => <a href={`/admin/people/${id}`} />}
          // biome-ignore lint/a11y/useAnchorContent: the view renders its label into it
          inboxAboutLink={(id) => <a href={`/admin/inbox?about=${id}`} />}
          // biome-ignore lint/a11y/useAnchorContent: the view renders its label into it
          itemLink={(ref) => <a href={`/admin/inbox?item=${ref}`} />}
          draft={draft}
          onDraftText={() => {}}
          onDraftMode={() => {}}
          onDraftSignoff={() => {}}
          onReply={() => {}}
          onNote={() => {}}
          onResolve={() => {}}
          onReopen={() => {}}
          onCancelReply={() => {}}
          onRemoveNote={() => {}}
          pending={null}
          pane={pane}
          {...over}
        />
      </InspectorProvider>
    </section>
  );
}

const draw = (props: Partial<TicketViewProps> & { item: TicketItem; draft?: TicketDraft }) =>
  render(<View {...props} />, { wrapper: KeysProvider });

const slots = (root: HTMLElement, slot: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`),
];

describe('the thread', () => {
  it('reads the ticket, then the note in the staff box, with the board’s ticket line', () => {
    const { container } = draw({ item: ROB_APPEAL });
    expect(slots(container, 'ticket-line')[0]).toHaveTextContent(
      'Ticket · 13 Oct 09:12 · from the app · Android 1.4.2',
    );
    const [body, note] = [
      ...container.querySelectorAll('[data-slot="ticket-body"], [data-slot="ticket-note"]'),
    ];
    expect(body).toHaveTextContent('Rob Tremblay');
    expect(note).toHaveAttribute('data-staff');
    expect(note).toHaveTextContent('Note · staff only');
    expect(note).toHaveTextContent('Matt Steinberg');
    // An app ticket carries no page, so no line says where it was sent from.
    expect(slots(container, 'ticket-where')).toHaveLength(0);
  });

  it('says the page and window a web ticket was sent from, as text and never a link', () => {
    const { container } = draw({ item: KATE_FEEDBACK });
    const line = slots(container, 'ticket-line')[0];
    expect(line).toHaveTextContent('Ticket · 13 Oct 09:12 · from the web');
    const [where] = slots(container, 'ticket-where');
    expect(where).toHaveTextContent('Sent from /water/mascoma · 1280 × 720');
    expect(where?.closest('a')).toBeNull();
    expect(within(must(line)).queryByRole('link')).toBeNull();
  });

  it('draws an answer emailed in as the sender’s, never as a staff reply or a former staffer', () => {
    const base = ROB_APPEAL.messages[0] as TicketItem['messages'][number];
    const inbound = (fromEmail: string | null): TicketItem['messages'][number] => ({
      ...base,
      messageId: `m_inbound_${fromEmail ?? 'none'}` as typeof base.messageId,
      kind: 'inbound',
      author: null,
      body: 'Thanks, that fixed it.',
      remove: 'An answer emailed in stays on the thread.',
      reply: null,
      inbound: {
        fromEmail,
        via: 'token',
        automated: null,
        opening: false,
        bodyCut: false,
        attachmentsDropped: [],
        images: [],
        imagesPending: 0,
        emailAuth: 'unknown',
        sender: 'unknown',
      },
    });
    const { container } = draw({
      item: { ...ROB_APPEAL, messages: [inbound('rob@example.com'), inbound(null)] },
    });
    const drawn = slots(container, 'ticket-inbound');
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toHaveTextContent('rob@example.com');
    expect(drawn[0]).toHaveTextContent('Emailed in');
    expect(drawn[0]).toHaveTextContent('Thanks, that fixed it.');
    expect(drawn[1]).toHaveTextContent('The sender');
    expect(drawn[0]).not.toHaveAttribute('data-staff');
    expect(slots(container, 'ticket-reply')).toHaveLength(0);
    expect(container).not.toHaveTextContent('A former staffer');
    expect(within(container).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('draws each reply’s state, never one that reads as sent unless it was', () => {
    const { container } = draw({ item: EVERY_STATE });
    const states = slots(container, 'ticket-reply').map((r) => [
      r.getAttribute('data-state'),
      within(r).getByText(/^(Sent|Canceled|Not sent|Sending)/).textContent,
    ]);
    expect(states).toEqual([
      ['sent', 'Sent · 13 Oct 12:06'],
      ['canceled', 'Canceled · never sent'],
      ['failed', 'Not sent · no sending address or email service is set up'],
      ['failed', 'Not sent · there is no email address for them'],
      ['failed', 'Not sent · the email service didn’t take it, or its send never ran'],
      ['failed', 'Not sent · a test person’s ticket: test people are never emailed'],
      // A send that stopped before saying how it went: neither sent nor not sent.
      ['unknown', 'Sending didn’t finish · it may or may not have been sent'],
    ]);
    // The removed note is a line, its words gone.
    expect(slots(container, 'ticket-note-removed')).toHaveLength(1);
    expect(container).not.toHaveTextContent('Wrong ticket.');
    // Nothing settling: no Cancel anywhere.
    expect(within(container).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('counts a settling reply down with its Cancel from the server’s `cancel`, whoever wrote it', () => {
    const onCancelReply = vi.fn();
    const mine = draw({ item: WITH_SETTLING, onCancelReply });
    const reply = slots(mine.container, 'ticket-reply')[0] as HTMLElement;
    expect(reply).toHaveTextContent('Sending in 42 s');
    fireEvent.click(within(reply).getByRole('button', { name: 'Cancel' }));
    expect(onCancelReply).toHaveBeenCalledWith(WITH_SETTLING.messages[1]?.messageId);
    mine.unmount();
    // A colleague's: anyone with support's write may cancel it (the founder's call).
    const theirs = draw({ item: COLLEAGUE_SETTLING });
    expect(within(theirs.container).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    theirs.unmount();
    // The server refuses this viewer: no Cancel, and no Remove on the note, whatever the state.
    const refused = draw({ item: CANCEL_REFUSED });
    expect(within(refused.container).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(within(refused.container).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(refused.container).toHaveTextContent('Sending in 42 s');
    refused.unmount();
    // Its minute is up but the send hasn't answered: no Cancel, and never "Sent".
    const late = draw({ item: WITH_SETTLING, clock: TICKET_NOW + 60_000 });
    expect(late.container).toHaveTextContent('Sending now');
    expect(within(late.container).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('says a cut thread from the server’s flag, never a long one that is whole', () => {
    const cut = draw({ item: LONG_THREAD });
    expect(slots(cut.container, 'ticket-cut')[0]).toHaveTextContent(
      'Showing the newest 100 of 100+ messages',
    );
    // Above the messages, under the ticket's words.
    const order = [
      ...cut.container.querySelectorAll(
        '[data-slot="ticket-body"], [data-slot="ticket-cut"], [data-slot="ticket-note"]',
      ),
    ].map((e) => e.getAttribute('data-slot'));
    expect(order.slice(0, 3)).toEqual(['ticket-body', 'ticket-cut', 'ticket-note']);
    cut.unmount();
    const whole = draw({ item: MANY_WHOLE });
    expect(slots(whole.container, 'ticket-cut')).toHaveLength(0);
    expect(slots(whole.container, 'ticket-note')).toHaveLength(100);
  });

  it('draws one message, and none', () => {
    const one = draw({ item: UNANSWERED });
    expect(one.container.querySelectorAll('[data-thread-message]')).toHaveLength(1);
    one.unmount();
    const two = draw({ item: ROB_APPEAL });
    expect(two.container.querySelectorAll('[data-thread-message]')).toHaveLength(2);
  });
});

describe('an emailed ticket’s matched account (D480)', () => {
  const NO_ACCOUNT = 'They wrote in by email, so no account is attached to this ticket.';

  it('shows the account under its label, without the ticket count, and acts on nothing', () => {
    const { container } = draw({ item: SAM_EMAILED });
    const user = must(slots(container, 'ticket-user')[0]);
    expect(user).toHaveAttribute('data-matched');
    expect(must(slots(container, 'ticket-user-matched')[0])).toHaveTextContent(
      'Matched by email address. They weren’t signed in.',
    );
    expect(user).toHaveTextContent('Sam Ortiz');
    expect(user).toHaveTextContent('@sam');
    expect(user).toHaveTextContent('StatusActive');
    expect(user).toHaveTextContent('Reports6');
    expect(user).toHaveTextContent('New · 8 pts');
    expect(user).not.toHaveTextContent(NO_ACCOUNT);
    // The filer's ticket count isn't theirs to carry: this ticket isn't theirs.
    expect(user).not.toHaveTextContent('Tickets');
    // Nothing to press or follow in the block; nothing in the head opens them, and no Related.
    expect(within(user).queryByRole('button')).toBeNull();
    expect(within(user).queryByRole('link')).toBeNull();
    expect(within(container).queryByRole('link', { name: /Open in People/ })).toBeNull();
    expect(slots(container, 'ticket-related')).toHaveLength(0);
    // The head's hint still says what it says, its warning included.
    expect(must(slots(container, 'ticket-hint')[0])).toHaveTextContent(
      'Anyone can fake a sender, so don’t change anything on the account from an email alone.',
    );
  });

  it('a suspended account shows its suspension and its end; a banned one, the ban', () => {
    const suspended = draw({ item: EMAILED_SUSPENDED });
    const user = must(slots(suspended.container, 'ticket-user')[0]);
    expect(must(slots(suspended.container, 'ticket-user-standing')[0])).toHaveTextContent(
      'Suspended',
    );
    // No one is named for it: the read doesn't say who.
    expect(user).toHaveTextContent('Until20 Oct');
    expect(user).not.toHaveTextContent('set by');
    suspended.unmount();
    const banned = draw({ item: EMAILED_BANNED });
    expect(must(slots(banned.container, 'ticket-user-standing')[0])).toHaveTextContent('Banned');
  });

  it.each([
    ['the check failed', EMAILED_FAILED_HINT],
    ['two accounts hold the address', EMAILED_TWO_ACCOUNTS],
    ['no account holds it', EMAILED_NO_HINT],
    ['the account is gone', EMAILED_MATCH_GONE],
    ['the server sent none (one deploy older)', EMAILED_OLD_SERVER],
  ])('stays as it was when %s', (_, item) => {
    const { container } = draw({ item });
    const user = must(slots(container, 'ticket-user')[0]);
    expect(user).toHaveTextContent(NO_ACCOUNT);
    expect(user).not.toHaveAttribute('data-matched');
    expect(user).not.toHaveTextContent('Sam Ortiz');
  });
});

describe('the person', () => {
  it('names them, their standing and Related, linked', () => {
    const { container } = draw({ item: ROB_APPEAL });
    const user = slots(container, 'ticket-user')[0] as HTMLElement;
    expect(user).toHaveTextContent('Rob Tremblay');
    expect(user).toHaveTextContent('Suspended');
    expect(user).toHaveTextContent('15 Oct · set by Matt Steinberg');
    expect(user).toHaveTextContent('14 · 2 counted by the contradiction check');
    expect(user).toHaveTextContent('Tickets2 · 1 resolved');
    const related = slots(container, 'ticket-related')[0] as HTMLElement;
    const links = within(related).getAllByRole('link', { name: /Inbox/ });
    // Each flag opens its own Inbox item, by the flag's id from the read.
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/admin/inbox?item=flag:f_rob_open',
      '/admin/inbox?item=flag:f_rob_actioned',
    ]);
    expect(related).toHaveTextContent('Unsafe false report flag');
    expect(related).toHaveTextContent('Actioned 11 Oct');
  });

  it('says a Related list and a ticket count the server cut, as floors and a way to the rest', () => {
    const { container } = draw({ item: RELATED_CAPPED });
    const related = slots(container, 'ticket-related')[0] as HTMLElement;
    expect(related).toHaveTextContent('More flags on them');
    expect(within(related).getAllByRole('link').at(-1)).toHaveAttribute(
      'href',
      `/admin/inbox?about=${ROB_APPEAL.person?.person.userId}`,
    );
    expect(slots(container, 'ticket-user')[0]).toHaveTextContent('Tickets50+ · 50+ resolved');
  });

  it('never names someone gone, links nothing about them, and says so', () => {
    const { container } = draw({ item: GONE });
    expect(container).not.toHaveTextContent('Rob Tremblay');
    expect(container).toHaveTextContent('A former skater');
    expect(within(container).queryByRole('link')).toBeNull();
    // The dock still reaches them by email, without a name.
    expect(container).toHaveTextContent('To the person who wrote in');
  });

  it('a ticket filed before a profile: no one to name, nothing related', () => {
    const { container } = draw({ item: NO_PROFILE });
    expect(container).toHaveTextContent('Someone signed in, before their profile was made');
    expect(container).not.toHaveTextContent('Tickets');
    expect(slots(container, 'ticket-related')).toHaveLength(0);
  });
});

describe('the levers, from can alone', () => {
  it('says a refusal once in place, never as a button', () => {
    const { container } = draw({ item: BEING_ERASED_TICKET });
    expect(slots(container, 'ticket-refusal')).toHaveLength(1);
    expect(within(container).queryByRole('textbox', { name: /^Your (reply|note)$/ })).toBeNull();
    expect(within(container).queryByRole('toolbar')).toBeNull();
  });

  it('answers a ticket the viewing admin filed like anyone’s, with no Erase and no hold', () => {
    const { container } = draw({ item: OWN_TICKET });
    expect(slots(container, 'ticket-refusal')).toHaveLength(0);
    expect(
      within(container).getByRole('textbox', { name: /^Your (reply|note)$/ }),
    ).toBeInTheDocument();
    expect(within(container).getByRole('button', { name: /Resolve/ })).toBeInTheDocument();
    expect(within(container).queryByRole('button', { name: /Erase this conversation/ })).toBeNull();
    expect(within(container).queryByRole('button', { name: /Keep for a legal reason/ })).toBeNull();
  });

  it('draws the dock without Resolve where only resolve is refused', () => {
    const { container } = draw({ item: NO_RESOLVE });
    expect(
      within(container).getByRole('textbox', { name: /^Your (reply|note)$/ }),
    ).toBeInTheDocument();
    expect(within(container).queryByRole('button', { name: /Resolve/ })).toBeNull();
    expect(slots(container, 'ticket-refusal')[0]).toHaveTextContent('Requires the support role');
  });

  it('with one mode, no picker', () => {
    const { container } = draw({ item: NOTES_ONLY });
    expect(within(container).queryByRole('button', { name: 'Reply by email' })).toBeNull();
    expect(within(container).getByRole('button', { name: /Add note/ })).toBeInTheDocument();
  });
});

describe('the dock', () => {
  it('says where a reply goes from and that their answer isn’t read; a note says who reads it', () => {
    const reply = draw({ item: ROB_APPEAL });
    expect(slots(reply.container, 'reply-dock-foot')[0]).toHaveTextContent(
      `Sent from ${SUPPORT_FROM}. Their answer by email isn’t read.`,
    );
    expect(slots(reply.container, 'reply-dock-to')[0]).toHaveTextContent('To Rob Tremblay');
    reply.unmount();
    const note = draw({
      item: ROB_APPEAL,
      draft: { text: '', mode: 'note', signoff: null, sending: false },
    });
    expect(slots(note.container, 'reply-dock-foot')[0]).toHaveTextContent(
      'Seen only by staff who answer support.',
    );
    expect(slots(note.container, 'reply-dock-to')[0]).toHaveTextContent('Staff only');
  });

  it('with no sending address set up, says a reply won’t be sent, before it is written', () => {
    const { container } = draw({ item: NO_SENDER });
    expect(slots(container, 'ticket-no-sender')[0]).toHaveTextContent(
      'No sending address is set up, so a reply won’t be sent',
    );
    expect(container).not.toHaveTextContent('Sent from');
  });

  it('on a test person’s ticket, says a reply is saved and never emailed, before it is written', () => {
    const { container } = draw({ item: SEED_TICKET });
    const foot = slots(container, 'ticket-no-sender')[0];
    expect(foot).toHaveAttribute('data-blocked', 'seed');
    expect(foot).toHaveTextContent('never emailed');
    expect(container).not.toHaveTextContent('Sent from');
  });

  it('draws a note’s Remove from the server’s `remove`, by that note’s id', () => {
    const onRemoveNote = vi.fn();
    const { container } = draw({ item: ROB_APPEAL, onRemoveNote });
    fireEvent.click(within(container).getByRole('button', { name: 'Remove' }));
    expect(onRemoveNote).toHaveBeenCalledWith(ROB_APPEAL.messages[0]?.messageId);
  });

  it('takes each mode’s cap from core, and says words past it in place, the send held', () => {
    const reply = draw({ item: ROB_APPEAL });
    expect(
      within(reply.container).getByRole('textbox', { name: /^Your (reply|note)$/ }),
    ).toHaveAttribute(
      'maxlength',
      // Less the sign-off and its blank line: the two together are the server's cap.
      String(MAX_SUPPORT_REPLY_LENGTH - 'Teagan'.length - 2),
    );
    reply.unmount();
    const onNote = vi.fn();
    const long = 'x'.repeat(MAX_SUPPORT_NOTE_LENGTH + 5);
    const note = draw({
      item: ROB_APPEAL,
      draft: { text: long, mode: 'note', signoff: null, sending: false },
      onNote,
    });
    expect(
      within(note.container).getByRole('textbox', { name: /^Your (reply|note)$/ }),
    ).toHaveAttribute('maxlength', String(MAX_SUPPORT_NOTE_LENGTH));
    expect(slots(note.container, 'reply-dock-check')[0]).toHaveTextContent(
      'A note holds 2,000 characters · this one is 2,005.',
    );
    const send = within(note.container).getByRole('button', { name: /Add note/ });
    expect(send).toBeDisabled();
    fireEvent.click(send);
    expect(onNote).not.toHaveBeenCalled();
  });

  it('⌘⏎ sends only from inside the dock, never from the pane’s other controls', async () => {
    const onReply = vi.fn();
    const { container } = draw({
      item: ROB_APPEAL,
      draft: { text: ' Hi ', mode: 'reply', signoff: null, sending: false },
      onReply,
    });
    const resolve = within(container).getByRole('button', { name: /Resolve/ });
    resolve.focus();
    fireEvent.keyDown(resolve, { key: 'Enter', code: 'Enter', ...MOD });
    await act(async () => {});
    expect(onReply).not.toHaveBeenCalled();
    const field = within(container).getByRole('textbox', { name: /^Your (reply|note)$/ });
    field.focus();
    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter', ...MOD });
    await act(async () => {});
    expect(onReply).toHaveBeenCalledWith('Hi');
  });

  it('is read-only while its send is out, and ⌘⏎ is inert then', async () => {
    const onReply = vi.fn();
    const { container } = draw({
      item: ROB_APPEAL,
      draft: { text: 'Hi', mode: 'reply', signoff: null, sending: false },
      onReply,
      pending: 'reply',
    });
    const field = within(container).getByRole('textbox', { name: /^Your (reply|note)$/ });
    expect(field).toHaveAttribute('readonly');
    field.focus();
    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter', ...MOD });
    await act(async () => {});
    expect(onReply).not.toHaveBeenCalled();
  });

  it('closes a reply with the staffer’s first name, theirs to edit; a note has no sign-off', () => {
    const onDraftSignoff = vi.fn();
    const { container } = draw({ item: ROB_APPEAL, onDraftSignoff });
    const signed = within(container).getByRole('textbox', { name: 'Signed' });
    expect(signed).toHaveValue('Teagan');
    fireEvent.change(signed, { target: { value: 'Teagan and the Gli team' } });
    expect(onDraftSignoff).toHaveBeenCalledWith('Teagan and the Gli team');
    // The field leaves room for it: the two together are the server's cap.
    expect(within(container).getByRole('textbox', { name: 'Your reply' })).toHaveAttribute(
      'maxlength',
      String(MAX_SUPPORT_REPLY_LENGTH - 'Teagan'.length - 2),
    );
    const edited = draw({
      item: ROB_APPEAL,
      draft: { text: '', mode: 'reply', signoff: '', sending: false },
    });
    expect(within(edited.container).getByRole('textbox', { name: 'Signed' })).toHaveValue('');
    const note = draw({
      item: ROB_APPEAL,
      draft: { text: '', mode: 'note', signoff: null, sending: false },
    });
    expect(within(note.container).queryByRole('textbox', { name: 'Signed' })).toBeNull();
  });

  it('wraps long words rather than pushing the pane sideways', () => {
    const { container } = draw({ item: LONG_WORDS });
    expect(slots(container, 'thread-message-body')[0]?.className).toMatch(/break-words/);
  });
});

describe('an emailed ticket', () => {
  it('heads the thread with its subject and its sender, under the mail glyph and never a circle', () => {
    const { container } = draw({ item: SAM_EMAILED });
    expect(
      within(container).getByRole('heading', { name: 'Can’t sign in after changing phones' }),
    ).toHaveAttribute('dir', 'auto');
    const sender = must(slots(container, 'ticket-sender')[0]);
    // A visible label, and the name in quotation marks before the address.
    expect(sender).toHaveTextContent(`From “Sam Ortiz” ${SAM_ADDRESS}`);
    expect(slots(container, 'ticket-sender-label')[0]).toHaveTextContent('From');
    expect(slots(container, 'ticket-sender-label')[0]?.className).not.toMatch(/sr-only/);
    expect(slots(container, 'ticket-sender-name')[0]?.tagName).toBe('BDI');
    expect(slots(container, 'ticket-sender-address')[0]?.tagName).toBe('BDI');
    // The head's kicker still names the lane; nothing to open in People.
    expect(container).toHaveTextContent('Support · other');
    expect(within(container).queryByRole('link', { name: /Open in People/ })).toBeNull();
    const opening = must(container.querySelector<HTMLElement>('[data-opening]'));
    expect(opening.querySelector('[data-slot="thread-message-glyph"]')).not.toBeNull();
    expect(opening.querySelector('[data-slot="thread-message-face"]')).toBeNull();
    expect(slots(container, 'ticket-body')).toHaveLength(0);
  });

  it('links the hint’s handle to the person’s People record, in the console', () => {
    const { container } = draw({ item: SAM_EMAILED });
    const hint = must(slots(container, 'ticket-hint')[0]);
    const link = within(hint).getByRole('link', { name: '@sam' });
    expect(link).toHaveAttribute('href', '/admin/people/p_sam');
    expect(link).not.toHaveAttribute('target');
    expect(hint).toHaveTextContent('The sender check passed.');
  });

  it('draws no hint without a match, the caution alone when the check failed, and a stray mark', () => {
    expect(slots(draw({ item: EMAILED_NO_HINT }).container, 'ticket-hint')).toHaveLength(0);
    const failed = draw({ item: EMAILED_FAILED }).container;
    expect(slots(failed, 'ticket-check-failed')[0]).toHaveTextContent(
      'The sender check failed — treat this as unverified.',
    );
    const stray = draw({ item: EMAILED_STRAY }).container;
    expect(slots(stray, 'ticket-stray')[0]).toHaveTextContent(
      'Sent to a conversation we no longer have.',
    );
    expect(slots(stray, 'ticket-subject')).toHaveLength(0);
  });

  it('folds quoted history closed, and opens it on the toggle', () => {
    const { container } = draw({ item: SAM_EMAILED });
    const opening = must(container.querySelector<HTMLElement>('[data-opening]'));
    const toggle = within(opening).getByRole('button', { name: 'Show quoted text' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(opening).not.toHaveTextContent('It sent a code');
    fireEvent.click(toggle);
    expect(within(opening).getByRole('button', { name: 'Hide quoted text' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(opening).toHaveTextContent('It sent a code');
  });

  it('says each answer’s marks, and folds a bounce and an auto-reply under their lines', () => {
    const { container } = draw({ item: EMAILED_ANSWERS });
    expect(slots(container, 'ticket-different')[0]).toHaveTextContent(
      `From a different addressReplies still go to ${SAM_ADDRESS}.`,
    );
    expect(slots(container, 'ticket-message-check-failed')).toHaveLength(1);
    expect(slots(container, 'ticket-email-cut')[0]).toHaveTextContent('This email was cut to fit.');
    expect(slots(container, 'ticket-attachments')[0]).toHaveTextContent(
      '3 attachments weren’t kept:photo.heic · 2.1 MBnotes.pdf · 85.9 KBlog.bin · 12 B',
    );
    // Each file on its own line, under the lead.
    expect(slots(container, 'ticket-attachment').map((f) => f.textContent)).toEqual([
      'photo.heic · 2.1 MB',
      'notes.pdf · 85.9 KB',
      'log.bin · 12 B',
    ]);
    // Each filename isolated; the address in "Replies still go to" too.
    const names = slots(container, 'ticket-attachment-name');
    expect(names.map((n) => n.tagName)).toEqual(['BDI', 'BDI', 'BDI']);
    expect(slots(container, 'ticket-replies-to')[0]?.querySelector('bdi')).toHaveTextContent(
      SAM_ADDRESS,
    );
    // The answer whose own check failed: the caution, and no mark beside it.
    const failed = must(slots(container, 'ticket-message-check-failed')[0]).closest(
      '[data-slot="ticket-inbound"]',
    );
    expect(failed?.querySelector('[data-slot="ticket-answered-here"]')).toBeNull();
    const [bounce, auto] = slots(container, 'ticket-automated');
    expect(bounce).toHaveTextContent('The reply to this address bounced.');
    expect(auto).toHaveTextContent('An automatic reply came back.');
    expect(bounce).not.toHaveTextContent('Delivery to the following recipient failed');
    fireEvent.click(within(must(bounce)).getByRole('button', { name: 'Show the email' }));
    expect(bounce).toHaveTextContent('Delivery to the following recipient failed');
  });

  it('draws an app ticket’s emailed answers the same way, its replies to the account', () => {
    const { container } = draw({ item: APP_WITH_EMAIL });
    expect(slots(container, 'ticket-inbound')).toHaveLength(2);
    expect(slots(container, 'ticket-different')[0]).toHaveTextContent(
      'Replies still go to the account’s address.',
    );
    expect(slots(container, 'ticket-email-head')).toHaveLength(0);
    expect(slots(container, 'ticket-email-cant-prove')).toHaveLength(0);
  });

  it('docks a reply to the address, with the standing line and the foot for answers', () => {
    const { container } = draw({ item: SAM_EMAILED });
    expect(slots(container, 'reply-dock-to')[0]).toHaveTextContent(`To ${SAM_ADDRESS}`);
    // The address isolated and as stored: never in the label's capitals.
    const address = must(slots(container, 'ticket-dock-address')[0]);
    expect(address.tagName).toBe('BDI');
    expect(address.parentElement?.className).toMatch(/normal-case/);
    expect(slots(container, 'ticket-email-cant-prove')[0]).toHaveTextContent(
      'Email can’t prove who’s writing. For anything about an account — deleting it, exporting data, changing the address, a suspension — point them to the app.',
    );
    expect(slots(container, 'reply-dock-foot')[0]).toHaveTextContent(
      `Sent from ${SUPPORT_FROM}. They can answer by replying to the email.`,
    );
    expect(slots(container, 'ticket-automated-sender')).toHaveLength(0);
    // The check passed and the address is on one account: shown at the side, never attached.
    expect(slots(container, 'ticket-user')[0]).toHaveTextContent(
      'Matched by email address. They weren’t signed in.',
    );
  });

  it('draws the email that opened a ticket whole, one a machine sent too', () => {
    const item = {
      ...EMAILED_AUTOMATED,
      messages: SAM_EMAILED.messages.map((m) =>
        m.inbound?.opening === true
          ? { ...m, inbound: { ...m.inbound, automated: 'autoReply' as const } }
          : m,
      ),
    } as TicketItem;
    const { container } = draw({ item });
    expect(slots(container, 'ticket-automated')).toHaveLength(0);
    expect(container).not.toHaveTextContent('An automatic reply came back');
    expect(container.querySelector('[data-opening]')).toHaveTextContent('Emailed in');
    expect(slots(container, 'ticket-automated-sender')).toHaveLength(1);
  });

  it('says an automated sender above Send, and Send still sends', async () => {
    const onReply = vi.fn();
    const { container } = draw({
      item: EMAILED_AUTOMATED,
      draft: { text: 'Thanks.', mode: 'reply', signoff: null, sending: false },
      onReply,
    });
    const notices = must(slots(container, 'reply-dock-notices')[0]);
    expect(notices.lastElementChild).toHaveTextContent('This looks like an automated sender');
    fireEvent.click(within(container).getByRole('button', { name: /Send reply/ }));
    await act(async () => {});
    expect(onReply).toHaveBeenCalledWith('Thanks.');
  });

  it('never says an automated sender on an app ticket', () => {
    const { container } = draw({ item: APP_AUTOMATED });
    expect(slots(container, 'ticket-automated-sender')).toHaveLength(0);
  });

  it('draws a failed check in the hint as a warning, saying nothing passed', () => {
    const { container } = draw({ item: EMAILED_FAILED_HINT });
    const hint = must(slots(container, 'ticket-hint')[0]);
    expect(hint).toHaveAttribute('data-tone', 'warn');
    expect(container).not.toHaveTextContent(/passed/);
    expect(slots(draw({ item: SAM_EMAILED }).container, 'ticket-hint')[0]).toHaveAttribute(
      'data-tone',
      'default',
    );
  });

  it('says an excerpt is one when the first email is further back than the thread shows', () => {
    const { container } = draw({ item: EMAILED_EXCERPT });
    const body = must(slots(container, 'ticket-body')[0]);
    expect(within(body).getByText(/^This is the start of their first email\./)).toHaveTextContent(
      'This is the start of their first email. The full email is further back than this view shows.',
    );
    expect(slots(container, 'ticket-cut')[0]).toHaveTextContent('Showing the newest 2 of 100+');
    expect(slots(draw({ item: ROB_APPEAL }).container, 'ticket-excerpt')).toHaveLength(0);
  });

  it('draws a ticket from a backend a deploy behind, with none of the emailed fields', () => {
    const { container } = draw({ item: BEFORE_EMAIL_FIELDS });
    expect(slots(container, 'ticket-email-head')).toHaveLength(0);
    expect(slots(container, 'ticket-inbound')).toHaveLength(2);
    expect(slots(container, 'ticket-answered-here')).toHaveLength(0);
    expect(slots(container, 'reply-dock-to')[0]).toHaveTextContent('To Rob Tremblay');
    expect(slots(container, 'reply-dock-foot')[0]).toHaveTextContent(
      'Their answer by email isn’t read.',
    );
  });

  it('draws an emailed message from a backend without image fields: no images, nothing pending', () => {
    const { container } = draw({ item: IMAGES_BEFORE_FIELDS });
    expect(slots(container, 'ticket-inbound').length).toBeGreaterThan(0);
    expect(slots(container, 'email-images')).toHaveLength(0);
    expect(slots(container, 'thread-message-attachments')).toHaveLength(0);
  });

  it('draws a message’s images under its words, with Delete only where the server’s can allows it', () => {
    const onDeleteImage = vi.fn(async () => true);
    const { container, unmount } = draw({ item: EMAILED_IMAGES_PENDING, onDeleteImage });
    const [images] = slots(container, 'thread-message-attachments');
    expect(must(images).querySelector('[data-slot="email-images"]')).not.toBeNull();
    expect(slots(container, 'email-images-pending')[0]).toHaveTextContent(
      '2 images are still being brought in.',
    );
    expect(container.querySelectorAll('[data-email-image-control="delete"]')).toHaveLength(1);
    unmount();
    // Refused for this viewer: no Delete, the refusal said once in place.
    const held = draw({ item: EMAILED_IMAGES_DELETE_REFUSED, onDeleteImage });
    expect([...held.container.querySelectorAll('[data-email-image-control="image"]')]).toHaveLength(
      1,
    );
    expect(held.container.querySelectorAll('[data-email-image-control="delete"]')).toHaveLength(0);
    expect(slots(held.container, 'ticket-refusal')).toHaveLength(1);
  });

  it('keeps a message’s author and words out of analytics', () => {
    const { container } = draw({ item: SAM_EMAILED });
    const parts = [
      ...slots(container, 'thread-message-body'),
      ...slots(container, 'thread-message-name'),
    ];
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) expect(part).toHaveClass('ph-no-capture');
  });

  it('says the own-domain refusal in place, and offers only the note', () => {
    const { container } = draw({ item: EMAILED_OWN_DOMAIN });
    expect(slots(container, 'ticket-refusal')).toHaveLength(1);
    expect(slots(container, 'ticket-refusal')[0]).toHaveTextContent(
      'This address is one of ours, so a reply would only land back in the Inbox.',
    );
    expect(container).not.toHaveTextContent('Nothing was sent');
    expect(slots(container, 'reply-dock')[0]).toHaveAttribute('data-mode', 'note');
  });
});
