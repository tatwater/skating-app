import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pictureAge } from './age';
import { NEW_CAMERA_MS, PICTURE_GONE_MS, VIDEO_TRUST_MS } from './settings';
import {
  type CameraFound,
  type CameraRights,
  cameraLink,
  cameraMark,
  cameraShows,
  cameraShowsNow,
  cameraStanding,
} from './shows';
import { CAMERA_HIDDEN_REASONS, CAMERA_KINDS, CAMERA_PERMISSIONS } from './vocabulary';

const NOW = Date.UTC(2027, 0, 1, 17);
const HOUR = 3_600_000;
const PAGE = 'https://www.lakemoreyresort.com/webcam/';
const still: CameraRights & CameraFound = {
  kind: 'still',
  waterBodyId: 'morey',
  pageUrl: PAGE,
  permission: { basis: 'none_found_against' },
  pictureUrl: 'https://files.example.com/1',
  changedAt: NOW - HOUR,
};
const video: CameraRights & CameraFound = {
  kind: 'youtube',
  waterBodyId: 'mirror',
  pageUrl: 'https://www.youtube.com/@afc',
  permission: { basis: 'written_terms' },
  videoId: 'jB4Iwn2GJS4',
  confirmedAt: NOW - HOUR,
};

const maybe = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const time = maybe(
  fc.oneof(
    fc.integer({ min: NOW - 120 * HOUR, max: NOW + 48 * HOUR }),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY),
  ),
);
const anyCamera: fc.Arbitrary<CameraRights & CameraFound> = fc.record({
  kind: fc.constantFrom(...CAMERA_KINDS),
  waterBodyId: maybe(fc.constant('lake')),
  pageUrl: maybe(fc.constantFrom(PAGE, 'javascript:alert(1)', '')),
  permission: maybe(fc.record({ basis: fc.constantFrom(...CAMERA_PERMISSIONS) })),
  ownerNo: maybe(fc.constant({})),
  hidden: maybe(fc.record({ reason: fc.constantFrom(...CAMERA_HIDDEN_REASONS) })),
  saidOff: maybe(fc.constant({})),
  mayNotFetch: maybe(fc.boolean()),
  videoId: maybe(fc.constantFrom('jB4Iwn2GJS4', 'nonsense')),
  confirmedAt: time,
  pictureUrl: maybe(fc.constant('https://files.example.com/1')),
  changedAt: time,
  lastSeenAt: time,
});

describe('cameraShows', () => {
  it('shows a picture with its age, and live video by its id', () => {
    expect(cameraShows(still, NOW)).toEqual({
      as: 'picture',
      url: still.pictureUrl,
      changedAt: still.changedAt,
      age: 'fresh',
    });
    expect(cameraShows(video, NOW)).toEqual({
      as: 'video',
      videoId: video.videoId,
      confirmedAt: video.confirmedAt,
    });
  });

  it('says last seen when it goes dark, and never seen when it never worked', () => {
    const at = NOW - 80 * HOUR;
    expect(cameraShows({ ...still, changedAt: at }, NOW)).toEqual({ as: 'off', lastSeenAt: at });
    expect(cameraShows({ ...video, confirmedAt: at }, NOW)).toEqual({ as: 'off', lastSeenAt: at });
    const never = { as: 'off', lastSeenAt: null };
    expect(cameraShows({ ...still, changedAt: undefined }, NOW)).toEqual(never);
    expect(cameraShows({ ...video, confirmedAt: undefined }, NOW)).toEqual(never);
    // A stream that ended, and a picture stuck since before we first looked: staff's word, or ours.
    expect(cameraShows({ ...video, videoId: undefined }, NOW)).toEqual({
      as: 'off',
      lastSeenAt: video.confirmedAt,
    });
    expect(cameraShows({ ...still, changedAt: undefined, lastSeenAt: at }, NOW)).toEqual({
      as: 'off',
      lastSeenAt: at,
    });
  });

  it('one whose first picture we hold is new, not off, for a day, and its picture is never given', () => {
    const first = { ...still, changedAt: undefined, firstPictureAt: NOW - HOUR };
    const newUntil = NOW - HOUR + NEW_CAMERA_MS;
    const isNew = { as: 'off', lastSeenAt: null, newUntil } as const;
    const never = { as: 'off', lastSeenAt: null };
    expect(cameraShows(first, NOW)).toEqual(isNew);
    expect(cameraShows(first, newUntil - 1)).toEqual(isNew);
    expect(cameraShows(first, newUntil)).toEqual(never);
    // And on a page left open.
    expect(cameraShowsNow(isNew, newUntil - 1)).toEqual(isNew);
    expect(cameraShowsNow(isNew, newUntil)).toEqual(never);
    // Nor for one seen working before, one with an age, or a time that's ahead of ours.
    expect(cameraShows({ ...first, lastSeenAt: 5 }, NOW)).toEqual({ as: 'off', lastSeenAt: 5 });
    expect(cameraShows({ ...first, changedAt: NOW - 80 * HOUR }, NOW)).not.toHaveProperty(
      'newUntil',
    );
    expect(cameraShows({ ...first, firstPictureAt: NOW + HOUR }, NOW)).toEqual(never);
  });

  it('an owner’s no is a link, and a link is its page', () => {
    for (const camera of [still, video]) {
      expect(cameraShows({ ...camera, ownerNo: {} }, NOW)).toEqual({
        as: 'link',
        url: camera.pageUrl,
      });
    }
    expect(cameraShows({ ...still, kind: 'link' }, NOW)).toEqual({ as: 'link', url: PAGE });
  });

  it('a link staff found dark is off; one with no page to open is nothing', () => {
    const link: CameraRights & CameraFound = { ...still, kind: 'link', saidOff: {} };
    expect(cameraShows({ ...link, lastSeenAt: 5 }, NOW)).toEqual({ as: 'off', lastSeenAt: 5 });
    expect(cameraShows({ ...link, pageUrl: undefined }, NOW).as).toBe('off');
    expect(cameraShows({ ...still, ownerNo: {}, pageUrl: undefined }, NOW)).toEqual({
      as: 'hidden',
    });
    expect(cameraShows({ ...still, ownerNo: {}, pageUrl: 'javascript:alert(1)' }, NOW).as).toBe(
      'hidden',
    );
  });

  it('never a picture or a player past a no, without a permission, or hidden', () => {
    fc.assert(
      fc.property(anyCamera, (camera) => {
        const shows = cameraShows(camera, NOW);
        if (camera.hidden !== undefined || camera.waterBodyId === undefined) {
          expect(shows).toEqual({ as: 'hidden' });
        }
        if (
          camera.ownerNo !== undefined ||
          camera.permission === undefined ||
          camera.kind === 'link'
        ) {
          expect(['picture', 'video']).not.toContain(shows.as);
        }
        if (shows.as === 'picture') {
          expect(camera.kind).toBe('still');
          expect(shows.age).toBe(pictureAge(camera.changedAt, NOW));
          expect(shows.age).not.toBe('gone');
        }
        if (shows.as === 'video') {
          expect(camera.kind).toBe('youtube');
          expect(NOW - (camera.confirmedAt as number)).toBeLessThan(VIDEO_TRUST_MS);
        }
        if (shows.as === 'link') expect(shows.url).toBe(PAGE);
        if (shows.as === 'off' && shows.lastSeenAt !== null) {
          expect(shows.lastSeenAt).toBeLessThanOrEqual(NOW);
        }
      }),
      { numRuns: 2_000 },
    );
  });
});

