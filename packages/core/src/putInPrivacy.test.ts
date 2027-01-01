import { describe, expect, it } from 'vitest';
import {
  resolveShowPutInDefault,
  SHOW_PUT_IN_EXPLAINER,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_REMEMBERED,
  SHOW_PUT_IN_SETTING_EXPLAINER,
  showPutInExplainer,
} from './putInPrivacy';

describe('resolveShowPutInDefault', () => {
  it('reads an unset profile field as shown — the same default the stored report field has', () => {
    expect(resolveShowPutInDefault(undefined)).toBe(true);
    expect(resolveShowPutInDefault(true)).toBe(true);
    expect(resolveShowPutInDefault(false)).toBe(false);
  });
});

describe('the copy', () => {
  it('never claims the report or the water body is hidden — only the spot (D13: reports are public)', () => {
    for (const text of [SHOW_PUT_IN_LABEL, SHOW_PUT_IN_EXPLAINER, SHOW_PUT_IN_SETTING_EXPLAINER]) {
      expect(text).not.toMatch(/hide (your|the) report|private report|anonymous/i);
    }
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/still names the lake/);
  });

  it('says what becomes of a photo near it, or of every one, and that a spot they pick stays', () => {
    // Each place it's measured from is named: with a lot and no launch, the launch itself isn't one.
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(
      /near the launch or lot you picked, or near either end of your path/,
    );
    // Not of one posted already, or sent by an older app: neither says who picked its spot.
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(
      /If you pick a photo's spot on the map from now on, it still shows/,
    );
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/With no launch, lot or path, that goes for every photo/);
  });

  it('says it is remembered only where it is: posting a new report, not changing one', () => {
    expect(showPutInExplainer(false)).toContain(SHOW_PUT_IN_REMEMBERED);
    expect(showPutInExplainer(true)).not.toContain('Remembered');
  });
});
