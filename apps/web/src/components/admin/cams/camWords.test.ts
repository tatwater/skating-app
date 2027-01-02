import { describe, expect, it } from 'vitest';
import { staffCam } from './camFixtures';
import { dayWords } from './camWords';

describe('what skaters can go back through', () => {
  it.each([
    [{}, {}, '31 earlier pictures, from the last day'],
    [{}, { earlierPictures: 1 }, '1 earlier picture, from the last day'],
    [{}, { earlierPictures: 0 }, 'No earlier pictures yet'],
    [{ newestOnly: true }, {}, 'Its newest picture only'],
    [{}, { canCheck: false }, null],
    [{}, { kind: 'youtube' as const }, null],
  ])('%#', (camera, rest, says) => {
    expect(dayWords(staffCam(camera, rest))).toBe(says);
  });
});
