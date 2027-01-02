import type { Id, TableNames } from '@skating/convex/dataModel';
import {
  INBOUND_ATTACHMENTS_ONLY_BODY,
  SUPPORT_STAFF_BEFORE_SEND,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
} from '@skating/core';
import {
  FIVE_IMAGES,
  HEIC_PHOTO,
  keptImage,
  LONG_IMAGE_NAME,
  LONGEST_TAKEN,
  SHORE_JPEG,
  TURNED_WEBP,
} from '../../blocks/emailImages/imageFixtures';
import type { EmailImage } from '../../blocks/emailImages/imageModel';
import type { InboxItemView } from '../../list/inboxTypes';
import { at, BOARD_NOW, BOARD_ZONE, KATE, MATT, ROB, SARAH, TEAGAN } from '../Flag/flagFixtures';
import type { AuthorBlockData } from '../Flag/flagTypes';
import type { TicketEmail, TicketItem, TicketMessage, TicketPerson } from './ticketModel';

/**
 * **Board 2.8's tickets, as `inbox.item` returns them** (S6's `ticket` variant) — for
 * stories and tests only (`fixturesStayInStories.test.ts`). The board's appeal from Rob Tremblay
 * with Matt's note, and every other state a ticket's thread and levers can be in, each with the
 * `can` its viewer would be answered.
 *
 * **Ids that would catch the wrong one.** Every id is distinct and named for what it is — the item
 * (`i_…`), the ticket (`tk_…`), the person (`p_…`), each message (`m_…`) — so a write sent with the
 * item's id, the person's or another ticket's fails its test; and the second ticket
 * ({@link KATE_BUG}) is the one a test opens *after* the first, so a write that kept the first
 * item's ids is caught.
 */

const id = <T extends TableNames>(s: string) => s as Id<T>;

export const TICKET_NOW = BOARD_NOW;
export const TICKET_TZ = BOARD_ZONE;
export const SUPPORT_FROM = 'support@skate.report';

const ref = (p: typeof ROB): TicketPerson => ({
  userId: p.userId,
  displayName: p.displayName,
  username: p.username,
  deleted: p.deleted,
  isStaff: p.isStaff,
});

/** Rob, suspended until 15 Oct by Matt; 14 reports, 2 contradicted; one open flag. */
export const ROB_USER: AuthorBlockData = {
  person: ROB,
  standing: { status: 'suspended', until: at(10, 15, 12), by: ref(MATT) },
  reports: { count: 14, capped: false },
  contradicted: { count: 2, capped: false },
  contradictedReports: [],
  priorActioned: { count: 1, capped: false, lastAt: at(10, 11, 9) },
  openFlags: { count: 1, capped: false },
  restrictions: [],
};

/** Every verb an open ticket's viewer with support's write is allowed. */
export const OPEN_CAN = { reply: null, note: null, resolve: null };

/** The server's sentences a message's levers refuse with (`lib/supportThread`). */
export const NOT_A_NOTE = 'Only a note is removed; a reply is canceled while it settles.';
export const SENT_REFUSAL = 'Sent replies can’t be unsent.';
export const UNSENT_REFUSAL = 'This reply wasn’t sent, so there is nothing to cancel.';
export const CANCELED_REFUSAL = 'This reply was already canceled.';
/** An Erase is running on the conversation: nothing more is written to it, an undo included. */
export const BEING_ERASED = SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_erasing;

/** What a reply's `cancel` says in each state: `null` only while it settles. */
const cancelOf = (status: NonNullable<TicketMessage['reply']>['status']): string | null =>
  status === 'settling'
    ? null
    : status === 'sent'
      ? SENT_REFUSAL
      : status === 'canceled'
        ? CANCELED_REFUSAL
        : UNSENT_REFUSAL;

let n = 0;
const message = (
  kind: 'note' | 'reply',
  author: typeof ROB,
  createdAt: number,
  body: string,
  reply: Partial<NonNullable<TicketMessage['reply']>> | null = null,
  removedAt: number | null = null,
): TicketMessage => {
  const status = reply?.status ?? 'sent';
  return {
    messageId: id<'supportMessages'>(`m_${kind}_${++n}`),
    kind,
    author: ref(author),
    // A removed note's words are never served (its undo puts them back).
    body: removedAt === null ? body : null,
    createdAt,
    removedAt,
    remove:
      kind === 'note' ? (removedAt === null ? null : 'This note was already removed.') : NOT_A_NOTE,
    reply:
      kind === 'note'
        ? null
        : {
            status,
            sendAfter: createdAt + 60_000,
            sentAt: createdAt + 61_000,
            failedWhy: null,
            cancel: cancelOf(status),
            ...reply,
          },
    inbound: null,
  };
};

/** Rob's flags on 2.8's *Related*: the open one in Safety, and the one actioned on 11 Oct. */
export const ROB_FLAGS: TicketItem['related']['flags'] = [
  {
    flagId: id<'contentFlags'>('f_rob_open'),
    reason: 'unsafe_false_report',
    targetType: 'report',
    status: 'open',
    createdAt: at(10, 13, 8),
    resolvedAt: null,
  },
  {
    flagId: id<'contentFlags'>('f_rob_actioned'),
    reason: 'unsafe_false_report',
    targetType: 'report',
    status: 'actioned',
    createdAt: at(10, 9, 8),
    resolvedAt: at(10, 11, 9),
  },
];

