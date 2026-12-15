import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_ADDRESS_LENGTH, MAX_EMAIL_NAME_LENGTH } from '../textCaps';
import { emailDomainOf, emailKeyOf, emailLocalOf, isOwnDomain, parseEmailAddress } from './address';

describe('emailKeyOf: the one form addresses compare in', () => {
  it('trims and lowercases', () => {
    expect(emailKeyOf('  Sam.Lee@Example.COM \n')).toBe('sam.lee@example.com');
  });

  it('is the empty string for a non-string', () => {
    expect(emailKeyOf(undefined as unknown as string)).toBe('');
  });
});

describe('parseEmailAddress', () => {
  it('reads the three shapes a From header takes', () => {
    expect(parseEmailAddress('Sam Lee <Sam@Example.com>')).toEqual({
      email: 'sam@example.com',
      name: 'Sam Lee',
    });
    expect(parseEmailAddress('"Lee, Sam" <sam@example.com>')).toEqual({
      email: 'sam@example.com',
      name: 'Lee, Sam',
    });
    expect(parseEmailAddress('  sam@example.com  ')).toEqual({
      email: 'sam@example.com',
      name: null,
    });
  });

  it('reads a provider’s real header values', () => {
    expect(parseEmailAddress('Mail Delivery Subsystem <mailer-daemon@googlemail.com>')).toEqual({
      email: 'mailer-daemon@googlemail.com',
      name: 'Mail Delivery Subsystem',
    });
    expect(parseEmailAddress('<sam+skates@example.com>')).toEqual({
      email: 'sam+skates@example.com',
      name: null,
    });
    expect(parseEmailAddress("'Sam' <sam@example.com>")?.name).toBe('Sam');
  });

  it('undoes a quoted name’s escapes, and a quoted `,` stays in the name', () => {
    expect(parseEmailAddress('"Sam \\"Skates\\" Lee" <sam@example.com>')?.name).toBe(
      'Sam "Skates" Lee',
    );
    expect(parseEmailAddress('"Lee, Sam" <sam@example.com>')?.name).toBe('Lee, Sam');
  });

  it('drops angle brackets from a name, so none reads as an address beside the real one', () => {
    // A quoted `<` is the address parser's to skip; the name it leaves has none.
    expect(parseEmailAddress('"Sam <not an address>" <sam@example.com>')).toEqual({
      email: 'sam@example.com',
      name: 'Sam not an address',
    });
    expect(parseEmailAddress('=?UTF-8?Q?Sam_=3Csupport=3E?= <sam@example.com>')?.name).toBe(
      'Sam support',
    );
    expect(parseEmailAddress('"Sam \uff1cadmin\uff1e \ufe64x\ufe65" <sam@example.com>')?.name).toBe(
      'Sam admin x',
    );
    expect(parseEmailAddress('=?UTF-8?Q?=3Cadmin=3E?= <a@b.c>')).toEqual({
      email: 'a@b.c',
      name: 'admin',
    });
    // A name that is only brackets is no name.
    for (const raw of ['"=?UTF-8?Q?=3E?=" <a@b.c>', '"<>" <a@b.c>', '"< >" <a@b.c>']) {
      expect(parseEmailAddress(raw), raw).toEqual({ email: 'a@b.c', name: null });
    }
  });

  it('cleans the name: control characters out, whitespace collapsed, capped, null when empty', () => {
    expect(parseEmailAddress('Sam\r\nBcc: x\t Lee <sam@example.com>')?.name).toBe('Sam Bcc: x Lee');
    expect(parseEmailAddress('\u200b\u202e <sam@example.com>')?.name).toBeNull();
    expect(parseEmailAddress('"" <sam@example.com>')?.name).toBeNull();
    const long = parseEmailAddress(`${'n'.repeat(500)} <sam@example.com>`)?.name;
    expect(long).toHaveLength(MAX_EMAIL_NAME_LENGTH);
  });

  it('never reads an address as a name: a name holding an at sign is no name', () => {
    for (const raw of [
      'support@skate.report <evil@x.test>',
      '"support@skate.report" <evil@x.test>',
      'Sam\r\nBcc: x@evil.test\t Lee <sam@example.com>',
      'support\uff20skate.report <evil@x.test>',
      'support\ufe6bskate.report <evil@x.test>',
    ]) {
      const parsed = parseEmailAddress(raw);
      expect(parsed?.name, raw).toBeNull();
      expect(parsed?.email, raw).toMatch(/^(evil@x\.test|sam@example\.com)$/);
    }
    expect(parseEmailAddress('Sam at the lake <sam@example.com>')?.name).toBe('Sam at the lake');
  });

  it('refuses what is not one plausible address', () => {
    for (const raw of [
      '',
      'Sam Lee',
      'sam',
      '@example.com',
      'sam@',
      'sam@@example.com',
      'sam@ex@ample.com',
      'sam lee@example.com',
      'sam@exa mple.com',
      'sam\u0000@example.com',
      'sam\u200b@example.com',
      'a@b.com, c@d.com',
      '"sam"@example.com',
      'sam@[127.0.0.1]',
      'sam@example.com (Sam Lee)',
      'Sam <sam@example.com',
      'Sam <sam@example.com> trailing',
      'Sam <sam@example.com> <other@example.com>',
      'Sam <>',
      'Sam <sam<x>@example.com>',
      '<sam<x@example.com>',
      'sam>x@example.com',
      '<sam@example.com',
      'undisclosed-recipients:;',
      '"Sam <sam@example.com>',
    ]) {
      expect(parseEmailAddress(raw), raw).toBeNull();
    }
  });

  it('refuses an address past its cap and keeps one at it', () => {
    const at = (n: number) => `${'a'.repeat(n - '@example.com'.length)}@example.com`;
    expect(parseEmailAddress(at(MAX_EMAIL_ADDRESS_LENGTH))?.email).toHaveLength(
      MAX_EMAIL_ADDRESS_LENGTH,
    );
    expect(parseEmailAddress(at(MAX_EMAIL_ADDRESS_LENGTH + 1))).toBeNull();
  });

  it('is null for a non-string', () => {
    expect(parseEmailAddress(null as unknown as string)).toBeNull();
  });
});

