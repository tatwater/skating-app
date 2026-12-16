/**
 * **What Gli Support sends** (D443): the data export's link, the copy of the terms, and a staff
 * member's reply to a ticket.
 */

import type { HudBlock, HudSpec, HudTermsSection } from '../hud/spec';

type Content = Omit<HudSpec, 'ref' | 'dev'>;

/** How to ask us something, under an email from Support: by reply when that reaches us, else the app. */
function askUs(answerable = true): string {
  return answerable
    ? "Reply to this email and we'll be in touch."
    : 'Write to us from the app: Settings → Help.';
}

// ── The data export ─────────────────────────────────────────────────────────────────────────────

export function dataExportEmail(input: {
  stamp: string;
  /** "Wed, Dec 10, 7:52 pm". */
  askedFor: string;
  /** "Fri, Jan 9", the day the file is deleted. */
  expires: string;
  ttlDays: number;
  /** "gli-data-2026-12-10.zip · 4.2 MB", when known. */
  file?: string;
  downloadUrl: string;
  /** Whether a reply to this email reaches us (support email in is on): the footer says how to ask. */
  answerable?: boolean;
}): Content {
  const days = `${input.ttlDays} ${input.ttlDays === 1 ? 'day' : 'days'}`;
  const text = "Everything you've put into Gli, bundled into one file you can keep.";
  return {
    subject: 'Your Gli data is ready to download',
    preview: text,
    channel: 'SUPPORT / YOUR DATA',
    meta: [input.stamp, `LINK VALID ${days.toUpperCase()}`],
    title: 'Your data is ready',
    blocks: [
      { kind: 'lede', text },
      {
        kind: 'facts',
        rows: [
          { label: 'Asked for', value: input.askedFor },
          { label: 'Expires', value: `${input.expires} · ${days}, then we delete the file` },
          ...(input.file ? [{ label: 'File', value: input.file, mono: true }] : []),
        ],
      },
      { kind: 'button', label: 'Download your data', href: input.downloadUrl },
      {
        kind: 'caution',
        text: `Anyone with this link can download the file, so please don't forward this email. Need it again after ${input.expires}? Ask for a fresh copy in Settings.`,
      },
    ],
    footer: {
      text: `You asked for this in Gli's settings. Questions about your data? ${askUs(input.answerable)}`,
    },
  };
}

// ── The terms, for the record ───────────────────────────────────────────────────────────────────

export const TERMS_COPY_SUBJECT = 'Your copy of the Gli Terms of Use';

export function termsCopyEmail(input: {
  stamp: string;
  version: string;
  sections: HudTermsSection[];
  /** Whether a reply to this email reaches us (support email in is on): the footer says how to ask. */
  answerable?: boolean;
}): Content {
  const text = 'Here are the Terms of Use you accepted in Gli, word for word, so you have them.';
  return {
    subject: TERMS_COPY_SUBJECT,
    preview: text,
    channel: 'SUPPORT / FOR YOUR RECORDS',
    meta: [input.stamp, `VERSION ${input.version}`],
    title: 'Your copy of the Terms of Use',
    blocks: [
      { kind: 'lede', text },
      { kind: 'terms', sections: input.sections },
    ],
    footer: {
      text: `You get this because you accepted these terms in Gli. Questions about them? ${askUs(input.answerable)}`,
    },
  };
}

// ── A support reply ─────────────────────────────────────────────────────────────────────────────

/** The note under a reply that can be answered by email (B06, D431). */
export const REPLY_NOTE_ANSWERABLE = 'Just reply to this email and it’ll come straight back to us.';
/** The note under a reply while email in is off (D284). */
export const REPLY_NOTE_OFF =
  'Replies to this email aren’t read. Write back from the app: Settings → Help.';

export function supportReplyEmail(input: {
  stamp: string;
  subject: string;
  /** The staff member's first name, as they sign: "Teagan". */
  staffName?: string;
  /** Their words, as typed: paragraphs split on blank lines, never formatted. */
  body: string;
  /** What the person wrote, when we have it: its words and when. */
  theirs?: { text: string; stamp: string; inApp: boolean };
  answerable: boolean;
}): Content {
  const typed = input.body
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  // Their sign-off (founder, 2026-12-15): the console closes a reply with the staffer's first name,
  // theirs to edit. A last paragraph that is just that name is drawn as the letter's sign-off; any
  // other closing stays a paragraph, as typed.
  const last = typed.at(-1);
  const signed =
    typed.length > 1 &&
    last !== undefined &&
    input.staffName !== undefined &&
    last.toLowerCase() === input.staffName.toLowerCase();
  const paragraphs = signed ? typed.slice(0, -1) : typed;
  // No heading (founder, 2026-12-15): the email opens on the staffer's own words, as a letter does.
  // Who it's from is the sender's name and their own sign-off; the name only fills an empty preview.
  const from = input.staffName ? `A reply from ${input.staffName}` : 'A reply from Gli support';
  const blocks: HudBlock[] = [
    { kind: 'letter', paragraphs, ...(signed && last !== undefined ? { signoff: last } : {}) },
    ...(input.theirs
      ? [
          {
            kind: 'quote' as const,
            label: `${input.theirs.inApp ? 'YOU WROTE IN THE APP' : 'YOU WROTE'} · ${input.theirs.stamp}`,
            text: input.theirs.text,
          },
        ]
      : []),
    { kind: 'caution', text: input.answerable ? REPLY_NOTE_ANSWERABLE : REPLY_NOTE_OFF },
  ];
  return {
    subject: input.subject,
    preview: paragraphs[0] ?? from,
    channel: 'SUPPORT / REPLY',
    meta: [input.stamp],
    blocks,
    footer: { text: 'You get this because you wrote to Gli support.' },
  };
}
