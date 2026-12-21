/**
 * **Sign-in and account emails** (D444, D479, D484): the codes Clerk asks us to send, the old address's
 * word that the email changed, the pause after too many wrong codes, a passkey added or removed, the
 * two notices Clerk sends in a code's place when an address has no account or already has one, an
 * invitation, and a sign-in from a new device (D484). Wired in B08's second slice and its follow-up;
 * written here with the rest so they share the frame.
 */

import type { HudSpec } from '../hud/spec';

type Content = Omit<HudSpec, 'ref' | 'dev'>;

/**
 * The web Settings button that signs out every other session (D486), as the new-device email names
 * it. It mirrors `SIGN_OUT_OTHERS_LABEL` in the web's `settings/OtherSessionsSection.tsx`, and
 * `packages/guards`' `signOutOthersLabel.test.ts` fails the day the two part.
 */
const SIGN_OUT_OTHERS_LABEL = 'Sign out everywhere else';

const SUSPICIOUS = 'If something seems suspicious, reply to this message to contact support.';

/**
 * Which code this is: signing in, signing up, adding an address, or confirming the address replies to
 * a group post go to (B08-3b: Clerk's new-address code, asked for by the group reply setting).
 */
export type CodePurpose = 'signIn' | 'signUp' | 'newAddress' | 'groupReply';

/**
 * Each code email's words. **The code is never in the subject** (founder, 2026-12-15): a lock screen
 * or a watch shows the subject, so a code there could be read off a locked phone by whoever asked
 * for it. It sits in the body alone, and the preview line doesn't carry it either.
 */
const CODE_WORDS: Record<
  CodePurpose,
  { subject: string; channel: string; title: string; note: string; why: string }
> = {
  signIn: {
    subject: 'Your Gli sign-in code',
    channel: 'AUTH / SIGN-IN',
    title: 'Your sign-in code',
    // Not "nobody can access your account without the code": since passkeys, Google, Apple and a
    // phone number (B07-7) there are other ways in. What holds is that this code is no use to
    // anyone who doesn't have it.
    note: "Didn't ask for one? You can safely ignore this. The code is no use to anyone who doesn't have it, and it stops working on its own.",
    why: 'Sent because someone asked to sign in to Gli with this address.',
  },
  signUp: {
    subject: 'Your Gli sign-up code',
    channel: 'AUTH / SIGN-UP',
    title: 'Confirm your email',
    note: "Didn't sign up for Gli? Someone may have typed your address by mistake. Ignore this, and no account gets made.",
    why: 'Sent because someone used this address to sign up for Gli.',
  },
  newAddress: {
    subject: 'Confirm your new Gli email',
    channel: 'AUTH / NEW ADDRESS',
    title: 'Confirm your new email',
    note: "Didn't ask for this? Ignore it, and this address won't be added to anyone's account.",
    why: 'Sent because someone asked to add this address to a Gli account.',
  },
  groupReply: {
    subject: 'Confirm your group reply address',
    channel: 'AUTH / GROUP REPLIES',
    title: 'Confirm your group reply address',
    note: "Didn't ask for this? Ignore it, and this address won't be added to anyone's account.",
    why: 'Sent because someone asked for replies to their skating group posts to come to this address.',
  },
};

export function codeEmail(input: {
  stamp: string;
  purpose: CodePurpose;
  code: string;
  /** How long the code works, in minutes. */
  validMinutes: number;
}): Content {
  const w = CODE_WORDS[input.purpose];
  const valid = `Valid for the next ${input.validMinutes} minutes.`;
  return {
    subject: w.subject,
    preview: valid,
    channel: w.channel,
    meta: [input.stamp],
    title: w.title,
    // The code first, then how long it lasts (founder, 2026-12-20): the code is the first thing the
    // open email shows. The preview line stays the validity line alone (padded by React Email's
    // `Preview`, so no body text follows it into a message list), never the code.
    blocks: [
      { kind: 'code', digits: input.code },
      { kind: 'paragraph', text: valid },
      { kind: 'paragraph', text: w.note },
    ],
    footer: { text: `${w.why} ${SUSPICIOUS}` },
  };
}

export function emailChangedEmail(input: {
  stamp: string;
  was: string;
  /** The new address, masked: "pa•••@lacassefarm.com". */
  now: string;
  when: string;
}): Content {
  const text =
    'Your account now signs in with a different address. From here on, codes and updates go there instead.';
  return {
    subject: 'Your Gli email changed',
    preview: text,
    channel: 'AUTH / ADDRESS CHANGED',
    meta: [input.stamp],
    title: 'Your Gli email changed',
    blocks: [
      { kind: 'lede', text },
      {
        kind: 'facts',
        rows: [
          { label: 'Was', value: input.was, mono: true, strike: true },
          { label: 'Now', value: input.now, mono: true },
          { label: 'When', value: input.when },
        ],
      },
      {
        kind: 'paragraph',
        text: "If this was you, there's nothing to do. If it wasn't, reply to this email right away. We will help you get your account back.",
      },
    ],
    footer: {
      text: "We sent this to your old address on purpose, so you'd hear about the change even if someone else made it. It's the last email this address will get from Gli.",
    },
  };
}

