/**
 * **Convex's external packages ship whole** (2026-12-17). The Convex CLI treats a package in
 * `convex.json`'s `node.externalPackages` as external only when it finds it at
 * `packages/convex/node_modules/<name>`; anywhere else it bundles the JavaScript and drops every
 * other file, silently. Our linker is hoisted, so pnpm installs into the root `node_modules`, and the
 * share maps' renderer reached dev without its WebAssembly file. `packages/convex`'s `postinstall`
 * (`scripts/link-external-packages.mjs`) links each one into place.
 *
 * Two halves (and the deploy workflows' own check, `missingExternalPackages`, in both):
 *
 * - **In this checkout**, after install: every external package is declared by `packages/convex` at
 *   an exact version (the backend installs that version), the `postinstall` runs the script, and the
 *   link is there — the state a deploy from here would bundle against.
 * - **The script**, on a made-up workspace: it links a hoisted package, leaves a present one alone,
 *   replaces a dangling link, and reports one installed nowhere.
 *
 * Here rather than in `packages/convex` because it reads the repo's install, which only this
 * uncached package may do (D236).
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const CONVEX = join(REPO, 'packages/convex');
const SCRIPT = join(CONVEX, 'scripts/link-external-packages.mjs');

type Result = { name: string; kind: 'present' | 'linked' | 'missing'; to?: string };
const { linkExternalPackages, missingExternalPackages } = (await import(SCRIPT)) as {
  linkExternalPackages: (convexRoot: string) => Result[];
  missingExternalPackages: (convexRoot: string) => string[];
};

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const externals = (): string[] => json(join(CONVEX, 'convex.json')).node?.externalPackages ?? [];

describe('in this checkout', () => {
  test('there is something to check', () => {
    expect(externals().length).toBeGreaterThan(0);
  });

  test('every external package is a dependency of packages/convex at an exact version', () => {
    const deps = json(join(CONVEX, 'package.json')).dependencies ?? {};
    for (const name of externals()) {
      expect(name).not.toBe('*');
      expect(deps[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  test('the install links them, and the link is there', () => {
    expect(json(join(CONVEX, 'package.json')).scripts?.postinstall).toBe(
      'node scripts/link-external-packages.mjs',
    );
    for (const name of externals()) {
      expect(existsSync(join(CONVEX, 'node_modules', name, 'package.json')), name).toBe(true);
    }
    // The deploy workflows' check before `convex deploy` (B07 §4) agrees.
    expect(missingExternalPackages(CONVEX)).toEqual([]);
  });
});

describe('the script', () => {
  let root: string;
  let convex: string;

  const install = (dir: string, name: string) => {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(join(dir, 'node_modules', name, 'package.json'), `{"name":"${name}"}`);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'convex-externals-'));
    convex = join(root, 'packages/convex');
    mkdirSync(convex, { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const configure = (names: string[]) =>
    writeFileSync(
      join(convex, 'convex.json'),
      JSON.stringify({ node: { externalPackages: names } }),
    );

  test('links a hoisted package where the CLI looks, and again is a no-op', () => {
    configure(['@scope/hoisted']);
    install(root, '@scope/hoisted');
    const first = linkExternalPackages(convex);
    expect(first).toEqual([
      { name: '@scope/hoisted', kind: 'linked', to: join(root, 'node_modules/@scope/hoisted') },
    ]);
    const link = join(convex, 'node_modules/@scope/hoisted');
    expect(readlinkSync(link)).toBe('../../../../node_modules/@scope/hoisted');
    expect(existsSync(join(link, 'package.json'))).toBe(true);
    expect(linkExternalPackages(convex)).toEqual([{ name: '@scope/hoisted', kind: 'present' }]);
  });

  test('leaves a package installed in place alone', () => {
    configure(['plain']);
    install(convex, 'plain');
    install(root, 'plain');
    expect(linkExternalPackages(convex)).toEqual([{ name: 'plain', kind: 'present' }]);
  });

  test('replaces a dangling link', () => {
    configure(['plain']);
    install(root, 'plain');
    mkdirSync(join(convex, 'node_modules'), { recursive: true });
    symlinkSync('../gone/plain', join(convex, 'node_modules/plain'), 'dir');
    expect(linkExternalPackages(convex)).toMatchObject([{ name: 'plain', kind: 'linked' }]);
    expect(existsSync(join(convex, 'node_modules/plain/package.json'))).toBe(true);
  });

  test("the deploy check names what isn't linked, and links nothing itself", () => {
    configure(['@scope/hoisted', 'plain']);
    install(root, '@scope/hoisted');
    install(convex, 'plain');
    expect(missingExternalPackages(convex)).toEqual(['@scope/hoisted']);
    expect(existsSync(join(convex, 'node_modules/@scope/hoisted'))).toBe(false);
    linkExternalPackages(convex);
    expect(missingExternalPackages(convex)).toEqual([]);
    writeFileSync(join(convex, 'convex.json'), '{}');
    expect(missingExternalPackages(convex)).toEqual([]);
  });

  test('reports a package installed nowhere, and none configured is nothing to do', () => {
    configure(['nowhere']);
    expect(linkExternalPackages(convex)).toEqual([{ name: 'nowhere', kind: 'missing' }]);
    expect(existsSync(join(convex, 'node_modules/nowhere'))).toBe(false);
    writeFileSync(join(convex, 'convex.json'), '{}');
    expect(linkExternalPackages(convex)).toEqual([]);
  });
});
