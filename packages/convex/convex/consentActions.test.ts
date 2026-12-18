/**
 * The actions a consent record's write schedules (B03 §9.2 R4 and R8): the IP read from the
 * caller's Clerk session, the emailed copy of the terms, and a completion's missing address. Each
 * fills its field once and never throws. Clerk and Resend are stubbed; nothing asserts on the wall clock.
 */

import {
  EMAIL_REF_PATTERN,
  KNOW_BEFORE_YOU_GO,
  KNOW_BEFORE_YOU_GO_SHA256,
  PRIVACY_NOTICE_SHA256,
  PRIVACY_NOTICE_VERSION,
  TERMS,
  TERMS_SHA256,
  termsEmailSections,
} from '@skating/core';
import { hudStamp } from '@skating/email';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { TERMS_COPY_SUBJECT, termsCopyEmail, termsCopyOf } from './consent';
import { DEV_HOST } from './lib/deployment';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/**
 * The terms the server's code reads as current, swappable: a test stands a later deployment's terms
 * in for core's, as an edit to `TERMS` would, between an acceptance and its copy's send. `null` is
 * core's own. (Core's version checks keep reading core's own terms: only `consent.ts`'s view moves.)
 */
const DEPLOYED = vi.hoisted(() => ({
  terms: null as null | import('@skating/core').TermsDocument,
}));
vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    get TERMS() {
      return DEPLOYED.terms ?? core.TERMS;
    },
  };
});

const SUBJECT = 'user_ada';
const RECORDED_AT = Date.UTC(2026, 10, 24, 15);

type T = ReturnType<typeof convexTest>;

/** A profile and its terms record, as an acceptance leaves them (both actions still owed). */
async function world(email?: string) {
  const t = convexTest(schema, modules);
  const profileId = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: SUBJECT,
      displayName: 'Ada Lovelace',
      username: 'ada',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      // The retired acknowledgment (D45), as an account from before the terms carries it.
      riskAckVersion: '2026-07-11',
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: RECORDED_AT,
      termsVersion: TERMS.version,
      termsAcceptedAt: RECORDED_AT,
    }),
  );
  const recordId = await t.run((ctx) =>
    ctx.db.insert('consentRecords', {
      kind: 'terms',
      profileId,
      clerkUserId: SUBJECT,
      identity: {
        fullName: 'Ada Lovelace',
        ...(email !== undefined ? { email } : {}),
        dateOfBirth: Date.UTC(1990, 0, 1),
      },
      version: TERMS.version,
      contentHash: TERMS_SHA256,
      context: 'first_run',
      recordedAt: RECORDED_AT,
      surface: { value: 'web', source: 'client_reported' },
      ipStatus: 'pending',
      copyEmail: { status: 'pending' },
    }),
  );
  const record = () => t.run((ctx) => ctx.db.get(recordId));
  return { t, profileId, recordId, record, as: t.withIdentity({ subject: SUBJECT }) };
}

/** A Clerk session as the Backend API answers one. */
function session(id: string, userId: string, lastActiveAt: number, ip?: string) {
  return {
    object: 'session',
    id,
    user_id: userId,
    status: 'active',
    last_active_at: lastActiveAt,
    ...(ip !== undefined ? { latest_activity: { ip_address: ip } } : { latest_activity: null }),
  };
}

type Reply = { status: number; body?: unknown } | 'throw';

/** Each request seen, by URL, with its headers and body. */
const seen: { url: string; headers: Record<string, string>; body?: string }[] = [];

/** Answer Clerk and Resend from a route table: the first key the URL contains wins. */
function stubFetch(routes: Record<string, Reply>) {
  seen.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      seen.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      });
      const key = Object.keys(routes).find((k) => url.includes(k));
      const reply = key === undefined ? { status: 599 } : (routes[key] as Reply);
      if (reply === 'throw') throw new TypeError('fetch failed');
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
    }),
  );
}

beforeEach(() => {
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_x');
  vi.stubEnv('RESEND_API_KEY', 're_test_x');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@example.test>');
});

