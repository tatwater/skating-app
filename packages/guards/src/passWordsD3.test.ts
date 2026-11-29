/**
 * **D3 over every string the Pre-Season Pass's server can say** (B01-7d, GR50). A pattern is what was
 * reported in past winters, never what will form; a known feature is drawn until someone demotes it,
 * never a promise; the meter counts decisions, never conditions; a done pass, an empty lane or
 * *Nothing to decide* says nothing about any lake. So no string the pass's modules can emit — a
 * refusal a toast carries, an audit reason, a run's log line or detail, a task's left words, a word a
 * row ships — may say or imply that ice is safe, will form, or is clear, expected or due.
 *
 * Read here, not in the convex package (a test that reads the repo is invisible to Turbo's cache
 * there, D236): every string literal and template text in the pass's modules, comments blanked, with
 * the strings that are code (import specifiers, table, index and field names) dropped by shape — a
 * string with no space is an identifier, never a sentence.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../..');

/** The pass's server modules: every sentence it can emit is a literal in one of these. */
const PASS_MODULES = [
  'core/src/passWords.ts',
  'core/src/corpusPass.ts',
  'convex/convex/corpusPass.ts',
  'convex/convex/corpusPasses.ts',
  'convex/convex/lib/corpusPass.ts',
  'convex/convex/lib/corpusTaskKinds/pass.ts',
  'convex/convex/lib/corpusRules/recurrence.ts',
  'convex/convex/lib/corpusRules/promotion.ts',
  'convex/convex/lib/corpusViews/recurrence.ts',
  'convex/convex/lib/corpusViews/promotion.ts',
  'convex/convex/recurrence.ts',
  // A known feature's member pins, linked and cleared after its decision (B01-7d).
  'convex/convex/featureMembers.ts',
  // The left words a pass task carries (`TASK_LEFT.gone`, `.ended`), beside every lane's.
  'convex/convex/lib/corpusTasks.ts',
];

/**
 * The banned stems (GR50, widened from `passWords.test.ts`' words): safety, a surface's fitness, a
 * condition, a prediction. `\b` on the left only where a stem has longer forms (*safely*, *predicted*).
 */
const BANNED =
  /\b(?:safe|safety|safely|unsafe|skat(?:e|)able|thick(?:ness)?|solid|good to go|all clear|open water|conditions?|clear(?:ed)?|expected|due|forms?|forming|will|predict\w*|forecast\w*)\b/i;

/** Every string literal's and template's text in `source`, comments blanked first. */
function stringsOf(source: string): string[] {
  const out: string[] = [];
  const blanked = source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, ' ');
  for (const m of blanked.matchAll(
    /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g,
  )) {
    const text = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, 'N');
    // A string with no space is code (a table, an index, a field, a path, a literal union's member).
    if (/\s/.test(text)) out.push(text);
  }
  return out;
}

test('no sentence the pass’s server can emit says or implies anything about the ice (D3)', () => {
  const offending: string[] = [];
  let sentences = 0;
  for (const rel of PASS_MODULES) {
    for (const text of stringsOf(readFileSync(resolve(ROOT, rel), 'utf8'))) {
      sentences++;
      if (BANNED.test(text)) offending.push(`${rel}: ${text}`);
    }
  }
  expect(offending).toEqual([]);
  // The scan reads what it should: the modules hold dozens of sentences.
  expect(sentences).toBeGreaterThan(40);
});

test('the scan sees a banned sentence in a literal, a template and a double-quoted string', () => {
  const source = [
    "const a = 'This ridge forms here most winters';",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture is source text holding a template.
    'const b = `The lake is clear by ${month}`;',
    'const c = "Ice will be thick";',
    "const d = 'Reported here in most winters';",
    "// const e = 'A comment that says it is safe';",
    "const f = 'by_suppressed';",
  ].join('\n');
  const found = stringsOf(source).filter((s) => BANNED.test(s));
  expect(found).toEqual([
    'This ridge forms here most winters',
    'The lake is clear by N',
    'Ice will be thick',
  ]);
});
