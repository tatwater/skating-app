/**
 * **Resend's webhook, verified** (`lib/resendWebhook`): the Svix signature over the raw body, the
 * status each refusal answers, and the reduction to an event that never carries a subject.
 */

import fc from 'fast-check';
import { Webhook } from 'standardwebhooks';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  isEmailId,
  MAX_EVENT_RECIPIENTS,
  reduceInboundEvent,
  SvixWebhookError,
  verifyResendWebhook,
  verifySvixRequest,
} from './resendWebhook';

const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-mail!!')}`;

function request(payload: unknown, opts: { secret?: string; at?: Date; body?: string } = {}) {
  const body = opts.body ?? JSON.stringify(payload);
  const at = opts.at ?? new Date();
  const id = 'msg_test';
  return new Request('https://x.test/resend-inbound', {
    method: 'POST',
    headers: {
      'svix-id': id,
      'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
      'svix-signature': new Webhook(opts.secret ?? SECRET).sign(id, at, JSON.stringify(payload)),
    },
    body,
  });
}

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(SvixWebhookError);
    return { status: (err as SvixWebhookError).status, message: (err as Error).message };
  }
  throw new Error('expected a refusal');
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('verifySvixRequest', () => {
  test('a good signature gives the parsed payload', async () => {
    expect(await verifySvixRequest(request({ a: 1 }), SECRET, 'S')).toEqual({ a: 1 });
  });

  test('an unset or malformed secret is a 500 that names the variable, never its value', async () => {
    expect(await refusal(verifySvixRequest(request({}), undefined, 'MY_SECRET'))).toEqual({
      status: 500,
      message: 'MY_SECRET is not set',
    });
    expect(await refusal(verifySvixRequest(request({}), '', 'MY_SECRET'))).toEqual({
      status: 500,
      message: 'MY_SECRET is not set',
    });
    const bad = 'whsec_not*base64!';
    const out = await refusal(verifySvixRequest(request({}), bad, 'MY_SECRET'));
    expect(out).toEqual({ status: 500, message: 'MY_SECRET is malformed' });
    expect(out.message).not.toContain('base64');
  });

  test('another secret, a stale timestamp, a changed body or no headers is a 400', async () => {
    const other = `whsec_${btoa('another-32-byte-secret-entirely')}`;
    const cases = [
      request({ a: 1 }, { secret: other }),
      request({ a: 1 }, { at: new Date(Date.now() - 10 * 60_000) }),
      request({ a: 1 }, { at: new Date(Date.now() + 10 * 60_000) }),
      request({ a: 1 }, { body: JSON.stringify({ a: 2 }) }),
      new Request('https://x.test/', { method: 'POST', body: '{}' }),
    ];
    for (const r of cases) {
      expect(await refusal(verifySvixRequest(r, SECRET, 'S'))).toEqual({
        status: 400,
        message: 'signature rejected',
      });
    }
  });

  test('a request missing any of the three signature headers is a 400 before its body is read', async () => {
    for (const missing of ['svix-id', 'svix-timestamp', 'svix-signature']) {
      const signedOne = request({ a: 1 });
      const headers = new Headers(signedOne.headers);
      headers.delete(missing);
      const r = new Request(signedOne.url, { method: 'POST', headers, body: '{"a":1}' });
      expect(await refusal(verifySvixRequest(r, SECRET, 'S'))).toEqual({
        status: 400,
        message: 'signature rejected',
      });
      expect(r.bodyUsed, missing).toBe(false);
    }
    // One that is only blank counts as missing; a whole signed request is still read and verified.
    const blank = request({ a: 1 });
    const headers = new Headers(blank.headers);
    headers.set('svix-signature', '  ');
    const r = new Request(blank.url, { method: 'POST', headers, body: '{"a":1}' });
    expect((await refusal(verifySvixRequest(r, SECRET, 'S'))).status).toBe(400);
    expect(r.bodyUsed).toBe(false);
    const whole = request({ a: 1 });
    expect(await verifySvixRequest(whole, SECRET, 'S')).toEqual({ a: 1 });
    expect(whole.bodyUsed).toBe(true);
  });

  test('verifyResendWebhook reads RESEND_WEBHOOK_SECRET by default', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    expect(await refusal(verifyResendWebhook(request({})))).toEqual({
      status: 500,
      message: 'RESEND_WEBHOOK_SECRET is not set',
    });
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    expect(await verifyResendWebhook(request({ type: 'email.sent' }))).toEqual({
      type: 'ignored',
      why: 'otherEvent',
    });
  });
});

