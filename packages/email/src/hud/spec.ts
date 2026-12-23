/**
 * **What an email says, as data** (D443). Every sender builds one of these; the library alone turns
 * it into markup ({@link HudEmail}) and into plain text ({@link renderHudText}). A sender never
 * writes HTML, so seventeen kinds of email can't drift apart again, and a string a stranger wrote
 * (a ticket, a flag's note, a comment) is only ever text: React escapes it, and no block formats it.
 *
 * Every field is a plain string, number or boolean, so a spec crosses a Convex scheduler boundary
 * as it is (`lib/emailSpec.ts` holds the validator, and a test holds the two together).
 */

/** Which color the corner brackets, the channel dot and the rule's first segment take. */
export type HudTone = 'ice' | 'safety';

/** `card` is the HUD; `light` is the group post's version: no brackets, no REF, no END OF MESSAGE. */
export type HudVariant = 'card' | 'light';

/** One label-and-value row. */
export interface HudFact {
  label: string;
  value: string;
  /** Set in the mono face: an id, a file name, an address. */
  mono?: boolean;
  /** Drawn struck through: the address an email changed away from. */
  strike?: boolean;
  /** The value in the safety color, with a dot: "Dangerously false". */
  tone?: HudTone;
  /** Quieter words after the value, on the same line: "Wind-roughened" + " after noon". */
  note?: string;
  /** A second, smaller mono line under the value: a Clerk user id under a name. */
  sub?: string;
}

export interface HudLink {
  label: string;
  href: string;
}

/** One report under a lake, in the digest. */
export interface HudLakeReport {
  who: string;
  /** The sub-area, when the report named one. */
  where?: string;
  /** Already in the reader's clock: "11:40 AM". */
  time: string;
  /** "GOOD", "FAIR": the overall rating's word. */
  rating?: string;
  /** A warning the report carries, in the safety color: "Thin ice: 1.5″" (D502). */
  mark?: string;
}

export interface HudLake {
  name: string;
  href: string;
  reports: HudLakeReport[];
  /** How many reports the lake had in all, when the email shows only some of them. */
  count?: number;
}

export interface HudThumb {
  src: string;
  /** The number its camera pin carries on the map. */
  n: number;
  alt: string;
}

/**
 * One section of the terms, as accepted: its number, its heading and its runs of paragraphs and
 * lists. The only text the library formats: `**bold**` is drawn bold, because the terms are our
 * words and say so — nothing a stranger wrote ever reaches a terms block.
 */
export interface HudTermsSection {
  num: string;
  title: string;
  runs: Array<{ kind: 'p'; text: string } | { kind: 'list'; items: string[] }>;
}

export type HudBlock =
  | { kind: 'lede'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'facts'; rows: HudFact[] }
  /**
   * A person's own words, shown exactly as typed. `label` is the small line above them; `rule` is
   * the panel's side rule: `ice` for a moderator's note (its label in ice too), `safety` for a
   * safety ticket, and gray when absent (what the reader themselves wrote).
   */
  | { kind: 'quote'; label?: string; text: string; rule?: HudTone }
  | { kind: 'code'; digits: string }
  | { kind: 'button'; label: string; href: string }
  /** A quieter link under a button: "Comment on Pat's post in the app". */
  | { kind: 'link'; label: string; href: string }
  /** `lead` is the caution's bold start: "Thin ice reported: 1.5″." before the rest of the line. */
  | { kind: 'caution'; lead?: string; text: string; tone?: HudTone }
  /**
   * A list of rows under column heads: the season emails' lows. Each row is numbered in a mono lane,
   * its first cell in the sans face and its last in mono, right-aligned. `split` lays a long list out
   * as two halves side by side.
   */
  | { kind: 'table'; columns: string[]; rows: string[][]; split?: boolean }
  | {
      kind: 'report';
      who: string;
      where?: string;
      when: string;
      rating?: string;
      /** A warning the report carries, as {@link HudLakeReport.mark}. */
      mark?: string;
      quote?: string;
    }
  | { kind: 'lakes'; lakes: HudLake[] }
  /** A person's words, as typed: the signoff is part of them when they signed it. */
  | { kind: 'letter'; paragraphs: string[]; signoff?: string }
  | { kind: 'terms'; sections: HudTermsSection[] }
  | { kind: 'image'; src: string; alt: string; width: number; height: number; caption?: string }
  | { kind: 'thumbs'; items: HudThumb[]; more?: number }
  | { kind: 'chips'; label: string; items: string[] }
  /**
   * A group post's section head: "01 · MASCOMA LAKE · SOUTH" over a heavy rule, the skate's time at
   * the right, and under it the author's calls — who it's for as an outlined chip, how it skated as
   * a filled one.
   */
  | { kind: 'section'; head: string; time?: string; calls?: HudCalls }
  /** What a map shows, by its marks' colors, and a link to explore it on Gli. */
  | { kind: 'legend'; track?: string; hazards?: string; photos?: string; link?: HudLink };

