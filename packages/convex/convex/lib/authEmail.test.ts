import { describe, expect, test, vi } from 'vitest';
import {
  AUTH_EMAIL_SETTINGS,
  authEmailContent,
  authFromAddress,
  authKey,
  codePurpose,
  inboxOf,
  networkOf,
  pauseOf,
  signedInByEmailCode,
} from './authEmail';
import type { ClerkAuthEmail } from './clerkWebhook';

/** Sign-in and account emails, the pure rules (B08, D444). */

describe('which code a verification_code is', () => {
  test('no account: a sign-up; an address that isn’t the profile’s: a new one; else a sign-in', () => {
    expect(codePurpose({ clerkUserId: null, to: 'a@x.test', profileEmail: undefined })).toBe(
      'signUp',
    );
    expect(codePurpose({ clerkUserId: 'u', to: 'new@x.test', profileEmail: 'old@x.test' })).toBe(
      'newAddress',
    );
    // Case and spaces don't make an address new.
    expect(codePurpose({ clerkUserId: 'u', to: ' Pat@X.test', profileEmail: 'pat@x.test' })).toBe(
      'signIn',
    );
    // An account that hasn't finished onboarding has no profile: it is signing in.
    expect(codePurpose({ clerkUserId: 'u', to: 'a@x.test', profileEmail: undefined })).toBe(
      'signIn',
    );
  });
});

describe('one network, for the sign-up mark', () => {
  test('IPv4 as itself; IPv6 by its /64; IPv4 written as IPv6 is IPv4; anything else, none', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
    // The address from dev's payload, and another from the same home's /64.
    const home = networkOf('2603:7081:3201:14e7:6505:6cb:57f1:e05');
    expect(home).toBe('2603:7081:3201:14e7::/64');
    expect(networkOf('2603:7081:3201:14E7::1')).toBe(home);
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(networkOf('::1')).toBe('0:0:0:0::/64');
    for (const bad of [
      '',
      'nope',
      '999.1.1.1',
      '1:2:3',
      '1::2::3',
      '1:2:3:4:5:6:7:8:9',
      '12345::',
    ]) {
      expect(networkOf(bad)).toBeNull();
    }
  });

  test('a row keeps a keyed hash: the same value the same key, another kind, value or secret another', async () => {
    vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', 'whsec_one');
    const a = await authKey('to', 'pat@x.test');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await authKey('to', 'pat@x.test')).toBe(a);
    expect(await authKey('network', 'pat@x.test')).not.toBe(a);
    expect(await authKey('to', 'sam@x.test')).not.toBe(a);
    // A plain hash of the address isn't it: the secret is in the key.
    const plain = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gli-auth:to:pat@x.test')),
    );
    expect(a).not.toBe(Array.from(plain, (b) => b.toString(16).padStart(2, '0')).join(''));
    vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', 'whsec_two');
    expect(await authKey('to', 'pat@x.test')).not.toBe(a);
    vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', '');
    await expect(authKey('to', 'pat@x.test')).rejects.toThrow(/unset/);
    vi.unstubAllEnvs();
  });

  test('one inbox, however it’s spelled: a +tag, Gmail’s dots and its second domain fold', () => {
    expect(inboxOf(' Pat+Gli@Example.test ')).toBe('pat@example.test');
    expect(inboxOf('p.a.t+x@googlemail.com')).toBe('pat@gmail.com');
    expect(inboxOf('p.at@example.test')).toBe('p.at@example.test');
    expect(inboxOf('+only@example.test')).toBe('+only@example.test');
    expect(inboxOf('no-at-sign')).toBe('no-at-sign');
  });
});

describe('how long sign-in is paused, from Clerk’s words', () => {
  test('reads Clerk’s lockout duration into words and a length; unknown words, none', () => {
    expect(pauseOf('1 hour')).toEqual({ words: 'an hour', ms: 3_600_000 });
    expect(pauseOf('30 minutes')).toEqual({ words: '30 minutes', ms: 1_800_000 });
    expect(pauseOf('1 minute')).toEqual({ words: 'a minute', ms: 60_000 });
    expect(pauseOf('2 Days')).toEqual({ words: '2 days', ms: 172_800_000 });
    expect(pauseOf('1 day')?.words).toBe('a day');
    for (const bad of [null, '', 'forever', '0 hours', 'an hour']) expect(pauseOf(bad)).toBeNull();
  });
});

