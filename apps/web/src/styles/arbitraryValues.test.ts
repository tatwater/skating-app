import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';

/**
 * **An arbitrary value keeps its token's name.** Tailwind writes `_` as a space in an arbitrary
 * value and spares the name inside `var(…)`, but only where it reads the function as `var`: glued to
 * an operator (`+var(--space-2_5)`, `6*var(--space-0_5)`) it reads `+var` and `6*var`, and the name
 * becomes `--space-2 5`. That declaration is invalid, so the build's CSS optimizer drops the rule
 * with a warning and the padding or width never applies. The half-step space tokens
 * (`--space-0_5`, `--space-1_5`, `--space-2_5`) are the names that carry an underscore.
 *
 * So every class in the app that holds an arbitrary value with a custom property is compiled here,
 * by Tailwind itself, and none may come out with a broken name. Written as `_+_var(…)`, with the
 * operator set off by underscores, the name survives.
 *
 * This reads the package's own files, so Turbo's hash of the package covers it.
 */

const SRC = join(process.cwd(), 'src');

/** A custom property whose name Tailwind broke in two: `var(--space-2 5)`. */
const BROKEN_NAME = /var\(--[\w-]+\s+[\w-]/;

/** Every class-shaped token in `text` that holds an arbitrary value naming a custom property. */
function candidates(text: string): string[] {
  return text.split(/[\s"'`<>{}]+/).filter((token) => /\[.*var\(--.*\]/.test(token));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|mdx|css)$/.test(name) ? [path] : [];
  });
}

/** The declarations Tailwind generates for `classes` that carry a broken custom property name. */
async function brokenDeclarations(classes: readonly string[]): Promise<string[]> {
  const compiler = await compile('@tailwind utilities;');
  return compiler
    .build([...classes])
    .split('\n')
    .filter((line) => BROKEN_NAME.test(line))
    .map((line) => line.trim())
    .sort();
}

describe('arbitrary values keep their custom property names', () => {
  it('finds the break when `var(` is glued to an operator', async () => {
    // Joined at the operator, never written whole: Tailwind scans this file too, and a broken class
    // spelled out here would be generated into the app's stylesheet.
    const glued = [
      ['ps-[calc(var(--type-kick)', 'var(--space-2_5))]'].join('+'),
      ['min-w-[calc(7*var(--space-1)_+_6', 'var(--space-0_5))]'].join('*'),
    ];
    await expect(brokenDeclarations(glued)).resolves.toEqual([
      'min-width: calc(7 * var(--space-1) + 6 * var(--space-0 5));',
      'padding-inline-start: calc(var(--type-kick) + var(--space-2 5));',
    ]);
  });

  it('keeps the name when the operator is set off by underscores', async () => {
    const compiler = await compile('@tailwind utilities;');
    const css = compiler.build([
      'ps-[calc(var(--type-kick)*1.4_+_var(--space-2_5))]',
      'min-w-[calc(7_*_var(--space-1)_+_6_*_var(--space-0_5))]',
    ]);
    expect(css).toContain('padding-inline-start: calc(var(--type-kick) * 1.4 + var(--space-2_5));');
    expect(css).toContain('min-width: calc(7 * var(--space-1) + 6 * var(--space-0_5));');
  });

  it('holds for every class in the app', async () => {
    const found = new Map<string, string>();
    for (const file of sourceFiles(SRC)) {
      for (const token of candidates(readFileSync(file, 'utf8'))) {
        if (!found.has(token)) found.set(token, relative(SRC, file));
      }
    }
    // The scan found the app's classes: an empty list would pass while checking nothing.
    expect(found.size).toBeGreaterThan(20);
    expect(await brokenDeclarations([...found.keys()])).toEqual([]);
  });
});
