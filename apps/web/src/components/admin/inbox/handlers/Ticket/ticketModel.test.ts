import { SUPPORT_NOT_KEPT_WORDS } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { must } from '@/components/kit/storyKit';

import {
  APP_AUTOMATED,
  APP_WITH_EMAIL,
  BEFORE_EMAIL_FIELDS,
  BEING_ERASED,
  BEING_ERASED_TICKET,
  EMAILED_ANSWERS,
  EMAILED_AUTOMATED,
  EMAILED_BANNED,
  EMAILED_EXCERPT,
  EMAILED_FAILED,
  EMAILED_FAILED_BANNED,
  EMAILED_FAILED_HINT,
  EMAILED_FAILED_SUSPENDED,
  EMAILED_NO_HINT,
  EMAILED_NO_INBOUND,
  EMAILED_STRAY,
  EMAILED_SUSPENDED,
  EMAILED_TEN_FILES,
  EVERY_STATE,
  GONE,
  inbound,
  KATE_FEEDBACK,
  LONG_DOUBLE_EXTENSION,
  LONG_THREAD,
  MANY_WHOLE,
  NO_PROFILE,
  NOTES_ONLY,
  OWN_TICKET,
  RESOLVED,
  ROB_APPEAL,
  SAM_ADDRESS,
  SAM_EMAILED,
  SAM_USER,
  SETTLING_REPLY,
  TICKET_NOW,
  TICKET_TZ,
} from './ticketFixtures';
import {
  answersWords,
  askerName,
  askerShown,
  attachmentSlotsOf,
  attachmentsLine,
  attachmentsText,
  authorName,
  automatedSenderShown,
  cutLine,
  dockAddress,
  dockModeOf,
  dockTo,
  emailHeadOf,
  excerptWords,
  type FailedWhy,
  foldOf,
  headTitle,
  hintText,
  inboundView,
  leversOf,
  matchedOf,
  peopleTarget,
  type ReplyStatus,
  replyState,
  replyStateWords,
  signedReply,
  signoffOf,
  signoffShare,
  type TicketItem,
  threadOf,
  ticketLine,
  ticketWhere,
} from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

describe('the head', () => {
  it('names the lane and the category, and links People only for someone here', () => {
    expect(headTitle(ROB_APPEAL)).toBe('Support · account');
    // A camera's owner is that and what they wrote about, unless it was only *other*.
    const about = (ticket: TicketItem['ticket'], wants: 'link_only' | null = 'link_only') =>
      headTitle({ ticket: { ...ticket, camera: { cameraId: 'cam' as never, wants } } });
    // Staff picking the camera says what it's about, not who wrote.
    expect(about(ROB_APPEAL.ticket, null)).toBe('Support · account · lake cam');
    expect(about({ ...ROB_APPEAL.ticket, category: 'other' }, null)).toBe('Support · lake cam');
    expect(about(ROB_APPEAL.ticket)).toBe('Support · account · camera owner');
    expect(about({ ...ROB_APPEAL.ticket, category: 'other' })).toBe('Support · camera owner');
    expect(peopleTarget(ROB_APPEAL)).toBe(ROB_APPEAL.person?.person.userId);
    expect(peopleTarget(GONE)).toBeNull();
    expect(peopleTarget(NO_PROFILE)).toBeNull();
  });

  it('says when and from where the ticket came, never the device block', () => {
    expect(ticketLine(ROB_APPEAL, TICKET_TZ)).toBe(
      'Ticket · 13 Oct 09:12 · from the app · Android 1.4.2',
    );
    expect(ticketLine({ ticket: { ...ROB_APPEAL.ticket, context: null } }, TICKET_TZ)).toBe(
      'Ticket · 13 Oct 09:12',
    );
    expect(
      ticketLine(
        { ticket: { ...ROB_APPEAL.ticket, context: { platform: 'web', appVersion: '2.0' } } },
        TICKET_TZ,
      ),
    ).toBe('Ticket · 13 Oct 09:12 · from the web · 2.0');
    // A build with no version of its own says `web`: said once, not twice.
    expect(ticketLine(KATE_FEEDBACK, TICKET_TZ)).toBe('Ticket · 13 Oct 09:12 · from the web');
  });

  it('a feedback ticket names its category, and where it was sent from as text', () => {
    expect(headTitle(KATE_FEEDBACK)).toBe('Support · feedback');
    expect(ticketWhere(KATE_FEEDBACK)).toBe('/water/mascoma · 1280 × 720');
    const ctx = (context: TicketItem['ticket']['context']) => ({
      ticket: { ...KATE_FEEDBACK.ticket, context },
    });
    expect(ticketWhere(ctx({ platform: 'web', route: '/latest' }))).toBe('/latest');
    expect(ticketWhere(ctx({ platform: 'web', viewport: '390x844' }))).toBe('390 × 844');
    // An app ticket carries neither; a shape the server would never store draws nothing.
    expect(ticketWhere(ROB_APPEAL)).toBeNull();
    expect(ticketWhere(ctx(null))).toBeNull();
    expect(ticketWhere(ctx({ platform: 'web', route: '  ', viewport: 'wide' }))).toBeNull();
  });
});