afterEach(() => {
  DEPLOYED.terms = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const capture = (t: T, recordId: Id<'consentRecords'>, hints: Record<string, string> = {}) =>
  t.action(internal.consent.captureIp, { recordId, clerkUserId: SUBJECT, ...hints });

describe('captureIp', () => {
  test('no key: unavailable, and Clerk is never asked', async () => {
    vi.stubEnv('CLERK_SECRET_KEY', '');
    stubFetch({});
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_1' });
    expect(seen).toEqual([]);
    expect(await record()).toMatchObject({ ipStatus: 'unavailable', ipUnavailable: 'no_key' });
    expect((await record())?.ip).toBeUndefined();
  });

  test("the client's session, verified as the caller's: captured as client_session", async () => {
    stubFetch({
      '/v1/sessions/sess_1': { status: 200, body: session('sess_1', SUBJECT, 5, '203.0.113.7') },
    });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_1' });
    const r = await record();
    expect(r).toMatchObject({
      ipStatus: 'captured',
      ip: { address: '203.0.113.7', source: 'clerk_session_activity', match: 'client_session' },
    });
    expect(typeof r?.ip?.fetchedAt).toBe('number');
    expect(seen.map((s) => s.url)).toEqual(['https://api.clerk.com/v1/sessions/sess_1']);
    expect(seen[0]?.headers.Authorization).toBe('Bearer sk_test_x');
  });

  test("a token's sid is preferred over the client's session", async () => {
    stubFetch({
      '/v1/sessions/sess_tok': {
        status: 200,
        body: session('sess_tok', SUBJECT, 9, '198.51.100.1'),
      },
      '/v1/sessions/sess_cli': {
        status: 200,
        body: session('sess_cli', SUBJECT, 9, '198.51.100.2'),
      },
    });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { tokenSessionId: 'sess_tok', clientSessionId: 'sess_cli' });
    expect((await record())?.ip).toMatchObject({ address: '198.51.100.1', match: 'token_sid' });
  });

  test("someone else's session id falls back to the caller's most recently active session", async () => {
    stubFetch({
      '/v1/sessions/sess_other': {
        status: 200,
        body: session('sess_other', 'user_mallory', 99, '192.0.2.66'),
      },
      '/v1/sessions?': {
        status: 200,
        body: [
          session('sess_a', SUBJECT, 10, '192.0.2.10'),
          session('sess_b', SUBJECT, 30, '192.0.2.30'),
          session('sess_x', 'user_mallory', 50, '192.0.2.50'),
          session('sess_c', SUBJECT, 20, '192.0.2.20'),
        ],
      },
    });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_other' });
    expect((await record())?.ip).toMatchObject({
      address: '192.0.2.30',
      match: 'most_recent_session',
    });
    const list = seen.find((s) => s.url.includes('/v1/sessions?'));
    expect(list?.url).toContain(`user_id=${SUBJECT}`);
    expect(list?.url).toContain('status=active');
  });

  test("a session Clerk doesn't know falls back too, and the list's paginated shape is read", async () => {
    stubFetch({
      '/v1/sessions/sess_gone': { status: 404, body: { errors: [] } },
      '/v1/sessions?': {
        status: 200,
        body: { data: [session('sess_a', SUBJECT, 1, '192.0.2.1')] },
      },
    });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_gone' });
    expect((await record())?.ip).toMatchObject({
      address: '192.0.2.1',
      match: 'most_recent_session',
    });
  });

  test('no session at all: unavailable, no_session', async () => {
    stubFetch({ '/v1/sessions?': { status: 200, body: [] } });
    const { t, recordId, record } = await world();
    await capture(t, recordId);
    expect(await record()).toMatchObject({ ipStatus: 'unavailable', ipUnavailable: 'no_session' });
  });

  test('a session with no activity: unavailable, no_activity', async () => {
    stubFetch({ '/v1/sessions/sess_1': { status: 200, body: session('sess_1', SUBJECT, 5) } });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_1' });
    expect(await record()).toMatchObject({ ipStatus: 'unavailable', ipUnavailable: 'no_activity' });
  });

  test('an error from Clerk is an error, never a guess — and never a throw', async () => {
    const cases: Record<string, Reply>[] = [
      { '/v1/sessions/sess_1': { status: 500 } },
      { '/v1/sessions/sess_1': 'throw' },
      { '/v1/sessions?': { status: 401 } },
    ];
    for (const routes of cases) {
      stubFetch(routes);
      const { t, recordId, record } = await world();
      await expect(
        capture(t, recordId, '/v1/sessions/sess_1' in routes ? { clientSessionId: 'sess_1' } : {}),
      ).resolves.toBeNull();
      expect(await record()).toMatchObject({ ipStatus: 'unavailable', ipUnavailable: 'error' });
    }
  });

  test('a malformed session id is never put in a request path', async () => {
    stubFetch({ '/v1/sessions?': { status: 200, body: [session('s', SUBJECT, 1, '192.0.2.9')] } });
    const { t, recordId } = await world();
    await capture(t, recordId, { clientSessionId: '../users/user_x' });
    expect(seen.map((s) => s.url)).toEqual([
      `https://api.clerk.com/v1/sessions?user_id=${SUBJECT}&status=active`,
    ]);
  });

  test('fill-once: a second capture changes nothing, and a gone record is a no-op', async () => {
    stubFetch({
      '/v1/sessions/sess_1': { status: 200, body: session('sess_1', SUBJECT, 5, '192.0.2.1') },
    });
    const { t, recordId, record } = await world();
    await capture(t, recordId, { clientSessionId: 'sess_1' });
    const first = await record();
    stubFetch({
      '/v1/sessions/sess_1': { status: 200, body: session('sess_1', SUBJECT, 6, '192.0.2.2') },
    });
    await capture(t, recordId, { clientSessionId: 'sess_1' });
    expect((await record())?.ip).toEqual(first?.ip);
    await t.mutation(internal.consent.setIp, { recordId, unavailable: 'error' });
    expect((await record())?.ipStatus).toBe('captured');
    await t.run((ctx) => ctx.db.delete(recordId));
    await expect(capture(t, recordId, { clientSessionId: 'sess_1' })).resolves.toBeNull();
  });

  test('setIp without an address or a reason records an error', async () => {
    const { t, recordId, record } = await world();
    await t.mutation(internal.consent.setIp, { recordId });
    expect(await record()).toMatchObject({ ipStatus: 'unavailable', ipUnavailable: 'error' });
  });
});

describe('fillRecordEmail', () => {
  /** Clerk's answer for the caller: one primary address. */
  const clerkUser = (email: string): Reply => ({
    status: 200,
    body: {
      primary_email_address_id: 'e1',
      email_addresses: [{ id: 'e1', email_address: email }],
    },
  });

  /** A completion by a caller whose token and profile both lack an address, and its scheduled job. */
  async function tokenlessCompletion() {
    const w = await world();
    await w.as.mutation(api.consent.completeKnowBeforeYouGo, {
      version: KNOW_BEFORE_YOU_GO.version,
      hash: KNOW_BEFORE_YOU_GO_SHA256,
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      surface: 'android',
    });
    const all = await w.t.run((ctx) => ctx.db.query('consentRecords').collect());
    const questions = all.find((r) => r.kind === 'questions');
    if (questions === undefined) throw new Error('no questions record');
    const jobs = await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const job = jobs.find((j) => j.name === 'consent:fillRecordEmail');
    const fill = () =>
      w.t.action(
        internal.consent.fillRecordEmail,
        job?.args[0] as { recordId: Id<'consentRecords'>; clerkUserId: string },
      );
    const recordOf = () => w.t.run((ctx) => ctx.db.get(questions._id));
    return { ...w, questionsId: questions._id, job, fill, recordOf };
  }

  test('a completion with no address anywhere schedules the lookup, which fills the record once', async () => {
    stubFetch({ '/v1/users/': clerkUser('ada@clerk.test') });
    const { job, questionsId, fill, recordOf, t } = await tokenlessCompletion();
    expect(job?.args[0]).toEqual({ recordId: questionsId, clerkUserId: SUBJECT });
    expect((await recordOf())?.identity.email).toBeUndefined();
    await fill();
    expect(seen.map((s) => s.url)).toEqual([`https://api.clerk.com/v1/users/${SUBJECT}`]);
    expect((await recordOf())?.identity).toEqual({
      fullName: 'Ada Lovelace',
      email: 'ada@clerk.test',
      dateOfBirth: Date.UTC(1990, 0, 1),
    });
    // Now the CLI lookup finds it — the one way to it once deletion severs the account links.
    const found = await t.query(internal.consent.recordsByEmail, { email: 'ada@clerk.test' });
    expect(found.map((r) => r._id)).toEqual([questionsId]);
    // Fill-once: a later answer changes nothing.
    stubFetch({ '/v1/users/': clerkUser('other@clerk.test') });
    await fill();
    expect((await recordOf())?.identity.email).toBe('ada@clerk.test');
    // The profile's mirror is not a writer here: its three writers own it.
    const profile = await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', SUBJECT))
        .unique(),
    );
    expect(profile?.email).toBeUndefined();
  });

  test('an address on the token or the profile schedules no lookup', async () => {
    for (const where of ['token', 'profile'] as const) {
      const { t, profileId } = await world();
      if (where === 'profile') {
        await t.run((ctx) => ctx.db.patch(profileId, { email: 'ada@mirror.test' }));
      }
      const as = t.withIdentity({
        subject: SUBJECT,
        ...(where === 'token' ? { email: 'ada@token.test' } : {}),
      });
      await as.mutation(api.consent.completeKnowBeforeYouGo, {
        version: KNOW_BEFORE_YOU_GO.version,
        hash: KNOW_BEFORE_YOU_GO_SHA256,
        termsVersion: TERMS.version,
        termsHash: TERMS_SHA256,
        surface: 'web',
      });
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      expect(jobs.map((j) => j.name)).not.toContain('consent:fillRecordEmail');
    }
  });

  test('no key, no address in Clerk, an error or a throw: the record is left as it is, and nothing throws', async () => {
    const cases: [string, Record<string, Reply>][] = [
      ['', {}],
      ['sk_test_x', { '/v1/users/': { status: 404 } }],
      ['sk_test_x', { '/v1/users/': { status: 200, body: { email_addresses: [] } } }],
      ['sk_test_x', { '/v1/users/': { status: 500 } }],
      ['sk_test_x', { '/v1/users/': 'throw' }],
    ];
    for (const [key, routes] of cases) {
      vi.stubEnv('CLERK_SECRET_KEY', key);
      stubFetch(routes);
      const { fill, recordOf } = await tokenlessCompletion();
      await expect(fill()).resolves.toBeNull();
      if (key === '') expect(seen).toEqual([]);
      expect((await recordOf())?.identity.email).toBeUndefined();
    }
  });

  test('a gone record is a no-op, and setRecordEmail never overwrites an address', async () => {
    stubFetch({ '/v1/users/': clerkUser('ada@clerk.test') });
    const { t, recordId, record } = await world('ada@example.test');
    await t.mutation(internal.consent.setRecordEmail, { recordId, email: 'other@example.test' });
    expect((await record())?.identity.email).toBe('ada@example.test');
    await t.run((ctx) => ctx.db.delete(recordId));
    await expect(
      t.action(internal.consent.fillRecordEmail, { recordId, clerkUserId: SUBJECT }),
    ).resolves.toBeNull();
    await expect(
      t.mutation(internal.consent.setRecordEmail, { recordId, email: 'x@example.test' }),
    ).resolves.toBeNull();
  });
});

