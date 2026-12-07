import { redactSample } from '@skating/core';

import type { LogCopy, LogLine } from '@/components/kit/log';
import { type ToastManager, toast } from '@/components/kit/toast';

import { sayRefusal } from '../../said';

/**
 * **The log's *Copy a diagnosis prompt*** (B01-8d-1): a page passes its run's facts, the kit's `Log`
 * passes its lines, and this writes one plain-text prompt to paste into an assistant — what ran,
 * where, its state and when, the error, the first failures as key and reason, the counts, the page's
 * *What to check* words, then the last lines — ending *What most likely went wrong, and what should
 * I run next?* Corpus, Imagery and Weather each pass theirs (`diagnosisFacts.ts`); Enrichment's
 * comes with its page.
 *
 * **Nothing in it may be a secret or a person.** It is built only from what the page already shows,
 * and every free-text piece passes {@link scrubForPrompt} on the way in: a URL's query and
 * credentials, `key=value` secrets and auth headers (core's `redactSample`, the one the server runs
 * on failure samples), environment assignments, e-mail addresses, home directories (they carry a
 * login name), an `--actor=` profile id, known key shapes, and any long token-like run of letters
 * and digits. The facts builders leave people out themselves (*an admin*, never a name), and the
 * lines a person's action wrote are rewritten by role before they reach here. The console sends
 * nothing: the prompt only goes to the clipboard ({@link copyFromLog}).
 */

/** The lines a prompt keeps: the newest, when a run wrote more. */
export const DIAGNOSIS_LINES = 200;

/** The failures a prompt names. */
export const DIAGNOSIS_FAILURES = 20;

/** What a page knows of its run, in its own words. */
export interface DiagnosisFacts {
  /** What ran: *the corpus load*, *the imagery cut of granule …*, *the filter-tier append*. */
  what: string;
  /** Where it ran: *your machine, against dev*, *Convex*, *a Fly Machine*. */
  where: string;
  /** Its state as the page draws it, and when (*stalled since 14:02*). */
  state: string;
  /** The error that ended it, as stored. */
  error: string | null;
  /** The first failures, key and reason; a page sends at most {@link DIAGNOSIS_FAILURES}. */
  failures: readonly { key: string | null; reason: string }[];
  /** The failures the run counted, past those sent. */
  failuresTotal: number;
  /** Its counts as stored, name and value. */
  counts: readonly { name: string; value: number }[];
  /** The page's *What to check* words for this run. */
  check: readonly string[];
}

/** What a secret-shaped piece is replaced with. */
const HIDDEN = '…';

/**
 * Known key shapes, whatever surrounds them: `sk_live_…`-style keys, GitHub's `ghp_…`, Slack's
 * `xoxb-…`, an AWS access key id, Google's `AIza…`, a JWT.
 */
const KEY_SHAPES: readonly RegExp[] = [
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]+/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]+/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g,
];

/**
 * A piece of page text made safe for a prompt that leaves the console (see the file's note). The
 * keys a run names (`nhd/3290011`, `osm/way/52215`, a granule id) and the console's own words pass
 * as they are; what looks like a secret, an address or a person's id doesn't.
 */
