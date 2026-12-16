/**
 * **The full-size attack corpus and the largest honest files, each cleaned in a child process with
 * a 24 MiB V8 heap and a kill timer** (B06-6's reviews). `attackCorpus.test.ts` runs it as part of
 * the suite (`--json`, one JSON line a case); by hand, from the repo root, it prints a table:
 *
 *     node packages/core/src/imageClean/testing/attackCorpus.mjs [case …] [--timeout=SECONDS] [--plain]
 *
 * For each case it builds the file (in this process), writes it to a temporary directory, and runs
 * `cleanImage` on it in `node --max-heap-size=24 --expose-gc --trace-gc` ({@link HEAP_MIB}: what a
 * 64 MiB action leaves beside the 40 MiB of typed arrays), killed after the timeout (60 s by
 * default). It reports, per case: the file's size; the time; the resident memory the clean added
 * (the child's peak resident size less its size just before, so the input's own copy is not in it);
 * the peak V8 heap in use — the most the collector found before any collection during the clean,
 * and samples taken at every typed array of 16 KiB or more and every 1,024th of any size — beside
 * the peak bytes of array buffers (Node's `arrayBuffers`, the input included), sampled the same way;
 * the call's own account of the typed-array bytes it held at once (`account.peak`, against
 * `MEMORY_BUDGET`) and of every byte it charged; the bytes of typed arrays the clean made in all,
 * counted at their constructors (an upper bound on what is live at once, and the check that the
 * account misses none); the outcome; and, for a kept file, the cleaned bytes' SHA-256. Nothing it
 * prints holds a byte of a file. `--plain` skips the sampling and counting, for a time unslowed by
 * them. A case past the heap is `out of memory`, which the suite fails.
 *
 * Node's own TypeScript support runs the module as it is (it is written in erasable syntax); the one
 * hook below maps its extensionless imports to `.ts`.
 */

import { spawnSync } from 'node:child_process';
import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
      try {
        return next(`${specifier}.ts`, context);
      } catch {
        // Not a TypeScript file: resolved as written.
      }
    }
    return next(specifier, context);
  },
});

const MIB = 1024 * 1024;
const TEN = 10 * MIB;
/**
 * **The child's whole V8 heap: 24 MiB**, what a 64 MiB action leaves beside the 40 MiB of typed
 * arrays `MEMORY_BUDGET` lets a call hold (`--max-heap-size` caps the old, young, code and
 * large-object spaces together; `--max-old-space-size=64`, used before, capped only the old space
 * and let the heap reach 160 MiB). Node's own baseline is inside it — 3.8 MiB bare, 4.7 to 9.3 MiB
 * with the module loaded, by how hard the collector is pressed — as a runtime's would be, so a case
 * that passes left its clean at least 24 MiB less that baseline.
 */
const HEAP_MIB = 24;

