/**
 * **No AI system ever reads a watch maker's skate** (B09 §2.1, the privacy notice's *What never
 * happens to it*). A skate a watch maker delivered is held in `gpsActivities` (and its times in
 * `heldTrackTimes`), reached through `activityConnections` and `deliveries`. This holds the line in
 * code three ways:
 *
 * 1. no source that calls an AI service names any of those tables or modules;
 * 2. the Convex server, where those rows live, calls no AI service at all;
 * 3. no package that depends on an AI SDK depends on the Convex package, so none can call a function
 *    that reads them.
 *
 * A lint, not a proof (a dynamic import or a renamed table would pass it), but it fails the build the
 * day someone wires an AI step next to a delivered skate without asking. In `@skating/guards`: it
 * reads every package's sources (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { uncommented } from './sourceScan';

const ROOT = resolve(__dirname, '../../..');
const ROOTS = ['packages', 'apps', 'scripts'];
const SKIP = new Set([
  'node_modules',
  'dist',
  'build',
  '_generated',
  '.output',
  '.vercel',
  '.turbo',
]);

/** Every non-test TypeScript or JavaScript source under `dir`. */
function walk(dir: string): string[] {
  let entries: ReturnType<typeof readdirSync<{ withFileTypes: true }>>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    if (e.name.startsWith('.') && e.isDirectory()) return [];
    const p = join(dir, e.name);
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : walk(p);
    return /\.(ts|tsx|mts|mjs|js)$/.test(e.name) && !/\.(test|spec|stories)\.[jt]sx?$/.test(e.name)
      ? [p]
      : [];
  });
}

/** What calling an AI service looks like in this repo's sources. */
const AI_CALL =
  /@anthropic-ai\/|api\.anthropic\.com|\bopenai\b|generativelanguage\.googleapis|ANTHROPIC_API_KEY|OPENAI_API_KEY/i;

/** What naming a watch maker's skate looks like. */
const WATCH_ROWS = /\b(gpsActivities|heldTrackTimes|activityConnections|deliveries)\b/;

const files = ROOTS.flatMap((r) => walk(join(ROOT, r))).filter(
  (p) => !p.includes(`${join('packages', 'guards')}/`),
);
const code = new Map(files.map((p) => [p, uncommented(readFileSync(p, 'utf8'))]));
const aiFiles = files.filter((p) => AI_CALL.test(code.get(p) ?? ''));

describe('no AI system reads a watch skate', () => {
  test('the scan finds the AI callers there are (so it is not vacuous)', () => {
    expect(aiFiles.length).toBeGreaterThan(0);
  });

  test('no source that calls an AI service names a watch skate’s tables or modules', () => {
    const named = aiFiles
      .filter((p) => WATCH_ROWS.test(code.get(p) ?? ''))
      .map((p) => relative(ROOT, p));
    expect(named).toEqual([]);
  });

  test('the Convex server calls no AI service', () => {
    const convex = join(ROOT, 'packages', 'convex');
    expect(aiFiles.filter((p) => p.startsWith(convex)).map((p) => relative(ROOT, p))).toEqual([]);
  });

  test('no package with an AI SDK depends on the Convex package', () => {
    const manifests = ROOTS.flatMap((r) => {
      let dirs: string[];
      try {
        dirs = readdirSync(join(ROOT, r));
      } catch {
        return [];
      }
      return dirs.map((d) => join(ROOT, r, d, 'package.json'));
    }).flatMap((p) => {
      try {
        return [{ p, json: JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown> }];
      } catch {
        return [];
      }
    });
    const deps = (json: Record<string, unknown>) =>
      Object.keys({
        ...((json.dependencies as object) ?? {}),
        ...((json.devDependencies as object) ?? {}),
      });
    const ai = manifests.filter(({ json }) =>
      deps(json).some((d) => d.startsWith('@anthropic-ai/') || d === 'openai'),
    );
    expect(ai.length).toBeGreaterThan(0);
    expect(
      ai
        .filter(({ json }) => deps(json).includes('@skating/convex'))
        .map(({ p }) => relative(ROOT, p)),
    ).toEqual([]);
  });
});
