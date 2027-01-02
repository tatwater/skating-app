/**
 * The tile contract — `tile.sh`'s flags against the constants the clients read (A06b).
 *
 * `feature.ts` pins the *properties* on every line. This pins the two things that are not properties
 * and that live on the other side of a language boundary: the tippecanoe layer name and the zoom
 * range. Both are a shell script agreeing with a TypeScript constant by convention alone, and both
 * fail in the same silent way everything in this phase fails — the tiles build, the app runs, and the
 * lake renders flat, which is indistinguishable from a lake no agency ever surveyed.
 *
 * Reading the script rather than duplicating its numbers is the point. A test asserting `9 === 9`
 * against a copy would pass forever after someone edited the script.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BAND_SOURCE_LAYER,
  CONTOUR_EVERY_LAKE_ZOOM,
  CONTOUR_MIN_ZOOM,
  CONTOUR_SOURCE_LAYER,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { ALL_LAKES_MIN_ZOOM, WIDE_MIN_ZOOM } from './wide';

const TILE_SH = readFileSync(join(import.meta.dirname, '..', 'tile.sh'), 'utf8');

/**
 * The script with its comments removed.
 *
 * Not a nicety: `tile.sh` documents every flag it passes *and* the flag it deliberately does not, so
 * matching against the whole file finds the prose before the command — `--layer=bathymetry\`` with
 * the closing backtick attached, and the `--drop-fraction-as-needed` the script exists to reject.
 */
const COMMANDS = TILE_SH.split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

/** One `tippecanoe` run: from its name to the file it reads. */
function run(input: string): string {
  const end = COMMANDS.search(new RegExp(`^\\s*${input.replaceAll('.', '\\.')}$`, 'm'));
  if (end === -1) throw new Error(`tile.sh no longer tiles ${input}`);
  return COMMANDS.slice(COMMANDS.lastIndexOf('tippecanoe', end), end);
}

function flag(command: string, name: string): string {
  const match = command.match(new RegExp(`--${name}=([^\\s\\\\]+)`));
  if (!match?.[1]) throw new Error(`tile.sh no longer passes --${name}`);
  return match[1];
}
const zooms = (command: string) =>
  ['minimum-zoom', 'maximum-zoom'].map((name) => Number(flag(command, name)));

const LINES = run('contours.geojsonl');
const BANDS = run('bands.geojsonl');
const WIDE_LINES = run('wide-contours.geojsonl');
const WIDE_BANDS = run('wide-bands.geojsonl');

describe('tile.sh', () => {
  it('names the layers the clients read', () => {
    // A mismatch here means the source mounts, the filter runs, and nothing is ever drawn.
    for (const lines of [LINES, WIDE_LINES])
      expect(flag(lines, 'layer')).toBe(CONTOUR_SOURCE_LAYER);
    for (const bands of [BANDS, WIDE_BANDS]) expect(flag(bands, 'layer')).toBe(BAND_SOURCE_LAYER);
  });

  it('starts at the zoom the clients start drawing at, and every lake at the one they count on', () => {
    // A client floor below the tiles' asks for some that were never made, and the lake renders flat.
    expect(zooms(WIDE_LINES)[0]).toBe(CONTOUR_MIN_ZOOM);
    expect(zooms(LINES)[0]).toBe(CONTOUR_EVERY_LAKE_ZOOM);
    expect([WIDE_MIN_ZOOM, ALL_LAKES_MIN_ZOOM]).toEqual([
      CONTOUR_MIN_ZOOM,
      CONTOUR_EVERY_LAKE_ZOOM,
    ]);
  });

  it('stops the wide tiles just short of the rest, so neither has a gap or writes over the other', () => {
    expect(zooms(WIDE_LINES)[1]).toBe((zooms(LINES)[0] as number) - 1);
    expect(zooms(LINES)[1]).toBe(14);
  });

  it('asks what the wide tiles need before it clears the last build, and says what they go onto', () => {
    const asks = [...COMMANDS.matchAll(/run pick-wide(.*)$/gm)];
    expect(asks.map((ask) => ask[1]?.trim())).toEqual(['--onto "$ONTO"', '']);
    for (const ask of asks) expect(ask.index).toBeLessThan(COMMANDS.indexOf('rm -f'));
  });

  it('drops none of a wide lake’s lines or bands', () => {
    for (const wide of [WIDE_LINES, WIDE_BANDS]) {
      expect(wide).not.toMatch(/--(drop|coalesce)-[a-z-]*as-needed/);
      expect(wide).toContain('--no-tile-size-limit');
      expect(wide).toContain('--no-feature-limit');
    }
  });

  it('drops the densest tiles rather than thinning everywhere', () => {
    // `--drop-fraction-as-needed` would thin sparse lakes too — degrading exactly the lakes with the
    // least data to spare, which under D82 is the one direction this layer must not fail in.
    expect(LINES).toContain('--drop-densest-as-needed');
    expect(COMMANDS).not.toContain('--drop-fraction-as-needed');
  });
});

describe('tile.sh — the bands layer (B03 §2)', () => {
  it('covers the same zooms as the lines, so a lake never has lines without its fill', () => {
    expect(zooms(BANDS)).toEqual(zooms(LINES));
    expect(zooms(WIDE_BANDS)).toEqual(zooms(WIDE_LINES));
  });

  it('never drops a band, since a missing band reads as a different depth', () => {
    expect(BANDS).not.toMatch(/--drop-[a-z-]*as-needed/);
    expect(BANDS).not.toMatch(/--coalesce-[a-z-]*as-needed/);
    expect(BANDS).toContain('--no-tile-size-limit');
  });

  it('simplifies shared edges once, so no sliver opens between two bands', () => {
    for (const bands of [BANDS, WIDE_BANDS]) expect(bands).toContain('--detect-shared-borders');
  });

  it('joins the two layers without tile-join dropping an oversized tile', () => {
    expect(COMMANDS).toMatch(/tile-join[\s\S]*-pk/);
  });
});
