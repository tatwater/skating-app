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
import { D3_MUST_CATCH, d3Banned } from '@skating/core';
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
  // Known features and hazard Unmerge: the demote's and reactivate's refusals and records, the lane's
  // rule and rows, the re-merge's refusals (S9's).
  'convex/convex/bodyFeatures.ts',
  'convex/convex/lib/corpusViews/knownFeatures.ts',
  'convex/convex/lib/corpusRules/knownFeatures.ts',
  'convex/convex/lib/hazardMerge.ts',
  // The console's words for the three lanes, the group, the Overview row and the status bar. (The
  // Hazards tab's words module and the audit labels hold years of copy older than the pass — report
  // counts, D3's own disclaimers — so 7d's lines in them are held by name, in the web's
  // `b01-7d-words.test.tsx`.)
  '../apps/web/src/components/admin/corpus/pass/passWords.ts',
  '../apps/web/src/components/admin/corpus/handlers/Recurrence/recurrenceWords.ts',
  '../apps/web/src/components/admin/corpus/handlers/Promotion/promotionWords.ts',
  '../apps/web/src/components/admin/corpus/handlers/Features/featureWords.ts',
  '../apps/web/src/components/admin/corpus/words/corpusWords.ts',
  '../apps/web/src/components/admin/overview/overviewStatus.tsx',
];

/** Every string literal's and template's text in `source`, comments blanked first. */
function stringsOf(source: string): string[] {
  const out: string[] = [];
  const blanked = source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, ' ');
  for (const m of blanked.matchAll(
    /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g,
  )) {
    const text = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, 'N');
    // A string with no space is code (a table, an index, a field, a path, a literal union's member) —
    // unless it is one capitalized word, the shape of a label or a short summary (*None*, *Ended*,
    // *Stale*): those are words a screen draws, and a one-word *Clear* or *Safe* must not pass.
    if (/\s/.test(text) || /^[A-Z][a-z]+[.!?]?$/.test(text)) out.push(text);
  }
  return out;
}

test('no sentence the pass’s server can emit says or implies anything about the ice (D3)', () => {
  const offending: string[] = [];
  let sentences = 0;
  for (const rel of PASS_MODULES) {
    for (const text of stringsOf(readFileSync(resolve(ROOT, rel), 'utf8'))) {
      sentences++;
      const banned = d3Banned(text);
      if (banned !== null) offending.push(`${rel}: ${text} (${banned.source})`);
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
    "const g = 'Clear';",
    "const h = 'None';",
  ].join('\n');
  const found = stringsOf(source).filter((s) => d3Banned(s) !== null);
  expect(found).toEqual([
    'This ridge forms here most winters',
    'The lake is clear by N',
    'Ice will be thick',
    'Clear',
  ]);
});

test('the one list (core’s d3Words) still bites: each phrase D3 bans is caught', () => {
  for (const bad of D3_MUST_CATCH) expect(d3Banned(bad), bad).not.toBeNull();
});
