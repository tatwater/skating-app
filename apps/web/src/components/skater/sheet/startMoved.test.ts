import { expect, it } from 'vitest';
import { startMovedWords } from './startMoved';

const NH = 'America/New_York';
const at = (day: number, hour: number, minute = 0) => Date.UTC(2027, 0, day, hour + 5, minute);
const say = (from: number, to: number) => startMovedWords(from, to, at(16, 19), NH);

it('says which day a start is on now, and which it was', () => {
  expect(say(at(15, 14), at(16, 14))).toBe('Your start is now 2:00 PM today, not yesterday.');
  expect(say(at(16, 14), at(15, 14))).toBe('Your start is now 2:00 PM yesterday, not today.');
  expect(say(at(12, 14), at(13, 14))).toBe('Your start is now 2:00 PM on Wednesday, not Tuesday.');
  expect(say(at(8, 23), at(9, 23))).toBe('Your start is now 11:00 PM on Jan 9, not Jan 8.');
});

it('says so of one whose time moved, and why', () => {
  expect(say(at(15, 14), at(16, 14, 12))).toBe(
    'Your start is now 2:12 PM today, so you were out as long as before.',
  );
});

it('has nothing to say of one that is where they put it', () => {
  expect(say(at(15, 14), at(15, 14))).toBeNull();
});
