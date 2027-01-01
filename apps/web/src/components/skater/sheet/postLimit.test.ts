import { POST_MAX_REPORTS, type SheetReport } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { limitNote, overLimitWords, POST_HOLDS, photosNoRoomWords, roomInPost } from './postLimit';

const holding = (reports: number) => ({
  reports: Array.from({ length: reports }, (_, i) => ({ id: `r${i}` }) as SheetReport),
});

describe('how many reports a post holds', () => {
  it('counts the room left, and what a draft from before is over by', () => {
    expect(roomInPost(holding(1))).toBe(POST_MAX_REPORTS - 1);
    expect(roomInPost(holding(POST_MAX_REPORTS))).toBe(0);
    expect(roomInPost(holding(POST_MAX_REPORTS + 3))).toBe(-3);
  });

  it('notes how many there are of how many, from two short of it until it’s full', () => {
    const note = (left: number) => limitNote(holding(POST_MAX_REPORTS - left));
    expect(limitNote(holding(1))).toBeNull();
    expect(note(3)).toBeNull();
    for (const left of [2, 1, 0])
      expect(note(left)).toEqual([
        `${POST_MAX_REPORTS - left} of ${POST_MAX_REPORTS} lake reports`,
        'allowed per post',
      ]);
    // Over it, the notice says what to do, and a count past the limit says nothing more.
    expect(note(-1)).toBeNull();
  });

  it('reads the number from the one constant, everywhere it’s said', () => {
    for (const words of [POST_HOLDS, overLimitWords(-1), photosNoRoomWords(1)])
      expect(words).toMatch(new RegExp(`holds ${POST_MAX_REPORTS}\\b`));
  });

  it('tells a draft that holds too many what to do', () => {
    expect(overLimitWords(0)).toBeNull();
    expect(overLimitWords(-1)).toContain('Take 1 off with the × on its tab, and put it in another');
    expect(overLimitWords(-4)).toBe(
      `This post has ${POST_MAX_REPORTS + 4} reports, and a post holds ${POST_MAX_REPORTS}, so it can’t go up like this. Take 4 off with the × on their tabs, and put those in another post.`,
    );
  });

  it('counts the photos left where they were', () => {
    expect(photosNoRoomWords(1)).toMatch(/One of those photos would need another/);
    expect(photosNoRoomWords(3)).toMatch(/3 of those photos would need more/);
  });
});
