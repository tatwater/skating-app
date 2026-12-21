// @vitest-environment node
/**
 * **The share map, drawn for real** (B08-3b, D462): core's SVG through the same rasterizer the send
 * uses (`mapImages.rasterize`, its WebAssembly loaded from disk and the two fonts bundled), so a
 * drawing resvg can't read never ships. A long lake, a track, a hazard, the put-in and numbered photos; then the sparse
 * case, pins only.
 */

import { Resvg } from '@resvg/resvg-wasm';
import {
  SHARE_MAP_HEIGHT,
  SHARE_MAP_SCALE,
  SHARE_MAP_WIDTH,
  type ShareMapInput,
  shareMapFrame,
  shareMapSvg,
} from '@skating/core';
import { beforeAll, describe, expect, test } from 'vitest';
import { NOTO_FONT_BASE64, SAIRA_FONT_BASE64 } from '../fonts/renderFontData';
import { rasterize } from './mapImages';

// The rasterizer's WebAssembly, loaded once as the server loads it (`mapImages.rasterize`).
beforeAll(async () => {
  await rasterize('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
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

// ── The device credit (B09 §6.3) ─────────────────────────────────────────────────────────────────

const FONTS = [SAIRA_FONT_BASE64, NOTO_FONT_BASE64].map(
  (b64) => new Uint8Array(Buffer.from(b64, 'base64')),
);

/** The map with a credit, as RGBA pixels, through the fonts the server bundles. */
function pixels(input: ShareMapInput): { data: Uint8Array; width: number } {
  const frame = shareMapFrame(input);
  if (!frame) throw new Error('expected a frame');
  const image = new Resvg(shareMapSvg(input, frame), {
    fitTo: { mode: 'original' },
    font: { fontBuffers: FONTS, defaultFontFamily: 'Saira' },
  }).render();
  return { data: image.pixels, width: image.width };
}

const TRACK: [number, number][] = Array.from({ length: 300 }, (_, i) => [
  -72.18 + (0.06 * i) / 300,
  43.615 + 0.004 * Math.sin(i / 30),
]);
const withCredit = (model?: string): ShareMapInput => ({
  outline: { type: 'Polygon', coordinates: [ring(300)] },
  track: TRACK,
  putIn: TRACK[0] as [number, number],
  credit: { maker: 'garmin', ...(model !== undefined ? { model } : {}) },
});

/** Dark pixels (the tag's and the model's ink) in a box of CSS px, at the map's scale. */
function inkIn(
  img: { data: Uint8Array; width: number },
  box: { x0: number; x1: number; y0: number; y1: number },
): number {
  let n = 0;
  for (let y = box.y0 * SHARE_MAP_SCALE; y < box.y1 * SHARE_MAP_SCALE; y++) {
    for (let x = box.x0 * SHARE_MAP_SCALE; x < box.x1 * SHARE_MAP_SCALE; x++) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i] ?? 255) < 80 && (img.data[i + 1] ?? 255) < 80) n++;
    }
  }
  return n;
}

describe('the device credit, drawn', () => {
  /** The plate's box at the bottom left (inset 12, 47 tall), in CSS px. */
  const PLATE = { x0: 14, x1: 160, y0: SHARE_MAP_HEIGHT - 57, y1: SHARE_MAP_HEIGHT - 14 };

  test('a white plate at the bottom left carries the tag and the model in ink', () => {
    const img = pixels(withCredit('fēnix 8'));
    // The plate's corner is white.
    const i = ((PLATE.y0 + 2) * SHARE_MAP_SCALE * img.width + (PLATE.x0 + 1) * SHARE_MAP_SCALE) * 4;
    expect([img.data[i], img.data[i + 1], img.data[i + 2]]).toEqual([255, 255, 255]);
    const withModel = inkIn(img, PLATE);
    const markOnly = inkIn(pixels(withCredit()), PLATE);
    expect(markOnly).toBeGreaterThan(200);
    // The model's letters add ink of their own.
    expect(withModel).toBeGreaterThan(markOnly + 200);
  });

  test('an accented name typed precomposed or with a combining mark draws the same picture', async () => {
    const precomposed = 'f\u0113nix 8';
    const combining = 'fe\u0304nix 8';
    expect(precomposed).not.toBe(combining);
    const frame = shareMapFrame(withCredit());
    if (!frame) throw new Error('expected a frame');
    const a = await rasterize(shareMapSvg(withCredit(precomposed), frame));
    const b = await rasterize(shareMapSvg(withCredit(combining), frame));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  test('a name Saira can’t write is set in Noto; one neither can is the mark alone', () => {
    const greek = inkIn(pixels(withCredit('Forerunner Ωμέγα')), PLATE);
    const markOnly = inkIn(pixels(withCredit()), PLATE);
    expect(greek).toBeGreaterThan(markOnly + 200);
    expect(inkIn(pixels(withCredit('\u4f73\u660e 8')), PLATE)).toBe(markOnly);
  });
});
