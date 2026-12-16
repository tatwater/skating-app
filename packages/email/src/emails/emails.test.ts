import { describe, expect, it } from 'vitest';
import { renderHud } from '../hud/render';
import type { HudBlock } from '../hud/spec';
import { hudStamp } from '../hud/stamp';
import { accountLockedEmail, codeEmail, maskAddress } from './auth';
import {
  bountyAnsweredEmail,
  bountyRequestEmail,
  countWords,
  digestEmail,
  flagReviewedEmail,
  moderatorDecisionEmail,
  notificationFooter,
  skateDetectedEmail,
} from './skater';
import { previewOf, STAFF_FOOTER, STAFF_MARK, staffEmail } from './staff';
import {
  dataExportEmail,
  REPLY_NOTE_ANSWERABLE,
  REPLY_NOTE_OFF,
  supportReplyEmail,
} from './support';

const links = { settingsUrl: 'https://x.test/s', unsubscribeUrl: 'https://x.test/u' };
const kinds = (blocks: HudBlock[]) => blocks.map((b) => b.kind);

describe('notification emails', () => {
  it('quote the setting’s own label in the footer, with both links', () => {
    const f = notificationFooter('Daily digest of all reports nearby', links);
    expect(f?.text).toBe(
      'You get this because “Daily digest of all reports nearby” is on in your settings.',
    );
    expect(f?.links?.map((l) => l.href)).toEqual([links.settingsUrl, links.unsubscribeUrl]);
    expect(notificationFooter('L', links, 'you asked')?.text).toBe(
      'You get this because you asked and “L” is on in your settings.',
    );
  });

  it('count small numbers in words', () => {
    expect(countWords(1, 'lake', 'lakes')).toBe('one lake');
    expect(countWords(3, 'lake', 'lakes')).toBe('three lakes');
    expect(countWords(12, 'lake', 'lakes')).toBe('12 lakes');
  });

  it('name the one lake of a one-lake digest, and drop an unknown range', () => {
    const one = digestEmail({
      stamp: 's',
      lakes: [{ name: 'Mascoma Lake', href: 'h', reports: [{ who: 'Pat', time: '1:00 PM' }] }],
      latestUrl: 'l',
      label: 'L',
      links,
    });
    expect(one.subject).toBe('1 new report near you on Mascoma Lake');
    expect(one.meta).toEqual(['s']);
    expect(one.preview).toBe('Skaters posted on one lake within your range today.');
  });

  it('count the whole digest when the email lists only part of it', () => {
    const part = digestEmail({
      stamp: 's',
      lakes: [{ name: 'Mascoma Lake', href: 'h', reports: [{ who: 'Pat', time: '1:00 PM' }] }],
      counts: { reports: 9, lakes: 7 },
      latestUrl: 'l',
      label: 'L',
      links,
    });
    expect(part.subject).toBe('9 new reports near you across 7 lakes');
    expect(part.preview).toBe('Skaters posted on seven lakes within your range today.');
  });

  it('count a lake by its whole count when only some of its reports are listed', () => {
    const e = digestEmail({
      stamp: 's',
      lakes: [
        { name: 'Mascoma Lake', href: 'h', count: 8, reports: [{ who: 'Pat', time: '1:00 PM' }] },
      ],
      latestUrl: 'l',
      label: 'L',
      links,
    });
    expect(e.subject).toBe('8 new reports near you on Mascoma Lake');
  });

  it('say a skate with no lake plainly, and leave out what isn’t known', () => {
    const e = skateDetectedEmail({ stamp: 's', started: 'Tue', reportUrl: 'r', label: 'L', links });
    expect(e.title).toBe('You recorded a skate. Add a report?');
    expect(e.meta).toEqual(['s']);
    const facts = e.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.label)).toEqual(['Started']);
  });

  it('tell the two bounty reasons apart', () => {
    const near = bountyRequestEmail({
      stamp: 's',
      posted: 'Today',
      reason: { kind: 'nearby' },
      bountyUrl: 'b',
      label: 'L',
      links,
    });
    expect(near.title).toBe('Someone’s looking for a report on a lake you know');
    expect(near.preview).toBe('You live nearby. Can you scout it out?');
    const back = bountyRequestEmail({
      stamp: 's',
      posted: 'Today',
      reason: { kind: 'reported' },
      bountyUrl: 'b',
      label: 'L',
      links,
    });
    expect(back.preview).toBe("You reported there recently. Here's an excuse to return.");
  });

  it('count several answers and leave out a preview it can’t show', () => {
    const e = bountyAnsweredEmail({ stamp: 's', count: 3, url: 'u', label: 'L', links });
    expect(e.title).toBe('3 reports came in on a lake you asked about');
    expect(kinds(e.blocks)).toEqual(['lede', 'button', 'caution']);
    expect(e.footer.text).toContain('you posted a bounty on a lake');
  });

  it('say a dismissed flag was left up', () => {
    const e = flagReviewedEmail({ stamp: 's', resolution: 'dismissed', label: 'L', links });
    expect(e.subject).toContain('left it up');
    expect(e.title).toContain('left it up');
  });

  it('draw a decision with no note, button or caution as a lede alone', () => {
    const e = moderatorDecisionEmail({
      stamp: 's',
      subject: 'Your request was declined',
      channel: 'MAP / DECLINED',
      lede: 'A moderator looked it over.',
      label: 'L',
      links,
    });
    expect(e.title).toBe('Your request was declined');
    expect(kinds(e.blocks)).toEqual(['lede']);
  });
});

