import { POST_MAX_REPORTS, type SheetReport } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  overLimitWords,
  POST_FULL,
  photosNoRoomWords,
  roomInPost,
  roomLeft,
  roomLeftWords,
} from './postLimit';

const holding = (reports: number) => ({
  reports: Array.from({ length: reports }, (_, i) => ({ id: `r${i}` }) as SheetReport),
});

describe('how many reports a post holds', () => {
  it('counts the room left, and what a draft from before is over by', () => {
    expect(roomInPost(holding(1))).toBe(POST_MAX_REPORTS - 1);
    expect(roomInPost(holding(POST_MAX_REPORTS))).toBe(0);
    expect(roomInPost(holding(POST_MAX_REPORTS + 3))).toBe(-3);
  });

  it('says how many are left only once it’s close', () => {
    expect([9, 3, 2, 1, 0, -1].map(roomLeft)).toEqual([null, null, '2 left', '1 left', null, null]);
    expect(roomLeftWords(3)).toBeNull();
    expect(roomLeftWords(1)).toBe(
      `A post holds ${POST_MAX_REPORTS} reports, so there’s room for 1 more.`,
    );
  });

  it('reads the number from the one constant, everywhere it’s said', () => {
    for (const words of [POST_FULL.title, overLimitWords(-1), photosNoRoomWords(1)])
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
