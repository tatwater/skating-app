import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_BOUND_PUSH_REFUSALS,
  ACCOUNT_BOUND_TRACK_PROVIDERS,
  ACTIVITY_PROVIDERS,
  accountBoundPushRefusal,
  isAccountBoundTrackProvider,
} from './activityProviders';

describe('the providers whose tracks go with the account (D485)', () => {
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

describe('a skate kept from Strava (D485)', () => {
  it("tells a Garmin skater their watch's skates aren't sent, and where to send them", () => {
    expect(accountBoundPushRefusal('garmin')).toBe(
      "Skates from your Garmin watch aren't sent to Strava. Garmin Connect can do that for you.",
    );
    expect(accountBoundPushRefusal('native')).toBeNull();
    expect(accountBoundPushRefusal('gpx')).toBeNull();
  });

  it('has words for every provider in the set', () => {
    for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
      expect(ACCOUNT_BOUND_PUSH_REFUSALS[provider].length).toBeGreaterThan(0);
    }
  });

  it('refuses exactly the providers whose tracks go with the account, for any string', () => {
    const provider = fc.oneof(
      fc.constantFrom(...ACTIVITY_PROVIDERS),
      fc.string(),
      // Strings that look like a provider without being one: a case or a space off.
      fc.constantFrom(...ACTIVITY_PROVIDERS).map((p) => p.toUpperCase()),
      fc.constantFrom(...ACTIVITY_PROVIDERS).map((p) => ` ${p}`),
    );
    fc.assert(
      fc.property(provider, (p) => {
        expect(accountBoundPushRefusal(p) !== null).toBe(isAccountBoundTrackProvider(p));
      }),
    );
  });
});
