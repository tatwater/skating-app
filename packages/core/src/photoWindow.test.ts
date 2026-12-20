import { describe, expect, it } from 'vitest';
import { PHOTO_WINDOW_PAD_MS, photosInWindow, photoWindow, sameDayWindow } from './photoWindow';
import { zonedParts } from './zonedTime';

const START = Date.UTC(2026, 0, 10, 15, 0);
const END = Date.UTC(2026, 0, 10, 17, 0);
const ACTIVITY = { startMs: START, endMs: END };

describe('windows', () => {
  it('pads the activity on both sides by default', () => {
    expect(photoWindow(ACTIVITY)).toEqual({
      startMs: START - PHOTO_WINDOW_PAD_MS,
      endMs: END + PHOTO_WINDOW_PAD_MS,
    });
    expect(photoWindow(ACTIVITY, 0)).toEqual(ACTIVITY);
  });

  it('the same-day window is the local day of the activity end', () => {
    const w = sameDayWindow(ACTIVITY, 'America/New_York');
    const start = zonedParts(w.startMs, 'America/New_York');
    const end = zonedParts(w.endMs - 1, 'America/New_York');
    expect([start.hour, start.minute]).toEqual([0, 0]);
    expect([end.hour, end.minute]).toEqual([23, 59]);
    expect(start.day).toBe(10);
    expect(end.day).toBe(10);
    expect(w.endMs - w.startMs).toBe(24 * 3_600_000);
  });

  it('selects dated photos in the window, oldest first; undated never match', () => {
    const photos = [
      { id: 'late', takenAtMs: END + 10 },
      { id: 'mid', takenAtMs: START + 60_000 },
      { id: 'early', takenAtMs: START },
      { id: 'undated' },
      { id: 'before', takenAtMs: START - 1 },
    ];
    expect(photosInWindow(photos, ACTIVITY).map((p) => p.id)).toEqual(['early', 'mid']);
  });
});
