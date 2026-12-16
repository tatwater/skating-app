/**
 * **The byte helpers the image cleaner is built on** (B06-6). Pure and runtime-neutral: `Uint8Array`
 * only — no `Buffer`, no Node API, no `TextEncoder` — so the same code runs in Convex's default
 * runtime, in a test and in the browser.
 *
 * Every read is bounds-checked and throws {@link Malformed}. The public entry points turn any throw
 * into a refusal, so hostile bytes can only ever end as "not kept". Every buffer a call makes is
 * charged to its {@link account} (see {@link MEMORY_BUDGET} and {@link WORK_BUDGET}).
 *
 * The module uses only TypeScript that erases to JavaScript (no parameter properties, no enums), so
 * Node runs it as it is: `testing/attackCorpus.mjs` loads it in a child process capped at 64 MiB.
 */

import type { RefusalWhere } from './details';

/**
 * Every refusal a parser throws: a short reason for tests, never a byte or a name of the file — one
 * of `details.ts`'s closed list, which gives each its code.
 */
export class Refusal extends Error {
  readonly where: RefusalWhere;
  constructor(where: RefusalWhere) {
    super(where);
    this.where = where;
  }
}

/** A file whose structure doesn't add up. Thrown deep inside a parser, caught at the entry point. */
export class Malformed extends Refusal {}

/**
 * A fault in the file that only the verifier's own reading finds: a PNG's image data that doesn't
 * inflate to its size, a JPEG scan that doesn't decode to its blocks, a component count no decoder
 * reads. The cleaner copied those bytes as they were, so the fault is the file's — `cleanImage`
 * answers `malformed`, not `notProven`.
 */
export class DataFault extends Refusal {}

/** A file that is well formed but is a kind we don't keep (an animation, a sequence, a coding). */
export class Unsupported extends Refusal {}

/**
 * A file whose picture is larger than a check can afford (its pixels, the memory or the work a
 * call may spend). Not damage, and not another kind of image: too large.
 */
export class TooLarge extends Refusal {}

/** A HEIC whose own crop hides more of its picture than an encoder's padding. */
export class CroppedContent extends Refusal {}

export function malformed(where: RefusalWhere): never {
  throw new Malformed(where);
}

export function dataFault(where: RefusalWhere): never {
  throw new DataFault(where);
}

export function unsupported(where: RefusalWhere): never {
  throw new Unsupported(where);
}

export function tooLarge(where: RefusalWhere): never {
  throw new TooLarge(where);
}

export function croppedContent(where: RefusalWhere): never {
  throw new CroppedContent(where);
}

/**
 * How much larger than its input a cleaned image may be: a rebuilt color profile (at most 28 KiB,
 * stored uncompressed where the input deflated it) and the orientation block.
 */
export const MAX_CLEAN_GROWTH = 32 * 1024;

/**
 * **Counts the tests read to prove a bound holds** (B06-6's review). Each counts steps of a loop whose
 * length comes from the input, where the bound is a property of the loop rather than a cap a refusal
 * could show: a test sets one to zero, runs a crafted file, and asserts the count stayed within its
 * bound, so a regression fails an assertion instead of hanging the suite. Nothing reads them to
 * decide anything.
 */
export const meter = {
  /** Bytes a HEIC unit's escaping check looked at (`heif.ts`): at most the unit's own length. */
  emulationBytes: 0,
  /** Restart markers a JPEG scan read (`jpegScan.ts`): at most one past what its frame needs. */
  restartMarkers: 0,
  /** Bytes an inflater wrote (`zlib.ts`): never past the size its caller allows. */
  inflatedBytes: 0,
  /** IFD entries the facts reader looked at (`exifFacts.ts`): at most three IFDs' worth. */
  exifEntries: 0,
  /** Bytes of auxiliary types a HEIC's cleaner compared (`heif.ts`): at most 64 an association. */
  auxTypeBytes: 0,
  /**
   * Payload bytes an SPS reader loaded (`hevcSps.ts`): at most 151 an SPS, however long the unit
   * (its emulation-prevention bytes are skipped, not counted).
   */
  spsBytes: 0,
  /**
   * Held configurations a HEIC's cleaner compared a property's against (`heif.ts`): at most
   * `MAX_CONFIGURATIONS` a property, however many distinct ones the file holds.
   */
  configCompares: 0,
};

