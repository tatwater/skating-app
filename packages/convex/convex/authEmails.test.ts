import { EMAIL_REF_PATTERN } from '@skating/core';
import { convexTest } from 'convex-test';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { SENDING_STALE_MS } from './authEmails';
import { AUTH_EMAIL_SETTINGS, authKey, GROUP_REPLY_PENDING_MS, inboxOf } from './lib/authEmail';
import { AUTH_SENDER_UNSET_LOG } from './lib/authEmailRoute';
import { reduceEvent } from './lib/clerkWebhook';
import schema from './schema';

/**
 * **Sign-in and account emails** (B08, D444, §11: "the Clerk webhook: signature refused, idempotent on
 * retry, each template routed"): Clerk's `email.created`, in the shapes dev's own payloads had on
 * 2026-12-15 (the code and the addresses are made up), through the signed webhook to Resend.
 */

const modules = import.meta.glob('./**/*.*s');
const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-clerk!')}`;
const FROM = 'Gli <auth@skate.report>';
const SUPPORT = 'support@skate.report';
const NOW = Date.UTC(2026, 11, 15, 20, 54);
const IP = '2603:7081:3201:14e7:6505:6cb:57f1:e05';

type Sent = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
  tags?: Array<{ name: string; value: string }>;
};
const sent: Sent[] = [];
const keys: string[] = [];
/** Every body asked of Resend, answered or not. */
const bodies: string[] = [];
let resendStatus = 200;

/** One `email.created` as Clerk posts it. */
function created(
  slug: string,
  vars: Record<string, unknown>,
  over: { id?: string; to?: string; user?: string | null; at?: number; ip?: string | null } = {},
) {
  return {
    type: 'email.created',
    object: 'event',
    timestamp: over.at ?? NOW,
    instance_id: 'ins_test',
    data: {
      id: over.id ?? `ema_${Math.random().toString(36).slice(2)}`,
      object: 'email',
      slug,
      to_email_address: over.to ?? 'pat@example.test',
      email_address_id: 'idn_1',
      user_id: over.user === undefined ? 'user_pat' : over.user,
      delivered_by_clerk: true,
      status: 'queued',
      subject: '[Development] a subject',
      body: '<html>Clerk’s own</html>',
      data: { app: { name: 'Skating App' }, ...vars },
    },
    event_attributes: {
      http_request: { client_ip: over.ip === undefined ? IP : over.ip, user_agent: 'Chrome' },
    },
  };
}
const code = (c: string, over?: Parameters<typeof created>[2]) =>
  created(
    'verification_code',
    {
      otp_code: c,
      requested_at: '15 December 2026, 20:54 UTC',
      requested_by: 'Chrome, Macintosh',
      requested_from: `${IP}, Delmar, United States`,
    },
    over,
  );

function signed(payload: unknown) {
  const body = JSON.stringify(payload);
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(Math.floor(Date.now() / 1000)),
      'svix-signature': new Webhook(SECRET).sign(id, new Date(), body),
    },
  };
}

