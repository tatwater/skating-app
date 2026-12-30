import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { instantForClockAtOrBefore } from './endTimeChips';
import { openPostSheet, postRefusals, updateReport } from './postSheet';
import { reportErrorWords, validateReportInput } from './report';
import { resolveSkateWindow } from './reportForm';
import { sheetReducer } from './reportSheet';
import { LONGEST_SKATE_MS, SKATE_WINDOW_WORDS, skateWindowTrouble } from './skateWindow';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 18, 0);
const ZONES = ['America/New_York', 'America/Denver', 'Australia/Lord_Howe', 'UTC'];

/** What *Post* says of a sheet with these times, and nothing else wrong. */
function refused(startMs: number, endMs: number, precision: 'minute' | 'gps', edit = false) {
  let n = 0;
  const post = openPostSheet('body', { waterBodyId: 'wb' }, NOW, () => `id${n++}`);
  const id = post.reports[0]?.id as string;
  const written = updateReport(post, id, (r) => ({
    ...r,
    sheet: (
      [
        { type: 'select', field: 'suitability', key: 'dont_go', value: 'dont_go' },
        {
          type: 'select',
          field: 'iceTypes',
          key: 'black_ice',
          value: { type: 'black_ice' },
        },
        { type: 'select', field: 'endTime', key: 'chosen', value: { ms: endMs, precision } },
        { type: 'setScalar', key: 'skateStartTime', value: startMs },
      ] as const
    ).reduce(sheetReducer, r.sheet),
  }));
  return postRefusals(edit ? { ...written, mode: { kind: 'edit', reportId: id } } : written, NOW);
}
const validated = (skateStartTime: number, skateEndTime: number) =>
  validateReportInput({ waterBodyId: 'wb', skateEndTime, skateStartTime }, { now: NOW });

describe('how long one skate may be', () => {
  it('says nothing until there are two times', () => {
    expect(skateWindowTrouble(undefined, NOW)).toBeNull();
    expect(skateWindowTrouble(NOW, undefined)).toBeNull();
  });

  it('is some time and less than a day, at the edge of each', () => {
    const apart = (ms: number) => skateWindowTrouble(NOW - ms, NOW);
    expect(apart(-MINUTE)).toBe('backward');
    expect(apart(0)).toBe('backward');
    expect(apart(MINUTE)).toBeNull();
    expect(apart(LONGEST_SKATE_MS - MINUTE)).toBeNull();
    expect(apart(LONGEST_SKATE_MS)).toBe('too_long');
    expect(apart(25 * 60 * MINUTE)).toBe('too_long');
  });

  // The day the clocks change is 23 or 25 hours long, and it's the time gone by that counts.
  const minutes = fc.integer({ min: -3 * 24 * 60, max: 10 * 24 * 60 });
  const ends = fc.integer({ min: 0, max: 6 * 24 * 60 }).map((back) => NOW - back * MINUTE);

  it('is one rule for the sheet, a length, a track, an edit and the server', () => {
    fc.assert(
      fc.property(ends, minutes, (end, length) => {
        const start = end - length * MINUTE;
        const trouble = length <= 0 ? 'backward' : length >= 24 * 60 ? 'too_long' : null;
        expect(skateWindowTrouble(start, end)).toBe(trouble);
        for (const [precision, edit] of [
          ['minute', false],
          ['gps', false],
          ['minute', true],
        ] as const) {
          const [said, ...more] = refused(start, end, precision, edit);
          expect(more).toEqual([]);
          // One already posted with both on one minute can still be edited.
          const held = edit && length === 0 ? null : trouble;
          expect(said?.message).toBe(held === null ? undefined : SKATE_WINDOW_WORDS[held]);
          // Its reason leads to *When*.
          if (held !== null) expect(said?.gaps).toEqual(['endTime']);
        }
        const typed = resolveSkateWindow({ end, start });
        expect(typed.ok).toBe(trouble === null);
        // What they gave is what the sheet goes on holding, whatever is said of it.
        expect(typed.skateStartTime).toBe(start);
        if (length > 0) expect(resolveSkateWindow({ end, durationMinutes: length })).toEqual(typed);
        // A start on the end's own minute is let through for reports already posted that way.
        const server = validated(start, end);
        expect(server.ok).toBe(trouble === null || length === 0);
        if (!server.ok && trouble !== null)
          expect(reportErrorWords(server.errors)).toBe(SKATE_WINDOW_WORDS[trouble]);
      }),
      { numRuns: 300 },
    );
  });

  it('a start read off a clock is never more than a day back, but for the night the clocks go back', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ZONES),
        fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2027, 11, 31) }),
        fc.integer({ min: 0, max: 1439 }),
        (timeZone, at, minute) => {
          const end = Math.floor(at / MINUTE) * MINUTE;
          const start = instantForClockAtOrBefore(end, minute, timeZone);
          const hour = 60 * MINUTE;
          expect(end - start).toBeLessThan(LONGEST_SKATE_MS + hour);
        },
      ),
    );
  });

  it('a length past counting is a day or more like any other', () => {
    expect(resolveSkateWindow({ end: NOW, durationMinutes: 1e12 })).toEqual({
      ok: false,
      error: SKATE_WINDOW_WORDS.too_long,
    });
  });
});
