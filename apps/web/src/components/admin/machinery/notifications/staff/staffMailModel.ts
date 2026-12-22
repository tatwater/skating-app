import { type StaffEmailKind, type StaffEmailSentTo, seasonEmailLink } from '@skating/core';
import type { useNavigate } from '@tanstack/react-router';

import { sameDay, weekdayDayMonth } from '../../../shell/timeWords';
import { clock } from '../../runs/runFormat';
import type { StaffEmailRow } from '../notificationsModel';
import * as W from './staffWords';

/**
 * ***To staff*, as the tab draws it** (B01-8g-2, N6 (b), D390): one staff email record
 * (`machineryNotifications.staffMail`) turned into its row and its detail — the kind's tag and words,
 * who it was meant for in words, how many took it, its time in the viewer's clock, and where its
 * reference points. Pure, with the zone passed in, so a story or a test pins it.
 *
 * **Counts and kinds only (N2).** Nothing here reads a name, an address, a subject or a body — the
 * record holds none — and the reference is never drawn: it is read only to choose a link, and a
 * reference of any other shape (one that somehow carried a name) is no link and no text.
 */

/** Who a kind's email goes to. */
export type Audience = 'founder' | 'staff' | 'admins' | 'presser';

/**
 * Each kind's audience on a row from before senders recorded how they addressed it (`sentTo`), by
 * the kind's sender then (`operatorAlerts.send`, `broadcastToStaff`, the test). No fan-out fell back
 * to the operator address before senders recorded it, so these were true of every such row.
 */
const AUDIENCE_BEFORE: Readonly<Record<StaffEmailKind, Audience>> = {
  // Every ticket's own email — bug, account and other tickets too — went to the operator address.
  supportTicket: 'founder',
  supportDigest: 'staff',
  // Email in's two alerts (B06-2) always record how they were addressed; every staff member.
  inboundFailed: 'staff',
  inboundCapped: 'staff',
  // The emailed images' day cap (B06-6): the same fan-out, always recorded; every staff member.
  supportImagesCapped: 'staff',
  // The room for kept images used up (B06-6): the same fan-out, always recorded.
  supportImagesFull: 'staff',
  // The two near alerts (B06-6): the same fan-out, always recorded.
  supportImagesNearCap: 'staff',
  supportImagesNearFull: 'staff',
  safetyFlag: 'founder',
  // Every accident report (D501): the same fan-out, always recorded.
  accidentReport: 'staff',
  contradiction: 'founder',
  clerkLocks: 'founder',
  clerkFailed: 'founder',
  exportStuck: 'founder',
  analyticsEraseFailed: 'founder',
  imagery: 'admins',
  seasonWatch: 'staff',
  authCodes: 'founder',
  authSendFailing: 'founder',
  // A ceiling reached (B07-2): the same fan-out, always recorded.
  quotaCeiling: 'staff',
  test: 'presser',
};

const AUDIENCE_SENT_TO: Readonly<Record<StaffEmailSentTo, Audience>> = {
  operator: 'founder',
  staff: 'staff',
  admins: 'admins',
};

/** What an email row says of itself, besides its counts. */
type RowKey = Pick<StaffEmailRow, 'kind' | 'ref'> & { sentTo?: StaffEmailRow['sentTo'] };

/**
 * **Who an email went to, from its own row**: how its sender addressed it when the row says —
 * so a fan-out that fell back to the operator address reads as that address — else the kind's
 * sender at the time. A test went to whoever pressed it.
 */
export function audienceOf(row: Pick<RowKey, 'kind' | 'sentTo'>): Audience {
  if (row.kind === 'test') return 'presser';
  const sentTo = row.sentTo ?? null;
  return sentTo !== null ? AUDIENCE_SENT_TO[sentTo] : AUDIENCE_BEFORE[row.kind];
}

/**
 * A ticket's own email from before senders recorded how they addressed it: one for every ticket,
 * whatever its topic. Since then only a safety ticket has one (the lane's hourly email counts the rest).
 */
