import type { LogLine } from '@/components/kit/log';

/**
 * **The log's *Copy a diagnosis prompt*** (B01-8d-1): a page passes its run's facts, the kit's `Log`
 * passes its lines, and this writes one plain-text prompt to paste into an assistant — what ran,
 * where, its state and when, the error, the first failures as key and reason, the counts, the page's
 * *What to check* words, then the last lines — ending *What most likely went wrong, and what should
 * I run next?* No decision numbers, and no personal data: the lines carry body and source keys,
 * never people. Corpus, Imagery and Weather each pass theirs (a small facts builder per page);
 * Enrichment's comes with its page.
 *
 * PLACEHOLDER (the seams, B01-8d-1): the types are the contract; W5 builds {@link diagnosisPrompt},
 * its four facts builders and the text snapshot per page.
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

/**
 * The prompt, for the kit's `Log` `diagnosis` prop: `(lines) => diagnosisPrompt(facts, lines)`.
 *
 * PLACEHOLDER: returns an empty prompt (W5).
 */
export function diagnosisPrompt(_facts: DiagnosisFacts, _lines: readonly LogLine[]): string {
  return '';
}
