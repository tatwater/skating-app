/**
 * **The Pre-Season Pass's tasks** (B01-7d): the opening's filing of one subject, and — after Z's
 * seams land the pass kinds — `syncPassTask`, the only writer of a pass task after the opening.
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** One subject the opening may file: a pattern (Recurrence) or a last-winter pin (Promotion). */
export type OpeningSubject =
  | { kind: 'pattern'; row: Doc<'hazardRecurrence'> }
  | { kind: 'candidate'; hazard: Doc<'hazards'> };

/**
 * **PLACEHOLDER** (B01-7d; S8's, until Z's seams land the `pattern` and `candidate` kinds): files no
 * task and answers `'filed'`, so the opening counts the subject into the pass's `total` — the opening
 * runs end to end, paged and resumable, before the kinds exist (`corpusPasses.test.ts` says so).
 *
 * The real one (S8's B01-7d §4.14) files the subject's task by its key (`by_key`), so a resumed or
 * doubled page files nothing twice, and answers `'exists'` for a task already there or `'skipped'`
 * for a subject it won't file. It **does not move the pass row's counts**: the opening tallies what
 * it answers and writes the row once per page, in the page's own transaction.
 */
export async function fileOpening(
  _ctx: MutationCtx,
  _pass: Doc<'corpusPasses'>,
  _subject: OpeningSubject,
): Promise<'filed' | 'exists' | 'skipped'> {
  return 'filed';
}
