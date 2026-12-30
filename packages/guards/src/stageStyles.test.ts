/**
 * **The signed-out stage's styles can't reach a signed-in page** (D537, the founder's condition).
 *
 * The stage lives in the same app as the map and the console, and its styles load in the same
 * document. So everything it draws comes from CSS modules under `components/public/stage/`, and every
 * selector in them starts at a class of the module: nothing there can match an element the stage
 * didn't draw. This holds the files to that, the import to the public pages, and the dark tokens the
 * stage sets for itself to the ones the app's own dark mode has.
 *
 * In `@skating/guards`: it reads another package's source, and a new file there must be seen (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const WEB_SRC = resolve(REPO, 'apps/web/src');
const STAGE = resolve(WEB_SRC, 'components/public/stage');

const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((file) => resolve(dir, file));
const name = (file: string) => relative(REPO, file);

/** Blocks that hold rules, and the one whose contents are never selectors. */
const GROUPS = new Set(['media', 'supports', 'container']);

/** `list` split on the commas outside any bracket or quote. */
function commaParts(list: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const c of list) {
    if (c === '(' || c === '[') depth += 1;
    if (c === ')' || c === ']') depth -= 1;
    if (c === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += c;
  }
  return parts.map((part) => part.trim());
}

/**
 * Every reason `css` could style something outside its own module; empty when it can't. A small
 * reader of its own, strict enough that what it doesn't know is a complaint.
 */
function escapes(css: string): string[] {
  const found: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const open: ('group' | 'keyframes' | 'rule')[] = [];
  let run = '';
  for (const c of text) {
    if (c === ';') {
      const at = /^\s*@([\w-]+)/.exec(run);
      if (at) found.push(`@${at[1]} isn't one the stage may use`);
      run = '';
    } else if (c === '}') {
      open.pop();
      run = '';
    } else if (c === '{') {
      const prelude = run.trim();
      run = '';
      const at = /^@([\w-]+)/.exec(prelude)?.[1];
      if (open.at(-1) === 'keyframes') open.push('rule');
      else if (at === 'keyframes') open.push('keyframes');
      else if (at !== undefined) {
        if (!GROUPS.has(at)) found.push(`@${at} isn't one the stage may use`);
        open.push('group');
      } else {
        if (open.at(-1) === 'rule') found.push(`"${prelude}" is nested in a rule`);
        open.push('rule');
        for (const selector of commaParts(prelude)) {
          if (!/^\.[A-Za-z_]/.test(selector)) found.push(`"${selector}" doesn't start at a class`);
          if (/:(global|root|host)\b/.test(selector)) found.push(`"${selector}" leaves the module`);
          // A sibling of the outermost element is outside it.
          const bare = selector.replace(/\([^)]*\)|\[[^\]]*\]/g, '');
          if (/^[^\s>+~]+\s*[+~]/.test(bare)) found.push(`"${selector}" reaches a sibling`);
        }
      }
    } else run += c;
  }
  return found;
}

/** The custom properties set in the first block whose prelude is `selector`. */
function propertiesIn(css: string, selector: string): Map<string, string> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const start = text.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const body = text.slice(text.indexOf('{', start) + 1, text.indexOf('}', start));
  return new Map(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', m[2]?.trim() ?? '']),
  );
}

describe('the stage’s styles', () => {
  const sheets = filesIn(STAGE).filter((file) => /\.(css|scss|sass|less)$/.test(file));

  it('are CSS modules, every one', () => {
    expect(sheets.map(name)).toContain('apps/web/src/components/public/stage/stage.module.css');
    expect(sheets.filter((file) => !file.endsWith('.module.css')).map(name)).toEqual([]);
  });

  it.each(sheets.map((file) => [name(file), file]))(
    'start every selector at a class of the module: %s',
    (_, file) => {
      expect(escapes(readFileSync(file, 'utf8'))).toEqual([]);
    },
  );

  it.each([
    ['a bare element', 'a { color: red }'],
    ['the root', ':root { --bg: red }'],
    ['the page', 'html, body { margin: 0 }'],
    ['everything', '* { margin: 0 }'],
    ['an attribute', '[data-surface] { color: red }'],
    ['a global escape', '.stage :global(.dark) { color: red }'],
    ['one bad selector in a list', '.stage, main { color: red }'],
    ['one inside a media query', '@media (min-width: 1px) { body { margin: 0 } }'],
    ['a sibling of the stage', '.stage + div { color: red }'],
    ['a rule in a rule', '.stage { .x { color: red } }'],
    ['a font for the whole page', '@font-face { font-family: X }'],
    ['a registered property', '@property --k { syntax: "*" }'],
    ['another sheet', '@import "x.css";'],
  ])('would be caught reaching %s', (_, css) => {
    expect(escapes(css)).not.toEqual([]);
  });

  it('allow what stays inside', () => {
    const css = `
      /* a { } */
      @keyframes in { from { opacity: 0 } 50% { opacity: 1 } }
      @media (min-width: 1px) { @supports (color: red) { .a:not(.b, main) > p, .a td + td { color: red } } }
    `;
    expect(escapes(css)).toEqual([]);
  });

  it('are imported by the public pages alone', () => {
    const users = filesIn(WEB_SRC)
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /from '[^']*stage\/[^']*\.css'|stage\.module\.css'/.test(readFileSync(file, 'utf8')),
      )
      .map(name);
    expect(users.length).toBeGreaterThan(0);
    expect(users.filter((file) => !file.startsWith('apps/web/src/components/public/'))).toEqual([]);
  });

  it('set every token the app’s themes disagree on, to its dark value', () => {
    const tokens = readFileSync(resolve(REPO, 'packages/design/_generated/tokens.css'), 'utf8');
    const themed = (mode: string) =>
      propertiesIn(tokens, `:root[data-surface="skater"][data-mode="${mode}"]`);
    const [dark, light] = [themed('dark'), themed('light')];
    const stage = propertiesIn(readFileSync(resolve(STAGE, 'stage.module.css'), 'utf8'), '.stage');
    // The map's own colors aside: no map is ever drawn on the stage.
    const differ = [...dark].filter(
      ([token, value]) => light.get(token) !== value && !/^--(depth|map)-/.test(token),
    );
    expect(differ.length).toBeGreaterThan(20);
    expect(Object.fromEntries(differ.map(([token]) => [token, stage.get(token)]))).toEqual(
      Object.fromEntries(differ),
    );
  });
});
