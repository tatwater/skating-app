/**
 * The preflight's variable list (`scripts/deployment-data/src/variables.ts`, B07 §3.1) is the list of
 * Convex deployment variables the backend reads: a variable added to the code without a line there
 * would pass a preflight it should fail, and a line for one the code no longer reads would fail a
 * deployment for nothing. So the list must equal what `packages/convex/convex` reads (outside tests),
 * and each name must be in the register's § 2a.
 *
 * What counts as a read: `process.env.NAME`, `env.NAME` in a file that mentions `process.env` (the
 * env-object idiom the credentials guard reads too), and, in such a file, a quoted § 2a name — how
 * `lib/hudMail.ts`, `lib/r2.ts`, `lib/fly.ts` and `lib/r2Meter.ts` name the variables they look up.
 *
 * Lives in `@skating/guards`: it reads the repo off disk (D236).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { PROVIDED, VARIABLES } from '@skating/deployment-data/variables';
import { describe, expect, test } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const BACKEND = join(REPO, 'packages/convex/convex');
const REGISTER = join(REPO, 'plans/05-accounts-and-credentials.md');

/**
 * Names the preflight lists before the code reads them, each with the work that will. A name leaves
 * this list the day the code reads it: the test below fails until it does.
 */
const PENDING: Record<string, string> = {
  DEPLOYMENT_TIER: 'B07-1: the tier variable, read by lib/deployment.ts',
  DEV_WRITES_SHARED_DATA: 'B07-1: the switch for dev writes to shared data',
  NAIP_MANIFEST_URL: 'B05: the July check reads the published manifest',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === '_generated' || name === 'node_modules' || name.startsWith('.')) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The names in code spans in § 2a's table. */
function registerNames(): Set<string> {
  const text = readFileSync(REGISTER, 'utf8');
  const start = text.indexOf('### 2a.');
  const end = text.indexOf('### 2b.', start);
  expect(start, 'the register has lost its § 2a heading').toBeGreaterThan(-1);
  const section = text.slice(start, end);
  return new Set([...section.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1] as string));
}

function namesRead(register: ReadonlySet<string>): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (name: string, file: string) => {
    const where = found.get(name) ?? new Set<string>();
    where.add(relative(REPO, file));
    found.set(name, where);
  };
  for (const file of walk(BACKEND)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) add(m[1] as string, file);
    if (!text.includes('process.env')) continue;
    for (const m of text.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) add(m[1] as string, file);
    for (const m of text.matchAll(/['"`]([A-Z][A-Z0-9_]+)['"`]/g)) {
      if (register.has(m[1] as string)) add(m[1] as string, file);
    }
  }
  return found;
}

describe('the preflight lists exactly the variables the backend reads', () => {
  const register = registerNames();
  const read = namesRead(register);
  const listed = new Set(Object.keys(VARIABLES));

  test('every variable the backend reads is in the preflight', () => {
    const missing = [...read]
      .filter(([name]) => !listed.has(name) && !PROVIDED.has(name))
      .map(([name, where]) => `${name}  (read in ${[...where].join(', ')})`);
    expect(
      missing,
      'add it to scripts/deployment-data/src/variables.ts, with its tiers and why',
    ).toEqual([]);
  });

  test('every variable in the preflight is read by the backend, or pending with a reason', () => {
    const unread = [...listed].filter((name) => !read.has(name) && PENDING[name] === undefined);
    expect(
      unread,
      'drop it from the preflight, or list it as pending with the work that reads it',
    ).toEqual([]);
    const nowRead = Object.keys(PENDING).filter((name) => read.has(name));
    expect(nowRead, 'the code reads it now: take it off the pending list').toEqual([]);
    expect(Object.keys(PENDING).filter((name) => !listed.has(name))).toEqual([]);
  });

  test('every variable in the preflight is in the register’s § 2a', () => {
    const unregistered = [...listed, ...PROVIDED].filter(
      (name) => !register.has(name) && PENDING[name] === undefined,
    );
    expect(unregistered, 'add a row to plans/05-accounts-and-credentials.md § 2a').toEqual([]);
  });

  test('the scan finds the reads it is meant to find', () => {
    // Direct, env-object and quoted-name reads, one of each, so a broken pattern can't pass quietly.
    expect(read.get('CLERK_SECRET_KEY')?.size).toBeGreaterThan(0);
    expect(read.get('FLY_IMAGE')?.size).toBeGreaterThan(0);
    expect(read.get('CLOUDFLARE_ANALYTICS_TOKEN')?.size).toBeGreaterThan(0);
  });
});