/** 2.8's note, as the board draws it. */
export const MATT_NOTE = message(
  'note',
  MATT,
  at(10, 13, 10, 20),
  'Suspended after the first unsafe flag was actioned on 11 Oct; that report is hidden. A second flag on his 10 Oct Mascoma report is still open in Safety. Decide that one there, not here.',
);

/** 2.8 as the board draws it: Rob's appeal and Matt's staff note. */
export const ROB_APPEAL = {
  itemId: id<'inboxItems'>('i_ticket_rob'),
  lane: 'support',
  facet: 'account',
  filedAt: at(10, 13, 9, 12),
  lastActivityAt: at(10, 13, 10, 20),
  memberCount: 1,
  memberCountIsFloor: false,
  can: OPEN_CAN,
  canCode: {},
  decided: null,
  kind: 'ticket',
  ticket: {
    ticketId: id<'supportTickets'>('tk_rob_appeal'),
    category: 'account',
    body: 'The suspension says my reports are false. I measured where I drilled, not where anyone else did. If I’m wrong about the south end, fine, but I didn’t lie and I want that off my account.',
    createdAt: at(10, 13, 9, 12),
    status: 'open',
    context: { platform: 'android', appVersion: '1.4.2', deviceModel: 'Pixel 8' },
    resolvedAt: null,
    resolvedBy: null,
    email: null,
    newAnswerAt: null,
    repliedAt: null,
    legalHold: null,
    camera: null,
    replyTo: null,
  },
  messages: [MATT_NOTE],
  messagesCut: false,
  messageCount: 1,
  replyFrom: SUPPORT_FROM,
  replySignoff: 'Teagan',
  replyBlocked: null,
  answersByEmail: false,
  senderAutomated: false,
  personTickets: { total: 2, resolved: 1, capped: false },
  person: ROB_USER,
  related: { flags: ROB_FLAGS, capped: false },
} satisfies TicketItem as TicketItem;

/** A ticket nobody has answered yet: its words alone. */
export const UNANSWERED = {
  ...ROB_APPEAL,
  messages: [],
  messageCount: 0,
} as TicketItem;

/** The viewer's own reply, 42 s from sending: its Cancel (`support.cancelReply`). */
export const SETTLING_REPLY = message(
  'reply',
  TEAGAN,
  TICKET_NOW - 18_000,
  'Thanks for writing. The suspension lifts on its own on 15 Oct. The open flag on your Mascoma report is being reviewed separately and you’ll hear the outcome.',
  {
    status: 'settling',
    sendAfter: TICKET_NOW + 42_000,
    sentAt: null,
  },
);

export const WITH_SETTLING = {
  ...ROB_APPEAL,
  messages: [MATT_NOTE, SETTLING_REPLY],
  messageCount: 2,
} as TicketItem;

/**
 * A colleague's reply settling: anyone with support's write may cancel it (the founder's call:
 * anyone pitches in), so its Cancel is drawn — from the server's `cancel`, never from who wrote it.
 */
export const COLLEAGUE_SETTLING = {
  ...ROB_APPEAL,
  messages: [MATT_NOTE, { ...SETTLING_REPLY, author: ref(SARAH) }],
  messageCount: 2,
} as TicketItem;

/** A settling reply this viewer may not cancel: the server's sentence, and no Cancel drawn. */
export const CANCEL_REFUSED = {
  ...ROB_APPEAL,
  messages: [
    { ...MATT_NOTE, remove: BEING_ERASED },
    {
      ...SETTLING_REPLY,
      author: ref(SARAH),
      reply: {
        ...(SETTLING_REPLY.reply as NonNullable<TicketMessage['reply']>),
        cancel: BEING_ERASED,
      },
    },
  ],
  messageCount: 2,
} as TicketItem;

/** Every state a message can be in, in one thread (served out of order: the thread sorts it). */
export const EVERY_STATE = {
  ...ROB_APPEAL,
  messages: [
    message('reply', SARAH, at(10, 13, 14, 0), 'We’ve had a look, more soon.', {
      status: 'failed',
      failedWhy: 'unconfigured',
      sentAt: null,
    }),
    MATT_NOTE,
    message('reply', SARAH, at(10, 13, 12, 5), 'Thanks, we’re on it.', {
      status: 'sent',
      sentAt: at(10, 13, 12, 6),
    }),
    message('reply', MATT, at(10, 13, 12, 30), 'Sorry, ignore that.', {
      status: 'canceled',
      sentAt: null,
    }),
    message('note', MATT, at(10, 13, 13, 0), 'Wrong ticket.', null, at(10, 13, 13, 1)),
    message('reply', SARAH, at(10, 13, 15, 0), 'Checking.', {
      status: 'failed',
      failedWhy: 'noAddress',
      sentAt: null,
    }),
    message('reply', SARAH, at(10, 13, 16, 0), 'Again.', {
      status: 'failed',
      failedWhy: 'sendFailed',
      sentAt: null,
    }),
    message('reply', SARAH, at(10, 13, 17, 0), 'A test.', {
      status: 'failed',
      failedWhy: 'seed',
      sentAt: null,
    }),
    // Its send started and stopped before saying how it went (`outcomeUnknown`).
    message('reply', SARAH, at(10, 13, 18, 0), 'Following up.', {
      status: 'failed',
      failedWhy: 'outcomeUnknown',
      sentAt: null,
    }),
  ],
  messageCount: 9,
} as TicketItem;