describe('the thread', () => {
  it('reads the ticket first, then every message oldest to newest, whatever order it came in', () => {
    const entries = threadOf(EVERY_STATE);
    expect(entries[0]).toMatchObject({ kind: 'ticket', body: ROB_APPEAL.ticket.body });
    const times = entries.slice(1).map((e) => (e.kind === 'ticket' ? Number.NaN : e.msg.createdAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(entries).toHaveLength(EVERY_STATE.messages.length + 1);
  });

  it('keeps the order served for messages written in the same instant', () => {
    const same = ROB_APPEAL.messages[0];
    if (same === undefined) throw new Error('fixture');
    const a = { ...same, messageId: 'm_a' as typeof same.messageId };
    const b = { ...same, messageId: 'm_b' as typeof same.messageId };
    const ids = threadOf({ ...ROB_APPEAL, messages: [a, b] }).flatMap((e) =>
      e.kind === 'ticket' ? [] : [e.msg.messageId],
    );
    expect(ids).toEqual(['m_a', 'm_b']);
  });

  it('says an emailed excerpt is only the start of the first email, and further back when cut', () => {
    // Cut before the opening email: the excerpt stands in, saying what it is and where the rest is.
    const [first] = threadOf(EMAILED_EXCERPT);
    expect(first).toMatchObject({ kind: 'ticket', excerpt: 'further' });
    expect(excerptWords('further')).toBe(
      'This is the start of their first email. The full email is further back than this view shows.',
    );
    // Not cut, and no opening message served: only the first sentence is true.
    const whole = threadOf({ ...EMAILED_EXCERPT, messagesCut: false });
    expect(whole[0]).toMatchObject({ kind: 'ticket', excerpt: 'start' });
    expect(excerptWords('start')).toBe('This is the start of their first email.');
    // An app ticket's body is its whole words: nothing said.
    expect(threadOf({ ...ROB_APPEAL, messagesCut: true })[0]).toMatchObject({ excerpt: null });
    expect(excerptWords(null)).toBeNull();
  });

  it('an app ticket reads its body first; an emailed one’s opening message stands in for its excerpt', () => {
    const base = ROB_APPEAL.messages[0] as TicketItem['messages'][number];
    const inbound = (id: string, opening: boolean, createdAt: number) => ({
      ...base,
      messageId: id as typeof base.messageId,
      kind: 'inbound' as const,
      author: null,
      body: opening ? 'The whole first email' : 'A later answer',
      createdAt,
      remove: 'An answer emailed in stays on the thread.',
      reply: null,
      inbound: {
        fromEmail: 'rob@example.com',
        via: null,
        automated: null,
        opening,
        bodyCut: false,
        attachmentsDropped: [],
        images: [],
        imagesPending: 0,
        emailAuth: 'unknown' as const,
        sender: 'unknown' as const,
      },
    });
    // An app ticket, unchanged: its body, then each message.
    const app = threadOf(ROB_APPEAL);
    expect(app[0]).toMatchObject({ kind: 'ticket', body: ROB_APPEAL.ticket.body });
    expect(app).toHaveLength(ROB_APPEAL.messages.length + 1);
    // An emailed ticket: the opening message once, in the excerpt's place, then the rest.
    const t0 = ROB_APPEAL.ticket.createdAt;
    const emailed = threadOf({
      ...ROB_APPEAL,
      messages: [inbound('m_answer', false, t0 + 60_000), inbound('m_open', true, t0)],
    });
    expect(emailed.map((e) => (e.kind === 'ticket' ? 'ticket' : e.msg.messageId))).toEqual([
      'm_open',
      'm_answer',
    ]);
    // Cut before its opening message, an emailed thread draws the excerpt first.
    const cut = threadOf({ ...ROB_APPEAL, messages: [inbound('m_answer', false, t0 + 60_000)] });
    expect(cut[0]).toMatchObject({ kind: 'ticket' });
  });

  it('draws a removed note as a line, never its words', () => {
    const removed = threadOf(EVERY_STATE).filter((e) => e.kind === 'removed');
    expect(removed).toHaveLength(1);
  });

  it('says the thread was cut from the server’s flag and count, never from its length', () => {
    expect(cutLine(LONG_THREAD)).toBe('Showing the newest 100 of 100+ messages');
    // A hundred messages, the read whole: nothing said.
    expect(cutLine(MANY_WHOLE)).toBeNull();
    expect(cutLine(ROB_APPEAL)).toBeNull();
    // A count below what arrived never reads as fewer than shown, and a cut count is a floor.
    expect(cutLine({ ...LONG_THREAD, messageCount: 10 })).toBe(
      'Showing the newest 100 of 100+ messages',
    );
  });
});

describe('names', () => {
  it('never names someone gone or going', () => {
    expect(askerName(ROB_APPEAL)).toBe('Rob Tremblay');
    expect(askerName(GONE)).toBe('A former skater');
    expect(askerShown(GONE)).toBeNull();
    expect(askerName(NO_PROFILE)).toBe('Someone signed in, before their profile was made');
    expect(askerShown(NO_PROFILE)).toBeNull();
    const deleted = {
      ...GONE,
      person: GONE.person && {
        ...GONE.person,
        standing: { status: 'deleted' as const, until: null, by: null },
      },
    };
    expect(askerShown(deleted)).toBeNull();
    expect(authorName(null)).toBe('A former staffer');
    const rob = ROB_APPEAL.person?.person;
    if (rob === undefined) throw new Error('fixture');
    expect(authorName({ ...rob, deleted: true })).toBe('A former staffer');
  });
});

describe('a reply’s state', () => {
  const reply = SETTLING_REPLY.reply;
  if (reply === null) throw new Error('fixture');

  it('counts down while it settles, with the viewer’s cancel, then reads sending — never sent', () => {
    expect(replyState(reply, TICKET_NOW)).toEqual({
      kind: 'settling',
      seconds: 42,
      canCancel: true,
    });
    // The server's sentence: no cancel for this viewer, whatever the countdown says.
    expect(replyState({ ...reply, cancel: 'Sent replies can’t be unsent.' }, TICKET_NOW)).toEqual({
      kind: 'settling',
      seconds: 42,
      canCancel: false,
    });
    expect(replyStateWords(replyState(reply, TICKET_NOW))).toBe('Sending in 42 s');
    expect(replyState(reply, reply.sendAfter)).toEqual({ kind: 'sending' });
    expect(replyStateWords(replyState(reply, reply.sendAfter + 5_000))).toBe('Sending now');
  });

  it('says a failed reply was not sent, and why, by class', () => {
    const words = (failedWhy: FailedWhy | null) =>
      replyStateWords(replyState({ ...reply, status: 'failed', failedWhy }, TICKET_NOW));
    expect(words('unconfigured')).toBe('Not sent · no sending address or email service is set up');
    expect(words('seed')).toMatch(/^Not sent · a test person/);
    expect(words('noAddress')).toBe('Not sent · there is no email address for them');
    expect(words('sendFailed')).toBe(
      'Not sent · the email service didn’t take it, or its send never ran',
    );
    // An outcome nobody knows is neither sent nor not sent.
    expect(words('outcomeUnknown')).toBe(
      'Sending didn’t finish · it may or may not have been sent',
    );
    expect(words('outcomeUnknown')).not.toMatch(/^(Sent|Not sent)/);
    expect(words(null)).toBe('Not sent · the reason wasn’t recorded');
  });

  it('reads as sent only when the server said sent (property)', () => {
    const statuses: ReplyStatus[] = ['settling', 'sent', 'canceled', 'failed'];
    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.integer({ min: -10 * 60_000, max: 10 * 60_000 }),
        fc.option(fc.integer({ min: 0, max: 2 ** 41 }), { nil: null }),
        fc.constantFrom('unconfigured', 'seed', 'noAddress', 'sendFailed', null),
        (status, offset, sentAt, failedWhy) => {
          const words = replyStateWords(
            replyState(
              { ...reply, status, sentAt, failedWhy: failedWhy as never },
              reply.sendAfter + offset,
            ),
            TICKET_TZ,
          );
          expect(/^Sent\b/.test(words)).toBe(status === 'sent');
          if (status === 'failed') expect(words.startsWith('Not sent')).toBe(true);
          if (status === 'canceled') expect(words).toMatch(/never sent/);
        },
      ),
    );
  });

  it('writes the sent time in the reader’s zone', () => {
    const sent = replyState({ ...reply, status: 'sent', sentAt: reply.sendAfter }, TICKET_NOW);
    expect(replyStateWords(sent, TICKET_TZ)).toBe('Sent · 14 Oct 12:00');
    expect(replyStateWords({ kind: 'sent', at: null })).toBe('Sent');
  });
});

