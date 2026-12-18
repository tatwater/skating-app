/**
 * A ZIP reader and writer that stream: the snapshot is about 184 MB zipped and 700 MB unzipped, one
 * table 110 MB, so no entry is ever held whole.
 *
 * - **Reading** goes through the central directory (ZIP64 included, as Convex writes it), then
 *   inflates one entry at a time from its offset, checking its CRC-32 and size at the end.
 * - **Writing** deflates each entry as it is produced, with a data descriptor after it, the way
 *   Convex's own export does, into `<out>.partial`; `finish` renames it into place only if nothing is
 *   at `<out>` (refusing to overwrite), so a run that dies leaves no ZIP that looks finished. Files are
 *   mode 600. The writer refuses anything that would need ZIP64 (4 GiB): the snapshot is far under it.
 */

import { createReadStream } from 'node:fs';
import { type FileHandle, link, open, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw, createInflateRaw } from 'node:zlib';
import { Stop } from './stop';

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const MAX32 = 0xffffffff;
const BATCH = 1 << 20;

async function readAt(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await fh.read(buf, 0, length, position);
  if (bytesRead !== length) throw new Stop('layout: the ZIP ends early');
  return buf;
}

/** Every entry in a ZIP's central directory, in order. */
export async function readZipDirectory(path: string): Promise<ZipEntry[]> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const tailLength = Math.min(size, 22 + 0xffff);
    const tail = await readAt(fh, size - tailLength, tailLength);
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD) {
        at = i;
        break;
      }
    }
    if (at < 0) throw new Stop('layout: not a ZIP (no end of central directory)');
    let entries = tail.readUInt16LE(at + 10);
    let cdSize = tail.readUInt32LE(at + 12);
    let cdOffset = tail.readUInt32LE(at + 16);
    if (entries === 0xffff || cdSize === MAX32 || cdOffset === MAX32) {
      const locatorAt = size - tailLength + at - 20;
      const locator = await readAt(fh, locatorAt, 20);
      if (locator.readUInt32LE(0) !== ZIP64_LOCATOR)
        throw new Stop('layout: a ZIP64 end without its locator');
      const z64 = await readAt(fh, Number(locator.readBigUInt64LE(8)), 56);
      if (z64.readUInt32LE(0) !== ZIP64_EOCD) throw new Stop('layout: a broken ZIP64 end record');
      entries = Number(z64.readBigUInt64LE(32));
      cdSize = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }
    const cd = await readAt(fh, cdOffset, cdSize);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < entries; i++) {
      if (cd.readUInt32LE(p) !== CENTRAL) throw new Stop('layout: a broken central directory');
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      let compressedSize = cd.readUInt32LE(p + 20);
      let entrySize = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28);
      const extraLength = cd.readUInt16LE(p + 30);
      const commentLength = cd.readUInt16LE(p + 32);
      let localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLength);
      // ZIP64's extra field holds, in this order, each of the three that is 0xffffffff above.
      let e = p + 46 + nameLength;
      const extraEnd = e + extraLength;
      while (e + 4 <= extraEnd) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (entrySize === MAX32) {
            entrySize = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (compressedSize === MAX32) {
            compressedSize = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (localOffset === MAX32) localOffset = Number(cd.readBigUInt64LE(q));
        }
        e += 4 + len;
      }
      out.push({ name, method, crc, compressedSize, size: entrySize, localOffset });
      p = extraEnd + commentLength;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** One entry's bytes, inflated, in chunks; its CRC-32 and size are checked once it ends. */
export async function* entryChunks(path: string, entry: ZipEntry): AsyncGenerator<Buffer> {
  const fh = await open(path, 'r');
  let start: number;
  try {
    const local = await readAt(fh, entry.localOffset, 30);
    if (local.readUInt32LE(0) !== LOCAL)
      throw new Stop(`layout: ${entry.name} has no local header`);
    start = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    await fh.close();
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Stop(`layout: ${entry.name} uses a compression this filter doesn't read`);
  }
  let crc = 0;
  let size = 0;
  if (entry.compressedSize > 0) {
    const raw = createReadStream(path, { start, end: start + entry.compressedSize - 1 });
    let source: AsyncIterable<Buffer> = raw;
    if (entry.method === 8) {
      const inflate = createInflateRaw();
      raw.on('error', (error) => inflate.destroy(error));
      raw.pipe(inflate);
      source = inflate;
    }
    for await (const chunk of source) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield chunk;
    }
  }
  if (crc !== entry.crc || size !== entry.size) {
    throw new Stop(`layout: ${entry.name} fails its checksum`);
  }
}

