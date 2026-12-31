/**
 * Where the words on the day's ruler go (`Timeline`), so that none is set over another: pure, in pixels
 * along it. The skater's own times come first and are always there; the lake's sun gives way to them, by
 * moving a little off its tick or, with no room near it, by going; then the other reports' names; and
 * the hours last, which are named as often as there's room for and not where *now* stands.
 */

import type { TimelineModel } from '@skating/core';

/** The ruler's type is mono at 10 px, and the other reports' at 9: a letter's width, rounded up. */
const LETTER = 6.1;
const SMALL_LETTER = 5.5;
/** A caret's box in letters, as wide as its longest words ("START 12:59"), so a drag never resizes it. */
const CARET_BOX = 11;
/** Between two words on one line. */
export const WORD_GAP = 4;
/** The room beside the ruler, on both sides, that words may hang into (its `mx-9`). */
export const RULER_MARGIN = 36;
/** Under this the sun and *now* have lines of their own: there isn't room for all of it on two. */
export const NARROW_RULER = 520;
/** How far a word may stand from what it names before it's better gone. */
const REACH = 120;

export interface Word {
  id: string;
  /** The middle of what it names. */
  at: number;
  width: number;
  /** How far it may move from there. */
  reach: number;
}

export interface Room {
  from: number;
  to: number;
}

/** The stretch a word takes up, once it's placed. */
export interface PlacedWord {
  id: string;
  left: number;
  right: number;
  /** How far it moved off its place. */
  shift: number;
}

const placed = (word: Word, middle: number): PlacedWord => ({
  id: word.id,
  left: middle - word.width / 2,
  right: middle + word.width / 2,
  shift: middle - word.at,
});

/**
 * Two words that are both always there, side by side: where they'd meet, each moves half the way, and
 * both the same way where that would take one out of the room. Left to right as what they name is.
 */
export function apart(a: Word, b: Word, room: Room): [PlacedWord, PlacedWord] {
  if (a.at > b.at) {
    const [second, first] = apart(b, a, room);
    return [first, second];
  }
  const held = (w: Word) =>
    Math.min(room.to - w.width / 2, Math.max(room.from + w.width / 2, w.at));
  const need = (a.width + b.width) / 2 + WORD_GAP;
  let [left, right] = [held(a), held(b)];
  if (right - left < need) {
    left = (a.at + b.at - need) / 2;
    left = Math.max(room.from + a.width / 2, Math.min(room.to - b.width / 2 - need, left));
    right = left + need;
  }
  return [placed(a, left), placed(b, right)];
}

/**
 * The words that fit beside the ones already there, first come first: each as near its place as it can
 * be, and none that would have to go further than its reach.
 */
export function fitWords(
  words: readonly Word[],
  room: Room,
  there: readonly PlacedWord[] = [],
): PlacedWord[] {
  const taken = [...there];
  const fitted: PlacedWord[] = [];
  for (const word of words) {
    const half = word.width / 2;
    const [min, max] = [room.from + half, room.to - half];
    const places = [
      Math.min(max, Math.max(min, word.at)),
      ...taken.flatMap((t) => [t.left - WORD_GAP - half, t.right + WORD_GAP + half]),
    ]
      .filter((middle) => middle >= min && middle <= max)
      .filter((middle) => Math.abs(middle - word.at) <= word.reach)
      .map((middle) => placed(word, middle))
      .filter((p) =>
        taken.every(
          (t) => p.right + WORD_GAP <= t.left + 0.01 || p.left >= t.right + WORD_GAP - 0.01,
        ),
      )
      .sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift));
    const [best] = places;
    if (best === undefined) continue;
    taken.push(best);
    fitted.push(best);
  }
  return fitted;
}

export interface RulerWords {
  narrow: boolean;
  /** How far each word moves off its place; one that isn't in it isn't drawn. */
  shifts: ReadonlyMap<string, number>;
  /** The lines of type, each with what's on it, for a test to hold apart. */
  lines: readonly (readonly PlacedWord[])[];
}

/** The hours to name: every one, or every other, third…, whichever is the first with room for all of them. */
function namedHours(ticks: TimelineModel['ticks'], width: number): Word[] {
  const words = ticks.map((t) => ({
    id: hourId(t.ms),
    at: t.fraction * width,
    width: t.label.length * LETTER,
    reach: 0,
  }));
  // Counted from noon where the ruler has one, so it and midnight are always among them.
  const from = Math.max(
    ticks.findIndex((t) => t.label === 'NOON'),
    0,
  );
  const every = (step: number) => words.filter((_, i) => (i - from) % step === 0);
  const fits = (row: readonly Word[]) =>
    row.every((w, i) => {
      const next = row[i + 1];
      return next === undefined || next.at - w.at >= (w.width + next.width) / 2 + WORD_GAP;
    });
  return every([1, 2, 3, 4, 6].find((step) => fits(every(step))) ?? 12);
}

export const hourId = (ms: number) => `hour ${ms}`;
export const otherId = (id: string) => `other ${id}`;

export function rulerWords({
  model,
  start,
  end,
  width,
}: {
  model: Pick<TimelineModel, 'fromMs' | 'marks' | 'ticks' | 'spans'>;
  /** Where the carets stand, as fractions of the ruler: a drag's, or a start still to be placed. */
  start: number | undefined;
  end: number | undefined;
  width: number;
}): RulerWords {
  const room = { from: -RULER_MARGIN, to: width + RULER_MARGIN };
  const narrow = width < NARROW_RULER;
  const word = (id: string, fraction: number, letters: number, reach = REACH): Word => ({
    id,
    at: fraction * width,
    width: letters * LETTER,
    reach,
  });
  const mark = (kind: 'sunrise' | 'sunset' | 'now', reach?: number) =>
    model.marks.flatMap((m) =>
      m.kind === kind ? [word(kind, m.fraction, m.label.length, reach)] : [],
    );
  const caret = (id: 'start' | 'end', fraction: number | undefined) => {
    if (fraction === undefined) return [];
    // Said to be off the ruler, it has two more letters to it.
    const off = model.marks.some((m) => m.kind === id && m.ms < model.fromMs);
    return [word(id, fraction, CARET_BOX + (off ? 2 : 0), Number.POSITIVE_INFINITY)];
  };

  const carets = [...caret('start', start), ...caret('end', end)];
  const [first, second] = carets;
  const own =
    first !== undefined && second !== undefined
      ? apart(first, second, room)
      : fitWords(carets, room);
  const sun = [...mark('sunset'), ...mark('sunrise')];
  const others = model.spans.flatMap((s) =>
    s.mine || s.label === undefined
      ? []
      : [
          {
            id: otherId(s.id),
            at: ((s.from + s.to) / 2) * width,
            width: s.label.length * SMALL_LETTER,
            reach: REACH,
          },
        ],
  );
  const now = fitWords(mark('now', Number.POSITIVE_INFINITY), room);
  const hours = namedHours(model.ticks, width);
  const lines = narrow
    ? [fitWords(sun, room), [...own, ...fitWords(others, room, own)], fitWords(hours, room), now]
    : [
        [...own, ...fitWords([...sun, ...others], room, own)],
        [...now, ...fitWords(hours, room, now)],
      ];
  return { narrow, shifts: new Map(lines.flat().map((p) => [p.id, p.shift])), lines };
}
