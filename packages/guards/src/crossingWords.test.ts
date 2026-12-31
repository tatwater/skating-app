/**
 * **What's said of a hazard somebody answered "healing" has one home** (D3, D64). The stored answer
 * `healing_unsafe` says a danger has healed some, and a crossing has gotten worse. Both apps once turned it
 * into words where they stood, and a crossing another skater had warned about read "Reported healing" on its
 * page and "Healing" in the lake's list. The words are core's, by type (`hazardCopy.ts`, whose own test holds
 * a crossing's apart from a danger's), so no screen may write them itself. "Healed" is the same: a crossing's
 * ridge has closed, and "healed" on it reads as good news.
 *
 * A lint over the source text, not a proof.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  closedWords,
  HAZARD_VERDICTS,
  holdingAnswers,
  ownAnswerLine,
  PASSED_VERDICTS,
  passedVerdictLabel,
  RESHAPE_CLOSED,
  STAYS_UP,
  staysUpLine,
  verdictHelp,
  verdictLabel,
} from '@skating/core';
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

/** Who else says "healed", and why it can't be of a crossing. */
const SAYS_HEALED = new Map([
  ['packages/core/src/hazardCopy.ts', 'the one home'],
  ['packages/core/src/notifications.ts', 'the notice about a danger: a crossing has its own'],
  ['packages/core/src/d3Words.ts', 'the list of words no copy may lean on'],
  [
    'apps/web/src/routes/admin.water.$id.tsx',
    'the old console, of what may be a lake\u2019s own feature',
  ],
]);

/** A badge, a tag, a chip or a sentence that opens on it: in quotes or between tags, never a key or a comment. */
const SAID = /['"`>]\s*(?:Reported healing|Healing)\b/;

/** "Healed" as a word somebody reads: opening with a capital, or after another word. Never the stored `healed`. */
const SAID_HEALED = /['"`>]\s*Healed\b|['"`>][^'"`<>\n]*[\w/]\s+healed\b/;

/** A lock line, or any other, that says of a mark that somebody said it's there. */
const SAID_THERE = /['"`>][^'"`<>\n]*\bsaid it(?:\u2019|\\u2019|')s there\b/;

const filesSaying = (words: RegExp) =>
  WHERE.flatMap((dir) => sources(join(ROOT, dir)))
    .filter((file) =>
      words.test(readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, ' ')),
    )
    .map((file) => file.slice(ROOT.length + 1));

test('no screen words a "healed" answer itself, and none of a crossing\u2019s answers says it', () => {
  const saying = filesSaying(SAID_HEALED);
  expect(saying.filter((file) => !SAYS_HEALED.has(file))).toEqual([]);
  for (const file of SAYS_HEALED.keys()) expect(saying).toContain(file);

  const crossing = 'ridge_crossing';
  const said = [
    ...HAZARD_VERDICTS.flatMap((v) => [
      verdictLabel(v, crossing),
      verdictHelp(v, crossing),
      ownAnswerLine(v, crossing, { day: 'today', isAuthor: false, more: 1 }),
    ]),
    ...PASSED_VERDICTS.map((v) => passedVerdictLabel(v, crossing)),
  ];
  for (const words of said) expect(words).not.toMatch(/\bheal/i);
  expect(verdictLabel('fully_healed', crossing)).toBe('Ridge closed here');
});

test('no screen words a "healing" answer itself: a crossing\u2019s means it has gotten worse', () => {
  const saying = filesSaying(SAID);
  expect(saying.filter((file) => !DANGERS_OWN.has(file))).toEqual([]);
  // It can see the words it's about.
  for (const file of DANGERS_OWN.keys()) expect(saying).toContain(file);
});

/** A danger's words for the same four answers. On a crossing each of them is wrong, or reads as good news. */
const DANGERS_WORDS = /it\u2019s there|still (?:there|here)|\bheal/i;

test('the lines that hold a crossing up, and hold it still, are never a danger\u2019s', () => {
  const type = 'ridge_crossing';
  const said = [
    ...STAYS_UP.flatMap((why) =>
      [undefined, ...holdingAnswers(type)].map((answer) =>
        staysUpLine(why, { type, said: answer }),
      ),
    ),
    ...RESHAPE_CLOSED.map((why) => closedWords(why, { type })),
    // And of the ridge it's on, where it's the crossing that was answered.
    ...RESHAPE_CLOSED.map((why) => closedWords(why, { type: 'pressure_ridge', onCrossing: true })),
  ];
  for (const words of said) expect(words).not.toMatch(DANGERS_WORDS);
  // It can see the words it's about.
  expect(staysUpLine('confirmed', { type: 'thin_ice', said: 'still_there' })).toMatch(
    DANGERS_WORDS,
  );
});

test('no screen writes a lock line of its own', () => {
  expect(filesSaying(SAID_THERE)).toEqual(['packages/core/src/hazardCopy.ts']);
});
