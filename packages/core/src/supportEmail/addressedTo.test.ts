import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cutUtf8 } from './cut';
import { addressedTo, recipientAddresses } from './routing';

const MEMBER = 'gli@post.skate.report';

describe('addressedTo (the archive’s routing, D452)', () => {
  it('matches the address exactly, in any recipient field form, compared lowercased', () => {
    expect(addressedTo([MEMBER], MEMBER)).toBe(true);
    expect(addressedTo(['GLI@Post.Skate.Report'], MEMBER)).toBe(true);
    expect(addressedTo(['Gli <gli@post.skate.report>'], MEMBER)).toBe(true);
    expect(addressedTo(['a@x.test, "Gli, the app" <gli@post.skate.report>'], MEMBER)).toBe(true);
    expect(addressedTo(['vtnordicskating@googlegroups.com', MEMBER], MEMBER)).toBe(true);
  });

  it('never matches a tag, another address at the domain, or another deployment’s', () => {
    expect(addressedTo(['gli+dev@post.skate.report'], MEMBER)).toBe(false);
    expect(addressedTo(['support@skate.report', 'gli@skate.report'], MEMBER)).toBe(false);
    expect(addressedTo(['xgli@post.skate.report'], MEMBER)).toBe(false);
    expect(addressedTo([MEMBER], 'gli+dev@post.skate.report')).toBe(false);
  });

  it('matches nothing for an address that doesn’t parse, or recipients that aren’t a list', () => {
    expect(addressedTo([MEMBER], '')).toBe(false);
    expect(addressedTo([MEMBER], 'not an address')).toBe(false);
    expect(addressedTo(null as unknown as string[], MEMBER)).toBe(false);
    expect(addressedTo([42 as unknown as string, 'nonsense'], MEMBER)).toBe(false);
  });

  it('never throws, whatever the recipients', () => {
    fc.assert(
      fc.property(fc.array(fc.string()), fc.string(), (recipients, address) => {
        expect(typeof addressedTo(recipients, address)).toBe('boolean');
      }),
    );
  });
});

describe('recipientAddresses', () => {
  it('reads every plausible address once, in order, up to its cap', () => {
    expect(
      recipientAddresses(['A <a@x.test>, b@x.test', 'a@x.test', 'nonsense', 'c@x.test'], 10),
    ).toEqual(['a@x.test', 'b@x.test', 'c@x.test']);
    expect(recipientAddresses(['a@x.test, b@x.test, c@x.test'], 2)).toEqual([
      'a@x.test',
      'b@x.test',
    ]);
    expect(recipientAddresses(undefined as unknown as string[], 5)).toEqual([]);
    expect(recipientAddresses([7 as unknown as string], 5)).toEqual([]);
  });
});

describe('cutUtf8', () => {
  const bytes = (s: string) => new TextEncoder().encode(s).length;

  it('keeps a string within its cap whole', () => {
    expect(cutUtf8('hello', 5)).toEqual({ text: 'hello', cut: false });
    expect(cutUtf8('é', 2)).toEqual({ text: 'é', cut: false });
  });

  it('cuts at a code point, never inside one, and says so', () => {
    expect(cutUtf8('aé', 2)).toEqual({ text: 'a', cut: true });
    expect(cutUtf8('a😀b', 4)).toEqual({ text: 'a', cut: true });
    expect(cutUtf8('a😀b', 5)).toEqual({ text: 'a😀', cut: true });
    expect(cutUtf8('€€', 5)).toEqual({ text: '€', cut: true });
  });

  it('counts a lone surrogate as the three bytes it is written as', () => {
    expect(cutUtf8('\uD800\uD800', 3)).toEqual({ text: '\uD800', cut: true });
  });

  it('takes an odd cap and a non-string calmly', () => {
    expect(cutUtf8('abc', -1)).toEqual({ text: '', cut: true });
    expect(cutUtf8('abc', Number.NaN)).toEqual({ text: '', cut: true });
    expect(cutUtf8(undefined as unknown as string, 4)).toEqual({ text: '', cut: false });
  });

  it('is the longest start within the cap, for any string', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.nat(64), (s, cap) => {
        const { text, cut } = cutUtf8(s, cap);
        expect(s.startsWith(text)).toBe(true);
        expect(bytes(text)).toBeLessThanOrEqual(cap);
        expect(cut).toBe(text.length < s.length);
        if (cut) {
          // One more code point would have been past the cap.
          const next = String.fromCodePoint(s.codePointAt(text.length) as number);
          const unit = s.charCodeAt(text.length);
          const piece = unit >= 0xd800 && unit <= 0xdfff && next.length === 1 ? '�' : next;
          expect(bytes(text) + bytes(piece)).toBeGreaterThan(cap);
        }
      }),
    );
  });
});
