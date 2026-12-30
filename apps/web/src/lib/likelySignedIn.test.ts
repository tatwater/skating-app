import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootCookieString } from './boot';
import {
  likelySignedIn,
  maybeSignedIn,
  readLikelySignedIn,
  readMaybeSignedIn,
} from './likelySignedIn';

const cookie = (s: string) => s.split(';')[0] ?? '';

describe('likelySignedIn', () => {
  it('trusts the boot cookie’s last zone first', () => {
    expect(likelySignedIn(cookie(bootCookieString('app')))).toBe(true);
    expect(likelySignedIn(cookie(bootCookieString('auth')))).toBe(false);
    expect(likelySignedIn(`${cookie(bootCookieString('auth'))}; __client_uat=1765000000`)).toBe(
      false,
    );
  });

  it('falls back on Clerk’s sign-in time, which is 0 signed out', () => {
    expect(likelySignedIn('__client_uat=1765000000')).toBe(true);
    expect(likelySignedIn('theme=dark; __client_uat=0')).toBe(false);
    expect(likelySignedIn('x__client_uat=5')).toBe(false);
  });

  it('guesses signed out with neither', () => {
    expect(likelySignedIn('')).toBe(false);
    expect(likelySignedIn('theme=dark')).toBe(false);
  });
});

describe('maybeSignedIn', () => {
  const auth = cookie(bootCookieString('auth'));

  it('believes Clerk over a boot cookie left at the way in', () => {
    expect(maybeSignedIn(`${auth}; __client_uat=1765000000`)).toBe(true);
    expect(maybeSignedIn(`__client_uat_yF-3x_k=1765000000; ${auth}`)).toBe(true);
    expect(maybeSignedIn(`__client_uat=0; __client_uat_yF3xk=1765000000`)).toBe(true);
  });

  it('believes either one that says signed in', () => {
    expect(maybeSignedIn(`${cookie(bootCookieString('app'))}; __client_uat=0`)).toBe(true);
  });

  it('is no for a visitor', () => {
    for (const cookies of [
      '',
      auth,
      `${auth}; __client_uat=0; __client_uat_yF3xk=0`,
      'x__client_uat=5',
    ])
      expect(maybeSignedIn(cookies), cookies).toBe(false);
  });
});

describe('readLikelySignedIn', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the browser its own cookies', () => {
    vi.stubGlobal('document', { cookie: '__client_uat=1765000000' });
    expect(readLikelySignedIn()).toBe(true);
    vi.stubGlobal('document', { cookie: '' });
    expect(readLikelySignedIn()).toBe(false);
    expect(readMaybeSignedIn()).toBe(false);
    vi.stubGlobal('document', { cookie: 'gli-boot=auth; __client_uat=1765000000' });
    expect(readLikelySignedIn()).toBe(false);
    expect(readMaybeSignedIn()).toBe(true);
  });
});
