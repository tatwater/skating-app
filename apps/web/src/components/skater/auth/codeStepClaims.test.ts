import { readFileSync } from 'node:fs';
import { ACCOUNT_CLAIM } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { FAILURE_COPY } from './authFlow';

/**
 * **Nothing a code step shows says whether an account exists or a code went out** (D475): with
 * Clerk's Strict protection on, an address or number with no account (or one already taken) reaches
 * every code step, so every line one can show, its refusals included, is held to `ACCOUNT_CLAIM`.
 * The lines are read off the files themselves, every string literal a person could read, so a line
 * added later is held too. The code steps' own sentences live in core (`codeStepWords`), tested there.
 */
const FILES = [
  './authFlow.ts',
  './CodeFlow.tsx',
  './SignInFlow.tsx',
  './SignUpFlow.tsx',
  './MethodButtons.tsx',
  '../settings/ChangeEmail.tsx',
  '../settings/useChangeEmail.ts',
  '../settings/PhoneSection.tsx',
  '../settings/usePhoneNumber.ts',
  '../settings/GroupReplies.tsx',
  '../settings/signInLinks.ts',
  '../settings/useSignInLinks.ts',
  '../settings/SignInWithSection.tsx',
];

/**
 * The lines allowed to state an account fact, each for its reason. Only Clerk's Bulk level can bring
 * the first five about (they are not expected under Strict, and the walk in §8.1 will show it); the
 * next two follow a right code, which has proved the address or number is the person's own; the
 * last two are said only on the way back from Google or Apple, after the person has signed in to
 * that provider account on its own page (Settings' *Sign in with*, D477).
 */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  [FAILURE_COPY.unknown_email, 'Bulk: form_identifier_not_found on sign-in'],
  [FAILURE_COPY.unknown_phone, 'Bulk: form_identifier_not_found on a texted sign-in'],
  [FAILURE_COPY.email_taken, 'Bulk: form_identifier_exists on sign-up'],
  ['That address is already on another Gli account.', 'Bulk: form_identifier_exists in Settings'],
  ['That number is already on another Gli account.', 'Bulk: form_identifier_exists in Settings'],
  [FAILURE_COPY.not_on_account, 'after a right code'],
  [
    'That code is right, but the number isn’t on a Gli account. Sign in with your email, then add it in Settings.',
    'after a right code',
  ],
  [
    'That X account is already linked to another Gli account, so we didn’t connect it.',
    'after the trip: the person signed in to that provider account',
  ],
  [
    'That X account’s email is already on another Gli account, so we didn’t connect it.',
    'after the trip: the provider vouched for the address the person signed in with',
  ],
]);

/** Every quoted literal a person could read: a capital first, a space in it; `${…}` as one word. */
function linesOf(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
    const text = (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, 'X');
    if (/^[A-Z]/.test(text) && text.includes(' ')) found.push(text);
  }
  // JSX text between tags, as a person reads it.
  for (const m of source.matchAll(/[>}]\s*([A-Z][^<>{}]* [^<>{}]*?)\s*(?=[<{])/g)) {
    found.push((m[1] ?? '').replace(/\s+/g, ' ').trim());
  }
  return found;
}

describe('every line a code step can show (D475)', () => {
  const lines = FILES.flatMap((file) =>
    linesOf(readFileSync(new URL(file, import.meta.url), 'utf8')).map((line) => ({ file, line })),
  );

  it('reads enough lines to mean something', () => {
    expect(lines.length).toBeGreaterThan(60);
  });

  it('says nothing about whether an account exists or a code went out, but for the lines allowed', () => {
    const claims = lines.filter(({ line }) => ACCOUNT_CLAIM.test(line) && !ALLOWED.has(line));
    expect(claims).toEqual([]);
  });

  it('still holds each allowed line, so the list can’t go stale', () => {
    const all = new Set(lines.map(({ line }) => line));
    for (const line of ALLOWED.keys()) expect(all.has(line), line).toBe(true);
  });
});