describe('cameraShowsNow', () => {
  it('ages an open page exactly as a new answer would, and takes the picture down', () => {
    fc.assert(
      fc.property(anyCamera, fc.nat(100 * HOUR), (camera, later) => {
        const then = cameraShowsNow(cameraShows(camera, NOW), NOW + later);
        const fresh = cameraShows(camera, NOW + later);
        // A time ahead of the clock that was off may come good later; an open page just stays off.
        if (then.as !== 'off') expect(then).toEqual(fresh);
      }),
      { numRuns: 1_000 },
    );
    expect(cameraShowsNow(cameraShows(still, NOW), NOW + 24 * HOUR)).toMatchObject({ age: 'old' });
    expect(cameraShowsNow(cameraShows(still, NOW), NOW + PICTURE_GONE_MS).as).toBe('off');
    expect(cameraShowsNow(cameraShows(video, NOW), NOW + VIDEO_TRUST_MS).as).toBe('off');
  });
});

describe('cameraMark', () => {
  it('agrees with the rule on who sees a camera, and is off until the checker says on', () => {
    fc.assert(
      fc.property(anyCamera, (camera) => {
        const shows = cameraShows(camera, NOW);
        const on = shows.as === 'picture' || shows.as === 'video';
        const mark = cameraMark({ ...camera, ...(on ? { onSince: NOW } : {}) });
        expect(mark).toBe(on ? 'on' : shows.as);
        // A mark left on by mistake never brings back what the rule took away.
        if (cameraStanding(camera) !== 'play') {
          expect(cameraMark({ ...camera, onSince: NOW })).toBe(shows.as);
        }
      }),
    );
  });
});

describe('a picture its site won’t let a machine fetch', () => {
  it('is a link like any other, and off when staff say so', () => {
    const ruledOut = { ...still, pictureUrl: undefined, mayNotFetch: true };
    expect(cameraShows(ruledOut, NOW)).toEqual({ as: 'link', url: PAGE });
    expect(cameraMark(ruledOut)).toBe('link');
    expect(cameraShows({ ...ruledOut, saidOff: {}, lastSeenAt: NOW - HOUR }, NOW)).toEqual({
      as: 'off',
      lastSeenAt: NOW - HOUR,
    });
  });
});

describe('a page that must not be linked', () => {
  const warned = { kind: 'link', waterBodyId: 'w', pageUrl: 'https://a.com', noLink: 'x' } as const;
  it('is never offered, and a dark camera there is still listed', () => {
    expect(cameraShows(warned, NOW)).toEqual({ as: 'hidden' });
    expect(cameraShows({ ...warned, saidOff: {}, lastSeenAt: NOW - 1 }, NOW)).toEqual({
      as: 'off',
      lastSeenAt: NOW - 1,
    });
    expect(cameraLink(warned)).toBeNull();
  });
  it('and a camera we may only link to never plays', () => {
    expect(
      cameraStanding({
        kind: 'still',
        waterBodyId: 'w',
        pageUrl: 'https://a.com',
        permission: { basis: 'link_only' },
      }),
    ).toBe('link');
  });
});