describe('support emails', () => {
  it('leave out a file it doesn’t know', () => {
    const e = dataExportEmail({
      stamp: 's',
      askedFor: 'a',
      expires: 'Fri, Jan 9',
      ttlDays: 1,
      downloadUrl: 'd',
      answerable: false,
    });
    expect(e.footer.text).toContain('Settings → Help');
    expect(e.footer.text).not.toContain('Reply to this email');
    expect(e.meta).toEqual(['s', 'LINK VALID 1 DAY']);
    const facts = e.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.length).toBe(2);
  });

  it('keep both reply footers, open on the letter with no heading, and name the writer only in an empty preview', () => {
    const off = supportReplyEmail({
      stamp: 's',
      subject: 'x',
      body: '\n\nHi\n\n\nBye\n',
      answerable: false,
    });
    expect(off.title).toBeUndefined();
    expect(off.blocks[0]).toEqual({ kind: 'letter', paragraphs: ['Hi', 'Bye'] });
    expect(off.blocks.at(-1)).toEqual({ kind: 'caution', text: REPLY_NOTE_OFF });
    const on = supportReplyEmail({
      stamp: 's',
      subject: 'x',
      body: 'Hi',
      answerable: true,
      staffName: 'Sam',
    });
    expect(on.title).toBeUndefined();
    expect(on.preview).toBe('Hi');
    expect(on.blocks.at(-1)).toEqual({ kind: 'caution', text: REPLY_NOTE_ANSWERABLE });
    const empty = supportReplyEmail({ stamp: 's', subject: 'x', body: '   ', answerable: true });
    expect(empty.preview).toBe('A reply from Gli support');
    const emptySigned = supportReplyEmail({
      stamp: 's',
      subject: 'x',
      body: '',
      answerable: true,
      staffName: 'Sam',
    });
    expect(emptySigned.preview).toBe('A reply from Sam');
  });

  it('draws a closing line that is just the staffer’s name as the letter’s sign-off', () => {
    const reply = (body: string, staffName?: string) =>
      supportReplyEmail({
        stamp: 's',
        subject: 'x',
        body,
        answerable: true,
        ...(staffName !== undefined ? { staffName } : {}),
      }).blocks[0];
    expect(reply('Hi Pat,\n\nFixed.\n\nSam', 'Sam')).toEqual({
      kind: 'letter',
      paragraphs: ['Hi Pat,', 'Fixed.'],
      signoff: 'Sam',
    });
    // Any case; an edited closing stays a paragraph; a reply that is only the name keeps it.
    expect(reply('Fixed.\n\nsam', 'Sam')).toMatchObject({ signoff: 'sam' });
    expect(reply('Fixed.\n\nSam and the Gli team', 'Sam')).toEqual({
      kind: 'letter',
      paragraphs: ['Fixed.', 'Sam and the Gli team'],
    });
    expect(reply('Sam', 'Sam')).toEqual({ kind: 'letter', paragraphs: ['Sam'] });
    expect(reply('Fixed.\n\nSam')).toEqual({ kind: 'letter', paragraphs: ['Fixed.', 'Sam'] });
  });
});

