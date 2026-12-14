import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { inboundRoute, isThreadToken, mintThreadToken, replyAddressFor } from './routing';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** The test's own decoder: a token back to its 16 bytes. */
function decode(token: string): number[] {
  let buffer = 0;
  let bits = 0;
  const out: number[] = [];
  for (const c of token) {
    buffer = (buffer << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

const bytes16 = fc.uint8Array({ minLength: 16, maxLength: 16 });
const token = bytes16.map(mintThreadToken);

/** A tag's characters: letters, digits, the separators, and `t` often, to hunt collisions. */
const tagChars = fc.constantFrom(...'tttdevab1-+_.');
const tag = fc.string({ unit: tagChars, minLength: 1, maxLength: 8 });

/** A tag no piece of which is `t` — the rule every support address is held to. */
const clearTag = tag.filter((t) => !t.split(/[+-]/).includes('t'));

const base = fc.constantFrom('support', 'help', 'a', 'sup.port');
const host = fc.constantFrom('skate.report', 'example.com');

/** A support address: bare, or tagged with a clear tag. */
const supportAddress = fc
  .tuple(base, fc.option(clearTag, { nil: undefined }), host)
  .map(([b, t, h]) => (t === undefined ? `${b}@${h}` : `${b}+${t}@${h}`));

/** `s` with each letter's case flipped at random. */
const mixedCase = (s: string) =>
  fc
    .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((flips) => [...s].map((c, i) => (flips[i] ? c.toUpperCase() : c)).join(''));

describe('the token', () => {
  it('is 26 canonical characters, and decodes back to its 16 bytes', () => {
    fc.assert(
      fc.property(bytes16, (b) => {
        const t = mintThreadToken(b);
        expect(isThreadToken(t)).toBe(true);
        expect(decode(t)).toEqual([...b]);
      }),
      { numRuns: 3_000 },
    );
  });

  it('isThreadToken never throws, and holds only what a mint could make', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 40, size: 'max' }), (s) => {
        if (!isThreadToken(s)) return;
        expect(mintThreadToken(Uint8Array.from(decode(s)))).toBe(s);
      }),
      { numRuns: 3_000 },
    );
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom(...ALPHABET), minLength: 26, maxLength: 26 }),
        (s) => {
          if (isThreadToken(s)) expect(mintThreadToken(Uint8Array.from(decode(s)))).toBe(s);
        },
      ),
      { numRuns: 3_000 },
    );
  });
});

describe('inboundRoute: a reply address comes home', () => {
  it('routes every reply address to its token, however it is cased', () => {
    fc.assert(
      fc.property(supportAddress, token, (address, t) => {
        const reply = replyAddressFor(address, t);
        expect(inboundRoute([reply], address)).toEqual({
          kind: 'support',
          token: t,
          strayTag: false,
        });
        expect(inboundRoute([address], address)).toEqual({
          kind: 'support',
          token: null,
          strayTag: false,
        });
      }),
      { numRuns: 3_000 },
    );
  });

  it('is case-insensitive', () => {
    fc.assert(
      fc.property(
        supportAddress.chain((a) => fc.tuple(fc.constant(a), mixedCase(a), token)),
        ([address, cased, t]) => {
          const reply = replyAddressFor(address, t);
          expect(inboundRoute([cased], address)).toEqual(inboundRoute([address], address));
          expect(inboundRoute([reply.toUpperCase()], address)).toEqual(
            inboundRoute([reply], address),
          );
          expect(inboundRoute([reply], cased)).toEqual(inboundRoute([reply], address));
        },
      ),
      { numRuns: 2_000 },
    );
  });
});

describe('inboundRoute: two deployments on one domain never read each other’s mail', () => {
  it('neither’s bare address nor reply addresses route to the other', () => {
    const pair = fc
      .tuple(supportAddress, supportAddress)
      .filter(([a, b]) => a.toLowerCase() !== b.toLowerCase());
    fc.assert(
      fc.property(pair, token, ([a, b], t) => {
        for (const [mine, theirs] of [
          [a, b],
          [b, a],
        ] as const) {
          expect(inboundRoute([theirs], mine), `${theirs} → ${mine}`).toEqual({ kind: 'ignore' });
          expect(inboundRoute([replyAddressFor(theirs, t)], mine)).toEqual({ kind: 'ignore' });
        }
      }),
      { numRuns: 10_000 },
    );
  });

  it('holds for production and dev exactly', () => {
    fc.assert(
      fc.property(token, (t) => {
        const prod = 'support@skate.report';
        const dev = 'support+dev@skate.report';
        expect(inboundRoute([dev, replyAddressFor(dev, t)], prod)).toEqual({ kind: 'ignore' });
        expect(inboundRoute([prod, replyAddressFor(prod, t)], dev)).toEqual({ kind: 'ignore' });
      }),
    );
  });

  it('a token never routes from another domain or another local part', () => {
    fc.assert(
      fc.property(
        supportAddress,
        token,
        fc.constantFrom('evil.test', 'skate.report.evil.test'),
        (a, t, other) => {
          const reply = replyAddressFor(a, t);
          const elsewhere = reply.replace(/@.*$/, `@${other}`);
          expect(inboundRoute([elsewhere], a)).toEqual({ kind: 'ignore' });
          expect(inboundRoute([`x${reply}`], a)).toEqual({ kind: 'ignore' });
        },
      ),
      { numRuns: 2_000 },
    );
  });
});

describe('inboundRoute never throws', () => {
  it('on arbitrary recipients and support addresses', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: 'binary', maxLength: 80, size: 'max' }), { maxLength: 6 }),
        fc.string({ unit: 'binary', maxLength: 80, size: 'max' }),
        (recipients, address) => {
          const route = inboundRoute(recipients, address);
          expect(['ignore', 'support']).toContain(route.kind);
          if (route.kind === 'support' && route.token !== null) {
            expect(isThreadToken(route.token)).toBe(true);
            expect(route.strayTag).toBe(false);
          }
        },
      ),
      { numRuns: 3_000 },
    );
  });

  it('on header-shaped junk around a real address', () => {
    const soup = fc.string({ unit: fc.constantFrom(...'<>"\\@ ,+-t'), maxLength: 30 });
    fc.assert(
      fc.property(soup, soup, token, (before, after, t) => {
        const reply = replyAddressFor('support@skate.report', t);
        const route = inboundRoute([`${before}${reply}${after}`], 'support@skate.report');
        if (route.kind === 'support' && route.token !== null) expect(route.token).toBe(t);
      }),
      { numRuns: 3_000 },
    );
  });
});
