/**
 * **The Terms of Use, as data** (D295). The one source of the words a skater reads to the end and
 * accepts, in both apps, in the emailed copy, and in `TERMS.md` — whose body between its markers is
 * `renderTermsMarkdown(TERMS)` exactly, held there by `packages/guards/src/termsDocument.test.ts`.
 *
 * **To change the terms:** edit the words below, set `version` to today's date (`YYYY-MM-DD`; the
 * season card reads it as "Unchanged since …"), then run core's tests. If a version was already
 * published today, the new one takes the next free date instead: a version names one text, and is
 * never reused. `terms.test.ts` fails and prints one line, `'<version>': '<sha256>'` — add it to
 * `TERMS_HASHES` (never edit an old line; each is a version that skaters accepted, and the records
 * name it — the one exception, made before launch, is recorded at the ledger). Another then asks for
 * the version's line in `TERMS_CHANGES`, which tells somebody who accepted an earlier version what
 * changed. Then regenerate `TERMS.md`'s body: the guard's failure shows the text to paste between the
 * markers. **Every new version asks every skater to read and accept the terms again at their next
 * sign-in** (section 9 says so), so a typo fix is a new version too: the hash is what a record proves
 * was accepted.
 *
 * Inline markup is `**bold**` and nothing else — the email renderer's convention
 * (`packages/convex/convex/lib/emailBlocks.ts`), so the same text renders in an app, an email and a
 * markdown file without any of them inventing a syntax the others can't read. A block is a
 * paragraph (`p`) or a list item (`li`); consecutive items make one list.
 */

import { claimMatches, ledgerHash } from './hashLedger';

export interface TermsBlock {
  kind: 'p' | 'li';
  text: string;
}

export interface TermsSection {
  /** The heading without its number: the number is the section's place, `termsSectionHeading`. */
  heading: string;
  blocks: readonly TermsBlock[];
}

export interface TermsDocument {
  /** The date this text was written, `YYYY-MM-DD`. */
  version: string;
  sections: readonly TermsSection[];
}

const p = (text: string): TermsBlock => ({ kind: 'p', text });
const li = (text: string): TermsBlock => ({ kind: 'li', text });

