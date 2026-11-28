import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CopiedDigester, digestPublished, WorkTileDigest } from './copiedDigests';
import { layoutArchive, readRuns, segmentOf } from './layout';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();
const zoomOf = () => 17;

describe('the work tile digest', () => {
  it('is the tile set alone without hashes, and refuses tiles out of order', () => {
    const set = new WorkTileDigest();
    set.add(5, 10);
    set.add(9, 3);
    const hashed = new WorkTileDigest();
    hashed.add(5, 10, sha(Uint8Array.of(1)));
    hashed.add(9, 3, sha(Uint8Array.of(2)));
    const a = set.result();
    const b = hashed.result();
    expect(a).toMatchObject({ tiles: 2, bytes: 13, content: null });
    expect(a.index).toBe(b.index);
    expect(b.content).toMatch(/^[0-9a-f]{64}$/);
    expect(() => hashed.add(9, 1, sha(Uint8Array.of(3)))).toThrow('tile 9 after 9: not in order');
  });

  it('tells tile ids apart past 2^32 (tile zoom 17 is ~2.3e10)', () => {
    const one = new WorkTileDigest();
    one.add(2 ** 33 + 1, 4);
    const two = new WorkTileDigest();
    two.add(1, 4);
    expect(one.result().index).not.toBe(two.result().index);
  });
});

/** A copied segment over `blobs` (an old archive's places), and the stream's pieces in its order. */
function streamed(tiles: { id: number; blob: number }[], blobs: Uint8Array[], chunk: number) {
  const offsets: number[] = [];
  let at = 0;
  for (const b of blobs) {
    offsets.push(at);
    at += b.length;
  }
  const old = Buffer.concat(blobs);
  const seg = segmentOf(
    'old',
    tiles.map((t) => ({
      tileId: t.id,
      srcOffset: offsets[t.blob] as number,
      length: (blobs[t.blob] as Uint8Array).length,
      key: Uint32Array.of(t.blob + 1, 0, 0, 0),
    })),
  );
  const layout = layoutArchive([seg], zoomOf);
  const digester = new CopiedDigester(layout, new Map([[0, 'w']]), ['w']);
  for (const run of readRuns(layout)) {
    const bytes = old.subarray(run.offset, run.offset + run.length);
    let pos = 0;
    run.cuts.forEach((c, k) => {
      if (c.keep) {
        for (let i = 0; i < c.length; i += chunk) {
          digester.onTileBytes(
            bytes.subarray(pos + i, pos + Math.min(c.length, i + chunk)),
            run,
            k,
          );
        }
      }
      pos += c.length;
    });
  }
  return { digester, layout };
}

