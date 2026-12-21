/**
 * **Sign-in and account emails, the pure half** (B08, D444): Clerk asks (`email.created`), we send in
 * our own frame. This file holds the rules a test can drive without a deployment — the hourly marks,
 * which code a `verification_code` is, how one network is told apart, the digests the counting rows
 * keep, and each email's words. The claim (`authEmails.claim`) and the send
 * (`lib/authEmailRoute`) use them.
 */

import type { AuthEmailKind } from '@skating/core';
import {
  accountLockedEmail,
  type CodePurpose,
  codeEmail,
  emailChangedEmail,
  hudStamp,
  hudWhen,
  invitationEmail,
  maskAddress,
  newDeviceSignInEmail,
  passkeyEmail,
  signInNoAccountEmail,
  signUpExistingEmail,
} from '@skating/email';
import type { ClerkAuthEmail } from './clerkWebhook';
import { emailAssets, type HudContent } from './hudMail';

/**
 * **The knobs, in one place** (founder, 2026-12-15: a safeguard's heuristics are tunable and kept
 * together). Each is a ruling or Clerk's own figure:
 *
 * - `codeValidMinutes` — how long Clerk's code works (10 minutes, seen in its payloads); a code older
 *   than that when it reaches us (a delivery Clerk retried late) is never sent.
 * - `inboxCodesPerHour` — codes to one address in an hour; past it, dropped and logged (founder,
 *   2026-12-15). Counted over every code, dropped or not, so a flood keeps the inbox quiet.
 * - `networkSignUpsPerHour` — sign-up codes from one network in an hour, counted with the two notices
 *   that say whether an address has an account (`NETWORK_MARK_KINDS`); sign-in codes are never
 *   capped by network, so nobody is locked out of an account they have (founder, 2026-12-15: 10,
 *   not 5, because a phone carrier or a club's Wi-Fi puts many people behind one address).
 * - `alertCodesPerHour` — every code together in an hour; reaching it mails the operator once, and
 *   blocks nothing (B07's ask, founder 2026-12-15).
 * - `newDevicePerHour` — new-device sign-ins to one address in an hour, from anywhere (D484); past
 *   it, dropped and logged. Each needs a sign-in that worked, so a stranger can't start one; the
 *   mark holds an account signing in over and over from fresh devices.
 * - `quietNewDeviceMethods` — Clerk's `sign_in_method` words that mean a code emailed to the
 *   address (founder, 2026-12-21: not to inundate people). A new-device sign-in by one of them, with
 *   a sign-in code we sent to this same address in the code's ten minutes before it, sends nothing:
 *   they just showed they hold the inbox, and it already got one email. Empty until dev's first
 *   payloads show Clerk's words (B08 §19), so for now every new-device sign-in is told of.
 * - `keepMs` — how long a counting row lasts; `prunePerClaim` — how many old rows each claim clears.
 */
export const AUTH_EMAIL_SETTINGS: {
  readonly codeValidMinutes: number;
  readonly inboxCodesPerHour: number;
  readonly networkSignUpsPerHour: number;
  readonly alertCodesPerHour: number;
  readonly newDevicePerHour: number;
  readonly quietNewDeviceMethods: readonly string[];
  readonly keepMs: number;
  readonly prunePerClaim: number;
} = {
  codeValidMinutes: 10,
  inboxCodesPerHour: 10,
  networkSignUpsPerHour: 10,
  alertCodesPerHour: 50,
  newDevicePerHour: 10,
  quietNewDeviceMethods: [],
  keepMs: 2 * 24 * 60 * 60 * 1000,
  prunePerClaim: 4,
};

/**
 * Whether Clerk's `sign_in_method` names a code emailed to the address (`quietNewDeviceMethods`),
 * compared as words: case and spacing aside. None, or any other way in: no.
 */
export function signedInByEmailCode(
  method: string | null,
  methods: readonly string[] = AUTH_EMAIL_SETTINGS.quietNewDeviceMethods,
): boolean {
  if (method === null) return false;
  const words = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase();
  return methods.some((m) => words(m) === words(method));
}

export const HOUR_MS = 60 * 60 * 1000;

