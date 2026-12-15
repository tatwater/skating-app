import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMAIL_REF_PATTERN, mintRefCode, normalizeRefCode, refCodeOf } from './emailRef';

describe('the REF', () => {
  it('formats four bytes as two groups of four hex digits', () => {
    expect(refCodeOf([0x4c, 0x1d, 0x90, 0xae])).toBe('4C1D-90AE');
    expect(refCodeOf([0, 1, 2, 3])).toBe('0001-0203');
  });

  it('refuses fewer than four bytes', () => {
    expect(() => refCodeOf([1, 2, 3])).toThrow();
  });

  it('always mints the stored form', () => {
    for (let i = 0; i < 50; i++) expect(mintRefCode()).toMatch(EMAIL_REF_PATTERN);
  });

  it('reads back every code it makes, however it was typed', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 4, maxLength: 4 }), (bytes) => {
        const ref = refCodeOf(bytes);
        expect(ref).toMatch(EMAIL_REF_PATTERN);
        expect(normalizeRefCode(ref)).toBe(ref);
        expect(normalizeRefCode(ref.toLowerCase())).toBe(ref);
        expect(normalizeRefCode(ref.replace('-', ''))).toBe(ref);
        expect(normalizeRefCode(`REF ${ref}`)).toBe(ref);
        expect(normalizeRefCode(`  ref: ${ref.replace('-', ' ')} `)).toBe(ref);
      }),
    );
  });

  it('says null to anything that cannot be one', () => {
    for (const bad of [
      '',
      'REF',
      '4C1D-90A',
      '4C1D-90AEE',
      'ZZZZ-ZZZZ',
      '4C1D_90AE',
      'not a ref',
    ]) {
      expect(normalizeRefCode(bad)).toBeNull();
    }
  });
});