/** An address with its local part masked past the first two letters: `pa•••@lacassefarm.com`. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf('@');
  if (at <= 0) return '•••';
  return `${address.slice(0, Math.min(2, at))}•••${address.slice(at)}`;
}

export function accountLockedEmail(input: {
  stamp: string;
  pausedAt: string;
  /** How long, in words ("an hour", "30 minutes"), from Clerk's lockout; absent, "a while". */
  pausedFor?: string;
  /** When sign-in opens again; absent when Clerk's lockout couldn't be read. */
  tryAgain?: string;
}): Content {
  const pausedFor = input.pausedFor ?? 'a while';
  const text =
    'There were too many wrong codes for your account in a row, so we’ve paused sign-in for a bit. It stops anyone from guessing their way in.';
  return {
    subject: `Sign-in to Gli is paused for ${pausedFor}`,
    preview: text,
    channel: 'AUTH / LOCKED',
    meta: [input.stamp],
    title: `Sign-in is paused for ${pausedFor}`,
    blocks: [
      { kind: 'lede', text },
      {
        kind: 'facts',
        rows: [
          { label: 'Paused at', value: input.pausedAt },
          ...(input.tryAgain !== undefined ? [{ label: 'Try again', value: input.tryAgain }] : []),
        ],
      },
      {
        kind: 'paragraph',
        // Not "nobody got in: every sign-in needs a code sent to this inbox": since passkeys, Google,
        // Apple and a phone number (B07-7) there are other ways in, so the line says only what the
        // pause itself proves.
        text: 'If that was you, just wait and try again. If it wasn’t, the wrong codes were all turned away. If it keeps happening, reply to this message and we’ll look into it.',
      },
    ],
    footer: { text: `Sent because sign-in to Gli was paused for this address. ${SUSPICIOUS}` },
  };
}

/** A passkey added to the account, or one taken off it (D479): what changed, when, and what to do. */
export function passkeyEmail(input: {
  stamp: string;
  change: 'added' | 'removed';
  /** When Clerk made the email, in the recipient's zone. */
  when: string;
}): Content {
  const added = input.change === 'added';
  // No "just": Clerk retries for days, and a late one is still sent; the When line says when.
  const text = added
    ? 'A new passkey was added to your Gli account. Whoever has it can sign in without a code.'
    : 'A passkey was removed from your Gli account. It can’t be used to sign in anymore.';
  return {
    subject: added
      ? 'A passkey was added to your Gli account'
      : 'A passkey was removed from your Gli account',
    preview: text,
    channel: added ? 'AUTH / PASSKEY ADDED' : 'AUTH / PASSKEY REMOVED',
    meta: [input.stamp],
    title: added ? 'A passkey was added' : 'A passkey was removed',
    blocks: [
      { kind: 'lede', text },
      { kind: 'facts', rows: [{ label: 'When', value: input.when }] },
      {
        kind: 'paragraph',
        text: added
          ? 'If that was you, there’s nothing to do. If it wasn’t, someone else may be signed in to your account: reply to this message right away and we’ll help you lock it down. You can remove a passkey in Settings → Account.'
          : 'If that was you, there’s nothing to do. If it wasn’t, someone else may have been signed in to your account: reply to this message right away and we’ll help you sort it out.',
      },
    ],
    footer: {
      text: `Sent because a passkey was ${input.change} on the Gli account for this address. ${SUSPICIOUS}`,
    },
  };
}

/**
 * **Someone tried to sign in with an address no account has** (D479): Clerk's *Sign in attempt with
 * non-existent email*, sent in a code's place while user enumeration protection is Strict. It goes
 * only to the address that was typed and says no more than Clerk's own: no account, no code, and
 * nothing to do if it wasn't them. No sign-up link while sign-up is closed: it would lead to a
 * refusal (B08 §18).
 */
export function signInNoAccountEmail(input: { stamp: string }): Content {
  const text =
    'Someone just tried to sign in to Gli with this address, but there’s no Gli account for it, so no code was sent.';
  return {
    subject: 'There’s no Gli account for this email',
    preview: text,
    channel: 'AUTH / SIGN-IN',
    meta: [input.stamp],
    title: 'No account for this email',
    blocks: [
      { kind: 'lede', text },
      {
        kind: 'paragraph',
        text: 'If that was you, you might have signed up with a different email. Try signing in with that one.',
      },
      {
        kind: 'paragraph',
        text: 'Didn’t try to sign in? You can ignore this. Someone may have typed your address by mistake, and nothing has changed.',
      },
    ],
    footer: {
      text: `Sent because someone tried to sign in to Gli with this address. ${SUSPICIOUS}`,
    },
  };
}

/**
 * **Someone tried to sign up with an address that already has an account** (D479): Clerk's *Sign up
 * attempt with existing email*, sent in a sign-up code's place while user enumeration protection is
 * Strict. Only to the address that was typed; no account is made and no code is sent.
 */
