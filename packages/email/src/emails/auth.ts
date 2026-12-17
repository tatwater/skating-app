/**
 * **Sign-in and account emails** (D444): the codes Clerk asks us to send, the old address's word
 * that the email changed, and the pause after too many wrong codes. Wired in B08's second slice;
 * written here with the rest so they share the frame.
 */

import type { HudSpec } from '../hud/spec';

type Content = Omit<HudSpec, 'ref' | 'dev'>;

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
    note: "Didn't ask for one? You can ignore this. Nobody can access your account without the code.",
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
    blocks: [
      { kind: 'lede', text: valid },
      { kind: 'code', digits: input.code },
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
        text: 'If that was you, just wait and try again. If it wasn’t, nobody got in: every sign-in needs a code sent to this inbox. If it keeps happening, reply to this message and we’ll look into it.',
      },
    ],
    footer: { text: `Sent because sign-in to Gli was paused for this address. ${SUSPICIOUS}` },
  };
}
