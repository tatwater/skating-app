/**
 * **The convex sources, read as code** — shared by the guards that inventory who writes or deletes
 * a table (`supportMessageWriters`, `emailImageMessageDeleters`, `emailImageTotals`,
 * `profileNameWriters`).
 *
 * `uncommented` blanks comments with a scan that knows strings, template literals and regular
 * expressions, so a `/*` inside a string never hides the code after it; `enclosing` names the
 * top-level declaration an offset sits in. Their own test is `supportMessageWriters.test.ts`'s.
 */

import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The convex functions' directory. */
export const CONVEX = resolve(__dirname, '../../convex/convex');

/** Every non-test source under `dir`, `_generated` left out. */
export function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

/** What may precede a `/` that starts a regular expression rather than divides. */
const BEFORE_REGEX =
  /[(,=:[!&|?{};+\-*%<>~^]$|(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * A source with its comments blanked (same length, line breaks kept), so a mention in prose never
 * counts — and code, strings, template literals and regular expressions kept as they are. One scan,
 * left to right: a `//` or `/*` opens a comment only outside a string, a template's text and a
 * regular expression, and a template's `${…}` is code again, however deeply nested.
 */
export function uncommented(text: string): string {
  const out = text.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  // Open template literals, each with the brace depth of the `${` that left it.
  const templates: number[] = [];
  let braces = 0;
  let i = 0;
  /** Past the template text that starts at `i`: to its closing backtick, or into a `${`. */
  const templateText = () => {
    while (i < text.length) {
      const c = text[i];
      if (c === '\\') i += 2;
      else if (c === '`') {
        i++;
        return;
      } else if (c === '$' && text[i + 1] === '{') {
        templates.push(braces);
        braces++;
        i += 2;
        return;
      } else i++;
    }
  };
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === "'" || c === '"') {
      i++;
      while (i < text.length && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (c === '`') {
      i++;
      templateText();
    } else if (c === '/' && BEFORE_REGEX.test(text.slice(Math.max(0, i - 12), i).trimEnd())) {
      // A regular expression: to its closing `/`, past escapes and any `[…]` class.
      i++;
      let inClass = false;
      while (i < text.length && text[i] !== '\n') {
        const r = text[i];
        if (r === '\\') i++;
        else if (r === '[') inClass = true;
        else if (r === ']') inClass = false;
        else if (r === '/' && !inClass) break;
        i++;
      }
      i++;
    } else {
      if (c === '{') braces++;
      else if (c === '}') {
        braces--;
        if (templates.length > 0 && templates[templates.length - 1] === braces) {
          templates.pop();
          i++;
          templateText();
          continue;
        }
      }
      i++;
    }
  }
  return out.join('');
}

/** A top-level declaration: where one function's text starts. */
export const DECLARATION = /^(?:export )?(?:const|async function|function) (\w+)/gm;

/** The top-level declaration `offset` sits in, by name. */
export function enclosing(text: string, offset: number): string {
  const starts = [...text.matchAll(DECLARATION)].filter((m) => (m.index ?? 0) <= offset);
  return starts.pop()?.[1] ?? '';
}