/**
 * **The most bytes of typed arrays one call may hold at once: 40 MiB**, the input and the output
 * included. A Convex action has 64 MiB, and an allocation past it is a fatal error no code can
 * catch, so the cleaner and the verifier account every buffer they make against this, and refuse
 * (`tooLarge`) rather than make one that would pass it. The 24 MiB left is the runtime's own heap,
 * and the attack corpus holds every case to it (`attackCorpus.mjs`: a child whose whole V8 heap is
 * capped at 24 MiB, its peak in use measured at 10.0 to 17.6 MiB, the most with every HEIC list at
 * its cap). Only a progressive JPEG's coefficient bits come near it (`jpegScan.ts`: 37.9 MiB at the
 * corpus's widest frame). Every other call holds the input, the output (or, refused partway, as
 * much of it as it had written) and at most 2 MiB besides: measured over every corpus case and the
 * reviews' crafted files, the most is 2.0 MiB, a PNG's color profile inflated beside its rebuild; a
 * HEIC with every list at its cap holds 0.75 MiB, and one whose 484 tiles each carry a
 * configuration at every cap 0.23 MiB, each distinct property held once (`heif.ts`). A HEIC picture
 * stored in several extents is read where it lies, never joined into a copy: one of 10 MB in eight
 * extents holds what it does in one (it once held a third copy, 9 MiB besides for 9 MiB in two
 * extents).
 */
export const MEMORY_BUDGET = 40 * 1024 * 1024;

/**
 * **The most work one call may do in inflating and in rebuilding color profiles**, in bytes: every
 * byte an inflater writes, 64 for each dynamic deflate block it builds tables for (`zlib.ts`), every
 * byte of a profile a rebuild reads (`icc.ts`), and what the facts reader reads (`exifFacts.ts`:
 * three IFD tables at most and 24 bytes of each of 14 values, under 36 KiB). A PNG's image data at
 * its 256 MiB cap, with the most blocks a stream may have, spends at most 2 x 256 MiB + 4 MiB; a
 * profile, inflated and rebuilt on both sides, a few MiB more. This is that, and 12 MiB besides: a
 * total over every inflate and rebuild of the call, so no repetition can multiply them.
 */
export const WORK_BUDGET = 528 * 1024 * 1024;

/**
 * **One call's accounts** (`metered`): the typed-array bytes alive now and at most, every byte ever
 * charged, and the work spent. The cleaner is synchronous, so one module-level account serves.
 */
export const account = { live: 0, peak: 0, charged: 0, work: 0, depth: 0 };

/**
 * `n` bytes about to be allocated: refused past {@link MEMORY_BUDGET}. Outside a call (a test's
 * file maker, a module's constants) nothing is counted.
 */
export function charge(n: number): void {
  if (account.depth === 0) return;
  const live = account.live + n;
  if (live > MEMORY_BUDGET) tooLarge('past the memory budget');
  account.live = live;
  account.charged += n;
  if (live > account.peak) account.peak = live;
}

/** `n` bytes charged earlier that nothing holds any more. */
export function release(n: number): void {
  if (account.depth > 0) account.live -= n;
}

/** `n` bytes of work: refused past {@link WORK_BUDGET}. */
export function spend(n: number): void {
  if (account.depth === 0) return;
  account.work += n;
  if (account.work > WORK_BUDGET) tooLarge('past the work budget');
}

/**
 * `f` run as one call that holds an input of `inputBytes`: the accounts start over, unless a call is
 * already running (`cleanImage` runs a cleaner and a verifier in one call; each is a call alone too).
 * An input past {@link MEMORY_BUDGET} is refused (`tooLarge`) before `f` reads a byte, never held as
 * live bytes past the budget. The public entries never reach it: `cleanImage` and
 * `verifyCleanImage` refuse past the size cap first (`index.ts`); a format's own cleaner or verifier
 * called alone does.
 */
export function metered<T>(inputBytes: number, f: () => T): T {
  if (account.depth > 0) return f();
  if (inputBytes > MEMORY_BUDGET) tooLarge('past the memory budget');
  account.live = inputBytes;
  account.peak = inputBytes;
  account.charged = 0;
  account.work = 0;
  account.depth = 1;
  try {
    return f();
  } finally {
    account.depth = 0;
  }
}

/**
 * A verifier's answer: `null` when `check` passes on `b`, else the rule it broke — never a byte of
 * the file. Run as a call of its own (`metered`) when no call is running. Never throws.
 */
export function verdict(b: Uint8Array, check: (b: Uint8Array) => void): string | null {
  try {
    metered(b.length, () => check(b));
    return null;
  } catch (err) {
    return err instanceof Refusal ? err.where : 'unreadable';
  }
}

/** A new zeroed buffer of `n` bytes, charged. Every buffer the cleaner and verifier make is one. */
export function alloc(n: number): Uint8Array<ArrayBuffer> {
  charge(n);
  return new Uint8Array(n);
}

/** A new buffer holding these bytes, charged. */
export function bytesOf(...values: number[]): Uint8Array<ArrayBuffer> {
  const out = alloc(values.length);
  out.set(values);
  return out;
}

/** A charged copy of `v`. */
export function copyOf(v: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = alloc(v.length);
  out.set(v);
  return out;
}

