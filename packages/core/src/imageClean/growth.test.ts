/**
 * **`cleanImage` holds every output to its input plus {@link MAX_CLEAN_GROWTH}**, whatever the
 * cleaner wrote. No cleaner grows a file that far (a rebuilt profile is at most 28 KiB), so the cap
 * can only be reached here, with the PNG cleaner swapped for one that answers a small input with a
 * large, valid cleaned file.
 */

import { expect, it, vi } from 'vitest';

const swap = vi.hoisted(() => ({ to: null as Uint8Array | null }));

vi.mock('./png', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./png')>();
  return { ...actual, cleanPng: (b: Uint8Array) => actual.cleanPng(swap.to ?? b) };
});

import { latin1, MAX_CLEAN_GROWTH } from './bytes';
import { cleanImage } from './index';
import { honestPng } from './testing/attacks';
import { PNG_SIG } from './testing/containerMakers';

/** `n` bytes that sniff as a PNG: its signature and an IHDR's type, and zeros. */
function pngOfLength(n: number): Uint8Array {
  const b = new Uint8Array(n);
  b.set(PNG_SIG);
  b.set(latin1('IHDR'), 12);
  return b;
}

it('keeps an output up to MAX_CLEAN_GROWTH past its input, and refuses one byte more', () => {
  const big = honestPng(MAX_CLEAN_GROWTH * 3);
  swap.to = big;
  try {
    expect(cleanImage(pngOfLength(big.length - MAX_CLEAN_GROWTH))).toMatchObject({
      ok: true,
      bytes: big,
    });
    expect(cleanImage(pngOfLength(big.length - MAX_CLEAN_GROWTH - 1))).toEqual({
      ok: false,
      why: 'notProven',
      detail: 'image.outputTooLarge',
    });
  } finally {
    swap.to = null;
  }
});
