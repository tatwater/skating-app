/**
 * **The full-size attack corpus, in the suite** (`testing/attackCorpus.mjs`): every crafted file the
 * reviews used, at 10 MB, each format's lists at their caps at once, and the largest honest file of
 * each kind, each cleaned in a child process whose whole V8 heap is capped at 24 MiB — what a 64 MiB
 * action leaves beside `MEMORY_BUDGET`'s 40 MiB of typed arrays, Node's own baseline of 4 to 9 MiB
 * inside it — and killed after 60 s. It asserts on what each case comes to and on what it held,
 * never on its time: a regression that hangs or runs out of heap is killed and reported as such.
 * What it held: the heap's peak inside its cap; the call's own account of its typed arrays inside
 * `MEMORY_BUDGET`, and so the array-buffer peak Node reports, sampled as the clean allocates (the
 * input included); and the account charged every byte of every typed array the clean made, counted
 * at their constructors. A kept case's cleaned bytes are pinned by their hash. About 25 s here, most
 * of it building the files; the cleans' own times, measured without the sampling, are `index.ts`'s
 * (under "A time").
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MEMORY_BUDGET } from './bytes';
import { IMAGE_CLEAN_DETAILS } from './details';

/** The child's whole V8 heap (`attackCorpus.mjs`'s `HEAP_MIB`). */
const HEAP = 24 * 1024 * 1024;

/** What each case comes to. */
const OUTCOMES: Record<string, string> = {
  'heic zero-free units': 'refused: malformed',
  'heic ipma 10,000 x 255': 'refused: malformed',
  'heic 500 ipma boxes x 4,096 undeclared items': 'refused: malformed',
  'heic 4 ipma boxes x 1,024 of 4,096 declared items': 'refused: malformed',
  'heic 4,000 tiles, one 60 KB hvcC': 'refused: malformed',
  'heic 1,024 tiles, a profile each': 'refused: malformed',
  'heic 1,024 tiles, one profile in a property each': 'kept heic',
  'heic 1,024 tiles, a configuration each': 'refused: malformed',
  'heic 1,024 tiles, one configuration in a property each': 'kept heic',
  'heic a second SPS of 55 KB text': 'refused: malformed',
  'jpeg 1.75M DRI segments': 'refused: malformed',
  'jpeg 5.2M restart markers': 'refused: malformed',
  'jpeg progressive 65535x1220, 4 x 4:4': 'refused: tooLarge',
  'jpeg progressive at the memory budget, 65535x1176 CMYK': 'kept jpeg',
  'png 873K empty IDATs': 'kept png',
  'png text after the zlib end': 'refused: malformed',
  'png an IDAT after the stream': 'refused: malformed',
  'png bomb to the inflate cap, 258-byte matches': 'kept png',
  'png bomb to the inflate cap, 51-byte matches': 'kept png',
  'png the inflate cap in 15-bit codes': 'kept png',
  'png the inflate cap in 15-bit codes, and XMP of n at the text cap': 'kept png',
  'png the inflate cap, then the 20,480 dynamic blocks it earns': 'kept png',
  'png the inflate cap, then 20,481 dynamic blocks': 'refused: malformed',
  'png one row past the inflate cap': 'refused: tooLarge',
  'png bomb past its size (10 MB)': 'refused: malformed',
  'png 900K dynamic blocks': 'refused: malformed',
  'png iCCP of 8M empty blocks': 'kept png',
  'png an iCCP counted past 1 MiB and the text allowance': 'refused: tooLarge',
  'png 1,500 iCCP chunks of 1 MiB each': 'refused: malformed',
  'webp 1.3M empty chunks': 'refused: malformed',
  'heic an auxC of 3 MB': 'kept heic',
  'heic an auxC of 9 MB, named 32 times': 'kept heic',
  'heic an auxC of 30 KB, named 32 times by 4,000 images': 'kept heic',
  'heic a depth auxC of 30 KB, named 32 times by 4,000 images': 'kept heic',
  'heic an alpha auxC of 30 KB, named 32 times by 4,000 images': 'refused: unsupported',
  'heic an SPS whose temporal id of 0 moves its escapes': 'refused: malformed',
  'heic 484 tiles, each its own configuration at the caps': 'kept heic',
  'heic one 2,048-pixel tile drawn at 64 x 64': 'refused: croppedContent',
  'heic one 2,048-pixel tile drawn at 1,025 x 1,025': 'kept heic',
  'heic a second ispe, of half the size': 'refused: malformed',
  'heic a hidden primary, a second picture shown': 'refused: unsupported',
  'heic an alternative group naming a second picture first': 'refused: unsupported',
  'heic an essential property of a kind no decoder knows': 'refused: unsupported',
  'heic a picture of ~10 MB in eight extents': 'kept heic',
  'heic pixels of 1:2': 'refused: unsupported',
  'heic a crop offset of -2^31 / 2^31': 'refused: unsupported',
  'heic 2-byte NAL lengths': 'refused: unsupported',
  'heic an SEI message turning the picture': 'refused: unsupported',
  'heic an SPS of another size in the picture data': 'refused: unsupported',
  'heic a unit of an unspecified kind in the picture data': 'refused: unsupported',
  'heic every list at its cap': 'kept heic',
  'jpeg 1,024 tables and 264 scans': 'kept jpeg',
  'webp 1,024 chunks, the cap': 'kept webp',
  'png iTXt XMP inflating to the text cap': 'kept png',
  'png iTXt XMP, a bomb past the text cap': 'refused: tooLarge',
  'png 32 iTXt XMP packets of n, each to 16 MiB': 'refused: tooLarge',
  'png 240K empty iTXt XMP packets': 'refused: tooLarge',
  'png 40K iTXt XMP packets of 32 KiB, each cut short': 'refused: tooLarge',
  'png iTXt XMP of 1 MiB, stored': 'kept png',
  'png raw XMP profile at the text cap': 'kept png',
  'png raw XMP profile, a zero bomb': 'refused: unsupported',
  'png raw EXIF profile at its cap': 'kept png',
  'png raw EXIF profile past its cap': 'refused: tooLarge',
  'jpeg 300K empty XMP packets': 'kept jpeg',
  'jpeg ExtendedXMP of ~9.9 MB in 152 segments': 'kept jpeg',
  'honest jpeg baseline ~9.9 MB': 'kept jpeg',
  'honest jpeg progressive ~9.9 MB': 'kept jpeg',
  'honest png ~9.9 MB': 'kept png',
  'honest webp ~9.9 MB': 'kept webp',
  'honest heic ~9.9 MB, 48 tiles': 'kept heic',
};