describe('the levers, from can alone', () => {
  it('draws a verb allowed, says a refusal once, and draws nothing for a verb absent', () => {
    expect(leversOf(ROB_APPEAL)).toEqual({
      modes: ['reply', 'note'],
      resolve: true,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [],
    });
    expect(leversOf(BEING_ERASED_TICKET)).toEqual({
      modes: [],
      resolve: false,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [BEING_ERASED],
    });
    // A ticket the viewing admin filed: every answer drawn, its Erase and hold not, nothing said.
    expect(leversOf(OWN_TICKET)).toEqual({
      modes: ['reply', 'note'],
      resolve: true,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [],
    });
    expect(leversOf(RESOLVED)).toMatchObject({ modes: [], resolve: false, reopen: true });
    expect(leversOf(NOTES_ONLY).modes).toEqual(['note']);
    expect(leversOf({ can: {} })).toEqual({
      modes: [],
      resolve: false,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [],
    });
  });

  it('draws an image’s Delete where allowed, and says its refusal once with the rest', () => {
    const OWN = 'This came from your own email address.';
    expect(leversOf({ can: { reopen: null, deleteImage: null } })).toMatchObject({
      reopen: true,
      deleteImage: true,
      refusals: [],
    });
    // Its own-address refusal is the same sentence as the others': said once.
    expect(leversOf({ can: { reply: OWN, note: OWN, resolve: OWN, deleteImage: OWN } })).toEqual({
      modes: [],
      resolve: false,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [OWN],
    });
    // An admin's own conversation: every answer drawn, its Erase and hold not, and nothing said.
    expect(
      leversOf({ can: { reply: null, note: null, resolve: null, erase: OWN, hold: OWN } }),
    ).toEqual({
      modes: ['reply', 'note'],
      resolve: true,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [],
    });
    // Alone (a resolved ticket's), it is said too.
    expect(leversOf({ can: { reopen: null, deleteImage: OWN } }).refusals).toEqual([OWN]);
  });

  it('draws Erase to an admin only, and never says its refusal in place', () => {
    const ADMIN_ONLY = 'Only admins can erase a conversation.';
    expect(leversOf({ can: { reopen: null, erase: null } })).toMatchObject({
      reopen: true,
      erase: true,
      refusals: [],
    });
    expect(
      leversOf({ can: { reply: null, note: null, resolve: null, erase: ADMIN_ONLY } }),
    ).toEqual({
      modes: ['reply', 'note'],
      resolve: true,
      reopen: false,
      deleteImage: false,
      erase: false,
      hold: false,
      liftHold: false,
      refusals: [],
    });
  });

  it('draws Keep or Lift to an admin only, and never says a hold’s refusal in place', () => {
    const HELD =
      'This conversation is kept for a legal reason. An admin has to lift the hold first.';
    expect(leversOf({ can: { reopen: null, erase: null, hold: null } })).toMatchObject({
      hold: true,
      liftHold: false,
      refusals: [],
    });
    // Kept: Lift for an admin, Erase refused and not said; a moderator's levers are simply absent.
    expect(leversOf({ can: { reopen: null, erase: HELD, liftHold: null } })).toMatchObject({
      erase: false,
      hold: false,
      liftHold: true,
      refusals: [],
    });
    expect(
      leversOf({ can: { reopen: null, liftHold: 'Only admins can place or lift a legal hold.' } }),
    ).toMatchObject({ liftHold: false, refusals: [] });
  });

  it('says how many conversations an erase takes, and a count that stopped as a floor', () => {
    expect(W.eraseTitle(1, false)).toBe('Erase this conversation for good?');
    expect(W.eraseTitle(3, false)).toBe('Erase all 3 conversations with this address for good?');
    expect(W.eraseTitle(50, true)).toBe('Erase all 50+ conversations with this address for good?');
    expect(W.erased(1, false)).toBe('Conversation erased.');
    expect(W.erased(3, false)).toBe('3 conversations erased.');
    expect(W.erased(50, true)).toBe('50+ conversations erased.');
    // The body follows the title: "on it" for one, "on them" for several or a floor.
    expect(W.eraseBody(1, false)).toBe(
      'Every message on it goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.',
    );
    for (const [n, capped] of [
      [3, false],
      [50, true],
    ] as const) {
      expect(W.eraseBody(n, capped)).toBe(
        'Every message on them goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.',
      );
    }
    for (const words of [
      W.erase,
      W.eraseBody(1, false),
      W.eraseBody(2, false),
      W.eraseConfirm,
      W.eraseTitle(2, false),
    ]) {
      expect(words).not.toMatch(/\b(D\d+|ice|safe)\b|§/);
    }
  });

  it('keeps the mode chosen while it is allowed, else the first that is', () => {
    expect(dockModeOf('note', ['reply', 'note'])).toBe('note');
    expect(dockModeOf('reply', ['note'])).toBe('note');
    expect(dockModeOf('reply', [])).toBeNull();
  });
});

