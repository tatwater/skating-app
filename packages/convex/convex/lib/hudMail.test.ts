/**
 * **The one send step** (B08, D443): the REF on the email and its Resend tags, the dev step (`[DEV]`,
 * the banner, a reply address of ours in its `+dev` form) read from the deployment and never from a
 * caller, the recipient's zone, and the asset base. `fetch` is stubbed: nothing reaches Resend.
 */

import { inboundRoute, mintThreadToken, replyAddressFor } from '@skating/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeterCtx } from './apiMeter';
import { DEV_HOST } from './deployment';
import {
  devAddress,
  devMail,
  emailAssets,
  type HudContent,
  hostOf,
  hudTags,
  ownMailDomains,
  recipientZone,
  renderForSend,
  resendTagValue,
  sendHud,
  sendRendered,
} from './hudMail';
import { DIGEST_TIMEZONE } from './notificationQueue';

const meter = { runMutation: async () => null } as unknown as MeterCtx;
const OURS = ['skate.report'];

const content: HudContent = {
  subject: 'A test subject',
  preview: 'A preview',
  channel: 'SUPPORT / TEST',
  meta: ['10 DEC 2026 · 10:00 EST'],
  title: 'A test title',
  blocks: [{ kind: 'paragraph', text: 'Some words.' }],
  footer: { text: 'Why it came.' },
};

type Body = {
  to: string;
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
  tags?: Array<{ name: string; value: string }>;
};
const bodies: Body[] = [];

beforeEach(() => {
  bodies.length = 0;
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@skate.report>');
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://diligent-guanaco-965.convex.cloud');
  vi.stubEnv('WEB_APP_URL', 'https://app.example.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Body);
      return Response.json({ id: 'em_1' });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const onDev = () => {
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_HOST}`);
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
};

describe('devAddress', () => {
  it.each([
    // An address of ours gets `+dev` first, before any tag it already has.
    ['support@skate.report', 'support+dev@skate.report'],
    ['support+t-abc@skate.report', 'support+dev+t-abc@skate.report'],
    // The domain is matched in any case, and kept as written.
    ['Support@SKATE.Report', 'Support+dev@SKATE.Report'],
    // A tag that only contains "dev" is not the dev tag.
    ['support+t-dev@skate.report', 'support+dev+t-dev@skate.report'],
    // Already tagged — dev's own support addresses are configured that way — is left as it is.
    ['support+dev@skate.report', 'support+dev@skate.report'],
    ['support+t-abc+DEV@skate.report', 'support+t-abc+DEV@skate.report'],
    // Dev's per-ticket reply address (`support+dev@` + a token) is dev already.
    ['support+dev-t-a4dq@skate.report', 'support+dev-t-a4dq@skate.report'],
    // A tag that only starts with the letters is not the dev tag.
    ['support+devon@skate.report', 'support+dev+devon@skate.report'],
    // Anything not ours passes untouched: a skater's own address, a subdomain, a look-alike.
    ['pat@gmail.com', 'pat@gmail.com'],
    ['support@mail.skate.report', 'support@mail.skate.report'],
    ['support@skate.report.evil.test', 'support@skate.report.evil.test'],
    // Not an address at all.
    ['no-at-sign', 'no-at-sign'],
    ['@skate.report', '@skate.report'],
  ])('%s → %s', (address, out) => {
    expect(devAddress(address, OURS)).toBe(out);
  });

  it('keeps a dev ticket reply routable back to its ticket', () => {
    const support = 'support+dev@skate.report';
    const token = mintThreadToken(new Uint8Array(16).fill(7));
    const reply = replyAddressFor(support, token);
    const sent = devAddress(reply, OURS);
    expect(sent).toBe(reply);
    expect(inboundRoute([sent], support)).toEqual({
      kind: 'support',
      token,
      strayTag: false,
    });
  });

  it('no domains of ours: nothing is touched', () => {
    expect(devAddress('support@skate.report', [])).toBe('support@skate.report');
  });

  it('is idempotent, and never touches a foreign address', () => {
    const local = fc.stringMatching(/^[a-z0-9.+-]{1,20}$/);
    const domain = fc.constantFrom('skate.report', 'SKATE.REPORT', 'example.test', 'gmail.com');
    fc.assert(
      fc.property(local, domain, (l, d) => {
        const address = `${l}@${d}`;
        const once = devAddress(address, OURS);
        expect(devAddress(once, OURS)).toBe(once);
        if (d.toLowerCase() !== 'skate.report') expect(once).toBe(address);
        else {
          const tags = once.toLowerCase().split('@')[0]?.split('+').slice(1) ?? [];
          expect(tags.some((t) => /^dev(?:$|-)/.test(t))).toBe(true);
        }
      }),
    );
  });
});

describe('ownMailDomains', () => {
  it('the domains of the three configured addresses, lowercased, once each', () => {
    vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@Skate.Report>');
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', ' support+dev@inbound.skate.report ');
    expect(ownMailDomains()).toEqual(['skate.report', 'inbound.skate.report']);
  });

  it('none configured, or none an address: no domains', () => {
    vi.stubEnv('RESEND_FROM_EMAIL', '');
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'not an address');
    expect(ownMailDomains()).toEqual([]);
  });
});

describe('the tags', () => {
  it('a REF and a kind pass as they are', () => {
    expect(hudTags('ABCD-1234', 'supportReply')).toEqual([
      { name: 'ref', value: 'ABCD-1234' },
      { name: 'kind', value: 'supportReply' },
    ]);
  });

  it('anything else is made one Resend accepts: ASCII letters, digits, _ and -, at most 256', () => {
    expect(resendTagValue('a b.c/d@é')).toBe('a_b_c_d__');
    expect(resendTagValue('x'.repeat(300))).toHaveLength(256);
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (s) => {
        expect(resendTagValue(s)).toMatch(/^[A-Za-z0-9_-]{0,256}$/);
      }),
    );
  });
});

describe('recipientZone', () => {
  it('a zone the runtime knows is theirs; none, or a made-up one, is the pilot default', () => {
    expect(recipientZone('America/Los_Angeles')).toBe('America/Los_Angeles');
    expect(recipientZone(undefined)).toBe(DIGEST_TIMEZONE);
    expect(recipientZone('Mars/Olympus')).toBe(DIGEST_TIMEZONE);
    expect(DIGEST_TIMEZONE).toBe('America/New_York');
  });
});

describe('the web app’s host and assets', () => {
  it('hostOf: the host, with its port; anything unparseable reads "dev"', () => {
    expect(hostOf('https://skating-app-eight.vercel.app')).toBe('skating-app-eight.vercel.app');
    expect(hostOf('http://localhost:3000')).toBe('localhost:3000');
    expect(hostOf('')).toBe('dev');
    expect(hostOf('not a url')).toBe('dev');
  });

  it('emailAssets: the web app’s URL without a trailing slash, or empty when unset', () => {
    vi.stubEnv('WEB_APP_URL', 'https://app.example.test///');
    expect(emailAssets()).toEqual({ base: 'https://app.example.test' });
    vi.stubEnv('WEB_APP_URL', '');
    expect(emailAssets()).toEqual({ base: '' });
  });
});

describe('renderForSend', () => {
  it('off dev: the REF on the meta line, the subject as written, no banner', async () => {
    expect(devMail()).toBe(false);
    const out = await renderForSend(content, 'ABCD-1234');
    expect(out.subject).toBe('A test subject');
    expect(out.text).toContain('REF ABCD-1234 · 10 DEC 2026 · 10:00 EST');
    expect(out.text).not.toContain('DEV ENVIRONMENT');
    expect(out.html).toContain('ABCD-1234');
  });

  it('no tier, an unknown one, or one the host contradicts: marked dev’s, never skipped', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [tier, url] of [
      ['', 'https://diligent-guanaco-965.convex.cloud'],
      ['prod', 'https://diligent-guanaco-965.convex.cloud'],
      ['staging', 'https://diligent-guanaco-965.convex.cloud'],
      ['production', `https://${DEV_HOST}`],
    ] as const) {
      vi.stubEnv('DEPLOYMENT_TIER', tier);
      vi.stubEnv('CONVEX_CLOUD_URL', url);
      expect([tier, devMail()]).toEqual([tier, true]);
    }
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    vi.stubEnv('CONVEX_CLOUD_URL', 'https://diligent-guanaco-965.convex.cloud');
    expect(devMail()).toBe(false);
  });

  it('on dev: [DEV] on the subject, the banner naming the web app’s host', async () => {
    onDev();
    expect(devMail()).toBe(true);
    const out = await renderForSend(content, 'ABCD-1234');
    expect(out.subject).toBe('[DEV] A test subject');
    expect(out.text).toContain('▲ DEV ENVIRONMENT · app.example.test');
    expect(out.text).toContain('GLI · DEV · APP.EXAMPLE.TEST · END OF MESSAGE');
    expect(out.html).toContain('DEV ENVIRONMENT');
  });

  it('the REF is the send step’s: one a caller slipped into its content is replaced', async () => {
    // `HudContent` has no `ref` (nor `dev`): the types keep a sender from setting either.
    const sneaky = { ...content, ref: 'FFFF-FFFF' } as HudContent;
    const out = await renderForSend(sneaky, 'ABCD-1234');
    expect(out.text).toContain('REF ABCD-1234');
    expect(out.text).not.toContain('FFFF-FFFF');
  });
});