describe('auth emails', () => {
  it('masks an address past its first two letters', () => {
    expect(maskAddress('pat@lacassefarm.com')).toBe('pa•••@lacassefarm.com');
    expect(maskAddress('p@x.com')).toBe('p•••@x.com');
    expect(maskAddress('nonsense')).toBe('•••');
  });

  it('keep the code out of the subject and the preview, and draw it as one unbroken run', async () => {
    const subjects = (['signIn', 'signUp', 'newAddress'] as const).map((purpose) => {
      const e = codeEmail({ stamp: 's', purpose, code: '615208', validMinutes: 10 });
      // What a lock screen shows: the subject and the preview line. Neither carries the code.
      expect(`${e.subject} ${e.preview}`).not.toMatch(/\d{3}/);
      return e.subject;
    });
    expect(subjects).toEqual([
      'Your Gli sign-in code',
      'Your Gli sign-up code',
      'Confirm your new Gli email',
    ]);
    const e = codeEmail({ stamp: 's', purpose: 'newAddress', code: '615208', validMinutes: 10 });
    const r = await renderHud({ ...e, ref: '0000-0000' }, { base: 'https://x.test' });
    expect(r.subject).not.toContain('615208');
    // One run in both parts, so a mail program's "Copy code" finds it: never a digit a cell.
    expect(r.text).toContain('615208');
    expect(r.text).not.toContain('6 1 5');
    expect(r.html).toMatch(/>615208<\/td>/);
    expect(r.html.match(/>\d<\//g)).toBeNull();
  });

  it('say how long sign-in is paused and when it opens again, as Clerk set it', () => {
    const e = accountLockedEmail({
      stamp: 's',
      pausedAt: 'a',
      pausedFor: '30 minutes',
      tryAgain: 'After 8:12 am',
    });
    expect(e.subject).toBe('Sign-in to Gli is paused for 30 minutes');
    expect(e.title).toBe('Sign-in is paused for 30 minutes');
    expect(JSON.stringify(e.blocks)).toContain('After 8:12 am');
    // Clerk's lockout unread: "a while", and no try-again row.
    const unread = accountLockedEmail({ stamp: 's', pausedAt: 'a' });
    expect(unread.subject).toBe('Sign-in to Gli is paused for a while');
    const facts = unread.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.label)).toEqual(['Paused at']);
  });
});

describe('staff emails', () => {
  it('stamp the time first, resolve the button and default the footer', () => {
    const e = staffEmail(
      {
        subject: 'x',
        channel: 'CLERK',
        meta: ['5 TRIES'],
        title: 'T',
        blocks: [{ kind: 'facts', rows: [] }],
        button: { label: 'Open people', path: '/admin/people' },
      },
      { stamp: hudStamp(0, 'UTC'), webAppUrl: 'https://skate.report/' },
    );
    expect(e.channel).toBe('STAFF / CLERK');
    expect(e.meta).toEqual(['01 JAN 1970 · 00:00 UTC', '5 TRIES']);
    expect(e.blocks.at(-1)).toEqual({
      kind: 'button',
      label: 'Open people',
      href: 'https://skate.report/admin/people',
    });
    expect(e.footer).toEqual({ text: STAFF_FOOTER, mark: STAFF_MARK });
    expect(e.preview).toBe('T');
  });

  it('preview the first lede or paragraph', () => {
    expect(
      previewOf(
        [
          { kind: 'heading', text: 'h' },
          { kind: 'paragraph', text: 'p' },
        ],
        'f',
      ),
    ).toBe('p');
  });
});