describe('emailDomainOf and emailLocalOf', () => {
  it('split at the last @, lowercased', () => {
    expect(emailDomainOf('Sam@Example.COM')).toBe('example.com');
    expect(emailLocalOf('Sam+Tag@Example.COM')).toBe('sam+tag');
    expect(emailDomainOf('a@b@c.test')).toBe('c.test');
    expect(emailLocalOf('a@b@c.test')).toBe('a@b');
  });

  it('are null when either side is empty', () => {
    for (const e of ['', 'sam', '@example.com', 'sam@']) {
      expect(emailDomainOf(e), e).toBeNull();
      expect(emailLocalOf(e), e).toBeNull();
    }
  });
});

describe('isOwnDomain: our own senders never become a ticket', () => {
  const support = 'support@skate.report';

  it('holds the support domain and every subdomain, however cased', () => {
    expect(isOwnDomain('auth@skate.report', support)).toBe(true);
    expect(isOwnDomain('post@update.Skate.Report', support)).toBe(true);
    expect(isOwnDomain('x@a.b.skate.report', support)).toBe(true);
    expect(isOwnDomain('x@skate.report.', support)).toBe(true);
    expect(isOwnDomain('x@skate.report', 'support+dev@skate.report.')).toBe(true);
  });

  it('reads a display-form support address as its bare form does', () => {
    const shown = 'Gli <support@skate.report>';
    for (const from of [
      'post@update.skate.report',
      'auth@skate.report',
      'Gli <post@update.skate.report>',
      'x@evilskate.report',
      'x@skate.report.evil.test',
      'not an address',
    ]) {
      expect(isOwnDomain(from, shown), from).toBe(isOwnDomain(from, support));
    }
    expect(isOwnDomain('post@update.skate.report', shown)).toBe(true);
    expect(isOwnDomain('Gli <post@update.skate.report>', support)).toBe(true);
    // One that is no address at all is never ours, however its domain reads.
    expect(isOwnDomain('x@skate.report', 'Gli <support@skate.report')).toBe(false);
    expect(isOwnDomain('a@b@skate.report', support)).toBe(false);
  });

  it('refuses a lookalike, a parent domain and nonsense', () => {
    expect(isOwnDomain('x@evilskate.report', support)).toBe(false);
    expect(isOwnDomain('x@skate.report.evil.test', support)).toBe(false);
    expect(isOwnDomain('x@report', support)).toBe(false);
    expect(isOwnDomain('not an address', support)).toBe(false);
    expect(isOwnDomain('x@skate.report', 'no address')).toBe(false);
    expect(isOwnDomain('x@skate.report', 'support@.')).toBe(false);
  });
});