export const TERMS: TermsDocument = {
  version: '2027-01-01',
  sections: [
    {
      heading: 'Gli is not a safety authority',
      blocks: [
        p(
          'Gli helps skaters share what they saw on the ice. **It does not tell you whether ice is safe, and it never will.**',
        ),
        p(
          'Every report is one named person’s observation at a specific time and place. It is not a guarantee, a prediction, or a recommendation to go onto any ice.',
        ),
        p(
          'Ice changes quickly and unpredictably. Information in the app may be outdated, incomplete, mistaken, or wrong.',
        ),
        p(
          'That goes for everything Gli shows you, not only reports: weather, satellite and aerial imagery, depths, maps, hazards, and where people park or get onto the ice. It comes from other skaters and from outside sources, and any of it can be out of date or wrong.',
        ),
        p(
          'A put-in, a parking spot, or a path shown in Gli is not permission to use it. It’s on you to know whether you may be there, and to follow posted rules and the law.',
        ),
        p('Gli is not an emergency service. **In an emergency, call 911.**'),
      ],
    },
    {
      heading: 'Assumption of risk',
      blocks: [
        p(
          'Skating on wild ice is inherently dangerous and can result in serious injury or death. You understand and accept those risks, and the risks of related activities.',
        ),
        p(
          '**You alone decide where and whether to skate, and you do so at your own risk.** To the fullest extent permitted by law, the operator, Gli’s moderators, and the people who contribute to Gli are not liable for any injury, loss, or damage arising from your use of the app or from anything shared through it, **including where it results from their own negligence**.',
        ),
        p(
          'The same goes for the services listed under Third-party services and the companies that provide them, to the fullest extent permitted by law.',
        ),
      ],
    },
    {
      heading: 'Eligibility',
      blocks: [
        p(
          'You must be **at least 18 years old** to use Gli. By creating an account, you confirm that you are.',
        ),
      ],
    },
    {
      heading: 'Your account and conduct',
      blocks: [
        p('Keep your login secure. You’re responsible for what happens on your account.'),
        p(
          'Post honestly. A knowingly false ice report, especially a dangerously false “the ice is great” report, is a safety violation, not a prank, and may result in removal and a ban.',
        ),
        p(
          'Don’t harass, impersonate, spam, or post anyone’s private information. Don’t post sexual, hateful, violent, or otherwise inappropriate content.',
        ),
        p(
          'Don’t post anything you don’t have the right to share, and don’t misuse the app’s data or interfere with how it runs.',
        ),
      ],
    },
    {
      heading: 'Your content',
      blocks: [
        p(
          'You keep ownership of what you post. You grant the operator a license to store, display, and share it within the app, and in the emails and notifications Gli sends, according to the visibility settings you choose.',
        ),
        p(
          'You’re responsible for what you post, including photos, and you confirm you have the right to post it.',
        ),
        p(
          'The operator may remove content, and suspend or ban accounts, that break these terms or that the operator believes are harmful to other skaters.',
        ),
        p(
          'If you believe something in Gli copies your work without permission, write to the address in the last section with what it is and where it appears, and it will be reviewed.',
        ),
      ],
    },
    {
      heading: 'Third-party services',
      blocks: [
        p(
          'Maps, imagery, routing, weather, and sign-in come from other services, each governed by its own terms and privacy policy, which also apply to your use of them. Gli uses:',
        ),
        li(
          'Maps and imagery: OpenStreetMap contributors, Protomaps, USGS, and Copernicus Sentinel data.',
        ),
        li(
          'Lake camera video: YouTube. By using Gli, you agree to be bound by the YouTube Terms of Service (https://www.youtube.com/t/terms).',
        ),
        li('Routing: OpenRouteService.'),
        li('Address search: Geoapify.'),
        li('Weather: Open-Meteo and the National Weather Service.'),
        li('Sign-in: Clerk.'),
        li('Email and push delivery: Resend, Expo, Apple, and Google.'),
        li(
          'Strava and Garmin, each only if you connect it, and Google Photos, only when you pick photos from it.',
        ),
      ],
    },
    {
      heading: 'Privacy',
      blocks: [
        p(
          'The Privacy Notice explains what Gli stores about you, including the record of this acceptance, and how long it is kept.',
        ),
        p(
          'That record holds your name, email, and date of birth as you gave them, which version of these terms you accepted and when, the IP address your sign-in was using, and the kind of device you used. Each time you answer Know Before You Go, Gli keeps a record of that too.',
        ),
        p(
          'These records are never public. They are kept while your account exists and for six years after it is deleted, and then deleted automatically.',
        ),
      ],
    },
    {
      heading: 'No warranty',
      blocks: [
        p(
          'The app is provided **“as is,” without warranties of any kind**, to the fullest extent permitted by law. We don’t guarantee it will be accurate, available, or error-free.',
        ),
        p(
          'The same goes for what the services listed under Third-party services provide through Gli: it comes as is, with no warranty from them or the companies that provide them, to the fullest extent permitted by law.',
        ),
      ],
    },
    {
      heading: 'Changes',
      blocks: [
        p('When these terms change, Gli asks you to read and accept them again before you go on.'),
      ],
    },
    {
      heading: 'The rest',
      blocks: [
        p('These terms are governed by the laws of the State of New Hampshire.'),
        p('If a court finds part of these terms can’t be enforced, the rest still applies.'),
      ],
    },
    {
      heading: 'Who runs Gli, and contact',
      blocks: [
        p(
          'Gli is run by Teagan Atwater, who these terms call “the operator.” It is a free, volunteer-run project, not a company.',
        ),
        p(
          'Questions about these terms go to Contact Support, in Settings, or to **support@skate.report**.',
        ),
      ],
    },
  ],
};

/**
 * Every version skaters have been asked to accept, with the SHA-256 of its rendering
 * (`renderTermsMarkdown`, UTF-8, hex). Append only: a record names its version and hash, so an old
 * line is the key to reading an old record. `terms.test.ts` recomputes the current one and fails
 * with the line to add when the words change; it also fails when the words change under a version
 * that is already here, which is the forgotten bump.
 */
export const TERMS_HASHES: Readonly<Record<string, string>> = {
  // The one edited line, and not a precedent: the text first published on 2026-11-24 was corrected
  // the same day, before launch (production had never been initialized): its references to a Code
  // of Conduct gave way to conduct rules written into the terms themselves (D295). The only
  // acceptance of the earlier words was the founder's own test account on the dev deployment. The
  // earlier text's hash was dba06b83fd70e1b8376fc420df5b3a623d4bd9c6dc6f9dbd990f3e9e420e3010, so a
  // dev record holding that hash is that test acceptance; the earlier words are `TERMS.md` as merged
  // in commit 3259ff49e (`git show 3259ff49e:TERMS.md`), whose body between the markers hashes to
  // it. The append-only rule above applies to every line after this one.
  '2026-11-24': 'bf27d966264c1d1aff62c1dc6fa0c19fced9d76749270e2d9eaccb34ea20eae3',
  '2026-12-13': 'e74a305f93b0e10c2452518229c73f6c025e592bace124c3ceec810e62e6956e',
  '2026-12-21': '3ebdfe8553f2dddd0b85f59f9f6c667efed11a37b467bb13b5a9696f21908aae',
  '2027-01-01': 'b3c9b89947875d1996ada14ababb7217aaa6d70e7976c8211a6838978829e2b6',
};

/**
 * The current terms' SHA-256: what a client sends with an acceptance and a record stores. It is the
 * hash of the markdown rendering, so anyone can check a record against `TERMS.md` as it stood: the
 * text between its markers hashes to this.
 */
export const TERMS_SHA256: string = ledgerHash(TERMS_HASHES, TERMS.version);

