import { describe, expect, it } from 'vitest';
import { ACCOUNT_BOUND_TRACK_PROVIDERS, ACTIVITY_PROVIDERS } from './activityProviders';
import { FEATURE_FLAGS } from './featureFlags';
import {
  cleanDeviceModel,
  creditModel,
  DEVICE_MODEL_MAX,
  deviceCredit,
  isWatchMaker,
  joinBrands,
  tracksCreditLine,
  WATCH_MAKERS,
  WATCH_WORDS,
  watchBrandOf,
} from './watchMakers';

describe('WATCH_MAKERS', () => {
  it('has an entry for every account-bound provider, and names flags that exist', () => {
    expect(Object.keys(WATCH_MAKERS).sort()).toEqual([...ACCOUNT_BOUND_TRACK_PROVIDERS].sort());
    for (const maker of Object.values(WATCH_MAKERS)) {
      expect(FEATURE_FLAGS).toContain(maker.postingFlag);
      expect(FEATURE_FLAGS).toContain(maker.invitedPostingFlag);
      expect(maker.postingFlag).not.toBe(maker.invitedPostingFlag);
    }
  });

  it('knows a maker from every other provider, and from strings off the wire', () => {
    expect(isWatchMaker('garmin')).toBe(true);
    for (const p of ACTIVITY_PROVIDERS) if (p !== 'garmin') expect(isWatchMaker(p)).toBe(false);
    expect(isWatchMaker('toString')).toBe(false);
    expect(isWatchMaker('')).toBe(false);
  });
});

describe('deviceCredit', () => {
  it('puts the brand before the model, once', () => {
    expect(deviceCredit('garmin', 'fēnix 8')).toBe('Garmin fēnix 8');
    expect(deviceCredit('garmin', 'Garmin Forerunner 965')).toBe('Garmin Forerunner 965');
    expect(deviceCredit('garmin', 'garmin venu 3')).toBe('garmin venu 3');
    // A model whose name only starts with the brand's letters still gets the brand.
    expect(deviceCredit('garmin', 'Garminator')).toBe('Garmin Garminator');
    // A model that is the brand alone is credited once.
    expect(deviceCredit('garmin', 'Garmin')).toBe('Garmin');
    expect(deviceCredit('garmin', ' garmin ')).toBe('garmin');
  });

  it('carries no invisible text: direction overrides and zero-width characters go', () => {
    expect(deviceCredit('garmin', 'fēnix\u202e 8')).toBe('Garmin fēnix 8');
    expect(deviceCredit('garmin', '\u200bfēnix\u200d8\ufeff')).toBe('Garmin fēnix 8');
    expect(deviceCredit('garmin', '\u200b\u2066')).toBe('Garmin');
  });

  it('is the brand alone without a usable model, and nothing for a non-maker', () => {
    expect(deviceCredit('garmin')).toBe('Garmin');
    expect(deviceCredit('garmin', '   ')).toBe('Garmin');
    expect(deviceCredit('native', 'fēnix 8')).toBeNull();
    expect(deviceCredit('strava')).toBeNull();
  });
});

describe('cleanDeviceModel', () => {
  it('trims, folds whitespace and control characters, and caps the length', () => {
    expect(cleanDeviceModel('  fēnix\t8\n')).toBe('fēnix 8');
    expect(cleanDeviceModel('a\u0000b')).toBe('a b');
    expect(cleanDeviceModel(undefined)).toBeUndefined();
    expect(cleanDeviceModel('\u0007')).toBeUndefined();
    const long = cleanDeviceModel('x'.repeat(200));
    expect(long).toHaveLength(DEVICE_MODEL_MAX);
  });

  it('cuts by character, never inside a surrogate pair', () => {
    const model = `${'a'.repeat(DEVICE_MODEL_MAX - 1)}😀😀`;
    expect(cleanDeviceModel(model)).toBe(`${'a'.repeat(DEVICE_MODEL_MAX - 1)}😀`);
  });
});

describe('WATCH_WORDS', () => {
  it('names the brand it is given and reads as plain words', () => {
    expect(WATCH_WORDS.notInvited('Garmin')).toMatch(/^Garmin isn’t open/);
    expect(WATCH_WORDS.postingClosed('Garmin')).toContain('Garmin skates');
    expect(WATCH_WORDS.historyInvited('Ada', 'Garmin')).toBe('Invited Ada to connect Garmin');
    expect(WATCH_WORDS.exportWithdrawn('Garmin')).toBe(
      'Your invitation to connect Garmin was withdrawn',
    );
  });

  it('reads the brand from an audit row’s metadata, or a generic word', () => {
    expect(watchBrandOf('garmin')).toBe('Garmin');
    expect(watchBrandOf('strava')).toBe('a watch');
    expect(watchBrandOf(undefined)).toBe('a watch');
  });
});

describe('the same name, whichever way it was typed', () => {
  it('stores a combining mark as the one letter, so both spellings credit alike', () => {
    const composed = 'f\u0113nix 8';
    const combining = 'fe\u0304nix 8';
    expect(combining).not.toBe(composed);
    expect(cleanDeviceModel(combining)).toBe(composed);
    expect(deviceCredit('garmin', combining)).toBe(deviceCredit('garmin', composed));
    expect(creditModel('garmin', combining)).toBe(composed);
  });
});

describe('creditModel', () => {
  it('is the model alone, without the brand the mark already shows', () => {
    expect(creditModel('garmin', 'fēnix 8')).toBe('fēnix 8');
    expect(creditModel('garmin', 'Garmin fēnix 8')).toBe('fēnix 8');
    expect(creditModel('garmin', 'GARMIN Forerunner 965')).toBe('Forerunner 965');
    expect(creditModel('garmin', 'Garminfoo')).toBe('Garminfoo');
  });

  it('is nothing when only the brand, nothing, or no maker is left', () => {
    expect(creditModel('garmin', 'Garmin')).toBeUndefined();
    expect(creditModel('garmin', ' garmin ')).toBeUndefined();
    expect(creditModel('garmin', undefined)).toBeUndefined();
    expect(creditModel('garmin', '\u200b')).toBeUndefined();
    expect(creditModel('gli', 'fēnix 8')).toBeUndefined();
  });
});

describe('tracksCreditLine', () => {
  it('names each maker once, never a model, and nothing without one', () => {
    expect(tracksCreditLine([])).toBeNull();
    expect(tracksCreditLine(['gli', 'gpx'])).toBeNull();
    expect(tracksCreditLine(['garmin'])).toBe('Some tracks recorded on Garmin devices');
    expect(tracksCreditLine(['garmin', 'gli', 'garmin'])).toBe(
      'Some tracks recorded on Garmin devices',
    );
  });

  it('joins two makers with "and" and three or more with a serial comma', () => {
    expect(joinBrands(['Garmin'])).toBe('Garmin');
    expect(joinBrands(['Garmin', 'Polar'])).toBe('Garmin and Polar');
    expect(joinBrands(['Apple', 'Garmin', 'Polar'])).toBe('Apple, Garmin, and Polar');
  });
});
