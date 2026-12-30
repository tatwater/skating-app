import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **The way in's stylesheet can't reach a signed-in page** (D518), skater or staff: every selector in
 * it starts at one of the module's own classes, and only the two routes hand those classes out.
 */
const SRC = join(process.cwd(), 'src');
const HERE = 'components/public/stage/auth';
const css = readFileSync(join(SRC, HERE, 'stageAuth.module.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** Every rule's prelude: what stands before each `{`. */
const preludes = [...css.matchAll(/([^{};]+)\{/g)].map((m) => (m[1] as string).trim());
/** A selector list, split at the commas outside any bracket. */
const each = (list: string) => list.split(/,(?![^(]*\))/).map((s) => s.trim());

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
/** The files outside this folder that import from the stage's way in, tests aside. */
const importers = () =>
  files(SRC)
    .map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }))
    .filter(({ path }) => !path.startsWith(HERE) && !/\.(test|stories)\.tsx?$/.test(path))
    .filter(({ text }) => /from '[^']*stage\/auth\//.test(text) || /stageAuth\.module/.test(text))
    .map(({ path }) => path)
    .sort();

describe('the way in’s stylesheet', () => {
  it('starts every selector at one of its own classes', () => {
    const selectors = preludes.filter((p) => !p.startsWith('@')).flatMap(each);
    expect(selectors.length).toBeGreaterThan(50);
    // A keyframe's step is no selector.
    const reaching = selectors.filter((s) => !/^\.[a-z]/i.test(s) && !/^(to|from)$/.test(s));
    expect(reaching).toEqual([]);
  });

  it('names nothing global: no :global, no root, no layer, no property registered for the page', () => {
    expect(css).not.toMatch(/:global|:root|:host|\bhtml\b|\bbody\b/);
    const at = preludes.filter((p) => p.startsWith('@')).map((p) => p.split(/[\s(]/)[0]);
    expect([...new Set(at)].sort()).toEqual(['@container', '@keyframes', '@media']);
    expect(css).not.toMatch(/@(import|layer|property|theme|apply)/);
  });

  it('takes no color from the theme, which may be light', () => {
    const own = [...css.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]);
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] as string);
    const theirs = [...new Set(used)].filter((name) => !own.includes(name));
    expect(theirs.sort()).toEqual(['--family-mono', '--family-sans']);
  });

  it('is handed out by the two routes alone', () => {
    expect(importers()).toEqual(['routes/sign-in.tsx', 'routes/sign-up.tsx']);
  });
});
