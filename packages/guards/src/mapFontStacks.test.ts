/**
 * **A map label names its font through `MAP_FONTS`, never by its own string** (D483). The website's
 * map draws its lettering from glyph files on our own storage, and only the stacks recorded in
 * `apps/web/src/lib/mapFonts.ts` were uploaded there; a layer that asked for any other stack would
 * draw its labels in the browser's own fallback face instead. `waterMap.test.ts` walks every layer
 * it can build for a stack that isn't recorded, but it can't reach a layer added inline (the old
 * lake editor's), so this holds the rest: a `text-font` written as a list of strings, or a stack's
 * name in a string anywhere but `mapFonts.ts`, fails.
 *
 * A lint over the source text, not a proof: a name assembled from parts gets past it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { uncommented } from './sourceScan';

const WEB = resolve(__dirname, '../../../apps/web/src');
const HOME = 'lib/mapFonts.ts';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** A `text-font` given as a list that opens with a string: `'text-font': ['Noto Sans Regular']`. */
const LITERAL_TEXT_FONT = /['"]text-font['"]\s*:\s*\[\s*['"`]/g;

/** A glyph stack's name in a string: a face and a weight or style, as the glyph host names them. */
const STACK_NAME =
  /(['"`])(?:Noto Sans|Saira|Open Sans|Arial Unicode MS)[\w ]* (?:Regular|Medium|Italic|Bold|Light|SemiBold|Semibold)\b[^'"`\n]*\1/g;

test('every map label in the web app names its stack through MAP_FONTS', () => {
  const namedBy: string[] = [];
  const wrong: string[] = [];
  for (const file of sources(WEB)) {
    const where = file.slice(WEB.length + 1);
    const code = uncommented(readFileSync(file, 'utf8'));
    for (const m of code.matchAll(/['"]text-font['"]\s*:\s*\[\s*MAP_FONTS\./g)) {
      namedBy.push(`${where}@${m.index}`);
    }
    for (const m of code.matchAll(LITERAL_TEXT_FONT)) wrong.push(`${where}: ${m[0]}`);
    if (where === HOME) continue;
    for (const m of code.matchAll(STACK_NAME)) wrong.push(`${where}: ${m[0]}`);
  }
  // The scan sees the layers it is about: the skater map's, the landmark labels', the review
  // markers' and the old lake editor's.
  for (const file of [
    'components/skater/map/mapLayers.ts',
    'lib/waterMap.ts',
    'lib/reviewMarkers.ts',
    'components/admin/LakeEditorMap.tsx',
  ]) {
    expect(
      namedBy.some((n) => n.startsWith(`${file}@`)),
      file,
    ).toBe(true);
  }
  expect(wrong).toEqual([]);
});

test('the patterns catch what they are for', () => {
  expect("'text-font': ['Noto Sans Regular']".match(LITERAL_TEXT_FONT)).not.toBeNull();
  expect("'text-font': [MAP_FONTS.regular]".match(LITERAL_TEXT_FONT)).toBeNull();
  for (const name of [
    "'Saira Medium'",
    '"Noto Sans Italic"',
    "'Noto Sans Devanagari Regular v1'",
  ]) {
    expect(name.match(STACK_NAME), name).not.toBeNull();
  }
  // The web app's own face, as CSS names it, is not a glyph stack.
  expect("'Saira Variable'".match(STACK_NAME)).toBeNull();
  expect('"500 14px Saira Variable"'.match(STACK_NAME)).toBeNull();
});