describe('an emailed ticket’s head', () => {
  const WARN =
    'Anyone can fake a sender, so don’t change anything on the account from an email alone.';

  it('is nothing on an app ticket', () => {
    expect(emailHeadOf(ROB_APPEAL)).toBeNull();
  });

  it('says the subject, the name beside the address, and the hint with the check passed', () => {
    const head = must(emailHeadOf(SAM_EMAILED));
    expect(head).toMatchObject({
      subject: 'Can’t sign in after changing phones',
      name: 'Sam Ortiz',
      address: SAM_ADDRESS,
      caution: false,
      stray: false,
    });
    const hint = must(head.hint);
    expect(hint.profileId).toBe('p_sam');
    expect(hint.handle).toBe('@sam');
    expect(hintText(hint)).toBe(
      `This address is on @sam’s account. ${WARN} The sender check passed.`,
    );
  });

  it('says a failed check once: in the hint when there is one, else on its own line', () => {
    const alone = must(emailHeadOf(EMAILED_FAILED));
    expect(alone.caution).toBe(true);
    expect(alone.hint).toBeNull();
    const inHint = must(emailHeadOf(EMAILED_FAILED_HINT));
    expect(inHint.caution).toBe(false);
    expect(hintText(must(inHint.hint))).toBe(
      `This address is on @sam’s account. ${WARN} The sender check failed — treat this as unverified.`,
    );
  });

  it('draws a failed check’s hint as a warning, on any standing, and never says “passed”', () => {
    for (const [item, standing] of [
      [EMAILED_FAILED_HINT, ''],
      [EMAILED_FAILED_SUSPENDED, ', which is suspended'],
      [EMAILED_FAILED_BANNED, ', which is banned'],
    ] as const) {
      const hint = must(emailHeadOf(item)?.hint);
      expect(hint.failed).toBe(true);
      expect(hintText(hint)).toBe(
        `This address is on @sam’s account${standing}. ${WARN} The sender check failed — treat this as unverified.`,
      );
      expect(hintText(hint)).not.toMatch(/passed/);
    }
    expect(must(emailHeadOf(SAM_EMAILED)?.hint).failed).toBe(false);
  });

  it('says a suspended or banned account, and an unknown check adds nothing', () => {
    expect(hintText(must(emailHeadOf(EMAILED_SUSPENDED)?.hint))).toBe(
      `This address is on @sam’s account, which is suspended. ${WARN} The sender check passed.`,
    );
    expect(hintText(must(emailHeadOf(EMAILED_BANNED)?.hint))).toBe(
      `This address is on @sam’s account, which is banned. ${WARN} The sender check passed.`,
    );
    const unknown = {
      ...SAM_EMAILED,
      ticket: {
        ...SAM_EMAILED.ticket,
        email: { ...must(SAM_EMAILED.ticket.email), emailAuth: 'unknown' as const },
      },
    };
    expect(hintText(must(emailHeadOf(unknown)?.hint))).toBe(
      `This address is on @sam’s account. ${WARN}`,
    );
  });

  it('names an account with no handle as an account', () => {
    const email = must(SAM_EMAILED.ticket.email);
    const bare = {
      ...SAM_EMAILED,
      ticket: {
        ...SAM_EMAILED.ticket,
        email: { ...email, account: { ...must(email.account), username: '' } },
      },
    };
    const hint = must(emailHeadOf(bare)?.hint);
    expect(hint.handle).toBe('an account');
    expect(hintText(hint)).toBe(`This address is on an account. ${WARN} The sender check passed.`);
  });

  it('draws no hint line without a match, and a stray with neither subject nor name', () => {
    expect(emailHeadOf(EMAILED_NO_HINT)).toMatchObject({ hint: null, caution: false });
    expect(emailHeadOf(EMAILED_STRAY)).toMatchObject({
      stray: true,
      subject: null,
      name: null,
      address: SAM_ADDRESS,
    });
  });

  it('shows a name only beside an address, and never the address twice', () => {
    const email = must(SAM_EMAILED.ticket.email);
    const withEmail = (over: Partial<typeof email>) => ({
      ...SAM_EMAILED,
      ticket: { ...SAM_EMAILED.ticket, email: { ...email, ...over } },
    });
    expect(emailHeadOf(withEmail({ fromEmail: null }))).toMatchObject({
      name: null,
      address: 'The sender',
    });
    expect(emailHeadOf(withEmail({ fromName: SAM_ADDRESS.toUpperCase() }))?.name).toBeNull();
    expect(emailHeadOf(withEmail({ fromName: '   ', subject: '  ' }))).toMatchObject({
      name: null,
      subject: null,
    });
  });

  it('names an emailed ticket’s sender by address in the thread and in the dock', () => {
    expect(askerName(SAM_EMAILED)).toBe(SAM_ADDRESS);
    expect(dockTo(SAM_EMAILED)).toBe(`To ${SAM_ADDRESS}`);
    const email = must(SAM_EMAILED.ticket.email);
    const none = {
      ...SAM_EMAILED,
      ticket: { ...SAM_EMAILED.ticket, email: { ...email, fromEmail: null } },
    };
    expect(askerName(none)).toBe('The sender');
    expect(dockTo(none)).toBe('To the person who wrote in');
    expect(dockTo(ROB_APPEAL)).toBe('To Rob Tremblay');
    expect(dockTo(GONE)).toBe('To the person who wrote in');
  });

  it('says whether their emailed answer comes back', () => {
    expect(answersWords(SAM_EMAILED)).toBe('They can answer by replying to the email.');
    expect(answersWords(EMAILED_NO_INBOUND)).toBe('Their answer by email isn’t read.');
  });

  it('says an automated sender only on an emailed ticket the server says looks automated', () => {
    expect(automatedSenderShown(EMAILED_AUTOMATED)).toBe(true);
    expect(automatedSenderShown(SAM_EMAILED)).toBe(false);
    // An app ticket never, whatever the server said.
    expect(automatedSenderShown(APP_AUTOMATED)).toBe(false);
  });

  it('reads a backend a deploy behind, with none of the emailed fields, as an app ticket', () => {
    const item = BEFORE_EMAIL_FIELDS;
    expect(item.ticket.email).toBeUndefined();
    expect(emailHeadOf(item)).toBeNull();
    expect(askerName(item)).toBe('Rob Tremblay');
    expect(dockAddress(item)).toBeNull();
    expect(dockTo(item)).toBe('To Rob Tremblay');
    expect(answersWords(item)).toBe('Their answer by email isn’t read.');
    expect(automatedSenderShown(item)).toBe(false);
    expect(threadOf(item)[0]).toMatchObject({ kind: 'ticket', excerpt: null });
    // An answer with no check and no sender read: no mark, no caution.
    const answer = must(item.messages.find((m) => m.inbound !== null)?.inbound);
    expect(answer.sender).toBeUndefined();
    expect(inboundView(item, answer)).toMatchObject({ mark: null, caution: false });
  });
});

