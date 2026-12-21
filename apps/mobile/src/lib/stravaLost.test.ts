import { STRAVA_AUTHORIZATION_LOST } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { stravaLostNotice } from './stravaLost';

describe('stravaLostNotice', () => {
  it('says Strava let go of Gli when the push answer does', () => {
    expect(stravaLostNotice({ reason: 'not_connected', error: STRAVA_AUTHORIZATION_LOST })).toBe(
      STRAVA_AUTHORIZATION_LOST,
    );
  });

  it('is quiet for a person who never connected, and for any other answer', () => {
    expect(
      stravaLostNotice({ reason: 'not_connected', error: 'Strava is not connected' }),
    ).toBeNull();
    expect(
      stravaLostNotice({ reason: 'upload_failed', error: STRAVA_AUTHORIZATION_LOST }),
    ).toBeNull();
    expect(stravaLostNotice({})).toBeNull();
  });
});