/** The cases, by name: each builds its file from `attacks.ts` (imported lazily, in the parent only). */
function cases(A) {
  return {
    'heic zero-free units': () => A.heicZeroFreeUnits(Math.floor((TEN - 1024) / 7)),
    'heic ipma 10,000 x 255': () => A.heicRepeatedIpma(10_000, 255),
    'heic 500 ipma boxes x 4,096 undeclared items': () => A.heicIpmaBoxes(500, 4096),
    'heic 4 ipma boxes x 1,024 of 4,096 declared items': () => A.heicIpmaBoxes(4, 1024, 1, 4096),
    'heic 4,000 tiles, one 60 KB hvcC': () => A.heicSharedHvcc(4000, 60_000),
    'heic 1,024 tiles, a profile each': () => A.heicManyProfiles(1024, 1500),
    'heic 1,024 tiles, one profile in a property each': () => A.heicManyProfiles(1024, 1500, true),
    // Each tile's SPS at its cap (MAX_SPS_BYTES): 4 MiB of configurations.
    'heic 1,024 tiles, a configuration each': () => A.heicManyConfigurations(1024, 4096),
    'heic 1,024 tiles, one configuration in a property each': () =>
      A.heicManyConfigurations(1024, 4096, true),
    'heic a second SPS of 55 KB text': () =>
      A.heicSecondSps(
        '<x:xmpmeta><exif:GPSLatitude>44,59.259N</exif:GPSLatitude></x:xmpmeta>'.repeat(760),
      ),
    'jpeg 1.75M DRI segments': () => A.jpegManyTables(Math.floor((TEN - 400) / 6)),
    'jpeg 5.2M restart markers': () => A.jpegManyRestarts(Math.floor((TEN - 400) / 2)),
    'jpeg progressive 65535x1220, 4 x 4:4': () =>
      A.jpegWideProgressive(65535, 1220, [
        [1, 0x44, 0],
        [2, 0x44, 0],
        [3, 0x44, 0],
        [4, 0x44, 0],
      ]),
    // Four 4:4:4 components, 65535 wide: 147 block rows is the most bits the budget leaves room for.
    'jpeg progressive at the memory budget, 65535x1176 CMYK': () =>
      A.jpegWideProgressive(65535, 147 * 8, [
        [1, 0x11, 0],
        [2, 0x11, 0],
        [3, 0x11, 0],
        [4, 0x11, 0],
      ]),
    'png 873K empty IDATs': () => A.pngManyIdats(Math.floor((TEN - 400) / 12)),
    'png text after the zlib end': () => A.pngTrailingData('GPS 44.98765N 93.26543W', false),
    'png an IDAT after the stream': () => A.pngTrailingData('GPS 44.98765N 93.26543W', true),
    // 16,383 gray pixels and a filter byte a row, 16,384 rows: exactly MAX_PNG_INFLATED.
    'png bomb to the inflate cap, 258-byte matches': () =>
      A.zeroPng(16_383, 16_384, { chunk: 65_536 }),
    'png bomb to the inflate cap, 51-byte matches': () =>
      A.zeroPng(16_383, 16_384, { chunk: 65_536, match: 51 }),
    // The slowest PNG found (the eleventh review's): the cap's zeros in 15-bit codes, ~10 MiB.
    'png the inflate cap in 15-bit codes': () => A.longCodePng(TEN - 4096),
    // The slowest PNG now: the same, with an XMP packet of n at the text allowance before its data
    // (the scan's slowest byte, read beside the slowest inflate).
    'png the inflate cap in 15-bit codes, and XMP of n at the text cap': () =>
      A.longCodePng(TEN - 4096, [A.xmpOfN(A.MAX_TEXT_INFLATED)]),
    // The cap's 256 MiB, then every empty dynamic block it earns (4,096 and one a 16 KiB written),
    // and then one more.
    'png the inflate cap, then the 20,480 dynamic blocks it earns': () =>
      A.zeroPng(16_383, 16_384, { chunk: 65_536, dynamic: 20_480 }),
    'png the inflate cap, then 20,481 dynamic blocks': () =>
      A.zeroPng(16_383, 16_384, { chunk: 65_536, dynamic: 20_481 }),
    'png one row past the inflate cap': () => A.zeroPng(16_383, 16_385, { chunk: 65_536 }),
    'png bomb past its size (10 MB)': () => A.zeroPng(64, 64, { extra: 1_600_000_000 }),
    'png 900K dynamic blocks': () => A.pngWithStream(8, 8, A.dynamicBlocks(900_000)),
    'png iCCP of 8M empty blocks': () => A.iccpEmptyBlocks(8_000_000),
    // A drawn kind's profile past 1 MiB, its length counted to the end of the text allowance.
    'png an iCCP counted past 1 MiB and the text allowance': () => A.pngIccPastTheAllowance(),
    'png 1,500 iCCP chunks of 1 MiB each': () => A.pngManyIccp(1_500),
    'webp 1.3M empty chunks': () => A.webpManyChunks(Math.floor((TEN - 400) / 8)),
    // The review's three: one auxC's type, with no NUL, once made a string at every association.
    // A kind no decoder knows: each auxiliary image dropped, the file kept.
    'heic an auxC of 3 MB': () => A.heicLongAuxType(3_000_000, 1, 1),
    'heic an auxC of 9 MB, named 32 times': () => A.heicLongAuxType(9_000_000, 32, 1),
    'heic an auxC of 30 KB, named 32 times by 4,000 images': () =>
      A.heicLongAuxType(30_000, 32, 4000),
    // The same last, of a depth map's type and of an alpha plane's: every association read.
    'heic a depth auxC of 30 KB, named 32 times by 4,000 images': () =>
      A.heicLongAuxType(30_000, 32, 4000, 'urn:mpeg:hevc:2015:auxid:2'),
    'heic an alpha auxC of 30 KB, named 32 times by 4,000 images': () =>
      A.heicLongAuxType(30_000, 32, 4000, 'urn:mpeg:hevc:2015:auxid:1'),
    // The fifth review's: an SPS's escapes moved by a temporal id of 0, and 484 tiles (the most that
    // fit in 10 MiB) each with its own configuration at the caps, all cleaning to one.
    'heic an SPS whose temporal id of 0 moves its escapes': () => A.heicTemporalIdStraddle(),
    'heic 484 tiles, each its own configuration at the caps': () => A.heicManyAtCaps(22),
    // The sixth review's, at the cap of 1,024: one 2,048-pixel tile drawn at 64 x 64, and at
    // 1,025 x 1,025 (a trim of 1,023).
    'heic one 2,048-pixel tile drawn at 64 x 64': () => A.heicBigTile(2048, 64, TEN - 2048),
    'heic one 2,048-pixel tile drawn at 1,025 x 1,025': () => A.heicBigTile(2048, 1025, TEN - 2048),
    // What one decoder reads one way and the cleaner another.
    'heic a second ispe, of half the size': () => A.heicChoice('two ispe', TEN - 2048),
    'heic a hidden primary, a second picture shown': () => A.heicChoice('hidden', TEN - 2048),
    'heic an alternative group naming a second picture first': () =>
      A.heicChoice('altr', TEN - 2048),
    'heic an essential property of a kind no decoder knows': () =>
      A.heicChoice('essential', TEN - 2048),
    // A picture in eight extents, each read where it lies: no copy of it joined.
    'heic a picture of ~10 MB in eight extents': () => A.heicChoice('extents', TEN - 2048),
    'heic pixels of 1:2': () => A.heicChoice('pasp', TEN - 2048),
    'heic a crop offset of -2^31 / 2^31': () => A.heicChoice('clap', TEN - 2048),
    'heic 2-byte NAL lengths': () => A.heicChoice('lengths', TEN - 2048),
    // Units in a picture's data a decoder may act on: each refused, never dropped.
    'heic an SEI message turning the picture': () => A.heicChoice('sei', TEN - 2048),
    'heic an SPS of another size in the picture data': () => A.heicChoice('inband', TEN - 2048),
    'heic a unit of an unspecified kind in the picture data': () =>
      A.heicChoice('reserved', TEN - 2048),
    // Each format's lists at their caps at once: the most small objects a call holds.
    'heic every list at its cap': () => A.heicAtCaps(),
    'jpeg 1,024 tables and 264 scans': () => A.jpegAtCaps(),
    'webp 1,024 chunks, the cap': () => A.webpManyChunks(1022),
    // The XMP scan and the raw profile reader at their bounds (B06-6's ninth round).
    'png iTXt XMP inflating to the text cap': () => A.pngXmpZeros(A.MAX_TEXT_INFLATED),
    'png iTXt XMP, a bomb past the text cap': () =>
      A.pngXmpZeros(A.MAX_TEXT_INFLATED, 64 * 1024 * 1024),
    // The pre-PR review's: each packet once inflated to 16 MiB of its own, 15 s in all.
    'png 32 iTXt XMP packets of n, each to 16 MiB': () => A.pngXmpOfN(32, 16 * 1024 * 1024),
    // Each inflate charged at least its 32 KiB window: 128 run, then the file is refused.
    'png 240K empty iTXt XMP packets': () => A.pngXmpOfN(240_000, 0),
    'png 40K iTXt XMP packets of 32 KiB, each cut short': () => A.pngXmpCutShort(40_000, 32_767),
    'png iTXt XMP of 1 MiB, stored': () => A.pngXmpStored(1024 * 1024),
    'png raw XMP profile at the text cap': () => A.pngRawXmpAtCap(),
    'png raw XMP profile, a zero bomb': () => A.pngRawXmpBomb(512 * 1024 * 1024),
    'png raw EXIF profile at its cap': () => A.pngRawExif(),
    'png raw EXIF profile past its cap': () => A.pngRawExif(1024 * 1024 + 1),
    'jpeg 300K empty XMP packets': () => A.jpegManyXmp(300_000),
    'jpeg ExtendedXMP of ~9.9 MB in 152 segments': () => A.jpegExtendedXmp(152),
    'honest jpeg baseline ~9.9 MB': () => A.honestJpeg(9.9e6, false),
    'honest jpeg progressive ~9.9 MB': () => A.honestJpeg(9.9e6, true),
    'honest png ~9.9 MB': () => A.honestPng(9.9e6),
    'honest webp ~9.9 MB': () => A.honestWebp(9.9e6),
    'honest heic ~9.9 MB, 48 tiles': () => A.honestHeic(9.9e6),
  };
}