describe('sendRendered and sendHud', () => {
  const opts = {
    to: 'pat@example.test',
    context: 'test',
    refCode: 'ABCD-1234',
    kind: 'terms',
    meter,
  };

  it('sends the rendered words with the REF and kind as tags, and reports Resend’s id', async () => {
    const rendered = await renderForSend(content, 'ABCD-1234');
    const out = await sendRendered(rendered, opts);
    expect(out).toEqual({ kind: 'accepted', id: 'em_1' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      to: 'pat@example.test',
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      tags: [
        { name: 'ref', value: 'ABCD-1234' },
        { name: 'kind', value: 'terms' },
      ],
    });
    expect(bodies[0]).not.toHaveProperty('reply_to');
  });

  it('off dev, a reply-to of ours goes as it is', async () => {
    await sendHud(content, { ...opts, replyTo: 'support@skate.report' });
    expect(bodies[0]?.reply_to).toBe('support@skate.report');
  });

  it('on dev, a reply-to of ours takes its +dev form; a foreign one is left alone', async () => {
    onDev();
    await sendHud(content, { ...opts, replyTo: 'support+t-abc@skate.report' });
    await sendHud(content, { ...opts, replyTo: 'pat@gmail.com' });
    await sendHud(content, opts);
    expect(bodies.map((b) => b.reply_to)).toEqual([
      'support+dev+t-abc@skate.report',
      'pat@gmail.com',
      undefined,
    ]);
    for (const b of bodies) expect(b.subject).toBe('[DEV] A test subject');
  });

  it('a send that never leaves (no key) is rejected, and nothing reaches Resend', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sendHud(content, opts)).toEqual({ kind: 'rejected', code: 'unconfigured' });
    expect(bodies).toEqual([]);
  });
});
