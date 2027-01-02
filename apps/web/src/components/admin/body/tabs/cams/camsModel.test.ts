import { CAMERA_TROUBLES } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { CAM_NOW } from '../../../cams/camFixtures';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import { dayMonthYear } from '../../../shell/timeWords';
import { BEACH, DOWN, HIDDEN, LIVE, MASCOMA_CAMS } from './camsFixtures';
import { camLit, camsMapScene, flagWords, litCam, seesWords, troubleWords } from './camsModel';

const DATA = { cams: [...MASCOMA_CAMS], servedAt: CAM_NOW };

describe('what skaters see of it', () => {
  it('is said for each kind', () => {
    expect([BEACH, LIVE, DOWN, HIDDEN].map((c) => seesWords(c, CAM_NOW))).toEqual([
      'A picture, changed 12 minutes ago',
      'Live video',
      'A link to the owner’s page',
      'Nothing',
    ]);
    expect(seesWords({ shows: { as: 'off', lastSeenAt: null } }, CAM_NOW)).toBe('Off');
    expect(
      seesWords({ shows: { as: 'off', lastSeenAt: null, newUntil: CAM_NOW + 1 } }, CAM_NOW),
    ).toBe('That it’s just been added');
  });

  it('ages on an open page', () => {
    expect(seesWords(BEACH, CAM_NOW + 4 * 86_400_000)).toBe('Off, last seen 4 days ago');
  });
});

describe('on the map', () => {
  it('marks each that has a pin, and draws the view of the open one alone', () => {
    const ids = (lit: string | null) => camsMapScene(DATA, lit).items.map((i) => i.id);
    expect(ids(null)).toEqual([camLit(BEACH._id), camLit(LIVE._id)]);
    expect(ids(camLit(LIVE._id))).toEqual([
      camLit(BEACH._id),
      `camera-view:${LIVE._id}`,
      camLit(LIVE._id),
    ]);
  });

  it('lights nothing that isn’t there', () => {
    expect(camsMapScene(DATA, camLit(DOWN._id)).lit).toBeNull();
    expect(camsMapScene({ cams: undefined, servedAt: 0 }, 'camera:x')).toEqual({
      items: [],
      lit: null,
    });
    expect(litCam({ cams: FAILED_READ, servedAt: 0 }, 'camera:x')).toBeNull();
    expect(litCam(undefined, null)).toBeNull();
    expect(litCam(DATA, camLit(DOWN._id))).toBe(DOWN);
  });
});

it('says each trouble in its own words, with the day it began', () => {
  const said = CAMERA_TROUBLES.map((trouble) => troubleWords({ trouble, startedAt: CAM_NOW }));
  expect(new Set(said).size).toBe(CAMERA_TROUBLES.length);
  for (const words of said) expect(words.endsWith(`, since ${dayMonthYear(CAM_NOW)}`)).toBe(true);
  expect(flagWords(1)).toBe('1 open flag from skaters');
});
