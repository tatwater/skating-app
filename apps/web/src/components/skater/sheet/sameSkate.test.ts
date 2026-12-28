import { openPostSheet, type PostSheet } from '@skating/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAccountScoped } from '@/lib/accountScoped';
import { recordSheetTrack, resetSheetTracksForTests } from '@/lib/sheetTracks';
import { hearOfSkates, isOnPost, learnSkatesOn, type OwnSkate } from './sameSkate';

const T0 = Date.UTC(2026, 0, 15, 14);
const MIN = 60_000;
let minted = 0;
const mint = () => `m-${++minted}`;
/** A Post whose one Report holds this activity. */
const holding = (activityId?: string): PostSheet => {
  const post = openPostSheet('page', {}, T0, mint);
  return {
    ...post,
    reports: post.reports.map((r) => ({ ...r, ...(activityId && { activityId }) })),
  };
};
const skate = (over: Partial<OwnSkate> = {}): OwnSkate => ({
  activityId: 'watch',
  startTime: T0,
  endTime: T0 + 60 * MIN,
  waterBodyId: 'morey',
  ...over,
});
/** The same skate as the person's file has it: trimmed, and its lake not found. */
const file = (over: Partial<OwnSkate> = {}) =>
  skate({
    activityId: 'file',
    startTime: T0 + 4 * MIN,
    endTime: T0 + 55 * MIN,
    waterBodyId: undefined,
    ...over,
  });

beforeEach(() => {
  forgetAccountScoped();
  resetSheetTracksForTests();
});

describe('whether a skate is on the Post already (`isOnPost`)', () => {
  it('is, by its own id, and isn’t on a Post with no track', () => {
    expect(isOnPost(holding('watch'), skate())).toBe(true);
    expect(isOnPost(holding(), skate())).toBe(false);
  });

  it('is, from another source with other times, whichever came first', () => {
    hearOfSkates([skate(), file()]);
    expect(isOnPost(holding('file'), skate())).toBe(true);
    expect(isOnPost(holding('watch'), file())).toBe(true);
    // A copy only the caller knows of.
    expect(isOnPost(holding('other-watch'), file())).toBe(false);
    expect(isOnPost(holding('other-watch'), file(), [skate({ activityId: 'other-watch' })])).toBe(
      true,
    );
  });

  it('isn’t, for another skate: at another time, or on lakes with none in common', () => {
    hearOfSkates([
      file({ activityId: 'later', startTime: T0 + 11 * MIN }),
      file({ activityId: 'over', startTime: T0 - 9 * MIN, endTime: T0 - MIN }),
      file({ activityId: 'fairlee', waterBodyId: 'fairlee' }),
      file({ activityId: 'both', waterBodyId: 'fairlee', waterBodyIds: ['fairlee', 'morey'] }),
    ]);
    expect(isOnPost(holding('later'), skate())).toBe(false);
    expect(isOnPost(holding('over'), skate())).toBe(false);
    expect(isOnPost(holding('fairlee'), skate())).toBe(false);
    // One that crossed both was mostly on the other.
    expect(isOnPost(holding('both'), skate())).toBe(true);
  });

  it('knows a restored draft’s by its track’s times, and forgets with the person', () => {
    expect(isOnPost(holding('file'), skate())).toBe(false);
    recordSheetTrack('file', [
      { lat: 43, lng: -72, t: T0 + 4 * MIN },
      { lat: 43.1, lng: -72, t: T0 + 55 * MIN },
    ]);
    expect(isOnPost(holding('file'), skate())).toBe(true);
    resetSheetTracksForTests();
    hearOfSkates([file()]);
    expect(isOnPost(holding('file'), skate())).toBe(true);
    forgetAccountScoped();
    expect(isOnPost(holding('file'), skate())).toBe(false);
  });

  it('asks the server only about the ones on the Post it doesn’t know, and does without an answer', async () => {
    const query = vi.fn(async (): Promise<unknown> => [file()]);
    const convex = { query } as unknown as Parameters<typeof learnSkatesOn>[0];
    await learnSkatesOn(convex, holding());
    await learnSkatesOn(convex, null);
    expect(query).not.toHaveBeenCalled();
    await learnSkatesOn(convex, holding('file'));
    expect(query).toHaveBeenCalledWith(expect.anything(), { activityIds: ['file'] });
    expect(isOnPost(holding('file'), skate())).toBe(true);
    await learnSkatesOn(convex, holding('file'));
    expect(query).toHaveBeenCalledTimes(1);
    query.mockRejectedValue(new Error('offline'));
    await learnSkatesOn(convex, holding('gone'));
    expect(isOnPost(holding('gone'), skate())).toBe(false);
  });
});
