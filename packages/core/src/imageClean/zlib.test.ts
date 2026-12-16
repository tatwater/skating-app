/**
 * **The inflater, against hand-written streams and against `node:zlib`** (B06-6's second review).
 * Each refusal branch gets the smallest stream that reaches it; a property test inflates what zlib's
 * own deflate writes, at every level, memory level, strategy and window size, and gets the bytes
 * back; and a guard keeps the module itself free of Node: it runs in Convex's default runtime.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { constants, deflateSync } from 'node:zlib';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { account, adler32, be32, concat, metered, spend, WORK_BUDGET } from './bytes';
import { DeflateBits } from './testing/attacks';
import {
  BYTES_PER_BLOCK,
  checkPngData,
  inflateZlib,
  inflateZlibInto,
  MAX_DYNAMIC_BLOCKS,
} from './zlib';

/** Why `f` refused: the reason it threw, or `null` if it returned. */
function why(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (err) {
    return (err as { where?: string }).where ?? String(err);
  }
}

/** Canonical Huffman codes for `lengths` (RFC 1951 3.2.2). */
function codesOf(lengths: number[]): number[] {
  const count = new Array<number>(16).fill(0);
  for (const l of lengths) if (l) count[l] = (count[l] as number) + 1;
  const next = new Array<number>(16).fill(0);
  let code = 0;
  for (let len = 1; len < 16; len++) {
    code = (code + (count[len - 1] as number)) << 1;
    next[len] = code;
  }
  return lengths.map((l) => {
    if (!l) return 0;
    const c = next[l] as number;
    next[l] = c + 1;
    return c;
  });
}

const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** A complete code-length code over all 19 symbols: 13 of four bits and 6 of five. */
const CL_LENGTHS = Array.from({ length: 19 }, (_, s) => (s < 13 ? 4 : 5));
const CL_CODES = codesOf(CL_LENGTHS);

/**
 * A dynamic block's header: `hlit` and `hdist` as given (their 5-bit fields), then the code-length
 * symbols `cl` written as they are (with their extra bits: `[symbol, extra]`), the caller's choice,
 * so it can write a header that is wrong in one way.
 */
function dynamicHeader(w: DeflateBits, hlit: number, hdist: number, cl: [number, number?][]): void {
  w.bits(hlit - 257, 5);
  w.bits(hdist - 1, 5);
  w.bits(15, 4);
  for (const s of ORDER) w.bits(CL_LENGTHS[s] as number, 3);
  for (const [s, extra] of cl) {
    w.code(CL_CODES[s] as number, CL_LENGTHS[s] as number);
    if (s === 16) w.bits(extra ?? 0, 2);
    if (s === 17) w.bits(extra ?? 0, 3);
    if (s === 18) w.bits(extra ?? 0, 7);
  }
}

/** Code lengths as code-length symbols, literally (no repeats). */
const literally = (lengths: number[]): [number][] => lengths.map((l) => [l]);

/** A zlib stream of the bits `write` puts after the header, with the Adler-32 of `data`. */
function stream(write: (w: DeflateBits) => void, data = new Uint8Array(0)): Uint8Array {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  write(w);
  return concat([w.bytes(), be32(adler32(data))]);
}

/** A fixed-code literal or length symbol. */
function fixedSymbol(w: DeflateBits, s: number): void {
  if (s < 144) w.code(0x30 + s, 8);
  else if (s < 256) w.code(0x190 + s - 144, 9);
  else if (s < 280) w.code(s - 256, 7);
  else w.code(0xc0 + s - 280, 8);
}

/** A complete literal code: 0–254 of eight bits, 255 and end-of-block of nine. */
const FULL_LIT = Array.from({ length: 257 }, (_, s) => (s < 255 ? 8 : 9));

