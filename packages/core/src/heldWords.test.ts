import { describe, expect, it } from 'vitest';

import { heldWords } from './heldWords';
import { formatThicknessReading } from './reportView';
import { thicknessReadingLine } from './thinIce';
import { inchesToCm } from './units';

const NEW_YORK = 'America/New_York';
const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-01-01T12:00:00-05:00');
const DEC_23 = { skateEndTime: at('2026-12-23T15:00:00-05:00') };
const noreen = { author: { displayName: 'Noreen Quill' }, timeZone: NEW_YORK, now: NOW };
const THIN = { valueCm: inchesToCm(1.5), method: 'measured' } as const;

/** One of each answer, with a figure and without. */
const lines = (...args: Parameters<typeof heldWords>) => {
  const words = heldWords(...args);
  return [
    { ...THIN, supportable: true },
    { ...THIN, supportable: false },
    { method: 'estimated' as const, supportable: true },
    { method: 'estimated' as const, supportable: false },
  ].map((reading) => formatThicknessReading(reading, 'us', words));
};

describe('heldWords', () => {
  it('says whom it held and on which day, with a figure and alone', () => {
    expect(lines(DEC_23, noreen)).toEqual([
      '1.5″ (measured), held Noreen on Dec 23',
      '1.5″ (measured), didn’t hold Noreen on Dec 23',
      'Held Noreen on Dec 23',
      'Didn’t hold Noreen on Dec 23',
    ]);
    expect(
      thicknessReadingLine(
        { ...THIN, supportable: true, where: { sector: 'N' } },
        undefined,
        'us',
        undefined,
        heldWords(DEC_23, noreen),
      ),
    ).toBe('1.5″ (measured), held Noreen on Dec 23, north end');
  });

  it('calls its author “you”, and nobody by a name they can’t be given', () => {
    expect(heldWords(DEC_23, { ...noreen, own: true }).held).toBe('you on Dec 23');
    expect(heldWords(DEC_23, { ...noreen, author: null }).held).toBe('the skater on Dec 23');
    expect(heldWords(DEC_23, { ...noreen, author: { displayName: ' ' } }).held).toBe(
      'the skater on Dec 23',
    );
    // Their own given name, where they have one.
    expect(
      heldWords(DEC_23, {
        ...noreen,
        author: { displayName: 'Mary Ann Poole', givenName: 'Mary Ann' },
      }).held,
    ).toBe('Mary Ann on Dec 23');
  });

  it('tells the lake’s own day, with its year in any other season', () => {
    const late = { skateEndTime: at('2026-12-24T00:30:00-05:00') };
    expect(heldWords(late, noreen).held).toBe('Noreen on Dec 24');
    expect(heldWords(late, { ...noreen, timeZone: 'America/Chicago' }).held).toBe(
      'Noreen on Dec 23',
    );
    const lastWinter = { skateEndTime: at('2026-03-02T15:00:00-05:00') };
    expect(heldWords(lastWinter, noreen).held).toBe('Noreen on Mar 2, 2026');
    expect(heldWords(DEC_23, { ...noreen, now: at('2027-07-02T12:00:00-04:00') }).held).toBe(
      'Noreen on Dec 23, 2026',
    );
  });

  it('says of the author only what they answered of themselves', () => {
    // What somebody else saw, or went through.
    expect(lines({ ...DEC_23, observedFrom: 'secondhand' }, noreen)).toEqual([
      '1.5″ (measured), held someone on Dec 23',
      '1.5″ (measured), didn’t hold someone on Dec 23',
      'Held someone on Dec 23',
      'Didn’t hold someone on Dec 23',
    ]);
    const companion = heldWords({ ...DEC_23, accident: { who: ['companion'] } }, noreen);
    expect(companion).toEqual({ held: 'Noreen on Dec 23', didnt: 'someone on Dec 23' });
    expect(heldWords({ ...DEC_23, accident: { who: ['me', 'companion'] } }, noreen).didnt).toBe(
      'Noreen on Dec 23',
    );
    // A figure they were told of: no more is known than that it was someone, and not when.
    const words = heldWords(DEC_23, { ...noreen, own: true });
    const told = { ...THIN, method: 'told' as const };
    expect(formatThicknessReading({ ...told, supportable: true }, 'us', words)).toBe(
      '1.5″ (told by someone else), held someone',
    );
    expect(formatThicknessReading({ method: 'told', supportable: false }, 'us', words)).toBe(
      'Didn’t hold someone (told by someone else)',
    );
  });

  it('never says ice holds, or that it will (D3)', () => {
    const readers = [noreen, { ...noreen, own: true }, { ...noreen, author: null }];
    const reports = [
      DEC_23,
      { ...DEC_23, observedFrom: 'secondhand' as const },
      { ...DEC_23, accident: { who: ['companion' as const] } },
    ];
    for (const report of reports)
      for (const reader of readers)
        for (const line of lines(report, reader)) {
          expect(line).not.toMatch(
            /\b(un)?safe(ly|ty)?\b|skat(e)?able|good to go|\bclear\b|\bholds\b|will hold|\bstrong|\bsolid\b|\bready\b/i,
          );
          // One person, on one day: the word is never left to stand for the ice.
          expect(line).toMatch(/(held|hold) (\w+|the skater) on Dec 23$/i);
        }
  });
});