describe('isEmailId', () => {
  test('a UUID and other plain ids pass; anything a URL could be steered by fails', () => {
    expect(isEmailId('4ef9a417-02e9-4d39-ad75-9611e0fcc33c')).toBe(true);
    expect(isEmailId('abc_DEF-1')).toBe(true);
    for (const bad of [
      '',
      '-a',
      'id/../x',
      'a/b',
      'a?b',
      'a#b',
      'a b',
      'a.b',
      'x'.repeat(129),
      7,
      null,
    ]) {
      expect(isEmailId(bad)).toBe(false);
    }
    expect(isEmailId('x'.repeat(128))).toBe(true);
  });
});

describe('reduceInboundEvent', () => {
  const data = {
    email_id: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c',
    // Resend's documented shape: "For received events, this is the bare email address only".
    from: 'sam@example.test',
    to: ['support@skate.report'],
    cc: ['a@example.test'],
    received_for: ['support+dev@skate.report'],
    message_id: '<m@x.test>',
    subject: 'Never carried',
  };

  test('an email.received event: id, sender, every recipient in order, the message id — no subject', () => {
    const out = reduceInboundEvent({ type: 'email.received', data });
    expect(out).toEqual({
      type: 'email.received',
      emailId: data.email_id,
      from: data.from,
      recipients: ['support@skate.report', 'a@example.test', 'support+dev@skate.report'],
      receivedFor: ['support+dev@skate.report'],
      messageId: '<m@x.test>',
    });
    expect(JSON.stringify(out)).not.toContain('Never carried');
  });

  test('another event is otherEvent; no readable id is malformed; nothing else throws', () => {
    expect(reduceInboundEvent({ type: 'email.bounced', data })).toEqual({
      type: 'ignored',
      why: 'otherEvent',
    });
    for (const payload of [null, 'x', 7, [], {}]) {
      expect(reduceInboundEvent(payload)).toEqual({ type: 'ignored', why: 'otherEvent' });
    }
    for (const d of [undefined, null, 'x', {}, { email_id: 'id/../x' }, { email_id: 7 }]) {
      expect(reduceInboundEvent({ type: 'email.received', data: d })).toEqual({
        type: 'ignored',
        why: 'malformed',
      });
    }
  });

  test('missing or mistyped fields read as empty: a string where a list was, long values left out', () => {
    const out = reduceInboundEvent({
      type: 'email.received',
      data: {
        email_id: 'abc',
        from: 42,
        to: 'support@skate.report',
        cc: [7, null, 'x'.repeat(2_049), 'b@example.test'],
        received_for: null,
        message_id: ['<first@x.test>', '<second@x.test>'],
      },
    });
    expect(out).toEqual({
      type: 'email.received',
      emailId: 'abc',
      from: '',
      recipients: ['support@skate.report', 'b@example.test'],
      receivedFor: [],
      messageId: '<first@x.test>',
    });
  });

  test('recipients are bounded across the three fields', () => {
    const many = Array.from({ length: 80 }, (_, i) => `r${i}@example.test`);
    const out = reduceInboundEvent({
      type: 'email.received',
      data: { email_id: 'abc', to: many, cc: many, received_for: ['support@skate.report'] },
    });
    expect(out.type === 'email.received' && out.recipients.length).toBe(MAX_EVENT_RECIPIENTS);
    // The envelope's recipients are crowded out of `recipients`, never out of their own list.
    expect(out.type === 'email.received' && out.recipients).not.toContain('support@skate.report');
    expect(out.type === 'email.received' && out.receivedFor).toEqual(['support@skate.report']);
  });

  test('property: never throws, and an event never carries a field it was not given', () => {
    fc.assert(
      fc.property(fc.anything(), (payload) => {
        const out = reduceInboundEvent(payload);
        if (out.type === 'ignored') return;
        expect(isEmailId(out.emailId)).toBe(true);
        expect(out.recipients.length).toBeLessThanOrEqual(MAX_EVENT_RECIPIENTS);
        expect(out.receivedFor.length).toBeLessThanOrEqual(MAX_EVENT_RECIPIENTS);
        expect(Object.keys(out).sort()).toEqual(
          ['emailId', 'from', 'messageId', 'receivedFor', 'recipients', 'type'].sort(),
        );
      }),
    );
    fc.assert(
      fc.property(
        fc.string().map((s) => `SUBJECT-${s}`),
        (subject) => {
          const out = reduceInboundEvent({
            type: 'email.received',
            data: { email_id: 'abc', subject },
          });
          expect(JSON.stringify(out)).not.toContain('SUBJECT-');
        },
      ),
    );
  });
});
