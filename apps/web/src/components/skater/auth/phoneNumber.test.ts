import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { looksLikePhone, maskedPhone, parsePhoneNumber, phoneTail } from './phoneNumber';

const NANP = /^\+1[2-9]\d{2}[2-9]\d{6}$/;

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
      '555-0100',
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

  it('refuses a service code as an area code or an exchange', () => {
    for (const code of ['211', '311', '411', '511', '611', '711', '811', '911']) {
      expect(parsePhoneNumber(`(${code}) 555-0123`), code).toBeNull();
      expect(parsePhoneNumber(`(612) ${code}-0123`), code).toBeNull();
    }
    expect(parsePhoneNumber('(612) 912-0123')).toBe('+16129120123');
  });

  // A number as someone might type it: digits, with the punctuation people put around them.
  const digit = fc.constantFrom(...'0123456789');
  const tenDigits = fc.array(digit, { minLength: 10, maxLength: 10 }).map((d) => d.join(''));
  const separator = fc.constantFrom('', ' ', '-', '.', '–', ' - ');
  const typedForm = fc
    .tuple(
      tenDigits,
      fc.constantFrom('', '1', '1 ', '+1', '+1 '),
      separator,
      separator,
      fc.boolean(),
    )
    .map(([d, prefix, a, b, brackets]) => {
      const area = brackets ? `(${d.slice(0, 3)})` : d.slice(0, 3);
      return { digits: d, typed: `${prefix}${area}${a}${d.slice(3, 6)}${b}${d.slice(6)}` };
    });

  it('only ever returns +1 and ten digits in the plan’s shape, the digits it was given', () => {
    fc.assert(
      fc.property(typedForm, ({ digits, typed }) => {
        const parsed = parsePhoneNumber(typed);
        if (parsed === null) return;
        expect(parsed).toMatch(NANP);
        expect(parsed).toBe(`+1${digits}`);
      }),
    );
  });

  it('reads every way of typing one number as the same number', () => {
    fc.assert(
      fc.property(
        typedForm,
        separator,
        separator,
        fc.constantFrom('', '+1 ', '1-'),
        ({ digits, typed }, a, b, prefix) => {
          const other = `${prefix}${digits.slice(0, 3)}${a}${digits.slice(3, 6)}${b}${digits.slice(6)}`;
          expect(parsePhoneNumber(other)).toBe(parsePhoneNumber(typed));
        },
      ),
    );
  });

  it('accepts every number in the plan’s shape, however it is typed', () => {
    const valid = fc
      .tuple(
        fc.constantFrom(...'23456789'),
        digit,
        digit,
        fc.constantFrom(...'23456789'),
        digit,
        digit,
        fc.array(digit, { minLength: 4, maxLength: 4 }),
      )
      .filter(([, a2, a3, , e2, e3]) => `${a2}${a3}` !== '11' && `${e2}${e3}` !== '11')
      .map((p) => p.flat().join(''));
    fc.assert(
      fc.property(valid, separator, (d, s) => {
        expect(parsePhoneNumber(`${d.slice(0, 3)}${s}${d.slice(3, 6)}${s}${d.slice(6)}`)).toBe(
          `+1${d}`,
        );
      }),
    );
  });
});

describe('looksLikePhone', () => {
  it('tells a number being typed from an email', () => {
    expect(looksLikePhone('612')).toBe(true);
    expect(looksLikePhone('(612) 55')).toBe(true);
    expect(looksLikePhone('+1 612')).toBe(true);
    expect(looksLikePhone('+44 20 7946 0958')).toBe(true);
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
