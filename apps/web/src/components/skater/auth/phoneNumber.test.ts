import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { looksLikePhone, maskedPhone, parsePhoneNumber, phoneTail } from './phoneNumber';

describe('parsePhoneNumber', () => {
  it('reads a US or Canadian number however it is typed', () => {
    for (const typed of [
      '6125550123',
      '612-555-0123',
      '(612) 555-0123',
      '612.555.0123',
      ' 612 555 0123 ',
      '1 612 555 0123',
      '16125550123',
      '+1 (612) 555-0123',
      '+16125550123',
      '612–555–0123',
    ]) {
      expect(parsePhoneNumber(typed), typed).toBe('+16125550123');
    }
    expect(parsePhoneNumber('(416) 555-0199')).toBe('+14165550199');
  });

  it('refuses anything that is not a ten-digit +1 number', () => {
    for (const typed of [
      '',
      '555-0123',
      '612555012',
      '61255501234',
      '26125550123',
      '+44 20 7946 0958',
      '+2 612 555 0123',
      '(012) 555-0123',
      '(112) 555-0123',
      '(612) 055-0123',
      '(612) 155-0123',
      '612-555-012a',
      'kate@example.org',
    ]) {
      expect(parsePhoneNumber(typed), typed).toBeNull();
    }
  });

  it('only ever returns E.164 with the digits it was given', () => {
    fc.assert(
      fc.property(fc.string(), (typed) => {
        const parsed = parsePhoneNumber(typed);
        if (parsed === null) return;
        expect(parsed).toMatch(/^\+1[2-9]\d{2}[2-9]\d{6}$/);
        expect(typed.replace(/\D/g, '').endsWith(parsed.slice(2))).toBe(true);
      }),
    );
  });
});

describe('looksLikePhone', () => {
  it('tells a number being typed from an email', () => {
    expect(looksLikePhone('612')).toBe(true);
    expect(looksLikePhone('(612) 55')).toBe(true);
    expect(looksLikePhone('+1 612')).toBe(true);
    expect(looksLikePhone('61')).toBe(false);
    expect(looksLikePhone('kate')).toBe(false);
    expect(looksLikePhone('612@example.org')).toBe(false);
    expect(looksLikePhone('')).toBe(false);
  });
});

describe('the number, masked', () => {
  it('shows the last four digits and nothing else', () => {
    expect(phoneTail('+16125550123')).toBe('0123');
    expect(maskedPhone('+16125550123')).toBe('(•••) •••-0123');
    expect(maskedPhone('+16125550123')).not.toMatch(/612|555/);
  });
});