/**
 * Counts the bytes of every typed array the code creates from here on (a view of an existing buffer
 * is not counted), and samples the heap and the array buffers at each of 16 KiB or more and at every
 * 1,024th: a sum of allocations, not of what is live at once, so it bounds the peak from above, and
 * the samples see the peaks, which come as buffers are made.
 */
function watchAllocations() {
  const seen = { bytes: 0, count: 0, heap: 0, buffers: 0 };
  const sample = () => {
    const m = process.memoryUsage();
    if (m.heapUsed > seen.heap) seen.heap = m.heapUsed;
    if (m.arrayBuffers > seen.buffers) seen.buffers = m.arrayBuffers;
  };
  for (const name of [
    'Uint8Array',
    'Uint16Array',
    'Uint32Array',
    'Int8Array',
    'Int16Array',
    'Int32Array',
  ]) {
    const Base = globalThis[name];
    const Counted = class extends Base {
      constructor(...args) {
        const a = args[0];
        let n = 0;
        if (typeof a === 'number') n = a * Base.BYTES_PER_ELEMENT;
        else if (a !== undefined && !(a instanceof ArrayBuffer)) {
          n = (a.length ?? 0) * Base.BYTES_PER_ELEMENT;
        }
        super(...args);
        seen.bytes += n;
        if (n >= 16 * 1024 || ++seen.count % 1024 === 0) sample();
      }
    };
    Object.defineProperty(Counted, 'name', { value: name });
    globalThis[name] = Counted;
  }
  return { seen, sample };
}

