import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimReturnPath,
  forgetReturnPath,
  isReturnPath,
  noteSigningOut,
  peekVisitorPath,
  RETURN_PATH_MAX_AGE_MS,
  rememberReturnPath,
  signOutFailed,
  takeReturnPath,
  takeSigningOut,
} from './returnPath';

const T = Date.UTC(2026, 11, 17, 12);

beforeEach(() => sessionStorage.clear());

describe('isReturnPath', () => {
  it.each(['/report/r1', '/water/abc?tab=hazards#map', '/u/ada', '/settings/data', '/about'])(
    'keeps a page on this site: %s',
    (path) => expect(isReturnPath(path)).toBe(true),
  );

  it.each([
    ['another site', '//evil.example/x'],
    ['another site, by backslash', '/\\evil.example'],
    ['a full address', 'https://evil.example/'],
    ['a relative path', 'report/r1'],
    ['a control character', '/report/r1\nSet-Cookie: x'],
    ['another site, encoded', '/%2F%2Fevil.example'],
    ['another site, by an encoded backslash', '/%5Cevil.example'],
    ['a script', 'javascript:alert(1)'],
    ['home', '/'],
    ['home with a search', '/?post=new'],
    ['sign in', '/sign-in'],
    ['sign up, mid-flow', '/sign-up/verify'],
    ['the Account step', '/onboarding'],
    ['the terms', '/terms'],
    ['the questions', '/know-before-you-go'],
    ['the welcome', '/welcome'],
    ['the way back from Google or Apple', '/sso-callback'],
    ['the way back, from the sign-up card', '/sso-callback?from=sign-up'],
  ])('refuses %s', (_, path) => expect(isReturnPath(path)).toBe(false));

  it('keeps a page whose name merely starts like a way-in path', () => {
    expect(isReturnPath('/termsheet')).toBe(true);
    expect(isReturnPath('/welcome-back')).toBe(true);
  });
});

describe('peekVisitorPath', () => {
  it('reads a visitor’s page and leaves it there', () => {
    rememberReturnPath('/report/r1', null, T);
    expect(peekVisitorPath(T + 1000)).toBe('/report/r1');
    expect(takeReturnPath(null, T + 1000)).toBe('/report/r1');
  });

  it('says nothing of a page kept for someone, one gone stale, or none', () => {
    expect(peekVisitorPath(T)).toBeNull();
    rememberReturnPath('/report/r1', 'user_kate', T, true);
    expect(peekVisitorPath(T)).toBeNull();
    rememberReturnPath('/report/r1', null, T);
    expect(peekVisitorPath(T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
    expect(peekVisitorPath(T - 1)).toBeNull();
  });

  it('is nothing where the browser refuses storage', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused');
    });
    expect(peekVisitorPath(T)).toBeNull();
    get.mockRestore();
  });
});

