import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MeterCtx } from './apiMeter';
import { ID_READ_TIMEOUT_MS, monthlyCountOf, sendEmail, sendEmailOutcome } from './resend';

/** The Resend meter's context: a stand-in that counts nothing (the meter's own tests are its builder's). */
const meter = { runMutation: async () => null } as unknown as MeterCtx;
const mail = {
  to: 'a@example.test',
  subject: 's',
  html: '<p>s</p>',
  text: 's',
  context: 'test',
  meter,
};

function reply(status: number, retryAfter?: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (name: string) => (name === 'retry-after' ? (retryAfter ?? null) : null) },
    json: async () => ({}),
  } as unknown as Response;
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@example.test>');
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sendEmail (rate limit)', () => {
  test('a 429 is retried after Retry-After, and the send counts once it lands', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(reply(429, '1'))
      .mockResolvedValueOnce(reply(200));
    vi.stubGlobal('fetch', fetchImpl);
    const pending = sendEmail(mail);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test('a 429 that never clears gives up after the retry budget', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(429));
    vi.stubGlobal('fetch', fetchImpl);
    const pending = sendEmail(mail);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  test('any other failure is not retried', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(500));
    vi.stubGlobal('fetch', fetchImpl);
    expect(await sendEmail(mail)).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a Retry-After that is missing or silly is bounded, not obeyed', async () => {
    // No header ⇒ the 1 s default; "3600" ⇒ the 5 s cap. Either way the send lands on the retry.
    for (const header of [undefined, '3600']) {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(reply(429, header))
        .mockResolvedValueOnce(reply(200));
      vi.stubGlobal('fetch', fetchImpl);
      const pending = sendEmail(mail);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toBe(true);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    }
  });
});

describe('sendEmail (never throws, never sends without a provider)', () => {
  test('an unconfigured provider skips with a warning and reports false — a dev without keys still deploys', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    expect(await sendEmail(mail)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('a skip logs its tag and nothing from the message: no subject, address or body', async () => {
    // A support reply's subject is a stranger's words (B06). Each unconfigured shape, each send.
    const secret = {
      ...mail,
      to: 'sam.person@example.test',
      subject: 'Re: my lost skates Zq7',
      html: '<p>body words Hx3</p>',
      text: 'body words Hx3',
      context: 'support reply',
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn());
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await sendEmailOutcome(secret)).toEqual({ kind: 'rejected', code: 'unconfigured' });
    vi.stubEnv('RESEND_API_KEY', 're_test');
    expect(await sendEmailOutcome({ ...secret, from: '' })).toEqual({
      kind: 'rejected',
      code: 'unconfigured',
    });
    vi.stubEnv('RESEND_FROM_EMAIL', '');
    expect(await sendEmail(secret)).toBe(false);
    const logged = warn.mock.calls.map((c) => c.map(String).join(' '));
    expect(logged).toHaveLength(3);
    for (const line of logged) {
      expect(line.startsWith('support reply email skipped (Resend env not configured)')).toBe(true);
      for (const word of ['Zq7', 'Hx3', 'sam.person', '@', 'lost skates']) {
        expect(line).not.toContain(word);
      }
    }
    warn.mockRestore();
  });

  test('an empty recipient is a skip, not a request', async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    expect(await sendEmail({ ...mail, to: '' })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('a thrown fetch is caught and reported false', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')));
    expect(await sendEmail(mail)).toBe(false);
  });

  test('headers ride along only when given', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200));
    vi.stubGlobal('fetch', fetchImpl);
    await sendEmail(mail);
    await sendEmail({ ...mail, headers: { 'List-Unsubscribe': '<https://x>' } });
    const bodies = fetchImpl.mock.calls.map(
      (call) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>,
    );
    expect(bodies[0]).not.toHaveProperty('headers');
    expect(bodies[1]?.headers).toEqual({ 'List-Unsubscribe': '<https://x>' });
  });
});