/**
 * **The cleaned bytes of each kept case, by SHA-256**: what commit `43464efa5`'s module wrote for the
 * same files, before the facts reader (`exifFacts.ts`) landed — save the HEIC cases, pinned from
 * commit `a8b61aec8`'s module on the files as they are now built (the HEIC maker now writes a
 * picture's slices as one picture, and an SPS of the picture's size), and the cases that module
 * refuses, pinned from this one: the list-at-its-caps case and the 1,024 tiles of one configuration
 * each hold parameter sets past its caps (`MAX_SPS_BYTES`), and the three auxiliary images of a kind
 * no decoder knows are now dropped, not refused — the same file as the depth map's case. The three
 * grids whose tiles the maker once left unhidden (now refused) are pinned on their files as built
 * since it hides every item a `dimg` names: commit `d3a40bfd3`'s module writes the same bytes for them.
 * The 1,024 tiles of one profile each are built with an SPS that runs on to its VUI, and with a
 * profile the rebuild reads (the maker once wrote a header too short for any reader, so the case
 * dropped its profile and never rebuilt one): commit `137024fea`'s module writes these bytes for
 * that file. The 15-bit cap with an XMP packet of `n` before its data is pinned from the module
 * that made the text one allowance; commit `85626dbb3`'s, before it, writes the same bytes.
 */
