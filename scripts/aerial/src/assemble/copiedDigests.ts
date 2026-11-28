/**
 * **What verify needs about the copied tiles, recorded as they are copied** (B05 §2.4–§2.5; PR
 * #188's tenth review, the founder's ruling). A `--from-current` build copies its unchanged work
 * tiles' tiles out of the base archive, and cleanup deletes that archive a week after the build went
 * live — so verify can't go back to it. The assembler instead records, per copied work tile, which
 * tiles it holds and a digest of their bytes, computed from the bytes it streamed (read from the
 * base, and exactly what it wrote: `writer.ts`' `onTileBytes`), and verify holds the published
 * archive to that. Nothing here reads the base a second time, and nothing reads its record: a base
 * that was itself a `--from-current` build is just bytes.
 *
 * **The digest, per copied work tile**, over its tiles at tile zooms 11–17 in tile-id order:
 *
 * - `tiles` — how many; `bytes` — their lengths summed (a repeat counts its blob again);
 * - `index` — SHA-256 over each tile's id (8 bytes, big-endian) and length (4 bytes, big-endian):
 *   the tile set, checkable from the published directories alone;
 * - `content` — SHA-256 over each tile's id, length and the SHA-256 of its bytes (8 + 4 + 32): the
 *   bytes. Over each tile's hash rather than its bytes because the writer never reads a repeat
 *   again (a blob is written once; another tile pointing at it is a directory entry, and may not be
 *   read at all), so a repeat contributes its blob's hash, kept from when that blob streamed.
 *
 * One entry is ~200 bytes of JSON; a region of 1,764 work tiles, every one copied, is ~350 KB — so it
 * is its own object beside the record, `<build prefix>assembly-copied.json`, which the record names
 * with its length and hash (`AssemblyRecord.copied`), not part of the record verify and every re-run
 * read whole.
 */

import { createHash, type Hash } from 'node:crypto';
import { buildPrefix } from '../keys';
import type { Layout, ReadRun } from './layout';

/** One copied work tile's tiles, as the assembler streamed them (and verify reads them back). */
export interface CopiedWorkTileDigest {
  tiles: number;
  bytes: number;
  /** SHA-256 (hex) over every tile's id and length, in tile-id order. */
  index: string;
  /** SHA-256 (hex) over every tile's id, length and the SHA-256 of its bytes, in tile-id order. */
  content: string;
}

/** `<build prefix>assembly-copied.json`: what the assembly record's `copied` names. */
export interface CopiedDigests {
  version: typeof COPIED_DIGESTS_VERSION;
  campaign: string;
  /** The archive the tiles were copied from (provenance only: verify never reads it). */
  copiedFrom: string;
  /** Every copied work tile, by key. */
  workTiles: Record<string, CopiedWorkTileDigest>;
}

export const COPIED_DIGESTS_VERSION = 1;

/** Where the copied tiles' digests live, beside the record. */
export function copiedDigestsKey(campaign: string, pilot?: string): string {
  return `${buildPrefix(campaign, pilot)}assembly-copied.json`;
}

/**
 * The digest of one work tile's tiles, fed in tile-id order — the one definition both sides use.
 * Fed without hashes (`add(id, length)`), it is the tile set alone (`content` is then `null`): what
 * verify can check from the published directories before it reads a byte.
 */
export class WorkTileDigest {
  private readonly indexHash: Hash = createHash('sha256');
  private readonly contentHash: Hash = createHash('sha256');
  private readonly row = Buffer.alloc(44);
  private tiles = 0;
  private bytes = 0;
  private lastId = -1;
  private hashed = true;

  /** One tile: its id, its length, and (for `content`) the SHA-256 of its bytes (32 bytes). */
  add(tileId: number, length: number, sha256?: Uint8Array): void {
    if (tileId <= this.lastId) throw new Error(`tile ${tileId} after ${this.lastId}: not in order`);
    this.lastId = tileId;
    // An id to 2^48 (tile zoom 23) in the low six of eight bytes; the high two stay zero.
    this.row.writeUInt16BE(0, 0);
    this.row.writeUIntBE(tileId, 2, 6);
    this.row.writeUInt32BE(length, 8);
    this.indexHash.update(this.row.subarray(0, 12));
    if (sha256 === undefined) {
      this.hashed = false;
    } else {
      this.row.set(sha256, 12);
      this.contentHash.update(this.row);
    }
    this.tiles++;
    this.bytes += length;
  }

