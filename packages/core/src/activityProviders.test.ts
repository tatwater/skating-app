import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_BOUND_TRACK_PROVIDERS,
  ACTIVITY_PROVIDERS,
  isAccountBoundTrackProvider,
} from './activityProviders';

describe('the providers whose tracks go with the account (D482)', () => {
  it('names Garmin, and only providers the schema knows', () => {
    expect(ACCOUNT_BOUND_TRACK_PROVIDERS).toEqual(['garmin']);
    for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
      expect(ACTIVITY_PROVIDERS).toContain(provider);
    }
  });

  it('answers yes for each named provider and no for every other', () => {
    for (const provider of ACTIVITY_PROVIDERS) {
      expect(isAccountBoundTrackProvider(provider)).toBe(
        (ACCOUNT_BOUND_TRACK_PROVIDERS as readonly string[]).includes(provider),
      );
    }
    // Our own recordings and imports keep D62's rule.
    expect(isAccountBoundTrackProvider('native')).toBe(false);
    expect(isAccountBoundTrackProvider('gpx')).toBe(false);
  });

  it('answers no for a provider it has never heard of', () => {
    expect(isAccountBoundTrackProvider('')).toBe(false);
    expect(isAccountBoundTrackProvider('Garmin')).toBe(false);
    expect(isAccountBoundTrackProvider('wahoo')).toBe(false);
  });
});
