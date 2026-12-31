import { timelineFraction, timelineModel } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  apart,
  fitWords,
  hourId,
  otherId,
  RULER_MARGIN,
  rulerWords,
  WORD_GAP,
  type Word,
} from './rulerWords';

const TZ = 'America/New_York';
const HOUR = 3_600_000;
const at = (h: number, m = 0) => Date.UTC(2027, 0, 16, h + 5, m);
const sun = { sunriseMs: at(7, 20), sunsetMs: at(16, 16) };
const DESK = 836;

function words(
  { startMs, endMs, nowMs = at(34) }: { startMs?: number; endMs?: number; nowMs?: number },
  width = DESK,
  others: { id: string; label: string; endMs: number }[] = [],
) {
  const model = timelineModel({
    timeZone: TZ,
    nowMs,
    ...(startMs !== undefined ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
    sun,
    others,
  });
  const of = (ms?: number) => (ms === undefined ? undefined : timelineFraction(model, ms));
  return { model, ...rulerWords({ model, start: of(startMs), end: of(endMs), width }) };
}

describe('rulerWords', () => {
  it('keeps the sun’s words over their ticks, whatever ends or starts beside them', () => {
    // An end twenty minutes before sunset, on a short skate and on one of 23 hours.
    for (const startMs of [at(13), at(-7)]) {
      const { shifts } = words({ startMs, endMs: at(16) });
      expect(shifts.get('end')).toBe(0);
      expect(shifts.get('start')).toBe(0);
      expect(shifts.get('sunset')).toBe(0);
      expect(shifts.get('sunrise')).toBe(0);
    }
  });

  it('gives the hour under NOW to it', () => {
    const { shifts } = words({ endMs: at(14), nowMs: at(19, 24) });
    expect(shifts.get('now')).toBe(0);
    expect(shifts.has(hourId(at(19)))).toBe(false);
    expect(shifts.has(hourId(at(18)))).toBe(true);
  });

  it('names every hour with room for all of them, and every few with less, noon always', () => {
    const count = (width: number) =>
      [...words({ endMs: at(12) }, width).shifts.keys()].filter((k) => k.startsWith('hour')).length;
    expect(count(DESK)).toBe(13);
    expect(count(248)).toBeLessThan(13);
    expect(words({ endMs: at(12) }, 248).shifts.has(hourId(at(12)))).toBe(true);
  });

  it('leaves out the name of another report with no room for it', () => {
    const others = [{ id: 'o', label: '2 · A LAKE WITH QUITE A NAME', endMs: at(12) }];
    expect(words({ endMs: at(15) }, DESK, others).shifts.has(otherId('o'))).toBe(true);
    expect(
      words({ startMs: at(11, 40), endMs: at(12) }, 248, others).shifts.has(otherId('o')),
    ).toBe(false);
  });

  it('never sets one word over another, and always has the skater’s own times (property)', () => {
    const minute = fc.integer({ min: -30 * 60, max: 23 * 60 + 59 });
    fc.assert(
      fc.property(
        fc.option(minute, { nil: undefined }),
        fc.option(fc.integer({ min: 0, max: 23 * 60 + 59 }), { nil: undefined }),
        fc.integer({ min: 0, max: 40 * 60 }),
        fc.integer({ min: 200, max: 1400 }),
        fc.array(fc.integer({ min: 0, max: 23 * 60 }), { maxLength: 3 }),
        (start, end, now, width, reports) => {
          const others = reports.map((m, i) => ({
            id: `${i}`,
            label: `${i + 1} · SOME LAKE`,
            endMs: at(0, m),
          }));
          const { lines, shifts } = words(
            {
              ...(start !== undefined ? { startMs: at(0, start) } : {}),
              ...(end !== undefined ? { endMs: at(0, end) } : {}),
              nowMs: at(0, now),
            },
            width,
            others,
          );
          if (start !== undefined) expect(shifts.has('start')).toBe(true);
          if (end !== undefined) expect(shifts.has('end')).toBe(true);
          for (const line of lines) {
            const row = [...line].sort((a, b) => a.left - b.left);
            for (const [i, word] of row.entries()) {
              expect(word.left).toBeGreaterThanOrEqual(-RULER_MARGIN - 0.01);
              expect(word.right).toBeLessThanOrEqual(width + RULER_MARGIN + 0.01);
              const next = row[i + 1];
              if (next !== undefined)
                expect(next.left - word.right).toBeGreaterThanOrEqual(WORD_GAP - 0.02);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it('is as true of a skate of nearly a day', () => {
    const { model, shifts } = words({ startMs: at(-9), endMs: at(14, 30), nowMs: at(19, 38) });
    expect(model.toMs - model.fromMs).toBeGreaterThan(24 * HOUR);
    expect(shifts.get('start')).toBe(0);
  });
});

describe('the pieces', () => {
  const room = { from: 0, to: 300 };
  const word = (id: string, middle: number, reach = 50): Word => ({
    id,
    at: middle,
    width: 40,
    reach,
  });

  it('keeps two words in the room, both the same way at its ends', () => {
    expect(apart(word('a', 0), word('b', 0), room).map((p) => p.left)).toEqual([0, 44]);
    expect(apart(word('a', 300), word('b', 290), room).map((p) => p.left)).toEqual([260, 216]);
  });

  it('drops a word that would have to go too far', () => {
    const there = apart(word('a', 100), word('b', 144), room);
    expect(fitWords([word('c', 120)], room, there)).toEqual([]);
    expect(fitWords([word('c', 120, 80)], room, there)[0]?.left).toBe(36);
  });
});