export function scrubForPrompt(text: string): string {
  // E-mail addresses first (any local part the RFC allows), before a rule below could split one.
  let out = redactSample(
    text.replace(
      /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
      '<email>',
    ),
  );
  for (const shape of KEY_SHAPES) out = out.replace(shape, HIDDEN);
  return (
    out
      // An environment assignment's value (`CONVEX_DEPLOY_KEY=…`, `FOO="bar"`).
      .replace(/\b([A-Z][A-Z0-9_]{2,})=("[^"]*"|'[^']*'|\S+)/g, `$1=${HIDDEN}`)
      // The profile a loader was told it acts as.
      .replace(/(--actor=)\S+/g, `$1${HIDDEN}`)
      // A home directory names its owner.
      .replace(/(^|[\s"'=(:])(?:\/Users|\/home)\/[^\s/]+/g, '$1~')
      .replace(/\b[A-Za-z]:\\Users\\[^\s\\]+/g, '~')
      // Any other unbroken run of 24 or more letters and digits, mixed (a token, a record's id). A
      // granule's id is short pieces between underscores, so it stands; so do the two long ids a
      // run's log names on purpose (KEPT_IDS).
      .replace(LONG_RUN, (run, at: number, whole: string) =>
        keptId(whole.slice(Math.max(0, at - 12), at), run) ? run : HIDDEN,
      )
  );
}

/** An unbroken run of 24 or more letters and digits, mixed. */
const LONG_RUN =
  /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{24,}(?![A-Za-z0-9])/g;

/**
 * The long ids a log names that say *which* thing ran, never a credential: a content digest
 * (`sha256:` and kin, lowercase hex only, as a digest is written) — the cutter image's pin, a
 * file's hash — and a Fly image's deployment tag (`:deployment-01J…`, a ULID). Kept, since an
 * assistant asked what went wrong needs to tell two images apart.
 */
function keptId(before: string, run: string): boolean {
  if (/(?:sha1|sha256|sha384|sha512|md5):$/.test(before)) return /^[0-9a-f]+$/.test(run);
  return /:deployment-$/.test(before) && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(run);
}

/** One line as the log prints it, made safe. */
function lineText(l: LogLine): string {
  return scrubForPrompt([l.time, l.word, l.text].filter((p) => p != null && p !== '').join('  '));
}

/** "1,204": a count as the page prints it. */
const count = (n: number) => n.toLocaleString('en-US');

/**
 * The prompt, for the kit's `Log` `diagnosis` prop: `(lines) => diagnosisPrompt(facts, lines)`.
 * Plain text, `-` lists at most, so it pastes cleanly anywhere.
 */
export function diagnosisPrompt(facts: DiagnosisFacts, lines: readonly LogLine[]): string {
  const s = scrubForPrompt;
  const out: string[] = [
    'I run a data pipeline for a lake-mapping app, and one of its runs needs a second look.',
    'Here is what its admin console shows about it.',
    '',
    `What ran: ${s(facts.what)}`,
    `Where: ${s(facts.where)}`,
    `State: ${s(facts.state)}`,
    `Error: ${facts.error === null || facts.error.trim() === '' ? 'none recorded' : s(facts.error)}`,
  ];

  const failures = facts.failures.slice(0, DIAGNOSIS_FAILURES);
  const total = Math.max(facts.failuresTotal, failures.length);
  out.push('');
  if (total === 0) {
    out.push('Failures: none recorded');
  } else if (failures.length === 0) {
    out.push(`Failures: ${count(total)}, none of them kept with their details`);
  } else {
    out.push(
      failures.length === total
        ? `Failures (${count(total)}):`
        : `Failures (the first ${count(failures.length)} of ${count(total)}):`,
    );
    for (const f of failures) {
      const key = f.key === null || f.key.trim() === '' ? null : s(f.key);
      const reason = f.reason.trim() === '' ? null : s(f.reason);
      out.push(`- ${[key, reason].filter((p) => p !== null).join(': ') || 'no detail kept'}`);
    }
  }

  out.push('');
  if (facts.counts.length === 0) {
    out.push('Counts: none recorded');
  } else {
    out.push('Counts:');
    for (const c of facts.counts) out.push(`- ${s(c.name)}: ${count(c.value)}`);
  }

  if (facts.check.length > 0) {
    out.push('', 'What the console suggests checking:');
    for (const c of facts.check) out.push(`- ${s(c)}`);
  }

  const kept = lines.slice(-DIAGNOSIS_LINES);
  out.push('');
  if (kept.length === 0) {
    out.push('Log: no lines were recorded.');
  } else {
    out.push(
      kept.length === lines.length
        ? `Its log (${count(kept.length)} ${kept.length === 1 ? 'line' : 'lines'}, oldest first):`
        : `The last ${count(kept.length)} lines of its log (of ${count(lines.length)} loaded, oldest first):`,
    );
    for (const l of kept) out.push(lineText(l));
  }

  out.push('', 'What most likely went wrong, and what should I run next?');
  return out.join('\n');
}

/** The words of the copies: where a prompt went, that nothing left, and a refused clipboard. */
export const PROMPT_WORDS = {
  copied: 'Prompt copied',
  copiedBody:
    'It’s only on your clipboard: the console didn’t send it anywhere. Paste it into an assistant to ask.',
  copyFailed: 'Couldn’t copy that',
  copyFailedBody: 'The browser didn’t let the console use the clipboard. Try again from this tab.',
} as const;

/** Writes to the clipboard; resolves false when the browser refuses (no focus, no permission). */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard === undefined) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A refused clipboard, as a toast (D268: never inline) — said the console's one way, held until
 * dismissed (`sayRefusal`).
 */
export function copyFailedToast(manager?: ToastManager): void {
  sayRefusal({ title: PROMPT_WORDS.copyFailed, description: PROMPT_WORDS.copyFailedBody }, manager);
}

/**
 * **A command's copy** (the kit's `CommandBlock`, `CopyButton`, `CopyIconButton`): to the clipboard,
 * a refusal toasted (D268). Resolves whether it landed, so the button says *Copied* only then.
 */
export async function copyCommand(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (!ok) copyFailedToast();
  return ok;
}

/**
 * **A log's copies, once it offers the prompt**: each copy to the clipboard as the kit's own does,
 * and two toasts — a refused clipboard, and, for the prompt, that it went nowhere but the clipboard.
 */
export function copyFromLog(text: string, what: LogCopy, manager?: ToastManager): Promise<boolean> {
  return writeClipboard(text).then((ok) => {
    if (!ok) copyFailedToast(manager);
    else if (what === 'prompt') {
      toast({ title: PROMPT_WORDS.copied, description: PROMPT_WORDS.copiedBody }, manager);
    }
    return ok;
  });
}