function world() {
  const t = convexTest(schema, modules);
  const post = async (payload: unknown) =>
    (await t.fetch('/clerk-webhook', { method: 'POST', ...signed(payload) })).status;
  const pat = () =>
    t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'user_pat',
        displayName: 'Pat',
        username: 'pat',
        email: 'pat@example.test',
        timezone: 'America/Chicago',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: {
          activityDetected: true,
          bountyRequest: true,
          hazardConfirmation: true,
          bountyAnswered: true,
          reportRated: true,
          reportCommented: true,
          contentFlagResolved: true,
          favoriteReport: true,
          nearbyReportDigest: false,
          greatReportNearby: false,
          moderatorDecision: false,
          supportEmailReceived: false,
        },
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: Date.now(),
      }),
    );
  const rows = () => t.run((ctx) => ctx.db.query('authEmails').collect());
  const log = () => t.run((ctx) => ctx.db.query('sentEmails').collect());
  return { t, post, pat, rows, log };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sent.length = 0;
  keys.length = 0;
  bodies.length = 0;
  resendStatus = 200;
  vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', SECRET);
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('AUTH_FROM_EMAIL', FROM);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('OPERATOR_ALERT_EMAIL', '');
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://agile-bee-397.convex.cloud');
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === 'https://api.resend.com/emails') {
        const headers = new Headers(init?.headers);
        keys.push(headers.get('Idempotency-Key') ?? '');
        bodies.push(String(init?.body));
        if (resendStatus !== 200) return new Response('{}', { status: resendStatus });
        sent.push(JSON.parse(String(init?.body)) as Sent);
        return new Response('{"id":"re_1"}', { status: 200 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('reduceEvent: email.created', () => {
  test('the three slugs that are ours, whole; the code never anywhere but `code`', () => {
    expect(reduceEvent(code('974472', { id: 'ema_1', user: null }))).toEqual({
      type: 'email.created',
      slug: 'verification_code',
      emailId: 'ema_1',
      to: 'pat@example.test',
      clerkUserId: null,
      createdAt: NOW,
      clientIp: IP,
      code: '974472',
    });
    expect(
      reduceEvent(
        created('primary_email_address_changed', { new_email_address: 'pat.new@example.test' }),
      ),
    ).toMatchObject({ slug: 'primary_email_address_changed', newEmail: 'pat.new@example.test' });
    expect(
      reduceEvent(
        created('account_locked', {
          failed_attempts: '10',
          locked_date: '15 December 2026, 20:54 UTC',
          lockout_duration: '1 hour',
          unlock_time: '15 December 2026, 21:54 UTC',
        }),
      ),
    ).toMatchObject({
      slug: 'account_locked',
      lockoutDuration: '1 hour',
      unlockTime: '15 December 2026, 21:54 UTC',
    });
    expect(reduceEvent(created('account_locked', {}, { ip: null }))).toMatchObject({
      lockoutDuration: null,
      unlockTime: null,
      clientIp: null,
    });
  });

  test('every other template stays Clerk’s; a code-less or address-less one is ignored', () => {
    expect(reduceEvent(created('magic_link_sign_in', {}))).toEqual({
      type: 'ignored',
      raw: 'email.created:magic_link_sign_in',
    });
    expect(reduceEvent(created('', {}))).toMatchObject({ raw: 'email.created:no-slug' });
    expect(reduceEvent(code('12ab56'))).toMatchObject({ type: 'ignored' });
    expect(reduceEvent(created('primary_email_address_changed', {}))).toMatchObject({
      type: 'ignored',
    });
    const noAddress = code('123456');
    noAddress.data.to_email_address = '';
    expect(reduceEvent(noAddress)).toMatchObject({ type: 'ignored' });
    // No template data and no request Clerk saw: the code is missing, so ignored; a pause still reduces.
    const { event_attributes: _a, ...noRequest } = created('account_locked', {});
    noRequest.data.data = undefined as never;
    expect(reduceEvent(noRequest)).toMatchObject({ slug: 'account_locked', clientIp: null });
    // No timestamp: now.
    const { timestamp: _, ...bare } = code('123456');
    expect(reduceEvent(bare)).toMatchObject({ createdAt: NOW });
  });
});

describe('reduceEvent: the notices that are ours too (D479)', () => {
  const invite = (vars: Record<string, unknown>, over?: Parameters<typeof created>[2]) =>
    created('invitation', vars, { user: null, ...over });
  const LINK = 'https://clerk.example.test/v1/tickets/accept?ticket=t0k3n.abc';

  test('a passkey added or removed and the two Strict notices need only the email’s id and address', () => {
    for (const slug of [
      'passkey_added',
      'passkey_removed',
      'sign_in_attempt_email_not_found',
      'sign_up_attempt_email_claimed',
    ] as const) {
      expect(reduceEvent(created(slug, {}, { id: 'ema_n' }))).toEqual({
        type: 'email.created',
        slug,
        emailId: 'ema_n',
        to: 'pat@example.test',
        clerkUserId: 'user_pat',
        createdAt: NOW,
        clientIp: IP,
      });
      const noId = created(slug, {});
      noId.data.id = '';
      expect(reduceEvent(noId)).toEqual({
        type: 'ignored',
        raw: `email.created:${slug}:incomplete`,
      });
      const noTo = created(slug, {});
      noTo.data.to_email_address = undefined as never;
      expect(reduceEvent(noTo)).toEqual({
        type: 'ignored',
        raw: `email.created:${slug}:incomplete`,
      });
    }
    // An address with no account: no user.
    expect(
      reduceEvent(created('sign_in_attempt_email_not_found', {}, { user: null })),
    ).toMatchObject({ clerkUserId: null });
  });

  test('an invitation carries Clerk’s link untouched, and its days when they read as days', () => {
    expect(
      reduceEvent(
        invite({ action_url: LINK, invitation: { expires_in_days: 30 } }, { id: 'ema_i' }),
      ),
    ).toEqual({
      type: 'email.created',
      slug: 'invitation',
      emailId: 'ema_i',
      to: 'pat@example.test',
      clerkUserId: null,
      createdAt: NOW,
      clientIp: IP,
      actionUrl: LINK,
      expiresInDays: 30,
    });
    expect(
      reduceEvent(invite({ action_url: LINK, invitation: { expires_in_days: '7' } })),
    ).toMatchObject({ expiresInDays: 7 });
    for (const days of [0, 366, 1.5, '30 days', null, -1]) {
      expect(
        reduceEvent(invite({ action_url: LINK, invitation: { expires_in_days: days } })),
      ).toMatchObject({ actionUrl: LINK, expiresInDays: null });
    }
    expect(reduceEvent(invite({ action_url: LINK }))).toMatchObject({ expiresInDays: null });
    // Clerk names the variable `invitation.expires_in_days`; read flat as well as nested.
    expect(
      reduceEvent(invite({ action_url: LINK, 'invitation.expires_in_days': 14 })),
    ).toMatchObject({ expiresInDays: 14 });
  });

  test('an invitation without a link we would send is ignored, never sent half-filled', () => {
    for (const action_url of [
      undefined,
      '',
      'not a url',
      'http://clerk.example.test/accept',
      'javascript:alert(1)',
      ` ${LINK}`,
      42,
    ]) {
      expect(reduceEvent(invite({ action_url }))).toEqual({
        type: 'ignored',
        raw: 'email.created:invitation:no-link',
      });
    }
    const noTo = invite({ action_url: LINK });
    noTo.data.to_email_address = '';
    expect(reduceEvent(noTo)).toMatchObject({
      type: 'ignored',
      raw: 'email.created:invitation:incomplete',
    });
  });

  test('a slug that isn’t ours is logged by name; one Clerk isn’t delivering either is warned', () => {
    const warn = vi.mocked(console.warn);
    const log = vi.mocked(console.log);
    expect(reduceEvent(created('organization_invitation', {}))).toEqual({
      type: 'ignored',
      raw: 'email.created:organization_invitation',
    });
    expect(log).toHaveBeenCalledWith(
      "clerk-webhook: email.created (organization_invitation) is Clerk's to send — ignored",
    );
    const off = created('passkey_registered', {});
    off.data.delivered_by_clerk = false;
    reduceEvent(off);
    expect(warn).toHaveBeenCalledWith(
      "clerk-webhook: email.created (passkey_registered) — not ours, and Clerk isn't sending it",
    );
    // Nothing personal in either line.
    for (const call of [...log.mock.calls, ...warn.mock.calls]) {
      expect(String(call[0])).not.toContain('example.test');
    }
  });
});

describe('POST /clerk-webhook: email.created', () => {
  test('a sign-up code: from auth@, the right words, the digits in the body only, logged by REF', async () => {
    const w = world();
    expect(await w.post(code('974472', { id: 'ema_up', user: null }))).toBe(200);
    expect(sent).toHaveLength(1);
    const mail = sent[0];
    expect(mail?.from).toBe(FROM);
    expect(mail?.to).toBe('pat@example.test');
    expect(mail?.subject).toBe('[DEV] Your Gli sign-up code');
    expect(mail?.subject).not.toContain('974472');
    expect(mail?.text).toContain('974472');
    expect(mail?.reply_to).toBe('support+dev@skate.report');
    expect(keys).toEqual(['ema_up']);
    const ref = mail?.tags?.find((tag) => tag.name === 'ref')?.value;
    expect(mail?.tags).toContainEqual({ name: 'kind', value: 'signUpCode' });
    const [row] = await w.rows();
    // A digest, never the address or the network.
    expect(row).toMatchObject({ kind: 'signUpCode', status: 'sent', clerkEmailId: 'ema_up' });
    expect(JSON.stringify(row)).not.toContain('example.test');
    expect(JSON.stringify(row)).not.toContain('2603');
    expect(row?.ipKey).toMatch(/^[0-9a-f]{64}$/);
    const [logged] = await w.log();
    expect(logged).toMatchObject({ kind: 'signUpCode', outcome: 'accepted', resendId: 're_1' });
    expect(logged?.refCode).toMatch(EMAIL_REF_PATTERN);
    expect(logged?.refCode).toBe(ref);
    expect(logged?.profileId).toBeUndefined();
  });

  test('a sign-in and a new address are told apart by the profile’s own address; both logged to it', async () => {
    const w = world();
    const patId = await w.pat();
    expect(await w.post(code('111111'))).toBe(200);
    expect(await w.post(code('222222', { to: 'pat.new@example.test' }))).toBe(200);
    expect(sent.map((m) => m.subject)).toEqual([
      '[DEV] Your Gli sign-in code',
      '[DEV] Confirm your new Gli email',
    ]);
    expect(sent[1]?.to).toBe('pat.new@example.test');
    // Pat's own zone tells the time.
    expect(sent[0]?.text).toContain('CST');
    expect((await w.log()).map((r) => [r.kind, r.profileId])).toEqual([
      ['signInCode', patId],
      ['newAddressCode', patId],
    ]);
  });

  test('a code to the group reply address being added reads as that, only while it is pending (B08-3b)', async () => {
    const w = world();
    const patId = await w.pat();
    await w.t.run((ctx) =>
      ctx.db.patch(patId, {
        groupReplyPendingEmail: 'pat.groups@example.test',
        groupReplyPendingAt: NOW - 60_000,
      }),
    );
    expect(await w.post(code('444444', { to: 'Pat.Groups@example.test' }))).toBe(200);
    // Another new address at the same time is still a new sign-in address.
    expect(await w.post(code('555555', { to: 'pat.other@example.test', id: 'ema_other' }))).toBe(
      200,
    );
    expect(sent.map((m) => m.subject)).toEqual([
      '[DEV] Confirm your group reply address',
      '[DEV] Confirm your new Gli email',
    ]);
    expect(sent[0]?.text).toContain('444444');
    expect((await w.log()).map((r) => r.kind)).toEqual(['groupReplyCode', 'newAddressCode']);
    // Past its window, the pending address is no longer what the code is for.
    vi.setSystemTime(NOW + GROUP_REPLY_PENDING_MS + 60_000);
    expect(
      await w.post(
        code('666666', {
          to: 'pat.groups@example.test',
          id: 'ema_late',
          at: NOW + GROUP_REPLY_PENDING_MS + 60_000,
        }),
      ),
    ).toBe(200);
    expect(sent[2]?.subject).toBe('[DEV] Confirm your new Gli email');
  });

  test('the address changed goes to the old one; the pause says Clerk’s length', async () => {
    const w = world();
    await w.pat();
    await w.post(
      created('primary_email_address_changed', { new_email_address: 'pat.new@example.test' }),
    );
    await w.post(created('account_locked', { lockout_duration: '30 minutes' }));
    expect(sent.map((m) => [m.subject, m.to])).toEqual([
      ['[DEV] Your Gli email changed', 'pat@example.test'],
      ['[DEV] Sign-in to Gli is paused for 30 minutes', 'pat@example.test'],
    ]);
    expect(sent[0]?.text).toContain('pa•••@example.test');
    expect((await w.rows()).map((r) => r.kind)).toEqual(['emailChanged', 'accountLocked']);
  });

  test('Clerk’s retry sends nothing twice; a failed send asks for one, and the retry sends under the same REF', async () => {
    const w = world();
    const event = code('333333', { id: 'ema_retry' });
    expect(await w.post(event)).toBe(200);
    expect(await w.post(event)).toBe(200);
    expect(sent).toHaveLength(1);

    resendStatus = 503;
    const flaky = code('444444', { id: 'ema_flaky' });
    expect(await w.post(flaky)).toBe(503);
    const [failed] = (await w.rows()).filter((r) => r.clerkEmailId === 'ema_flaky');
    expect(failed?.status).toBe('failed');
    resendStatus = 200;
    vi.setSystemTime(NOW + 5 * 60_000);
    expect(await w.post(flaky)).toBe(200);
    expect(keys.slice(-2)).toEqual(['ema_flaky', 'ema_flaky']);
    // The same email both times, minutes apart, so Resend's idempotency key matches it.
    expect(bodies.at(-1)).toBe(bodies.at(-2));
    const [settled] = (await w.rows()).filter((r) => r.clerkEmailId === 'ema_flaky');
    expect(settled).toMatchObject({ status: 'sent', refCode: failed?.refCode });
    expect((await w.log()).map((r) => r.outcome)).toEqual(['accepted', 'unknown', 'accepted']);

    // A refusal that can't be fixed by trying again is settled, not retried.
    resendStatus = 422;
    expect(await w.post(code('555555', { id: 'ema_bad' }))).toBe(200);
  });

  test('a retry while the first try is still sending asks Clerk to come back', async () => {
    const w = world();
    await w.t.run((ctx) =>
      ctx.db.insert('authEmails', {
        clerkEmailId: 'ema_busy',
        kind: 'signInCode',
        toKey: 'k',
        createdAt: NOW,
        claimedAt: NOW - 30_000,
        status: 'sending',
        refCode: '1234-ABCD',
      }),
    );
    expect(await w.post(code('123456', { id: 'ema_busy' }))).toBe(503);
    expect(sent).toHaveLength(0);
  });

  test('a claim stuck sending is taken over after two minutes, never before', async () => {
    const w = world();
    const claim = (id: string) =>
      w.t.mutation(internal.authEmails.claim, {
        clerkEmailId: id,
        slug: 'verification_code',
        clerkUserId: 'user_pat',
        to: 'pat@example.test',
        toKey: 'k',
        networkKey: null,
        createdAt: NOW,
      });
    const first = await claim('ema_stuck');
    expect(first.go).toBe(true);
    expect(await claim('ema_stuck')).toEqual({ go: false, why: 'busy' });
    vi.setSystemTime(NOW + SENDING_STALE_MS + 1);
    expect(await claim('ema_stuck')).toMatchObject({
      go: true,
      refCode: first.go ? first.refCode : '',
      stampAt: NOW,
    });
    // Taken over: its own clock starts again.
    expect(await claim('ema_stuck')).toEqual({ go: false, why: 'busy' });
    // A failed row that never got a REF is given one on its retry.
    await w.t.run((ctx) =>
      ctx.db.insert('authEmails', {
        clerkEmailId: 'ema_noref',
        kind: 'signInCode',
        toKey: 'k',
        createdAt: NOW,
        claimedAt: NOW,
        status: 'failed',
      }),
    );
    const retaken = await claim('ema_noref');
    expect(retaken.go && retaken.refCode).toMatch(EMAIL_REF_PATTERN);
  });

  test('a code past its ten minutes is never sent; without AUTH_FROM_EMAIL none is', async () => {
    const w = world();
    const late = code('666666', {
      at: NOW - (AUTH_EMAIL_SETTINGS.codeValidMinutes * 60_000 + 1),
    });
    expect(await w.post(late)).toBe(200);
    // The change and the pause aren't codes: late, still sent.
    expect(await w.post(created('account_locked', {}, { at: NOW - 60 * 60_000 }))).toBe(200);
    expect(sent.map((m) => m.subject)).toEqual(['[DEV] Sign-in to Gli is paused for a while']);

    // Clerk's test addresses get nothing from Clerk, and nothing from us.
    expect(await w.post(code('424242', { to: 'probe+clerk_test@example.com', user: null }))).toBe(
      200,
    );
    expect(sent).toHaveLength(1);
    expect(await w.rows()).toHaveLength(1);

    vi.stubEnv('AUTH_FROM_EMAIL', '');
    expect(await w.post(code('777777'))).toBe(200);
    expect(sent).toHaveLength(1);
    expect(console.log).toHaveBeenCalledWith(AUTH_SENDER_UNSET_LOG);
  });

  test('a send that throws asks Clerk to retry', async () => {
    const w = world();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      }),
    );
    // Resend's transport never throws (`unknown`): 503 from the outcome, the row failed.
    expect(await w.post(code('888888', { id: 'ema_net' }))).toBe(503);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', SECRET);
    const boom = vi.spyOn(crypto.subtle, 'sign').mockRejectedValueOnce(new Error('no key'));
    expect(await w.post(code('999999', { id: 'ema_boom' }))).toBe(503);
    boom.mockRestore();
  });
});

