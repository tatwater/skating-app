import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isReturnPath,
  RETURN_PATH_MAX_AGE_MS,
  rememberReturnPath,
  takeReturnPath,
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
    ['home', '/'],
    ['home with a search', '/?post=new'],
    ['sign in', '/sign-in'],
    ['sign up, mid-flow', '/sign-up/verify'],
    ['the Account step', '/onboarding'],
    ['the terms', '/terms'],
    ['the questions', '/know-before-you-go'],
    ['the welcome', '/welcome'],
  ])('refuses %s', (_, path) => expect(isReturnPath(path)).toBe(false));

  it('keeps a page whose name merely starts like a way-in path', () => {
    expect(isReturnPath('/termsheet')).toBe(true);
    expect(isReturnPath('/welcome-back')).toBe(true);
  });
});

describe('remember and take', () => {
  it('gives the page back once, then forgets it', () => {
    rememberReturnPath('/report/r1', T);
    expect(takeReturnPath(T + 1000)).toBe('/report/r1');
    expect(takeReturnPath(T + 2000)).toBeNull();
  });

  it('never remembers a page that isn’t one', () => {
    rememberReturnPath('//evil.example', T);
    expect(takeReturnPath(T)).toBeNull();
  });

  it('forgets a page after half an hour', () => {
    rememberReturnPath('/report/r1', T);
    expect(takeReturnPath(T + RETURN_PATH_MAX_AGE_MS + 1)).toBeNull();
    rememberReturnPath('/report/r1', T);
    expect(takeReturnPath(T + RETURN_PATH_MAX_AGE_MS)).toBe('/report/r1');
  });

  it('refuses a stamp from the future', () => {
    rememberReturnPath('/report/r1', T + 60_000);
    expect(takeReturnPath(T)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['the wrong shape', JSON.stringify({ path: 5, at: T })],
    ['another site written in by hand', JSON.stringify({ path: '//evil.example', at: T })],
  ])('reads %s as nothing', (_, raw) => {
    sessionStorage.setItem('gli-return-to', raw);
    expect(takeReturnPath(T)).toBeNull();
  });

  it('carries on without storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => rememberReturnPath('/report/r1', T)).not.toThrow();
    spy.mockRestore();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(takeReturnPath(T)).toBeNull();
    get.mockRestore();
  });
});
