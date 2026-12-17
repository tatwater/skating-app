/**
 * **A legal hold on a support conversation** (B06, D458): an admin keeps a conversation for a legal
 * reason, with a note saying why. While it's kept, the July clear-out passes it by, an Erase refuses
 * it (an address's Erase leaves it), no one deletes its images, and the person's account deletion
 * leaves it as it is. Lifting the hold puts it back under the usual rules; lifted after its account
 * is gone, it is erased at once. The hold's own record (who placed it and when, the note, who lifted
 * it and when) is kept for a while after the lift, then cleared; the audit rows keep who and when for
 * good, never the note.
 *
 * One settings block, so each knob is tuned in one place.
 */

import { MAX_LEGAL_HOLD_NOTE_LENGTH } from './textCaps';

/**
 * A year, as the record's keep is counted: 365.25 days, the calendar's average. Six of them are
 * 2,191.5 days, and six calendar years are 2,191 or 2,192 (one leap day or two), so the record goes
 * within half a day of the lift's date six years on, either side of it.
 */
const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export const LEGAL_HOLD_SETTINGS = {
  /** The note's cap, in characters (trimmed). */
  noteMax: MAX_LEGAL_HOLD_NOTE_LENGTH,
  /** How long a hold's record is kept after its lift, then cleared by the daily clear-out. */
  keepAfterLiftMs: 6 * YEAR_MS,
  /** The words the console uses for {@link keepAfterLiftMs}: change both together. */
  keepAfterLiftWords: 'six years',
  /**
   * How many holds Machinery's list reads of each kind — the standing ones, then the most recently
   * lifted — past which that kind says "50+".
   */
  listBound: 50,
  /** How many lifted records one pass of the clear-out deletes at most. */
  purgePage: 100,
} as const;

/**
 * A ticket's hold, as the ticket carries it: `held` while its account (if any) still stands, and
 * `accountGone` once the account's deletion has passed it by — a closed record that takes no reply
 * and no mail, and is erased if the hold is lifted.
 */
export const LEGAL_HOLD_STATES = ['held', 'accountGone'] as const;
export type LegalHoldState = (typeof LEGAL_HOLD_STATES)[number];

/** Why a hold's note is refused, as a refusal code, or `null` when it can be kept (trimmed first). */
export function legalHoldNoteRefusal(
  note: string,
): 'support_hold_note_required' | 'support_hold_note_too_long' | null {
  const trimmed = note.trim();
  if (trimmed.length === 0) return 'support_hold_note_required';
  if (trimmed.length > LEGAL_HOLD_SETTINGS.noteMax) return 'support_hold_note_too_long';
  return null;
}

/** The lift time before which a hold's record is cleared, at `now` (the purge's upper bound, exclusive). */
export function legalHoldRecordCutoff(now: number): number {
  return now - LEGAL_HOLD_SETTINGS.keepAfterLiftMs;
}

/** Whether a hold lifted at `liftedAt` has had its record kept long enough, at `now`. */
export function legalHoldRecordDue(liftedAt: number, now: number): boolean {
  return liftedAt < legalHoldRecordCutoff(now);
}