const ticketBefore = (row: Pick<RowKey, 'kind' | 'sentTo'>) =>
  row.kind === 'supportTicket' && (row.sentTo ?? null) === null;

const AUDIENCE_WORDS: Readonly<Record<Audience, string>> = {
  founder: W.FOUNDER_ADDRESS,
  staff: W.EVERY_STAFF,
  admins: W.ADMINS,
  presser: W.PRESSER,
};

/** Where an email points: an Inbox item, an Inbox lane, or a page. */
export type StaffLink =
  | { to: '/admin/inbox'; item: string; label: string; what: string }
  | { to: '/admin/inbox'; lane: 'support'; label: string; what: string }
  | { to: '/admin/seasons'; label: string; what: string }
  | { to: '/admin/machinery/imagery'; label: string; what: string };

/** An Inbox item key the Inbox opens: a flag or a ticket by its id, nothing else. */
const INBOX_REF = /^(flag|ticket):[A-Za-z0-9_]{1,64}$/;

/**
 * **Where an email's reference points** — `flag:`/`ticket:` on an alert about an Inbox item opens
 * that item; the Support lane's hourly email, and the alerts about email coming in (its images' too),
 * open the lane; the season watch opens Seasons; the imagery alert opens Imagery. Every other kind, and
 * a reference of any other shape on the Inbox kinds, is no link.
 */
export function staffLinkOf(row: RowKey): StaffLink | null {
  switch (row.kind) {
    case 'supportTicket':
    case 'safetyFlag':
    case 'contradiction': {
      const ref = row.ref?.trim() ?? '';
      const m = INBOX_REF.exec(ref);
      if (m === null) return null;
      // A support ticket's reference is a ticket; a flag alert's a flag. Crossed, it is no link.
      if ((row.kind === 'supportTicket') !== (m[1] === 'ticket')) return null;
      return {
        to: '/admin/inbox',
        item: ref,
        label: W.INBOX_LINK,
        what: ticketBefore(row) ? W.TICKET_BEFORE_FOR : (W.INBOX_FOR[row.kind] ?? ''),
      };
    }
    case 'supportDigest':
      // The lane's hourly email is about the lane, not one ticket: it opens the Support lane, as its
      // own button does.
      return { to: '/admin/inbox', lane: 'support', label: W.INBOX_LINK, what: W.SUPPORT_LANE_FOR };
    case 'inboundFailed':
    case 'inboundCapped':
    case 'supportImagesCapped':
    case 'supportImagesFull':
    case 'supportImagesNearCap':
    case 'supportImagesNearFull':
      // About email coming in, never one ticket (an email set aside, or one not fetched, made none;
      // images past or near the day's cap or the room are on many): the lane, where the emails' own button
      // points.
      return { to: '/admin/inbox', lane: 'support', label: W.INBOX_LINK, what: W.INBOUND_LANE_FOR };
    case 'seasonWatch':
      // The email's own button (core's `seasonEmailLink`): *opened* and *imagery* ask for Start
      // imagery, so they point at Imagery; *winter*, *closed* and an unknown kind at Seasons.
      return seasonEmailLink(row.ref) === '/admin/machinery/imagery'
        ? { to: '/admin/machinery/imagery', label: W.IMAGERY_LINK, what: W.SEASON_IMAGERY_FOR }
        : { to: '/admin/seasons', label: W.SEASONS_LINK, what: W.SEASONS_FOR };
    case 'imagery':
      return { to: '/admin/machinery/imagery', label: W.IMAGERY_LINK, what: W.IMAGERY_FOR };
    default:
      return null;
  }
}

/**
 * Follow where a staff email points, with the router's `navigate`: an Inbox item by its key
 * (`?item=flag:…`), the Support lane, Seasons, Imagery. The *To staff* tab and the REF box both.
 */
