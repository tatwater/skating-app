/**
 * **Reading a photo's facts changed no cleaning** (B06-6, the founder's ruling of 2026-12-14): the
 * committed fixtures and files the suite's makers write, each with its EXIF where the reader looks,
 * come to the same outcome, byte for byte, as they did before the reader landed. Each pin is the
 * outcome and the cleaned file's SHA-256 that commit `43464efa5`'s module gave for the same bytes
 * (the builders in `testing/sameOutcomeCases.ts` and the fixtures as they are now, run against that
 * module) — save `heic-slices.heic`, pinned from commit `078ba4d63`'s, run the same way (the fixture
 * came later), and the four HEIC cases, pinned from commit `a8b61aec8`'s on the files as they are now
 * built: the HEIC maker now writes a picture's slices as one picture (`containerMakers.ts`'s
 * `slice`), and an SPS the cleaner can read, of the picture's size (`spsUnit`). Every HEIC pin was
 * moved once more when the cleaned file began naming `miaf` where its source does (B06-6's
 * eleventh round): each new file, with `miaf` taken out of its `ftyp` and its `iloc` offsets moved
 * back 4 bytes, is byte for byte the file pinned before. The attack corpus pins its own
 * (`attackCorpus.test.ts`).
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanImage } from './index';
import { sameOutcomeCases } from './testing/sameOutcomeCases';

const PINS: Record<string, string> = {
  'jpeg, EXIF big-endian':
    'kept jpeg 25479c996bb665177af38f2ee8691c08ae9b27d5f86bc5328a01ee2766bac53c',
  'jpeg, EXIF little-endian':
    'kept jpeg 61ff70e4e43b114ffddeefb44524bd6a6f433f1ebecb4fe1b44309e23c24b24f',
  'jpeg, two EXIF blocks':
    'kept jpeg 50239f220ecd100cd5bbda1e04c04c4c53b48d131014e30e8d0d58ecc27c7218',
  'jpeg progressive, EXIF':
    'kept jpeg 507eb478e6528657fd17918538809d918cd32910a3aaef203174d02fd313ba85',
  'jpeg, EXIF cut short':
    'kept jpeg 4de796b794c71ca1177798c2dd62a23027f609a62773ff028f9c36daa59d3ef0',
  'jpeg, none': 'kept jpeg a876a4255a55c3fa6dce76ff582b79fbcd29188d3e343dffd7bf04a75f04a703',
  'png, eXIf before the image data':
    'kept png 898a8cd09888e550679c54bffca287d0b6be6d9a987cf325f4d2b1fb14226296',
  'png, eXIf after the image data':
    'kept png 4b19b169fdc944ed171cb584e5b040be0488a1e411edb2226c5ee5f902374f13',
  'png, none': 'kept png f63c009634818f68a61e33a18ceb00312490b78710e115c2d6c6af162500ac13',
  'webp lossy, EXIF': 'kept webp 5d0b0454927a4b121a94a0a4e2bea38b15ae6ded2ddc1ecfd729619c0321ba46',
  'webp lossless, EXIF with its prefix':
    'kept webp cfcde1e3141d283273697d09baf08a1665973b7a3af8335aae380bd252100a9a',
  'heic, EXIF item': 'kept heic ae487da82a38039852ad112b63f92535cb72dc02420e2a0539ec89b365a30de6',
  'heic, EXIF item in two extents':
    'kept heic ae487da82a38039852ad112b63f92535cb72dc02420e2a0539ec89b365a30de6',
  'heic, EXIF item with no prefix':
    'kept heic ae487da82a38039852ad112b63f92535cb72dc02420e2a0539ec89b365a30de6',
  'heic, EXIF item whose offset runs past it':
    'kept heic ae487da82a38039852ad112b63f92535cb72dc02420e2a0539ec89b365a30de6',
  'jpeg, truncated': 'refused: malformed',
  'heic-o1.heic': 'kept heic b5b449c97c95cd8a2c19ff5c2ca8296a0176f63fcbef384fa277bd251492d62c',
  'heic-o2.heic': 'kept heic c0f7a96ceff4d13dd800c20e1d12dcfe3d839f7607f9921c64ac66b1900ddaa2',
  'heic-o3.heic': 'kept heic d2e1a5af3e9a54c02f31c97e7fc1c6209094fb0ac7bf04ab24174c85b9289dc3',
  'heic-o4.heic': 'kept heic 6f7b54fc785e513b11608dddcd5b9ffd277ae292d677ccde48a5e183f470be34',
  'heic-o5.heic': 'kept heic 6d07b3a79858903745007358536e956eb0814c05ce8dfc4aaaff9d3ecdfa2587',
  'heic-o6.heic': 'kept heic 145d12862d9f6bcf9d0a8379e62835f673c914318a657ddf94c123a4527a2d68',
  'heic-o7.heic': 'kept heic e346336859a1fa4e2829abc4f881bf1514650f0e273aa149c3df55c2c8860a4d',
  'heic-o8.heic': 'kept heic f5926216fce4e914174592e70c17515833fb2f9ceb1eafd0a7f78382c52124aa',
  'heic-slices.heic': 'kept heic 6365805002513485a71b379538da515460bc4ad9788b00fe208333da1d5ee293',
  'jpeg-baseline-o1.jpg':
    'kept jpeg 80497e35695b604bbe42ac34e01aab00f2212513d569e31c91daec492868631a',
  'jpeg-progressive-o6.jpg':
    'kept jpeg daaaee998dfe30f3bd05a51593986db40e0f419480fc3dc3374adfab662d0cf4',
  'png-o6.png': 'kept png 282fe8eab513d7c57568738d86bf36d7941bf1249c4061df05007395330f2624',
  'webp-lossless-o1.webp':
    'kept webp 3135de71fd9f10e177a6d14fbda68a3f560e4f31c4589a2ba14be6bd12837476',
  'webp-lossy-o6.webp':
    'kept webp 5f208ac6ed81df43135c5febf1fe3d51ed0bc26b965d8ffdda3167a4d52de276',
};

const outcome = (b: Uint8Array) => {
  const r = cleanImage(b);
  return r.ok
    ? `kept ${r.type} ${createHash('sha256').update(r.bytes).digest('hex')}`
    : `refused: ${r.why}`;
};

describe('the same outcome as before the facts reader', () => {
  const files: Record<string, Uint8Array> = { ...sameOutcomeCases() };
  for (const name of Object.keys(PINS).filter((n) => /\.(jpg|png|webp|heic)$/.test(n))) {
    files[name] = new Uint8Array(
      readFileSync(new URL(`./testing/fixtures/${name}`, import.meta.url)),
    );
  }
  it('covers every case and every fixture', () => {
    expect(Object.keys(files).sort()).toEqual(Object.keys(PINS).sort());
  });
  for (const [name, b] of Object.entries(files)) {
    it(name, () => {
      expect(outcome(b)).toBe(PINS[name]);
    });
  }
});
