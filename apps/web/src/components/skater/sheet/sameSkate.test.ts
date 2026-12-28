import { openPostSheet, type PostSheet } from '@skating/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetAccountScoped } from '@/lib/accountScoped';
import { recordSheetTrack, resetSheetTracksForTests } from '@/lib/sheetTracks';
import { hearOfSkates, holdsUnknownSkate, isOnPost, type OwnSkate } from './sameSkate';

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
    expect(holdsUnknownSkate(holding('file'))).toBe(true);
    expect(holdsUnknownSkate(holding())).toBe(false);
    recordSheetTrack('file', [
      { lat: 43, lng: -72, t: T0 + 4 * MIN },
      { lat: 43.1, lng: -72, t: T0 + 55 * MIN },
    ]);
    expect(isOnPost(holding('file'), skate())).toBe(true);
    expect(holdsUnknownSkate(holding('file'))).toBe(false);
    resetSheetTracksForTests();
    hearOfSkates([file()]);
    expect(isOnPost(holding('file'), skate())).toBe(true);
    forgetAccountScoped();
    expect(isOnPost(holding('file'), skate())).toBe(false);
  });
});
