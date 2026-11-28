import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { NaipCellIndex } from '@skating/core';
import { PMTiles, tileIdToZxy } from 'pmtiles';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readArchiveEntries, storeSource, tilesInRange } from './assemble/archiveRead';
import { type AssembledManifest, assemble, assemblyKeys } from './assemble/assemble';
import { type CopiedDigests, copiedDigestsKey } from './assemble/copiedDigests';
import { fileStore, fileUploads, type ObjectStore, sha256Hex } from './assemble/stores';
import { hashRenderer, writeBuildManifest, writeSyntheticBuild } from './assemble/synthetic';
import { writeToMemory } from './assemble/testArchive';
import { tileBox, workTileIdRange, worldPixel } from './assemble/tileGrid';
import { buildRoot, pendingBuilds, planCleanup } from './cleanup';
import {
  archiveKey,
  archiveName,
  buildManifestKey,
  indexKey,
  manifestKey,
  shardKeys,
} from './keys';
import { pmtilesCliCheck, publicUrl, sampleIds, verifyBuild } from './verify';
import { boxPixelsAtZ16, coverage, seams, tileAt, writeReport } from './verifyReport';

const CAMPAIGN = 'naip-pilot-20261212';
const PILOT = 'champlain';
const TILES = { meanBytes: 48, dupEvery: 17, density: (z: number) => (z <= 12 ? 1 : 0.01) };
const WORK = [
  { z: 11, x: 603, y: 731 },
  { z: 11, x: 604, y: 731 },
];