  result(): Omit<CopiedWorkTileDigest, 'content'> & { content: string | null } {
    return {
      tiles: this.tiles,
      bytes: this.bytes,
      index: this.indexHash.digest('hex'),
      content: this.hashed ? this.contentHash.digest('hex') : null,
    };
  }
}

/** A copied tile's blob, by its place in the base archive (`assemble.ts`' stand-in content key). */
const place = (offset: number, length: number): string => `${offset}:${length}`;

/**
 * **The assembler's side**: fed every kept tile's bytes as the writer streams them
 * (`onTileBytes`), it hashes each copied tile and folds it into its work tile's digest in tile-id
 * order — the stream's order, zoom by zoom, so a work tile's tiles arrive ascending across its
 * segments. A copied tile the stream doesn't carry is a repeat (`emit` 0: its blob was written
 * earlier), and takes the hash its blob had then; only blobs some repeat points back to are kept.
 */
export class CopiedDigester {
  private readonly digests = new Map<string, WorkTileDigest>();
  /** The copied segments' indexes in `layout.segments`, ascending: the stream's order. */
  private readonly order: number[];
  private readonly workTileOf: Map<number, string>;
  /** Blobs a later repeat points back to, and their hashes once streamed. */
  private readonly wanted = new Set<string>();
  private readonly kept = new Map<string, Uint8Array>();
  private at = 0;
  private next = 0;
  private current: { segment: number; tile: number; hash: Hash; left: number } | null = null;

  /**
   * `segments` names each copied segment's work tile, by its index in `layout.segments`;
   * `workTiles` is every copied work tile (one with no tiles still has a digest: none).
   */
  constructor(
    private readonly layout: Layout,
    segments: ReadonlyMap<number, string>,
    workTiles: readonly string[],
  ) {
    for (const key of workTiles) this.digests.set(key, new WorkTileDigest());
    this.workTileOf = new Map(segments);
    this.order = [...segments.keys()].sort((a, b) => a - b);
    for (const s of this.order) {
      const seg = this.segment(s);
      const emit = seg.emit as Uint8Array;
      for (let i = 0; i < seg.tileId.length; i++) {
        if (emit[i] === 0) {
          this.wanted.add(place(seg.srcOffset[i] as number, seg.length[i] as number));
        }
      }
    }
  }

  private segment(s: number) {
    const seg = this.layout.segments[s];
    if (seg?.emit === undefined) throw new Error(`segment ${s} was never laid out`);
    return seg;
  }

  /** `writer.ts`' `onTileBytes`. */
  onTileBytes = (bytes: Uint8Array, run: ReadRun, cut: number): void => {
    if (!this.workTileOf.has(run.segment)) return;
    const tile = run.first + cut;
    if (this.current === null) {
      this.through(run.segment, tile);
      const seg = this.segment(run.segment);
      this.current = {
        segment: run.segment,
        tile,
        hash: createHash('sha256'),
        left: seg.length[tile] as number,
      };
    } else if (this.current.segment !== run.segment || this.current.tile !== tile) {
      throw new Error(`a copied tile's bytes ended short (segment ${run.segment}, tile ${tile})`);
    }
    this.current.hash.update(bytes);
    this.current.left -= bytes.length;
    if (this.current.left < 0) throw new Error(`a copied tile ran past its length`);
    if (this.current.left === 0) {
      this.add(run.segment, tile, this.current.hash.digest());
      this.current = null;
      this.next = tile + 1;
    }
  };

  /** Fold in every copied tile before segment `s`'s tile `tile` the stream didn't carry. */
  private through(s: number, tile: number): void {
    while ((this.order[this.at] as number) < s) {
      this.repeats(this.order[this.at] as number, Number.POSITIVE_INFINITY);
      this.at++;
      this.next = 0;
    }
    if (this.order[this.at] !== s) throw new Error(`segment ${s} came out of order`);
    this.repeats(s, tile);
  }

