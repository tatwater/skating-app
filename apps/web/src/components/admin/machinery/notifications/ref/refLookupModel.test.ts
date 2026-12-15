import { SENT_EMAIL_KINDS, SENT_EMAIL_OUTCOMES } from '@skating/core';
import { describe, expect, it } from 'vitest';

import * as W from '../staff/staffWords';
import {
  CODE,
  FOUND_BOTH,
  NOT_A_REF,
  NOT_FOUND,
  NOW,
  PROFILE,
  personMatch,
  staffMatch,
  ZONE,
} from './refFixtures';
import { refBoxOf, refCardOf, sentWords } from './refLookupModel';
import * as R from './refWords';

describe('refCardOf: a person’s email', () => {
  it('says the kind, who, when in the viewer’s zone, what Resend said, its id and their page', () => {
    expect(refCardOf(personMatch(), ZONE)).toEqual({
      key: 'k57sentemail0001',
      log: 'person',
      title: 'Data export',
      audience: R.TO_A_PERSON,
      facts: [
        { key: 'sent', label: R.SENT, value: 'Wed 14 Oct · 12:12' },
        { key: 'outcome', label: R.OUTCOME, value: 'Accepted by Resend' },
        {
          key: 'resend',
          label: R.RESEND_ID,
          value: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c',
          mono: true,
        },
      ],
      links: [{ to: 'person', id: PROFILE, label: R.OPEN_PERSON }],
    });
  });

  it('a send Resend didn’t take reads amber, with no id and, for an account gone, no link', () => {
    const card = refCardOf(
      personMatch({ outcome: 'rejected', resendId: null, profileId: null }),
      ZONE,
    );
    expect(card.facts.map((f) => f.key)).toEqual(['sent', 'outcome']);
    expect(card.facts[1]).toMatchObject({ value: 'Resend turned it down', warn: true });
    expect(card.links).toEqual([]);
    expect(refCardOf(personMatch({ outcome: 'unknown' })).facts[1]).toMatchObject({
      value: 'Resend never answered',
      warn: true,
    });
  });

  it('every kind and outcome has words, none of them a raw key', () => {
    for (const kind of SENT_EMAIL_KINDS) {
      const title = refCardOf(personMatch({ kind })).title;
      expect(title).not.toBe(kind);
      expect(title).toMatch(/^[A-Z]/);
    }
    for (const outcome of SENT_EMAIL_OUTCOMES) expect(R.OUTCOME_WORDS[outcome]).toMatch(/^[A-Z]/);
    expect(refCardOf(personMatch({ kind: 'nearby_report_digest' })).title).toBe(
      'Digest of nearby reports',
    );
  });
});

describe('refCardOf: a staff email', () => {
  it('reads as the To staff tab does, opens there, and follows where it points', () => {
    const card = refCardOf(staffMatch(), ZONE);
    expect(card).toMatchObject({
      log: 'staff',
      title: 'Safety flag',
      audience: R.TO_STAFF,
      facts: [
        { key: 'sent', value: 'Wed 14 Oct · 11:12' },
        { key: 'people', label: R.PEOPLE, value: W.FOUNDER_ADDRESS },
      ],
    });
    expect(card.links).toEqual([
      { to: 'staffMail', id: staffMatch().id, label: R.OPEN_STAFF_MAIL },
      {
        to: 'staffLink',
        label: W.INBOX_LINK,
        link: expect.objectContaining({ to: '/admin/inbox', item: 'flag:k57flag0001' }),
      },
    ]);
  });

  it('a broadcast some staff missed reads amber; one with nowhere to point opens on To staff only', () => {
    const short = refCardOf(
      staffMatch({ kind: 'clerkLocks', sentTo: 'staff', recipients: 3, accepted: 2, ref: null }),
    );
    expect(short.facts[1]).toMatchObject({ value: `${W.EVERY_STAFF} · 2 of 3`, warn: true });
    expect(short.links.map((l) => l.to)).toEqual(['staffMail']);
    // A test's counts are its own (phones and an email), never amber.
    const test = refCardOf(staffMatch({ kind: 'test', recipients: 1, accepted: 0, pushes: 0 }));
    expect(test.facts[1]).not.toHaveProperty('warn');
  });

  it('never draws the record’s reference', () => {
    const card = refCardOf(staffMatch({ ref: 'flag:k57flag0001' }));
    expect(JSON.stringify(card.facts)).not.toContain('flag:');
  });
});

describe('refBoxOf', () => {
  it('nothing asked, or a failed read (its toast said so), is no card', () => {
    expect(refBoxOf(false, undefined, false)).toEqual({ state: 'closed' });
    expect(refBoxOf(true, undefined, true)).toEqual({ state: 'closed' });
  });

  it('on its way, not a REF, nobody’s, and found', () => {
    expect(refBoxOf(true, undefined, false)).toEqual({ state: 'looking' });
    expect(refBoxOf(true, NOT_A_REF, false)).toEqual({ state: 'notARef' });
    expect(refBoxOf(true, NOT_FOUND, false)).toEqual({ state: 'none', code: '0000-0000' });
    const found = refBoxOf(true, FOUND_BOTH, false, ZONE);
    expect(found).toMatchObject({ state: 'found', code: CODE });
    expect(found.state === 'found' && found.cards.map((c) => c.log)).toEqual(['person', 'staff']);
  });
});

it('sentWords: the day and the clock', () => {
  expect(sentWords(NOW, ZONE)).toBe('Wed 14 Oct · 14:12');
  expect(sentWords(NOW, 'UTC')).toBe('Wed 14 Oct · 18:12');
});

it('refHead: the code as read, or the bare word', () => {
  expect(R.refHead(CODE)).toBe('REF 4C1D-90AE');
  expect(R.refHead(null)).toBe('REF');
  expect(R.matchesNote(2)).toBe('2 emails have this REF');
});
