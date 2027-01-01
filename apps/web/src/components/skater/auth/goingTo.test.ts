import { describe, expect, it } from 'vitest';
import { goingToLine, goingToOf, reportIdOf } from './goingTo';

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
    expect(goingToLine('sign-in', { kind: 'report' })).toBe(
      'Sign in or create an account to see this report.',
    );
    expect(goingToLine('sign-up', { kind: 'lake' })).toBe('Create an account to see this lake.');
  });

  it('names a report’s lake', () => {
    const to = { kind: 'report', lake: 'Joe’s Pond' } as const;
    expect(goingToLine('sign-in', to)).toBe(
      'Sign in or create an account to see this report about Joe’s Pond.',
    );
    expect(goingToLine('sign-up', to)).toBe(
      'Create an account to see this report about Joe’s Pond.',
    );
  });
});

describe('reportIdOf', () => {
  it.each([
    ['/report/r1', 'r1'],
    ['/report/r1?comment=c1#thread', 'r1'],
    ['/report/r1/', 'r1'],
    ['/report/', null],
    ['/water/w1', null],
  ])('%s', (path, id) => expect(reportIdOf(path)).toBe(id));
});