const KEPT_BYTES: Record<string, string> = {
  'heic 1,024 tiles, one profile in a property each':
    '83ce58ff2c4b448c35570ce039433cc23008b003f6ea4d33f6e503351e34a626',
  'heic 1,024 tiles, one configuration in a property each':
    '69c0d30c6ff08a75f2ceea88f8fecb63d09dab0124a6e9127b596a5995287c17',
  'jpeg progressive at the memory budget, 65535x1176 CMYK':
    '52ab37a261669eacf567bc2d37536553b92c06e19dad164cad863338cad08d96',
  'png 873K empty IDATs': 'ade4c18861d810af9b1769d6ea248bee986ad92366faa150d266491c0f83910e',
  'png bomb to the inflate cap, 258-byte matches':
    '4e320302349d0dfac0ed31e971b5b17ab3fbbccf80dba2f41fbe4b6de28a3d23',
  'png bomb to the inflate cap, 51-byte matches':
    '60488d113c43d6cd445f998f8535818c2930e372d16576c65a95660471de1c74',
  'png the inflate cap in 15-bit codes':
    '68280aa243d2a05a0feafd0f1cb7e436844970842ca80e20a5ddba6df0b187f3',
  'png the inflate cap in 15-bit codes, and XMP of n at the text cap':
    '20e7ee76629d26664fac356177975ccc45a8300f6424d1f7ca0cedaa211e9fbb',
  'png the inflate cap, then the 20,480 dynamic blocks it earns':
    'abc6b7152a5050342c655b395eac9f8934b72b030618541fcaca536212d1e434',
  'png iCCP of 8M empty blocks': '5f69663de46d9bd2c4c4671a2f001fcadf196e6ff9d954482e17a609d66058c5',
  'heic an auxC of 3 MB': 'e8a2e5a0215e6d51e021f3c45610ac094eb7f92c3b94c32a28ac03deee4e28ab',
  'heic an auxC of 9 MB, named 32 times':
    'e8a2e5a0215e6d51e021f3c45610ac094eb7f92c3b94c32a28ac03deee4e28ab',
  'heic an auxC of 30 KB, named 32 times by 4,000 images':
    'e8a2e5a0215e6d51e021f3c45610ac094eb7f92c3b94c32a28ac03deee4e28ab',
  'heic a depth auxC of 30 KB, named 32 times by 4,000 images':
    'e8a2e5a0215e6d51e021f3c45610ac094eb7f92c3b94c32a28ac03deee4e28ab',
  'heic 484 tiles, each its own configuration at the caps':
    '4a2cafacb5f1cd19db8819fe14ed3a338e520b3c7208b356a39d634a39f5ea4e',
  'heic one 2,048-pixel tile drawn at 1,025 x 1,025':
    '4d755512535fa8fac68921632fe0235d4a18c55ac646274fa988efd3ac31b0a9',
  'heic a picture of ~10 MB in eight extents':
    'd0a7e11ff78dafb4aed08116f3c3644552f7cc7189ca7ec3f43f5030f21ecf17',
  'heic every list at its cap': '6ae5f1659842ea5c2efbe6842d3bc4d884a19440cf75e44fc64c54e602abfcf2',
  'jpeg 1,024 tables and 264 scans':
    'ac0cb0f1fd5ff2bd3e172bbc18b7748a00d549beebbea2812a84526724734c69',
  'webp 1,024 chunks, the cap': '6fd1ecebc6fb2a1ef4ffd905385611b20494714f7fe838815b7734a0c6da156d',
  'png iTXt XMP inflating to the text cap':
    '5f69663de46d9bd2c4c4671a2f001fcadf196e6ff9d954482e17a609d66058c5',
  'png iTXt XMP of 1 MiB, stored':
    '5f69663de46d9bd2c4c4671a2f001fcadf196e6ff9d954482e17a609d66058c5',
  'png raw XMP profile at the text cap':
    '5f69663de46d9bd2c4c4671a2f001fcadf196e6ff9d954482e17a609d66058c5',
  'png raw EXIF profile at its cap':
    'aa41f83ed3bedd791add9936424047095ab98f7ded89862dc1599c6c9a78e917',
  'jpeg 300K empty XMP packets': 'a876a4255a55c3fa6dce76ff582b79fbcd29188d3e343dffd7bf04a75f04a703',
  'jpeg ExtendedXMP of ~9.9 MB in 152 segments':
    'a876a4255a55c3fa6dce76ff582b79fbcd29188d3e343dffd7bf04a75f04a703',
  'honest jpeg baseline ~9.9 MB':
    'fb6a11ec926d34dd8eb24ac153df8ac27000867bd196fd38dac59bbfa5687851',
  'honest jpeg progressive ~9.9 MB':
    '0da7906a66197601298cfbe29a077c3dcd8d7ae1b4d397025c80aa68e95b9c26',
  'honest png ~9.9 MB': '7346c85a5df879f13ec7501b30b4a9dc5d6adca7a169d6e9c048e0c786a2fd4a',
  'honest webp ~9.9 MB': '25f50d30e56dfdfbe0cb859ae2a7698d85a7636d563e230ba3492b772a3684d2',
  'honest heic ~9.9 MB, 48 tiles':
    '75fe4e5e58039a577b91dc54b822533d7608cccca2b5d48a1661fcc9e84db469',
};