/** A busy ticket: the read served the newest 100 and said it stopped short (more than that). */
export const LONG_THREAD = {
  ...ROB_APPEAL,
  messages: Array.from({ length: 100 }, (_, i) =>
    message(
      'note',
      i % 2 === 0 ? MATT : SARAH,
      at(10, 13, 10) + i * 60_000,
      `Checked again (${i + 1}).`,
    ),
  ),
  messagesCut: true,
  messageCount: 100,
} as TicketItem;

/** Many messages served, the read not cut: no cut line, whatever the length. */
export const MANY_WHOLE = {
  ...LONG_THREAD,
  messagesCut: false,
  messageCount: 100,
} as TicketItem;

/** No sending address is set up: the dock says a reply won't be sent, before it is written. */
export const NO_SENDER = {
  ...ROB_APPEAL,
  replyFrom: null,
  replyBlocked: 'unconfigured',
} as TicketItem;

/** A test person's ticket (the dev seed): a reply is saved and never emailed, said before writing. */
export const SEED_TICKET = { ...ROB_APPEAL, replyBlocked: 'seed' } as TicketItem;

/** Resolved by Matt: the lock, no dock, no Resolve; Reopen where `can` allows. */
export const RESOLVED = {
  ...ROB_APPEAL,
  can: { reopen: null },
  decided: {
    at: at(10, 13, 11),
    by: { userId: MATT.userId, displayName: MATT.displayName },
    decision: 'resolved',
    actionId: id<'moderationActions'>('ma_resolve_rob'),
    byMe: false,
  },
  ticket: {
    ...ROB_APPEAL.ticket,
    status: 'resolved',
    resolvedAt: at(10, 13, 11),
    resolvedBy: ref(MATT),
  },
} as unknown as TicketItem;

/**
 * The viewing admin filed the ticket themselves: every answer is theirs, as on anyone's; its Erase
 * and its legal hold are another admin's, so neither lever is drawn and nothing is said in place.
 */
export const OWN_TICKET = {
  ...ROB_APPEAL,
  can: { ...OPEN_CAN, erase: 'You filed this.', hold: 'You filed this.' },
} as TicketItem;

/** An Erase is running on it: every verb refused in one sentence, said once. */
export const BEING_ERASED_TICKET = {
  ...ROB_APPEAL,
  can: { reply: BEING_ERASED, note: BEING_ERASED, resolve: BEING_ERASED },
} as TicketItem;

/** A viewer who may answer but not resolve: the dock, no Resolve, the refusal said. */
export const NO_RESOLVE = {
  ...ROB_APPEAL,
  can: { reply: null, note: null, resolve: 'Requires the support role' },
} as TicketItem;

/** Notes only: the picker isn't drawn, the dock is the note's. */
export const NOTES_ONLY = { ...ROB_APPEAL, can: { note: null, resolve: null } } as TicketItem;

/** Filed before the person's profile was made: nobody to name, nothing related to list. */
export const NO_PROFILE = {
  ...UNANSWERED,
  person: null,
  personTickets: null,
  related: { flags: [], capped: false },
} as TicketItem;

/** Rob's account is being deleted: never named, nothing linked. */
export const GONE = {
  ...ROB_APPEAL,
  person: {
    ...ROB_USER,
    person: { ...ROB, deleted: true },
    standing: { status: 'leaving', until: null, by: null },
  },
} as TicketItem;

/** A long body and a long word: the thread wraps, never pushes the pane sideways. */
export const LONG_WORDS = {
  ...UNANSWERED,
  ticket: {
    ...ROB_APPEAL.ticket,
    body: `${'The map stays blank after the update. '.repeat(12)}\nhttps://example.invalid/${'a'.repeat(180)}`,
  },
} as TicketItem;

/** Kate's bug ticket — the second item a test opens, every id its own. */
export const KATE_BUG = {
  ...UNANSWERED,
  itemId: id<'inboxItems'>('i_ticket_kate'),
  facet: 'bug',
  ticket: {
    ...ROB_APPEAL.ticket,
    ticketId: id<'supportTickets'>('tk_kate_bug'),
    category: 'bug',
    body: 'Map blank after the update.',
    context: { platform: 'ios', appVersion: '1.4.2' },
  },
  person: {
    ...ROB_USER,
    person: KATE,
    standing: { status: 'active', until: null, by: null },
    openFlags: { count: 0, capped: false },
    priorActioned: { count: 0, capped: false, lastAt: null },
  },
  personTickets: { total: 1, resolved: 0, capped: false },
  related: { flags: [], capped: false },
} as TicketItem;

/**
 * Kate's feedback, sent from the Feedback dialog on a lake's page: the web's context, with the page
 * and the window it was sent from (no version: the build carried none).
 */
export const KATE_FEEDBACK = {
  ...KATE_BUG,
  itemId: id<'inboxItems'>('i_ticket_kate_feedback'),
  facet: 'feedback',
  ticket: {
    ...KATE_BUG.ticket,
    ticketId: id<'supportTickets'>('tk_kate_feedback'),
    category: 'feedback',
    body: 'Love the depth bands. Could the bay outlines be a touch brighter in dark mode?',
    context: {
      platform: 'web',
      appVersion: 'web',
      route: '/water/mascoma',
      viewport: '1280x720',
    },
  },
} as TicketItem;