describe('an emailed message', () => {
  const byId = (item: TicketItem, id: string) => {
    const m = must(item.messages.find((x) => x.messageId === id));
    return inboundView(item, must(m.inbound));
  };

  it('marks an answer through its reply link from the ticket’s address, and nothing else', () => {
    expect(byId(SAM_EMAILED, 'm_in_answer').mark).toEqual({ kind: 'answeredHere' });
    // The opening email is the conversation's own: no mark, and its check is the head's.
    expect(byId(SAM_EMAILED, 'm_in_opening')).toMatchObject({
      opening: true,
      mark: null,
      caution: false,
      author: SAM_ADDRESS,
    });
    // A chain match, an unknown sender and automated mail carry no mark.
    expect(byId(EMAILED_ANSWERS, 'm_in_chain').mark).toBeNull();
    expect(byId(EMAILED_ANSWERS, 'm_in_bounce')).toMatchObject({ mark: null, automated: 'bounce' });
    expect(byId(EMAILED_ANSWERS, 'm_in_auto')).toMatchObject({
      mark: null,
      automated: 'autoReply',
    });
    // An opening email with no address of its own reads the ticket's, else "The sender".
    const bare = must(inbound('o', 0, 'x', { opening: true, fromEmail: null }).inbound);
    expect(inboundView(SAM_EMAILED, bare).author).toBe(SAM_ADDRESS);
    expect(inboundView(ROB_APPEAL, bare).author).toBe('The sender');
    const unknown = inbound('u', 0, 'x', { sender: 'unknown' });
    expect(inboundView(SAM_EMAILED, must(unknown.inbound)).mark).toBeNull();
  });

  it('vouches for an answer from this address only when its own sender check didn’t fail', () => {
    const answer = (emailAuth: 'pass' | 'unknown' | 'fail') =>
      inboundView(SAM_EMAILED, must(inbound('a', 0, 'x', { emailAuth }).inbound));
    expect(answer('pass')).toMatchObject({ mark: { kind: 'answeredHere' }, caution: false });
    expect(answer('unknown')).toMatchObject({ mark: { kind: 'answeredHere' }, caution: false });
    // Failed: the caution, and no mark — never both on one message.
    expect(answer('fail')).toMatchObject({ mark: null, caution: true });
  });

  it('flags a different address and says where replies still go', () => {
    expect(byId(EMAILED_ANSWERS, 'm_in_different')).toMatchObject({
      author: 'alex@example.test',
      mark: {
        kind: 'different',
        repliesTo: `Replies still go to ${SAM_ADDRESS}.`,
        address: SAM_ADDRESS,
      },
    });
    expect(byId(APP_WITH_EMAIL, 'm_in_rob_other').mark).toEqual({
      kind: 'different',
      repliesTo: 'Replies still go to the account’s address.',
      address: null,
    });
    const email = must(SAM_EMAILED.ticket.email);
    const none = {
      ...SAM_EMAILED,
      ticket: { ...SAM_EMAILED.ticket, email: { ...email, fromEmail: null } },
    };
    const different = must(inbound('d', 0, 'x', { sender: 'different', fromEmail: null }).inbound);
    expect(inboundView(none, different)).toMatchObject({
      author: 'The sender',
      mark: {
        kind: 'different',
        repliesTo: 'Replies still go to the ticket’s own address.',
        address: null,
      },
    });
  });

  it('says its own failed check, its cut and what was not kept', () => {
    expect(byId(EMAILED_ANSWERS, 'm_in_failed').caution).toBe(true);
    const cut = byId(EMAILED_ANSWERS, 'm_in_cut');
    expect(cut.cut).toBe(true);
    expect(attachmentsText(must(cut.attachments))).toBe(
      [
        '3 attachments weren’t kept:',
        'photo.heic · 2.1 MB',
        'notes.pdf · 85.9 KB',
        'log.bin · 12 B',
      ].join('\n'),
    );
    expect(byId(SAM_EMAILED, 'm_in_answer')).toMatchObject({ cut: false, attachments: null });
  });

  it('lists what wasn’t kept by name and size, a line each, and says a full list is a floor', () => {
    expect(attachmentsLine([])).toBeNull();
    const one = must(
      attachmentsLine([{ filename: 'notes.pdf', contentType: 'application/pdf', size: 2_202_010 }]),
    );
    expect(attachmentsText(one)).toBe('1 attachment wasn’t kept:\nnotes.pdf · 2.1 MB');
    // Each file as its own part, so its name is drawn isolated; never its kind.
    expect(one.files).toEqual([{ name: 'notes.pdf', size: '2.1 MB', why: null }]);
    const two = must(
      attachmentsLine([
        { filename: 'a.pdf', contentType: 'application/pdf', size: 12 },
        { filename: 'b.heic', contentType: 'image/heic', size: 88_000 },
      ]),
    );
    expect(attachmentsText(two)).toBe(
      '2 attachments weren’t kept:\na.pdf · 12 B\nb.heic · 85.9 KB',
    );
    // Email in lists ten at most and keeps no total: ten is "10 or more"; nine is nine.
    const files = must(EMAILED_TEN_FILES.messages[1]?.inbound).attachmentsDropped;
    const ten = must(attachmentsLine(files));
    expect(ten.lead).toBe('10 or more attachments weren’t kept:');
    expect(must(attachmentsLine(files.slice(0, 9))).lead).toBe('9 attachments weren’t kept:');
    // A name is kept whole, its second extension included; a size the email didn't give, unsaid.
    expect(ten.files[0]).toEqual({ name: LONG_DOUBLE_EXTENSION, size: '46.9 KB', why: null });
    expect(ten.files[1]).toEqual({ name: 'unknown-size.txt', size: null, why: null });
    expect(attachmentsText(ten)).toContain(
      `\n${LONG_DOUBLE_EXTENSION} · 46.9 KB\nunknown-size.txt\n`,
    );
  });

  it('says why each image wasn’t kept, in core’s words — and nothing for a file listed without one', () => {
    const line = must(
      attachmentsLine([
        { filename: 'big.jpg', contentType: 'image/jpeg', size: 30_000_000, why: 'tooLarge' },
        { filename: 'sixth.png', contentType: 'image/png', size: 0, why: 'tooMany' },
        { filename: 'gone.heic', contentType: 'image/heic', size: 2_202_010, why: 'removed' },
        { filename: 'notes.pdf', contentType: 'application/pdf', size: 12 },
      ]),
    );
    expect(attachmentsText(line)).toBe(
      [
        '4 attachments weren’t kept:',
        'big.jpg · 28.6 MB · Too large to keep',
        // An unknown size says no size, and still its reason.
        'sixth.png · Only the first five images are kept',
        'gone.heic · 2.1 MB · Deleted by staff',
        'notes.pdf · 12 B',
      ].join('\n'),
    );
  });

  it('says every reason core has, word for word', () => {
    for (const [why, words] of Object.entries(SUPPORT_NOT_KEPT_WORDS)) {
      const line = must(
        attachmentsLine([
          {
            filename: 'f.jpg',
            contentType: 'image/jpeg',
            size: 1,
            why: why as keyof typeof SUPPORT_NOT_KEPT_WORDS,
          },
        ]),
      );
      expect(line.files[0]?.why).toBe(words);
    }
  });

  it('folds the quoted history under the fresh words, and never folds an email to nothing', () => {
    const body = 'Thanks!\n\nOn Sun, Sam wrote:\n> the old words\n> more';
    const fold = foldOf(body);
    // The attribution line goes with what it introduces.
    expect(fold.fresh).toBe('Thanks!');
    expect(fold.quoted).toBe('On Sun, Sam wrote:\n> the old words\n> more');
    // Nothing quoted: the whole body. Nothing fresh: the whole body, unfolded.
    expect(foldOf('Just words.')).toEqual({ fresh: 'Just words.', quoted: null });
    expect(foldOf('> only a quote\n> here')).toEqual({
      fresh: '> only a quote\n> here',
      quoted: null,
    });
  });

  it('keeps every word of the body across the fold', () => {
    fc.assert(
      fc.property(fc.string(), (body) => {
        const { fresh, quoted } = foldOf(body);
        if (quoted === null) return fresh === body;
        // What the fold shows is the body less whitespace at the seam.
        return body.replace(/\s+/gu, '') === `${fresh}${quoted}`.replace(/\s+/gu, '');
      }),
    );
  });
});