describe('sendEmailOutcome (reply-to)', () => {
  test('a reply-to rides along as Resend’s reply_to only when given', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200));
    vi.stubGlobal('fetch', fetchImpl);
    await sendEmailOutcome(mail);
    await sendEmailOutcome({ ...mail, replyTo: 'help@example.com' });
    await sendEmailOutcome({ ...mail, replyTo: '' });
    const bodies = fetchImpl.mock.calls.map(
      (call) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>,
    );
    expect(bodies[0]).not.toHaveProperty('reply_to');
    expect(bodies[1]?.reply_to).toBe('help@example.com');
    expect(bodies[2]).not.toHaveProperty('reply_to');
  });
});

describe('sendEmailOutcome (B08: tags, and the id Resend answers with)', () => {
  const answering = (json: () => Promise<unknown>) =>
    ({ ...reply(200), json }) as unknown as Response;

  test('tags ride along only when there are some', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200));
    vi.stubGlobal('fetch', fetchImpl);
    const tags = [
      { name: 'ref', value: 'ABCD-1234' },
      { name: 'kind', value: 'terms' },
    ];
    await sendEmailOutcome(mail);
    await sendEmailOutcome({ ...mail, tags: [] });
    await sendEmailOutcome({ ...mail, tags });
    const bodies = fetchImpl.mock.calls.map(
      (call) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>,
    );
    expect(bodies[0]).not.toHaveProperty('tags');
    expect(bodies[1]).not.toHaveProperty('tags');
    expect(bodies[2]?.tags).toEqual(tags);
  });

  test('an accepted send carries Resend’s id when its answer holds one, and only a sane one', async () => {
    const cases: Array<[() => Promise<unknown>, string | undefined]> = [
      [async () => ({ id: 'em_123' }), 'em_123'],
      [async () => ({ id: '' }), undefined],
      [async () => ({ id: 'x'.repeat(101) }), undefined],
      [async () => ({ id: 'x'.repeat(100) }), 'x'.repeat(100)],
      [async () => ({ id: 42 }), undefined],
      [async () => null, undefined],
      [
        async () => {
          throw new SyntaxError('not JSON');
        },
        undefined,
      ],
    ];
    for (const [json, id] of cases) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answering(json)));
      const out = await sendEmailOutcome(mail);
      expect(out).toEqual(id === undefined ? { kind: 'accepted' } : { kind: 'accepted', id });
    }
  });

  test('an accepted send whose body stalls is accepted without its id, after a short wait', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answering(() => new Promise(() => {}))));
      const pending = sendEmailOutcome(mail);
      await vi.advanceTimersByTimeAsync(ID_READ_TIMEOUT_MS);
      expect(await pending).toEqual({ kind: 'accepted' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Resend’s own count (x-resend-monthly-quota)', () => {
  const withQuota = (value: string | null): Response =>
    ({
      ok: true,
      status: 200,
      statusText: '200',
      headers: { get: (name: string) => (name === 'x-resend-monthly-quota' ? value : null) },
      json: async () => ({ id: 're_1' }),
    }) as unknown as Response;

  test('a whole count is read; anything else is no count', () => {
    expect(monthlyCountOf(withQuota('1310'))).toBe(1310);
    expect(monthlyCountOf(withQuota(' 7 '))).toBe(7);
    for (const bad of [null, '', '-1', '2.5', 'many', '1'.repeat(13)]) {
      expect(monthlyCountOf(withQuota(bad))).toBeUndefined();
    }
  });

  test('an accepted send hands the count to the meter', async () => {
    const runMutation = vi.fn(async () => null);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(withQuota('42')));
    await sendEmailOutcome({ ...mail, meter: { runMutation } as unknown as MeterCtx });
    expect(runMutation).toHaveBeenCalledWith(expect.anything(), {
      nowMs: expect.any(Number),
      providerCount: 42,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(withQuota(null)));
    await sendEmailOutcome({ ...mail, meter: { runMutation } as unknown as MeterCtx });
    expect(runMutation).toHaveBeenLastCalledWith(expect.anything(), { nowMs: expect.any(Number) });
  });
});
