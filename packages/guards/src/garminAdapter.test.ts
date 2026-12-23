/**
 * **Everything about Garmin's servers stays in one directory** (B09 §10):
 * `packages/convex/convex/garmin/`, so it can move to a package of its own, or go, by deleting it and
 * its registration in `lib/watchAdapters.ts`. Held four ways, over every tracked file:
 *
 * 1. nothing outside the directory imports from it but the registry (Convex's generated API names
 *    every module there is, and is made again when one goes);
 * 2. nothing outside it names one of Garmin's sign-in or API hosts, or one of its credentials, but
 *    the preflight's variable list, the register of accounts and the runbook;
 * 3. the registry names it exactly twice: the import and the entry;
 * 4. the directory itself imports only the adapter interface, the webhook-address check and core, so
 *    there is nothing to untangle on the way out.
 *
 * In `@skating/guards`: it reads the repo's tracked files (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { uncommented } from './sourceScan';

const REPO = resolve(__dirname, '../../..');
const ADAPTER = 'packages/convex/convex/garmin';
const REGISTRY = 'packages/convex/convex/lib/watchAdapters.ts';
const GENERATED = 'packages/convex/convex/_generated/';

const HOSTS = /\b(?:connect|diauth|apis|healthapi|developerportal)\.garmin\.com\b/i;
const CREDENTIALS = /\bGARMIN_[A-Z_]*(?:CLIENT|SECRET)[A-Z_]*\b/;
/** Where the credentials' names are listed for whoever sets them. */
const NAMES_CREDENTIALS = new Set([
  'docs/deployment-and-release.md',
  'plans/05-accounts-and-credentials.md',
  'scripts/deployment-data/src/byHand.test.ts',
  'scripts/deployment-data/src/preflight.test.ts',
  'scripts/deployment-data/src/variables.ts',
]);

const files = execSync('git ls-files -z --cached --others --exclude-standard', {
  cwd: REPO,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\0')
  .filter(
    (p) =>
      /\.(?:[cm]?[jt]sx?|json|md|mdx|html|ya?ml|sh|toml|example)$/.test(p) &&
      p !== 'pnpm-lock.yaml' &&
      p !== 'packages/guards/src/garminAdapter.test.ts',
  );
const inside = (p: string) => p.startsWith(`${ADAPTER}/`);
const read = (p: string): string => {
  try {
    return readFileSync(join(REPO, p), 'utf8');
  } catch {
    return ''; // Deleted in the working tree, or a link to nothing.
  }
};

/** What a source imports, statically or not, as repo paths; a package's name as it is. */
function imports(file: string, text: string): string[] {
  const from = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;
  return [...uncommented(text).matchAll(from)].map((m) => {
    const spec = m[2] as string;
    return spec.startsWith('.') ? normalize(join(dirname(file), spec)) : spec;
  });
}
const intoAdapter = (spec: string) =>
  spec === ADAPTER || inside(spec) || /(?:^|\/)convex\/garmin(?:\/|$)/.test(spec);

const sources = files.filter((p) => /\.[cm]?[jt]sx?$/.test(p));

describe('the Garmin adapter', () => {
  test('the scan sees the directory and the registry', () => {
    expect(sources.filter(inside).length).toBeGreaterThan(2);
    expect(imports(REGISTRY, read(REGISTRY)).filter(intoAdapter)).toEqual([ADAPTER]);
    expect(
      imports('a/b.ts', "const x = await import('../packages/convex/convex/garmin/api')"),
    ).toEqual(['packages/convex/convex/garmin/api']);
  });

  test('only the registry imports it', () => {
    const importers = sources.filter(
      (p) => !inside(p) && !p.startsWith(GENERATED) && imports(p, read(p)).some(intoAdapter),
    );
    expect(importers).toEqual([REGISTRY]);
  });

  test('the registry names it once to import and once to register', () => {
    expect(uncommented(read(REGISTRY)).match(/\bgarminAdapter\b/g)).toHaveLength(2);
  });

  test('nothing else names Garmin’s sign-in or API hosts', () => {
    expect(files.filter((p) => !inside(p) && HOSTS.test(read(p)))).toEqual([]);
  });

  test('nothing else names its credentials, but the lists of what to set', () => {
    const named = files.filter((p) => !inside(p) && CREDENTIALS.test(read(p)));
    expect(named.filter((p) => !NAMES_CREDENTIALS.has(p))).toEqual([]);
  });

  test('it imports only the interface, the webhook-address check and core', () => {
    const allowed = new Set([
      '@skating/core',
      'packages/convex/convex/lib/watchAdapters',
      'packages/convex/convex/lib/webhookAddress',
    ]);
    const others = sources
      .filter((p) => inside(p) && !p.endsWith('.test.ts'))
      .flatMap((p) => imports(p, read(p)).map((spec) => `${p}: ${spec}`))
      .filter((line) => {
        const spec = line.slice(line.indexOf(': ') + 2);
        return !allowed.has(spec) && !intoAdapter(spec);
      });
    expect(others).toEqual([]);
  });
});
