import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootCookieString } from './boot';
import { likelySignedIn, readLikelySignedIn } from './likelySignedIn';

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

describe('readLikelySignedIn', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the browser its own cookies', () => {
    vi.stubGlobal('document', { cookie: '__client_uat=1765000000' });
    expect(readLikelySignedIn()).toBe(true);
    vi.stubGlobal('document', { cookie: '' });
    expect(readLikelySignedIn()).toBe(false);
  });
});
