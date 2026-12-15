import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

import { clock, weekdayDayMonth } from '../../../shell/timeWords';
import { kindWordsOf, type StaffLink, staffLinkOf, subLineOf } from '../staff/staffMailModel';
import * as R from './refWords';

/**
 * **The REF box, as it draws** (B08): `machineryNotifications.lookupEmailRef`'s answer turned into
 * the result card — each email the code names, its kind in words, who it went to, when (the viewer's
 * clock), what Resend said or how many staff took it, Resend's id, and where it leads: the person's
 * page, or the record on *To staff* and what that record points at. Pure, with the zone passed in.
 *
 * Kinds, times and counts only: the answer holds no body, subject, address or name, and nothing here
 * reads one. A staff record's reference is read only to choose a link (`staffLinkOf`), never drawn.
 */

export type RefLookupRead = FunctionReturnType<typeof api.machineryNotifications.lookupEmailRef>;
export type RefMatch = RefLookupRead['matches'][number];
export type RefPersonMatch = Extract<RefMatch, { log: 'person' }>;
export type RefStaffMatch = Extract<RefMatch, { log: 'staff' }>;

/** Where a result leads: a person's page, a record on *To staff*, or what that record points at. */
export type RefLink =
  | { to: 'person'; id: string; label: string }
  | { to: 'staffMail'; id: string; label: string }
  | { to: 'staffLink'; link: StaffLink; label: string };

export type RefFact = { key: string; label: string; value: string; mono?: boolean; warn?: boolean };

/** One email in the card. */
export type RefCardView = {
  key: string;
  log: RefMatch['log'];
  title: string;
  audience: string;
  facts: RefFact[];
  links: RefLink[];
};

/** "Tue 13 Oct · 9:41": the day and the clock, in the viewer's zone. */
export const sentWords = (at: number, timeZone?: string) =>
  `${weekdayDayMonth(at, timeZone)} · ${clock(at, timeZone)}`;

function personCardOf(match: RefPersonMatch, timeZone?: string): RefCardView {
  const facts: RefFact[] = [
    { key: 'sent', label: R.SENT, value: sentWords(match.sentAt, timeZone) },
    {
      key: 'outcome',
      label: R.OUTCOME,
      value: R.OUTCOME_WORDS[match.outcome],
      ...(match.outcome !== 'accepted' && { warn: true }),
    },
  ];
  if (match.resendId !== null) {
    facts.push({ key: 'resend', label: R.RESEND_ID, value: match.resendId, mono: true });
  }
  return {
    key: match.id,
    log: 'person',
    title: R.PERSON_KIND_WORDS[match.kind],
    audience: R.TO_A_PERSON,
    facts,
    links:
      match.profileId === null ? [] : [{ to: 'person', id: match.profileId, label: R.OPEN_PERSON }],
  };
}

function staffCardOf(match: RefStaffMatch, timeZone?: string): RefCardView {
  const points = staffLinkOf(match);
  const links: RefLink[] = [{ to: 'staffMail', id: match.id, label: R.OPEN_STAFF_MAIL }];
  if (points !== null) links.push({ to: 'staffLink', link: points, label: points.label });
  const short = match.kind !== 'test' && match.accepted < match.recipients;
  return {
    key: match.id,
    log: 'staff',
    title: kindWordsOf(match),
    audience: R.TO_STAFF,
    facts: [
      { key: 'sent', label: R.SENT, value: sentWords(match.sentAt, timeZone) },
      { key: 'people', label: R.PEOPLE, value: subLineOf(match), ...(short && { warn: true }) },
    ],
    links,
  };
}

/** One match as the card draws it. */
export function refCardOf(match: RefMatch, timeZone?: string): RefCardView {
  return match.log === 'person' ? personCardOf(match, timeZone) : staffCardOf(match, timeZone);
}

/** What the box shows under itself. */
export type RefBoxView =
  | { state: 'closed' }
  | { state: 'looking' }
  | { state: 'notARef' }
  | { state: 'none'; code: string }
  | { state: 'found'; code: string; cards: RefCardView[] };

/**
 * The card's state from the read: nothing asked (or a failed read, whose toast said so) is no card;
 * a read on its way is *Looking*; a code that can't be a REF and a REF nobody holds each a calm line.
 */
export function refBoxOf(
  asked: boolean,
  read: RefLookupRead | undefined,
  failed: boolean,
  timeZone?: string,
): RefBoxView {
  if (!asked || failed) return { state: 'closed' };
  if (read === undefined) return { state: 'looking' };
  if (read.code === null) return { state: 'notARef' };
  if (read.matches.length === 0) return { state: 'none', code: read.code };
  return {
    state: 'found',
    code: read.code,
    cards: read.matches.map((m) => refCardOf(m, timeZone)),
  };
}