/**
 * **The notices of Clerk's that are ours too** (D479, D484), by Clerk's template slug. Each needs
 * nothing from Clerk's template data but the address it goes to, except the invitation, whose link
 * is Clerk's own, and a new-device sign-in, whose details are. Kept here, not beside the webhook's
 * reducer, so the claim's mutations don't load the signature library to read them. Where each slug
 * comes from, since Clerk documents no list of them:
 *
 * - `invitation` — Clerk's Backend API (`template_slug` on *Create an invitation*, default
 *   `invitation`) and `clerk/javascript`'s `InvitationApi.ts`. Confirmed.
 * - `sign_in_attempt_email_not_found` — named in a public issue of another Clerk app (2026-11-30);
 *   not in Clerk's docs. Unproven until dev's first one is seen.
 * - `new_device_sign_in` — matched on by two other apps' public code (one parses its `email.created`,
 *   one lists its template's variables); not in Clerk's docs. Unproven until dev's first one is seen.
 * - `passkey_added`, `passkey_removed`, `sign_up_attempt_email_exists` — read off the dashboard's
 *   template names the way the ones above are spelled. Unproven until dev's first one is seen.
 *
 * A slug that turns out wrong fails safe while Clerk's own delivery is on: that email is ignored here
 * and Clerk still sends its own. The webhook logs every slug it leaves to Clerk, so dev's log shows
 * the real one the first time each fires (B08 §18, §19).
 */
export const CLERK_NOTICE_SLUGS = {
  passkey_added: 'passkeyAdded',
  passkey_removed: 'passkeyRemoved',
  sign_in_attempt_email_not_found: 'signInNoAccount',
  sign_up_attempt_email_exists: 'signUpExisting',
  invitation: 'invitation',
  new_device_sign_in: 'newDeviceSignIn',
} as const;
export type ClerkNoticeSlug = keyof typeof CLERK_NOTICE_SLUGS;

/** Every `email.created` slug that is ours to send (D444, D479, D484). */
export const OUR_EMAIL_SLUGS = [
  'verification_code',
  'primary_email_address_changed',
  'account_locked',
  ...(Object.keys(CLERK_NOTICE_SLUGS) as ClerkNoticeSlug[]),
] as const;
export type OurEmailSlug = (typeof OUR_EMAIL_SLUGS)[number];

/**
 * **The kinds the hourly marks count** (D448, D479): the codes, and the two notices Clerk sends in a
 * code's place while user enumeration protection is Strict — asking for a code to an address with no
 * account (or, at sign-up, one that has an account) mails one of those instead, so it is counted
 * with the codes: nobody can fill an inbox with them either (and see {@link NETWORK_MARK_KINDS}).
 */
export const CODE_KINDS: ReadonlySet<AuthEmailKind> = new Set([
  'signInCode',
  'signUpCode',
  'newAddressCode',
  'groupReplyCode',
  'signInNoAccount',
  'signUpExisting',
]);

/**
 * **The counted kinds held to a network's mark too** (D448, D479): the ones nobody needs to get into
 * an account they have. A sign-up code, word that the address already has an account, and word that it
 * has none are each held to every code to their inbox and to `networkSignUpsPerHour` from one network;
 * a sign-in code never is, so nobody can lock an owner out from elsewhere.
 */
export const NETWORK_MARK_KINDS: ReadonlySet<AuthEmailKind> = new Set([
  'signUpCode',
  'signUpExisting',
  'signInNoAccount',
]);

/** The sender for these emails (`AUTH_FROM_EMAIL`, "Gli <auth@skate.report>"); unset, none are sent. */
export function authFromAddress(): string {
  return process.env.AUTH_FROM_EMAIL?.trim() ?? '';
}

/** An address as two of them compare: trimmed, lowercased. */
export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * **The inbox an address lands in**, for counting only: a `+tag` dropped, and Gmail's dots and its
 * second domain folded, so `pat+1@gmail.com` and `p.at@googlemail.com` are one inbox's codes.
 */
export function inboxOf(address: string): string {
  const normal = normalizeAddress(address);
  const at = normal.lastIndexOf('@');
  if (at <= 0) return normal;
  let local = normal.slice(0, at).replace(/\+.*$/, '');
  let domain = normal.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replaceAll('.', '');
    domain = 'gmail.com';
  }
  return `${local || normal.slice(0, at)}@${domain}`;
}