/** Related's list cut by the server: its last row says there are more, linking the Inbox. */
export const RELATED_CAPPED = {
  ...ROB_APPEAL,
  related: { flags: ROB_FLAGS, capped: true },
  personTickets: { total: 50, resolved: 50, capped: true },
} as TicketItem;

// ── Emailed tickets (B06) ────────────────────────────────────────────────────────────────────

/** Sam's address: the ticket's sender, where every reply goes. */
export const SAM_ADDRESS = 'sam.ortiz@example.test';

/** An email into the thread: its own facts, the same address and a reply link unless said. */
export const inbound = (
  name: string,
  createdAt: number,
  body: string,
  facts: Partial<NonNullable<TicketMessage['inbound']>> = {},
): TicketMessage => ({
  messageId: id<'supportMessages'>(`m_in_${name}`),
  kind: 'inbound',
  author: null,
  body,
  createdAt,
  removedAt: null,
  remove: 'An answer emailed in stays on the thread.',
  reply: null,
  inbound: {
    fromEmail: SAM_ADDRESS,
    via: 'token',
    automated: null,
    opening: false,
    bodyCut: false,
    attachmentsDropped: [],
    emailAuth: 'pass',
    sender: 'same',
    images: [],
    imagesPending: 0,
    ...facts,
  } as NonNullable<TicketMessage['inbound']>,
});

/** Sam's first email, in full: fresh words over the quoted history of an older thread. */
export const SAM_OPENING = inbound(
  'opening',
  at(10, 13, 9, 12),
  [
    'Hi, I changed phones and now the app says my email is already in use.',
    'Can you help me get back in?',
    '',
    'On Sun, Oct 12, 2026 at 18:40, Sam Ortiz wrote:',
    '> I tried signing in on the new phone.',
    '> It sent a code, then said the address was taken.',
  ].join('\n'),
  { opening: true, via: null, sender: 'unknown' },
);

/** A staff reply on Sam's ticket, sent. */
const SARAH_TO_SAM = message(
  'reply',
  SARAH,
  at(10, 13, 10, 0),
  'Thanks, Sam. Which address did you sign up with?',
  {
    status: 'sent',
    sentAt: at(10, 13, 10, 1),
  },
);

/** Sam's answer by replying to it: through its reply link, from the ticket's own address. */
export const SAM_ANSWER = inbound(
  'answer',
  at(10, 13, 10, 30),
  ['The same one I’m writing from.', '', '> Thanks, Sam. Which address did you sign up with?'].join(
    '\n',
  ),
);

/** The account Sam's address is on: active, 6 reports, none contradicted, a new skater's trust. */
const SAM_PERSON = {
  ...ROB,
  userId: id<'profiles'>('p_sam'),
  displayName: 'Sam Ortiz',
  username: 'sam',
  trustClass: 'new',
  points: 8,
} satisfies AuthorBlockData['person'];
export const SAM_USER: AuthorBlockData = {
  person: SAM_PERSON,
  standing: { status: 'active', until: null, by: null },
  reports: { count: 6, capped: false },
  contradicted: { count: 0, capped: false },
  contradictedReports: [],
  priorActioned: { count: 0, capped: false, lastAt: null },
  openFlags: { count: 0, capped: false },
  restrictions: [],
};
/** The same account, suspended until 20 Oct (the read names no one who did it); and banned. */
export const SAM_USER_SUSPENDED: AuthorBlockData = {
  ...SAM_USER,
  standing: { status: 'suspended', until: at(10, 20, 12), by: null },
};
export const SAM_USER_BANNED: AuthorBlockData = {
  ...SAM_USER,
  standing: { status: 'banned', until: null, by: null },
};

/**
 * Sam's emailed ticket: the subject, the name beside the address, the check passed, and the hint
 * that the address is on @sam's account — the opening email, a reply, and Sam's answer to it. The
 * check passed and the address is on one account, so the side shows that account, matched by
 * address (`matchedPerson`), while the ticket stays nobody's (`person: null`).
 */
export const SAM_EMAILED = {
  ...ROB_APPEAL,
  itemId: id<'inboxItems'>('i_ticket_sam_email'),
  facet: 'other',
  ticket: {
    ticketId: id<'supportTickets'>('tk_sam_email'),
    category: 'other',
    body: 'Hi, I changed phones and now the app says my email is already in use.',
    createdAt: at(10, 13, 9, 12),
    status: 'open',
    context: null,
    resolvedAt: null,
    resolvedBy: null,
    email: {
      fromEmail: SAM_ADDRESS,
      fromName: 'Sam Ortiz',
      subject: 'Can’t sign in after changing phones',
      emailAuth: 'pass',
      stray: false,
      account: { profileId: id<'profiles'>('p_sam'), username: 'sam', standing: 'active' },
    },
    // Sam answered after Sarah's reply, and nobody has replied since.
    newAnswerAt: at(10, 13, 10, 30),
    repliedAt: null,
    legalHold: null,
    camera: null,
    replyTo: null,
  },
  messages: [SAM_OPENING, SARAH_TO_SAM, SAM_ANSWER],
  messageCount: 3,
  answersByEmail: true,
  person: null,
  matchedPerson: SAM_USER,
  personTickets: null,
  related: { flags: [], capped: false },
} satisfies TicketItem as TicketItem;