/** The child: clean one file and print what it cost, as one line of JSON. */
async function child(file, plain) {
  const { cleanImage } = await import('../index.ts');
  const { account } = await import('../bytes.ts');
  const { tinyJpeg, zeroPng } = await import('./attacks.ts');
  // Warm: the modules loaded and compiled, and the tables they build once (the CRC table, the
  // fixed deflate codes) built, before the measure.
  cleanImage(tinyJpeg());
  cleanImage(zeroPng(8, 8));
  const watch = plain ? null : watchAllocations();
  // Read straight into one buffer: a `Buffer` would be a second copy, and its `slice` is a view.
  const fd = openSync(file, 'r');
  const input = new Uint8Array(fstatSync(fd).size);
  readSync(fd, input, 0, input.length, 0);
  closeSync(fd);
  globalThis.gc();
  if (watch !== null) {
    Object.assign(watch.seen, { bytes: 0, count: 0, heap: 0, buffers: 0 });
    watch.sample();
  }
  const before = process.memoryUsage().rss;
  // Every collection from here on is the clean's: the parent reads the heap each one found.
  process.stdout.write('measure\n');
  const t0 = performance.now();
  let outcome;
  let kept = null;
  let detail = null;
  try {
    const r = cleanImage(input);
    outcome = r.ok ? `kept ${r.type} ${r.bytes.length} B` : `refused: ${r.why}`;
    if (r.ok) kept = r.bytes;
    else detail = r.detail;
  } catch (err) {
    outcome = `THREW ${err instanceof Error ? err.name : typeof err}`;
  }
  const ms = performance.now() - t0;
  watch?.sample();
  const peak = process.resourceUsage().maxRSS * 1024;
  const added = Math.max(0, peak - before);
  const row = {
    ms,
    added,
    heap: watch?.seen.heap ?? null,
    buffers: watch?.seen.buffers ?? null,
    accountPeak: account.peak,
    charged: account.charged,
    allocated: watch?.seen.bytes ?? null,
    outcome,
    detail,
  };
  // The cleaned file's hash, taken after every measure: what the corpus test pins, so a change that
  // writes other bytes for a case shows even when its outcome reads the same.
  const { createHash } = await import('node:crypto');
  const sha = kept === null ? null : createHash('sha256').update(kept).digest('hex');
  process.stdout.write(`${JSON.stringify({ ...row, sha })}\n`);
}