/** Lines of text from a stream of bytes, split on `\n`; blank lines are skipped. */
export async function* linesOf(chunks: AsyncIterable<Buffer>): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of chunks) {
    let buf = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
    let at = buf.indexOf(10);
    while (at >= 0) {
      if (at > 0) yield buf.toString('utf8', 0, at);
      buf = buf.subarray(at + 1);
      at = buf.indexOf(10);
    }
    rest = Buffer.from(buf);
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

interface Written {
  name: string;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

/** DOS date 1980-01-01, time 00:00: a fixed stamp, so the same input writes the same bytes. */
const DOS_DATE = 0x21;
const DOS_TIME = 0;

export class ZipWriter {
  private offset = 0;
  private readonly written: Written[] = [];
  private closed = false;
  /** Set when the finished file couldn't be moved into place: `abort` keeps it. */
  private kept = false;

  private constructor(
    private readonly fh: FileHandle,
    readonly path: string,
    private readonly partial: string,
  ) {}

  /** Opens `<path>.partial` for writing; refuses if either it or `<path>` already exists. */
  static async create(path: string): Promise<ZipWriter> {
    const partial = `${path}.partial`;
    const fh = await open(path, 'r').then(
      async (existing) => {
        await existing.close();
        throw new Stop(`refused: ${path} already exists`);
      },
      () =>
        open(partial, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
          throw new Stop(
            `refused: ${partial} is left from an earlier run; delete it once you've checked no other run is writing it`,
          );
        }),
    );
    return new ZipWriter(fh, path, partial);
  }

  private async put(buf: Buffer): Promise<void> {
    await this.fh.write(buf);
    this.offset += buf.length;
  }

  /** Writes one entry, deflating `content` as it is produced. */
  async add(name: string, content: AsyncIterable<string | Buffer> | string): Promise<void> {
    const nameBytes = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0808, 6); // a data descriptor follows; the name is UTF-8
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(DOS_TIME, 10);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt16LE(nameBytes.length, 26);
    const offset = this.offset;
    await this.put(Buffer.concat([header, nameBytes]));

    let crc = 0;
    let size = 0;
    let compressedSize = 0;
    // Rows arrive one line at a time; they go to the deflater in batches of about 1 MiB.
    async function* bytes() {
      let batch: Buffer[] = [];
      let batched = 0;
      const flush = () => {
        const buf = Buffer.concat(batch, batched);
        crc = crc32(buf, crc);
        size += buf.length;
        batch = [];
        batched = 0;
        return buf;
      };
      for await (const piece of typeof content === 'string' ? [content] : content) {
        const buf = typeof piece === 'string' ? Buffer.from(piece, 'utf8') : piece;
        batch.push(buf);
        batched += buf.length;
        if (batched >= BATCH) yield flush();
      }
      if (batched > 0) yield flush();
    }
    await pipeline(
      bytes,
      createDeflateRaw({ level: 6 }),
      async (deflated: AsyncIterable<Buffer>) => {
        for await (const chunk of deflated) {
          compressedSize += chunk.length;
          await this.put(chunk);
        }
      },
    );
    if (size > MAX32 || compressedSize > MAX32 || offset > MAX32) {
      throw new Stop(`refused: ${name} would need ZIP64, which this writer doesn't write`);
    }
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(DESCRIPTOR, 0);
    descriptor.writeUInt32LE(crc >>> 0, 4);
    descriptor.writeUInt32LE(compressedSize, 8);
    descriptor.writeUInt32LE(size, 12);
    await this.put(descriptor);
    this.written.push({ name, crc: crc >>> 0, compressedSize, size, offset });
  }

  /** Writes the central directory and moves the file into place. */
  async finish(): Promise<void> {
    const cdOffset = this.offset;
    for (const w of this.written) {
      const nameBytes = Buffer.from(w.name, 'utf8');
      const rec = Buffer.alloc(46);
      rec.writeUInt32LE(CENTRAL, 0);
      rec.writeUInt16LE(20, 4);
      rec.writeUInt16LE(20, 6);
      rec.writeUInt16LE(0x0808, 8);
      rec.writeUInt16LE(8, 10);
      rec.writeUInt16LE(DOS_TIME, 12);
      rec.writeUInt16LE(DOS_DATE, 14);
      rec.writeUInt32LE(w.crc, 16);
      rec.writeUInt32LE(w.compressedSize, 20);
      rec.writeUInt32LE(w.size, 24);
      rec.writeUInt16LE(nameBytes.length, 28);
      rec.writeUInt32LE(w.offset, 42);
      await this.put(Buffer.concat([rec, nameBytes]));
    }
    const cdSize = this.offset - cdOffset;
    if (this.written.length > 0xfffe || this.offset > MAX32) {
      throw new Stop('refused: the output would need ZIP64, which this writer doesn’t write');
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(EOCD, 0);
    end.writeUInt16LE(this.written.length, 8);
    end.writeUInt16LE(this.written.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdOffset, 16);
    await this.put(end);
    await this.fh.close();
    this.closed = true;
    // `link` refuses an existing target, so a file that appeared at `path` meanwhile is never replaced.
    try {
      await link(this.partial, this.path);
    } catch (error) {
      this.kept = true;
      const code = (error as NodeJS.ErrnoException).code;
      throw new Stop(
        code === 'EEXIST'
          ? `refused: ${this.path} already exists; the output is kept at ${this.partial}`
          : `the output couldn't be moved into place (${code ?? 'unknown'}); it is kept at ${this.partial}`,
      );
    }
    await unlink(this.partial);
  }

  /** Abandons the output: the partial file is removed, unless it is a finished one `finish` kept. */
  async abort(): Promise<void> {
    if (!this.closed) await this.fh.close();
    this.closed = true;
    if (!this.kept) await unlink(this.partial).catch(() => undefined);
  }

  /** Bytes written so far. */
  get bytes(): number {
    return this.offset;
  }
}
