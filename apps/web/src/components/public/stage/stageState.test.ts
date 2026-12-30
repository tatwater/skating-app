import { describe, expect, it } from 'vitest';

import { OPEN_PATHS } from '@/lib/authZone';

import { LAND_PRELOADS, landPreloads } from './stageLand';
import { onStage, READING_TITLES, readingTitle, stageStateAt } from './stageState';

const READING = ['/privacy', '/terms', '/support', '/delete-account', '/about'];
const STAGE = ['/', '/sign-in', '/sign-up', ...READING];

describe('where the camera stands', () => {
  it.each<[string, string | null]>([
    ['/', 'home'],
    ['/sign-in', 'auth'],
    ['/sign-up', 'auth'],
    ...READING.map((path): [string, string] => [path, 'reading']),
    ['/privacy/', 'reading'],
    ['/water/abc', null],
    ['/signed-out', null],
    ['/privacy/more', null],
    ['', null],
  ])('%s → %s', (path, state) => {
    expect(stageStateAt(path)).toBe(state);
  });

  it('has a title for every reading page and no other', () => {
    expect(Object.keys(READING_TITLES).sort()).toEqual([...READING].sort());
    expect(readingTitle('/delete-account')).toEqual(['Delete your', 'account']);
    expect(readingTitle('/')).toBeNull();
    expect(readingTitle('/sign-in')).toBeNull();
  });
});

describe('whose stage it is', () => {
  it('a visitor’s, on every page it has and no other', () => {
    for (const path of STAGE) expect(onStage('auth', path), path).toBe(true);
    for (const path of ['/latest', '/water/abc', '/admin', '/onboarding'])
      expect(onStage('auth', path), path).toBe(false);
  });

  it('anyone’s on an open page, wherever they are on the way in', () => {
    for (const route of ['loading', 'signInFailed', 'account', 'questions', 'app'] as const)
      for (const path of OPEN_PATHS) expect(onStage(route, path), `${route} ${path}`).toBe(true);
  });

  it('never someone signed in’s, on a page the app draws itself', () => {
    for (const path of ['/', '/about', '/sign-in', '/sign-up'])
      for (const route of ['loading', 'app', 'account', 'terms', 'questions', 'welcome'] as const)
        expect(onStage(route, path), `${route} ${path}`).toBe(false);
  });

  it('the terms are the reading once through, and the Terms step before', () => {
    expect(onStage('app', '/terms')).toBe(true);
    for (const route of ['terms', 'receipt', 'questions', 'loading'] as const)
      expect(onStage(route, '/terms'), route).toBe(false);
  });
});

describe('the picture’s preloads', () => {
  it('are there for a likely visitor on the stage’s pages alone', () => {
    for (const path of STAGE) expect(landPreloads(path, false), path).toBe(LAND_PRELOADS);
    expect(landPreloads('/water/abc', false)).toEqual([]);
  });

  it('are never sent to someone likely signed in, but on a page the stage draws for everyone', () => {
    for (const path of ['/', '/about', '/sign-in', '/latest'])
      expect(landPreloads(path, true), path).toEqual([]);
    for (const path of ['/privacy', '/support', '/delete-account'])
      expect(landPreloads(path, true), path).toBe(LAND_PRELOADS);
  });

  it('ask for one picture each, by layout, and never for both', () => {
    expect(LAND_PRELOADS.map((link) => link.media)).toEqual([
      '(min-width: 40rem) and (min-aspect-ratio: 1/1)',
      '(max-width: 39.99rem), (max-aspect-ratio: 999/1000)',
    ]);
  });
});
