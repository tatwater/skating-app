import { describe, expect, it } from 'vitest';
import { THREAD_TOKEN_LENGTH } from '../textCaps';
import { inboundRoute, isThreadToken, mintThreadToken, replyAddressFor } from './routing';

const PROD = 'support@skate.report';
const DEV = 'support+dev@skate.report';

/** 16 bytes counting up from `from`. */
function bytes(from = 0): Uint8Array {
  return Uint8Array.from({ length: 16 }, (_, i) => (from + i) & 0xff);
}

describe('mintThreadToken', () => {
  it('is 26 lowercase base-32 characters', () => {
    const token = mintThreadToken(bytes());
    expect(token).toHaveLength(THREAD_TOKEN_LENGTH);
    expect(token).toMatch(/^[a-z2-7]{26}$/);
  });

  it('matches RFC 4648’s encoding, lowercased and unpadded', () => {
    // RFC 4648 §10's "foobar" vector, padded out to 16 bytes with zeros: MZXW6YTBOI then zeros.
    const foobar = new Uint8Array(16);
    foobar.set([0x66, 0x6f, 0x6f, 0x62, 0x61, 0x72]);
    expect(mintThreadToken(foobar)).toBe('mzxw6ytboiaaaaaaaaaaaaaaaa');
    expect(mintThreadToken(new Uint8Array(16))).toBe('a'.repeat(26));
    expect(mintThreadToken(new Uint8Array(16).fill(0xff))).toBe(`${'7'.repeat(25)}4`);
  });

  it('throws on any other byte count — the one throw', () => {
    expect(() => mintThreadToken(new Uint8Array(15))).toThrow(/exactly 16 bytes/);
    expect(() => mintThreadToken(new Uint8Array(17))).toThrow(/exactly 16 bytes/);
    expect(() => mintThreadToken(undefined as unknown as Uint8Array)).toThrow(/exactly 16 bytes/);
  });
});

describe('isThreadToken', () => {
  it('holds a minted token', () => {
    expect(isThreadToken(mintThreadToken(bytes(7)))).toBe(true);
  });

  it('refuses the wrong length, case, alphabet, or spare bits', () => {
    const token = mintThreadToken(bytes(7));
    expect(isThreadToken(token.slice(1))).toBe(false);
    expect(isThreadToken(`${token}a`)).toBe(false);
    expect(isThreadToken(token.toUpperCase())).toBe(false);
    expect(isThreadToken(`1${token.slice(1)}`)).toBe(false);
    expect(isThreadToken(`${token.slice(0, -1)}b`)).toBe(false);
    expect(isThreadToken('')).toBe(false);
    expect(isThreadToken(42 as unknown as string)).toBe(false);
  });
});

describe('replyAddressFor', () => {
  const token = mintThreadToken(bytes(3));

  it('tags production’s bare address and rides dev’s tag', () => {
    expect(replyAddressFor(PROD, token)).toBe(`support+t-${token}@skate.report`);
    expect(replyAddressFor(DEV, token)).toBe(`support+dev-t-${token}@skate.report`);
  });

  it('lowercases, and reads a header-form support address', () => {
    expect(replyAddressFor('Gli Support <Support@Skate.Report>', token)).toBe(
      `support+t-${token}@skate.report`,
    );
  });

  it('uses an unparseable address as typed, so it routes nowhere', () => {
    expect(replyAddressFor(' Not An Address ', token)).toBe(`not an address+t-${token}`);
    expect(replyAddressFor('a b@c', token)).toBe(`a b+t-${token}@c`);
  });
});

