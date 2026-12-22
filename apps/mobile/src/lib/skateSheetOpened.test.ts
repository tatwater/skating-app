import { getFunctionName } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import { MARK_SKATE_SHEET_OPENED, stampOpenedSheet } from './skateSheetOpened';
import type { SkateForSheetAnswer } from './watchSkates';

const postable: SkateForSheetAnswer = {
  state: 'postable',
  activityId: 'k17skate',
  provider: 'garmin',
  credit: 'Garmin fēnix 8',
  startTime: 1,
  track: null,
};

describe('stampOpenedSheet', () => {
  it('stamps a postable skate once per opened sheet', () => {
    const mark = vi.fn(() => Promise.resolve(null));
    stampOpenedSheet(postable, mark);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith({ activityId: 'k17skate' });
  });

  it('never stamps a skate that is gone, posted from or too old', () => {
    const mark = vi.fn(() => Promise.resolve(null));
    stampOpenedSheet({ state: 'gone' }, mark);
    stampOpenedSheet({ state: 'posted', reportId: 'r1' }, mark);
    stampOpenedSheet({ state: 'tooOld' }, mark);
    expect(mark).not.toHaveBeenCalled();
  });

  it('drops a failed stamp, so the sheet still opens', async () => {
    const mark = vi.fn(() => Promise.reject(new Error('offline')));
    expect(() => stampOpenedSheet(postable, mark)).not.toThrow();
    await Promise.resolve();
    expect(mark).toHaveBeenCalledTimes(1);
  });

  it('names the server’s mutation', () => {
    expect(getFunctionName(MARK_SKATE_SHEET_OPENED)).toBe('skateInvitations:markSkateSheetOpened');
  });
});
