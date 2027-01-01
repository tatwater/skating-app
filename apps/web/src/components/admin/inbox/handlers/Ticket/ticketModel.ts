import {
  type InboundAutomated,
  MAX_DROPPED_ATTACHMENTS,
  SUPPORT_NOT_KEPT_WORDS,
  splitQuoted,
} from '@skating/core';

import { ageInWords } from '@/lib/ages';
import { formatBytes } from '../../../shell/byteWords';
import { shownName } from '../../blocks/shownName';
import type { InboxItemView } from '../../list/inboxTypes';
import { ticketChips } from '../../words/inboxWords';
import { dayTime } from '../Flag/flagFormat';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * **What board 2.8 draws, as data** — the ticket item the handler is handed (`inbox.item`'s `ticket`
 * variant, as S6 serves it), and the pure rules over it: the thread in order, each reply's state, the
 * cut line, the levers from `can`, the dock's modes.
 *
 * **One deploy of tolerance**: every field the emailed states added (`email`, `answersByEmail`,
 * `senderAutomated`, an emailed message's `emailAuth` and `sender`) is read nullish, so a page that
 * deploys before its backend reads a missing field as the app ticket it then is, never a crash.
 *
 * Every lever on a message is the server's: a note's `remove` and a settling reply's `cancel` are
 * `null` where this viewer may act now, else the sentence the write refuses with (D217) — drawn only
 * where `null`. The cut line reads the server's `messagesCut` against its `messageCount`, never the
 * list's length; the dock reads `replyFrom` and `replyBlocked`, never the environment.
 */

type ServerTicketItem = Extract<InboxItemView, { kind: 'ticket' }>;
type ServerTicket = ServerTicketItem['ticket'];

/**
 * The ticket item as the server serves it — with `ticket.legalHold` optional: the web ships minutes
 * before its backend, and a server one deploy older sends no such key. Read only through
 * {@link holdOf}, where absent is no hold.
 */
export type TicketItem = Omit<ServerTicketItem, 'ticket' | 'matchedPerson'> & {
  ticket: Omit<ServerTicket, 'legalHold'> & { legalHold?: ServerTicket['legalHold'] };
  /** Optional the same way: a server one deploy older sends none. Read through {@link matchedOf}. */
  matchedPerson?: ServerTicketItem['matchedPerson'];
};

/**
 * **The account an emailed ticket's sidebar shows** (D480), or `null`: the server sends one only for
 * a passed sender check and an address on exactly one live account. Shown, never attached — the
 * ticket is still nobody's (`person` is `null`), so nothing else here reads it: not the head's
 * *Open in People*, not *Related*, not the dock. An account gone or going by the time of the read is
 * no match, as the server's own rule has it.
 */
export function matchedOf(item: Pick<TicketItem, 'person' | 'ticket' | 'matchedPerson'>) {
  const matched = item.matchedPerson ?? null;
  if (matched === null || item.person !== null || item.ticket.email == null) return null;
  const { status } = matched.standing;
  return matched.person.deleted || status === 'deleted' || status === 'leaving' ? null : matched;
}

/** The conversation's legal hold, or `null`: none, or a server too old to say (absent). */
export const holdOf = (item: Pick<TicketItem, 'ticket'>) => item.ticket.legalHold ?? null;

/** A person as the thread names them (the server's `PersonRefView`). */
export type TicketPerson = NonNullable<TicketItem['ticket']['resolvedBy']>;

/** A note or a reply on the ticket. */
export type TicketMessage = TicketItem['messages'][number];

export type ReplyStatus = NonNullable<TicketMessage['reply']>['status'];

/** Why a reply wasn't sent — the stored class, never an address or the provider's words. */
export type FailedWhy = NonNullable<NonNullable<TicketMessage['reply']>['failedWhy']>;

/** An emailed ticket's own facts (`null` on an app ticket). */
export type TicketEmail = NonNullable<TicketItem['ticket']['email']>;

/** An emailed message's own facts. */
export type InboundFacts = NonNullable<TicketMessage['inbound']>;

/**
 * **How many of an email's ten attachment slots are taken**: what was listed as not kept, what was
 * kept as an image, and what is still being brought in. Filing keeps a slot for each image it queues
 * and cuts the not-kept list to what is left, so once the slots are full the not-kept count is a
 * floor, however short its list ("5 or more").
 */
export function attachmentSlotsOf(
  facts: Pick<InboundFacts, 'attachmentsDropped'> &
    Partial<Pick<InboundFacts, 'images' | 'imagesPending'>>,
): number {
  return facts.attachmentsDropped.length + (facts.images?.length ?? 0) + (facts.imagesPending ?? 0);
}

// ── The head ─────────────────────────────────────────────────────────────────────────────────

/** Whether the ticket is a lake cam owner's own ask, or one staff found to be about a camera. */
export const lakeCamOf = ({ camera }: TicketItem['ticket']): 'owner' | 'about' | null =>
  camera == null ? null : camera.wants === null ? 'about' : 'owner';

/** "Support · account", or "Support · camera owner" for one from a lake cam's. */
export const headTitle = (item: Pick<TicketItem, 'ticket'>): string =>
  W.title(ticketChips(item.ticket.category, lakeCamOf(item.ticket)).join(' · '));

/** The head's age, written out ("4 days ago"). */
export const headAge = (item: Pick<TicketItem, 'ticket'>, now: number): string =>
  ageInWords(item.ticket.createdAt, now);

/** The person's People page, when they have one to open (never a departed person's). */
export function peopleTarget(item: Pick<TicketItem, 'person'>): string | null {
  const p = item.person?.person;
  return p == null || p.deleted || item.person?.standing.status === 'deleted' ? null : p.userId;
}

// ── An emailed ticket's head ─────────────────────────────────────────────────────────────────

/**
 * The hint (D430): the account whose address is the sender's, as one line in parts so its handle
 * can be the link — `before`, the `handle` (linked to `profileId`), `after`, then the warning and
 * the check's result in `tail`. Read by the server when the item was read; never stored.
 */
export type EmailHint = {
  profileId: string;
  before: string;
  handle: string;
  after: string;
  tail: string;
  /** The opening email's sender check failed: the line is a warning, and nothing says "passed". */
  failed: boolean;
};

/** What the top of an emailed ticket's thread says, over its opening email. */
export type EmailHead = {
  /** The subject, or `null` when it carried none. */
  subject: string | null;
  /** The name the email carried: only ever drawn beside the address. */
  name: string | null;
  /** The address every reply goes to (or "The sender" for a row missing it). */
  address: string;
  /** The failed check's caution on its own line: when there is no hint to carry it. */
  caution: boolean;
  /** It came with a reply link for a conversation that is gone. */
  stray: boolean;
  hint: EmailHint | null;
};

/**
 * The emailed head, or `null` for an app ticket. A failed check's caution is said once: in the hint
 * line, in place of "The sender check passed" and the line drawn as a warning, when there is a hint;
 * else on its own warning line.
 */
export function emailHeadOf(item: Pick<TicketItem, 'ticket'>): EmailHead | null {
  const email = item.ticket.email;
  if (email == null) return null;
  const failed = email.emailAuth === 'fail';
  const { account } = email;
  const check = email.emailAuth === 'pass' ? W.hintPassed : failed ? W.checkFailed : null;
  const hint: EmailHint | null =
    account === null
      ? null
      : {
          profileId: account.profileId,
          before: W.hintBefore,
          handle: W.hintHandle(account.username),
          after: W.hintAfter(account.standing, account.username !== ''),
          tail: check === null ? W.hintWarning : `${W.hintWarning} ${check}`,
          failed,
        };
  const address = email.fromEmail;
  const name = email.fromName?.trim() || null;
  return {
    subject: email.subject?.trim() || null,
    // The name is only ever beside the address, and never the address said twice.
    name: address === null || name === null || name.toLowerCase() === address ? null : name,
    address: address ?? W.inboundSender,
    caution: failed && hint === null,
    stray: email.stray,
    hint,
  };
}

/** The hint as one sentence (what a reader hears; the tests' check). */
export const hintText = (hint: EmailHint): string =>
  `${hint.before}${hint.handle}${hint.after} ${hint.tail}`;

// ── The thread ───────────────────────────────────────────────────────────────────────────────

/** "Ticket · 13 Oct 09:12 · from the app · Android 1.4.2". */
export function ticketLine(item: Pick<TicketItem, 'ticket'>, timeZone?: string): string {
  const { context, createdAt } = item.ticket;
  const parts: string[] = [W.ticketLine, dayTime(createdAt, timeZone)];
  if (context !== null) {
    const web = context.platform?.toLowerCase() === 'web';
    parts.push(web ? W.fromTheWeb : W.fromTheApp);
    // The web sends `web` as its version when its build carries none: said once, not twice.
    const version = web && context.appVersion?.toLowerCase() === 'web' ? null : context.appVersion;
    const build = [web ? null : (context.platform ?? null), version ?? null]
      .filter((s): s is string => s !== null && s.trim() !== '')
      .map(platformWord)
      .join(' ');
    if (build !== '') parts.push(build);
  }
  return parts.join(' · ');
}

/**
 * **Where on the app it was sent from**, beside the ticket line: the page's path and the window's
 * size, as the client attached them (a Feedback ticket's, B06) — `"/water/mascoma · 1280 × 720"`.
 * Text only, never a link: it is what the client said, and a path is no promise of a page. `null`
 * when the ticket carries neither.
 */
export function ticketWhere(item: Pick<TicketItem, 'ticket'>): string | null {
  const { context } = item.ticket;
  if (context === null) return null;
  const route = context.route?.trim() || null;
  const size = /^(\d+)x(\d+)$/.exec(context.viewport ?? '');
  const parts = [route, size === null ? null : W.viewport(size[1] as string, size[2] as string)];
  const shown = parts.filter((s): s is string => s !== null);
  return shown.length === 0 ? null : shown.join(' · ');
}

/** "android" → "Android", "ios" → "iOS"; anything else as written. */
function platformWord(s: string): string {
  const k = s.toLowerCase();
  return k === 'android' ? 'Android' : k === 'ios' ? 'iOS' : s;
}

/**
 * What an emailed ticket's stored excerpt says of itself when it stands in for the first email:
 * `start` — it is that email's opening; `further` — and the email is further back than the cut
 * thread shows. `null` on an app ticket, whose body is its whole words.
 */
export type ExcerptNote = 'start' | 'further' | null;

/** One entry of the thread, oldest first: the ticket's own words, then each message. */
export type ThreadEntry =
  | { kind: 'ticket'; at: number; body: string; excerpt: ExcerptNote }
  | { kind: 'message'; msg: TicketMessage }
  | { kind: 'removed'; msg: TicketMessage };

/**
 * The thread in the order it is read: the ticket's body first, then every message oldest to newest
 * (by when it was written, ties kept in the order served). A removed note is a line, never its words.
 * An emailed ticket's body is only an opening excerpt of its first email, which is the thread's
 * opening message: when that message is the thread's first, it is drawn **in place of** the excerpt,
 * so the email's words appear once. A thread cut before it draws the excerpt, saying it is one
 * (`excerpt`): the start of their first email, and — when the server cut the thread — that the rest
 * of it is further back.
 */
export function threadOf(
  item: Pick<TicketItem, 'ticket' | 'messages'> & Partial<Pick<TicketItem, 'messagesCut'>>,
): ThreadEntry[] {
  const messages = item.messages
    .map((msg, i) => ({ msg, i }))
    .sort((a, b) => a.msg.createdAt - b.msg.createdAt || a.i - b.i)
    .map(
      ({ msg }): ThreadEntry =>
        msg.removedAt !== null || msg.body === null
          ? { kind: 'removed', msg }
          : { kind: 'message', msg },
    );
  const [first] = messages;
  if (first?.kind === 'message' && first.msg.inbound?.opening === true) return messages;
  const excerpt: ExcerptNote =
    item.ticket.email == null ? null : item.messagesCut === true ? 'further' : 'start';
  return [
    { kind: 'ticket', at: item.ticket.createdAt, body: item.ticket.body, excerpt },
    ...messages,
  ];
}

/** The excerpt's line, in words; `null` for none. */
export function excerptWords(note: ExcerptNote): string | null {
  if (note === null) return null;
  return note === 'further' ? `${W.excerptStart} ${W.excerptFurther}` : W.excerptStart;
}

/**
 * The cut line over the messages: from the server's own word that it stopped short, set against
 * its count — never inferred from how many arrived. `null` when the thread is whole.
 */
export function cutLine(
  item: Pick<TicketItem, 'messages' | 'messagesCut' | 'messageCount'>,
): string | null {
  if (!item.messagesCut) return null;
  const shown = item.messages.length;
  // Cut: the thread holds more than it served, so the count is a floor ("100+").
  return W.shownOf(shown, Math.max(item.messageCount, shown), true);
}

/**
 * Who wrote in, as the thread names them: an emailed ticket's sender address (never a person), else
 * their name, or the words for someone gone.
 */
export function askerName(item: Pick<TicketItem, 'person' | 'ticket'>): string {
  const email = item.ticket.email;
  if (email != null) return email.fromEmail ?? W.inboundSender;
  if (item.person === null) return W.noProfile;
  const gone = item.person.standing.status === 'deleted';
  return (gone ? null : shownName(item.person.person)) ?? W.formerSkater;
}

/** Who wrote a note or reply: their name, or the words for a staffer gone. */
export const authorName = (author: TicketPerson | null): string =>
  shownName(author) ?? W.formerStaff;

/** Whether the asker may be named at all (a dock's "To ‹name›"). */
export function askerShown(item: Pick<TicketItem, 'person'>): string | null {
  if (item.person === null || item.person.standing.status === 'deleted') return null;
  return shownName(item.person.person);
}

/**
 * The address a reply goes to, as the dock shows it: an emailed ticket's sender, or where somebody
 * writing from the app asked to be answered; `null` for their account's own.
 */
export const dockAddress = (item: Pick<TicketItem, 'ticket'>): string | null =>
  item.ticket.email?.fromEmail ?? item.ticket.replyTo ?? null;

/** Who a reply reaches, as the dock says it: an emailed ticket's address, else the person. */
export function dockTo(item: Pick<TicketItem, 'person' | 'ticket'>): string {
  const address = dockAddress(item);
  if (address !== null) return W.to(address);
  const name = askerShown(item);
  return name === null ? W.toThem : W.to(name);
}

/**
 * Whether the dock says "This looks like an automated sender": an emailed ticket the server says
 * looks automated (its newest email an automatic reply) — never an app ticket.
 */
export const automatedSenderShown = (
  item: Pick<TicketItem, 'ticket'> & Partial<Pick<TicketItem, 'senderAutomated'>>,
): boolean => item.ticket.email != null && item.senderAutomated === true;

// ── An emailed message ───────────────────────────────────────────────────────────────────────

/** How an answer's sender stands against the conversation's own address. */
export type InboundMark =
  /** It came back through its reply link, from the address the conversation is with. */
  | { kind: 'answeredHere' }
  /**
   * It came from elsewhere: replies still go where they went — the sentence, and the ticket's own
   * address in it when there is one (drawn isolated).
   */
  | { kind: 'different'; repliesTo: string; address: string | null };

/** What an emailed message's lines say, around its words. */
export type InboundView = {
  /** Its author line: the address it came from. */
  author: string;
  /** An auto-reply or a bounce: a system line over its folded words. */
  automated: InboundAutomated | null;
  /** The email that opened the ticket (its head already says its sender and check). */
  opening: boolean;
  mark: InboundMark | null;
  /** Its own sender check failed. */
  caution: boolean;
  /** Its body was cut at its cap. */
  cut: boolean;
  /** What arrived and wasn't kept; `null` when nothing was dropped. */
  attachments: AttachmentsLine | null;
};

export function inboundView(item: Pick<TicketItem, 'ticket'>, facts: InboundFacts): InboundView {
  const email = item.ticket.email;
  const opening = facts.opening;
  const fallback = opening ? (email?.fromEmail ?? null) : null;
  const author = facts.fromEmail ?? fallback ?? W.inboundSender;
  let mark: InboundMark | null = null;
  // Its own sender check failed: a caution, and never vouched for as from this address.
  const failed = facts.emailAuth === 'fail';
  const sender = facts.sender ?? 'unknown';
  // The opening email is the conversation's own; an automated one is said as what it is.
  if (!opening && facts.automated === null) {
    if (sender === 'same' && facts.via === 'token' && !failed) mark = { kind: 'answeredHere' };
    else if (sender === 'different') {
      const address = email?.fromEmail ?? null;
      mark = {
        kind: 'different',
        repliesTo:
          email == null
            ? W.repliesStillToAccount
            : address === null
              ? W.repliesStillToTicket
              : W.repliesStillTo(address),
        address,
      };
    }
  }
  return {
    author,
    automated: facts.automated,
    opening,
    mark,
    // The opening email's check is the head's, said there once.
    caution: !opening && failed,
    cut: facts.bodyCut,
    attachments: attachmentsLine(facts.attachmentsDropped, attachmentSlotsOf(facts)),
  };
}

/**
 * What wasn't kept: the lead ("2 attachments weren’t kept:") and each file on its own line — its
 * name, its size in words, and why it wasn't kept when the server says (an image's reason).
 */
export type AttachmentsLine = {
  lead: string;
  files: { name: string; size: string | null; why: string | null }[];
};

/**
 * "2 attachments weren’t kept:" and a line per file — "notes.pdf · 2.1 MB", "shore.heic · 9.0 MB ·
 * Too large to keep" — as parts, so each filename can be drawn isolated; `null` for none. Email in
 * lists at most {@link MAX_DROPPED_ATTACHMENTS} in all, images' slots included, and keeps no total,
 * so once `slots` ({@link attachmentSlotsOf}) are full the count is a floor ("10 or more"). A size
 * the email didn't give (stored 0) is left unsaid rather than read as empty;
 * a file listed without a reason (any file but an image, or a listing from before reasons) says
 * none. The reasons are core's words (`SUPPORT_NOT_KEPT_WORDS`).
 */
export function attachmentsLine(
  list: InboundFacts['attachmentsDropped'],
  slots: number = list.length,
): AttachmentsLine | null {
  if (list.length === 0) return null;
  return {
    lead: W.attachmentsDropped(list.length, slots >= MAX_DROPPED_ATTACHMENTS),
    files: list.map((a) => ({
      name: a.filename,
      size: a.size > 0 ? formatBytes(a.size) : null,
      why: a.why === undefined ? null : (SUPPORT_NOT_KEPT_WORDS[a.why] ?? null),
    })),
  };
}

/** One listed file's line: "shore.heic · 9.0 MB · Too large to keep". */
export const attachmentText = (file: AttachmentsLine['files'][number]): string =>
  [file.name, file.size, file.why].filter((p) => p !== null).join(W.attachmentPartsSeparator);

/** The attachments lines as text, a line each (what a reader hears; the tests' check). */
export const attachmentsText = (line: AttachmentsLine): string =>
  [line.lead, ...line.files.map(attachmentText)].join('\n');

/**
 * An email's words, split for the fold: the fresh words, and the quoted history under them that
 * starts closed. With no fresh words (or no quote) the whole body is shown, unfolded — never an
 * email that opens on nothing.
 */
export function foldOf(body: string): { fresh: string; quoted: string | null } {
  const { fresh, quoted } = splitQuoted(body);
  if (quoted === '' || fresh.trim() === '') return { fresh: body, quoted: null };
  return { fresh: fresh.trimEnd(), quoted: quoted.replace(/^\s*\n/u, '') };
}

/** The reply's foot after where it goes from: whether their emailed answer comes back here. */
export const answersWords = (item: Partial<Pick<TicketItem, 'answersByEmail'>>): string =>
  item.answersByEmail === true ? W.answersByReply : W.answersNotRead;

// ── A reply's state ──────────────────────────────────────────────────────────────────────────

export type ReplyState =
  /** Waiting out its minute: the seconds left, and whether this viewer may cancel it (the server's). */
  | { kind: 'settling'; seconds: number; canCancel: boolean }
  /** Its minute is up and the send hasn't answered yet: no cancel offered. */
  | { kind: 'sending' }
  | { kind: 'sent'; at: number | null }
  | { kind: 'canceled' }
  | { kind: 'failed'; why: Exclude<FailedWhy, 'outcomeUnknown'> | null }
  /** Its send started and stopped before saying how it went: neither sent nor not sent. */
  | { kind: 'unknown' };

/** A reply's state at `now`: never anything that reads as sent unless the server said `sent`. */
export function replyState(reply: NonNullable<TicketMessage['reply']>, now: number): ReplyState {
  switch (reply.status) {
    case 'settling': {
      const left = reply.sendAfter - now;
      return left > 0
        ? { kind: 'settling', seconds: Math.ceil(left / 1000), canCancel: reply.cancel === null }
        : { kind: 'sending' };
    }
    case 'sent':
      return { kind: 'sent', at: reply.sentAt };
    case 'canceled':
      return { kind: 'canceled' };
    case 'failed':
      return reply.failedWhy === 'outcomeUnknown'
        ? { kind: 'unknown' }
        : { kind: 'failed', why: reply.failedWhy };
  }
}

/** The words of a reply's state ("Not sent · no sending address is set up"). */
export function replyStateWords(state: ReplyState, timeZone?: string): string {
  switch (state.kind) {
    case 'settling':
      return W.sendingIn(state.seconds);
    case 'sending':
      return W.sendingNow;
    case 'sent':
      return state.at === null ? W.sent : `${W.sent} · ${dayTime(state.at, timeZone)}`;
    case 'canceled':
      return W.canceled;
    case 'failed':
      return `${W.notSent} · ${state.why === null ? W.notSentUnknown : W.notSentWhy[state.why]}`;
    case 'unknown':
      return W.outcomeUnknown;
  }
}

/** Whether any reply in the thread is still settling (the countdown ticks only then). */
export const anySettling = (item: Pick<TicketItem, 'messages'>): boolean =>
  item.messages.some((m) => m.removedAt === null && m.reply?.status === 'settling');

// ── The levers ───────────────────────────────────────────────────────────────────────────────

export type DockMode = 'reply' | 'note';

/**
 * What the ticket's `can` draws: a verb `null` is a lever; a sentence is the server's refusal, said
 * in place (never a button); a verb absent is neither. `in_progress` and an assignee are never drawn.
 */
export type TicketLevers = {
  /** The dock's modes, in the board's order (*Reply by email*, then *Note*). */
  modes: DockMode[];
  resolve: boolean;
  reopen: boolean;
  /** A kept image's *Delete* (`support.deleteImage`): drawn beside each image only where allowed. */
  deleteImage: boolean;
  /**
   * *Erase this conversation* (`supportErase.erase`): an admin's. Its refusal to anyone else is never
   * said in place — the lever is simply not theirs — so it is not among `refusals`.
   */
  erase: boolean;
  /** *Keep for a legal reason* / *Lift the hold* (`supportHold`): an admin's, never said in place. */
  hold: boolean;
  liftHold: boolean;
  /** The refusals to say, each once. */
  refusals: string[];
};

export function leversOf(item: Pick<TicketItem, 'can'>): TicketLevers {
  const can = item.can;
  // `deleteImage` is absent from a server one deploy older, and from a thread with no kept image.
  const refusals = (['reply', 'note', 'resolve', 'reopen', 'deleteImage'] as const)
    .map((v) => can[v])
    .filter((s): s is string => typeof s === 'string' && s !== '');
  return {
    modes: (['reply', 'note'] as const).filter((m) => can[m] === null),
    resolve: can.resolve === null,
    reopen: can.reopen === null,
    deleteImage: can.deleteImage === null,
    erase: can.erase === null,
    hold: can.hold === null,
    liftHold: can.liftHold === null,
    refusals: [...new Set(refusals)],
  };
}

/** Whether staff have answered since they last wrote, or an answer is on its way. */
export const answeredOrAnswering = (item: Pick<TicketItem, 'ticket' | 'messages'>): boolean =>
  item.ticket.repliedAt !== null || item.messages.some((m) => m.reply?.status === 'settling');

/** The mode the dock shows: the one chosen if it is still allowed, else the first that is. */
export function dockModeOf(chosen: DockMode, modes: readonly DockMode[]): DockMode | null {
  return modes.includes(chosen) ? chosen : (modes[0] ?? null);
}

/** The longest sign-off the dock takes: a name, or a name and a word or two. */
export const MAX_SIGNOFF_LENGTH = 60;

/**
 * **A reply's sign-off as it stands** (founder, 2026-12-15): what the staffer made of it, else
 * their first name as the read gives it (`replySignoff`); `''` when cleared or there is none.
 */
export function signoffOf(draft: { signoff: string | null }, item: TicketItem): string {
  return (draft.signoff ?? item.replySignoff ?? '').trim();
}

/** What a reply sends: the words, then the sign-off as its own last paragraph when there is one. */
export function signedReply(text: string, signoff: string): string {
  return signoff === '' ? text : `${text}\n\n${signoff}`;
}

/**
 * What a sign-off takes of a reply's cap once added under the words (its blank line too), so the
 * reply's field is the server's cap less this and the two together are never refused.
 */
export function signoffShare(signoff: string): number {
  return signoff === '' ? 0 : signoff.length + 2;
}
