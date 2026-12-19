/**
 * **Every loader reaches a deployment through run-log's opened target** (D473): no code under
 * `scripts/` outside `scripts/run-log` (which owns the route) and `scripts/deployment-data` (which
 * pins by `--deployment <name>` from an empty folder, its own proven route) calls `convexRun(` or
 * `resolveDeployment()` itself, or spawns `convex run`. A loader passes `convexRun` to `openTarget`
 * (or `tryOpenTarget`, `resolveTarget`) and calls through what that returns: the choice of deployment
 * frozen at open, proven by tier and name before the first call, every later call pinned to it. A
 * shell script calls run-log's `call` / `record` / `confirm-target` instead.
 *
 * A printed hint (a command for a person to type, in a string, an `echo` or a comment) isn't a call
 * and isn't counted. Tests aren't scanned: they stand a fake in for the CLI.
 *
 * {@link ALLOWED} names any file that may, with the reason; an entry that no longer matches fails, so
 * the list can't outlive its reason.
 *
 * Here because it reads `scripts/`, which only this uncached package may do (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { uncommented } from './sourceScan';

const REPO = resolve(__dirname, '../../..');
const SCRIPTS = join(REPO, 'scripts');

/** The packages that own a route to a deployment: run-log's opened target, deployment-data's pin. */
const OWNERS = ['scripts/run-log/', 'scripts/deployment-data/'];

/** Files that may reach a deployment their own way, each with why. None today. */
const ALLOWED: Readonly<Record<string, string>> = {};

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js)$/;
const SHELL = /\.sh$/;

/** Every script source outside the owners: no tests, no dependencies, no data or scratch folders. */
function scriptSources(dir: string = SCRIPTS): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.') || e.name === 'dist') return [];
      return scriptSources(path);
    }
    const rel = relative(REPO, path);
    if (OWNERS.some((o) => rel.startsWith(o))) return [];
    if (/\.test\.[cm]?[jt]sx?$/.test(e.name)) return [];
    return CODE.test(e.name) || SHELL.test(e.name) ? [path] : [];
  });
}

/** A child-process call whose command string runs `convex run`. */
const SPAWNED_STRING =
  /\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|execa)\s*\(\s*[`'"][^`'"]*\bconvex\s+run\b/;
/** `convex` then `run` as two words of an argument list. */
const SPAWNED_ARGV = /[`'"]convex[`'"]\s*,\s*[`'"]run[`'"]/;

/** What a TypeScript or JavaScript source does that only run-log may: each line, and what. */
function bareCallsInCode(text: string): string[] {
  const code = uncommented(text);
  const found: string[] = [];
  code.split('\n').forEach((line, i) => {
    if (/\bconvexRun\s*(?:<[^>]*>\s*)?\(/.test(line))
      found.push(`${i + 1}: calls convexRun( itself`);
    if (/\bresolveDeployment\s*(?:<[^>]*>\s*)?\(/.test(line))
      found.push(`${i + 1}: calls resolveDeployment()`);
    if (SPAWNED_STRING.test(line) || SPAWNED_ARGV.test(line))
      found.push(`${i + 1}: spawns convex run`);
  });
  return found;
}

/** What a shell script runs that only run-log may: a `convex run` that isn't printed or a comment. */
function bareCallsInShell(text: string): string[] {
  const found: string[] = [];
  text.split('\n').forEach((raw, i) => {
    // A comment: the whole line, or from a `#` after whitespace (not `$#` or `${#…}`).
    const line = raw.replace(/(^|\s)#.*$/, '$1');
    if (!/\bconvex\s+run\b/.test(line)) return;
    // Printed for a person to type, not run.
    if (/^\s*(?:echo|printf)\b/.test(line) || /<<-?\s*['"]?[A-Z_]+/.test(line)) return;
    found.push(`${i + 1}: runs convex run`);
  });
  return found;
}

function scan(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const path of scriptSources()) {
    const text = readFileSync(path, 'utf8');
    const found = SHELL.test(path) ? bareCallsInShell(text) : bareCallsInCode(text);
    if (found.length > 0) out.set(relative(REPO, path), found);
  }
  return out;
}

describe('every loader reaches a deployment through run-log', () => {
  it('reads a real tree: the loaders are there', () => {
    const files = scriptSources().map((p) => relative(REPO, p));
    expect(files).toContain('scripts/etl/src/load.ts');
    expect(files).toContain('scripts/basemap/upload.sh');
    expect(files.some((f) => f.startsWith('scripts/run-log/'))).toBe(false);
  });

  it('no script outside run-log and deployment-data calls a deployment its own way', () => {
    const bare = [...scan()].filter(([file]) => !(file in ALLOWED));
    expect(
      bare.map(([file, found]) => `${file}\n  ${found.join('\n  ')}`),
      'Open the target with run-log (`openTarget(convexRun, …)`, or `call` from a shell) and call through it (D473).',
    ).toEqual([]);
  });

  it('the root package.json has no script that deploys by hand: production deploys only from its workflow', () => {
    const { scripts = {} } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const deploys = Object.entries(scripts).filter(([, line]) => /\bconvex\s+deploy\b/.test(line));
    expect(deploys, 'Deploy production workflow only (D466, D469)').toEqual([]);
  });

  it('every allowed file still does what its reason is for', () => {
    const found = scan();
    for (const file of Object.keys(ALLOWED)) expect(found.has(file), file).toBe(true);
  });
});

describe('the guard bites', () => {
  it.each([
    ["convexRun('waterBodies:list', {});"],
    ['const out = convexRun<string>(fn, args, { prod: true });'],
    ['const target = resolveDeployment();'],
    ["spawnSync('pnpm', ['--filter', '@skating/convex', 'exec', 'convex', 'run', fn]);"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a fixture's source text.
    ['execSync(`pnpm --filter @skating/convex exec convex run ${fn}`);'],
    ["execFileSync('npx convex run x:y');"],
  ])('flags %s', (line) => {
    expect(bareCallsInCode(`import x from 'y';\n${line}\n`)).toHaveLength(1);
  });

  it.each([
    ['const { call } = openTarget(convexRun, { prod, tag: "load" });'],
    ['// convexRun(x) would be wrong here'],
    ['/* resolveDeployment() */'],
    ["say('remove it by hand: pnpm --filter @skating/convex exec convex run photos:removeBlob');"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a fixture's source text.
    ['const s = `convex run returned ${x}`;'],
  ])('leaves %s', (line) => {
    expect(bareCallsInCode(line)).toEqual([]);
  });

  it('flags a shell script that runs convex run, not one that prints it', () => {
    expect(
      bareCallsInShell('set -e\npnpm --filter @skating/convex exec convex run a:b "{}"\n'),
    ).toEqual(['2: runs convex run']);
    expect(bareCallsInShell('out=$(pnpm exec convex run a:b) || exit 1')).toHaveLength(1);
    expect(
      bareCallsInShell(
        [
          '# convex run is never called here',
          'echo "  pnpm --filter @skating/convex exec convex run a:b"',
          "printf '%s\\n' 'convex run'",
          'pnpm --silent --filter @skating/run-log call a:b  # not convex run',
        ].join('\n'),
      ),
    ).toEqual([]);
  });
});