export function goToStaffLink(navigate: ReturnType<typeof useNavigate>, link: StaffLink): void {
  if (link.to === '/admin/inbox') {
    const search = 'item' in link ? { item: link.item } : { lane: link.lane };
    void navigate({ to: '/admin/inbox', search: search as never });
  } else {
    void navigate({ to: link.to });
  }
}

/**
 * A kind in words: the season watch with its own email's kind, when the reference names one; a
 * ticket's email from before senders recorded how they addressed it, as any ticket's.
 */
export function kindWordsOf(row: RowKey): string {
  if (ticketBefore(row)) return W.TICKET_BEFORE;
  const base = W.KIND_WORDS[row.kind];
  if (row.kind !== 'seasonWatch' || row.ref === null) return base;
  const own = Object.hasOwn(W.SEASON_EMAIL_WORDS, row.ref)
    ? W.SEASON_EMAIL_WORDS[row.ref]
    : undefined;
  return own === undefined ? base : `${base} · ${own}`;
}

/** A test's outcome, from its counts. */
export type TestState = 'sending' | 'nowhere' | 'nothing' | 'sent';

export function testStateOf(
  row: Pick<StaffEmailRow, 'pending' | 'pushes' | 'pushesOk' | 'recipients' | 'accepted'>,
): TestState {
  if (row.pending) return 'sending';
  const tried = (row.pushes ?? 0) + row.recipients;
  if (tried === 0) return 'nowhere';
  return (row.pushesOk ?? 0) + row.accepted === 0 ? 'nothing' : 'sent';
}

/** A test's sends in words: *2 phones · 2 ok · Email accepted*. */
function testSendsWords(row: StaffEmailRow): string {
  const parts: string[] = [];
  if ((row.pushes ?? 0) > 0) parts.push(W.phones(row.pushes ?? 0, row.pushesOk ?? 0));
  parts.push(
    row.recipients === 0 ? W.NO_EMAIL : row.accepted > 0 ? W.EMAIL_ACCEPTED : W.EMAIL_NOT_ACCEPTED,
  );
  return parts.join(' · ');
}

/** The row's sub-line: to whom, and how many took it. */
export function subLineOf(row: StaffEmailRow): string {
  if (row.kind === 'test') {
    switch (testStateOf(row)) {
      case 'sending':
        return W.STILL_SENDING;
      case 'nowhere':
        return W.NOWHERE;
      case 'nothing':
        return W.NOTHING_ACCEPTED;
      default:
        return testSendsWords(row);
    }
  }
  if (row.recipients === 0) return W.NOBODY;
  const audience = audienceOf(row);
  if (audience === 'founder') {
    return row.accepted >= row.recipients
      ? W.FOUNDER_ADDRESS
      : `${W.FOUNDER_ADDRESS} · ${W.NOT_ACCEPTED}`;
  }
  return `${AUDIENCE_WORDS[audience]} · ${W.ofRecipients(row.accepted, row.recipients)}`;
}

/** The badge's tone, by meaning: a miss is amber, never red (no new red rule). */
export type StaffBadgeTone = 'default' | 'warn' | 'dim' | 'lit';

/** The head's badge. */
export function badgeOf(row: StaffEmailRow): { text: string; tone: StaffBadgeTone } {
  if (row.kind === 'test') {
    switch (testStateOf(row)) {
      case 'sending':
        return { text: W.BADGE_SENDING, tone: 'lit' };
      case 'nowhere':
        return { text: W.BADGE_NOBODY, tone: 'dim' };
      case 'nothing':
        return { text: W.BADGE_NOTHING, tone: 'dim' };
      default:
        return { text: W.BADGE_SENT, tone: 'default' };
    }
  }
  if (row.recipients === 0) return { text: W.BADGE_NOBODY, tone: 'dim' };
  return {
    text: W.badgeSent(row.accepted, row.recipients),
    tone: row.accepted < row.recipients ? 'warn' : 'default',
  };
}

/** "Tue 13 Oct": the weekday and the day `at` falls on in `timeZone`. */
export const weekdayDay = weekdayDayMonth;