describe('the inflater refuses', () => {
  it('a code that over-subscribes its lengths, and a code-length code that does', () => {
    // Three one-bit literal codes.
    const over = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      dynamicHeader(w, 257, 1, literally([1, 1, 1, ...Array<number>(253).fill(0), 1, 1]));
    });
    expect(why(() => inflateZlib(over, 10))).toBe('deflate code over-subscribed');
  });

  it('a literal and distance count past the format’s', () => {
    const many = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      dynamicHeader(w, 287, 1, []);
    });
    expect(why(() => inflateZlib(many, 10))).toBe('deflate code count');
  });

  it('a repeat with nothing before it, and repeats that run past the lengths', () => {
    const first = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      dynamicHeader(w, 257, 1, [[16, 0]]);
    });
    expect(why(() => inflateZlib(first, 10))).toBe('repeat with nothing before');
    const overrun = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      // 258 lengths in all: 256 zeros, then 138 more.
      dynamicHeader(w, 257, 1, [[18, 127], [18, 107], [8], [18, 127]]);
    });
    expect(why(() => inflateZlib(overrun, 10))).toBe('code lengths overrun');
  });

  it('a literal code with no end-of-block', () => {
    const none = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      dynamicHeader(w, 257, 1, [[1], [1], [18, 127], [18, 105], [0], [1]]);
    });
    expect(why(() => inflateZlib(none, 10))).toBe('no end of block');
  });

  it('a length or distance code past the table, and a distance before the stream’s start', () => {
    for (const s of [286, 287]) {
      const b = stream((w) => {
        w.bits(1, 1);
        w.bits(1, 2);
        fixedSymbol(w, 0);
        fixedSymbol(w, s);
      });
      expect(why(() => inflateZlib(b, 10))).toBe('length code');
    }
    // The fixed distance code has 30 symbols, so the two five-bit codes past them are no code.
    for (const d of [30, 31]) {
      const b = stream((w) => {
        w.bits(1, 1);
        w.bits(1, 2);
        fixedSymbol(w, 0);
        fixedSymbol(w, 257);
        w.code(d, 5);
      });
      expect(why(() => inflateZlib(b, 10))).toBe('deflate code');
    }
    const far = stream((w) => {
      w.bits(1, 1);
      w.bits(1, 2);
      fixedSymbol(w, 0);
      fixedSymbol(w, 257);
      w.code(1, 5); // distance 2, one byte written
    });
    expect(why(() => inflateZlib(far, 10))).toBe('distance too far');
  });

  it('a header, a block type, a stored length and an end it doesn’t know', () => {
    expect(why(() => inflateZlib(Uint8Array.of(0x78, 0x02, 0, 0), 10))).toBe('zlib header');
    expect(why(() => inflateZlib(Uint8Array.of(0x78, 0x01, 0x07, 0, 0, 0, 0), 10))).toBe(
      'deflate block type',
    );
    expect(why(() => inflateZlib(Uint8Array.of(0x78, 0x01, 1, 1, 0, 0, 0, 0, 0, 0, 0), 10))).toBe(
      'stored length',
    );
    expect(why(() => inflateZlib(Uint8Array.of(0x78, 0x01, 0x03), 10))).toBe('deflate ran out');
    const wrong = concat([deflateSync(Uint8Array.of(1, 2, 3)).subarray(0, -4), be32(7)]);
    expect(why(() => inflateZlib(wrong, 10))).toBe('adler mismatch');
  });
});

describe('the inflater writes', () => {
  it('literals across the window’s wrap, each byte where it belongs', () => {
    const data = Uint8Array.from({ length: (1 << 15) + 300 }, (_, i) => (i * 7 + (i >> 9)) & 0xff);
    const b = stream((w) => {
      w.bits(1, 1);
      w.bits(1, 2);
      for (const v of data) fixedSymbol(w, v);
      fixedSymbol(w, 256);
    }, data);
    expect(inflateZlib(b, data.length)).toEqual(data);
    // And a dynamic block of the same, its code eight and nine bits like the fixed one.
    const dyn = stream((w) => {
      w.bits(1, 1);
      w.bits(2, 2);
      dynamicHeader(w, 257, 1, [...literally(FULL_LIT), [1]]);
      const codes = codesOf(FULL_LIT);
      for (const v of data) w.code(codes[v] as number, FULL_LIT[v] as number);
      w.code(codes[256] as number, 9);
    }, data);
    expect(inflateZlib(dyn, data.length)).toEqual(data);
  });
});