/**
 * **Which code a `verification_code` is.** Clerk's one template stands for three, and its payload
 * names none; what tells them apart (seen in dev's payloads, 2026-12-15):
 *
 * - no account yet (`user_id` null) — a **sign-up**;
 * - an account, and the address isn't the one its profile signs in with — a **new address** being
 *   added (Clerk mails the code to the new one, before it is primary);
 * - otherwise a **sign-in**, including an account that hasn't finished onboarding (no profile yet).
 */
export function codePurpose(input: {
  clerkUserId: string | null;
  to: string;
  profileEmail: string | undefined;
}): CodePurpose {
  if (input.clerkUserId === null) return 'signUp';
  if (
    input.profileEmail !== undefined &&
    normalizeAddress(input.profileEmail) !== normalizeAddress(input.to)
  ) {
    return 'newAddress';
  }
  return 'signIn';
}

/** A code purpose as the send log files it. */
export const CODE_KIND: Readonly<Record<CodePurpose, AuthEmailKind>> = {
  signIn: 'signInCode',
  signUp: 'signUpCode',
  newAddress: 'newAddressCode',
  groupReply: 'groupReplyCode',
};

/**
 * How long a group reply address being confirmed (`profiles.groupReplyPendingEmail`) tells its code
 * apart from a change of sign-in address: Clerk's code is good for ten minutes, and a person may ask
 * for a new one; past this, a code to that address reads as an ordinary new-address code.
 */
export const GROUP_REPLY_PENDING_MS = 30 * 60 * 1000;

/**
 * **A new-address code that is really the group reply address's** (B08-3b): Clerk's payload is the
 * same for both, so the profile's pending group reply address says which — the same address, asked
 * for within {@link GROUP_REPLY_PENDING_MS}. Anything else keeps the kind it had.
 */
export function groupReplyKind(
  kind: AuthEmailKind,
  to: string,
  profile: { groupReplyPendingEmail?: string; groupReplyPendingAt?: number } | null,
  now: number,
): AuthEmailKind {
  if (kind !== 'newAddressCode' || profile?.groupReplyPendingEmail === undefined) return kind;
  const at = profile.groupReplyPendingAt ?? 0;
  if (now - at > GROUP_REPLY_PENDING_MS || at > now + 60_000) return kind;
  return normalizeAddress(profile.groupReplyPendingEmail) === normalizeAddress(to)
    ? 'groupReplyCode'
    : kind;
}

/**
 * **One network, for the sign-up mark**: an IPv4 address as itself, an IPv6 address by its /64 — the
 * block one home or one phone is given, which its devices rotate through freely, so counting whole
 * addresses would let one person look like thousands. An IPv4 address written as IPv6
 * (`::ffff:1.2.3.4`) is the IPv4 one. `null` for anything that isn't an address.
 */
export function networkOf(ip: string): string | null {
  const raw = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(raw);
  const v4 = mapped?.[1] ?? raw;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(v4)) {
    return v4.split('.').every((n) => Number(n) <= 255) ? v4 : null;
  }
  if (!raw.includes(':') || !/^[0-9a-f:]+$/.test(raw)) return null;
  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill('0'), ...tail];
  if (groups.length !== 8 || groups.some((g) => g.length === 0 || g.length > 4)) return null;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * A counting row's key: HMAC-SHA-256 of what it counts by, keyed by the deployment's Clerk webhook
 * secret, hex. A plain hash of an address or an IPv4 address could be matched by hashing every
 * candidate; keyed, a row says nothing to someone who can read the table but not the secret. The
 * secret is always set where this runs (the webhook verifies with it), and rotating it only resets
 * two days of counts.
 */