/** One child run: its JSON line, or what stopped it. */
function runChild(self, file, timeout, plain) {
  const run = spawnSync(
    process.execPath,
    [
      `--max-heap-size=${HEAP_MIB}`,
      '--expose-gc',
      '--trace-gc',
      self,
      '--child',
      file,
      ...(plain ? ['--plain'] : []),
    ],
    { timeout, killSignal: 'SIGKILL', encoding: 'utf8', maxBuffer: 256 * MIB },
  );
  if (run.error?.code === 'ETIMEDOUT' || run.signal === 'SIGKILL') {
    return { ms: timeout, outcome: `killed at ${timeout / 1000} s` };
  }
  if (run.status !== 0) {
    const fatal = /heap out of memory|Allocation failed/.test(run.stderr);
    return { ms: null, outcome: fatal ? 'out of memory' : `exit ${run.status}` };
  }
  const lines = run.stdout.trim().split('\n');
  const at = lines.findLastIndex((l) => l.startsWith('{'));
  const row = JSON.parse(lines[at] ?? '');
  // `--trace-gc` prints the heap in use before each collection ("Scavenge 9.6 (12.8) -> …"): the
  // most of it is the heap's peak, which the samples taken at allocations can miss.
  let gcPeak = 0;
  for (const line of lines.slice(lines.indexOf('measure') + 1, at)) {
    const m = / (\d+\.\d+) \(\d+\.\d+\) -> /.exec(line);
    if (m !== null) gcPeak = Math.max(gcPeak, Number(m[1]) * MIB);
  }
  if (row.heap !== null) row.heap = Math.max(row.heap, gcPeak);
  return row;
}

async function parent(argv) {
  const timeout = Number(argv.find((a) => a.startsWith('--timeout='))?.slice(10) ?? 60) * 1000;
  const json = argv.includes('--json');
  const plain = argv.includes('--plain');
  const wanted = argv.filter((a) => !a.startsWith('--'));
  const A = await import('./attacks.ts');
  const all = cases(A);
  const names = wanted.length > 0 ? wanted : Object.keys(all);
  const dir = mkdtempSync(join(tmpdir(), 'image-attacks-'));
  const self = fileURLToPath(import.meta.url);
  if (!json) {
    process.stdout.write(
      '| case | size | time | resident added | heap peak | array buffers peak | account peak | typed arrays made | outcome |\n',
    );
    process.stdout.write('|---|---|---|---|---|---|---|---|---|\n');
  }
  try {
    for (const name of names) {
      const build = all[name];
      if (build === undefined) throw new Error(`no case named ${name}`);
      const bytes = build();
      const file = join(dir, 'case.bin');
      writeFileSync(file, bytes);
      const r = { name, size: bytes.length, ...runChild(self, file, timeout, plain) };
      if (json) process.stdout.write(`${JSON.stringify(r)}\n`);
      else print(r);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function print(r) {
  const mib = (n) => (n === null || n === undefined ? '—' : `${(n / MIB).toFixed(1)} MiB`);
  const copies = (n) =>
    n === null || n === undefined || r.size < MIB ? '' : ` (${(1 + n / r.size).toFixed(2)}x)`;
  const time =
    r.ms === null ? '—' : r.ms >= 1000 ? `${(r.ms / 1000).toFixed(2)} s` : `${r.ms.toFixed(0)} ms`;
  process.stdout.write(
    `| ${r.name} | ${mib(r.size)} | ${time} | +${mib(r.added)}${copies(r.added)} | ${mib(r.heap)} | ${mib(r.buffers)} | ${mib(r.accountPeak)} | ${mib(r.allocated)} | ${r.outcome} |\n`,
  );
}

const argv = process.argv.slice(2);
if (argv[0] === '--child') await child(argv[1], argv[2] === '--plain');
else await parent(argv);