/** `len` bytes at `at` lie inside `b`, or the file is malformed. */
export function need(b: Uint8Array, at: number, len: number): void {
  if (!Number.isInteger(at) || !Number.isInteger(len) || at < 0 || len < 0 || at + len > b.length) {
    malformed('truncated');
  }
}

export function u16be(b: Uint8Array, at: number): number {
  need(b, at, 2);
  return ((b[at] as number) << 8) | (b[at + 1] as number);
}

export function u32be(b: Uint8Array, at: number): number {
  need(b, at, 4);
  return (
    (((b[at] as number) << 24) |
      ((b[at + 1] as number) << 16) |
      ((b[at + 2] as number) << 8) |
      (b[at + 3] as number)) >>>
    0
  );
}

export function u16le(b: Uint8Array, at: number): number {
  need(b, at, 2);
  return (b[at] as number) | ((b[at + 1] as number) << 8);
}

export function u24le(b: Uint8Array, at: number): number {
  need(b, at, 3);
  return (b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16);
}

export function u32le(b: Uint8Array, at: number): number {
  need(b, at, 4);
  return (
    ((b[at] as number) |
      ((b[at + 1] as number) << 8) |
      ((b[at + 2] as number) << 16) |
      ((b[at + 3] as number) << 24)) >>>
    0
  );
}

/** A 64-bit big-endian length; refused past 2^53 (no file we read comes near 4 GiB). */
export function u64be(b: Uint8Array, at: number): number {
  const hi = u32be(b, at);
  const lo = u32be(b, at + 4);
  if (hi > 0x1fffff) malformed('length too large');
  return hi * 0x100000000 + lo;
}

/**
 * **The four bytes at `at` as Latin-1 text**: a four-character code (a box, chunk or tag type).
 * The only text the module makes from a file's bytes is of a length fixed here or capped before it
 * is made (the facts reader's, at 20 characters): never one whose length the file chooses.
 */
export function fourcc(b: Uint8Array, at: number): string {
  need(b, at, 4);
  return String.fromCharCode(
    b[at] as number,
    b[at + 1] as number,
    b[at + 2] as number,
    b[at + 3] as number,
  );
}

/** Whether `b` holds `sig`'s Latin-1 bytes at `at` (never throws). */
export function startsWith(b: Uint8Array, at: number, sig: string): boolean {
  if (at < 0 || at + sig.length > b.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig.charCodeAt(i)) return false;
  return true;
}

/** An ASCII letter in lower case; any other byte as it is. */
const folded = (c: number) => (c >= 0x41 && c <= 0x5a ? c | 0x20 : c);

/**
 * Whether `b` holds `name` at `at` with its ASCII letters in either case (never throws): the
 * near-miss test each format's exact signatures are matched against.
 */
export function startsWithFolded(b: Uint8Array, at: number, name: string): boolean {
  if (at < 0 || at + name.length > b.length) return false;
  for (let i = 0; i < name.length; i++) {
    if (folded(b[at + i] as number) !== folded(name.charCodeAt(i))) return false;
  }
  return true;
}

/** Whether two strings are equal with their ASCII letters in either case. */
export function sameFolded(a: string, b: string): boolean {
  return a.length === b.length && startsWithFolded(latin1(a), 0, b);
}

/** A string's Latin-1 bytes (every character below 256 by its callers). */
export function latin1(s: string): Uint8Array<ArrayBuffer> {
  const out = alloc(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = alloc(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function be16(n: number): Uint8Array<ArrayBuffer> {
  return bytesOf((n >>> 8) & 0xff, n & 0xff);
}
export function be32(n: number): Uint8Array<ArrayBuffer> {
  return bytesOf((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}
export function le16(n: number): Uint8Array<ArrayBuffer> {
  return bytesOf(n & 0xff, (n >>> 8) & 0xff);
}
export function le32(n: number): Uint8Array<ArrayBuffer> {
  return bytesOf(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
}

/** Whether two byte runs are the same bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The CRC table: made once, at the first call, and kept for every one after (outside any account). */
let crcTable: Uint32Array | null = null;

/** CRC-32 (the PNG and zlib polynomial) over the parts in order. */
export function crc32(parts: readonly Uint8Array[]): number {
  if (crcTable === null) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  const table = crcTable;
  let c = 0xffffffff;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      c = (table[(c ^ (p[i] as number)) & 0xff] as number) ^ (c >>> 8);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Adler-32, zlib's trailer. */
export function adler32(b: Uint8Array): number {
  let a = 1;
  let s = 0;
  for (let i = 0; i < b.length; ) {
    const end = Math.min(b.length, i + 3800);
    for (; i < end; i++) {
      a += b[i] as number;
      s += a;
    }
    a %= 65521;
    s %= 65521;
  }
  return ((s << 16) | a) >>> 0;
}
