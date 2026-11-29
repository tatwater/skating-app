/**
 * **The run vocabulary is said twice, and the two must agree** (B01-7a). `importRuns.kind` and
 * `importRuns.scope.pass` are validated by `IMPORT_RUN_KINDS` and `IMPORT_RUN_SCOPES` in the Convex
 * package, and re-declared as `ImportRunKind` and `ImportRunScopePass` in `@skating/run-log` — on
 * purpose, so a loader compiles without `_generated` (see `scripts/run-log/src/types.ts`). A member
 * on one side only is a loader that type-checks and is refused by the deployment, or a validator
 * member no loader can send; neither shows until a campaign is running.
 *
 * Read off disk, so it lives here (D236): the two files are in two packages.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const ENUMS = readFileSync(resolve(REPO, 'packages/convex/convex/lib/enums.ts'), 'utf8');
const TYPES = readFileSync(resolve(REPO, 'scripts/run-log/src/types.ts'), 'utf8');

/**
 * The string members of a declaration, read line by line from its first line: comment lines are
 * skipped (a doc comment may hold a `;` or a quoted word), and the first code line ending in `;`
 * closes it.
 */
function declarationMembers(source: string, opener: string, file: string): string[] {
  const lines = source.split('\n');
  const at = lines.findIndex((l) => l.startsWith(opener));
  if (at === -1) throw new Error(`${opener} not found in ${file}`);
  const found: string[] = [];
  for (const raw of lines.slice(at)) {
    const line = raw.trim();
    if (line.startsWith('/*') || line.startsWith('*') || line.startsWith('//')) continue;
    const code = line.replace(/\/\/.*$/, '');
    for (const m of code.matchAll(/'([^']+)'/g)) found.push(m[1] as string);
    if (code.endsWith(';')) break;
  }
  return found.sort();
}

const constMembers = (name: string) =>
  declarationMembers(ENUMS, `export const ${name} = [`, 'enums.ts');
const unionMembers = (name: string) =>
  declarationMembers(TYPES, `export type ${name} =`, "run-log's types.ts");

test('every run kind the deployment accepts is one a loader can name, and no other', () => {
  const kinds = constMembers('IMPORT_RUN_KINDS');
  expect(kinds.length).toBeGreaterThan(20);
  expect(unionMembers('ImportRunKind')).toEqual(kinds);
});

test('every scope pass the deployment accepts is one a loader can name, and no other', () => {
  const passes = constMembers('IMPORT_RUN_SCOPES');
  expect(passes).toContain('full-canonical');
  expect(unionMembers('ImportRunScopePass')).toEqual(passes);
});

/**
 * **Every loader names a kind the deployment accepts** (B01-7c, GR29): each `new RunLogger({` in the
 * scripts names its `kind:` by literal, and that literal is a member of `IMPORT_RUN_KINDS` — so a
 * loader added with a kind no deployment knows (the email mention counts' `mention_counts` was the
 * last to land) fails here, not on its first real run. The mention counts are a derived run by hand:
 * scope `derived`, and the campaign's pass environment handed none.
 */
test('every loader’s run kind is one the deployment accepts; the mention counts are derived, never a pass', () => {
  const kinds = constMembers('IMPORT_RUN_KINDS');
  const SCRIPTS = resolve(REPO, 'scripts');
  const loaders: { file: string; kind: string }[] = [];
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = resolve(dir, e.name);
      if (e.isDirectory())
        return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
    });
  for (const file of walk(SCRIPTS)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/new RunLogger\(\{[\s\S]*?\bkind: '([a-z_]+)'/g)) {
      loaders.push({ file, kind: m[1] as string });
    }
  }
  expect(loaders.length).toBeGreaterThan(5);
  expect(loaders.filter((l) => !kinds.includes(l.kind))).toEqual([]);
  const mentions = readFileSync(resolve(SCRIPTS, 'etl/src/loadMentions.ts'), 'utf8');
  expect(mentions).toMatch(/kind: 'mention_counts'/);
  expect(mentions).toMatch(/scope: \{ pass: 'derived', complete: true \}/);
  expect(mentions).toMatch(/env: \{\}/);
  expect(kinds).toContain('mention_counts');
});
