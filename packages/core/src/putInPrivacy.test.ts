import { describe, expect, it } from 'vitest';
import {
  resolveShowPutInDefault,
  SHOW_PUT_IN_EXPLAINER,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_LINE,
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

  it('says what other people won’t see, a photo near it included, and that a spot they pick stays', () => {
    // Each place a photo is measured from is named: with a lot and no launch, the launch itself isn't one.
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(
      /won't see where you got on or parked, the ends of your path, or where photos near those were taken/,
    );
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/A spot you pick yourself for a photo still shows\./);
    // "From now on" was read as hiding a spot they'd picked already.
    expect(SHOW_PUT_IN_EXPLAINER).not.toMatch(/from now on/);
    expect(SHOW_PUT_IN_OFF_LINE).toMatch(/won't see where you got on, or where photos near there/);
  });

  it('says it is remembered only where it is: posting a new report, not changing one', () => {
    expect(showPutInExplainer(false)).toContain(SHOW_PUT_IN_REMEMBERED);
    expect(showPutInExplainer(true)).not.toContain('Remembered');
  });
});
