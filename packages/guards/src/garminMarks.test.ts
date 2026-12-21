/**
 * **The generated lettering and the maker's marks match the files they were made from.**
 *
 * The server's map images draw text from `packages/convex/fonts/renderFontData.ts` (each font's
 * bytes) and lay it out from `packages/core/src/mapLettering.ts` (each font's advances), both written
 * by `scripts/renderFonts/cut.sh` from the TTFs beside them. Garmin's marks are drawn from
 * `packages/core/src/marks/garmin/index.ts`, which carries the folder's PNGs as base64, and the
 * folder's README records each PNG's SHA-256 as downloaded, so a mark that was edited, recolored or
 * recompressed fails here. A font replaced without rerunning the script would draw one width and
 * lay out another, and a mark replaced without updating the module would draw the old one.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GARMIN_MARKS } from '@skating/core';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const FONTS = resolve(ROOT, 'packages/convex/fonts');
const MARKS = resolve(ROOT, 'packages/core/src/marks/garmin');

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A constant's string literal from a generated module: `export const NAME =\n  '…';`. */
function literal(source: string, name: string): string {
  const match = new RegExp(`export const ${name} =\\s*'([^']*)';`).exec(source);
  if (!match) throw new Error(`${name} not found`);
  return match[1] as string;
}

function numberConst(source: string, name: string): number {
  const match = new RegExp(`export const ${name} = (-?\\d+);`).exec(source);
  if (!match) throw new Error(`${name} not found`);
  return Number(match[1]);
}

// ── A TTF's few tables, read as fontTools reads them for the script ───────────────────────────────

interface FontFacts {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  advances: Map<number, number>;
}

function readFont(bytes: Buffer): FontFacts {
  const tables = new Map<string, number>();
  const count = bytes.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    tables.set(bytes.toString('latin1', at, at + 4), bytes.readUInt32BE(at + 8));
  }
  const table = (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`no ${tag} table`);
    return at;
  };
  const head = table('head');
  const hhea = table('hhea');
  const hmtx = table('hmtx');
  const metrics = bytes.readUInt16BE(hhea + 34);
  const advanceOf = (glyph: number) => bytes.readUInt16BE(hmtx + 4 * Math.min(glyph, metrics - 1));

  // The best Unicode map, as fontTools' getBestCmap picks it: (3,10) format 12, else (3,1) format 4.
  const cmap = table('cmap');
  const subtables = new Map<string, number>();
  for (let i = 0; i < bytes.readUInt16BE(cmap + 2); i++) {
    const at = cmap + 4 + i * 8;
    subtables.set(
      `${bytes.readUInt16BE(at)},${bytes.readUInt16BE(at + 2)}`,
      cmap + bytes.readUInt32BE(at + 4),
    );
  }
  const glyphs = new Map<number, number>();
  const full = subtables.get('3,10');
  const bmp = subtables.get('3,1');
  if (full !== undefined && bytes.readUInt16BE(full) === 12) {
    const groups = bytes.readUInt32BE(full + 12);
    for (let i = 0; i < groups; i++) {
      const at = full + 16 + i * 12;
      const start = bytes.readUInt32BE(at);
      const end = bytes.readUInt32BE(at + 4);
      const glyph = bytes.readUInt32BE(at + 8);
      for (let cp = start; cp <= end; cp++) glyphs.set(cp, glyph + cp - start);
    }
  } else if (bmp !== undefined && bytes.readUInt16BE(bmp) === 4) {
    const segments = bytes.readUInt16BE(bmp + 6) / 2;
    const ends = bmp + 14;
    const starts = ends + 2 * segments + 2;
    const deltas = starts + 2 * segments;
    const offsets = deltas + 2 * segments;
    for (let s = 0; s < segments; s++) {
      const start = bytes.readUInt16BE(starts + 2 * s);
      const end = bytes.readUInt16BE(ends + 2 * s);
      const delta = bytes.readInt16BE(deltas + 2 * s);
      const offset = bytes.readUInt16BE(offsets + 2 * s);
      for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
        let glyph: number;
        if (offset === 0) glyph = (cp + delta) & 0xffff;
        else {
          const raw = bytes.readUInt16BE(offsets + 2 * s + offset + 2 * (cp - start));
          glyph = raw === 0 ? 0 : (raw + delta) & 0xffff;
        }
        if (glyph !== 0) glyphs.set(cp, glyph);
      }
    }
  } else throw new Error('no Unicode cmap');

  const advances = new Map<number, number>();
  for (const [cp, glyph] of glyphs) advances.set(cp, advanceOf(glyph));
  return {
    unitsPerEm: bytes.readUInt16BE(head + 18),
    ascent: bytes.readInt16BE(hhea + 4),
    descent: -bytes.readInt16BE(hhea + 6),
    advances,
  };
}

