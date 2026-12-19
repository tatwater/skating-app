/**
 * **Every loader reaches a deployment through run-log's opened target** (D473). No developer-machine
 * code — `scripts/`, `packages/*\/scripts`, `apps/*\/scripts` — outside `scripts/run-log` (which owns
 * the route) does any of these:
 *
 * - uses `convexRun` other than as the first argument of `openTarget` / `tryOpenTarget` /
 *   `resolveTarget` (run-log's) or `confirmedOpen` / `confirmedTarget` (the aerial's wrappers of
 *   them), so neither a call nor a hand-off (`call: convexRun`, `collect(floor, convexRun)`,
 *   `callerFor(convexRun, prod)`) escapes the proof;
 * - names `convexRunVia`, `callerFor` or `selectDeployment` (run-log's own building blocks), or calls
 *   `resolveDeployment()`;
 * - spawns `convex run`, whether as one command string or as an argv Biome lays out one item a line.
 *
 * A shell script calls run-log's `call` / `record` / `confirm-target` instead.
 *
 * The whole file is read at once, so a shape split over lines counts. A printed hint (a command for
 * a person to type, in a string, an `echo` or a comment) isn't a call and isn't counted. Tests
 * aren't scanned: they stand a fake in for the CLI.
 *
 * Out of scope, each with why:
 * - `scripts/deployment-data` pins by `--deployment <name>` from an empty folder, its own proven route.
 * - `.github/scripts` runs on CI's runners under the workflows' own deploy keys and approvals
 *   (D466, D469), never on a developer's machine against a `.env.local`.
 *
 * {@link ALLOWED} names any file that may, with the reason; an entry that no longer matches fails, so
 * the list can't outlive its reason.
 *
 * Here because it reads `scripts/`, which only this uncached package may do (D236).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { uncommented } from './sourceScan';

const REPO = resolve(__dirname, '../../..');

/** Where developer-machine code lives: the root's `scripts/` and every workspace's own `scripts/`. */
function roots(): string[] {
  const nested = ['packages', 'apps'].flatMap((top) =>
    readdirSync(join(REPO, top), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(REPO, top, e.name, 'scripts'))
      .filter((dir) => existsSync(dir)),
  );
  return [join(REPO, 'scripts'), ...nested];
}

/** The packages that own a route to a deployment: run-log's opened target, deployment-data's pin. */
const OWNERS = ['scripts/run-log/', 'scripts/deployment-data/'];

/** Files that may reach a deployment their own way, each with why. None today. */
const ALLOWED: Readonly<Record<string, string>> = {};

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js)$/;
const SHELL = /\.sh$/;