describe('sendTermsCopy', () => {
  const ZONE = 'America/New_York';
  const send = (t: T, recordId: Id<'consentRecords'>) =>
    t.action(internal.consent.sendTermsCopy, {
      recordId,
      clerkUserId: SUBJECT,
      copy: termsCopyOf(TERMS, RECORDED_AT, ZONE),
    });
  /** The one request to Resend, its body parsed. */
  const resendBody = () =>
    JSON.parse(seen.find((s) => s.url.includes('api.resend.com'))?.body ?? '{}') as {
      to?: string;
      subject?: string;
      html?: string;
      text?: string;
      reply_to?: string;
      tags?: Array<{ name: string; value: string }>;
    };
  const sentRows = (t: T) => t.run((ctx) => ctx.db.query('sentEmails').collect());

  test('accepted: sent to the record’s address under the record id, and the receipt reads sent', async () => {
    stubFetch({ 'api.resend.com': { status: 200, body: { id: 'em_1' } } });
    const { t, recordId, record, as, profileId } = await world('ada@example.test');
    await send(t, recordId);
    const r = await record();
    expect(r?.copyEmail?.status).toBe('accepted');
    expect(typeof r?.copyEmail?.at).toBe('number');
    const request = seen.find((s) => s.url.includes('api.resend.com'));
    expect(request?.headers['Idempotency-Key']).toBe(recordId);
    const body = resendBody();
    expect(body).toMatchObject({ to: 'ada@example.test', subject: TERMS_COPY_SUBJECT });
    expect(body.text).toContain(`VERSION ${TERMS.version}`);
    expect(body.text).toContain('01 GLI IS NOT A SAFETY AUTHORITY');
    // The REF is on the email and on its Resend tags, beside the kind; the send log keeps the same.
    const ref = body.tags?.find((tag) => tag.name === 'ref')?.value;
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(body.tags).toEqual([
      { name: 'ref', value: ref },
      { name: 'kind', value: 'terms' },
    ]);
    expect(body.text).toContain(`REF ${ref}`);
    const rows = await sentRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'terms',
      refCode: ref,
      profileId,
      outcome: 'accepted',
      resendId: 'em_1',
    });
    expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
      email: 'ada@example.test',
      copy: 'sent',
    });
  });

  test('with email in off, the footer sends the skater to the app and there is no reply-to', async () => {
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId } = await world('ada@example.test');
    await send(t, recordId);
    const body = resendBody();
    expect(body.reply_to).toBeUndefined();
    expect(body.text).toContain('Write to us from the app: Settings → Help.');
  });

  test('with email in on, an answer goes to support and the footer says to reply', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support@example.test');
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId } = await world('ada@example.test');
    await send(t, recordId);
    const body = resendBody();
    expect(body.reply_to).toBe('support@example.test');
    expect(body.text).toContain("Reply to this email and we'll be in touch.");
    expect(body.subject).toBe(TERMS_COPY_SUBJECT);
  });

  test('a support address that is not one address reads as off: no reply-to, the app footer', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'not an address');
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId, record } = await world('ada@example.test');
    await send(t, recordId);
    const body = resendBody();
    expect(body.reply_to).toBeUndefined();
    expect(body.text).toContain('Write to us from the app: Settings → Help.');
    expect((await record())?.copyEmail?.status).toBe('accepted');
  });

  test('on dev: the subject says [DEV], the banner shows, and the reply-to takes its +dev form', async () => {
    vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_HOST}`);
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support@example.test');
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId } = await world('ada@example.test');
    await send(t, recordId);
    const body = resendBody();
    expect(body.subject).toBe(`[DEV] ${TERMS_COPY_SUBJECT}`);
    expect(body.reply_to).toBe('support+dev@example.test');
    expect(body.text).toContain('Test mail from the dev app.');
  });

  test('a copy queued before the HUD (rendered subject, html, text) still goes, as rendered and untagged', async () => {
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId, record } = await world('ada@example.test');
    const legacy = {
      subject: 'Your copy of the Gli Terms of Use',
      html: '<p>old</p>',
      text: 'old',
    };
    await t.action(internal.consent.sendTermsCopy, {
      recordId,
      clerkUserId: SUBJECT,
      copy: legacy,
    });
    const body = resendBody();
    expect(body).toMatchObject({ to: 'ada@example.test', ...legacy });
    expect(body.tags).toBeUndefined();
    expect((await record())?.copyEmail?.status).toBe('accepted');
    // No REF was minted, so no send-log row.
    expect(await sentRows(t)).toEqual([]);
  });

  test('a definite refusal is rejected (not_sent); a lost answer is unknown (sent: it may have gone)', async () => {
    for (const [status, outcome, copy] of [
      [422, 'rejected', 'not_sent'],
      [500, 'unknown', 'sent'],
    ] as const) {
      stubFetch({ 'api.resend.com': { status } });
      const { t, recordId, record, as } = await world('ada@example.test');
      await send(t, recordId);
      expect((await record())?.copyEmail?.status).toBe(outcome);
      expect((await as.query(api.consent.latestTermsReceipt, {}))?.copy).toBe(copy);
      // The send log files the same answer, with no Resend id.
      const rows = await sentRows(t);
      expect(rows.map((row) => [row.kind, row.outcome, row.resendId])).toEqual([
        ['terms', outcome, undefined],
      ]);
    }
  });

  test('no Resend key: rejected, nothing sent', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    stubFetch({});
    const { t, recordId, record } = await world('ada@example.test');
    await send(t, recordId);
    expect(seen).toEqual([]);
    expect((await record())?.copyEmail?.status).toBe('rejected');
  });

  test('no address on the record: Clerk’s is used, and filled onto the record once', async () => {
    stubFetch({
      '/v1/users/': {
        status: 200,
        body: {
          primary_email_address_id: 'e1',
          email_addresses: [{ id: 'e1', email_address: 'ada@clerk.test' }],
        },
      },
      'api.resend.com': { status: 200 },
    });
    const { t, recordId, record, as } = await world();
    await send(t, recordId);
    expect(await record()).toMatchObject({
      identity: { fullName: 'Ada Lovelace', email: 'ada@clerk.test' },
      copyEmail: { status: 'accepted' },
    });
    expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
      email: 'ada@clerk.test',
      copy: 'sent',
    });
  });

  test('no address anywhere — Clerk has none, or can’t be asked — is rejected, with nothing sent', async () => {
    for (const reply of [{ status: 404 }, { status: 500 }, 'throw' as const]) {
      stubFetch({ '/v1/users/': reply, 'api.resend.com': { status: 200 } });
      const { t, recordId, record, as } = await world();
      await send(t, recordId);
      expect(seen.some((s) => s.url.includes('api.resend.com'))).toBe(false);
      expect((await record())?.copyEmail?.status).toBe('rejected');
      expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
        email: null,
        copy: 'not_sent',
      });
      // Nothing went, so nothing is logged as sent.
      expect(await sentRows(t)).toEqual([]);
    }
  });

  test('fill-once: a settled copy is never sent again, and a gone record is a no-op', async () => {
    stubFetch({ 'api.resend.com': { status: 200 } });
    const { t, recordId, record } = await world('ada@example.test');
    await send(t, recordId);
    const settled = await record();
    seen.length = 0;
    await send(t, recordId);
    expect(seen).toEqual([]);
    await t.mutation(internal.consent.setCopyOutcome, {
      recordId,
      status: 'rejected',
      sent: { refCode: 'ABCD-1234', outcome: 'rejected' },
    });
    expect((await record())?.copyEmail).toEqual(settled?.copyEmail);
    // The settled record writes no second send-log row.
    expect(await sentRows(t)).toHaveLength(1);
    await t.run((ctx) => ctx.db.delete(recordId));
    await expect(send(t, recordId)).resolves.toBeNull();
  });

  test('a pending outcome is never written, and an address is filled only where none was', async () => {
    const { t, recordId, record } = await world('ada@example.test');
    await t.mutation(internal.consent.setCopyOutcome, { recordId, status: 'pending' });
    expect((await record())?.copyEmail).toEqual({ status: 'pending' });
    await t.mutation(internal.consent.setCopyOutcome, {
      recordId,
      status: 'accepted',
      email: 'other@example.test',
    });
    expect((await record())?.identity.email).toBe('ada@example.test');
  });

  test('a record with no profile still logs its send, with no profile on the row', async () => {
    const { t, recordId } = await world('ada@example.test');
    await t.run((ctx) => ctx.db.patch(recordId, { profileId: undefined }));
    await t.mutation(internal.consent.setCopyOutcome, {
      recordId,
      status: 'accepted',
      sent: { refCode: 'ABCD-1234', outcome: 'accepted', resendId: 'em_9' },
    });
    const rows = await sentRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'terms', refCode: 'ABCD-1234', resendId: 'em_9' });
    expect(rows[0]?.profileId).toBeUndefined();
  });

  test('the copy is the terms with their version on the meta line, stamped with the acceptance in the skater’s zone', () => {
    const content = termsCopyEmail(termsCopyOf(TERMS, RECORDED_AT, 'America/Los_Angeles'), false);
    expect(content.subject).toBe(TERMS_COPY_SUBJECT);
    expect(content.meta).toEqual([
      hudStamp(RECORDED_AT, 'America/Los_Angeles'),
      `VERSION ${TERMS.version}`,
    ]);
    expect(content.meta[0]).toMatch(/PST$/);
    const terms = content.blocks.find((b) => b.kind === 'terms');
    expect(terms).toEqual({ kind: 'terms', sections: termsEmailSections(TERMS) });
    // The words carry no clock: the only time is the stamp, the acceptance's.
    expect(JSON.stringify(terms)).not.toMatch(/\b\d{1,2}:\d{2}\b/);
    // A zone the runtime doesn't know stamps in the pilot default.
    const unknown = termsCopyEmail(termsCopyOf(TERMS, RECORDED_AT, 'Mars/Olympus'), true);
    expect(unknown.meta[0]).toBe(hudStamp(RECORDED_AT, 'America/New_York'));
    expect(unknown.footer.text).toContain('Reply to this email');
  });

  test('the copy rides in the job’s arguments: the words fixed at acceptance, kilobytes, arrays far under the cap', () => {
    const copy = termsCopyOf(TERMS, RECORDED_AT, ZONE);
    expect(copy).toMatchObject({ version: TERMS.version, acceptedAt: RECORDED_AT, timeZone: ZONE });
    expect(termsCopyOf(TERMS, RECORDED_AT)).not.toHaveProperty('timeZone');
    const bytes = new TextEncoder().encode(JSON.stringify(copy)).length;
    // A few KB today. A scheduled job's arguments are stored as a document, whose limit is 1 MiB: a
    // bound of 64 KiB leaves the terms room to grow before this asks for a look, and every array (the
    // sections, each section's runs, each list's items) stays far below Convex's 8,192-item cap.
    expect(bytes).toBeGreaterThan(1024);
    expect(bytes).toBeLessThan(64 * 1024);
    expect(copy.sections.length).toBeLessThan(100);
    for (const section of copy.sections) {
      expect(section.runs.length).toBeLessThan(100);
      for (const run of section.runs) {
        if (run.kind === 'list') expect(run.items.length).toBeLessThan(100);
      }
    }
  });

  test('terms changed by a deployment before the send: the accepted words are what goes out', async () => {
    stubFetch({ 'api.resend.com': { status: 200 } });
    // Held, so the scheduled send runs only once the deployment below has landed.
    vi.useFakeTimers();
    vi.setSystemTime(RECORDED_AT);
    try {
      const t = convexTest(schema, modules);
      const accepted = TERMS;
      const claim = { termsVersion: accepted.version, termsHash: TERMS_SHA256 };
      const acceptAs = async (subject: string, username: string) => {
        const as = t.withIdentity({ subject, email: `${username}@example.test` });
        await as.mutation(api.consent.openTerms, { ...claim, surface: 'web' });
        await as.mutation(api.consent.reachTermsEnd, { ...claim, via: 'inline' });
        return as.mutation(api.consent.acceptTerms, {
          ...claim,
          privacyVersion: PRIVACY_NOTICE_VERSION,
          privacyHash: PRIVACY_NOTICE_SHA256,
          surface: 'web',
          account: { displayName: 'New Skater', username, dateOfBirth: Date.UTC(1990, 0, 1) },
        });
      };
      const { recordId } = await acceptAs('user_new', 'new_skater');
      expect((await t.run((ctx) => ctx.db.get(recordId)))?.version).toBe(accepted.version);

      // A deployment lands while the send waits: a new date, and the first section's heading is new.
      const first = accepted.sections[0];
      if (first === undefined) throw new Error('no sections');
      const edited = {
        version: '2027-01-15',
        sections: [
          { ...first, heading: 'Edited after you accepted' },
          ...accepted.sections.slice(1),
        ],
      };
      DEPLOYED.terms = edited;
      // The server reads the new terms now: an acceptance under it is sent the new words.
      const later = await acceptAs('user_bea', 'bea_later');
      expect((await t.run((ctx) => ctx.db.get(later.recordId)))?.version).toBe(edited.version);

      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const sentTo = (to: string) =>
        JSON.parse(
          seen.find((s) => s.url.includes('api.resend.com') && s.body?.includes(to))?.body ?? '{}',
        ) as { text?: string; html?: string };

      // The first skater gets the words they accepted, exactly — never the deployment's.
      const mine = sentTo('new_skater@example.test');
      expect(mine.text).toContain(`VERSION ${accepted.version}`);
      expect(mine.text).toContain('01 GLI IS NOT A SAFETY AUTHORITY');
      expect(mine.html).toContain('Gli is not a safety authority');
      expect(mine.text).not.toContain('EDITED AFTER YOU ACCEPTED');
      expect(mine.html).not.toContain('Edited after you accepted');
      expect(mine.text).not.toContain(`VERSION ${edited.version}`);
      // The second gets the new ones: the swap reached the server's code.
      const theirs = sentTo('bea_later@example.test');
      expect(theirs.text).toContain('01 EDITED AFTER YOU ACCEPTED');
      expect(theirs.text).toContain(`VERSION ${edited.version}`);
      expect((await t.run((ctx) => ctx.db.get(recordId)))?.copyEmail?.status).toBe('accepted');
    } finally {
      vi.useRealTimers();
    }
  });
});
