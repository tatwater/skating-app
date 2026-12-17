/**
 * **The one send step every email goes through** (B08, D443): a sender hands over what the email
 * says (a `HudSpec` from `@skating/email`, minus its REF and dev flag) and this does the rest, the
 * same way for every kind:
 *
 * - **The REF.** The caller mints it (core's `mintRefCode`) so its send-log row can carry it; here it
 *   is printed on the meta line and sent to Resend as a tag beside the kind.
 * - **The dev step (§4).** On the dev deployment (`lib/deployment`), the subject gets `[DEV]`, the
 *   layout the amber banner, and a reply address of ours its `+dev` form, so a stray dev email reads
 *   as a test and an answer to one routes back to dev. Read from the deployment, never from a caller.
 * - **The render.** HTML and plain text from the one spec, with the fonts and logo served by the web
 *   app (`WEB_APP_URL/email/…`).
 *
 * Never throws, like `lib/resend`: a render can't fail on a well-typed spec, and the send reports
 * what became of it.
 */

import { isKnownTimeZone } from '@skating/core';
import { type HudAssets, type HudSpec, type RenderedHud, renderHud } from '@skating/email';
import { isProduction } from './deployment';
import { DIGEST_TIMEZONE } from './notificationQueue';
import { type SendOptions, type SendOutcome, sendEmailOutcome } from './resend';

/** What a sender writes: everything but the REF and the dev flag, which the send step owns. */
export type HudContent = Omit<HudSpec, 'ref' | 'dev'>;

/** Where the email's fonts and logo are served from: the web app's own `/email/` folder. */
export function emailAssets(): HudAssets {
  return { base: (process.env.WEB_APP_URL ?? '').replace(/\/+$/, '') };
}

/**
 * Whether this send gets the dev step: one reading, from the deployment's tier (B07 §2.3). Every
 * deployment but an explicit `production` marks its mail dev's: an unknown tier never skips the mark.
 */
export const devMail = (): boolean => !isProduction();

/**
 * The zone a skater's email tells time in: their device's (`profiles.timezone`) when it is one the
 * runtime knows, else the pilot default the digest uses.
 */
export function recipientZone(timeZone: string | undefined): string {
  return timeZone !== undefined && isKnownTimeZone(timeZone) ? timeZone : DIGEST_TIMEZONE;
}

/**
 * An address's `+dev` form, on dev (§4): `support+t-abc@skate.report` → `support+dev+t-abc@…`. Only
 * an address at one of our own domains is touched (`ownDomains`), and one already carrying `+dev`
 * is left as it is — dev's support addresses are configured that way. Anything else (a skater's own
 * address, as a group post's reply-to will be) passes untouched.
 */
export function devAddress(address: string, ownDomains: readonly string[]): string {
  const at = address.lastIndexOf('@');
  if (at <= 0) return address;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1).toLowerCase();
  if (!ownDomains.some((d) => d.toLowerCase() === domain)) return address;
  if (
    local
      .split('+')
      .slice(1)
      // `dev`, or a dev address's own token form (`support+dev-t-<token>`, core's
      // `replyAddressFor` on dev's `support+dev@`): already dev, so left exactly as it is.
      .some((tag) => /^dev(?:$|-)/i.test(tag))
  )
    return address;
  const plus = local.indexOf('+');
  const base = plus === -1 ? local : local.slice(0, plus);
  const tag = plus === -1 ? '' : local.slice(plus);
  return `${base}+dev${tag}@${address.slice(at + 1)}`;
}

/** Our own sending domains, from the configured senders: a reply address there is ours. */
export function ownMailDomains(): string[] {
  const out = new Set<string>();
  for (const name of [
    'RESEND_FROM_EMAIL',
    'SUPPORT_FROM_EMAIL',
    'SUPPORT_INBOUND_EMAIL',
    'AUTH_FROM_EMAIL',
  ]) {
    const value = process.env[name] ?? '';
    const match = /@([A-Za-z0-9.-]+)>?\s*$/.exec(value.trim());
    if (match?.[1]) out.add(match[1].toLowerCase());
  }
  return [...out];
}

/** Resend's tag rule: ASCII letters, digits, `_` and `-`, at most 256 characters. */
export function resendTagValue(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256);
}

/** The email, rendered once for its send(s): the spec with its REF and the dev step applied. */
export async function renderForSend(content: HudContent, refCode: string): Promise<RenderedHud> {
  const assets = emailAssets();
  const spec: HudSpec = {
    ...content,
    ref: refCode,
    ...(devMail() ? { dev: { host: hostOf(assets.base) } } : {}),
  };
  return await renderHud(spec, assets);
}

/** The web app's host, for the dev banner and mark: "skating-app-eight.vercel.app". */
export function hostOf(base: string): string {
  try {
    return new URL(base).host || 'dev';
  } catch {
    return 'dev';
  }
}

/** The tags every send carries. */
export function hudTags(refCode: string, kind: string): Array<{ name: string; value: string }> {
  return [
    { name: 'ref', value: resendTagValue(refCode) },
    { name: 'kind', value: resendTagValue(kind) },
  ];
}

/** Everything a send takes besides the words: the transport's options, the REF and the kind. */
export type HudSendOptions = Omit<SendOptions, 'subject' | 'html' | 'text' | 'tags'> & {
  refCode: string;
  /** Filed under on the send log and tagged in Resend: a sent-email or staff-email kind. */
  kind: string;
};

/** Send one email that has already been rendered ({@link renderForSend}), with the dev step's reply-to. */
export async function sendRendered(
  rendered: RenderedHud,
  opts: HudSendOptions,
): Promise<SendOutcome> {
  const { refCode, kind, replyTo, ...rest } = opts;
  const reply =
    replyTo !== undefined && devMail() ? devAddress(replyTo, ownMailDomains()) : replyTo;
  return await sendEmailOutcome({
    ...rest,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    ...(reply !== undefined ? { replyTo: reply } : {}),
    tags: hudTags(refCode, kind),
  });
}

/** Render and send one email. */
export async function sendHud(content: HudContent, opts: HudSendOptions): Promise<SendOutcome> {
  return await sendRendered(await renderForSend(content, opts.refCode), opts);
}