const emailOf = (over: Partial<TicketEmail>): TicketItem['ticket'] => ({
  ...SAM_EMAILED.ticket,
  email: { ...(SAM_EMAILED.ticket.email as TicketEmail), ...over },
});

/** No account holds the address (or more than one does): no hint line at all. */
export const EMAILED_NO_HINT = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ account: null, emailAuth: 'unknown' }),
} as TicketItem;

/** The check failed and nobody holds the address: the caution on its own line. */
export const EMAILED_FAILED = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ account: null, emailAuth: 'fail' }),
} as TicketItem;

/** The check failed and the address is on @sam's account: the caution in the hint line instead. */
export const EMAILED_FAILED_HINT = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ emailAuth: 'fail' }),
} as TicketItem;

/** The check failed and the address is on a suspended account; and on a banned one. */
export const EMAILED_FAILED_SUSPENDED = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({
    emailAuth: 'fail',
    account: { profileId: id<'profiles'>('p_sam'), username: 'sam', standing: 'suspended' },
  }),
} as TicketItem;
export const EMAILED_FAILED_BANNED = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({
    emailAuth: 'fail',
    account: { profileId: id<'profiles'>('p_sam'), username: 'sam', standing: 'banned' },
  }),
} as TicketItem;

/** A name that reads like the console's own words, and one that claims to be us. */
export const EMAILED_IMPOSTOR = {
  ...SAM_EMAILED,
  matchedPerson: null,
  itemId: id<'inboxItems'>('i_ticket_impostor'),
  ticket: emailOf({ fromName: 'The sender check passed.', account: null, emailAuth: 'unknown' }),
} as TicketItem;
export const EMAILED_GLI_NAME = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ fromName: 'Gli Support', account: null, emailAuth: 'fail' }),
} as TicketItem;

/** The address is on a suspended account; and on a banned one: the side shows which. */
export const EMAILED_SUSPENDED = {
  ...SAM_EMAILED,
  matchedPerson: SAM_USER_SUSPENDED,
  ticket: emailOf({
    account: { profileId: id<'profiles'>('p_sam'), username: 'sam', standing: 'suspended' },
  }),
} as TicketItem;
export const EMAILED_BANNED = {
  ...SAM_EMAILED,
  matchedPerson: SAM_USER_BANNED,
  ticket: emailOf({
    account: { profileId: id<'profiles'>('p_sam'), username: 'sam', standing: 'banned' },
  }),
} as TicketItem;

/**
 * The check passed and the address is on @sam's account, but the server sent no `matchedPerson`
 * (one deploy older): the side says no account is attached, as before.
 */
export const EMAILED_OLD_SERVER = {
  ...SAM_EMAILED,
  matchedPerson: undefined,
} as TicketItem;

/** The check passed and the address is on two accounts: no hint, and no account at the side. */
export const EMAILED_TWO_ACCOUNTS = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ account: null }),
} as TicketItem;

/** A matched account deleted by the time it was read (the server never sends one): none shown. */
export const EMAILED_MATCH_GONE = {
  ...SAM_EMAILED,
  matchedPerson: { ...SAM_USER, standing: { status: 'deleted', until: null, by: null } },
} as TicketItem;

/** It came with a reply link for a conversation that's gone; no subject, no name. */
export const EMAILED_STRAY = {
  ...SAM_EMAILED,
  matchedPerson: null,
  ticket: emailOf({ stray: true, subject: null, fromName: null, account: null }),
} as TicketItem;

/** The sender looks automated: the dock says so above Send, which still sends. */
/** An admin's view of Sam's emailed ticket: *Erase this conversation* drawn. */
export const SAM_ERASABLE = {
  ...SAM_EMAILED,
  can: { ...OPEN_CAN, erase: null },
} as TicketItem;
/** An admin's view of Rob's resolved appeal: Reopen, and Erase. */
export const RESOLVED_ERASABLE = {
  ...RESOLVED,
  can: { reopen: null, erase: null },
} as TicketItem;
/** A moderator's view: the server refuses them Erase, and nothing of it is drawn or said. */
export const SAM_MODERATOR = {
  ...SAM_EMAILED,
  can: { ...OPEN_CAN, erase: 'Only admins can erase a conversation.' },
} as TicketItem;

export const EMAILED_AUTOMATED = { ...SAM_EMAILED, senderAutomated: true } as TicketItem;

/** An app ticket the server (wrongly) called automated: the dock never says so on an app ticket. */
export const APP_AUTOMATED = { ...ROB_APPEAL, senderAutomated: true } as TicketItem;

/** The deployment has no inbound address: answers aren't read, and the foot says so. */
export const EMAILED_NO_INBOUND = { ...SAM_EMAILED, answersByEmail: false } as TicketItem;

const OWN_ADDRESS = SUPPORT_STAFF_REFUSAL_MESSAGES.support_own_address;
/** As the item says it in place, before anything is written. */
const OWN_DOMAIN = SUPPORT_STAFF_BEFORE_SEND.support_reply_own_domain;

/**
 * It came from the viewing admin's own address: every answer is theirs, as on anyone's; its Erase
 * and its legal hold are another admin's, so neither lever is drawn and nothing is said in place.
 */
