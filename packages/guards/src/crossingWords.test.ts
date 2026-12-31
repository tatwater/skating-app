/**
 * **What's said of a hazard somebody answered "healing" has one home** (D3, D64). The stored answer
 * `healing_unsafe` says a danger has healed some, and a crossing has gotten worse. Both apps once turned it
 * into words where they stood, and a crossing another skater had warned about read "Reported healing" on its
 * page and "Healing" in the lake's list. The words are core's, by type (`hazardCopy.ts`, whose own test holds
 * a crossing's apart from a danger's), so no screen may write them itself.
 *
 * A lint over the source text, not a proof.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const WHERE = ['apps/web/src', 'apps/mobile/src', 'packages/convex/convex', 'packages/core/src'];

/** Where a danger's words are a danger's alone. */
const DANGERS_OWN = new Map([
  ['packages/core/src/hazardCopy.ts', 'the one home'],
  ['apps/web/src/components/kit/map-key.tsx', 'the key to a tone no crossing takes'],
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory())
      return e.name === '_generated' || e.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.(test|stories|testing)\.|Fixtures?\./.test(e.name)
      ? [path]
      : [];
  });
}

/** A badge, a tag, a chip or a sentence that opens on it: in quotes or between tags, never a key or a comment. */
const SAID = /['"`>]\s*(?:Reported healing|Healing)\b/;

test('no screen words a "healing" answer itself: a crossing\u2019s means it has gotten worse', () => {
  const saying = WHERE.flatMap((dir) => sources(join(ROOT, dir)))
    .filter((file) =>
      SAID.test(readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, ' ')),
    )
    .map((file) => file.slice(ROOT.length + 1));
  expect(saying.filter((file) => !DANGERS_OWN.has(file))).toEqual([]);
  // It can see the words it's about.
  for (const file of DANGERS_OWN.keys()) expect(saying).toContain(file);
});
