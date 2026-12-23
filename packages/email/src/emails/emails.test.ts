import { describe, expect, it } from 'vitest';
import { renderHud } from '../hud/render';
import type { HudSpec } from '../hud/spec';
import { hudStamp } from '../hud/stamp';
import {
  accountLockedEmail,
  codeEmail,
  emailChangedEmail,
  invitationEmail,
  maskAddress,
  newDeviceSignInEmail,
  passkeyEmail,
  signInNoAccountEmail,
  signUpExistingEmail,
} from './auth';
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
const kinds = (blocks: HudSpec['blocks']) => blocks.map((b) => b.kind);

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

  it('mark a thin-ice report in a digest and in a bounty’s answer, in both parts', async () => {
    const assets = { base: 'https://x.test' };
    const marked = /<span class="gl-bad"[^>]*>Thin ice: 1\.5″<\/span>/g;
    const digest = await renderHud(
      digestEmail({
        stamp: 's',
        lakes: [
          {
            name: 'Little Otter Pond',
            href: 'h',
            reports: [
              { who: 'Robin', time: '1:00 PM', rating: 'GREAT', mark: 'Thin ice: 1.5″' },
              { who: 'Sam', time: '2:00 PM' },
            ],
          },
        ],
        latestUrl: 'l',
        label: 'L',
        links,
      }),
      assets,
    );
    expect(digest.html.match(marked)).toHaveLength(1);
    expect(digest.text).toContain('- Robin, 1:00 PM, GREAT, Thin ice: 1.5″\n- Sam, 2:00 PM\n');
    const answered = await renderHud(
      bountyAnsweredEmail({
        stamp: 's',
        count: 1,
        report: { who: 'Robin', when: 'NOW', mark: 'Thin ice: 1.5″', quote: 'Smooth.' },
        url: 'u',
        label: 'L',
        links,
      }),
      assets,
    );
    expect(answered.html.match(marked)).toHaveLength(1);
    expect(answered.text).toContain('Robin — NOW\nThin ice: 1.5″\n> Smooth.');
  });

  it('say a skate with no lake plainly, and leave out what isn’t known', () => {
    const e = skateDetectedEmail({ stamp: 's', started: 'Tue', reportUrl: 'r', label: 'L', links });
    expect(e.title).toBe('You recorded a skate. Add a report?');
    expect(e.meta).toEqual(['s']);
    const facts = e.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.label)).toEqual(['Started']);
  });

  it("credit a watch's skate to its device, with its map and key under the lede", async () => {
    const map = { src: 'https://x.test/m.png', alt: 'Map of your track', width: 600, height: 320 };
    const e = skateDetectedEmail({
      stamp: 's',
      lake: 'Mascoma Lake',
      started: 'Today, 9:30 AM',
      device: 'Garmin fēnix 8',
      source: 'Strava',
      map,
      reportUrl: 'https://x.test/latest?postSkate=a1',
      label: 'L',
      links,
    });
    expect(e.title).toBe('You skated on Mascoma Lake. Add a report?');
    // The maker's name is never set in capitals: no VIA stamp for a device.
    expect(e.meta).toEqual(['s']);
    expect(kinds(e.blocks).slice(0, 4)).toEqual(['lede', 'caution', 'image', 'legend']);
    expect(e.blocks[1]).toEqual({
      kind: 'caution',
      text: 'Nothing gets posted unless you write the report and send it.',
    });
    expect(e.blocks[2]).toEqual({ kind: 'image', ...map });
    const facts = e.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.at(-1)).toEqual({
      label: 'From',
      value: 'Your Garmin fēnix 8 activity',
    });
    const r = await renderHud({ ...e, ref: '0000-0000' }, { base: 'https://x.test' });
    expect(r.html).toContain('src="https://x.test/m.png"');
    expect(r.html).toContain('href="https://x.test/latest?postSkate=a1"');
    expect(r.text).toContain('Garmin fēnix 8');
    expect(r.text).not.toContain('GARMIN');
  });

  it('say a skate kept without its track was out at the lake, and draw no map', () => {
    const e = skateDetectedEmail({
      stamp: 's',
      lake: 'Mascoma Lake',
      started: 'Today, 9:30 AM',
      device: 'Garmin',
      nearOnly: { day: 'today' },
      reportUrl: 'r',
      label: 'L',
      links,
    });
    expect(e.title).toBe('You were out at Mascoma Lake today. Add a report?');
    expect(kinds(e.blocks)).not.toContain('image');
    expect(
      skateDetectedEmail({
        stamp: 's',
        started: 'x',
        nearOnly: {},
        reportUrl: 'r',
        label: 'L',
        links,
      }).title,
    ).toBe('You were out near a lake. Add a report?');
  });

  it('ask a second time in the evening, in its own words', () => {
    const e = skateDetectedEmail({
      stamp: 's',
      lake: 'Mascoma Lake',
      started: 'x',
      device: 'Garmin',
      reminder: true,
      reportUrl: 'r',
      label: 'L',
      links,
    });
    expect(e.title).toBe('Still want to add a report on Mascoma Lake?');
    expect(e.preview).toMatch(/^There's still time/);
    expect(
      skateDetectedEmail({
        stamp: 's',
        started: 'x',
        reminder: true,
        reportUrl: 'r',
        label: 'L',
        links,
      }).title,
    ).toBe('Still want to add a report on your skate?');
    // A source without a device keeps its stamp.
    expect(
      skateDetectedEmail({
        stamp: 's',
        started: 'x',
        source: 'Strava',
        reportUrl: 'r',
        label: 'L',
        links,
      }).meta,
    ).toEqual(['s', 'VIA STRAVA']);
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

  it('put the code first, then how long it lasts; the preview is that line alone', () => {
    for (const purpose of ['signIn', 'signUp', 'newAddress', 'groupReply'] as const) {
      const e = codeEmail({ stamp: 's', purpose, code: '615208', validMinutes: 10 });
      expect(e.preview).toBe('Valid for the next 10 minutes.');
      expect(e.blocks.slice(0, 2)).toEqual([
        { kind: 'code', digits: '615208' },
        { kind: 'paragraph', text: 'Valid for the next 10 minutes.' },
      ]);
    }
  });

  it('say only what a code is worth when nobody asked for it: claims no account needs one', () => {
    const notes = (['signIn', 'signUp', 'newAddress', 'groupReply'] as const).map((purpose) =>
      JSON.stringify(codeEmail({ stamp: 's', purpose, code: '615208', validMinutes: 10 }).blocks),
    );
    expect(notes[0]).toContain(
      "Didn't ask for one? You can safely ignore this. The code is no use to anyone who doesn't have it, and it stops working on its own.",
    );
    // Since passkeys, Google, Apple and a phone number, none says the code is the only way in.
    for (const n of notes) {
      expect(n).not.toMatch(/without the code|only way|every sign-in|only this inbox/i);
    }
  });

  it('never carry a code in any sign-in or account email’s subject or preview', () => {
    // What a lock screen or a watch shows. The code is in a code email's body alone, and the
    // notices have none to show.
    const code = '615208';
    const all = [
      ...(['signIn', 'signUp', 'newAddress', 'groupReply'] as const).map((purpose) =>
        codeEmail({ stamp: 's', purpose, code, validMinutes: 10 }),
      ),
      emailChangedEmail({ stamp: 's', was: 'a@x.test', now: 'b•••@x.test', when: 'w' }),
      accountLockedEmail({ stamp: 's', pausedAt: 'a', pausedFor: 'an hour', tryAgain: 'b' }),
      passkeyEmail({ stamp: 's', change: 'added', when: 'w' }),
      passkeyEmail({ stamp: 's', change: 'removed', when: 'w' }),
      signInNoAccountEmail({ stamp: 's' }),
      signUpExistingEmail({ stamp: 's', signInUrl: 'https://x.test/sign-in' }),
      invitationEmail({ stamp: 's', actionUrl: 'https://x.test/accept?t=1', expiresInDays: 30 }),
      newDeviceSignInEmail({ stamp: 's', when: 'w', ip: '203.0.113.7' }),
    ];
    for (const e of all) {
      expect(`${e.subject} ${e.preview}`).not.toContain(code);
      expect(`${e.subject} ${e.preview}`).not.toMatch(/\d{4,}/);
    }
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
    // Since passkeys and Google, not every sign-in needs a code: the email doesn't say it does, nor
    // that nobody got in, which a pause can't prove.
    expect(JSON.stringify(e.blocks)).not.toContain('every sign-in needs a code');
    expect(JSON.stringify(e.blocks)).not.toContain('nobody got in');
    expect(JSON.stringify(e.blocks)).toContain('the wrong codes were all turned away');
  });

  it('say a passkey was added or removed, when, and to reply if it wasn’t them', () => {
    const added = passkeyEmail({ stamp: 's', change: 'added', when: 'Fri, Dec 18, 7:40 pm' });
    expect(added.subject).toBe('A passkey was added to your Gli account');
    expect(added.channel).toBe('AUTH / PASSKEY ADDED');
    expect(added.title).toBe('A passkey was added');
    expect(added.preview).toBe(
      'A new passkey was added to your Gli account. Whoever has it can sign in without a code.',
    );
    expect(kinds(added.blocks)).toEqual(['lede', 'facts', 'paragraph']);
    expect(added.blocks[1]).toEqual({
      kind: 'facts',
      rows: [{ label: 'When', value: 'Fri, Dec 18, 7:40 pm' }],
    });
    expect(JSON.stringify(added.blocks)).toContain('reply to this message right away');
    expect(JSON.stringify(added.blocks)).toContain('Settings → Account');
    expect(added.footer.text).toBe(
      'Sent because a passkey was added on the Gli account for this address. If something seems suspicious, reply to this message to contact support.',
    );
    const removed = passkeyEmail({ stamp: 's', change: 'removed', when: 'w' });
    expect(removed.subject).toBe('A passkey was removed from your Gli account');
    expect(removed.channel).toBe('AUTH / PASSKEY REMOVED');
    expect(removed.title).toBe('A passkey was removed');
    expect(removed.preview).toBe(
      'A passkey was removed from your Gli account. It can’t be used to sign in anymore.',
    );
    expect(JSON.stringify(removed.blocks)).toContain('reply to this message right away');
    expect(removed.footer.text).toContain('a passkey was removed on the Gli account');
  });

  it('tell an address no account has that no code went, with no sign-up link while sign-up is closed', () => {
    const e = signInNoAccountEmail({ stamp: 's' });
    expect(e.subject).toBe('There’s no Gli account for this email');
    expect(e.title).toBe('No account for this email');
    expect(e.preview).toBe(
      'Someone just tried to sign in to Gli with this address, but there’s no Gli account for it, so no code was sent.',
    );
    expect(kinds(e.blocks)).toEqual(['lede', 'paragraph', 'paragraph']);
    expect(JSON.stringify(e.blocks)).toContain('you might have signed up with a different email');
    expect(JSON.stringify(e.blocks)).not.toMatch(/sign up|make an account/i);
    expect(JSON.stringify(e.blocks)).toContain('Didn’t try to sign in? You can ignore this.');
    expect(e.footer.text).toContain(
      'Sent because someone tried to sign in to Gli with this address.',
    );
  });

  it('tell of a sign-in on a new device: each detail given, Clerk’s sign-out link, and what to do', () => {
    const e = newDeviceSignInEmail({
      stamp: 's',
      when: 'Fri, Dec 18, 7:40 pm',
      method: 'Email code',
      device: 'Chrome on macOS',
      near: 'Duluth, MN, US',
      ip: '203.0.113.7',
      signOutUrl: 'https://clerk.x.test/revoke?t=1',
    });
    expect(e.subject).toBe('New sign-in to your Gli account');
    expect(e.channel).toBe('AUTH / NEW DEVICE');
    expect(e.title).toBe('A sign-in on a new device');
    expect(e.preview).toBe('Your Gli account was used to sign in on a new device.');
    expect(kinds(e.blocks)).toEqual(['lede', 'facts', 'paragraph', 'button', 'paragraph']);
    expect(e.blocks[1]).toEqual({
      kind: 'facts',
      rows: [
        { label: 'When', value: 'Fri, Dec 18, 7:40 pm' },
        { label: 'How', value: 'Email code' },
        { label: 'Device', value: 'Chrome on macOS' },
        { label: 'Near', value: 'Duluth, MN, US' },
        { label: 'IP address', value: '203.0.113.7', mono: true },
      ],
    });
    expect(e.blocks[3]).toEqual({
      kind: 'button',
      label: 'Sign that device out',
      href: 'https://clerk.x.test/revoke?t=1',
    });
    expect(JSON.stringify(e.blocks)).toContain(
      'sign that device out now, then reply to this message',
    );
    // Settings' own way to end every other session, named by its button (D486), with or without
    // Clerk's link.
    const settings = {
      kind: 'paragraph',
      text: 'In Settings → Account on the web you can also choose “Sign out everywhere else” to stay signed in only on the browser you’re using, and remove any passkey or connected account you don’t recognize.',
    };
    expect(e.blocks[4]).toEqual(settings);
    expect(e.footer.text).toBe(
      'Sent because the Gli account for this address was signed in to on a new device. If something seems suspicious, reply to this message to contact support.',
    );
    // Without Clerk's link or any detail: the time alone, and a reply is the way to end it.
    const bare = newDeviceSignInEmail({ stamp: 's', when: 'w' });
    expect(kinds(bare.blocks)).toEqual(['lede', 'facts', 'paragraph', 'paragraph']);
    expect(bare.blocks[1]).toEqual({ kind: 'facts', rows: [{ label: 'When', value: 'w' }] });
    expect(JSON.stringify(bare.blocks)).toContain(
      'reply to this message right away and we’ll help you sign that device out',
    );
    expect(bare.blocks[3]).toEqual(settings);
  });

  it('tell an address with an account that no new one was made, with a way to sign in', () => {
    const e = signUpExistingEmail({ stamp: 's', signInUrl: 'https://x.test/sign-in' });
    expect(e.subject).toBe('You already have a Gli account');
    expect(e.title).toBe('You already have an account');
    expect(e.preview).toBe(
      'Someone just tried to sign up for Gli with this address, but it already has an account, so no new one was made.',
    );
    expect(kinds(e.blocks)).toEqual(['lede', 'paragraph', 'button', 'paragraph']);
    expect(e.blocks[2]).toEqual({
      kind: 'button',
      label: 'Sign in',
      href: 'https://x.test/sign-in',
    });
    expect(JSON.stringify(e.blocks)).toContain('Didn’t try to sign up? You can ignore this.');
    expect(e.footer.text).toContain(
      'Sent because someone tried to sign up for Gli with this address.',
    );
    expect(kinds(signUpExistingEmail({ stamp: 's' }).blocks)).toEqual([
      'lede',
      'paragraph',
      'paragraph',
    ]);
  });

  it('carry Clerk’s invitation link exactly as given, and say how long it lasts when Clerk does', async () => {
    const link = 'https://clerk.x.test/v1/tickets/accept?ticket=a.b_c-d&x=1%2F2';
    const e = invitationEmail({ stamp: 's', actionUrl: link, expiresInDays: 30 });
    expect(e.subject).toBe('You’re invited to Gli');
    expect(e.title).toBe('You’re invited to Gli');
    expect(e.preview).toBe(
      'You’ve been invited to join Gli, where skaters share what they find on the ice.',
    );
    expect(e.blocks[1]).toEqual({ kind: 'button', label: 'Accept the invitation', href: link });
    expect(JSON.stringify(e.blocks)).toContain('The link works for 30 days.');
    expect(
      JSON.stringify(invitationEmail({ stamp: 's', actionUrl: link, expiresInDays: 1 }).blocks),
    ).toContain('The link works for a day.');
    expect(kinds(invitationEmail({ stamp: 's', actionUrl: link }).blocks)).toEqual([
      'lede',
      'button',
      'paragraph',
    ]);
    const r = await renderHud({ ...e, ref: '0000-0000' }, { base: 'https://x.test' });
    // The href is Clerk's, untouched (only HTML-escaped), and the text part prints it whole.
    expect(r.html).toContain(`href="${link.replaceAll('&', '&amp;')}"`);
    expect(r.text).toContain(`Accept the invitation: ${link}`);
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