export const EMAILED_OWN_ADDRESS = {
  ...SAM_EMAILED,
  can: { reply: null, note: null, resolve: null, erase: OWN_ADDRESS, hold: OWN_ADDRESS },
} as TicketItem;

/** Its address is one of ours: Reply refused in place; the note and Resolve stay. */
export const EMAILED_OWN_DOMAIN = {
  ...SAM_EMAILED,
  can: { reply: OWN_DOMAIN, note: null, resolve: null },
} as TicketItem;

/**
 * Every way an answer can come back, in one emailed thread: from a different address, with its own
 * check failed, cut to fit with attachments dropped, a bounce of a reply and an auto-reply.
 */
export const EMAILED_ANSWERS = {
  ...SAM_EMAILED,
  messages: [
    SAM_OPENING,
    SARAH_TO_SAM,
    inbound('different', at(10, 13, 11, 0), 'This is Sam’s partner, writing from my address.', {
      fromEmail: 'alex@example.test',
      sender: 'different',
    }),
    inbound('failed', at(10, 13, 11, 30), 'Just checking in.', { emailAuth: 'fail' }),
    inbound('cut', at(10, 13, 12, 0), `Here is the whole log. ${'Error 42. '.repeat(20)}`, {
      bodyCut: true,
      attachmentsDropped: [
        { filename: 'photo.heic', contentType: 'image/heic', size: 2_202_010 },
        { filename: 'notes.pdf', contentType: 'application/pdf', size: 88_000 },
        { filename: 'log.bin', contentType: 'application/octet-stream', size: 12 },
      ],
    }),
    inbound(
      'bounce',
      at(10, 13, 12, 30),
      'Delivery to the following recipient failed permanently: sam.ortiz@example.test',
      {
        fromEmail: 'mailer-daemon@example.test',
        automated: 'bounce',
        sender: 'unknown',
        via: null,
      },
    ),
    inbound('auto', at(10, 13, 13, 0), 'I’m away until Monday.', {
      automated: 'autoReply',
      via: 'chain',
    }),
    // A chain match from the ticket's own address: no mark (only a reply link says "this address").
    inbound('chain', at(10, 13, 13, 30), 'Back now.', { via: 'chain' }),
  ],
  messageCount: 8,
} as TicketItem;

/** An app ticket holding answers emailed back: drawn the same way, its replies to the account. */
export const APP_WITH_EMAIL = {
  ...ROB_APPEAL,
  answersByEmail: true,
  messages: [
    MATT_NOTE,
    inbound('rob_same', at(10, 13, 11, 0), 'Thanks. Here is what I measured.', {
      fromEmail: 'rob@example.test',
    }),
    inbound('rob_other', at(10, 13, 11, 30), 'Writing from my work address.', {
      fromEmail: 'rob.tremblay@work.example.test',
      sender: 'different',
    }),
  ],
  messageCount: 3,
} as TicketItem;

/** Right-to-left words: the subject, the name and the email, and a direction change inside one. */
export const EMAILED_RTL = {
  ...SAM_EMAILED,
  // Another sender's address, on no account: nothing matched at the side.
  matchedPerson: null,
  ticket: emailOf({
    subject: 'لا أستطيع تسجيل الدخول',
    fromName: 'سامي الحداد',
    fromEmail: 'sami@example.test',
  }),
  messages: [
    inbound('rtl', at(10, 13, 9, 12), 'الخريطة فارغة بعد التحديث. هل يمكنكم المساعدة؟', {
      opening: true,
      fromEmail: 'sami@example.test',
      sender: 'unknown',
      via: null,
    }),
    inbound(
      'mixed',
      at(10, 13, 10, 0),
      'The lake is \u202Eekal\u202C on the sign, and بحيرة at the dock.',
      { fromEmail: 'sami@example.test' },
    ),
  ],
  messageCount: 2,
} as TicketItem;

/**
 * A long subject and a long address with no name: they wrap inside the pane, never past it, and the
 * list row cuts each to a line.
 */
export const EMAILED_LONG = {
  ...SAM_EMAILED,
  // Another sender's address, on no account: nothing matched at the side.
  matchedPerson: null,
  itemId: id<'inboxItems'>('i_ticket_long_email'),
  ticket: emailOf({
    fromName: null,
    subject: `Re: Fwd: Re: ${'the map stays blank after the update '.repeat(6)}`,
    fromEmail: `sam.${'ortiz'.repeat(14)}@subdomain.example.test`,
  }),
} as TicketItem;

/** A long filename hiding a second extension: never cut, so `.pdf.exe` is always in view. */
export const LONG_DOUBLE_EXTENSION = `${'quarterly-ice-thickness-readings-'.repeat(3)}final.pdf.exe`;

/**
 * Ten attachments not kept, the most email in lists (so the count is a floor), one a long name
 * ending in a second extension and one whose size the email didn't give.
 */
export const EMAILED_TEN_FILES = {
  ...SAM_EMAILED,
  messages: [
    SAM_OPENING,
    inbound('files', at(10, 13, 10, 30), 'Here are the files.', {
      attachmentsDropped: [
        { filename: LONG_DOUBLE_EXTENSION, contentType: 'application/octet-stream', size: 48_000 },
        { filename: 'unknown-size.txt', contentType: 'text/plain', size: 0 },
        ...Array.from({ length: 8 }, (_, i) => ({
          filename: `photo-${i + 1}.heic`,
          contentType: 'image/heic',
          size: 1_500_000 + i,
        })),
      ],
    }),
  ],
  messageCount: 2,
} as TicketItem;