describe('inboundRoute: a deployment acts on its own address exactly (D431)', () => {
  const token = mintThreadToken(bytes(9));

  it('takes production’s bare address and its tokens', () => {
    expect(inboundRoute([PROD], PROD)).toEqual({ kind: 'support', token: null, strayTag: false });
    expect(inboundRoute([`support+t-${token}@skate.report`], PROD)).toEqual({
      kind: 'support',
      token,
      strayTag: false,
    });
  });

  it('takes dev’s tagged address and its tokens', () => {
    expect(inboundRoute([DEV], DEV)).toEqual({ kind: 'support', token: null, strayTag: false });
    expect(inboundRoute([`support+dev-t-${token}@skate.report`], DEV)).toEqual({
      kind: 'support',
      token,
      strayTag: false,
    });
  });

  it('keeps production out of dev’s mail', () => {
    for (const r of [
      DEV,
      `support+dev-t-${token}@skate.report`,
      'support+dev-t-junk@skate.report',
    ]) {
      expect(inboundRoute([r], PROD), r).toEqual({ kind: 'ignore' });
    }
  });

  it('keeps dev out of production’s mail', () => {
    for (const r of [PROD, `support+t-${token}@skate.report`, 'support+t-junk@skate.report']) {
      expect(inboundRoute([r], DEV), r).toEqual({ kind: 'ignore' });
    }
  });

  it('ignores every other address at the domain, and the same address elsewhere', () => {
    for (const r of [
      'support+hello@skate.report',
      'post@skate.report',
      'supportx@skate.report',
      'support@skate.report.evil.test',
      'support@evil.test',
      `support+t-${token}@evil.test`,
      'not an address',
    ]) {
      expect(inboundRoute([r], PROD), r).toEqual({ kind: 'ignore' });
    }
  });

  it('compares however the address is cased, in header form or a list', () => {
    expect(inboundRoute(['Gli Support <SUPPORT@Skate.Report>'], PROD).kind).toBe('support');
    expect(inboundRoute([`SUPPORT+T-${token.toUpperCase()}@SKATE.REPORT`], PROD)).toEqual({
      kind: 'support',
      token,
      strayTag: false,
    });
    expect(
      inboundRoute([`"Lee, Sam" <sam@example.com>, Gli <support+t-${token}@skate.report>`], PROD),
    ).toEqual({ kind: 'support', token, strayTag: false });
  });

  it('sends a mangled reply address to staff as a new ticket', () => {
    for (const r of [
      'support+t-@skate.report',
      'support+t-short@skate.report',
      `support+t-${token}x@skate.report`,
      `support+t-${token.slice(0, -1)}b@skate.report`,
    ]) {
      expect(inboundRoute([r], PROD), r).toEqual({ kind: 'support', token: null, strayTag: true });
    }
    expect(inboundRoute(['support+dev-t-nope@skate.report'], DEV)).toEqual({
      kind: 'support',
      token: null,
      strayTag: true,
    });
  });

  it('lets a well-formed token win over a bare match and a stray, the first token over a later one', () => {
    const other = mintThreadToken(bytes(200));
    expect(
      inboundRoute([PROD, 'support+t-junk@skate.report', `support+t-${token}@skate.report`], PROD),
    ).toEqual({ kind: 'support', token, strayTag: false });
    expect(
      inboundRoute([`support+t-${other}@skate.report`, `support+t-${token}@skate.report`], PROD),
    ).toEqual({ kind: 'support', token: other, strayTag: false });
    expect(inboundRoute([PROD, 'support+t-junk@skate.report'], PROD)).toEqual({
      kind: 'support',
      token: null,
      strayTag: true,
    });
  });

  it('reads cc and received_for as well as to: any recipient counts', () => {
    expect(inboundRoute(['someone@example.com', 'other@example.com', PROD], PROD).kind).toBe(
      'support',
    );
  });

  it('ignores everything for a support address that does not parse or whose tag is a token grammar’s', () => {
    for (const bad of [
      'not an address',
      'support+t@skate.report',
      'support+t-x@skate.report',
      'support+dev-t@skate.report',
      'support+a+t@skate.report',
    ]) {
      expect(inboundRoute([bad], bad), bad).toEqual({ kind: 'ignore' });
    }
  });

  it('never throws on junk', () => {
    expect(inboundRoute(null as unknown as string[], PROD)).toEqual({ kind: 'ignore' });
    expect(inboundRoute([null, 7, PROD] as unknown as string[], PROD).kind).toBe('support');
    expect(inboundRoute(['"unterminated, support@skate.report'], PROD)).toEqual({ kind: 'ignore' });
    expect(inboundRoute(['"a\\"b" <support@skate.report>'], PROD).kind).toBe('support');
    expect(inboundRoute([], PROD)).toEqual({ kind: 'ignore' });
  });
});
