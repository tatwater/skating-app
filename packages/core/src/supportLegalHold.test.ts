import { describe, expect, it } from 'vitest';
import {
  LEGAL_HOLD_SETTINGS,
  LEGAL_HOLD_STATES,
  legalHoldNoteRefusal,
  legalHoldRecordCutoff,
  legalHoldRecordDue,
} from './supportLegalHold';
import { MAX_LEGAL_HOLD_NOTE_LENGTH } from './textCaps';

describe('legal hold settings', () => {
  it('keeps the note cap in one place and the record six years after the lift', () => {
    expect(LEGAL_HOLD_SETTINGS.noteMax).toBe(MAX_LEGAL_HOLD_NOTE_LENGTH);
    expect(LEGAL_HOLD_SETTINGS.noteMax).toBe(500);
    // Six calendar years, leap days included, land within a day of the same date.
    const lifted = Date.UTC(2026, 11, 16);
    const kept = new Date(lifted + LEGAL_HOLD_SETTINGS.keepAfterLiftMs);
    expect(kept.getUTCFullYear()).toBe(2032);
    expect(Math.abs(kept.getTime() - Date.UTC(2032, 11, 16))).toBeLessThan(24 * 60 * 60 * 1000);
    expect(LEGAL_HOLD_SETTINGS.keepAfterLiftWords).toBe('six years');
  });

  it('names the two states a ticket carries', () => {
    expect(LEGAL_HOLD_STATES).toEqual(['held', 'accountGone']);
  });
});

describe('legalHoldNoteRefusal', () => {
  it('refuses an empty or blank note', () => {
    expect(legalHoldNoteRefusal('')).toBe('support_hold_note_required');
    expect(legalHoldNoteRefusal('   \n\t ')).toBe('support_hold_note_required');
  });

  it('counts the trimmed note against the cap', () => {
    const atCap = 'x'.repeat(LEGAL_HOLD_SETTINGS.noteMax);
    expect(legalHoldNoteRefusal(atCap)).toBeNull();
    expect(legalHoldNoteRefusal(`  ${atCap}  `)).toBeNull();
    expect(legalHoldNoteRefusal(`${atCap}x`)).toBe('support_hold_note_too_long');
  });

  it('keeps an ordinary note', () => {
    expect(legalHoldNoteRefusal('Records request from the county, case 24-118.')).toBeNull();
  });
});

describe('legalHoldRecordDue', () => {
  const now = Date.UTC(2032, 11, 17);

  it('clears a record only once it has been kept the full period after its lift', () => {
    const cutoff = legalHoldRecordCutoff(now);
    expect(cutoff).toBe(now - LEGAL_HOLD_SETTINGS.keepAfterLiftMs);
    expect(legalHoldRecordDue(cutoff - 1, now)).toBe(true);
    expect(legalHoldRecordDue(cutoff, now)).toBe(false);
    expect(legalHoldRecordDue(now, now)).toBe(false);
  });
});