describe('the inflater’s dynamic blocks', () => {
  /** A stored block of `bytes` zeros, `blocks` empty dynamic blocks, an empty final fixed block. */
  function earned(bytes: number, blocks: number): Uint8Array {
    const data = new Uint8Array(bytes);
    return stream((w) => {
      w.bits(0, 1);
      w.bits(0, 2);
      w.align();
      w.bits(bytes, 16);
      w.bits(bytes ^ 0xffff, 16);
      for (let k = 0; k < bytes; k++) w.bits(0, 8);
      for (let k = 0; k < blocks; k++) {
        w.bits(0, 1);
        w.bits(2, 2);
        // End-of-block alone, one bit; one distance code of one bit.
        dynamicHeader(w, 257, 1, [[18, 127], [18, 107], [1], [1]]);
        w.code(0, 1);
      }
      w.bits(1, 1);
      w.bits(1, 2);
      fixedSymbol(w, 256);
    }, data);
  }

  it('may number 4,096, and one more for every 16,384 bytes the stream has written', () => {
    const bytes = 16384 * 3;
    expect(inflateZlib(earned(bytes, MAX_DYNAMIC_BLOCKS + 3), bytes).length).toBe(bytes);
    expect(why(() => inflateZlib(earned(bytes, MAX_DYNAMIC_BLOCKS + 4), bytes))).toBe(
      'too many deflate blocks',
    );
    expect(why(() => inflateZlib(earned(bytes - 1, MAX_DYNAMIC_BLOCKS + 3), bytes - 1))).toBe(
      'too many deflate blocks',
    );
    expect(MAX_DYNAMIC_BLOCKS).toBe(4096);
    expect(BYTES_PER_BLOCK).toBe(16384);
  });

  it('spend the call’s one work budget, with every byte written', () => {
    const b = earned(6400, 100);
    const work = metered(0, () => {
      inflateZlib(b, 6400);
      return account.work;
    });
    // Each byte, and 64 a dynamic block.
    expect(work).toBe(6400 + 64 * 100);
    expect(
      why(() =>
        metered(0, () => {
          spend(WORK_BUDGET - 6400);
          inflateZlib(b, 6400);
        }),
      ),
    ).toBe('past the work budget');
  });

  it('release what an inflater held, so a call holds only what it kept', () => {
    const live = metered(100, () => {
      const out = inflateZlib(deflateSync(new Uint8Array(5000)), 5000);
      return account.live - 100 - out.length;
    });
    expect(live).toBe(0);
    const failed = metered(100, () => {
      why(() => checkPngData(Uint8Array.of(0, 0, 0, 2, 73, 68, 65, 84, 0x78, 0x02), 0, 10, 1));
      return account.live - 100;
    });
    expect(failed).toBe(0);
  });
});

describe('the inflater read as it streams', () => {
  it('hands on exactly the bytes it keeps, in order, a window at a time, and none past its cap', () => {
    const data = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7919) % 251);
    for (const level of [0, 1, 9]) {
      const z = new Uint8Array(deflateSync(data, { level }));
      const parts: Uint8Array[] = [];
      inflateZlibInto(z, data.length, (w) => parts.push(w.slice()));
      expect(concat(parts)).toEqual(inflateZlib(z, data.length));
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(32 * 1024);
      expect(why(() => inflateZlibInto(z, data.length - 1, () => {}))).toBe(
        'inflated past its size',
      );
    }
    const z = new Uint8Array(deflateSync(data));
    expect(why(() => inflateZlibInto(z.subarray(0, 100), 1 << 20, () => {}))).toBe(
      'deflate ran out',
    );
    // What the reader throws stops the stream, and is the reader's.
    expect(
      why(() =>
        inflateZlibInto(z, 1 << 20, () => {
          throw new Error('stop');
        }),
      ),
    ).toBe('Error: stop');
  });
});

describe('the inflater against node:zlib', () => {
  it('inflates what zlib deflates, at every level, memory level, strategy and window', () => {
    const strategies = [
      constants.Z_DEFAULT_STRATEGY,
      constants.Z_FILTERED,
      constants.Z_HUFFMAN_ONLY,
      constants.Z_RLE,
      constants.Z_FIXED,
    ];
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.uint8Array({ minLength: 0, maxLength: 300 }),
            fc
              .tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 1, max: 3000 }))
              .map(([v, n]) => new Uint8Array(n).fill(v)),
          ),
          { maxLength: 12 },
        ),
        fc.integer({ min: 0, max: 9 }),
        fc.integer({ min: 1, max: 9 }),
        fc.constantFrom(...strategies),
        fc.integer({ min: 9, max: 15 }),
        (pieces, level, memLevel, strategy, windowBits) => {
          const data = concat(pieces);
          const z = deflateSync(data, { level, memLevel, strategy, windowBits });
          expect(inflateZlib(new Uint8Array(z), data.length)).toEqual(data);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('the image cleaner’s own modules', () => {
  it('import nothing from Node: they run in Convex’s default runtime', () => {
    const dir = new URL('.', import.meta.url);
    const modules = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(modules).toContain('zlib.ts');
    for (const f of modules) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      expect(src).not.toMatch(/from '(node:|fs|zlib|path|os|crypto)/);
      expect(src).not.toMatch(/\brequire\(|\bBuffer\.|\bnew Buffer|\bprocess\./);
    }
  });
});