/** A new-device sign-in as Clerk's template has it (variable names from other apps' code: D484). */
const NEW_DEVICE = {
  sign_in_method: 'Email code',
  browser_name: 'Chrome',
  operating_system: 'macOS',
  location: 'Duluth, MN, US',
  ip_address: '203.0.113.7',
  session_created_at: '15 December 2026, 20:54 UTC',
  revoke_session_url: 'https://clerk.example.test/v1/sessions/revoke?token=a.b_c-d&x=1',
  support_email: 'support@skate.report',
};

describe('reduceEvent: a sign-in from a new device (D484)', () => {
  test('carries what Clerk says of the sign-in, and its sign-out link untouched', () => {
    expect(reduceEvent(created('new_device_sign_in', NEW_DEVICE, { id: 'ema_nd' }))).toEqual({
      type: 'email.created',
      emailId: 'ema_nd',
      to: 'pat@example.test',
      clerkUserId: 'user_pat',
      createdAt: NOW,
      clientIp: IP,
      slug: 'new_device_sign_in',
      signIn: {
        method: 'Email code',
        device: 'Chrome on macOS',
        near: 'Duluth, MN, US',
        ip: '203.0.113.7',
      },
      signOutUrl: NEW_DEVICE.revoke_session_url,
    });
  });

  test('with nothing but its id and address it still reduces, every detail none', () => {
    expect(reduceEvent(created('new_device_sign_in', {}))).toMatchObject({
      slug: 'new_device_sign_in',
      signIn: { method: null, device: null, near: null, ip: null },
      signOutUrl: null,
    });
    const { data } = created('new_device_sign_in', NEW_DEVICE);
    expect(
      reduceEvent({ ...created('new_device_sign_in', {}), data: { ...data, id: undefined } }),
    ).toMatchObject({ type: 'ignored', raw: 'email.created:new_device_sign_in:incomplete' });
  });

  test('a browser or a system alone names the device by itself', () => {
    const one = (vars: Record<string, unknown>) =>
      reduceEvent(created('new_device_sign_in', vars)) as { signIn: { device: string | null } };
    expect(one({ browser_name: 'Firefox' }).signIn.device).toBe('Firefox');
    expect(one({ operating_system: 'Android 15' }).signIn.device).toBe('Android 15');
  });

  test('a detail that isn’t plain words is left out, never cleaned up and shown', () => {
    const signIn = (vars: Record<string, unknown>) =>
      (reduceEvent(created('new_device_sign_in', vars)) as { signIn: Record<string, unknown> })
        .signIn;
    // A user agent is the signer's to choose: a link, an address or markup in one is never shown.
    for (const browser_name of [
      'Visit evil.example now',
      'Visit gli-help1.com',
      'Call 1 800 555 0100',
      'https://evil.example',
      'Chrome <b>',
      'help@evil.example',
      'x'.repeat(61),
      '   ',
      42,
    ]) {
      expect(signIn({ browser_name }).device).toBeNull();
    }
    // Spaces run together; a version's dots are fine.
    expect(signIn({ operating_system: '  Mac  OS X 10.15 ' }).device).toBe('Mac OS X 10.15');
    expect(signIn({ location: 'Saint-Jean-sur-Richelieu, QC, CA' }).near).toBe(
      'Saint-Jean-sur-Richelieu, QC, CA',
    );
    expect(signIn({ location: 'y'.repeat(81) }).near).toBeNull();
    // A place is Clerk's own lookup, not the signer's: its dots stay.
    expect(signIn({ location: 'Washington, D.C., US' }).near).toBe('Washington, D.C., US');
    expect(signIn({ operating_system: 'Washington, D.C., US' }).device).toBeNull();
    expect(signIn({ ip_address: '2603:7081:3201:14e7::5' }).ip).toBe('2603:7081:3201:14e7::5');
    for (const ip_address of ['not an ip', '1', '203.0.113.7/24', '<1.2.3.4>', 7]) {
      expect(signIn({ ip_address }).ip).toBeNull();
    }
  });

  test('a sign-out link only when it is one we would send: https, untouched', () => {
    const url = (revoke_session_url: unknown) =>
      (
        reduceEvent(created('new_device_sign_in', { revoke_session_url })) as {
          signOutUrl: string | null;
        }
      ).signOutUrl;
    expect(url(NEW_DEVICE.revoke_session_url)).toBe(NEW_DEVICE.revoke_session_url);
    for (const bad of [
      'http://clerk.example.test/revoke',
      'javascript:alert(1)',
      ' https://clerk.example.test/revoke',
      'not a url',
      '',
      null,
    ]) {
      expect(url(bad)).toBeNull();
    }
  });

  test('logs nothing of the sign-in', () => {
    reduceEvent(created('new_device_sign_in', NEW_DEVICE));
    const lines = [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.warn).mock.calls];
    expect(lines.join(' ')).not.toMatch(/Chrome|macOS|Duluth|203\.0\.113|revoke/);
  });
});

