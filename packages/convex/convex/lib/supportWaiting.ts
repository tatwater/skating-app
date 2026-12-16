/**
 * **Whether a ticket waits on staff** (B06, after the first live delivery): one rule, read from the
 * ticket row alone, so the Inbox's facts, the list row and the backfill can never give two answers.
 *
 * An open ticket waits when it has **no sent reply at all**, or when a person's answer was **filed
 * after the newest sent reply was written** — an answer staff could not have seen when they wrote
 * their reply. Filed, not arrived: an email held behind older mail can arrive before a reply was
 * written and still be filed after it, and staff only ever saw what was filed. Written, not sent: a
 * reply leaves after its window, and what staff knew is what was on the ticket when they wrote it.
 *
 * What it reads (`supportTickets`): `lastInboundAt` (a person's newest answer, by arrival — the time
 * shown), `lastInboundFiledAt` (by filing — the time judged), and `lastReplyWrittenAt` (the newest
 * sent reply's `createdAt`). A failed, canceled or removed reply is never stamped, so it never
 * counts; a bounce or an auto-reply is never an answer. Opening a ticket or writing a note changes
 * none of them. A resolved ticket never waits.
 *
 * Pure: no reads, no clock.
 */

import type { Doc } from '../_generated/dataModel';

/** The ticket fields the rule reads. */
export type WaitingFields = Pick<
  Doc<'supportTickets'>,
  'status' | 'lastInboundAt' | 'lastInboundFiledAt' | 'lastReplyWrittenAt'
>;

/**
 * An answer was filed after the newest sent reply was written. With no sent reply, `false`: the
 * ticket waits all the same, but as never answered, not as answered back.
 */
function answeredBack(t: Omit<WaitingFields, 'status'>): boolean {
  const written = t.lastReplyWrittenAt;
  // A row from before `lastInboundFiledAt` was written carries only the arrival; the backfill fills it.
  const filed = t.lastInboundFiledAt ?? t.lastInboundAt;
  // Strictly after: an answer filed in the very millisecond its reply was written reads as replied
  // to. Accepted: filing and writing are separate mutations, so a tie needs both in one tick, and
  // the answer is still on the ticket, shown, for the next staff visit.
  return written !== undefined && filed !== undefined && filed > written;
}

/** **The rule**: open, and either never replied to or answered since the newest sent reply. */
export function waitsOnStaff(t: WaitingFields): boolean {
  if (t.status === 'resolved') return false;
  return t.lastReplyWrittenAt === undefined || answeredBack(t);
}

/**
 * When the person's newest answer arrived, while it is one staff have not replied to since: its
 * arrival (`lastInboundAt`) when an answer was filed after the newest sent reply was written; `null`
 * otherwise — no reply yet (the ticket waits as never answered, and shows no marker), no answer, or
 * an answer staff have replied to since. Read whatever the status: a resolved ticket's row says the
 * same, and the count alone ignores it.
 */
export function newAnswerAt(t: Omit<WaitingFields, 'status'>): number | null {
  // Answered back means an answer was filed, so one of the two is there.
  return answeredBack(t) ? (t.lastInboundAt ?? (t.lastInboundFiledAt as number)) : null;
}

/**
 * When staff's newest sent reply was written, while it is the last word: `lastReplyWrittenAt` when no
 * answer was filed after it; `null` with no sent reply, or once one was.
 */
export function repliedAt(t: Omit<WaitingFields, 'status'>): number | null {
  const written = t.lastReplyWrittenAt;
  return written === undefined || answeredBack(t) ? null : written;
}

/**
 * **When our newest reply bounced**, while that bounce is the last word: the bounce's arrival
 * (`lastBounceAt`) when it came after the newest sent reply was written and no answer has been filed
 * since that reply; `null` otherwise. The list row says it in place of "Replied". It never makes the
 * ticket wait (a bounce is no answer: {@link waitsOnStaff} doesn't read it).
 *
 * **Which reply bounced is not known**, only that one did, after the newest was written. A bounce
 * finds its ticket by the reply-to token, which is the ticket's and the same on every reply; our
 * replies don't keep the `Message-ID` they were sent with, and a bounce report seldom names the
 * failed message in its own threading headers (it is in the report's attached copy of them, which
 * filing doesn't read). So a bounce of an earlier reply that arrives after a newer one was written is
 * said against the newer one. That takes two replies inside a mail server's bounce time, usually
 * minutes; the thread shows the bounce's own words beside them.
 */
export function bouncedAt(
  t: Omit<WaitingFields, 'status'> & Pick<Doc<'supportTickets'>, 'lastBounceAt'>,
): number | null {
  const replied = repliedAt(t);
  const bounced = t.lastBounceAt;
  return replied !== null && bounced !== undefined && bounced > replied ? bounced : null;
}

/** A bounce filed: the stamp, kept at its newest. */
export function bounceStamp(
  t: Pick<Doc<'supportTickets'>, 'lastBounceAt'>,
  arrivedAt: number,
): { lastBounceAt: number } {
  return { lastBounceAt: Math.max(t.lastBounceAt ?? arrivedAt, arrivedAt) };
}

/** A person's answer filed: the two answer stamps, each kept at its newest. */
export function answerStamps(
  t: Pick<WaitingFields, 'lastInboundAt' | 'lastInboundFiledAt'>,
  answer: { arrivedAt: number; filedAt: number },
): { lastInboundAt: number; lastInboundFiledAt: number } {
  return {
    lastInboundAt: Math.max(t.lastInboundAt ?? answer.arrivedAt, answer.arrivedAt),
    lastInboundFiledAt: Math.max(t.lastInboundFiledAt ?? answer.filedAt, answer.filedAt),
  };
}

/** A reply written at `writtenAt` was sent: the stamp to write, or `null` when a newer one stands. */
export function replyStamp(
  t: Pick<WaitingFields, 'lastReplyWrittenAt'>,
  writtenAt: number,
): { lastReplyWrittenAt: number } | null {
  return t.lastReplyWrittenAt !== undefined && t.lastReplyWrittenAt >= writtenAt
    ? null
    : { lastReplyWrittenAt: writtenAt };
}
