import { describe, expect, it } from 'vitest';

import { scaleWords } from './InstrumentDock';

describe('the scale’s words', () => {
  it('are feet to five hundred, then miles', () => {
    expect(scaleWords(6.096)).toBe('20 ft');
    expect(scaleWords(152.4)).toBe('500 ft');
    expect(scaleWords(160.9344)).toBe('0.1 mi');
    expect(scaleWords(804.672)).toBe('0.5 mi');
    expect(scaleWords(1609.344)).toBe('1 mi');
  });
});