describe('POST /clerk-webhook: the notices that are ours too (D479)', () => {
  test('a passkey added and removed go to the account’s address, filed under its profile, in its zone', async () => {
    const w = world();
    const patId = await w.pat();
    expect(await w.post(created('passkey_added', {}, { id: 'ema_pk1' }))).toBe(200);
    expect(await w.post(created('passkey_removed', {}, { id: 'ema_pk2' }))).toBe(200);
    expect(sent.map((m) => [m.subject, m.to, m.from])).toEqual([
      ['[DEV] A passkey was added to your Gli account', 'pat@example.test', FROM],
      ['[DEV] A passkey was removed from your Gli account', 'pat@example.test', FROM],
    ]);
    expect(sent[0]?.text).toContain('Tue, Dec 15, 2:54 pm');
    expect(sent[0]?.reply_to).toBe('support+dev@skate.report');
    expect(keys).toEqual(['ema_pk1', 'ema_pk2']);
    expect((await w.log()).map((r) => [r.kind, r.profileId, r.outcome])).toEqual([
      ['passkeyAdded', patId, 'accepted'],
      ['passkeyRemoved', patId, 'accepted'],
    ]);
    // Not counted by the marks: no network kept.
    expect((await w.rows()).map((r) => [r.kind, r.isCode, r.ipKey])).toEqual([
      ['passkeyAdded', undefined, undefined],
      ['passkeyRemoved', undefined, undefined],
    ]);
  });

  test('the two Strict notices go only to the address typed, the second with our own sign-in link', async () => {
    vi.stubEnv('WEB_APP_URL', 'https://dev.skate.example');
    const w = world();
    await w.pat();
    expect(
      await w.post(
        created(
          'sign_in_attempt_email_not_found',
          {},
          { id: 'ema_no', user: null, to: 'nobody@example.test' },
        ),
      ),
    ).toBe(200);
    expect(await w.post(created('sign_up_attempt_email_claimed', {}, { id: 'ema_ex' }))).toBe(200);
    expect(sent.map((m) => [m.subject, m.to])).toEqual([
      ['[DEV] There’s no Gli account for this email', 'nobody@example.test'],
      ['[DEV] You already have a Gli account', 'pat@example.test'],
    ]);
    expect(sent[0]?.html).not.toContain('href="https://dev.skate.example/');
    expect(sent[1]?.html).toContain('href="https://dev.skate.example/sign-in"');
    // Neither carries a tracking link or another address.
    for (const m of sent) expect(m.text).not.toMatch(/utm_|resend\.com|click/i);
    expect((await w.rows()).map((r) => [r.kind, r.isCode])).toEqual([
      ['signInNoAccount', true],
      ['signUpExisting', true],
    ]);
    expect((await w.log()).map((r) => r.kind)).toEqual(['signInNoAccount', 'signUpExisting']);
  });

  test('an invitation goes out with Clerk’s link byte for byte, and Clerk’s retry sends it once', async () => {
    const w = world();
    const link =
      'https://clerk.example.test/v1/tickets/accept?ticket=a.b_c-d&redirect_url=https%3A%2F%2Fx';
    const event = created(
      'invitation',
      { action_url: link, invitation: { expires_in_days: 30 } },
      { id: 'ema_inv', user: null, to: 'friend@example.test' },
    );
    expect(await w.post(event)).toBe(200);
    expect(await w.post(event)).toBe(200);
    expect(sent).toHaveLength(1);
    expect(keys).toEqual(['ema_inv']);
    expect(sent[0]?.subject).toBe('[DEV] You’re invited to Gli');
    expect(sent[0]?.text).toContain(`Accept the invitation: ${link}`);
    expect(sent[0]?.html).toContain(`href="${link.replaceAll('&', '&amp;')}"`);
    expect(sent[0]?.text).toContain('The link works for 30 days.');
    const [logged] = await w.log();
    expect(logged).toMatchObject({ kind: 'invitation', outcome: 'accepted' });
    expect(logged?.profileId).toBeUndefined();
  });

  test('a notice Resend couldn’t take is retried under the same key and REF', async () => {
    const w = world();
    await w.pat();
    resendStatus = 503;
    const event = created('passkey_added', {}, { id: 'ema_pkr' });
    expect(await w.post(event)).toBe(503);
    resendStatus = 200;
    vi.setSystemTime(NOW + 60 * 60_000);
    // A notice isn't a code: an hour late, still sent, stamped with Clerk's time.
    expect(await w.post(event)).toBe(200);
    expect(keys).toEqual(['ema_pkr', 'ema_pkr']);
    expect(bodies[1]).toBe(bodies[0]);
    expect((await w.rows())[0]).toMatchObject({ status: 'sent' });
  });

  test('the Strict notices are held to every inbox mark and to the network’s', async () => {
    const w = world();
    const mark = AUTH_EMAIL_SETTINGS.inboxCodesPerHour;
    // Sign-ins to an address no account has, each from its own network: the inbox's own mark, since
    // there is no account to keep anyone out of.
    for (let i = 0; i < mark + 2; i++) {
      await w.post(
        created(
          'sign_in_attempt_email_not_found',
          {},
          { user: null, to: 'nobody@example.test', ip: `198.51.100.${i + 1}` },
        ),
      );
    }
    expect(sent).toHaveLength(mark);
    // A code to the same inbox is past the mark too: they share it.
    await w.post(code('123456', { user: null, to: 'nobody@example.test' }));
    expect(sent).toHaveLength(mark);
    sent.length = 0;
    // From one network, to a new address each time: whether the address is new (a sign-up code), has
    // an account, or has none, one mark holds them all.
    const net = AUTH_EMAIL_SETTINGS.networkSignUpsPerHour;
    for (let i = 0; i < net + 3; i++) {
      const at = { to: `s${i}@example.test`, ip: '203.0.113.50' };
      await w.post(
        i % 3 === 0
          ? code('123456', { user: null, ...at })
          : i % 3 === 1
            ? created('sign_up_attempt_email_claimed', {}, { user: `user_${i}`, ...at })
            : created('sign_in_attempt_email_not_found', {}, { user: null, ...at }),
      );
    }
    expect(sent).toHaveLength(net);
    expect((await w.rows()).filter((r) => r.dropped === 'network')).toHaveLength(3);
  });

  test('sign-ups with an owner’s address from their network never hold back their own sign-in code', async () => {
    const w = world();
    await w.pat();
    // Someone on the same Wi-Fi tries to sign up with Pat's address, past every mark.
    for (let i = 0; i < AUTH_EMAIL_SETTINGS.inboxCodesPerHour + 2; i++) {
      await w.post(created('sign_up_attempt_email_claimed', {}));
    }
    sent.length = 0;
    // Pat's own sign-in, from that network: still sent.
    expect(await w.post(code('123456'))).toBe(200);
    expect(sent.map((m) => m.subject)).toEqual(['[DEV] Your Gli sign-in code']);
  });

  test('a Strict notice older than a code lasts isn’t news: not sent; a passkey notice still is', async () => {
    const w = world();
    await w.pat();
    const late = NOW - (AUTH_EMAIL_SETTINGS.codeValidMinutes * 60_000 + 1);
    expect(
      await w.post(
        created(
          'sign_in_attempt_email_not_found',
          {},
          { user: null, to: 'n@example.test', at: late },
        ),
      ),
    ).toBe(200);
    expect(await w.post(created('sign_up_attempt_email_claimed', {}, { at: late }))).toBe(200);
    expect(sent).toHaveLength(0);
    expect(await w.rows()).toHaveLength(0);
    expect(await w.post(created('passkey_added', {}, { at: late }))).toBe(200);
    expect(sent).toHaveLength(1);
  });
});

