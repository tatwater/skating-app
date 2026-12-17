import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Stop } from './stop';
import { tempDir } from './testing';
import { entryChunks, linesOf, readZipDirectory, ZipWriter } from './zip';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());

async function text(path: string, name: string): Promise<string> {
  const entry = (await readZipDirectory(path)).find((e) => e.name === name);
  if (!entry) throw new Error(`no ${name}`);
  const parts: Buffer[] = [];
  for await (const c of entryChunks(path, entry)) parts.push(c);
  return Buffer.concat(parts).toString('utf8');
}

describe('the ZIP writer and reader', () => {
  test('entries written as they are produced read back the same', async () => {
    const path = join(dir, 'a.zip');
    const out = await ZipWriter.create(path);
    async function* many() {
      for (let i = 0; i < 20_000; i++) yield `{"n":${i},"é":"ü"}\n`;
    }
    await out.add('t/documents.jsonl', many());
    await out.add('README.md', 'hello');
    await out.add('empty', '');
    expect(out.bytes).toBeGreaterThan(0);
    await out.finish();
    const lines: string[] = [];
    const entry = (await readZipDirectory(path))[0];
    if (!entry) throw new Error('no entry');
    for await (const l of linesOf(entryChunks(path, entry))) lines.push(l);
    expect(lines).toHaveLength(20_000);
    expect(lines[19_999]).toBe('{"n":19999,"é":"ü"}');
    expect(await text(path, 'README.md')).toBe('hello');
    expect(await text(path, 'empty')).toBe('');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  test('the same input writes the same bytes', async () => {
    const write = async (name: string) => {
      const out = await ZipWriter.create(join(dir, name));
      await out.add('x', 'same');
      await out.finish();
      return readFile(join(dir, name));
    };
    expect((await write('s1.zip')).equals(await write('s2.zip'))).toBe(true);
  });

  test('an output that exists is never overwritten', async () => {
    const path = join(dir, 'exists.zip');
    await writeFile(path, 'mine');
    await expect(ZipWriter.create(path)).rejects.toThrow(Stop);
    expect(await readFile(path, 'utf8')).toBe('mine');
  });

  test('a file that appears at the output meanwhile is kept, and the partial stays', async () => {
    const path = join(dir, 'race.zip');
    const out = await ZipWriter.create(path);
    await out.add('x', 'y');
    await writeFile(path, 'theirs');
    await expect(out.finish()).rejects.toThrow('already exists; the output is kept at');
    expect(await readFile(path, 'utf8')).toBe('theirs');
    // The commands abort on any error; a finished output that couldn't be moved stays.
    await out.abort();
    expect((await stat(`${path}.partial`)).isFile()).toBe(true);
  });

  test('an aborted output leaves nothing behind', async () => {
    const path = join(dir, 'aborted.zip');
    const out = await ZipWriter.create(path);
    await out.add('x', 'y');
    await out.abort();
    await expect(stat(`${path}.partial`)).rejects.toThrow();
    await expect(stat(path)).rejects.toThrow();
  });

  test('a damaged entry stops on its checksum', async () => {
    const path = join(dir, 'damaged.zip');
    const out = await ZipWriter.create(path);
    await out.add('x', 'a'.repeat(5000) + 'b'.repeat(5000));
    await out.finish();
    const bytes = await readFile(path);
    const entry = (await readZipDirectory(path))[0];
    if (!entry) throw new Error('no entry');
    // Flip a bit in the deflated stream's stored-or-coded body, past the local header.
    const at = entry.localOffset + 30 + 1 + 4;
    bytes[at] = (bytes[at] ?? 0) ^ 0x01;
    const bad = join(dir, 'damaged2.zip');
    await writeFile(bad, bytes);
    const read = async () => {
      for await (const _ of entryChunks(bad, entry));
    };
    await expect(read()).rejects.toThrow();
  });

  test('a file that is not a ZIP stops', async () => {
    const path = join(dir, 'not.zip');
    await writeFile(path, 'not a zip at all, just some text that is long enough');
    await expect(readZipDirectory(path)).rejects.toThrow(Stop);
    const tiny = join(dir, 'tiny.zip');
    await writeFile(tiny, 'x');
    await expect(readZipDirectory(tiny)).rejects.toThrow(Stop);
  });

  test('a line split across chunks is joined, a blank line skipped, a last line without newline kept', async () => {
    async function* chunks() {
      yield Buffer.from('{"a":1}\n{"b"');
      yield Buffer.from(':2}\n\n');
      yield Buffer.from('{"c":3}');
    }
    const lines: string[] = [];
    for await (const l of linesOf(chunks())) lines.push(l);
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  test('a ZIP64 archive, as Convex writes one, reads through its ZIP64 records', async () => {
    const name = Buffer.from('t/documents.jsonl');
    const data = Buffer.from('{"a":1}\n');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(0xffffffff, 20);
    central.writeUInt32LE(0xffffffff, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(28, 30);
    central.writeUInt32LE(0xffffffff, 42);
    const extra = Buffer.alloc(28);
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(data.length), 4);
    extra.writeBigUInt64LE(BigInt(data.length), 12);
    extra.writeBigUInt64LE(0n, 20);
    const cdOffset = local.length + name.length + data.length;
    const cd = Buffer.concat([central, name, extra]);
    const z64 = Buffer.alloc(56);
    z64.writeUInt32LE(0x06064b50, 0);
    z64.writeBigUInt64LE(44n, 4);
    z64.writeBigUInt64LE(1n, 24);
    z64.writeBigUInt64LE(1n, 32);
    z64.writeBigUInt64LE(BigInt(cd.length), 40);
    z64.writeBigUInt64LE(BigInt(cdOffset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(cdOffset + cd.length), 8);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(0xffffffff, 12);
    end.writeUInt32LE(0xffffffff, 16);
    const path = join(dir, 'z64.zip');
    await writeFile(path, Buffer.concat([local, name, data, cd, z64, locator, end]));
    expect(await text(path, 't/documents.jsonl')).toBe('{"a":1}\n');

    const broken = join(dir, 'z64-broken.zip');
    await writeFile(broken, Buffer.concat([local, name, data, cd, z64, Buffer.alloc(20), end]));
    await expect(readZipDirectory(broken)).rejects.toThrow('locator');
  });

  test('a compression method it does not read stops', async () => {
    const path = join(dir, 'm.zip');
    const out = await ZipWriter.create(path);
    await out.add('x', 'y');
    await out.finish();
    const entry = (await readZipDirectory(path))[0];
    if (!entry) throw new Error('no entry');
    const read = async () => {
      for await (const _ of entryChunks(path, { ...entry, method: 12 }));
    };
    await expect(read()).rejects.toThrow('compression');
  });
});