describe('a reply’s sign-off', () => {
  it('is the staffer’s edit, else their first name; sent as its own last paragraph', () => {
    const item = { replySignoff: 'Teagan' } as TicketItem;
    expect(signoffOf({ signoff: null }, item)).toBe('Teagan');
    expect(signoffOf({ signoff: '  Teagan and the team ' }, item)).toBe('Teagan and the team');
    expect(signoffOf({ signoff: '' }, item)).toBe('');
    expect(signoffOf({ signoff: null }, { replySignoff: null } as TicketItem)).toBe('');
    expect(signedReply('Hi', 'Teagan')).toBe('Hi\n\nTeagan');
    expect(signedReply('Hi', '')).toBe('Hi');
    expect(signoffShare('Teagan')).toBe(8);
    expect(signoffShare('')).toBe(0);
  });
});

describe('the not-kept count beside images', () => {
  it('a not-kept list cut to leave the images their slots is a floor too: 5 images and 7 files, 2 and 12', () => {
    // The lead's own spacing before its list is the view's; the words are what is checked.
    const pdfs = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        filename: `f${i}.pdf`,
        contentType: 'application/pdf',
        size: 12,
      }));
    // Five images kept or coming: filing listed five of the seven files, so "5" would be false.
    const five = { attachmentsDropped: pdfs(5), images: [], imagesPending: 5 };
    expect(attachmentSlotsOf(five)).toBe(10);
    expect(
      must(attachmentsLine(five.attachmentsDropped, attachmentSlotsOf(five))).lead.trim(),
    ).toBe('5 or more attachments weren’t kept:');
    // Two images: eight of the twelve files listed.
    const two = { attachmentsDropped: pdfs(8), images: [], imagesPending: 2 };
    expect(must(attachmentsLine(two.attachmentsDropped, attachmentSlotsOf(two))).lead.trim()).toBe(
      '8 or more attachments weren’t kept:',
    );
    // Room to spare: the count is exact.
    const short = { attachmentsDropped: pdfs(3), images: [], imagesPending: 2 };
    expect(
      must(attachmentsLine(short.attachmentsDropped, attachmentSlotsOf(short))).lead.trim(),
    ).toBe('3 attachments weren’t kept:');
    // Five images already kept, none coming: the kept take their slots as the coming do.
    const kept = {
      attachmentsDropped: pdfs(5),
      images: Array.from({ length: 5 }, () => ({}) as never),
      imagesPending: 0,
    };
    expect(attachmentSlotsOf(kept)).toBe(10);
    expect(
      must(attachmentsLine(kept.attachmentsDropped, attachmentSlotsOf(kept))).lead.trim(),
    ).toBe('5 or more attachments weren’t kept:');
    // A view from before images counts its list alone.
    expect(attachmentSlotsOf({ attachmentsDropped: pdfs(4) })).toBe(4);
    // And the message's own view counts its images' slots.
    const opening = must(inbound('o', 0, 'x', { opening: true }).inbound);
    const view = inboundView(SAM_EMAILED, { ...opening, ...five });
    expect(must(view.attachments).lead.trim()).toBe('5 or more attachments weren’t kept:');
  });
});

describe('matchedOf (D480): the account an emailed ticket’s side shows', () => {
  it('is the server’s matched account on an emailed ticket nobody owns', () => {
    expect(matchedOf(SAM_EMAILED)).toBe(SAM_USER);
  });

  it('is none for an app ticket, whatever came with it: its filer is its person', () => {
    expect(matchedOf({ ...ROB_APPEAL, matchedPerson: SAM_USER })).toBeNull();
    expect(matchedOf({ ...NO_PROFILE, matchedPerson: SAM_USER })).toBeNull();
  });

  it('is none when the server sent none, or an account gone or going', () => {
    expect(matchedOf({ ...SAM_EMAILED, matchedPerson: undefined })).toBeNull();
    expect(matchedOf({ ...SAM_EMAILED, matchedPerson: null })).toBeNull();
    for (const status of ['deleted', 'leaving'] as const) {
      const standing = { status, until: null, by: null };
      expect(matchedOf({ ...SAM_EMAILED, matchedPerson: { ...SAM_USER, standing } })).toBeNull();
    }
    const deleted = { ...SAM_USER, person: { ...SAM_USER.person, deleted: true } };
    expect(matchedOf({ ...SAM_EMAILED, matchedPerson: deleted })).toBeNull();
  });
});
