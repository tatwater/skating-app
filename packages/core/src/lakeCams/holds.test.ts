import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cameraHoldsLake } from './holds';
import { CAMERA_HOLDS_LAKE_MS } from './settings';
import { type CameraFound, type CameraRights, cameraShows } from './shows';
import { CAMERA_HIDDEN_REASONS, CAMERA_KINDS, CAMERA_PERMISSIONS } from './vocabulary';

const JULY = Date.UTC(2027, 6, 1);
const DAY = 86_400_000;
type Camera = CameraRights & CameraFound;
const still: Camera = {
  kind: 'still',
  waterBodyId: 'morey',
  pageUrl: 'https://resort.example/webcam',
  permission: { basis: 'none_found_against' },
  changedAt: JULY - 90 * DAY,
};
const link: Camera = {
  ...still,
  kind: 'link',
  permission: { basis: 'link_only' },
  changedAt: undefined,
};
const holds = (camera: Camera, now = JULY) => cameraHoldsLake(camera, JULY, now);

describe('which cameras keep a lake active', () => {
  it('one that went dark in spring still does', () => {
    expect(cameraShows(still, JULY)).toMatchObject({ as: 'off' });
    expect(holds(still)).toBe(true);
    expect(
      holds({ ...still, kind: 'youtube', changedAt: undefined, confirmedAt: JULY - DAY }),
    ).toBe(true);
  });

  it('one that hasn’t worked for a year doesn’t, nor one never seen working', () => {
    for (const time of ['changedAt', 'confirmedAt', 'lastSeenAt'] as const) {
      const seen = (at: number) => holds({ ...still, changedAt: undefined, [time]: at });
      expect(seen(JULY - CAMERA_HOLDS_LAKE_MS + 1)).toBe(true);
      expect(seen(JULY - CAMERA_HOLDS_LAKE_MS)).toBe(false);
    }
    expect(holds({ ...still, changedAt: undefined })).toBe(false);
    // The newest time decides, whichever it is.
    expect(holds({ ...still, changedAt: JULY - 2 * CAMERA_HOLDS_LAKE_MS, lastSeenAt: JULY })).toBe(
      true,
    );
  });

  it('working on one 1 July counts at the next, leap years too', () => {
    const lastJuly = Date.UTC(2027, 6, 1, 0, 1);
    const july = Date.UTC(2028, 6, 1);
    expect(cameraHoldsLake({ ...still, changedAt: lastJuly }, july, july)).toBe(true);
  });

  it('the answer is the same whichever day the pass gets to it', () => {
    const lastJuly = { ...still, changedAt: JULY - CAMERA_HOLDS_LAKE_MS + 9 * DAY };
    const gone = { ...still, changedAt: JULY - CAMERA_HOLDS_LAKE_MS };
    for (const day of [-200, 0, 12, 60]) {
      expect(holds(lastJuly, JULY + day * DAY)).toBe(true);
      expect(holds(gone, JULY + day * DAY)).toBe(false);
    }
    // One first seen working after 1 July counts once it has been, and not before.
    const since = { ...still, changedAt: JULY + 2 * DAY };
    expect(holds(since, JULY + 3 * DAY)).toBe(true);
    expect(holds(since, JULY)).toBe(false);
  });

  it('a link does until staff say it’s off, and then for a year from when it last worked', () => {
    expect(holds(link)).toBe(true);
    expect(holds({ ...link, saidOff: {} })).toBe(false);
    expect(holds({ ...link, saidOff: {}, lastSeenAt: JULY - 90 * DAY })).toBe(true);
    expect(holds({ ...link, saidOff: {}, lastSeenAt: JULY - 400 * DAY })).toBe(false);
  });

  it('one its owner had taken down doesn’t, though it’s still listed as a link', () => {
    const down: Camera = { ...still, ownerNo: { how: 'asked' } };
    expect(cameraShows(down, JULY)).toMatchObject({ as: 'link' });
    expect(holds(down)).toBe(false);
    expect(holds({ ...link, ownerNo: { how: 'asked' } })).toBe(false);
  });

  it('one that is a link because its owner’s terms forbid showing it does', () => {
    expect(holds({ ...still, permission: undefined, ownerNo: { how: 'terms' } })).toBe(true);
  });

  it('one staff hid doesn’t, nor one on no lake', () => {
    for (const reason of CAMERA_HIDDEN_REASONS) {
      expect(holds({ ...still, hidden: { reason } })).toBe(false);
      expect(holds({ ...link, hidden: { reason } })).toBe(false);
    }
    expect(holds({ ...still, waterBodyId: undefined })).toBe(false);
  });

  it('property: one that does is one skaters can find', () => {
    const maybe = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
    const time = maybe(fc.integer({ min: JULY - 800 * DAY, max: JULY + 30 * DAY }));
    const camera = fc.record({
      kind: fc.constantFrom(...CAMERA_KINDS),
      waterBodyId: maybe(fc.constant('morey')),
      pageUrl: maybe(fc.constant('https://resort.example')),
      noLink: maybe(fc.constant('A bad certificate')),
      permission: maybe(fc.record({ basis: fc.constantFrom(...CAMERA_PERMISSIONS) })),
      ownerNo: maybe(fc.record({ how: fc.constantFrom('asked' as const, 'terms' as const) })),
      hidden: maybe(fc.record({ reason: fc.constantFrom(...CAMERA_HIDDEN_REASONS) })),
      saidOff: maybe(fc.constant({})),
      confirmedAt: time,
      changedAt: time,
      lastSeenAt: time,
    });
    fc.assert(
      fc.property(camera, (c) => {
        if (!holds(c)) return;
        expect(cameraShows(c, JULY).as).not.toBe('hidden');
        expect(c.ownerNo?.how).not.toBe('asked');
      }),
    );
  });
});
