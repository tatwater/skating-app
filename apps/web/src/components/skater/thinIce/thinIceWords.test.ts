import { describe, expect, it } from 'vitest';

import { thinIceMark } from './thinIceWords';

describe('thinIceMark', () => {
  it('says what was found, and is nothing at all with no warning', () => {
    expect(thinIceMark({ underTwo: true, throughout: true, found: '1.5″' })).toBe('Thin ice: 1.5″');
    expect(thinIceMark(null)).toBeNull();
    expect(thinIceMark(undefined)).toBeNull();
  });
});