export async function authKey(kind: 'to' | 'network', value: string): Promise<string> {
  const secret = process.env.CLERK_WEBHOOK_SIGNING_SECRET ?? '';
  if (secret === '') throw new Error('auth key: CLERK_WEBHOOK_SIGNING_SECRET is unset');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(`gli-auth-key:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, enc.encode(`gli-auth:${kind}:${value}`)),
  );
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

const UNIT_MS = { minute: 60_000, hour: HOUR_MS, day: 24 * HOUR_MS } as const;

/**
 * **How long sign-in is paused**, from Clerk's `lockout_duration` — words like "1 hour" or "30
 * minutes" (its own template prints "unlocked after {{lockout_duration}}"). Read into the email's
 * words ("an hour") and a length; `null` for words this doesn't know, and the email says less.
 */
export function pauseOf(duration: string | null): { words: string; ms: number } | null {
  const m = /^(\d+)\s*(minute|hour|day)s?$/i.exec(duration?.trim() ?? '');
  if (!m?.[1] || !m[2]) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase() as keyof typeof UNIT_MS;
  if (n <= 0) return null;
  const words = n === 1 ? `${unit === 'hour' ? 'an' : 'a'} ${unit}` : `${n} ${unit}s`;
  return { words, ms: n * UNIT_MS[unit] };
}

/**
 * What the claim settled about one email: its kind, the zone its times are told in, and the instant
 * its stamp reads — Clerk's own, so a retry under the same idempotency key sends the same email.
 */
export type AuthEmailFrame = { kind: AuthEmailKind; timeZone: string; now: number };

/** A page of the web app, for a notice's button; none when `WEB_APP_URL` is unset. */
function webPage(path: string): string | undefined {
  const base = emailAssets().base;
  return base === '' ? undefined : `${base}${path}`;
}

/** The email itself, in our frame: the code, the old address's notice, the pause, or a notice. */
export function authEmailContent(event: ClerkAuthEmail, frame: AuthEmailFrame): HudContent {
  const stamp = hudStamp(frame.now, frame.timeZone);
  switch (event.slug) {
    case 'passkey_added':
    case 'passkey_removed':
      return passkeyEmail({
        stamp,
        change: event.slug === 'passkey_added' ? 'added' : 'removed',
        when: hudWhen(event.createdAt, frame.timeZone),
      });
    case 'sign_in_attempt_email_not_found': {
      return signInNoAccountEmail({ stamp });
    }
    case 'sign_up_attempt_email_exists': {
      const signInUrl = webPage('/sign-in');
      return signUpExistingEmail({ stamp, ...(signInUrl !== undefined ? { signInUrl } : {}) });
    }
    case 'new_device_sign_in': {
      const { method, device, near, ip } = event.signIn;
      return newDeviceSignInEmail({
        stamp,
        when: hudWhen(event.createdAt, frame.timeZone),
        ...(method !== null ? { method } : {}),
        ...(device !== null ? { device } : {}),
        ...(near !== null ? { near } : {}),
        ...(ip !== null ? { ip } : {}),
        ...(event.signOutUrl !== null ? { signOutUrl: event.signOutUrl } : {}),
      });
    }
    case 'invitation':
      return invitationEmail({
        stamp,
        actionUrl: event.actionUrl,
        ...(event.expiresInDays !== null ? { expiresInDays: event.expiresInDays } : {}),
      });
    case 'verification_code': {
      const purpose = (Object.keys(CODE_KIND) as CodePurpose[]).find(
        (p) => CODE_KIND[p] === frame.kind,
      );
      return codeEmail({
        stamp,
        purpose: purpose ?? 'signIn',
        code: event.code,
        validMinutes: AUTH_EMAIL_SETTINGS.codeValidMinutes,
      });
    }
    case 'primary_email_address_changed':
      return emailChangedEmail({
        stamp,
        was: event.to,
        now: maskAddress(event.newEmail),
        when: hudWhen(event.createdAt, frame.timeZone),
      });
    case 'account_locked': {
      const pause = pauseOf(event.lockoutDuration);
      return accountLockedEmail({
        stamp,
        pausedAt: hudWhen(event.createdAt, frame.timeZone),
        ...(pause !== null
          ? {
              pausedFor: pause.words,
              tryAgain: hudWhen(event.createdAt + pause.ms, frame.timeZone),
            }
          : event.unlockTime !== null
            ? { tryAgain: event.unlockTime }
            : {}),
      });
    }
  }
}

/**
 * **Clerk's test addresses** (`…+clerk_test@…`): on a development instance Clerk takes the fixed
 * code `424242` for them and sends nothing, so automated sign-ups never reach a real inbox. Ours
 * sends nothing to them either — they are usually at reserved domains that bounce.
 */
export function isClerkTestAddress(address: string): boolean {
  return /\+clerk_test@/i.test(address);
}