describe('remember and take', () => {
  it('gives the page back once, then forgets it', () => {
    rememberReturnPath('/report/r1', null, T);
    expect(takeReturnPath(null, T + 1000)).toBe('/report/r1');
    expect(takeReturnPath(null, T + 2000)).toBeNull();
  });

  it('never remembers a page that isn’t one', () => {
    rememberReturnPath('//evil.example', null, T);
    expect(takeReturnPath(null, T)).toBeNull();
  });

  it('forgets a page after half an hour', () => {
    rememberReturnPath('/report/r1', null, T);
    expect(takeReturnPath(null, T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
    rememberReturnPath('/report/r1', null, T);
    expect(takeReturnPath(null, T + RETURN_PATH_MAX_AGE_MS)).toBe('/report/r1');
  });

  it('refuses a stamp from the future', () => {
    rememberReturnPath('/report/r1', null, T + 60_000);
    expect(takeReturnPath(null, T)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['the wrong shape', JSON.stringify({ path: 5, at: T })],
    ['another site written in by hand', JSON.stringify({ path: '//evil.example', at: T })],
  ])('reads %s as nothing', (_, raw) => {
    sessionStorage.setItem('gli-return-to', raw);
    expect(takeReturnPath(null, T)).toBeNull();
  });

  it('carries on without storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => rememberReturnPath('/report/r1', null, T)).not.toThrow();
    spy.mockRestore();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(takeReturnPath(null, T)).toBeNull();
    get.mockRestore();
  });

  it('gives a signed-out visitor’s page to whoever signs in', () => {
    rememberReturnPath('/report/r1', null, T);
    expect(takeReturnPath('user_b', T)).toBe('/report/r1');
  });

  it('gives a skater’s page back to them alone, and forgets it when someone else reads', () => {
    rememberReturnPath('/report/r1', 'user_a', T);
    expect(takeReturnPath('user_b', T)).toBeNull();
    expect(takeReturnPath('user_a', T)).toBeNull();
    rememberReturnPath('/report/r1', 'user_a', T);
    expect(takeReturnPath('user_a', T)).toBe('/report/r1');
  });

  it('forgets on request', () => {
    rememberReturnPath('/report/r1', 'user_a', T);
    forgetReturnPath();
    expect(takeReturnPath('user_a', T)).toBeNull();
    expect(() => forgetReturnPath()).not.toThrow();
  });
});

describe('a session that ran out', () => {
  it('keeps its page for its owner with no clock, and for no one else', () => {
    rememberReturnPath('/admin/inbox?q=ice#t1', 'user_a', T, true);
    expect(takeReturnPath('user_a', T + 3 * 24 * 60 * 60_000)).toBe('/admin/inbox?q=ice#t1');
    rememberReturnPath('/admin/inbox', 'user_a', T, true);
    expect(takeReturnPath('user_b', T)).toBeNull();
    expect(takeReturnPath('user_a', T)).toBeNull();
  });

  it('never keeps a visitor’s page without a clock', () => {
    rememberReturnPath('/report/r1', null, T, true);
    expect(takeReturnPath(null, T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
  });

  it('reads a hand-written mark without an owner as a visitor’s page, clock and all', () => {
    sessionStorage.setItem(
      'gli-return-to',
      JSON.stringify({ path: '/report/r1', at: T, owner: null, ended: true }),
    );
    expect(takeReturnPath('user_a', T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
  });
});

describe('claimReturnPath', () => {
  it('makes a visitor’s page the signer’s, and starts its half hour again', () => {
    rememberReturnPath('/report/r1', null, T);
    claimReturnPath('user_a', T + RETURN_PATH_MAX_AGE_MS - 1);
    const later = T + 2 * RETURN_PATH_MAX_AGE_MS - 2;
    expect(takeReturnPath('user_b', later)).toBeNull();
    rememberReturnPath('/report/r1', null, T);
    claimReturnPath('user_a', T + RETURN_PATH_MAX_AGE_MS - 1);
    expect(takeReturnPath('user_a', later)).toBe('/report/r1');
  });

  it('leaves someone else’s page, a stale one, a future one and nothing alone', () => {
    rememberReturnPath('/report/r1', 'user_a', T);
    claimReturnPath('user_b', T);
    expect(takeReturnPath('user_a', T)).toBe('/report/r1');
    rememberReturnPath('/report/r1', null, T);
    claimReturnPath('user_a', T + RETURN_PATH_MAX_AGE_MS + 1);
    expect(takeReturnPath('user_a', T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
    rememberReturnPath('/report/r1', null, T + 60_000);
    claimReturnPath('user_a', T);
    expect(takeReturnPath('user_b', T + 60_000)).toBe('/report/r1');
    expect(() => claimReturnPath('user_a', T)).not.toThrow();
  });

  it('carries on without storage', () => {
    rememberReturnPath('/report/r1', null, T);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() => claimReturnPath('user_a', T)).not.toThrow();
    get.mockRestore();
    const gone = vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() => claimReturnPath('user_a', T)).not.toThrow();
    gone.mockRestore();
  });
});

describe('a Sign out pressed in this tab', () => {
  it('forgets the page, and is answered once', () => {
    rememberReturnPath('/report/r1', 'user_a', T);
    noteSigningOut();
    expect(takeReturnPath('user_a', T)).toBeNull();
    expect(takeSigningOut()).toBe(true);
    expect(takeSigningOut()).toBe(false);
  });

  it('is undone when Clerk signs no one out', () => {
    noteSigningOut();
    signOutFailed();
    expect(takeSigningOut()).toBe(false);
  });
});