describe('the sender', () => {
  test('is AUTH_FROM_EMAIL, trimmed; unset, none', () => {
    vi.stubEnv('AUTH_FROM_EMAIL', ' Gli <auth@skate.report> ');
    expect(authFromAddress()).toBe('Gli <auth@skate.report>');
    vi.stubEnv('AUTH_FROM_EMAIL', undefined as unknown as string);
    expect(authFromAddress()).toBe('');
    vi.unstubAllEnvs();
  });
});

describe('each email in our frame', () => {
  const at = Date.UTC(2026, 11, 15, 20, 54);
  const head = {
    type: 'email.created' as const,
    emailId: 'ema_1',
    to: 'pat@x.test',
    clerkUserId: 'u',
    createdAt: at,
    clientIp: null,
  };
  const frame = { timeZone: 'America/New_York', now: at };

  test('a code: the kind’s words, the digits in the body, never in the subject or preview', () => {
    const event: ClerkAuthEmail = { ...head, slug: 'verification_code', code: '974472' };
    const signUp = authEmailContent(event, { ...frame, kind: 'signUpCode' });
    expect(signUp.subject).toBe('Your Gli sign-up code');
    expect(JSON.stringify(signUp.blocks)).toContain('974472');
    expect(`${signUp.subject} ${signUp.preview}`).not.toContain('974472');
    expect(signUp.preview).toBe(
      `Valid for the next ${AUTH_EMAIL_SETTINGS.codeValidMinutes} minutes.`,
    );
    expect(authEmailContent(event, { ...frame, kind: 'signInCode' }).subject).toBe(
      'Your Gli sign-in code',
    );
    expect(authEmailContent(event, { ...frame, kind: 'newAddressCode' }).subject).toBe(
      'Confirm your new Gli email',
    );
    // A kind that isn't a code's (never claimed so) reads as a sign-in.
    expect(authEmailContent(event, { ...frame, kind: 'emailChanged' }).subject).toBe(
      'Your Gli sign-in code',
    );
  });

  test('the address changed: to the old one, the new one masked, when in their zone', () => {
    const event: ClerkAuthEmail = {
      ...head,
      slug: 'primary_email_address_changed',
      newEmail: 'pat.new@x.test',
    };
    const e = authEmailContent(event, { ...frame, kind: 'emailChanged' });
    expect(e.subject).toBe('Your Gli email changed');
    const facts = e.blocks.find((b) => b.kind === 'facts');
    expect(facts?.kind === 'facts' && facts.rows.map((r) => r.value)).toEqual([
      'pat@x.test',
      'pa•••@x.test',
      'Tue, Dec 15, 3:54 pm',
    ]);
  });

  test('the pause: Clerk’s length in words and when it opens; unread, Clerk’s own unlock time', () => {
    const locked = (lockoutDuration: string | null, unlockTime: string | null): ClerkAuthEmail => ({
      ...head,
      slug: 'account_locked',
      lockoutDuration,
      unlockTime,
    });
    const hour = authEmailContent(locked('1 hour', null), { ...frame, kind: 'accountLocked' });
    expect(hour.subject).toBe('Sign-in to Gli is paused for an hour');
    const rows = (c: typeof hour) => {
      const f = c.blocks.find((b) => b.kind === 'facts');
      return f?.kind === 'facts' ? f.rows : [];
    };
    expect(rows(hour)).toEqual([
      { label: 'Paused at', value: 'Tue, Dec 15, 3:54 pm' },
      { label: 'Try again', value: 'Tue, Dec 15, 4:54 pm' },
    ]);
    const unread = authEmailContent(locked('a fortnight', '15 December 2026, 21:54 UTC'), {
      ...frame,
      kind: 'accountLocked',
    });
    expect(unread.subject).toBe('Sign-in to Gli is paused for a while');
    expect(rows(unread)[1]).toEqual({ label: 'Try again', value: '15 December 2026, 21:54 UTC' });
    expect(
      rows(authEmailContent(locked(null, null), { ...frame, kind: 'accountLocked' })),
    ).toHaveLength(1);
  });

  test('a passkey added or removed: what changed and when, in their zone (D479)', () => {
    const added = authEmailContent(
      { ...head, slug: 'passkey_added' },
      { ...frame, kind: 'passkeyAdded' },
    );
    expect(added.subject).toBe('A passkey was added to your Gli account');
    expect(added.blocks[1]).toEqual({
      kind: 'facts',
      rows: [{ label: 'When', value: 'Tue, Dec 15, 3:54 pm' }],
    });
    const removed = authEmailContent(
      { ...head, slug: 'passkey_removed' },
      { ...frame, kind: 'passkeyRemoved' },
    );
    expect(removed.subject).toBe('A passkey was removed from your Gli account');
  });

  test('the two notices: a sign-in link to the web app for an address with an account, none without one', () => {
    vi.stubEnv('WEB_APP_URL', 'https://skate.report/');
    try {
      const none = authEmailContent(
        { ...head, clerkUserId: null, slug: 'sign_in_attempt_email_not_found' },
        { ...frame, kind: 'signInNoAccount' },
      );
      expect(none.subject).toBe('There’s no Gli account for this email');
      // Sign-up is closed: no link to a page that would refuse them.
      expect(none.blocks.some((b) => b.kind === 'button')).toBe(false);
      const existing = authEmailContent(
        { ...head, slug: 'sign_up_attempt_email_claimed' },
        { ...frame, kind: 'signUpExisting' },
      );
      expect(existing.subject).toBe('You already have a Gli account');
      expect(existing.blocks).toContainEqual({
        kind: 'button',
        label: 'Sign in',
        href: 'https://skate.report/sign-in',
      });
      vi.stubEnv('WEB_APP_URL', '');
      const bare = authEmailContent(
        { ...head, slug: 'sign_up_attempt_email_claimed' },
        { ...frame, kind: 'signUpExisting' },
      );
      expect(bare.blocks.some((b) => b.kind === 'button')).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('a new-device sign-in: when in their zone, each detail Clerk gave, and its sign-out link (D484)', () => {
    const signOutUrl = 'https://clerk.example.test/v1/revoke?t=1&u=2';
    const full = authEmailContent(
      {
        ...head,
        slug: 'new_device_sign_in',
        signIn: { method: 'Passkey', device: 'Safari on iOS', near: 'Ely, MN, US', ip: '::1' },
        signOutUrl,
      },
      { ...frame, kind: 'newDeviceSignIn' },
    );
    expect(full.subject).toBe('New sign-in to your Gli account');
    expect(full.blocks[1]).toEqual({
      kind: 'facts',
      rows: [
        { label: 'When', value: 'Tue, Dec 15, 3:54 pm' },
        { label: 'How', value: 'Passkey' },
        { label: 'Device', value: 'Safari on iOS' },
        { label: 'Near', value: 'Ely, MN, US' },
        { label: 'IP address', value: '::1', mono: true },
      ],
    });
    expect(full.blocks).toContainEqual({
      kind: 'button',
      label: 'Sign that device out',
      href: signOutUrl,
    });
    const bare = authEmailContent(
      {
        ...head,
        slug: 'new_device_sign_in',
        signIn: { method: null, device: null, near: null, ip: null },
        signOutUrl: null,
      },
      { ...frame, kind: 'newDeviceSignIn' },
    );
    expect(bare.blocks[1]).toEqual({
      kind: 'facts',
      rows: [{ label: 'When', value: 'Tue, Dec 15, 3:54 pm' }],
    });
    expect(bare.blocks.some((b) => b.kind === 'button')).toBe(false);
  });

  test('an invitation: Clerk’s link exactly as given, and its days when Clerk said', () => {
    const actionUrl = 'https://clerk.example.test/v1/tickets/accept?ticket=t0k3n';
    const e = authEmailContent(
      { ...head, clerkUserId: null, slug: 'invitation', actionUrl, expiresInDays: 30 },
      { ...frame, kind: 'invitation' },
    );
    expect(e.subject).toBe('You’re invited to Gli');
    expect(e.blocks).toContainEqual({
      kind: 'button',
      label: 'Accept the invitation',
      href: actionUrl,
    });
    expect(JSON.stringify(e.blocks)).toContain('30 days');
    const bare = authEmailContent(
      { ...head, clerkUserId: null, slug: 'invitation', actionUrl, expiresInDays: null },
      { ...frame, kind: 'invitation' },
    );
    expect(JSON.stringify(bare.blocks)).not.toContain('days');
  });
});

describe('whether a new-device sign-in was by a code emailed to the address (D484)', () => {
  test('Clerk’s words, as words: case and spacing aside; none, or another way, no', () => {
    const words = ['Email code'];
    expect(signedInByEmailCode('Email code', words)).toBe(true);
    expect(signedInByEmailCode('  email   CODE ', words)).toBe(true);
    for (const method of ['Passkey', 'Google', 'Email code via phone', null]) {
      expect(signedInByEmailCode(method, words)).toBe(false);
    }
    // The settings' own word: what Clerk wrote for one on production.
    expect(signedInByEmailCode('Email code')).toBe(true);
    // No words set: nothing is ever by an emailed code.
    expect(signedInByEmailCode('Email code', [])).toBe(false);
  });
});