describe('the assembler’s digests, taken from the stream', () => {
  it('equal the digest of every tile’s bytes, a repeat taking its blob’s hash, however the pieces fall', () => {
    fc.assert(
      fc.property(
        fc.array(fc.uint8Array({ minLength: 1, maxLength: 40 }), { minLength: 1, maxLength: 6 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 1, max: 50 }),
        (blobs, picks, chunk) => {
          const tiles = picks.map((p, i) => ({ id: 100 + i, blob: p % blobs.length }));
          const { digester } = streamed(tiles, blobs, chunk);
          const want = new WorkTileDigest();
          for (const t of tiles) {
            const b = blobs[t.blob] as Uint8Array;
            want.add(t.id, b.length, sha(b));
          }
          expect(digester.finish()).toEqual({ w: want.result() });
        },
      ),
    );
  });

  it('refuses a stream that skips a kept tile, ends inside one, or comes out of order', () => {
    const blobs = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5)];
    const seg = segmentOf('old', [
      { tileId: 1, srcOffset: 0, length: 3, key: Uint32Array.of(1, 0, 0, 0) },
      { tileId: 2, srcOffset: 3, length: 2, key: Uint32Array.of(2, 0, 0, 0) },
    ]);
    const layout = layoutArchive([seg], zoomOf);
    const [run] = [...readRuns(layout)];
    const r = run as NonNullable<typeof run>;
    // The second tile streamed, the first never: neither streamed nor a repeat.
    const skipped = new CopiedDigester(layout, new Map([[0, 'w']]), ['w']);
    expect(() => skipped.onTileBytes(blobs[1] as Uint8Array, r, 1)).toThrow(
      'copied tile 1 was neither streamed nor a repeat of one',
    );
    const short = new CopiedDigester(layout, new Map([[0, 'w']]), ['w']);
    short.onTileBytes(Uint8Array.of(1), r, 0);
    expect(() => short.onTileBytes(Uint8Array.of(4), r, 1)).toThrow('ended short');
    expect(() => short.finish()).toThrow('the stream ended inside a copied tile');
    const long = new CopiedDigester(layout, new Map([[0, 'w']]), ['w']);
    expect(() => long.onTileBytes(Uint8Array.of(1, 2, 3, 4), r, 0)).toThrow('ran past its length');
    // A segment that isn't copied (a shard's, the overviews') is passed over.
    const passing = new CopiedDigester(layout, new Map([[0, 'w']]), ['w']);
    expect(() => passing.onTileBytes(Uint8Array.of(1), { ...r, segment: 7 }, 0)).not.toThrow();
    const twoSegs = layoutArchive(
      [
        segmentOf('old', [{ tileId: 1, srcOffset: 0, length: 3, key: Uint32Array.of(1, 0, 0, 0) }]),
        segmentOf('old', [{ tileId: 2, srcOffset: 3, length: 2, key: Uint32Array.of(2, 0, 0, 0) }]),
      ],
      zoomOf,
    );
    const runs = [...readRuns(twoSegs)];
    const backwards = new CopiedDigester(
      twoSegs,
      new Map([
        [0, 'w'],
        [1, 'w'],
      ]),
      ['w'],
    );
    // A tile left short, the next piece another segment's tile of the same index: refused too.
    const crossed = new CopiedDigester(
      twoSegs,
      new Map([
        [0, 'w'],
        [1, 'w'],
      ]),
      ['w'],
    );
    crossed.onTileBytes(Uint8Array.of(1), runs[0] as NonNullable<(typeof runs)[0]>, 0);
    expect(() =>
      crossed.onTileBytes(Uint8Array.of(4, 5), runs[1] as NonNullable<(typeof runs)[1]>, 0),
    ).toThrow('ended short (segment 1, tile 0)');
    backwards.onTileBytes(Uint8Array.of(1, 2, 3), runs[0] as NonNullable<(typeof runs)[0]>, 0);
    backwards.onTileBytes(Uint8Array.of(4, 5), runs[1] as NonNullable<(typeof runs)[1]>, 0);
    expect(() =>
      backwards.onTileBytes(Uint8Array.of(1, 2, 3), runs[0] as NonNullable<(typeof runs)[0]>, 0),
    ).toThrow('segment 0 came out of order');
    // A segment never laid out is refused as one.
    expect(
      () => new CopiedDigester({ ...layout, segments: [] }, new Map([[0, 'w']]), ['w']),
    ).toThrow('segment 0 was never laid out');
  });

  it('gives a copied work tile with no tiles the digest of none', () => {
    const layout = layoutArchive([], zoomOf);
    const digester = new CopiedDigester(layout, new Map(), ['empty']);
    expect(digester.finish()).toEqual({ empty: new WorkTileDigest().result() });
  });
});

describe('verify’s side: a work tile read back by range', () => {
  it('reads each blob once, a span at a time, and digests as the assembler does', async () => {
    const data = Buffer.from(Array.from({ length: 64 }, (_, i) => i));
    const reads: [number, number][] = [];
    const range = async (o: number, n: number) => {
      reads.push([o, n]);
      return new Uint8Array(data.subarray(o, o + n));
    };
    // Tiles 1–3 contiguous, tile 4 a repeat of tile 1's blob, tile 5 after a gap.
    const tiles = [
      { tileId: 1, offset: 0, length: 4 },
      { tileId: 2, offset: 4, length: 4 },
      { tileId: 3, offset: 8, length: 4 },
      { tileId: 4, offset: 0, length: 4 },
      { tileId: 5, offset: 40, length: 8 },
    ];
    const { digest, sha256, bytesRead } = await digestPublished(range, tiles, 1);
    expect(reads).toEqual([
      [0, 12],
      [40, 8],
    ]);
    // Each blob once: tile 4's repeat of tile 1 is not read again.
    expect(bytesRead).toBe(20);
    const want = new WorkTileDigest();
    for (const t of tiles) {
      want.add(t.tileId, t.length, sha(data.subarray(t.offset, t.offset + t.length)));
    }
    expect(digest).toEqual(want.result());
    expect(sha256.get(4)).toBe(sha256.get(1));
    expect((await digestPublished(range, [])).digest).toEqual(new WorkTileDigest().result());
  });
});
