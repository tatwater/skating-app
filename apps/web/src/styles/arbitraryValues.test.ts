import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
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

/** Where the app's classes are written: its source, and Storybook's frame around the stories. */
const SCANNED = ['src', '.storybook'].map((dir) => join(process.cwd(), dir));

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

/**
 * The class without its variants: what follows the last `:` outside any bracket. The compiler here
 * is Tailwind with no theme and none of the app's stylesheet, so it knows no breakpoint (`sm:`) and
 * none of the app's own variants (`lit:`, `dark:`), and it makes nothing at all of a class that
 * carries one. The name breaks in the value, whatever the variant, so each class is compiled bare
 * as well.
 */
function utilityOf(name: string): string {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < name.length; i++) {
    const char = name[i];
    if (char === '[' || char === '(') depth++;
    // Never below zero: a token cut inside a bracketed variant opens with a stray `]`.
    else if (char === ']' || char === ')') depth = Math.max(0, depth - 1);
    else if (char === ':' && depth === 0) start = i + 1;
  }
  return name.slice(start);
}

/** The declarations Tailwind generates for `classes` that carry a broken custom property name. */
async function brokenDeclarations(classes: readonly string[]): Promise<string[]> {
  const compiler = await compile('@tailwind utilities;');
  const lines = compiler
    .build([...classes, ...classes.map(utilityOf)])
    .split('\n')
    .filter((line) => BROKEN_NAME.test(line))
    .map((line) => line.trim());
  // Once each: a class whose variant the compiler knows is compiled with it and bare.
  return [...new Set(lines)].sort();
}

/**
 * The classes Tailwind makes nothing of even bare, so nothing above checked them. Built one at a
 * time: the compiler's stylesheet stays the same string when a class adds nothing to it.
 */
async function unread(classes: readonly string[]): Promise<string[]> {
  const compiler = await compile('@tailwind utilities;');
  let css = compiler.build([]);
  const silent = new Set<string>();
  for (const utility of new Set(classes.map(utilityOf))) {
    const next = compiler.build([utility]);
    if (next === css) silent.add(utility);
    css = next;
  }
  return classes.filter((name) => silent.has(utilityOf(name)));
}

describe('arbitrary values keep their custom property names', () => {
  // Joined at the operator, never written whole: Tailwind scans this file too, and a broken class
  // spelled out here would be generated into the app's stylesheet.
  const glued = [
    ['ps-[calc(var(--type-kick)', 'var(--space-2_5))]'].join('+'),
    ['min-w-[calc(7*var(--space-1)_+_6', 'var(--space-0_5))]'].join('*'),
  ];

  it('finds the break when `var(` is glued to an operator', async () => {
    await expect(brokenDeclarations(glued)).resolves.toEqual([
      'min-width: calc(7 * var(--space-1) + 6 * var(--space-0 5));',
      'padding-inline-start: calc(var(--type-kick) + var(--space-2 5));',
    ]);
  });

  it('finds it behind a variant the compiler here does not know', async () => {
    // A breakpoint, one of the app's own variants, and a token cut inside a bracketed variant.
    const behind = ['sm:', 'lit:data-checked:', 'svg]:'].map((variants) => variants + glued[0]);
    expect(behind.map(utilityOf)).toEqual([glued[0], glued[0], glued[0]]);
    await expect(brokenDeclarations(behind)).resolves.toEqual([
      'padding-inline-start: calc(var(--type-kick) + var(--space-2 5));',
    ]);
    await expect(unread(behind)).resolves.toEqual([]);
  });

  it('names a class Tailwind makes nothing of, with its variants or bare', async () => {
    // Cut inside the bracket too: whole, the scan below would find it in this file and fail on it.
    const bare = ['not-a-utility-[var(--space-1', ')]'].join('');
    const unknown = ['sm:', ''].map((variants) => variants + bare);
    await expect(unread([...unknown, ...glued])).resolves.toEqual(unknown);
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
    const found = new Set<string>();
    for (const file of SCANNED.flatMap(sourceFiles)) {
      for (const token of candidates(readFileSync(file, 'utf8'))) found.add(token);
    }
    // The scan found the app's classes: an empty list would pass while checking nothing.
    expect(found.size).toBeGreaterThan(20);
    // And Tailwind read each of them: a class it makes nothing of here would pass unchecked.
    expect(await unread([...found])).toEqual([]);
    expect(await brokenDeclarations([...found])).toEqual([]);
  });
});