export function signUpExistingEmail(input: {
  stamp: string;
  /** The web app's sign-in page; absent, the email offers no link. */
  signInUrl?: string;
}): Content {
  const text =
    'Someone just tried to sign up for Gli with this address, but it already has an account, so no new one was made.';
  return {
    subject: 'You already have a Gli account',
    preview: text,
    channel: 'AUTH / SIGN-UP',
    meta: [input.stamp],
    title: 'You already have an account',
    blocks: [
      { kind: 'lede', text },
      {
        kind: 'paragraph',
        text: 'If that was you, sign in instead, with a code sent to this address or any other way you’ve set up.',
      },
      ...(input.signInUrl !== undefined
        ? [{ kind: 'button' as const, label: 'Sign in', href: input.signInUrl }]
        : []),
      {
        kind: 'paragraph',
        text: 'Didn’t try to sign up? You can ignore this. Nothing about your account has changed.',
      },
    ],
    footer: {
      text: `Sent because someone tried to sign up for Gli with this address. ${SUSPICIOUS}`,
    },
  };
}

/**
 * **An invitation to Gli** (D479), from Clerk's dashboard: the link is Clerk's own `action_url`,
 * passed through exactly as Clerk gave it (no rewriting, no tracking, as in every sign-in email).
 */
export function invitationEmail(input: {
  stamp: string;
  /** Clerk's invitation link, unchanged. */
  actionUrl: string;
  /** How many days the invitation lasts; absent when Clerk didn't say. */
  expiresInDays?: number;
}): Content {
  const text = 'You’ve been invited to join Gli, where skaters share what they find on the ice.';
  const days = input.expiresInDays;
  return {
    subject: 'You’re invited to Gli',
    preview: text,
    channel: 'AUTH / INVITATION',
    meta: [input.stamp],
    title: 'You’re invited to Gli',
    blocks: [
      { kind: 'lede', text },
      { kind: 'button', label: 'Accept the invitation', href: input.actionUrl },
      ...(days !== undefined
        ? [
            {
              kind: 'paragraph' as const,
              text: `The link works for ${days === 1 ? 'a day' : `${days} days`}.`,
            },
          ]
        : []),
      {
        kind: 'paragraph',
        text: 'Not expecting this? You can ignore it, and no account gets made.',
      },
    ],
    footer: { text: `Sent because this address was invited to Gli. ${SUSPICIOUS}` },
  };
}

/**
 * **A sign-in from a device the account hadn't been used on** (D484): Clerk's *Sign in from new
 * device*. The details Clerk gives are shown so the reader can recognize it, each only when Clerk
 * gave it; nothing of them is kept. With Clerk's link to end that session, a button; without one, the
 * reader is sent to us. Either way the email names Settings' *Sign out everywhere else* (D486), which
 * ends every session but the reader's own; {@link SIGN_OUT_OTHERS_LABEL} is that button's words.
 */
export function newDeviceSignInEmail(input: {
  stamp: string;
  /** When Clerk made the email, in the recipient's zone. */
  when: string;
  /** How they signed in, in Clerk's words. */
  method?: string;
  /** The browser and system: "Chrome on macOS". */
  device?: string;
  /** Clerk's rough place for the sign-in: "Duluth, MN, US". */
  near?: string;
  ip?: string;
  /** Clerk's link that ends the new session, unchanged; absent when Clerk gave none. */
  signOutUrl?: string;
}): Content {
  const text = 'Your Gli account was used to sign in on a new device.';
  const rows = [
    { label: 'When', value: input.when },
    ...(input.method !== undefined ? [{ label: 'How', value: input.method }] : []),
    ...(input.device !== undefined ? [{ label: 'Device', value: input.device }] : []),
    ...(input.near !== undefined ? [{ label: 'Near', value: input.near }] : []),
    ...(input.ip !== undefined ? [{ label: 'IP address', value: input.ip, mono: true }] : []),
  ];
  const others = `In Settings → Account on the web you can also choose “${SIGN_OUT_OTHERS_LABEL}” to stay signed in only on the browser you’re using, and remove any passkey or connected account you don’t recognize.`;
  return {
    subject: 'New sign-in to your Gli account',
    preview: text,
    channel: 'AUTH / NEW DEVICE',
    meta: [input.stamp],
    title: 'A sign-in on a new device',
    blocks: [
      { kind: 'lede', text },
      { kind: 'facts', rows },
      ...(input.signOutUrl !== undefined
        ? [
            {
              kind: 'paragraph' as const,
              text: 'If that was you, there’s nothing to do. If it wasn’t, sign that device out now, then reply to this message and we’ll help you lock your account down.',
            },
            { kind: 'button' as const, label: 'Sign that device out', href: input.signOutUrl },
          ]
        : [
            {
              kind: 'paragraph' as const,
              text: 'If that was you, there’s nothing to do. If it wasn’t, reply to this message right away and we’ll help you sign that device out and lock your account down.',
            },
          ]),
      { kind: 'paragraph', text: others },
    ],
    footer: {
      text: `Sent because the Gli account for this address was signed in to on a new device. ${SUSPICIOUS}`,
    },
  };
}
