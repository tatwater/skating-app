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
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/still names the water body/);
  });

  it('says what becomes of a photo near it, and that one they placed stays', () => {
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(
      /near the put-in you picked, or near either end of that path/,
    );
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/doesn't show other people where it was/);
    expect(SHOW_PUT_IN_EXPLAINER).toMatch(/unless you put it on the map yourself/);
  });

  it('says it is remembered only where it is: posting a new report, not changing one', () => {
    expect(showPutInExplainer(false)).toContain(SHOW_PUT_IN_REMEMBERED);
    expect(showPutInExplainer(true)).not.toContain('Remembered');
  });
});