function parseAdvances(runs: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const run of runs.split(';')) {
    const [first, list] = run.split(':') as [string, string];
    let cp = Number.parseInt(first, 36);
    for (const adv of list.split(',')) out.set(cp++, Number.parseInt(adv, 36));
  }
  return out;
}

describe('the map lettering matches the fonts the renderer loads', () => {
  const data = readFileSync(resolve(FONTS, 'renderFontData.ts'), 'utf8');
  const lettering = readFileSync(resolve(ROOT, 'packages/core/src/mapLettering.ts'), 'utf8');

  for (const [key, file] of [
    ['SAIRA', 'Saira-SemiBold.ttf'],
    ['NOTO', 'NotoSans-SemiBold.ttf'],
  ] as const) {
    test(`${file}: the renderer's bytes, and the layout's measures`, () => {
      const bytes = readFileSync(resolve(FONTS, file));
      expect(Buffer.from(literal(data, `${key}_FONT_BASE64`), 'base64').equals(bytes)).toBe(true);
      expect(data).toContain(`\`${file}\`, SHA-256 \`${sha256(bytes)}\``);

      const font = readFont(bytes);
      expect(numberConst(lettering, `${key}_UNITS_PER_EM`)).toBe(font.unitsPerEm);
      expect(numberConst(lettering, `${key}_ASCENT`)).toBe(font.ascent);
      expect(numberConst(lettering, `${key}_DESCENT`)).toBe(font.descent);
      expect(parseAdvances(literal(lettering, `${key}_ADVANCES`))).toEqual(font.advances);
    });
  }

  test('each font ships with its license', () => {
    for (const file of ['Saira-OFL.txt', 'Noto-OFL.txt']) {
      expect(readFileSync(resolve(FONTS, file), 'utf8')).toMatch(/SIL OPEN FONT LICENSE/i);
    }
  });
});

describe("Garmin's marks are the files as downloaded", () => {
  const readme = readFileSync(resolve(MARKS, 'README.md'), 'utf8');
  const recorded = new Map(
    [...readme.matchAll(/^([0-9a-f]{64}) {2}(\S+\.png)$/gm)].map((m) => [m[2], m[1]]),
  );

  const files: Record<keyof typeof GARMIN_MARKS, string> = {
    tagBlack: 'garmin-tag-black.png',
    tagWhite: 'garmin-tag-white.png',
    connectTile240: 'garmin-connect-tile-240.png',
    connectTile480: 'garmin-connect-tile-480.png',
  };

  test('every mark in the module has its file, and every file its SHA-256 in the README', () => {
    expect(Object.keys(GARMIN_MARKS).sort()).toEqual(Object.keys(files).sort());
    expect([...recorded.keys()].sort()).toEqual(Object.values(files).sort());
  });

  for (const [name, file] of Object.entries(files) as [keyof typeof GARMIN_MARKS, string][]) {
    test(`${name} is ${file}, unaltered`, () => {
      const bytes = readFileSync(resolve(MARKS, file));
      expect(sha256(bytes)).toBe(recorded.get(file));
      const mark = GARMIN_MARKS[name];
      expect(Buffer.from(mark.base64, 'base64').equals(bytes)).toBe(true);
      // A PNG's IHDR: width and height at bytes 16 and 20.
      expect(mark.width).toBe(bytes.readUInt32BE(16));
      expect(mark.height).toBe(bytes.readUInt32BE(20));
    });
  }
});
