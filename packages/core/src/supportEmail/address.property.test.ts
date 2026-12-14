import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_ADDRESS_LENGTH, MAX_EMAIL_NAME_LENGTH } from '../textCaps';
import { emailDomainOf, emailKeyOf, emailLocalOf, isOwnDomain, parseEmailAddress } from './address';

/** Any string, lone surrogates and controls included. */
const anyString = fc.string({ unit: 'binary', maxLength: 400, size: 'max' });

/** Everything that must never sit inside an address or a name a parse returns. */
const CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;

const atom = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.+-_'),
  minLength: 1,
  maxLength: 30,
});
const label = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'),
  minLength: 1,
  maxLength: 15,
});
const domain = fc.array(label, { minLength: 1, maxLength: 4 }).map((ls) => ls.join('.'));
const address = fc.tuple(atom, domain).map(([l, d]) => `${l}@${d}`);

describe('parseEmailAddress, for any input', () => {
  it('never throws, and anything it returns is one clean, capped address and name', () => {
    fc.assert(
      fc.property(anyString, (raw) => {
        const parsed = parseEmailAddress(raw);
        if (parsed === null) return;
        const { email, name } = parsed;
        expect(email).toBe(emailKeyOf(email));
        expect(email.length).toBeLessThanOrEqual(MAX_EMAIL_ADDRESS_LENGTH);
        expect(email.split('@')).toHaveLength(2);
        expect(email).not.toMatch(/[\s<>]/u);
        expect(email).not.toMatch(CONTROL);
        if (name !== null) {
          expect(name.length).toBeGreaterThan(0);
          expect(name.length).toBeLessThanOrEqual(MAX_EMAIL_NAME_LENGTH);
          expect(name).not.toMatch(CONTROL);
          expect(name).toBe(name.trim());
        }
      }),
      { numRuns: 3_000 },
    );
  });

  it('never throws on header-shaped junk', () => {
    const soup = fc.string({ unit: fc.constantFrom(...'<>"\\@ ,a\r\n\u0000'), maxLength: 60 });
    fc.assert(
      fc.property(soup, (raw) => {
        parseEmailAddress(raw);
      }),
      { numRuns: 3_000 },
    );
  });
});

describe('parseEmailAddress reads what a mail program writes', () => {
  it('a bare address, or one behind any name, comes back lowercased', () => {
    fc.assert(
      fc.property(address, anyString, (addr, name) => {
        expect(parseEmailAddress(addr)?.email).toBe(addr.toLowerCase());
        const quoted = `"${name.replace(/["\\]/g, '\\$&')}" <${addr}>`;
        expect(parseEmailAddress(quoted)?.email).toBe(addr.toLowerCase());
      }),
      { numRuns: 2_000 },
    );
  });
});

describe('the address helpers, for any input', () => {
  it('emailKeyOf is idempotent; the split helpers never throw and agree with each other', () => {
    fc.assert(
      fc.property(anyString, (s) => {
        expect(emailKeyOf(emailKeyOf(s))).toBe(emailKeyOf(s));
        const local = emailLocalOf(s);
        const dom = emailDomainOf(s);
        expect(local === null).toBe(dom === null);
        if (local !== null) expect(`${local}@${dom}`).toBe(emailKeyOf(s));
      }),
      { numRuns: 3_000 },
    );
  });

  it('isOwnDomain holds every subdomain of ours and nothing else', () => {
    fc.assert(
      fc.property(atom, domain, domain, (local, ours, theirs) => {
        const support = `support@${ours}`;
        const own = ours.toLowerCase();
        const t = theirs.toLowerCase();
        expect(isOwnDomain(`${local}@${theirs}.${ours}`, support)).toBe(true);
        expect(isOwnDomain(`${local}@${ours.toUpperCase()}`, support)).toBe(true);
        expect(isOwnDomain(`${local}@${theirs}`, support)).toBe(t === own || t.endsWith(`.${own}`));
        expect(isOwnDomain(`${local}@${theirs}${ours}`, support)).toBe(
          `${t}${own}` === own || `${t}${own}`.endsWith(`.${own}`),
        );
      }),
      { numRuns: 2_000 },
    );
  });

  it('isOwnDomain never throws', () => {
    fc.assert(
      fc.property(anyString, anyString, (a, b) => {
        expect(typeof isOwnDomain(a, b)).toBe('boolean');
      }),
    );
  });
});

describe('parseEmailAddress stays linear on hostile input', () => {
  it('a megabyte of quotes, brackets and backslashes', () => {
    const started = performance.now();
    for (const s of [
      '"'.repeat(1_000_000),
      '<'.repeat(1_000_000),
      '\\"'.repeat(500_000),
      `${'a'.repeat(1_000_000)}@b`,
    ]) {
      expect(parseEmailAddress(s)).toBeNull();
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