describe('POST /clerk-webhook: a sign-in from a new device (D484)', () => {
  test('goes to the account’s address with what Clerk said of it, and keeps none of it', async () => {
    const w = world();
    const patId = await w.pat();
    expect(await w.post(created('new_device_sign_in', NEW_DEVICE, { id: 'ema_nd1' }))).toBe(200);
    expect(sent.map((m) => [m.subject, m.to, m.from])).toEqual([
      ['[DEV] New sign-in to your Gli account', 'pat@example.test', FROM],
    ]);
    const [mail] = sent;
    for (const shown of [
      'Tue, Dec 15, 2:54 pm',
      'Email code',
      'Chrome on macOS',
      'Duluth, MN, US',
    ]) {
      expect(mail?.text).toContain(shown);
    }
    expect(mail?.text).toContain('203.0.113.7');
    // Clerk's link, byte for byte, in both parts.
    expect(mail?.text).toContain(`Sign that device out: ${NEW_DEVICE.revoke_session_url}`);
    expect(mail?.html).toContain(
      `href="${NEW_DEVICE.revoke_session_url.replaceAll('&', '&amp;')}"`,
    );
    expect(mail?.reply_to).toBe('support+dev@skate.report');
    expect(keys).toEqual(['ema_nd1']);
    // Kept: the kind, the inbox's digest and the REF, as for every notice. Nothing of the sign-in.
    const kept = JSON.stringify([await w.rows(), await w.log()]);
    expect(kept).not.toMatch(/Chrome|macOS|Duluth|203\.0\.113|Email code|revoke/);
    expect((await w.rows()).map((r) => [r.kind, r.isCode, r.ipKey])).toEqual([
      ['newDeviceSignIn', undefined, undefined],
    ]);
    expect((await w.log()).map((r) => [r.kind, r.profileId, r.outcome])).toEqual([
      ['newDeviceSignIn', patId, 'accepted'],
    ]);
    const lines = [
      ...vi.mocked(console.log).mock.calls,
      ...vi.mocked(console.warn).mock.calls,
    ].join(' ');
    expect(lines).not.toMatch(/Chrome|macOS|Duluth|203\.0\.113|revoke/);
  });

  test('without Clerk’s sign-out link, the reader is told to reply, and Settings is named for what it has', async () => {
    const w = world();
    await w.pat();
    expect(await w.post(created('new_device_sign_in', {}, { id: 'ema_nd2' }))).toBe(200);
    const text = sent[0]?.text ?? '';
    expect(text).toContain('reply to this message right away');
    expect(text).toContain('Settings → Account');
    expect(text).not.toContain('Sign that device out');
  });

  test('ten an hour to one address, from anywhere; codes never hold one back, nor it a code', async () => {
    const w = world();
    await w.pat();
    const mark = AUTH_EMAIL_SETTINGS.newDevicePerHour;
    // A stranger fills the address's code mark first: word of a sign-in still goes.
    for (let i = 0; i < AUTH_EMAIL_SETTINGS.inboxCodesPerHour; i++) await w.post(code('123456'));
    sent.length = 0;
    for (let i = 0; i < mark + 2; i++) {
      await w.post(created('new_device_sign_in', NEW_DEVICE, { ip: `198.51.100.${i + 1}` }));
    }
    expect(sent).toHaveLength(mark);
    expect(
      (await w.rows()).filter((r) => r.kind === 'newDeviceSignIn' && r.dropped === 'inbox'),
    ).toHaveLength(2);
    // Another address has its own.
    await w.post(created('new_device_sign_in', {}, { to: 'sam@example.test', user: 'user_sam' }));
    expect(sent).toHaveLength(mark + 1);
    // The hour after, open again.
    vi.setSystemTime(NOW + 61 * 60_000);
    await w.post(created('new_device_sign_in', {}, { at: NOW + 61 * 60_000 }));
    expect(sent).toHaveLength(mark + 2);
  });

  test('a batch Clerk delivers hours late, after an outage, is held to the same ten', async () => {
    const w = world();
    await w.pat();
    const late = NOW - 3 * 60 * 60_000;
    for (let i = 0; i < AUTH_EMAIL_SETTINGS.newDevicePerHour + 2; i++) {
      await w.post(created('new_device_sign_in', {}, { at: late + i * 1000 }));
    }
    expect(sent).toHaveLength(AUTH_EMAIL_SETTINGS.newDevicePerHour);
  });

  test('one by a code emailed to this inbox, just sent it, sends nothing once Clerk’s words for it are set', async () => {
    const settings = AUTH_EMAIL_SETTINGS as { quietNewDeviceMethods: readonly string[] };
    const was = settings.quietNewDeviceMethods;
    settings.quietNewDeviceMethods = ['Email code'];
    try {
      const w = world();
      await w.pat();
      const at = (minutes: number) => ({ at: NOW + minutes * 60_000 });
      // The code, then the sign-in it made: quiet, and no row to count.
      await w.post(code('123456', at(-2)));
      expect(sent).toHaveLength(1);
      expect(
        await w.post(
          created('new_device_sign_in', { ...NEW_DEVICE, sign_in_method: ' email  CODE' }),
        ),
      ).toBe(200);
      expect(sent).toHaveLength(1);
      expect((await w.rows()).map((r) => r.kind)).toEqual(['signInCode']);
      expect(vi.mocked(console.log)).toHaveBeenCalledWith(
        'auth email not sent: a new-device sign-in by the code this inbox just got',
      );
      // Any other way in is told of, code or not.
      await w.post(created('new_device_sign_in', { ...NEW_DEVICE, sign_in_method: 'Passkey' }));
      await w.post(created('new_device_sign_in', { ...NEW_DEVICE, sign_in_method: undefined }));
      expect(sent).toHaveLength(3);
      // By a code, but none we sent this inbox in the ten minutes before: told of.
      await w.post(
        created('new_device_sign_in', NEW_DEVICE, { to: 'sam@example.test', user: 'user_sam' }),
      );
      vi.setSystemTime(NOW + 13 * 60_000);
      await w.post(created('new_device_sign_in', NEW_DEVICE, at(13)));
      expect(sent).toHaveLength(5);
    } finally {
      settings.quietNewDeviceMethods = was;
    }
  });

  test('until Clerk’s words for an emailed code are set, every new-device sign-in is told of', async () => {
    expect(AUTH_EMAIL_SETTINGS.quietNewDeviceMethods).toEqual([]);
    const w = world();
    await w.pat();
    await w.post(code('123456', { at: NOW - 60_000 }));
    await w.post(created('new_device_sign_in', NEW_DEVICE));
    expect(sent.map((m) => m.subject)).toEqual([
      '[DEV] Your Gli sign-in code',
      '[DEV] New sign-in to your Gli account',
    ]);
  });

  test('Clerk’s retry after Resend couldn’t take it sends it once, under the same key, even late', async () => {
    const w = world();
    await w.pat();
    resendStatus = 503;
    const event = created('new_device_sign_in', NEW_DEVICE, { id: 'ema_nd3' });
    expect(await w.post(event)).toBe(503);
    resendStatus = 200;
    vi.setSystemTime(NOW + 60 * 60_000);
    expect(await w.post(event)).toBe(200);
    expect(await w.post(event)).toBe(200);
    expect(keys).toEqual(['ema_nd3', 'ema_nd3']);
    expect(bodies[1]).toBe(bodies[0]);
    expect(sent).toHaveLength(1);
  });
});

