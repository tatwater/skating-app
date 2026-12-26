import { describe, expect, it } from 'vitest';
import { goingToLine, goingToOf } from './goingTo';

describe('goingToOf', () => {
  it.each([
    ['/report/r1', 'report'],
    ['/water/abc?tab=hazards#map', 'lake'],
    ['/hazard/h1', 'hazard'],
    ['/bounty/b1', 'bounty'],
    ['/latest', 'page'],
    // The address alone decides: no lake is called this, and the line must not know.
    ['/water/no-such-lake', 'lake'],
    ['/reporting', 'page'],
    ['/admin/people', 'page'],
  ] as const)('%s is a %s', (path, kind) => expect(goingToOf(path)).toBe(kind));
});

describe('goingToLine', () => {
  it('says what signing in opens, and what a new account does', () => {
    expect(goingToLine('sign-in', 'report')).toBe(
      'Sign in or create an account to see this report.',
    );
    expect(goingToLine('sign-up', 'lake')).toBe('Create an account to see this lake.');
  });
});