/**
 * What each version changed, in one short sentence for somebody who accepted an earlier one: the Terms
 * step says it above the terms, newest first (`termsChangesSince`). Every version has one but the
 * first, which nobody can have accepted anything before. `terms.test.ts` fails when a new version has
 * none. To write one: say what matters most to a skater in the change, in plain words that are true of
 * the terms' own text, starting small (it can follow "What's new:") and ending in a period. Nothing here
 * is part of the terms, so a line can be corrected without a new version.
 */
export const TERMS_CHANGES: Readonly<Record<string, string>> = {
  '2026-12-13':
    'as far as the law allows, nobody who runs Gli or posts on it is liable for any injury or loss, even from their own negligence, and a launch on the map isn’t permission to use it.',
  '2026-12-21':
    'as far as the law allows, the companies whose services Gli uses, like maps and weather, aren’t liable for any injury or loss, and they give no warranty.',
  '2027-01-01':
    'lake camera video comes from YouTube, so by using Gli you also agree to YouTube’s terms.',
};

/**
 * What changed since the version somebody accepted, newest first — empty when that's the current one,
 * and when it's one this build doesn't know (none at all, or a later build's): what changed since is
 * then a guess. Versions are dates, so their text order is their order.
 */
export function termsChangesSince(accepted: string | undefined): string[] {
  if (accepted === undefined || !Object.hasOwn(TERMS_HASHES, accepted)) return [];
  return Object.keys(TERMS_CHANGES)
    .filter((version) => version > accepted && version <= TERMS.version)
    .sort()
    .reverse()
    .map((version) => TERMS_CHANGES[version] as string);
}

/**
 * Whether a client's `{ version, hash }` names the terms this build serves — never while this
 * build's version is missing from `TERMS_HASHES` (`claimMatches`).
 */
export function isCurrentTerms(claim: { version: string; hash: string }): boolean {
  return claimMatches({ version: TERMS.version, hash: TERMS_SHA256 }, claim);
}

/** "Version 2026-11-24" — the reader's meta line and the document's first line. */
export function termsVersionLabel(terms: TermsDocument = TERMS): string {
  return `Version ${terms.version}`;
}

/** "1. Gli is not a safety authority" — a section's heading with its number. */
export function termsSectionHeading(index: number, section: TermsSection): string {
  return `${index + 1}. ${section.heading}`;
}

/** A section's blocks as runs: each paragraph alone, consecutive list items as one list. */
export type TermsRun = { kind: 'p'; text: string } | { kind: 'list'; items: string[] };

export function groupTermsBlocks(blocks: readonly TermsBlock[]): TermsRun[] {
  const runs: TermsRun[] = [];
  for (const block of blocks) {
    const last = runs[runs.length - 1];
    if (block.kind === 'p') runs.push({ kind: 'p', text: block.text });
    else if (last?.kind === 'list') last.items.push(block.text);
    else runs.push({ kind: 'list', items: [block.text] });
  }
  return runs;
}

/** The terms as markdown: the version line, then each numbered section. No trailing newline. */
export function renderTermsMarkdown(terms: TermsDocument): string {
  const parts = [`**${termsVersionLabel(terms)}**`];
  terms.sections.forEach((section, i) => {
    parts.push(`## ${termsSectionHeading(i, section)}`);
    for (const run of groupTermsBlocks(section.blocks)) {
      parts.push(run.kind === 'p' ? run.text : run.items.map((item) => `- ${item}`).join('\n'));
    }
  });
  return parts.join('\n\n');
}

/**
 * The terms as the email's numbered sections (B08, `@skating/email`'s `HudTermsSection`,
 * structurally): "01", the heading, then its paragraphs and lists. The version goes in the email's
 * header, not here. Times are never part of it (D295: the stamps are evidence, not interface).
 */
export interface TermsEmailSection {
  num: string;
  title: string;
  runs: TermsRun[];
}

export function termsEmailSections(terms: TermsDocument): TermsEmailSection[] {
  return terms.sections.map((section, i) => ({
    num: String(i + 1).padStart(2, '0'),
    title: section.heading,
    runs: groupTermsBlocks(section.blocks),
  }));
}

/** A piece of inline text, bold or not — what a screen renders as a `<strong>` or a plain span. */
export interface InlineSpan {
  text: string;
  bold: boolean;
}

/**
 * `**bold**` split into spans for a screen. The same pattern the email renderer matches, so a span is
 * bold here exactly when it is bold in the email; a stray `**` with no partner stays literal text.
 */
export function splitBold(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  const pattern = /\*\*([^*]+)\*\*/g;
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > at) spans.push({ text: text.slice(at, start), bold: false });
    spans.push({ text: match[1] as string, bold: true });
    at = start + match[0].length;
  }
  if (at < text.length) spans.push({ text: text.slice(at), bold: false });
  return spans;
}

/** The text with its bold marks dropped — for a plain-text surface (an accessibility label, a log). */
export function stripBold(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*/g, '$1');
}