/**
 * **Cases whose account is held to less than the budget**: the input and at most this much besides.
 * 484 tiles each carrying its own configuration at every cap, all cleaning to one, held a cleaned
 * copy and a written box each (38.8 MiB of the 40) until a property that cleans to bytes already
 * written let its copies go: now the input, the output and about 0.3 MiB besides.
 */
const MIB = 1024 * 1024;
const ACCOUNT_ABOVE_INPUT: Record<string, number> = {
  'heic 484 tiles, each its own configuration at the caps': 1 * MIB,
};
/**
 * **Cases held to the input, the output and at most this much besides.** A picture stored in eight
 * extents was once joined into a copy before it was read (the sixth review: 9 MiB in two extents
 * peaked at 27 MiB); read where it lies, it holds what a picture in one extent does.
 */
const ACCOUNT_ABOVE_INPUT_AND_OUTPUT: Record<string, number> = {
  'heic a picture of ~10 MB in eight extents': 64 * 1024,
};

interface Row {
  name: string;
  outcome: string;
  size?: number;
  accountPeak?: number;
  buffers?: number;
  heap?: number;
  charged?: number;
  allocated?: number;
  sha?: string | null;
  detail?: string | null;
}

describe('the attack corpus at full size, in a 24 MiB heap and 40 MiB of typed arrays', () => {
  it('every case ends as it should, inside the memory budget, none killed or out of memory', () => {
    const script = fileURLToPath(new URL('./testing/attackCorpus.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, '--json', '--timeout=60'], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    expect(run.status).toBe(0);
    const rows = run.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Row);
    const got = Object.fromEntries(
      rows.map((r) => [r.name, r.outcome.replace(/^(kept \w+) \d+ B$/u, '$1')]),
    );
    expect(got).toEqual(OUTCOMES);
    expect(Object.fromEntries(rows.filter((r) => r.sha).map((r) => [r.name, r.sha]))).toEqual(
      KEPT_BYTES,
    );
    expect(rows.find((r) => r.name.includes('temporal id'))?.detail).toBe(
      'heif.parameterSetTemporalId',
    );
    // Every text past the one allowance is refused as that, however it got there.
    for (const r of rows.filter((x) => x.name.startsWith('png') && x.name.includes('XMP'))) {
      if (r.outcome === 'refused: tooLarge') {
        expect({ name: r.name, detail: r.detail }).toEqual({
          name: r.name,
          detail: 'png.textPastTheInflateCap',
        });
      }
    }
    for (const [name, above] of Object.entries(ACCOUNT_ABOVE_INPUT)) {
      const r = rows.find((x) => x.name === name);
      expect({ name, within: (r?.accountPeak ?? Infinity) <= (r?.size ?? 0) + above }).toEqual({
        name,
        within: true,
      });
    }
    for (const [name, above] of Object.entries(ACCOUNT_ABOVE_INPUT_AND_OUTPUT)) {
      const r = rows.find((x) => x.name === name);
      const out = Number(/^kept \w+ (\d+) B$/u.exec(r?.outcome ?? '')?.[1] ?? Infinity);
      expect({
        name,
        within: (r?.accountPeak ?? Infinity) <= (r?.size ?? 0) + out + above,
      }).toEqual({ name, within: true });
    }
    for (const r of rows) {
      // A refusal's detail is one of the closed list's codes; a kept file has none.
      const refused = r.outcome.startsWith('refused');
      expect({
        name: r.name,
        detail: refused && IMAGE_CLEAN_DETAILS.includes(r.detail as never),
      }).toEqual({
        name: r.name,
        detail: refused,
      });
      if (!refused) expect(r.detail ?? null).toBeNull();
      expect({ name: r.name, within: (r.accountPeak ?? Infinity) <= MEMORY_BUDGET }).toEqual({
        name: r.name,
        within: true,
      });
      expect({ name: r.name, within: (r.buffers ?? Infinity) <= MEMORY_BUDGET }).toEqual({
        name: r.name,
        within: true,
      });
      expect({ name: r.name, heap: (r.heap ?? Infinity) <= HEAP }).toEqual({
        name: r.name,
        heap: true,
      });
      expect({ name: r.name, missed: (r.allocated ?? 0) - (r.charged ?? -1) }).toEqual({
        name: r.name,
        missed: 0,
      });
    }
  }, 300_000);
});
