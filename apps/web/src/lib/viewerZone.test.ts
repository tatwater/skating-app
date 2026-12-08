import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS, viewerZone, zoneOrViewer } from './viewerZone';

/** Node re-reads `process.env.TZ` when it is set, as a device does when it moves. */
const ORIGINAL_TZ = process.env.TZ;

afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
  vi.restoreAllMocks();
});

describe('viewerZone', () => {
  it('names the zone the device is in now, asking again once its answer is a second old', () => {
    process.env.TZ = 'Asia/Tokyo';
    const t = 10_000_000;
    expect(viewerZone(t)).toBe('Asia/Tokyo');
    process.env.TZ = 'America/New_York';
    // Held for a second: a page writing hundreds of times a second asks once.
    expect(viewerZone(t + HOLD_MS - 1)).toBe('Asia/Tokyo');
    expect(viewerZone(t + HOLD_MS)).toBe('America/New_York');
    // A clock that went back never keeps an answer from the future.
    process.env.TZ = 'Europe/Paris';
    expect(viewerZone(t)).toBe('Europe/Paris');
  });

  it('is UTC where the runtime names a zone it won’t format in, or can’t say', () => {
    const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    resolved.mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: 'Etc/Unknown',
    });
    expect(viewerZone(50_000_000)).toBe('UTC');
    resolved.mockImplementation(() => {
      throw new Error('no Intl');
    });
    expect(viewerZone(60_000_000)).toBe('UTC');
  });

  it('keeps a zone it was given, and otherwise files under the viewer’s', () => {
    process.env.TZ = 'Asia/Kathmandu';
    expect(zoneOrViewer('Etc/GMT+11')).toBe('Etc/GMT+11');
    expect(zoneOrViewer()).toBe(viewerZone());
  });
});
