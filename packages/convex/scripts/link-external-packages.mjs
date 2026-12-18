/**
 * `postinstall` — put each of `convex.json`'s `node.externalPackages` where the Convex CLI looks for
 * it, `packages/convex/node_modules/<name>`, as a link to where pnpm installed it.
 *
 * ## Why
 *
 * The CLI (1.50, `bundler/external.ts`) marks a package external only when it resolves to exactly
 * `<the folder of package.json>/node_modules/<name>`. Our linker is hoisted, so pnpm installs it in
 * the repo root's `node_modules` instead, and the CLI then **bundles** it without a word: its
 * JavaScript ships, its other files don't. For `@resvg/resvg-wasm` that meant the share maps' renderer
 * shipped without its WebAssembly file, and every map on dev failed to draw (2026-12-17, B08-3b's
 * live test: "Cannot find module '@resvg/resvg-wasm/index_bg.wasm'"). With the link there, the
 * package is external and the backend installs it whole.
 *
 * It never fails the install — an EAS or other workspace install has no use for it — but it says
 * what it couldn't do, and `packages/guards`' `convexExternalPackages` fails CI when a link is
 * missing.
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The installed copy of `name` nearest above `startDir` (the way Node and the CLI look), or `null`. */
function installedAbove(startDir, name) {
  let dir = startDir;
  for (;;) {
    const at = join(dir, 'node_modules', name);
    if (existsSync(join(at, 'package.json'))) return at;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Whether `path` is a link, dangling or not. */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Link every external package of the Convex package at `convexRoot` into its own `node_modules`.
 * One result per name: `present` (already there, a link or a real install), `linked` (made now,
 * to `to`), or `missing` (installed nowhere above it).
 *
 * @param {string} convexRoot
 * @returns {{ name: string, kind: 'present' | 'linked' | 'missing', to?: string }[]}
 */
export function linkExternalPackages(convexRoot) {
  const config = JSON.parse(readFileSync(join(convexRoot, 'convex.json'), 'utf8'));
  const names = config.node?.externalPackages ?? [];
  return names.map((name) => {
    const target = join(convexRoot, 'node_modules', name);
    if (existsSync(join(target, 'package.json'))) return { name, kind: 'present' };
    const found = installedAbove(dirname(convexRoot), name);
    if (found === null) return { name, kind: 'missing' };
    if (isLink(target)) rmSync(target);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(relative(dirname(target), found), target, 'dir');
    return { name, kind: 'linked', to: found };
  });
}

/**
 * The external packages of the Convex package at `convexRoot` that are **not** where the CLI looks
 * for them — the check the deploy workflows run before `convex deploy` (B07 §4). It links nothing:
 * a deploy stops on a missing link rather than mending it.
 *
 * @param {string} convexRoot
 * @returns {string[]}
 */
export function missingExternalPackages(convexRoot) {
  const config = JSON.parse(readFileSync(join(convexRoot, 'convex.json'), 'utf8'));
  const names = config.node?.externalPackages ?? [];
  return names.filter(
    (name) => !existsSync(join(convexRoot, 'node_modules', name, 'package.json')),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(here, '..');
  try {
    for (const r of linkExternalPackages(root)) {
      if (r.kind === 'linked') console.log(`convex: linked ${r.name} where the CLI looks for it`);
      if (r.kind === 'missing') console.warn(`convex: ${r.name} is installed nowhere; not linked`);
    }
  } catch (err) {
    console.warn(
      `convex: external packages not linked (${err instanceof Error ? err.message : err})`,
    );
  }
}