/**
 * **What happened** (D503): someone went through the ice, in a red border. `title`, `lead` and `foot`
 * are Gli's words; every row is what the author picked (`value`) or wrote (`note`), as typed. Only a
 * group post carries one, so it isn't a {@link HudBlock}: no staff email crosses the scheduler with it.
 */
export interface HudStory {
  kind: 'story';
  title: string;
  lead: string;
  rows: { label: string; value?: string; note?: string }[];
  foot: string;
}

/** The author's calls under a section head: "Pat's call" · NOT FOR BEGINNERS · FAIR. */
export interface HudCalls {
  label: string;
  /** Who the ice is for, in their words: "Not for beginners". */
  who?: string;
  /** How it skated: "Fair". */
  rating?: string;
}

/**
 * A note of ours set under everything the email came to say and above its footer: small and gray, so
 * it never competes with the sender's words. The group post's thin-ice text (D502).
 */
export interface HudAside {
  /** Whose words these are, since the rest of the email is somebody else's: "Added by Gli". */
  label?: string;
  title: string;
  /** Each drawn as one run: its heading in bold, then the rest. */
  points: { heading: string; body: string }[];
  /** Paragraphs after the points, `lead` the bold start of one. */
  notes: { lead?: string; text: string }[];
  links: HudLink[];
}

export interface HudFooter {
  /** Why this email arrived, in a sentence. */
  text: string;
  /** Links after the sentence, joined with "or": "Choose which emails you get or unsubscribe from all". */
  links?: HudLink[];
  /** The mono line's left side: "GLI · SKATE.REPORT" or "GLI · SKATE.REPORT/ADMIN". */
  mark?: string;
}

export interface HudSpec {
  /** The subject line, without the dev prefix (the send adds it). */
  subject: string;
  /** The inbox preview line. */
  preview: string;
  variant?: HudVariant;
  tone?: HudTone;
  /** The masthead's mono label: "STAFF / SAFETY FLAG". */
  channel: string;
  /** The email's REF code (D443), shown first on the meta line. Absent on the light variant. */
  ref?: string;
  /** The meta line after the REF: the time, then anything else ("VIA STRAVA"). */
  meta: string[];
  /** A small line above the title: "NEW BOUNTY POSTED", or the group post's "MASCOMA LAKE · SOUTH". */
  kicker?: string;
  /**
   * The uppercase heading. Absent, the email opens on its first block, as a letter does: a support
   * reply reads as the staffer's words, not under a heading about them (founder, 2026-12-15).
   */
  title?: string;
  /** A line under the title, light variant only: the byline. */
  byline?: string;
  /**
   * Words the byline ends on, after a dot, at the byline's weight in the text color: a
   * watch-recorded skate's device ("Garmin fēnix 8"). Only with a byline.
   */
  bylineTail?: string;
  blocks: (HudBlock | HudStory)[];
  /** Said once, after the blocks and before the footer, however many blocks it is about. */
  aside?: HudAside;
  footer: HudFooter;
  /**
   * On dev, the amber banner and the host in the footer's mark (§4): the web app's host, so a reader
   * sees which app its links open. The send step sets it; a sender never does.
   */
  dev?: { host: string };
}

/** Where the images and fonts are served from: the web app's own `/email/` folder. */
export interface HudAssets {
  base: string;
}

/** The dev banner's words (§4). */
export const DEV_BANNER = 'Test mail from the dev app. Its links open dev, not prod.';

/** The dev banner's mono heading. */
export const DEV_BANNER_HEAD = '▲ DEV ENVIRONMENT';

/** The footer's mono mark on dev: the host stands in for the domain. */
export const devMark = (host: string): string => `GLI · DEV · ${host.toUpperCase()}`;

/** The footer's mono mark when a sender names none. */
export const DEFAULT_MARK = 'GLI · SKATE.REPORT';