/** Every script source outside the owners: no tests, no dependencies, no data or scratch folders. */
function scriptSources(dir?: string): string[] {
  if (dir === undefined) return roots().flatMap((root) => scriptSources(root));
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
  /\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|execa)\s*\(\s*[`'"][^`'"]*\bconvex\s+run\b/g;
/** `convex` then `run` as two items of an argument list, on one line or two. */
const SPAWNED_ARGV = /[`'"]convex[`'"]\s*,\s*[`'"]run[`'"]/g;
/** run-log's building blocks, which only its opened target may put together. */
const RUN_LOG_PARTS = /\b(?:convexRunVia|callerFor|selectDeployment)\b/g;
/** The calls `convexRun` may be handed to, as their first argument: each proves before it calls. */
const OPENS_WITH =
  /\b(?:openTarget|tryOpenTarget|resolveTarget|confirmedOpen|confirmedTarget)\s*\(\s*$/;

/** A source with its imports blanked (same length, line breaks kept): naming one isn't using it. */
function unimported(code: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  return code
    .replace(/\bimport\s+(?:type\s+)?\{[^}]*\}\s*from\s*['"][^'"]+['"]/g, blank)
    .replace(/\bconst\s+\{[^}]*\}\s*=\s*await\s+import\s*\(\s*['"][^'"]+['"]\s*\)/g, blank);
}

/** The 1-based line an offset sits on. */
const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** What a TypeScript or JavaScript source does that only run-log may: each line, and what. */
function bareCallsInCode(text: string): string[] {
  const code = uncommented(text);
  const used = unimported(code);
  const found: { line: number; what: string }[] = [];
  for (const m of used.matchAll(/\bconvexRun\b/g)) {
    if (OPENS_WITH.test(used.slice(Math.max(0, m.index - 80), m.index))) continue;
    found.push({ line: lineAt(code, m.index), what: 'uses convexRun outside openTarget' });
  }
  for (const m of code.matchAll(RUN_LOG_PARTS))
    found.push({ line: lineAt(code, m.index), what: `names run-log's ${m[0]}` });
  for (const m of code.matchAll(/\bresolveDeployment\s*(?:<[^>]*>\s*)?\(/g))
    found.push({ line: lineAt(code, m.index), what: 'calls resolveDeployment()' });
  for (const pattern of [SPAWNED_STRING, SPAWNED_ARGV])
    for (const m of code.matchAll(pattern))
      found.push({ line: lineAt(code, m.index), what: 'spawns convex run' });
  return found.sort((a, b) => a.line - b.line).map(({ line, what }) => `${line}: ${what}`);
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
    expect(files).toContain('packages/convex/scripts/codegen-check.mjs');
    expect(files).toContain('apps/mobile/scripts/preview-android.mjs');
    expect(files.some((f) => f.startsWith('scripts/deployment-data/'))).toBe(false);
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
    ['const loader = { call: convexRun, tag: "load" };'],
    ['const targets = collectWindTargets(floor, convexRun);'],
    ['function collect(readPage: ReadPage = convexRun) {}'],
    ['const call = callerFor(convexRun, true);'],
    ["const out = convexRunVia(env)('a:b', {});"],
    ['const { call } = openTarget((fn, args) => convexRun(fn, args), { prod });'],
  ])('flags %s', (line) => {
    // Line 2, whatever else the line also trips (`callerFor(convexRun, …)` trips two).
    expect(bareCallsInCode(`import x from 'y';\n${line}\n`).every((f) => f.startsWith('2: '))).toBe(
      true,
    );
    expect(bareCallsInCode(`import x from 'y';\n${line}\n`)).not.toEqual([]);
  });

  it("flags main's old reconcileNhd spawn, its argv laid out one item a line", () => {
    const old = [
      "import { spawnSync } from 'node:child_process';",
      '    const res = spawnSync(',
      "      'pnpm',",
      '      [',
      "        '--filter',",
      "        '@skating/convex',",
      "        'exec',",
      "        'convex',",
      "        'run',",
      "        'waterBodies:listForReconcile',",
      '        JSON.stringify(args),',
      '      ],',
      "      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, cwd: join(HERE, '..', '..', '..') },",
      '    );',
    ].join('\n');
    expect(bareCallsInCode(old)).toEqual(['8: spawns convex run']);
  });

  it("flags an import of run-log's building blocks, static or dynamic", () => {
    expect(bareCallsInCode("import { callerFor, convexRun } from '@skating/run-log';\n")).toEqual([
      "1: names run-log's callerFor",
    ]);
    expect(
      bareCallsInCode("const { selectDeployment } = await import('@skating/run-log');\n"),
    ).toEqual(["1: names run-log's selectDeployment"]);
  });

  it.each([
    ['const { call } = openTarget(convexRun, { prod, tag: "load" });'],
    ['const opened = tryOpenTarget(\n  convexRun,\n  { prod, tag: "load" },\n);'],
    ['opened ??= confirmedOpen(convexRun);'],
    ['target: () => confirmedTarget(convexRun),'],
    ["import {\n  convexRun,\n  openTarget,\n} from '@skating/run-log';"],
    ["const { convexRun, openTarget } = await import('@skating/run-log');"],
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
