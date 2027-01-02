// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the strings are shell source, whose ${…} is bash's
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FrameBodyStats, frameSourceHint, frameSourceLabel } from '@skating/core';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The infrared pictures (`reflectance.sh`, `compose_picture` in `cut-granule.sh`). The offset rule is
 * run for real; the picture itself needs GDAL, which CI doesn't have, so its two rules are proven by
 * cutting real granules (the README's *The infrared pictures*).
 */
const IMAGERY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name: string) => readFileSync(join(IMAGERY, name), 'utf8');
const CUTTER = read('cut-granule.sh');

const dir = mkdtempSync(join(tmpdir(), 'reflectance-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What `reflectance_offset nir` prints for an item with this flag and this listed offset. */
function offsetFor(applied: boolean | undefined, listed: number | undefined): string {
  const item = join(dir, 'item.json');
  writeFileSync(
    item,
    JSON.stringify({
      properties: applied === undefined ? {} : { 'earthsearch:boa_offset_applied': applied },
      assets: { nir: { 'raster:bands': [listed === undefined ? {} : { offset: listed }] } },
    }),
  );
  return execFileSync(
    'bash',
    [
      '-euo',
      'pipefail',
      '-c',
      'source "$1"; reflectance_offset nir "$2"',
      '_',
      join(IMAGERY, 'reflectance.sh'),
      item,
    ],
    { encoding: 'utf8' },
  ).trim();
}

describe('the reflectance offset', () => {
  it('⚠ is never taken off twice: applied already means nothing is left to apply', () => {
    expect(offsetFor(true, -0.1)).toBe('0');
  });

  it('is the listed one when the pixels still carry it', () => {
    expect(offsetFor(false, -0.1)).toBe('-0.1');
    expect(offsetFor(undefined, -0.1)).toBe('-0.1');
  });

  it('is zero before ESA added one', () => {
    expect(offsetFor(false, 0)).toBe('0');
  });

  it('is nothing when the item won’t say, so the caller skips rather than guesses', () => {
    expect(offsetFor(true, undefined)).toBe('');
    expect(offsetFor(false, undefined)).toBe('');
  });

  it('⚠ is asked for in one place: nothing in the cutter reads the listed offset itself', () => {
    expect(CUTTER).not.toMatch(/raster:bands"\]\[0\]\.offset/);
  });
});

describe('the cutter and the apps agree on the pictures', () => {
  const composed = [...CUTTER.matchAll(/^\s+emit_picture (\w+) /gm)].map((m) => m[1] as string);

  it('composes false color and shortwave', () => {
    expect(composed).toEqual(['falsecolor', 'shortwave']);
  });

  it('uploads exactly the pictures it composes', () => {
    const loops = [...CUTTER.matchAll(/for picture in ([\w ]+); do/g)].map((m) => m[1]);
    expect(loops).toEqual(['falsecolor shortwave']);
  });

  it('⚠ finishes one picture before it starts the next, and after true color, or a big cut crawls', () => {
    const at = (text: string) => {
      const found = CUTTER.indexOf(text);
      expect(found, text).toBeGreaterThan(-1);
      return found;
    };
    const first = at('    emit_picture falsecolor');
    expect(at('stage tile_visual')).toBeLessThan(first);
    expect(at('  rm -f scene.tif')).toBeLessThan(first);
    expect(at('stage tile_scl')).toBeLessThan(first);
    const emit = CUTTER.slice(at('emit_picture() {'), at('mark_nothing_to_cut() {'));
    expect(emit.indexOf('compose_picture')).toBeLessThan(emit.indexOf('tile_picture'));
    // Its bands go before it's tiled, and its raster after.
    expect(CUTTER).toContain('rm -f "$1.tif" "$2.tif" "$3.tif"');
    expect(CUTTER).toMatch(/rm -rf .*"\$\{name\}-rgb\.tif"/);
  });

  it('times each warp under its picture’s name, since the two share bands and a repeat replaces the first', () => {
    expect(CUTTER).toContain('stage "warp_${name}_${band}"');
    expect(CUTTER).toContain('warp_band "$name" "$band"');
  });

  it('⚠ starts without an earlier cut’s bands and pictures, which it would take as its own', () => {
    const transform = CUTTER.slice(CUTTER.indexOf('transform_granule() {'));
    const start = transform.slice(0, transform.indexOf('asset_href visual'));
    const bands = [...CUTTER.matchAll(/^\s+emit_picture \w+ (.+)$/gm)].flatMap((m) =>
      (m[1] as string).split(' '),
    );
    expect(bands).toContain('swir22');
    for (const band of bands) expect(start).toContain(` ${band}.tif`);
    for (const name of composed) {
      expect(start).toContain(` ${name}-rgb.tif`);
      expect(start).toContain(` ${name}.pmtiles`);
    }
  });

  it('a fan-out passes the cutter’s picture switches on to its Machines', () => {
    const switches = [...new Set([...CUTTER.matchAll(/\$\{(EMIT_\w+):-1\}/g)].map((m) => m[1]))];
    expect(switches).toContain('EMIT_INFRARED_FRAMES');
    for (const name of switches) {
      expect(read('fan-out.sh')).toContain(`\${${name}:+--env "${name}=$${name}"}`);
    }
  });

  it('⚠ every picture has a name and a how-to-read line, or a skater sees its raw id', () => {
    for (const band of composed) {
      expect(frameSourceLabel(band)).not.toBe(band);
      expect(frameSourceHint(band)).not.toBeNull();
    }
  });

  it('⚠ the image carries every script the cutter runs', () => {
    const dockerfile = read('Dockerfile');
    const scripts = new Set(
      [...CUTTER.matchAll(/\/usr\/local\/bin\/([\w-]+\.py)/g)].map((m) => m[1]),
    );
    expect(scripts).toContain('reflectance-rgb.py');
    for (const name of [...scripts, 'cut-log.sh', 'reflectance.sh']) {
      expect(dockerfile).toContain(`COPY ${name} /usr/local/bin/${name}`);
    }
  });
});

/**
 * `zonal-ndsi.py` needs GDAL too, so its snow rule is read rather than run. Tried by hand on a window of
 * the 2026-12-17 Champlain pass, it takes 357 of the 405,416 pixels ESA calls water for snow; a score of
 * 0.4 alone takes 378,902.
 */
describe('the snow count', () => {
  const ndsi = read('zonal-ndsi.py');

  it('⚠ asks for a high score and a bright pixel, or open water counts as snow', () => {
    expect(ndsi).toMatch(/^SNOW_NDSI = 0\.4$/m);
    expect(ndsi).toMatch(/^SNOW_MIN_GREEN = 0\.1$/m);
    expect(ndsi).toContain('(ndsi >= SNOW_NDSI) & (g[ok] >= SNOW_MIN_GREEN)');
  });

  it('⚠ goes out under the name the apps read, or every pass says it needs cutting again', () => {
    const field: keyof FrameBodyStats = 'ndsiSnowPixels';
    expect(ndsi).toContain(`"${field}": int(snow[zone]) if n > 0 else None`);
  });
});
