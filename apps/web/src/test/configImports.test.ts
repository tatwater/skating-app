import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **The Vite and Vitest configs load under Node itself.** Vite's `native` config loader, the
 * planned default of a later major, hands the config to Node, which strips the types and resolves
 * imports by its own rules: a relative import must name its file, extension and all. Until then
 * every build prints a warning for each import that doesn't.
 *
 * The rest of the app imports without extensions, since a bundler resolves those. So the rule
 * holds only for what a config reaches: a config's relative imports carry `.ts`, and so do those
 * of every module they lead to (today none of those has any).
 *
 * This reads the package's own files, so Turbo's hash of the package covers it.
 */

const ROOT = process.cwd();
const CONFIGS = ['vite.config.ts', 'vitest.config.ts'];

/** The relative specifiers `file` imports or re-exports from, values and types alike. */
function relativeImports(file: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  return [...text.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)].map(
    (match) => match[1] as string,
  );
}

/** Every relative import a config reaches, as `importer → specifier`, the config's own first. */
function reached(config: string): { importer: string; specifier: string }[] {
  const out: { importer: string; specifier: string }[] = [];
  const seen = new Set<string>();
  const queue = [config];
  while (queue.length > 0) {
    const importer = queue.shift() as string;
    if (seen.has(importer)) continue;
    seen.add(importer);
    for (const specifier of relativeImports(importer)) {
      out.push({ importer, specifier });
      // Only a named file can be followed; an extensionless one is already a failure below.
      if (/\.[cm]?ts$/.test(specifier)) {
        queue.push(relative(ROOT, join(ROOT, dirname(importer), specifier)));
      }
    }
  }
  return out;
}

describe('the configs load under Vite’s native config loader', () => {
  it('reads a relative import in each of its shapes', () => {
    expect(relativeImports('src/lib/securityHeaders.ts')).toEqual([
      './convexSite',
      './deploymentTier',
      './fixedSecurityHeaders',
    ]);
  });

  it.each(CONFIGS)('%s reaches its modules by file name, extension and all', (config) => {
    const imports = reached(config);
    // Each config does import from the app: an empty list would pass while checking nothing.
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter(({ specifier }) => !/\.[cm]?ts$/.test(specifier))).toEqual([]);
  });
});
