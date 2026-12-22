import { describe, expect, it } from 'vitest';
import { FEATURE_FLAGS, featureFlagsOff, isFeatureFlagKey } from './featureFlags';

describe('the feature flags', () => {
  it('are the three B03 keys and the watch makers’ posting switches, each off until a row says otherwise', () => {
    expect([...FEATURE_FLAGS]).toEqual([
      'latest-text-search',
      'latest-skater-filter',
      'gpx-import',
      'garmin-posts',
      'garmin-posts-invited',
    ]);
    expect(featureFlagsOff()).toEqual({
      'latest-text-search': false,
      'latest-skater-filter': false,
      'gpx-import': false,
      'garmin-posts': false,
      'garmin-posts-invited': false,
    });
  });

  it('recognize only a registered key', () => {
    expect(isFeatureFlagKey('gpx-import')).toBe(true);
    expect(isFeatureFlagKey('phone-layout')).toBe(false);
    expect(isFeatureFlagKey('')).toBe(false);
  });
});
