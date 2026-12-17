// @vitest-environment node
/**
 * **The share map, drawn for real** (B08-3b, D457): core's SVG through the same rasterizer the send
 * uses (`@resvg/resvg-wasm`, loaded from disk as `groupShareSend` loads it), so a drawing resvg can't
 * read never ships. A long lake, a track, a hazard, the put-in and numbered photos; then the sparse
 * case, pins only.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import {
  SHARE_MAP_HEIGHT,
  SHARE_MAP_SCALE,
  SHARE_MAP_WIDTH,
  type ShareMapInput,
  shareMapFrame,
  shareMapSvg,
} from '@skating/core';
import { beforeAll, describe, expect, test } from 'vitest';

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  await initWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
});

function ring(n: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([-72.15 + 0.05 * Math.cos(a), 43.62 + 0.02 * Math.sin(a) + 0.003 * Math.sin(7 * a)]);
  }
  out.push(out[0] as number[]);
  return out;
}

/** A PNG's size, from its IHDR chunk. */
function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function draw(input: ShareMapInput): Uint8Array {
  const frame = shareMapFrame(input);
  if (!frame) throw new Error('expected a frame');
  const svg = shareMapSvg(input, frame);
  return new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } })
    .render()
    .asPng();
}

describe('the share map, rasterized', () => {
  test('a track with its pins becomes a PNG at twice the image’s size', () => {
    const track: [number, number][] = Array.from({ length: 2000 }, (_, i) => [
      -72.18 + (0.06 * i) / 2000,
      43.615 + 0.004 * Math.sin(i / 100),
    ]);
    const png = draw({
      outline: { type: 'Polygon', coordinates: [ring(3000)] },
      track,
      putIn: track[0] as [number, number],
      hazards: [[-72.15, 43.618]],
      photos: [
        { at: [-72.16, 43.616], n: 1 },
        { at: [-72.14, 43.617], n: 12 },
      ],
    });
    expect([...png.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(pngSize(png)).toEqual({
      width: SHARE_MAP_WIDTH * SHARE_MAP_SCALE,
      height: SHARE_MAP_HEIGHT * SHARE_MAP_SCALE,
    });
    // A real picture, not a blank: water, a track and marks compress to well over a few hundred bytes.
    expect(png.byteLength).toBeGreaterThan(2_000);
  });

  test('a whole-lake map with only a hazard draws too', () => {
    const png = draw({
      outline: { type: 'Polygon', coordinates: [ring(200)] },
      hazards: [[-72.15, 43.62]],
    });
    expect(pngSize(png).width).toBe(SHARE_MAP_WIDTH * SHARE_MAP_SCALE);
  });
});