/**
 * A busy emailed thread cut short: the first email is further back than what was served, so the
 * ticket's stored excerpt stands in for it.
 */
export const EMAILED_EXCERPT = {
  ...SAM_EMAILED,
  messages: [SARAH_TO_SAM, SAM_ANSWER],
  messagesCut: true,
  messageCount: 100,
} as TicketItem;

/**
 * Sam's ticket as a backend a deploy behind serves it: none of the emailed fields at all — read as
 * an app ticket, never a crash.
 */
export const BEFORE_EMAIL_FIELDS = (() => {
  const { email: _email, ...ticket } = ROB_APPEAL.ticket;
  const { answersByEmail: _a, senderAutomated: _s, ...rest } = APP_WITH_EMAIL;
  return {
    ...rest,
    ticket,
    messages: APP_WITH_EMAIL.messages.map((m) => {
      if (m.inbound === null) return m;
      const { emailAuth: _e, sender: _r, images: _i, imagesPending: _p, ...inbound } = m.inbound;
      return { ...m, inbound };
    }),
    can: { reply: null, note: null, resolve: null },
  } as unknown as TicketItem;
})();

/**
 * A name and an address whose local part is 64 characters, the most an address allows: at the
 * list's narrowest the name gives way first, then the local part, and the domain stays whole.
 */
export const EMAILED_NAMED_LONG = {
  ...SAM_EMAILED,
  // Another sender's address, on no account: nothing matched at the side.
  matchedPerson: null,
  itemId: id<'inboxItems'>('i_ticket_named_long'),
  ticket: {
    ...emailOf({
      fromName: 'Samantha Ortiz-Villanueva',
      fromEmail: `sam.${'ortiz'.repeat(12)}@subdomain.example.test`,
      subject: 'Can’t sign in after changing phones',
    }),
    ticketId: id<'supportTickets'>('tk_named_long'),
  },
} as TicketItem;

// ── Emailed images (B06) ─────────────────────────────────────────────────────────────────────

// The images themselves are the block's (`blocks/emailImages/imageFixtures`), any inbox's to use;
// re-exported for the Ticket stories and tests that name them here.
export { FIVE_IMAGES, HEIC_PHOTO, keptImage, LONG_IMAGE_NAME, SHORE_JPEG, TURNED_WEBP };

/** Sam's emailed ticket, its opening email carrying `facts` (images, pending, dropped files). */
function samWith(
  facts: Partial<NonNullable<TicketMessage['inbound']>>,
  can: Record<string, string | null> = {
    reply: null,
    note: null,
    resolve: null,
    deleteImage: null,
  },
  body?: string,
): TicketItem {
  const opening = SAM_OPENING;
  return {
    ...SAM_EMAILED,
    messages: [
      {
        ...opening,
        ...(body !== undefined && { body }),
        inbound: { ...(opening.inbound as NonNullable<TicketMessage['inbound']>), ...facts },
      },
      SARAH_TO_SAM,
      SAM_ANSWER,
    ],
    can,
  } as TicketItem;
}

export const EMAILED_ONE_IMAGE = samWith({ images: [SHORE_JPEG] });
export const EMAILED_FIVE_IMAGES = samWith({ images: FIVE_IMAGES });
export const EMAILED_TURNED_WEBP = samWith({ images: [TURNED_WEBP] });
/** A PNG of a few KB whose stored size (20,000 × 20,000, 400 MP) is past what one image is drawn at. */
export const HUGE_PNG = keptImage('scan-of-the-whole-lake.png', 'png', 6_144, 20_000, 20_000);
export const EMAILED_HUGE_PNG = samWith({ images: [HUGE_PNG] });
/** Five 60-megapixel photos: four fit what may be open at once, and the fifth would pass it. */
export const FIVE_LARGE = [1, 2, 3, 4, 5].map((n) =>
  keptImage(`large-${n}.jpg`, 'jpeg', 9_800_000, 8_000, 7_500),
);
export const EMAILED_FIVE_LARGE = samWith({ images: FIVE_LARGE });
export const EMAILED_HEIC = samWith({ images: [HEIC_PHOTO] });
/** One image kept and two still being brought in. */
export const EMAILED_IMAGES_PENDING = samWith({ images: [SHORE_JPEG], imagesPending: 2 });
/** Nothing kept yet: one still being brought in. */
export const EMAILED_ONE_PENDING = samWith(
  { imagesPending: 1 },
  { reply: null, note: null, resolve: null },
);
/** The image with the long, mixed-direction name. */
export const EMAILED_LONG_IMAGE_NAME = samWith({
  images: [keptImage(LONG_IMAGE_NAME, 'png', 88_000, 800, 600)],
});
/** The image whose capture time makes the longest line a tile carries. */
export const EMAILED_LONGEST_TAKEN = samWith({ images: [LONGEST_TAKEN] });
/** An email with no words, only images: core's line says so, and the images are under it. */
export const EMAILED_IMAGES_ONLY = samWith(
  { images: [SHORE_JPEG, FIVE_IMAGES[0] as EmailImage] },
  undefined,
  INBOUND_ATTACHMENTS_ONLY_BODY,
);
/** Resolved, its image still deletable: deleting an image decides nothing. */
export const EMAILED_IMAGES_RESOLVED = {
  ...samWith({ images: [SHORE_JPEG] }, { reopen: null, deleteImage: null }),
  decided: RESOLVED.decided,
  ticket: {
    ...SAM_EMAILED.ticket,
    status: 'resolved',
    resolvedAt: at(10, 13, 11),
    resolvedBy: ref(MATT),
  },
} as unknown as TicketItem;