  private repeats(s: number, until: number): void {
    const seg = this.segment(s);
    const end = Math.min(until, seg.tileId.length);
    for (; this.next < end; this.next++) {
      const i = this.next;
      const key = place(seg.srcOffset[i] as number, seg.length[i] as number);
      const sha = (seg.emit as Uint8Array)[i] === 0 ? this.kept.get(key) : undefined;
      if (sha === undefined) {
        throw new Error(`copied tile ${seg.tileId[i]} was neither streamed nor a repeat of one`);
      }
      this.add(s, i, sha);
    }
  }

  private add(s: number, i: number, sha: Uint8Array): void {
    const seg = this.segment(s);
    const length = seg.length[i] as number;
    const key = place(seg.srcOffset[i] as number, length);
    if ((seg.emit as Uint8Array)[i] === 1 && this.wanted.has(key)) this.kept.set(key, sha);
    (this.digests.get(this.workTileOf.get(s) as string) as WorkTileDigest).add(
      seg.tileId[i] as number,
      length,
      sha,
    );
  }

  /** Once the stream has ended: every copied work tile's digest. */
  finish(): Record<string, CopiedWorkTileDigest> {
    if (this.current !== null) throw new Error('the stream ended inside a copied tile');
    for (; this.at < this.order.length; this.at++) {
      this.repeats(this.order[this.at] as number, Number.POSITIVE_INFINITY);
      this.next = 0;
    }
    const out: Record<string, CopiedWorkTileDigest> = {};
    for (const key of [...this.digests.keys()].sort()) {
      out[key] = (this.digests.get(key) as WorkTileDigest).result() as CopiedWorkTileDigest;
    }
    return out;
  }
}

/** One published tile: its id and its blob's place in the archive (absolute offset, length). */
export interface PlacedTile {
  tileId: number;
  offset: number;
  length: number;
}

/** The most one range read of a work tile's blobs spans (they are contiguous in a clustered archive). */
const READ_SPAN = 16 << 20;

/**
 * **Verify's side**: one copied work tile's tiles read back out of the published archive (`tiles`
 * in tile-id order, from its directories), digested by the same definition. Its blobs are read by
 * range a span at a time — a clustered archive keeps a work tile's tiles at a zoom in one run — a
 * few spans in flight, each blob read once however many tiles point at it. Returns the digest,
 * each tile's hash (hex), for the spot reads, and the bytes read (each blob once).
 */
export async function digestPublished(
  range: (offset: number, length: number) => Promise<Uint8Array>,
  tiles: readonly PlacedTile[],
  inFlight = 4,
): Promise<{ digest: CopiedWorkTileDigest; sha256: Map<number, string>; bytesRead: number }> {
  const blobs = [...new Map(tiles.map((t) => [place(t.offset, t.length), t])).values()].sort(
    (a, b) => a.offset - b.offset || a.length - b.length,
  );
  const spans: { start: number; end: number; blobs: PlacedTile[] }[] = [];
  for (const b of blobs) {
    const last = spans[spans.length - 1];
    if (
      last !== undefined &&
      b.offset === last.end &&
      b.offset + b.length - last.start <= READ_SPAN
    ) {
      last.end = b.offset + b.length;
      last.blobs.push(b);
    } else {
      spans.push({ start: b.offset, end: b.offset + b.length, blobs: [b] });
    }
  }
  const hashes = new Map<string, Buffer>();
  const bytesRead = spans.reduce((n, s) => n + (s.end - s.start), 0);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < spans.length) {
      const span = spans[next++] as (typeof spans)[number];
      const bytes = await range(span.start, span.end - span.start);
      for (const b of span.blobs) {
        const at = b.offset - span.start;
        hashes.set(
          place(b.offset, b.length),
          createHash('sha256')
            .update(bytes.subarray(at, at + b.length))
            .digest(),
        );
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(inFlight, spans.length)) }, worker));
  const digest = new WorkTileDigest();
  const sha256 = new Map<number, string>();
  for (const t of tiles) {
    const h = hashes.get(place(t.offset, t.length)) as Buffer;
    digest.add(t.tileId, t.length, h);
    sha256.set(t.tileId, h.toString('hex'));
  }
  return { digest: digest.result() as CopiedWorkTileDigest, sha256, bytesRead };
}