describe('the hourly marks', () => {
  test('ten codes an hour to one inbox, then dropped — dropped ones count too; the hour after, open again', async () => {
    const w = world();
    await w.pat();
    for (let i = 0; i < AUTH_EMAIL_SETTINGS.inboxCodesPerHour + 3; i++) {
      expect(await w.post(code('123456'))).toBe(200);
    }
    expect(sent).toHaveLength(AUTH_EMAIL_SETTINGS.inboxCodesPerHour);
    const dropped = (await w.rows()).filter((r) => r.status === 'dropped');
    expect(dropped.map((r) => r.dropped)).toEqual(['inbox', 'inbox', 'inbox']);
    // The change notice isn't a code: never capped.
    await w.post(
      created('primary_email_address_changed', { new_email_address: 'pat.new@example.test' }),
    );
    expect(sent).toHaveLength(AUTH_EMAIL_SETTINGS.inboxCodesPerHour + 1);
    vi.setSystemTime(NOW + 61 * 60_000);
    expect(await w.post(code('123456', { at: NOW + 61 * 60_000 }))).toBe(200);
    expect(sent).toHaveLength(AUTH_EMAIL_SETTINGS.inboxCodesPerHour + 2);
  });

  test('ten sign-ups an hour from one network (by its /64); sign-ins from it are never capped', async () => {
    const w = world();
    await w.pat();
    const mark = AUTH_EMAIL_SETTINGS.networkSignUpsPerHour;
    for (let i = 0; i < mark + 2; i++) {
      // Another device in the same home: the same /64.
      const ip = `2603:7081:3201:14e7::${(i + 1).toString(16)}`;
      await w.post(code('123456', { user: null, to: `kid${i}@example.test`, ip }));
    }
    expect(sent).toHaveLength(mark);
    expect((await w.rows()).filter((r) => r.dropped === 'network')).toHaveLength(2);
    // Pat signs in from the same network: sent.
    await w.post(code('123456'));
    expect(sent).toHaveLength(mark + 1);
    // Another network, or none Clerk saw: sent.
    await w.post(code('123456', { user: null, to: 'far@example.test', ip: '198.51.100.4' }));
    await w.post(code('123456', { user: null, to: 'none@example.test', ip: null }));
    expect(sent).toHaveLength(mark + 3);
  });

  test('someone asking for a person’s codes from elsewhere never keeps them out', async () => {
    const w = world();
    await w.pat();
    const mark = AUTH_EMAIL_SETTINGS.inboxCodesPerHour;
    for (let i = 0; i < mark + 3; i++) await w.post(code('123456', { ip: '198.51.100.9' }));
    expect(sent).toHaveLength(mark);
    // Pat, at home: sent.
    expect(await w.post(code('654321'))).toBe(200);
    expect(sent).toHaveLength(mark + 1);
  });

  test('a run of notices to an inbox never hides its codes from the mark', async () => {
    const w = world();
    const mark = AUTH_EMAIL_SETTINGS.inboxCodesPerHour;
    const toKey = await authKey('to', inboxOf('kid@example.test'));
    await w.t.run(async (ctx) => {
      for (let i = 0; i < mark + 8; i++) {
        await ctx.db.insert('authEmails', {
          clerkEmailId: `notice${i}`,
          kind: 'emailChanged',
          toKey,
          createdAt: NOW - 30 * 60_000,
          claimedAt: NOW - 30 * 60_000,
          status: 'sent',
        });
      }
    });
    for (let i = 0; i < mark + 2; i++) {
      await w.post(code('123456', { user: null, to: 'kid@example.test', ip: `198.51.100.${i}` }));
    }
    expect(sent).toHaveLength(mark);
  });

  test('aliases of one inbox count as one', async () => {
    const w = world();
    const mark = AUTH_EMAIL_SETTINGS.inboxCodesPerHour;
    const aliases = Array.from({ length: mark + 2 }, (_, i) =>
      i % 2 === 0 ? `pat+${i}@gmail.com` : `p.a.t+${i}@googlemail.com`,
    );
    for (const [i, to] of aliases.entries()) {
      await w.post(code('123456', { user: null, to, ip: `198.51.100.${i}` }));
    }
    expect(sent).toHaveLength(mark);
  });

  test('the code that brings the hour to the mark mails the operator once; never a block', async () => {
    const w = world();
    const mark = AUTH_EMAIL_SETTINGS.alertCodesPerHour;
    const alerts = async () =>
      (await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter((f) =>
        f.name.includes('operatorAlerts'),
      );
    // An hour's notices ahead of the codes never push the mark's code out of the count.
    await w.t.run(async (ctx) => {
      for (let i = 0; i < mark + 8; i++) {
        await ctx.db.insert('authEmails', {
          clerkEmailId: `notice${i}`,
          kind: 'accountLocked',
          toKey: `k${i}`,
          createdAt: NOW - 30 * 60_000,
          claimedAt: NOW - 30 * 60_000,
          status: 'sent',
        });
      }
    });
    for (let i = 0; i < mark - 1; i++) {
      await w.post(code('123456', { user: null, to: `p${i}@example.test`, ip: `198.51.${i}.1` }));
    }
    expect(await alerts()).toHaveLength(0);
    await w.post(code('123456', { user: null, to: 'last@example.test', ip: '203.0.113.1' }));
    await w.post(code('123456', { user: null, to: 'more@example.test', ip: '203.0.113.2' }));
    const scheduled = await alerts();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.args[0]).toMatchObject({
      kind: 'authCodes',
      hud: { subject: `${mark} sign-in codes in the last hour` },
    });
    expect(sent).toHaveLength(mark + 1);
  });

  test('a count hovering at the mark doesn’t mail again within the hour', async () => {
    const w = world();
    const mark = AUTH_EMAIL_SETTINGS.alertCodesPerHour;
    // The last alert took the hour half an hour ago.
    await w.t.run((ctx) =>
      ctx.db.insert('dailyThrottle', { key: 'authCodesAlert', until: NOW + 30 * 60_000 }),
    );
    for (let i = 0; i < mark; i++) {
      await w.post(code('123456', { user: null, to: `p${i}@example.test`, ip: `198.51.${i}.1` }));
    }
    const scheduled = (
      await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
    ).filter((f) => f.name.includes('operatorAlerts'));
    expect(scheduled).toHaveLength(0);
  });

  test('each claim clears a few rows past their two days', async () => {
    const w = world();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 6; i++) {
        await ctx.db.insert('authEmails', {
          clerkEmailId: `old${i}`,
          kind: 'signInCode',
          toKey: 'k',
          createdAt: NOW - AUTH_EMAIL_SETTINGS.keepMs - 1,
          claimedAt: NOW - AUTH_EMAIL_SETTINGS.keepMs - 1,
          status: 'sent',
        });
      }
    });
    await w.post(code('123456'));
    expect(await w.rows()).toHaveLength(6 - AUTH_EMAIL_SETTINGS.prunePerClaim + 1);
  });

  test('a record for a claim that is gone writes nothing', async () => {
    const w = world();
    const id = await w.t.run(async (ctx) => {
      const rowId = await ctx.db.insert('authEmails', {
        clerkEmailId: 'x',
        kind: 'signInCode',
        toKey: 'k',
        createdAt: NOW,
        claimedAt: NOW,
        status: 'sending',
      });
      await ctx.db.delete(rowId);
      return rowId;
    });
    await w.t.mutation(internal.authEmails.settle, {
      rowId: id,
      clerkUserId: null,
      sent: { refCode: '1234-ABCD', outcome: 'accepted' },
    });
    expect(await w.log()).toHaveLength(0);
  });
});