/** One image of each reason it wasn't kept, in core's words; one deleted by staff among them. */
export const EMAILED_NOT_KEPT = samWith({
  images: [SHORE_JPEG],
  attachmentsDropped: [
    { filename: 'whole-roll.jpg', contentType: 'image/jpeg', size: 31_000_000, why: 'tooLarge' },
    { filename: 'scan.tiff', contentType: 'image/tiff', size: 4_400_000, why: 'notImage' },
    { filename: 'odd.png', contentType: 'image/png', size: 92_000, why: 'notCleaned' },
    { filename: 'lost.webp', contentType: 'image/webp', size: 0, why: 'notFetched' },
    { filename: 'sixth.jpg', contentType: 'image/jpeg', size: 2_100_000, why: 'tooMany' },
    { filename: 'late.jpg', contentType: 'image/jpeg', size: 1_900_000, why: 'dayFull' },
    { filename: 'full.jpg', contentType: 'image/jpeg', size: 1_800_000, why: 'storageFull' },
    { filename: 'signature.png', contentType: 'image/png', size: 8_000, why: 'automated' },
    { filename: 'deleted.jpg', contentType: 'image/jpeg', size: 2_202_010, why: 'removed' },
  ],
});

/**
 * As a backend a deploy behind serves an emailed message: no images, no pending count, and no
 * `deleteImage` in `can` — no images drawn, and nothing else changes.
 */
export const IMAGES_BEFORE_FIELDS = (() => {
  const item = samWith({}, { reply: null, note: null, resolve: null });
  return {
    ...item,
    messages: item.messages.map((m) => {
      if (m.inbound === null) return m;
      const { images: _i, imagesPending: _p, ...inbound } = m.inbound;
      return { ...m, inbound };
    }),
  } as unknown as TicketItem;
})();

/** As the Inbox's list read hands the item (the published variant). */
export const asItem = (t: TicketItem) => t as unknown as InboxItemView;

// ── A legal hold ──────────────────────────────────────────────────────────────────────────────

/** The note an admin kept Sam's conversation with. */
export const HOLD_NOTE = 'County records request 26-118. Keep until the case closes.';
const SAM_HOLD = {
  state: 'held' as const,
  placedAt: at(10, 14, 9, 12),
  placedBy: ref(TEAGAN),
  note: HOLD_NOTE,
  accountGoneAt: null,
};
/** An admin's view of Sam's email, not kept: Erase, and Keep for a legal reason. */
export const SAM_HOLDABLE = {
  ...SAM_EMAILED,
  can: { ...OPEN_CAN, erase: null, hold: null },
} as TicketItem;
/** Kept: the panel, Lift the hold, and Erase refused (never said in place). */
export const SAM_HELD = {
  ...SAM_EMAILED,
  ticket: { ...SAM_EMAILED.ticket, legalHold: SAM_HOLD },
  can: {
    ...OPEN_CAN,
    erase: 'This conversation is kept for a legal reason. An admin has to lift the hold first.',
    liftHold: null,
  },
} as TicketItem;
/** Kept, with an image: the panel and the lift as on any kept one, and the image's Delete refused. */
export const EMAILED_IMAGES_DELETE_REFUSED = {
  ...samWith(
    { images: [SHORE_JPEG] },
    {
      ...SAM_HELD.can,
      deleteImage: SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_held,
    },
  ),
  ticket: SAM_HELD.ticket,
} as TicketItem;
/** Kept by an admin no longer here: the byline names nobody. */
export const SAM_HELD_FORMER_ADMIN = {
  ...SAM_HELD,
  ticket: { ...SAM_HELD.ticket, legalHold: { ...SAM_HOLD, placedBy: null } },
} as TicketItem;
/** Kept past its account: a closed record — no reply, and the lift erases it. */
export const SAM_HELD_GONE = {
  ...SAM_EMAILED,
  // The account is gone, so nothing matched at the side.
  matchedPerson: null,
  ticket: {
    ...SAM_EMAILED.ticket,
    legalHold: { ...SAM_HOLD, state: 'accountGone' as const, accountGoneAt: at(10, 15, 3, 0) },
  },
  can: {
    reply: 'The account this came from has been deleted, so we can’t reply here.',
    note: null,
    resolve: null,
    erase: 'This conversation is kept for a legal reason. An admin has to lift the hold first.',
    liftHold: null,
  },
} as TicketItem;
/** A moderator's view of the kept conversation: the panel and its note, and no lever. */
export const SAM_HELD_MODERATOR = {
  ...SAM_HELD,
  can: {
    ...OPEN_CAN,
    erase: 'Only admins can erase a conversation.',
    liftHold: 'Only admins can place or lift a legal hold.',
  },
} as TicketItem;