let root: string;
let manifest: AssembledManifest;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'naip-verify-'));
  const build = await writeSyntheticBuild(root, {
    campaign: CAMPAIGN,
    pilot: PILOT,
    workTiles: WORK,
    tiles: TILES,
  });
  const upload = fileUploads(root);
  await assemble(build.manifest, {
    store: fileStore(root),
    upload: (k) => upload(k),
    renderer: hashRenderer,
  });
  manifest = JSON.parse(await readFile(join(root, manifestKey(CAMPAIGN, PILOT)), 'utf8'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** The public URL as a browser's fetch sees it: a gzip-encoded object arrives decoded. */
function decoding(store: ObjectStore): ObjectStore {
  return {
    ...store,
    async get(key) {
      const bytes = await store.get(key);
      return bytes !== null && bytes[0] === 0x1f && bytes[1] === 0x8b
        ? new Uint8Array(gunzipSync(bytes))
        : bytes;
    },
  };
}

/** Synthetic cells aren't on the real grid: a box's cells are those of the work tile at its middle. */
const cellsIn = (box: { minLat: number; minLng: number; maxLat: number; maxLng: number }) => {
  const p = worldPixel((box.minLng + box.maxLng) / 2, (box.minLat + box.maxLat) / 2, 11);
  const key = `11/${Math.floor(p.x / 256)}/${Math.floor(p.y / 256)}`;
  return manifest.workTiles.find((w) => w.key === key)?.cells ?? [];
};

const deps = (patch: object = {}) => ({
  published: decoding(fileStore(root)),
  build: fileStore(root),
  cellsIn,
  parseIndex: (json: unknown) => json as NaipCellIndex,
  spotReads: 10_000,
  ...patch,
});

const problemsOf = async (patch: object = {}) => {
  const out = await verifyBuild(CAMPAIGN, PILOT, deps(patch));
  return { out, all: out.checks.flatMap((c) => c.problems).join('\n') };
};

const rewriteJson = async (
  key: string,
  edit: (v: Record<string, unknown>) => unknown,
  gz = false,
) => {
  const raw = await readFile(join(root, key));
  const json = JSON.parse((gz ? gunzipSync(raw) : raw).toString('utf8'));
  const next = Buffer.from(JSON.stringify(edit(json)));
  await writeFile(join(root, key), gz ? gzipSync(next) : next);
  return next;
};

describe('verify passes a good build', () => {
  it('every check, every tile compared, the client’s parse run on the published index', async () => {
    let parsed = 0;
    const heard: string[] = [];
    const { out, all } = await problemsOf({
      parseIndex: (json: unknown, name: string) => {
        parsed++;
        expect(name).toBe('naip-summer-20261212.pmtiles');
        return json as NaipCellIndex;
      },
      indexHeaders: async () => ({ 'content-encoding': 'gzip', 'content-length': '123' }),
      onCheck: (c: { name: string }) => heard.push(c.name),
    });
    expect(all).toBe('');
    expect(out.ok).toBe(true);
    expect(parsed).toBe(1);
    expect(heard).toEqual(['archive', 'counts', 'copies', 'spot reads', 'dates']);
    const counts = out.checks.find((c) => c.name === 'counts')?.counts;
    expect(counts?.missing).toBe(0);
    expect(counts?.addressed).toBe(counts?.expected);
    expect(out.checks.find((c) => c.name === 'spot reads')?.counts.compared).toBe(
      counts?.addressed,
    );
    expect(out.checks.find((c) => c.name === 'dates')?.notes[0]).toBe(
      'index served with content-encoding gzip, content-length 123',
    );
  });
});

describe('verify refuses', () => {
  it('a landed work tile whose shard index is gone', async () => {
    const keys = shardKeys(CAMPAIGN, WORK[0] as (typeof WORK)[number], PILOT);
    await rm(join(root, keys.index));
    const { out, all } = await problemsOf();
    expect(out.ok).toBe(false);
    expect(all).toContain('work tile 11/603/731 has no index');
  });

  it('a missing work tile (its done record gone)', async () => {
    const keys = shardKeys(CAMPAIGN, WORK[1] as (typeof WORK)[number], PILOT);
    await rm(join(root, keys.done));
    const { out, all } = await problemsOf();
    expect(out.ok).toBe(false);
    expect(all).toContain('work tile 11/604/731 has not landed');
    expect(all).toContain('is in the archive but in no source');
  });

  it('a zoom gap, and tiles the archive has that no source explains', async () => {
    // Replace the published archive with the same one minus zoom 15 (re-assembled from a doctored
    // index is the assembler's refusal; here the archive itself is wrong).
    const first = shardKeys(CAMPAIGN, WORK[0] as (typeof WORK)[number], PILOT);
    await rewriteJson(first.index, (idx) => idx);
    const archive = new PMTiles(storeSource(fileStore(root), archiveKey(CAMPAIGN, PILOT)));
    const header = await archive.getHeader();
    const { writeToMemory } = await import('./assemble/testArchive');
    const tiles: { tileId: number; bytes: Uint8Array }[] = [];
    const { readArchiveEntries } = await import('./assemble/archiveRead');
    const entries = await readArchiveEntries(
      storeSource(fileStore(root), archiveKey(CAMPAIGN, PILOT)),
    );
    const raw = await readFile(join(root, archiveKey(CAMPAIGN, PILOT)));
    for (let i = 0; i < entries.entries.count; i++) {
      const id = entries.entries.tileId[i] as number;
      if (tileIdToZxy(id)[0] === 15) continue;
      const o = header.tileDataOffset + (entries.entries.offset[i] as number);
      tiles.push({
        tileId: id,
        bytes: new Uint8Array(raw.subarray(o, o + (entries.entries.length[i] as number))),
      });
    }
    const { bytes } = await writeToMemory([{ source: 's', tiles }], { minZoom: 7, maxZoom: 17 });
    await writeFile(join(root, archiveKey(CAMPAIGN, PILOT)), bytes);
    const { all } = await problemsOf();
    expect(all).toContain('zoom 15 has no tile');
    expect(all).toContain('is in its source but not in the archive');
    expect(all).toContain(`the archive is ${bytes.length} bytes, the manifest says`);
  });

  it('a byte mismatch between a tile and its shard', async () => {
    const pack = shardKeys(CAMPAIGN, WORK[0] as (typeof WORK)[number], PILOT).pack;
    const bytes = await readFile(join(root, pack));
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 0xff;
    await writeFile(join(root, pack), bytes);
    const { all } = await problemsOf();
    expect(all).toMatch(/tile \d+\/\d+\/\d+ differs from its shard source/);
    expect(all).toContain("its shard bytes don't match the shard's own index");
  });

  it('an undated cell, and tiles that would draw undated', async () => {
    const victim = manifest.cells[0]?.key as string;
    const dropped = new Set(manifest.workTiles[0]?.cells);
    const next = await rewriteJson(
      indexKey(CAMPAIGN, PILOT),
      (index) => ({
        ...index,
        cells: Object.fromEntries(
          Object.entries(index.cells as Record<string, number[]>).filter(([k]) => !dropped.has(k)),
        ),
      }),
      true,
    );
    // Keep the manifest's hash in step, so the refusal is the date, not the hash.
    await rewriteJson(manifestKey(CAMPAIGN, PILOT), (m) => ({
      ...m,
      cellIndex: { ...(m.cellIndex as object), sha256: sha256Hex(next) },
    }));
    const { out, all } = await problemsOf();
    expect(out.ok).toBe(false);
    expect(all).toContain(`cell ${victim} has pixels and no date: an undated cell`);
    expect(all).toMatch(/\d+ tiles draw where no cell they touch is dated/);
  });

  it('an index naming another archive, as the client would too', async () => {
    const next = await rewriteJson(
      indexKey(CAMPAIGN, PILOT),
      (i) => ({ ...i, archive: 'naip-summer-20250101.pmtiles' }),
      true,
    );
    await rewriteJson(manifestKey(CAMPAIGN, PILOT), (m) => ({
      ...m,
      cellIndex: { ...(m.cellIndex as object), sha256: sha256Hex(next) },
    }));
    const { all } = await problemsOf({
      parseIndex: (json: { archive: string }, name: string) => {
        if (json.archive !== name) throw new Error(`names ${json.archive}`);
        return json;
      },
    });
    expect(all).toContain(
      'the index names "naip-summer-20250101.pmtiles", not naip-summer-20261212.pmtiles',
    );
    expect(all).toContain('the client refuses the index: names naip-summer-20250101.pmtiles');
  });

  it('an index whose hash is not the manifest’s, or not published, or served undecoded', async () => {
    await rewriteJson(manifestKey(CAMPAIGN, PILOT), (m) => ({
      ...m,
      cellIndex: { ...(m.cellIndex as object), sha256: '0'.repeat(64) },
    }));
    expect((await problemsOf()).all).toContain("the published index's hash is not the manifest's");
    expect((await problemsOf({ published: fileStore(root) })).all).toContain(
      'is not JSON (served still gzipped?)',
    );
    await rm(join(root, indexKey(CAMPAIGN, PILOT)));
    expect((await problemsOf()).all).toContain('is not published: every cell would be undated');
  });

  it('counts in the manifest that are not the cut’s', async () => {
    await rewriteJson(manifestKey(CAMPAIGN, PILOT), (m) => ({
      ...m,
      workTiles: (m.workTiles as { cellCounts: object }[]).map((w, i) =>
        i === 0 ? { ...w, cellCounts: {} } : w,
      ),
    }));
    expect((await problemsOf()).all).toContain("the manifest's counts are not its done record's");
  });

  it('a header the web would misread, a manifest naming another archive or hash', async () => {
    await rewriteJson(manifestKey(CAMPAIGN, PILOT), (m) => ({
      ...m,
      archive: { ...(m.archive as object), name: 'x.pmtiles', sha256: 'f'.repeat(64) },
    }));
    const { all } = await problemsOf();
    expect(all).toContain('the manifest names x.pmtiles');
    expect(all).toContain("the manifest's archive hash is not the one the assembler streamed");
  });

  it('nothing published, no record, or an unreadable archive — and stops there', async () => {
    await rm(join(root, assemblyKeys(CAMPAIGN, PILOT).record));
    const a = await problemsOf();
    expect(a.all).toContain('the assembly record is missing');
    expect(a.out.context).toBeNull();
    await rm(join(root, manifestKey(CAMPAIGN, PILOT)));
    expect((await problemsOf()).all).toContain('is not published');
  });

  it('a build manifest re-selected after the assembly: the archive keeps the earlier selection', async () => {
    // The founder confirms a foliage strike that moves no pick, and the select and tiles stages
    // run again under the same campaign: nothing is re-cut, every shard still lands — and the
    // published manifest no longer says what the build now is (PR #188's review).
    const key = buildManifestKey(CAMPAIGN, PILOT);
    await rewriteJson(key, (m) => ({ ...m, foliageStrikesHash: '0'.repeat(64) }));
    const { out, all } = await problemsOf();
    expect(out.ok).toBe(false);
    expect(all).toContain(
      "the build's manifest has changed since the archive was assembled (foliage strikes: changed): the archive keeps the earlier selection, and make the change a new pilot, from nothing: run-aerial.sh naip-pilot-<YYYYMMDD> --pilot champlain --cells <file> (a pilot is never a base for --from-current)",
    );
    await rm(join(root, key));
    expect((await problemsOf()).all).toContain(
      `the build's manifest (${key}) is missing, so what the archive was built from can't be checked`,
    );
  });

  it('a record whose inputs are not the published manifest’s, or that names none', async () => {
    const recordKey = assemblyKeys(CAMPAIGN, PILOT).record;
    await rewriteJson(recordKey, (r) => ({ ...r, inputs: '0'.repeat(64) }));
    expect((await problemsOf()).all).toContain(
      'the assembly record names other inputs than the published manifest',
    );
    await rewriteJson(recordKey, ({ inputs: _, ...r }) => ({ ...r, version: 1 }));
    expect((await problemsOf()).all).toContain(
      "the assembly record names no inputs, so what the archive was built from can't be checked",
    );
  });

  it('an archive that can’t be read at all', async () => {
    await writeFile(join(root, archiveKey(CAMPAIGN, PILOT)), 'not an archive');
    const { out, all } = await problemsOf();
    expect(all).toContain("the archive can't be read from the public URL");
    expect(out.checks).toHaveLength(1);
  });
  it('a header the web would misread: a wrong type and zoom floor, counts that disagree', async () => {
    const path = join(root, archiveKey(CAMPAIGN, PILOT));
    const bytes = await readFile(path);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    v.setUint8(99, 2); // PNG
    v.setUint8(100, 8); // min zoom 8: the zoom-7 overviews no longer read
    v.setUint32(72, v.getUint32(72, true) + 1, true); // one more addressed tile than there is
    v.setUint32(80, v.getUint32(80, true) + 1, true); // one more entry than the directories hold
    await writeFile(path, bytes);
    const { all } = await problemsOf();
    expect(all).toContain("the header's tile type is 2, not 4");
    expect(all).toContain("the header's min zoom is 8, not 7");
    expect(all).toMatch(/the header addresses \d+, the directories \d+/);
    expect(all).toMatch(/the directories hold \d+ tile entries, the header says \d+/);
    expect(all).toMatch(/tile 7\/\d+\/\d+ reads as absent/);
  });
});

describe('verify, on a build that copied work tiles from the current archive', () => {
  const B = 'naip-pilot-20270801';
  const C = 'naip-pilot-20270901';
  const COPIED = '11/604/731';

  /** `campaign`, `--from-current` from `base`: the work tiles in `copy` copied, the rest cut. */
  async function fromCurrent(
    base: string,
    campaign: string,
    copy: readonly string[],
    tiles: typeof TILES = TILES,
  ) {
    const prior = JSON.parse(
      await readFile(join(root, manifestKey(base, PILOT)), 'utf8'),
    ) as AssembledManifest;
    const build = await writeSyntheticBuild(root, {
      campaign,
      pilot: PILOT,
      workTiles: WORK,
      tiles,
      omit: new Set(copy),
    });
    const next = {
      ...build.manifest,
      basedOn: {
        archive: archiveName(base),
        manifest: archiveName(base).replace(/\.pmtiles$/, '-manifest.json'),
      },
      workTiles: build.manifest.workTiles.map((w) => {
        const was = prior.workTiles.find((p) => p.key === w.key);
        return copy.includes(w.key)
          ? { ...w, inputHash: was?.inputHash as string, retile: false }
          : w;
      }),
    };
    await writeBuildManifest(root, next);
    const upload = fileUploads(root);
    const record = await assemble(next, {
      store: fileStore(root),
      upload: (k) => upload(k),
      renderer: hashRenderer,
    });
    manifest = JSON.parse(await readFile(join(root, manifestKey(campaign, PILOT)), 'utf8'));
    return record;
  }

  const problems = async (campaign: string, patch: object = {}) =>
    (await verifyBuild(campaign, PILOT, deps(patch))).checks.flatMap((c) => c.problems);

  /** The cleanup stage's plan and deletes, run over the bucket on disk, a week after `campaign`. */
  async function cleanUp(campaign: string, old: string) {
    const listed = async (prefix: string) =>
      (await readdir(join(root, prefix), { recursive: true, withFileTypes: true }))
        .filter((d) => d.isFile())
        .map((d) => ({
          key: relative(root, join(d.parentPath, d.name)),
          modified: new Date('2026-12-12T00:00:00Z'),
        }));
    const pending = await pendingBuilds({
      campaign,
      pilot: PILOT,
      old,
      listing: await listed(buildRoot(campaign, PILOT)),
      read: async (k) => readFile(join(root, k), 'utf8').catch(() => null),
    });
    const plan = planCleanup({
      campaign,
      pilot: PILOT,
      old,
      listing: await listed('dev/naip/pilot/champlain'),
      liveArchiveUrls: [],
      liveSince: null,
      pending,
      now: new Date('2027-01-01T00:00:00Z'),
    });
    await rm(join(root, plan.deletePrefix), { recursive: true, force: true });
    for (const k of plan.deleteKeys) await rm(join(root, k));
  }

  it('passes — and passes again once cleanup has deleted the archive it copied from', async () => {
    // **The tenth review's finding**, reproduced: B --from-current A, verified, A cleaned up a week
    // after B; B's own archive and records are whole, and B verifies again without A.
    const record = await fromCurrent(CAMPAIGN, B, [COPIED]);
    expect(record.version).toBe(3);
    expect(record.copied).toMatchObject({
      key: copiedDigestsKey(B, PILOT),
      workTiles: 1,
    });
    const digests = JSON.parse(
      await readFile(join(root, copiedDigestsKey(B, PILOT)), 'utf8'),
    ) as CopiedDigests;
    expect(Object.keys(digests.workTiles)).toEqual([COPIED]);
    expect(digests.workTiles[COPIED]?.tiles).toBe(record.copiedTiles);
    const out = await verifyBuild(B, PILOT, deps());
    expect(out.checks.flatMap((c) => c.problems)).toEqual([]);
    expect(out.checks.map((c) => c.name)).toEqual([
      'archive',
      'counts',
      'copies',
      'spot reads',
      'dates',
    ]);
    expect(out.checks.find((c) => c.name === 'counts')?.counts).toMatchObject({
      workTilesCut: 1,
      workTilesCopied: 1,
    });
    expect(out.checks.find((c) => c.name === 'copies')?.counts.copiedWorkTilesRead).toBe(1);
    // Every tile spot-read, the copied ones against the hashes the copies check read back.
    const counts = out.checks.find((c) => c.name === 'counts')?.counts;
    expect(out.checks.find((c) => c.name === 'spot reads')?.counts.compared).toBe(
      counts?.addressed,
    );

    await cleanUp(B, archiveKey(CAMPAIGN, PILOT));
    expect(await fileStore(root).exists(archiveKey(CAMPAIGN, PILOT))).toBe(false);
    expect(await problems(B)).toEqual([]);
  });

  it('never reads the archive it copied from, whether it is there or not', async () => {
    await fromCurrent(CAMPAIGN, B, [COPIED]);
    const reads: string[] = [];
    const seen = (k: string) => {
      reads.push(k);
    };
    const watched = (store: ObjectStore): ObjectStore => ({
      ...store,
      get: async (k) => {
        seen(k);
        return store.get(k);
      },
      range: async (k, o, n) => {
        seen(k);
        return store.range(k, o, n);
      },
      rangeUpTo: async (k, o, n) => {
        seen(k);
        return store.rangeUpTo(k, o, n);
      },
      size: async (k) => {
        seen(k);
        return store.size(k);
      },
    });
    const out = await verifyBuild(B, PILOT, {
      ...deps(),
      published: watched(decoding(fileStore(root))),
      build: watched(fileStore(root)),
    });
    expect(out.ok).toBe(true);
    expect(reads.filter((k) => k.includes('20261212'))).toEqual([]);
    // A few spot reads, not every tile: the copied ones sampled are still compared.
    expect(await problems(B, { spotReads: 5 })).toEqual([]);
  });

  it('refuses a corrupted copy: one byte flipped in a copied tile of the published archive', async () => {
    await fromCurrent(CAMPAIGN, B, [COPIED]);
    await cleanUp(B, archiveKey(CAMPAIGN, PILOT));
    const path = join(root, archiveKey(B, PILOT));
    const entries = await readArchiveEntries(storeSource(fileStore(root), archiveKey(B, PILOT)));
    const [first] = workTileIdRange({ z: 11, x: 604, y: 731 }, 12);
    const victim = [...tilesInRange(entries, first, 1)][0] as { offset: number; length: number };
    const bytes = await readFile(path);
    bytes[victim.offset + 1] = (bytes[victim.offset + 1] as number) ^ 0x01;
    await writeFile(path, bytes);
    const all = (await problems(B)).join('\n');
    expect(all).toContain(
      `work tile ${COPIED}'s copied tiles' bytes are not the ones the assembler read and wrote (from dev/naip/pilot/champlain/naip-summer-20261212.pmtiles)`,
    );
  });

  it('refuses a copied tile missing, or one more than was copied', async () => {
    const record = await fromCurrent(CAMPAIGN, B, [COPIED]);
    const key = archiveKey(B, PILOT);
    const entries = await readArchiveEntries(storeSource(fileStore(root), key));
    const raw = await readFile(join(root, key));
    const tiles: { tileId: number; bytes: Uint8Array }[] = [];
    for (let i = 0; i < entries.entries.count; i++) {
      const o = entries.header.tileDataOffset + (entries.entries.offset[i] as number);
      const blob = new Uint8Array(raw.subarray(o, o + (entries.entries.length[i] as number)));
      for (let r = 0; r < (entries.entries.runLength[i] as number); r++) {
        tiles.push({ tileId: (entries.entries.tileId[i] as number) + r, bytes: blob });
      }
    }
    const [z17] = workTileIdRange({ z: 11, x: 604, y: 731 }, 17);
    const copiedAt17 = tiles.filter((t) => t.tileId >= z17 && t.tileId < z17 + 4 ** 6);
    const write = async (list: typeof tiles) => {
      const { bytes } = await writeToMemory([{ source: 's', tiles: list }], {
        minZoom: 7,
        maxZoom: 17,
      });
      await writeFile(join(root, key), bytes);
    };
    const dropped = (copiedAt17[0] as (typeof tiles)[number]).tileId;
    await write(tiles.filter((t) => t.tileId !== dropped));
    expect((await problems(B)).join('\n')).toContain(
      `work tile ${COPIED} holds ${record.copiedTiles - 1} copied tiles, the assembler copied ${record.copiedTiles}`,
    );
    const free = [...Array(4 ** 6).keys()]
      .map((i) => z17 + i)
      .find((id) => !copiedAt17.some((t) => t.tileId === id)) as number;
    await write(
      [...tiles, { tileId: free, bytes: new Uint8Array([1, 2, 3]) }].sort(
        (a, b) => a.tileId - b.tileId,
      ),
    );
    expect((await problems(B)).join('\n')).toContain(
      `work tile ${COPIED} holds ${record.copiedTiles + 1} copied tiles, the assembler copied ${record.copiedTiles}`,
    );
  });

  it('a copy of a copy: C from B from A, verified with neither A nor B left', async () => {
    await fromCurrent(CAMPAIGN, B, [COPIED]);
    // C copies both: one B copied out of A, one B cut. Its digests come from the bytes it streamed
    // out of B's archive — never from B's record.
    await rm(join(root, copiedDigestsKey(B, PILOT)));
    await rm(join(root, assemblyKeys(B, PILOT).record));
    const record = await fromCurrent(B, C, ['11/603/731', COPIED]);
    expect(record.workTiles).toMatchObject({ cut: 0, copied: 2 });
    expect(await problems(C)).toEqual([]);
    await rm(join(root, archiveKey(CAMPAIGN, PILOT)));
    await rm(join(root, archiveKey(B, PILOT)));
    expect(await problems(C)).toEqual([]);
  });

  // **Blobs shared every way the layout shares them** (the independent review of the tenth): a base
  // whose tiles are all one blob (run-length entries, some across the work tiles' boundary) or every
  // other one; copied work tiles whose repeats point at a blob the other copied work tile streamed;
  // and a re-cut neighbor whose tiles are byte-equal to the copied ones but never deduplicated with
  // them. The assembler's digests and verify's read-back agree on each, and one flipped byte in a
  // shared blob fails every copied work tile that points at it.
  const BOTH = ['11/603/731', COPIED];
  it.each([
    ['one blob for every tile, both copied', 1, BOTH],
    ['one blob for every tile, one copied beside a byte-equal re-cut neighbor', 1, [COPIED]],
    ['one blob for every other tile, both copied', 2, BOTH],
    ['one blob for every other tile, the first copied', 2, ['11/603/731']],
  ])('shared blobs: %s', async (_, dupEvery, copy) => {
    const A = 'naip-pilot-20270101';
    const spec = { ...TILES, dupEvery };
    const base = await writeSyntheticBuild(root, {
      campaign: A,
      pilot: PILOT,
      workTiles: WORK,
      tiles: spec,
    });
    const upload = fileUploads(root);
    await assemble(base.manifest, {
      store: fileStore(root),
      upload: (k) => upload(k),
      renderer: hashRenderer,
    });
    const record = await fromCurrent(A, B, copy, spec);
    expect(record.workTiles.copied).toBe(copy.length);
    // The copies check beats per copied work tile read back: the operator's progress at region scale.
    const beats: { read: number; of: number; bytes: number }[] = [];
    expect(await problems(B, { onCopies: (p: (typeof beats)[number]) => beats.push(p) })).toEqual(
      [],
    );
    expect(beats.map((b) => [b.read, b.of])).toEqual(copy.map((_, i) => [i + 1, copy.length]));
    // The sharing is there to be tested: runs, and blobs pointed at from more than one tile.
    const key = archiveKey(B, PILOT);
    const entries = await readArchiveEntries(storeSource(fileStore(root), key));
    // Per blob (by offset): the copied work tiles pointing at it, and how many tiles do; and what
    // the copies check reads, each work tile's blobs once (a repeat is never read again).
    const owners = new Map<number, { of: Set<string>; tiles: number }>();
    let read = 0;
    for (const wt of copy) {
      const [, x, y] = wt.split('/').map(Number);
      const blobs = new Map<number, number>();
      for (let z = 11; z <= 17; z++) {
        const [first, n] = workTileIdRange({ z: 11, x: x as number, y: y as number }, z);
        for (const t of tilesInRange(entries, first, n)) {
          const o = owners.get(t.offset) ?? { of: new Set<string>(), tiles: 0 };
          o.of.add(wt);
          o.tiles++;
          owners.set(t.offset, o);
          blobs.set(t.offset, t.length);
        }
      }
      for (const length of blobs.values()) read += length;
    }
    expect(beats.at(-1)?.bytes).toBe(read);
    if (dupEvery === 1) {
      let longest = 0;
      for (let i = 0; i < entries.entries.count; i++) {
        longest = Math.max(longest, entries.entries.runLength[i] as number);
      }
      expect(longest).toBeGreaterThan(1);
    }
    const shared = [...owners].find(([, o]) => o.of.size === copy.length && o.tiles > 1);
    expect(shared).toBeDefined();
    const at = (shared as [number, unknown])[0];
    await cleanUp(B, archiveKey(A, PILOT));
    expect(await problems(B)).toEqual([]);
    const path = join(root, key);
    const bytes = await readFile(path);
    bytes[at] = (bytes[at] as number) ^ 0x80;
    await writeFile(path, bytes);
    const all = (await problems(B)).join('\n');
    for (const wt of copy) {
      expect(all).toContain(
        `work tile ${wt}'s copied tiles' bytes are not the ones the assembler read and wrote`,
      );
    }
  });

  it('refuses an older record, digests the record doesn’t name, and digests that are another’s', async () => {
    await fromCurrent(CAMPAIGN, B, [COPIED]);
    const recordKey = assemblyKeys(B, PILOT).record;
    const digestsKey = copiedDigestsKey(B, PILOT);
    const good = await readFile(join(root, recordKey));
    await rewriteJson(recordKey, ({ copied: _, ...r }) => ({ ...r, version: 2 }));
    expect((await problems(B)).join('\n')).toContain(
      "the assembly record is version 2, and verify reads version 3 only: an older one holds no digests of the copied tiles, so they can't be checked without the archive they came from",
    );
    expect((await problems(B)).join('\n')).toContain(
      "1 copied work tile can't be checked: the assembly record names no digests of the copied tiles",
    );
    await writeFile(join(root, recordKey), good);
    const doc = await readFile(join(root, digestsKey));
    await rewriteJson(digestsKey, (d) => ({ ...d, workTiles: {} }));
    expect((await problems(B)).join('\n')).toContain(
      `the copied tiles' digests (${digestsKey}) are not the ones the record names`,
    );
    const another = Buffer.from(
      JSON.stringify({ ...JSON.parse(doc.toString()), campaign: CAMPAIGN }),
    );
    await writeFile(join(root, digestsKey), another);
    await rewriteJson(recordKey, (r) => ({
      ...r,
      copied: { ...(r.copied as object), bytes: another.length, sha256: sha256Hex(another) },
    }));
    expect((await problems(B)).join('\n')).toContain(`are ${CAMPAIGN}'s`);
    const later = Buffer.from(JSON.stringify({ ...JSON.parse(doc.toString()), version: 2 }));
    await writeFile(join(root, digestsKey), later);
    await rewriteJson(recordKey, (r) => ({
      ...r,
      copied: { ...(r.copied as object), bytes: later.length, sha256: sha256Hex(later) },
    }));
    expect((await problems(B)).join('\n')).toContain(
      `the copied tiles' digests (${digestsKey}) are version 2, and verify reads version 1 only`,
    );
    const strays = Buffer.from(
      JSON.stringify({
        ...JSON.parse(doc.toString()),
        workTiles: { '11/603/731': { tiles: 0, bytes: 0, index: '', content: '' } },
      }),
    );
    await writeFile(join(root, digestsKey), strays);
    await rewriteJson(recordKey, (r) => ({
      ...r,
      copied: { ...(r.copied as object), bytes: strays.length, sha256: sha256Hex(strays) },
    }));
    const all = (await problems(B)).join('\n');
    expect(all).toContain(
      `work tile ${COPIED} is copied, but the copied tiles' digests hold nothing for it`,
    );
    expect(all).toContain(
      "the copied tiles' digests name 1 work tile the manifest doesn't copy (11/603/731)",
    );
    await rm(join(root, digestsKey));
    expect((await problems(B)).join('\n')).toContain(
      `the copied tiles' digests (${digestsKey}) are missing`,
    );
  });

  it('copies the public URL can’t serve, and a tile set whose lengths differ', async () => {
    await fromCurrent(CAMPAIGN, B, [COPIED]);
    const store = decoding(fileStore(root));
    const flaky: ObjectStore = {
      ...store,
      range: async () => {
        throw new Error('HTTP 503');
      },
    };
    expect((await problems(B, { published: flaky })).join('\n')).toContain(
      `work tile ${COPIED}'s copied tiles can't be read from the public URL: HTTP 503`,
    );
    const digestsKey = copiedDigestsKey(B, PILOT);
    const next = await rewriteJson(digestsKey, (d) => {
      const wt = (d.workTiles as Record<string, { bytes: number }>)[COPIED] as { bytes: number };
      return { ...d, workTiles: { [COPIED]: { ...wt, bytes: wt.bytes + 1 } } };
    });
    await rewriteJson(assemblyKeys(B, PILOT).record, (r) => ({
      ...r,
      copied: { ...(r.copied as object), bytes: next.length, sha256: sha256Hex(next) },
    }));
    expect((await problems(B)).join('\n')).toContain(
      `work tile ${COPIED}'s copied tiles are not the ones the assembler copied (their ids or lengths differ)`,
    );
  });
});

describe('the report', () => {
  it('samples spread over zooms, deterministically', () => {
    const ids = Float64Array.from({ length: 2000 }, (_, i) => 1_000_000 + i * 7);
    const a = sampleIds(ids, 50);
    expect(a).toEqual(sampleIds(ids, 50));
    expect(a.length).toBeLessThanOrEqual(50);
    expect(sampleIds(Float64Array.of(3, 1), 5)).toEqual([3, 1]);
    // A zoom with fewer tiles than its share is taken whole; the deep one is drawn from.
    const shallow = [1, 2, 3, 4]; // tile zoom 1's four tiles
    const deep = Array.from({ length: 400 }, (_, i) => 1_000_000 + i);
    const mixed = sampleIds(Float64Array.from([...shallow, ...deep]), 40);
    expect(mixed.slice(0, 4)).toEqual(shallow);
    expect(mixed.length).toBeLessThanOrEqual(40);
  });

  it('writes the checks, coverage, seams and quilt, and names public URLs', async () => {
    const out = await verifyBuild(CAMPAIGN, PILOT, deps());
    // A synthetic grid: the cells side by side in strips across the first work tile's ground.
    const ground = tileBox(11, 603, 731);
    const keys = manifest.cells.map((c) => c.key);
    const w = (ground.east - ground.west) / keys.length;
    const boxes = new Map(
      keys.map((k, i) => [
        k,
        {
          minLat: ground.south,
          maxLat: ground.north,
          minLng: ground.west + i * w,
          maxLng: ground.west + (i + 1) * w,
        },
      ]),
    );
    const grid = {
      cellBox: (k: string) =>
        boxes.get(k) as { minLat: number; minLng: number; maxLat: number; maxLng: number },
      cellAt: (lat: number, lng: number) =>
        lat > ground.north || lat < ground.south
          ? 'none'
          : (keys[Math.floor((lng - ground.west) / w)] ?? 'none'),
    };
    const report = join(root, 'report');
    const archive = new PMTiles(storeSource(fileStore(root), archiveKey(CAMPAIGN, PILOT)));
    // Make a seam: date one cell by another flight in the context's index.
    const index = out.context?.index as NaipCellIndex;
    index.flights.push({ date: '2019-06-01', gsd: 0.6, state: 'NY' });
    index.cells[keys[1] as string] = [index.flights.length - 1];
    const sheets = await writeReport(report, out, {
      archive,
      grid,
      title: 'Summer aerial test',
      seamZoom: 12,
    });
    expect(sheets.seams).toBeGreaterThan(0);
    expect(sheets.lowCoverage).toBeGreaterThan(0);
    expect(sheets.quilt).toBeGreaterThan(0);
    const html = await readFile(join(report, 'index.html'), 'utf8');
    expect(html).toContain('Summer aerial test: passed');
    expect(html).toContain('dates: passed');
    const json = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
    expect(json.ok).toBe(true);
    expect(publicUrl('https://x.example/', CAMPAIGN, PILOT, 'a.pmtiles')).toBe(
      'https://x.example/dev/naip/pilot/champlain/a.pmtiles',
    );
    // With nothing to read, the report still says why.
    const bare = await writeReport(
      join(root, 'bare'),
      { ok: false, checks: [], context: null },
      { archive: null, grid: null, title: 't' },
    );
    expect(bare).toEqual({ seams: 0, quilt: 0, lowCoverage: 0 });
  });

  it('measures coverage on the z16 grid, finds seams between differing flights, and the tile over a point', () => {
    const box = { minLat: 44, minLng: -72.0625, maxLat: 44.0625, maxLng: -72 };
    const px = boxPixelsAtZ16(box);
    // 1/16° at 44°N on the z16 grid: ~2,913 px wide, ~4,050 tall (Mercator's 1/cos 44°).
    expect(px).toBeGreaterThan(11.7e6);
    expect(px).toBeLessThan(11.9e6);
    // `c` is a cell the archive holds no work tile of (a pilot's manifest records the region):
    // never listed, where `b`, cut but supplied nothing, is.
    const m = {
      cells: [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
      workTiles: [{ cells: ['a', 'b'], cellCounts: { a: { f: px } } }],
    } as unknown as AssembledManifest;
    expect(coverage(m, { cellBox: () => box })).toEqual([{ key: 'b', share: 0 }]);
    const index: NaipCellIndex = {
      version: 1,
      archive: 'x',
      flights: [
        { date: '2025-07-01', gsd: 0.3, state: 'VT' },
        { date: '2024-07-01', gsd: 0.6, state: 'NY' },
        { date: '2025-08-01', gsd: 0.3, state: 'VT' },
      ],
      cells: { a: [0], b: [1], c: [2] },
    };
    const grid = {
      cellBox: (k: string) => ({
        minLat: 44,
        maxLat: 45,
        minLng: k.charCodeAt(0) - 97,
        maxLng: k.charCodeAt(0) - 96,
      }),
      cellAt: (_lat: number, lng: number) => String.fromCharCode(97 + Math.floor(lng)),
    };
    const s = seams(index, grid);
    expect(s.map((x) => [x.a, x.b, x.side])).toEqual([
      ['a', 'b', 'east'],
      ['b', 'c', 'east'],
    ]);
    const [z, x, y] = tileAt(44.5, -72.5, 14);
    const b = tileBox(z, x, y);
    expect(b.west).toBeLessThanOrEqual(-72.5);
    expect(b.east).toBeGreaterThan(-72.5);
    expect(b.south).toBeLessThanOrEqual(44.5);
    expect(b.north).toBeGreaterThan(44.5);
  });
});

describe('the pmtiles CLI as a second reader', () => {
  const url = 'https://tiles.example/dev/naip/naip-summer-20261212.pmtiles';
  it('reads the header over the URL with show, never verify (which takes a local file only)', async () => {
    const calls: string[][] = [];
    const ok = await pmtilesCliCheck(async (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0, stdout: 'pmtiles spec version: 3\ntile type: webp\n', stderr: '' };
    }, url);
    expect(calls).toEqual([['pmtiles', 'show', url]]);
    expect(ok?.problems).toEqual([]);
  });

  it('refuses on a failing exit or a header that isn’t spec 3', async () => {
    const failed = await pmtilesCliCheck(
      async () => ({ code: 1, stdout: '', stderr: 'error: 404\n' }),
      url,
    );
    expect(failed?.problems[0]).toMatch(/exited 1: error: 404/);
    const odd = await pmtilesCliCheck(
      async () => ({ code: 0, stdout: 'pmtiles spec version: 2\n', stderr: '' }),
      url,
    );
    expect(odd?.problems[0]).toMatch(/no spec-3 header/);
  });

  it('is skipped, not failed, when the CLI isn’t installed', async () => {
    expect(
      await pmtilesCliCheck(async () => {
        throw new Error('spawn pmtiles ENOENT');
      }, url),
    ).toBeNull();
  });
});
