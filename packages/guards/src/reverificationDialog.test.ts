/**
 * **Clerk's stock "confirm it's you" never shows on the web** (D490). Clerk opens its own dialog
 * when a guarded change meets a session that hasn't confirmed lately, from three places: its
 * `useReverification` hook without a handler of ours, its prebuilt account screens, and its internal
 * opener. The web answers every one with our dialog (`skater/auth/reverification.tsx`), and this
 * fails the day a change brings one of them back:
 *
 * - **Clerk's hook is imported once**, by our wrapper. Every other file takes the wrapper's.
 * - **A file that makes a change Clerk guards uses the wrapper.** The calls are Clerk's for a way
 *   in, a second factor, a password or a session (`GUARDED_CALLS`); a file that makes one without
 *   importing our `useReverification` fails. A file-level check: it can't see a guarded call made
 *   outside the hook in a file that also uses it, and a passkey's or an address's `delete` or
 *   `destroy` is too common a name to read (each lives beside a `create…` here today).
 * - **None of Clerk's prebuilt account screens, nor its openers**, which carry the stock dialog.
 * - **The provider is mounted** in the app's providers, so the wrapper always has a dialog.
 *
 * Read off disk across the web app, so it lives here (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { uncommented } from './sourceScan';

const REPO = resolve(__dirname, '../../..');
const WEB_SRC = resolve(REPO, 'apps/web/src');
const WRAPPER = 'apps/web/src/components/skater/auth/reverification.tsx';

/** Every non-test, non-story source under the web app's `src`. */
function webSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return webSources(p);
    if (!/\.(ts|tsx)$/.test(e.name)) return [];
    if (/\.(test|stories)\.(ts|tsx)$/.test(e.name) || e.name === 'routeTree.gen.ts') return [];
    return [p];
  });
}

const FILES = webSources(WEB_SRC).map((p) => ({
  path: relative(REPO, p),
  code: uncommented(readFileSync(p, 'utf8')),
}));

/** Clerk's calls that its server refuses from a session past its reverification window. */
const GUARDED_CALLS = [
  'createPasskey',
  'createEmailAddress',
  'createPhoneNumber',
  'createExternalAccount',
  'createTOTP',
  'verifyTOTP',
  'disableTOTP',
  'createBackupCode',
  'updatePassword',
  'removePassword',
  'revoke',
  'prepareVerification',
  'attemptVerification',
  'setReservedForSecondFactor',
  'makeDefaultSecondFactor',
] as const;

const GUARDED = new RegExp(`\\.(${GUARDED_CALLS.join('|')})\\s*\\(`);

/** An import of `useReverification` from one of Clerk's packages. */
const CLERK_HOOK = /import\s*\{[^}]*\buseReverification\b[^}]*\}\s*from\s*'@clerk\/[^']+'/;

/** An import of our wrapper's `useReverification`. */
const OUR_HOOK = /import\s*\{[^}]*\buseReverification\b[^}]*\}\s*from\s*'[^']*\/reverification'/;

/** Clerk's prebuilt screens that hold its account settings, and so its stock dialog. */
const STOCK_SCREENS = /\b(UserProfile|UserButton|OrganizationProfile|OrganizationSwitcher)\b/;
const STOCK_OPENERS = /\b(__internal_openReverification|openUserProfile|openOrganizationProfile)\b/;

describe('Clerk’s stock “confirm it’s you” never shows on the web', () => {
  it('reads the web app’s sources', () => {
    expect(FILES.length).toBeGreaterThan(100);
    expect(FILES.some((f) => f.path === WRAPPER)).toBe(true);
  });

  it('imports Clerk’s useReverification only in our wrapper', () => {
    const importers = FILES.filter((f) => CLERK_HOOK.test(f.code)).map((f) => f.path);
    expect(importers).toEqual([WRAPPER]);
  });

  it('makes every change Clerk guards through our wrapper', () => {
    const unguarded = FILES.filter(
      (f) => f.path !== WRAPPER && GUARDED.test(f.code) && !OUR_HOOK.test(f.code),
    ).map((f) => `${f.path}: ${GUARDED.exec(f.code)?.[1]}`);
    expect(unguarded).toEqual([]);
  });

  it('finds the guarded calls it is looking for (the check isn’t vacuous)', () => {
    const guarded = FILES.filter((f) => GUARDED.test(f.code)).map((f) => f.path);
    expect(guarded).toEqual(
      expect.arrayContaining([
        'apps/web/src/components/skater/settings/usePasskeys.ts',
        'apps/web/src/components/skater/settings/useOtherSessions.ts',
        'apps/web/src/components/skater/settings/usePhoneNumber.ts',
        'apps/web/src/components/skater/settings/useSignInLinks.ts',
        'apps/web/src/components/skater/settings/GroupReplies.tsx',
      ]),
    );
  });

  it('draws none of Clerk’s prebuilt account screens and calls none of its openers', () => {
    const clerkImports = FILES.flatMap((f) =>
      [...f.code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@clerk\/[^']+'/g)]
        .filter((m) => STOCK_SCREENS.test(m[1] as string))
        .map(() => f.path),
    );
    expect(clerkImports).toEqual([]);
    expect(FILES.filter((f) => STOCK_OPENERS.test(f.code)).map((f) => f.path)).toEqual([]);
  });

  it('mounts our dialog’s provider in the app’s providers', () => {
    const providers = FILES.find((f) => f.path === 'apps/web/src/components/AppProviders.tsx');
    expect(providers?.code).toMatch(/<ReverificationProvider>/);
  });
});

describe('the guard’s patterns', () => {
  it('see an import of Clerk’s hook, ours, and a guarded call, and not their names in prose', () => {
    expect(CLERK_HOOK.test("import { useClerk, useReverification } from '@clerk/react';")).toBe(
      true,
    );
    expect(CLERK_HOOK.test("import { useReverification } from '../auth/reverification';")).toBe(
      false,
    );
    expect(OUR_HOOK.test("import { useReverification } from '../auth/reverification';")).toBe(true);
    expect(GUARDED.test('await user.createPasskey();')).toBe(true);
    expect(GUARDED.test('session.revoke ()')).toBe(true);
    expect(GUARDED.test(uncommented('// user.createPasskey() is guarded'))).toBe(false);
    expect(STOCK_OPENERS.test('clerk.__internal_openReverification({})')).toBe(true);
  });
});
