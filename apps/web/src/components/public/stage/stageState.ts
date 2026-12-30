import type { EntryRoute } from '@skating/core';

import { OPEN_PATHS } from '@/lib/authZone';

import { ABOUT, DELETE_ACCOUNT, PRIVACY_PAGE, SUPPORT, TERMS_PAGE } from '../publicWords';

/**
 * **Where the camera stands, by address** (`plans/features/signed-out-pages.md` §2): on the lake for
 * the home page and the way in, moved across the land for a reading page. The one thing the stage is
 * driven by.
 */
export type StageState = 'home' | 'auth' | 'reading';

const STATES: Readonly<Record<string, StageState>> = {
  '/': 'home',
  '/sign-in': 'auth',
  '/sign-up': 'auth',
  '/privacy': 'reading',
  '/terms': 'reading',
  '/support': 'reading',
  '/delete-account': 'reading',
  '/about': 'reading',
};

/** A reading page's title, by line: each its own on the wide layout, one run of words on a phone. */
export const READING_TITLES: Readonly<Record<string, readonly string[]>> = {
  '/privacy': PRIVACY_PAGE.titleLines,
  '/terms': TERMS_PAGE.titleLines,
  '/support': [SUPPORT.title],
  '/delete-account': DELETE_ACCOUNT.titleLines,
  '/about': ABOUT.titleLines,
};

/** An address without the slash someone may have typed after it. */
const plain = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

/** The stage's state at an address, or `null` for a page that has nothing to do with it. */
export function stageStateAt(path: string): StageState | null {
  return STATES[plain(path)] ?? null;
}

export function readingTitle(path: string): readonly string[] | null {
  return READING_TITLES[plain(path)] ?? null;
}

/**
 * Whether the page at `path` is the stage's, for someone whose way in stands at `route`.
 *
 * - **A visitor**: every page the stage has.
 * - **The open pages** (`OPEN_PATHS`): anyone at all, while the session loads and after.
 * - **`/terms`** is also the reading for someone through; on the way in it's the Terms step, which
 *   isn't the stage's.
 * - Everything else, `/about` signed in included, is the app's own.
 */
export function onStage(route: EntryRoute, path: string): boolean {
  if (stageStateAt(path) === null) return false;
  if (route === 'auth' || OPEN_PATHS.has(plain(path))) return true;
  return route === 'app' && plain(path) === '/terms';
}