describe('what Clerk and Resend say back', () => {
  const alertsOf = (w: ReturnType<typeof world>, kind: string) =>
    w.t
      .run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
      .then((all) =>
        all.filter((f) => f.name.includes('operatorAlerts') && f.args[0]?.kind === kind),
      );

  test('a code to an address already verified on the account is a sign-in, as Clerk says', async () => {
    const w = world();
    await w.pat();
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_placeholder');
    const resend = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === 'https://api.clerk.com/v1/users/user_pat') {
          return Response.json({
            email_addresses: [
              {
                id: 'idn_1',
                email_address: 'pat@example.test',
                verification: { status: 'verified' },
              },
              {
                id: 'idn_2',
                email_address: 'pat.old@example.test',
                verification: { status: 'verified' },
              },
              {
                id: 'idn_3',
                email_address: 'pat.new@example.test',
                verification: { status: 'unverified' },
              },
            ],
          });
        }
        return resend(input, init);
      }),
    );
    await w.post(code('111111', { to: 'pat.old@example.test' }));
    await w.post(code('222222', { to: 'pat.new@example.test' }));
    expect(sent.map((m) => m.subject)).toEqual([
      '[DEV] Your Gli sign-in code',
      '[DEV] Confirm your new Gli email',
    ]);
    expect((await w.rows()).map((r) => r.kind)).toEqual(['signInCode', 'newAddressCode']);
    expect((await w.log()).map((r) => r.kind)).toEqual(['signInCode', 'newAddressCode']);
  });

  test('a sender Resend won’t take mails the operator, once an hour; one bad address doesn’t', async () => {
    const w = world();
    resendStatus = 422;
    expect(await w.post(code('123456', { id: 'ema_422' }))).toBe(200);
    expect(await alertsOf(w, 'authSendFailing')).toHaveLength(0);
    resendStatus = 401;
    expect(await w.post(code('123456', { id: 'ema_401' }))).toBe(200);
    const [alert] = await alertsOf(w, 'authSendFailing');
    expect(alert?.args[0]).toMatchObject({
      hud: { subject: 'Sign-in codes aren’t sending' },
    });
    // A burst of refusals while the first alert is still on its way (no staff-mail record yet): one
    // alert, not one each.
    await w.t.run(async (ctx) => {
      for (const r of await ctx.db.query('staffEmails').collect()) await ctx.db.delete(r._id);
    });
    expect(await w.post(code('123456', { id: 'ema_401b' }))).toBe(200);
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await w.post(code('123456', { id: 'ema_unset' }))).toBe(200);
    expect(await alertsOf(w, 'authSendFailing')).toHaveLength(1);
    // The hour after, it can mail again.
    vi.setSystemTime(NOW + 61 * 60_000);
    expect(await w.post(code('123456', { id: 'ema_later', at: NOW + 61 * 60_000 }))).toBe(200);
    expect(await alertsOf(w, 'authSendFailing')).toHaveLength(2);
  });
});