/** The row's time: the clock today, else the weekday and the day ("Tue 13 Oct"). */
export function whenOf(at: number, now: number, timeZone?: string): string {
  return sameDay(at, now, timeZone) ? clock(at, timeZone) : weekdayDay(at, timeZone);
}

/** One row as the list draws it. */
export type StaffMailRowView = {
  id: string;
  kind: StaffEmailKind;
  tag: string;
  title: string;
  sub: string;
  when: string;
  pending: boolean;
};

export function rowViewOf(row: StaffEmailRow, now: number, timeZone?: string): StaffMailRowView {
  return {
    id: row.id,
    kind: row.kind,
    tag: W.KIND_TAG[row.kind],
    title: kindWordsOf(row),
    sub: subLineOf(row),
    when: whenOf(row.sentAt, now, timeZone),
    pending: row.kind === 'test' && row.pending,
  };
}

/** A detail tile. */
export type StaffStat = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'default' | 'warn' | 'dim';
};

/** The detail's tiles: when, how many took it, by what. */
export function statsOf(row: StaffEmailRow, timeZone?: string): StaffStat[] {
  const sent: StaffStat = {
    key: 'sent',
    label: W.SENT,
    value: clock(row.sentAt, timeZone),
    sub: weekdayDay(row.sentAt, timeZone),
  };
  if (row.kind === 'test') {
    const pushes = row.pushes ?? 0;
    const sending = row.pending;
    return [
      sent,
      {
        key: 'push',
        label: W.PUSH,
        value: pushes.toLocaleString('en-US'),
        unit: pushes === 1 ? W.PHONE_UNIT : W.PHONES_UNIT,
        sub: pushes === 0 ? W.NO_PHONES : sending ? W.STILL_SENDING : W.okCount(row.pushesOk ?? 0),
        ...(pushes === 0 && { tone: 'dim' as const }),
      },
      {
        key: 'email',
        label: W.EMAIL,
        value: row.accepted.toLocaleString('en-US'),
        unit: W.ofUnit(row.recipients),
        sub:
          row.recipients === 0
            ? W.NO_ADDRESS
            : sending
              ? W.STILL_SENDING
              : row.accepted > 0
                ? W.ACCEPTED_BY_RESEND
                : W.NOT_ACCEPTED_BY_RESEND,
        ...(row.recipients === 0 && { tone: 'dim' as const }),
      },
      {
        key: 'by',
        label: W.SENT_BY,
        value: W.EXPO,
        unit: W.AND_RESEND,
        sub: W.STRAIGHT_FROM_CONSOLE,
      },
    ];
  }
  const audience = audienceOf(row);
  const peopleSub =
    row.recipients === 0
      ? W.NOBODY
      : audience === 'founder'
        ? W.FOUNDER_ADDRESS_SUB
        : audience === 'admins'
          ? W.ADMINS_SUB
          : W.EVERY_STAFF_SUB;
  return [
    sent,
    {
      key: 'people',
      label: W.PEOPLE,
      value: row.accepted.toLocaleString('en-US'),
      unit: W.ofUnit(row.recipients),
      sub: peopleSub,
      ...(row.recipients === 0
        ? { tone: 'dim' as const }
        : row.accepted < row.recipients && { tone: 'warn' as const }),
    },
    {
      key: 'by',
      label: W.SENT_BY,
      value: W.RESEND,
      sub: audience === 'founder' ? W.ALERT_ADDRESS : W.ADDRESSES_FROM_CLERK,
    },
  ];
}

/** The record the pane shows: the URL's, else the newest; `missing` when the URL's isn't listed. */
export function shownOf(
  mail: readonly StaffEmailRow[],
  selected: string | undefined,
): { row: StaffEmailRow | null; missing: boolean } {
  if (selected === undefined) return { row: mail[0] ?? null, missing: false };
  const row = mail.find((m) => m.id === selected) ?? null;
  return { row, missing: row === null };
}
