/**
 * **Verify** (B05 §2.5): the operator's laptop, after assembly, reading the archive **from its public
 * URL** with the same `pmtiles` library the web uses. It refuses to call a build good on any miss.
 *
 * The checks that refuse (any problem fails the run, and the build is not published):
 *
 * - **archive** — the header the web will read: spec 3, clustered, WebP, uncompressed tiles, tile
 *   zooms 7–17; the object's length and the manifest's, the assembly record's hash and the manifest's;
 *   and what the archive was built from (core's `naipBuildInputsHash`) one value in the record, the
 *   published manifest and the build's manifest as it is now.
 * - **counts** — every addressed tile id, walked out of the published directories, is exactly the
 *   union of the landed shards' indexes, the copied work tiles' tiles and the overviews; the
 *   header's count agrees; every work tile in the manifest either landed (its done record carries
 *   the manifest's input hash) or was copied — and a copied one holds exactly the tile set the
 *   assembler copied (its count and the digest of its ids and lengths, `copiedDigests.ts`); every
 *   zoom has a tile.
 * - **copies** — every copied work tile's tiles, read back out of the published archive, digest to
 *   what the assembler read from the archive it copied them from. **Verify never reads that
 *   archive** (PR #188's tenth review, the founder's ruling): cleanup deletes it a week after this
 *   build went live, and the record's digests are the check whether it is there or not.
 * - **spot reads** — a few hundred tiles, fetched by range from the public URL through the `pmtiles`
 *   library, byte-compared to their source (the shard's pack, or the hash the copies check or the
 *   record holds for a copied tile or an overview).
 * - **dates** (D318) — the published index's hash is the manifest's; it parses as the client parses
 *   it; `checkCellIndex` (every pixel's cell dated, by exactly the flights that supply it, each
 *   matching its item id's date); and no tile draws where no cell it touches is dated.
 *
 * And what is looked at rather than refused (`verifyReport.ts`): coverage per cell, the seams, the
 * low-zoom quilt, and the viewer page.
 */

import {
  AERIAL_REPORT_NOTE_PREFIX,
  AERIAL_VERIFY_BEAT_EVERY,
  aerialFlownNote,
  NAIP_WORK_ZOOM,
  type NaipCellIndex,
  type NaipManifest,
  naipBuildInputsDiff,
  naipBuildInputsHash,
  naipTileZoom,
  parseWorkTileKey,
  type WorkTile,
} from '@skating/core';
import { type Header, PMTiles, tileIdToZxy } from 'pmtiles';
import {
  type ArchiveEntries,
  readArchiveEntries,
  storeSource,
  tilesInRange,
} from './assemble/archiveRead';
import {
  ARCHIVE_ZOOMS,
  ASSEMBLY_RECORD_VERSION,
  type AssembledManifest,
  type AssemblyRecord,
  assemblyKeys,
} from './assemble/assemble';
import { totalCounts } from './assemble/cellIndex';
import {
  COPIED_DIGESTS_VERSION,
  type CopiedDigests,
  digestPublished,
  type PlacedTile,
  WorkTileDigest,
} from './assemble/copiedDigests';
import { prng } from './assemble/prng';
import type { ProcessRunner } from './assemble/process';
import { type ObjectStore, sha256Hex } from './assemble/stores';
import { tileBox, workTileIdRange } from './assemble/tileGrid';
import {
  archiveKey,
  archiveName,
  buildManifestKey,
  indexKey,
  manifestKey,
  publishPrefix,
  shardKeys,
} from './keys';
import { describeDifference, newCampaignAdvice } from './publishedBuild';
import { checkShardIndex, parseShardDone, SHARD_TILE_ZOOMS, shardLanded } from './shard';
import { type CellsIn, checkCellIndex, undatedTiles } from './verifyDates';
import type { RunRow } from './world';

/** One check's outcome. `problems` empty means it passed. */
export interface CheckResult {
  name: string;
  problems: string[];
  /** Numbers for the run row and the report. */
  counts: Record<string, number>;
  /** Context for the report (never sent to Convex). */
  notes: string[];
}

export interface VerifyDeps {
  /** The public URL's objects: the archive, its index, its manifest — this build's only. */
  published: ObjectStore;
  /** The private bucket: the build prefix's shards, the assembly record and its copied digests. */
  build: ObjectStore;
  /** Core's `quarterQuadsIn`. */
  cellsIn: CellsIn;
  /** Core's `parseNaipCellIndex`: the client's own refusal, run on the published index. */
  parseIndex: (json: unknown, archiveName: string) => NaipCellIndex;
  /** How the index was served (`Content-Encoding`, length), for the report; optional. */
  indexHeaders?: () => Promise<Record<string, string>>;
  /** Spot reads to make (default 300). */
  spotReads?: number;
  /** Per check, as it finishes (the run row's heartbeat). */
  onCheck?: (result: CheckResult) => void | Promise<void>;
  /**
   * Per copied work tile read back (the copies check): how many of how many, and the bytes so far —
   * at region scale that check reads most of the archive, an hour or more, and this is its beat.
   */
  onCopies?: (progress: { read: number; of: number; bytes: number }) => void | Promise<void>;
  /**
   * Per work tile of the counts check (`read` 0 before the first): at region scale it reads every
   * cut work tile's done record and index one after another, 15–25 minutes from a laptop, and this
   * is its beat.
   */
  onCounts?: (progress: { read: number; of: number }) => void | Promise<void>;
  /**
   * Per tile of the spot reads (`read` 0 before the first): up to 300 reads, some through the
   * private bucket, a few minutes from a laptop; this is their beat.
   */
  onSpotReads?: (progress: { read: number; of: number }) => void | Promise<void>;
}

/** Everything verify read, for the report. */
export interface VerifyContext {
  campaign: string;
  pilot: string | null;
  manifest: AssembledManifest;
  record: AssemblyRecord;
  header: Header;
  index: NaipCellIndex | null;
  /** Every addressed tile id in the published archive, ascending. */
  tileIds: Float64Array;
}

export interface VerifyOutcome {
  ok: boolean;
  checks: CheckResult[];
  context: VerifyContext | null;
}

/**
 * The CLI's line and the row's beat during the copies and counts checks: every this many work tiles
 * — core's `AERIAL_VERIFY_BEAT_EVERY`, which the console's gap for the kind rests on (B05-3).
 */
export const COPIES_BEAT_EVERY = AERIAL_VERIFY_BEAT_EVERY;

/**
 * **What verify writes on its row as it goes** (`cli/verify.ts`' hooks, here to be tested): each
 * check's problems and counts with a flush as it finishes; a line and a flush every
 * {@link COPIES_BEAT_EVERY} work tiles of the copies check (`copiedWorkTilesRead`) and of the counts
 * check (`countsWorkTilesRead` of `countsWorkTiles`), and at each's last. So no step of verify keeps
 * a quiet longer than 25 work tiles' reads.
 */
export function verifyRowHooks(
  row: Pick<RunRow, 'count' | 'flush'> | null,
  log: (line: string) => void,
): Required<Pick<VerifyDeps, 'onCheck' | 'onCopies' | 'onCounts' | 'onSpotReads'>> {
  const due = (read: number, of: number) => read % COPIES_BEAT_EVERY === 0 || read === of;
  return {
    onCheck: (c) => {
      log(
        `[verify] ${c.name}: ${c.problems.length === 0 ? 'passed' : `${c.problems.length} problems`}`,
      );
      row?.count(`${c.name.replace(/\s+/g, '')}Problems`, c.problems.length);
      for (const [k, v] of Object.entries(c.counts)) row?.count(k, v);
      row?.flush();
    },
    // The copies check reads most of a `--from-current` region's archive (an hour or more).
    onCopies: ({ read, of, bytes }) => {
      if (!due(read, of)) return;
      log(
        `[verify] copies: ${read} of ${of} copied work tiles read back, ${(bytes / 2 ** 30).toFixed(1)} GiB`,
      );
      row?.count('copiedWorkTilesRead', read);
      row?.flush();
    },
    // The counts check: the whole is said before the first read (it rides the next flush).
    onCounts: ({ read, of }) => {
      row?.count('countsWorkTiles', of);
      row?.count('countsWorkTilesRead', read);
      if (read === 0 || !due(read, of)) return;
      log(`[verify] counts: ${read} of ${of} work tiles read`);
      row?.flush();
    },
    // The spot reads: a flush every 25 tiles read back, and at the last.
    onSpotReads: ({ read, of }) => {
      if (read === 0 || !due(read, of)) return;
      row?.count('spotReadsRead', read);
      row?.flush();
    },
  };
}

/**
 * **What a passed verify's row closes with**: the report's path (`report <path>`) and the flight days
 * the published index names (`flown <first> to <last>`, core's `aerialFlownNote`), when it names any.
 */
export function verifyCloseNotes(report: string, index: NaipCellIndex | null): string[] {
  const days = (index?.flights ?? [])
    .map((f) => f.date)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const notes = [`${AERIAL_REPORT_NOTE_PREFIX}${report}`];
  if (days.length > 0) notes.push(aerialFlownNote(days[0] as string, days.at(-1) as string));
  return notes;
}

/**
 * **Close verify's row** once its report is written: passed, with {@link verifyCloseNotes}; failed —
 * a verdict, not a crash — with the first three problems and the report's path too, so the console's
 * *Checks failed* names the report the operator needs most then (and tells the verdict from a
 * verify that threw, which has none: core's `aerialChecksVerdict`).
 */
export function closeVerifyRow(
  row: Pick<RunRow, 'succeed' | 'failed'> | null,
  outcome: Pick<VerifyOutcome, 'ok' | 'checks' | 'context'>,
  report: string,
): void {
  if (row === null) return;
  if (outcome.ok) {
    row.succeed(verifyCloseNotes(report, outcome.context?.index ?? null));
    return;
  }
  row.failed(
    new Error(
      outcome.checks
        .flatMap((c) => c.problems)
        .slice(0, 3)
        .join('; '),
    ),
    [`${AERIAL_REPORT_NOTE_PREFIX}${report}`],
  );
}

const decodeJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));

const check = (name: string): CheckResult => ({ name, problems: [], counts: {}, notes: [] });

/** Expand an archive's entries into every addressed id, ascending. */
export function addressedIds(entries: ArchiveEntries): Float64Array {
  let n = 0;
  for (let i = 0; i < entries.entries.count; i++) n += entries.entries.runLength[i] as number;
  const out = new Float64Array(n);
  let at = 0;
  for (let i = 0; i < entries.entries.count; i++) {
    const start = entries.entries.tileId[i] as number;
    for (let r = 0; r < (entries.entries.runLength[i] as number); r++) out[at++] = start + r;
  }
  return out;
}

/**
 * Where verify expects each tile's bytes: a shard pack's range, a copied work tile's digest (each
 * tile's hash learned by the copies check), or an overview's recorded hash.
 */
type Expected =
  | { kind: 'shard'; key: string; offset: number; length: number; sha256: string }
  | { kind: 'copied'; workTile: string; length: number }
  | { kind: 'overview'; length: number; sha256: string };

/** Run every check. Never throws on a bad build — a miss is a problem in its check. */
export async function verifyBuild(
  campaign: string,
  pilot: string | null,
  deps: VerifyDeps,
): Promise<VerifyOutcome> {
  const p = pilot ?? undefined;
  const checks: CheckResult[] = [];
  const finish = async (c: CheckResult): Promise<void> => {
    checks.push(c);
    await deps.onCheck?.(c);
  };
  const name = archiveName(campaign);

  // ── The three published objects and the record ────────────────────────────────────────────
  const archive = check('archive');
  const manifestBytes = await deps.published.get(manifestKey(campaign, p));
  const recordBytes = await deps.build.get(assemblyKeys(campaign, p).record);
  if (manifestBytes === null) archive.problems.push(`${manifestKey(campaign, p)} is not published`);
  if (recordBytes === null)
    archive.problems.push('the assembly record is missing: was it assembled?');
  if (manifestBytes === null || recordBytes === null) {
    await finish(archive);
    return { ok: false, checks, context: null };
  }
  const manifest = decodeJson(manifestBytes) as AssembledManifest;
  const record = decodeJson(recordBytes) as AssemblyRecord;
  const key = archiveKey(campaign, p);
  let header: Header;
  let entries: ArchiveEntries;
  try {
    entries = await readArchiveEntries(storeSource(deps.published, key));
    header = entries.header;
  } catch (e) {
    archive.problems.push(`the archive can't be read from the public URL: ${(e as Error).message}`);
    await finish(archive);
    return { ok: false, checks, context: null };
  }
  const expectHeader: [string, unknown, unknown][] = [
    ['spec version', header.specVersion, 3],
    ['clustered', header.clustered, true],
    ['tile type', header.tileType, 4],
    ['tile compression', header.tileCompression, 1],
    ['min zoom', header.minZoom, ARCHIVE_ZOOMS.min],
    ['max zoom', header.maxZoom, ARCHIVE_ZOOMS.max],
  ];
  for (const [what, got, want] of expectHeader) {
    if (got !== want)
      archive.problems.push(`the header's ${what} is ${String(got)}, not ${String(want)}`);
  }
  if (manifest.archive?.name !== name) {
    archive.problems.push(`the manifest names ${String(manifest.archive?.name)}, not ${name}`);
  }
  if (manifest.archive?.sha256 !== record.archive.sha256) {
    archive.problems.push("the manifest's archive hash is not the one the assembler streamed");
  }
  // **What the archive was built from** (core's `naipBuildInputsHash`, the one identity): the
  // record's, the published manifest's and the build's manifest's now must be one value — a build
  // manifest re-selected after the assembly (other picks, re-cut) would otherwise pass here while
  // the archive keeps the earlier selection (PR #188's review).
  const published = asManifest(manifest);
  if (record.inputs !== naipBuildInputsHash(published)) {
    archive.problems.push(
      typeof record.inputs === 'string'
        ? 'the assembly record names other inputs than the published manifest'
        : "the assembly record names no inputs, so what the archive was built from can't be checked",
    );
  } else if (record.version !== ASSEMBLY_RECORD_VERSION) {
    archive.problems.push(
      `the assembly record is version ${String(record.version)}, and verify reads version ${ASSEMBLY_RECORD_VERSION} only: an older one holds no digests of the copied tiles, so they can't be checked without the archive they came from`,
    );
  }
  const buildBytes = await deps.build.get(buildManifestKey(campaign, p));
  if (buildBytes === null) {
    archive.problems.push(
      `the build's manifest (${buildManifestKey(campaign, p)}) is missing, so what the archive was built from can't be checked`,
    );
  } else {
    const diff = naipBuildInputsDiff(published, decodeJson(buildBytes) as NaipManifest);
    if (diff.length > 0) {
      archive.problems.push(
        `the build's manifest has changed since the archive was assembled (${describeDifference(diff)}): the archive keeps the earlier selection, and ${newCampaignAdvice(published)}`,
      );
    }
  }
  const size = await deps.published.size(key);
  if (size !== manifest.archive.bytes) {
    archive.problems.push(
      `the archive is ${String(size)} bytes, the manifest says ${manifest.archive.bytes}`,
    );
  }
  const lastByte = header.tileDataOffset + (header.tileDataLength as number);
  if (lastByte !== manifest.archive.bytes) {
    archive.problems.push(
      `the header ends the data at ${lastByte}, the manifest says ${manifest.archive.bytes} bytes`,
    );
  }
  if (entries.entries.count !== header.numTileEntries) {
    archive.problems.push(
      `the directories hold ${entries.entries.count} tile entries, the header says ${header.numTileEntries}`,
    );
  }
  archive.counts = { bytes: manifest.archive.bytes, leaves: entries.leaves };
  await finish(archive);

  // ── Counts ─────────────────────────────────────────────────────────────────────────────────
  const counts = check('counts');
  const tileIds = addressedIds(entries);
  const expected = new Map<number, Expected>();
  const add = (id: number, e: Expected): void => {
    if (expected.has(id)) counts.problems.push(`tile ${id} comes from two sources`);
    expected.set(id, e);
  };
  // The copied tiles' digests the record names: what the copied work tiles are held to.
  const digests = await readCopiedDigests(deps.build, campaign, record, counts.problems);
  // The copied work tiles whose tile set held, for the copies check (their tiles are walked out of
  // the directories again there, not held: a region's are millions).
  const copiedSets = new Map<string, WorkTile>();
  let unchecked = 0;
  let cut = 0;
  let copied = 0;
  let countsRead = 0;
  const of = manifest.workTiles.length;
  for (const wt of manifest.workTiles) {
    // Each work tile is counted as the next begins (and the last after the loop), however its check
    // ended — the `continue`s below.
    await deps.onCounts?.({ read: countsRead++, of });
    const tile = parseWorkTileKey(wt.key);
    if (wt.retile) {
      const keys = shardKeys(campaign, tile, p);
      const doneBytes = await deps.build.get(keys.done);
      const done = doneBytes === null ? null : parseShardDone(decodeJson(doneBytes));
      if (!shardLanded(done, { campaign, workTile: wt.key, inputHash: wt.inputHash })) {
        counts.problems.push(`work tile ${wt.key} has not landed`);
        continue;
      }
      if (JSON.stringify(done?.cellCounts) !== JSON.stringify(wt.cellCounts)) {
        counts.problems.push(
          `work tile ${wt.key}: the manifest's counts are not its done record's`,
        );
      }
      const indexBytes = await deps.build.get(keys.index);
      if (indexBytes === null) {
        counts.problems.push(`work tile ${wt.key} has no index`);
        continue;
      }
      const index = checkShardIndex(decodeJson(indexBytes), done?.bytes);
      for (const e of index.entries) {
        add(e.tileId, {
          kind: 'shard',
          key: keys.pack,
          offset: e.offset,
          length: e.length,
          sha256: e.sha256,
        });
      }
      cut++;
    } else {
      // The published archive's own tiles in the work tile's ranges, held to the tile set the
      // assembler copied: a missing, an extra or a resized tile changes the count or the digest.
      const tiles = copiedTilesOf(entries, tile);
      for (const t of tiles) add(t.tileId, { kind: 'copied', workTile: wt.key, length: t.length });
      copied++;
      if (digests === null) {
        unchecked++;
        continue;
      }
      const want = digests.workTiles[wt.key];
      if (want === undefined) {
        counts.problems.push(
          `work tile ${wt.key} is copied, but the copied tiles' digests hold nothing for it`,
        );
        continue;
      }
      const set = new WorkTileDigest();
      for (const t of tiles) set.add(t.tileId, t.length);
      const got = set.result();
      if (got.tiles !== want.tiles) {
        counts.problems.push(
          `work tile ${wt.key} holds ${got.tiles} copied tiles, the assembler copied ${want.tiles}`,
        );
      } else if (got.index !== want.index || got.bytes !== want.bytes) {
        counts.problems.push(
          `work tile ${wt.key}'s copied tiles are not the ones the assembler copied (their ids or lengths differ)`,
        );
      } else {
        copiedSets.set(wt.key, tile);
      }
    }
  }
  await deps.onCounts?.({ read: countsRead, of });
  if (unchecked > 0) {
    counts.problems.push(
      `${unchecked} copied work tile${unchecked === 1 ? '' : 's'} can't be checked: the assembly record names no digests of the copied tiles`,
    );
  }
  if (digests !== null) {
    const copiedKeys = new Set(manifest.workTiles.filter((w) => !w.retile).map((w) => w.key));
    const strays = Object.keys(digests.workTiles).filter((k) => !copiedKeys.has(k));
    if (strays.length > 0) {
      counts.problems.push(
        `the copied tiles' digests name ${strays.length} work tile${strays.length === 1 ? '' : 's'} the manifest doesn't copy (${strays.slice(0, 5).join(', ')})`,
      );
    }
  }
  for (const o of record.overviews)
    add(o.tileId, { kind: 'overview', length: o.length, sha256: o.sha256 });
  const want = Float64Array.from(expected.keys()).sort();
  let missing = 0;
  let extra = 0;
  for (let i = 0, j = 0; i < want.length || j < tileIds.length; ) {
    const a = want[i];
    const b = tileIds[j];
    if (b === undefined || (a !== undefined && a < b)) {
      if (missing++ < 5) counts.problems.push(`tile ${a} is in its source but not in the archive`);
      i++;
    } else if (a === undefined || b < a) {
      if (extra++ < 5) counts.problems.push(`tile ${b} is in the archive but in no source`);
      j++;
    } else {
      i++;
      j++;
    }
  }
  if (missing > 5) counts.problems.push(`…and ${missing - 5} more missing`);
  if (extra > 5) counts.problems.push(`…and ${extra - 5} more unexplained`);
  if (header.numAddressedTiles !== tileIds.length) {
    counts.problems.push(
      `the header addresses ${header.numAddressedTiles}, the directories ${tileIds.length}`,
    );
  }
  const perZoom = new Map<number, number>();
  for (const id of tileIds) {
    const z = tileIdToZxy(id)[0];
    perZoom.set(z, (perZoom.get(z) ?? 0) + 1);
  }
  for (let z = ARCHIVE_ZOOMS.min; z <= ARCHIVE_ZOOMS.max; z++) {
    if (!perZoom.has(z)) counts.problems.push(`zoom ${z} has no tile`);
  }
  counts.counts = {
    addressed: tileIds.length,
    expected: want.length,
    missing,
    unexplained: extra,
    workTilesCut: cut,
    workTilesCopied: copied,
    overviews: record.overviews.length,
    ...Object.fromEntries([...perZoom].map(([z, n]) => [`zoom${z}`, n])),
  };
  await finish(counts);

  // ── Copies ────────────────────────────────────────────────────────────────────────────────
  // Every copied work tile whose tile set held, read back out of the published archive and
  // digested as the assembler digested what it read and wrote: a corrupted copy fails here, with
  // the archive it came from gone or not — this check never reads it.
  const copies = check('copies');
  const sample = sampleIds(tileIds, deps.spotReads ?? 300);
  const sampled = new Set(sample);
  const copiedSha = new Map<number, string>();
  let copiesRead = 0;
  let copiedBytes = 0;
  for (const [workTile, tile] of copiedSets) {
    const want = digests?.workTiles[workTile] as CopiedDigests['workTiles'][string];
    let read: Awaited<ReturnType<typeof digestPublished>>;
    try {
      read = await digestPublished(
        (o, n) => deps.published.range(key, o, n),
        copiedTilesOf(entries, tile),
      );
    } catch (e) {
      copies.problems.push(
        `work tile ${workTile}'s copied tiles can't be read from the public URL: ${(e as Error).message} — run verify again once it answers (verify only reads)`,
      );
      continue;
    }
    copiesRead++;
    copiedBytes += read.bytesRead;
    await deps.onCopies?.({ read: copiesRead, of: copiedSets.size, bytes: copiedBytes });
    if (read.digest.content !== want.content) {
      copies.problems.push(
        `work tile ${workTile}'s copied tiles' bytes are not the ones the assembler read and wrote (from ${digests?.copiedFrom})`,
      );
      continue;
    }
    for (const [id, sha] of read.sha256) if (sampled.has(id)) copiedSha.set(id, sha);
  }
  copies.counts = { copiedWorkTilesRead: copiesRead, copiedBytesRead: copiedBytes };
  await finish(copies);

  // ── Spot reads ────────────────────────────────────────────────────────────────────────────
  const spot = check('spot reads');
  const reader = new PMTiles(storeSource(deps.published, key));
  let compared = 0;
  let spotRead = 0;
  for (const id of sample) {
    // Each sampled tile is counted as the next begins (and the last after the loop), however its
    // read ended — the `continue`s below.
    await deps.onSpotReads?.({ read: spotRead++, of: sample.length });
    const e = expected.get(id);
    if (e === undefined) continue;
    const [z, x, y] = tileIdToZxy(id);
    const got = await reader.getZxy(z, x, y);
    if (got === undefined) {
      spot.problems.push(`tile ${z}/${x}/${y} reads as absent`);
      continue;
    }
    const bytes = new Uint8Array(got.data);
    let same: boolean;
    if (e.kind === 'overview') {
      same = bytes.length === e.length && sha256Hex(bytes) === e.sha256;
    } else if (e.kind === 'copied') {
      // Its hash is the copies check's, from a work tile whose digest held; one that didn't hold
      // (or couldn't be read) is that check's problem already, and isn't compared again.
      const sha = copiedSha.get(id);
      if (sha === undefined) continue;
      same = bytes.length === e.length && sha256Hex(bytes) === sha;
    } else {
      const source = await deps.build.range(e.key, e.offset, e.length);
      same = Buffer.compare(Buffer.from(bytes), Buffer.from(source)) === 0;
      if (sha256Hex(source) !== e.sha256) {
        spot.problems.push(
          `tile ${z}/${x}/${y}: its shard bytes don't match the shard's own index`,
        );
      }
    }
    if (!same) spot.problems.push(`tile ${z}/${x}/${y} differs from its ${e.kind} source`);
    compared++;
  }
  await deps.onSpotReads?.({ read: spotRead, of: sample.length });
  spot.counts = { compared };
  await finish(spot);

  // ── Dates ─────────────────────────────────────────────────────────────────────────────────
  const dates = check('dates');
  let index: NaipCellIndex | null = null;
  const indexBytes = await deps.published.get(indexKey(campaign, p));
  if (indexBytes === null) {
    dates.problems.push(`${indexKey(campaign, p)} is not published: every cell would be undated`);
  } else {
    if (sha256Hex(indexBytes) !== manifest.cellIndex?.sha256) {
      dates.problems.push("the published index's hash is not the manifest's");
    }
    let json: unknown = null;
    try {
      json = decodeJson(indexBytes);
    } catch {
      dates.problems.push('the published index is not JSON (served still gzipped?)');
    }
    if (json !== null) {
      try {
        index = deps.parseIndex(json, name);
      } catch (e) {
        dates.problems.push(`the client refuses the index: ${(e as Error).message}`);
      }
      const totals = totalCounts(manifest.workTiles.map((w) => w.cellCounts));
      dates.problems.push(
        ...checkCellIndex({ json, archiveName: name, manifest: asManifest(manifest), totals }),
      );
      const cells = (json as { cells?: Record<string, number[]> }).cells ?? {};
      const deep = tileIds.filter((id) => tileIdToZxy(id)[0] >= naipTileZoom(NAIP_WORK_ZOOM + 1));
      const undated = undatedTiles(
        deep,
        { cells },
        (id) => {
          const [z, x, y] = tileIdToZxy(id);
          return tileBox(z, x, y);
        },
        deps.cellsIn,
      );
      if (undated.count > 0) {
        dates.problems.push(
          `${undated.count} tiles draw where no cell they touch is dated (e.g. ${undated.sample
            .slice(0, 5)
            .map((id) => tileIdToZxy(id).join('/'))
            .join(', ')})`,
        );
      }
      dates.counts = {
        cells: Object.keys(cells).length,
        flights: Array.isArray((json as { flights?: unknown[] }).flights)
          ? (json as { flights: unknown[] }).flights.length
          : 0,
        indexBytes: indexBytes.length,
        undatedTiles: undated.count,
      };
    }
    if (deps.indexHeaders) {
      const h = await deps.indexHeaders();
      dates.notes.push(
        `index served with content-encoding ${h['content-encoding'] ?? 'none'}, content-length ${h['content-length'] ?? 'unknown'}`,
      );
    }
  }
  await finish(dates);

  return {
    ok: checks.every((c) => c.problems.length === 0),
    checks,
    context: { campaign, pilot, manifest, record, header, index, tileIds },
  };
}

/**
 * The copied tiles' digests the record names, held to its length and hash; `null` when it names
 * none (a build that copied then fails each copied work tile) or they can't be had (the problem
 * said).
 */
async function readCopiedDigests(
  build: ObjectStore,
  campaign: string,
  record: AssemblyRecord,
  problems: string[],
): Promise<CopiedDigests | null> {
  const named = record.copied;
  if (named === undefined || named === null) return null;
  const bytes = await build.get(named.key);
  if (bytes === null) {
    problems.push(`the copied tiles' digests (${named.key}) are missing`);
    return null;
  }
  if (bytes.length !== named.bytes || sha256Hex(bytes) !== named.sha256) {
    problems.push(`the copied tiles' digests (${named.key}) are not the ones the record names`);
    return null;
  }
  const digests = decodeJson(bytes) as CopiedDigests;
  if (digests.version !== COPIED_DIGESTS_VERSION) {
    problems.push(
      `the copied tiles' digests (${named.key}) are version ${String(digests.version)}, and verify reads version ${COPIED_DIGESTS_VERSION} only`,
    );
    return null;
  }
  if (digests.campaign !== campaign) {
    problems.push(`the copied tiles' digests (${named.key}) are ${digests.campaign}'s`);
    return null;
  }
  return digests;
}

/** A copied work tile's tiles in the published archive, tile zooms 11–17, in tile-id order. */
function copiedTilesOf(entries: ArchiveEntries, tile: WorkTile): PlacedTile[] {
  const tiles: PlacedTile[] = [];
  for (let z = SHARD_TILE_ZOOMS.min; z <= SHARD_TILE_ZOOMS.max; z++) {
    const [first, n] = workTileIdRange(tile, z);
    for (const t of tilesInRange(entries, first, n)) tiles.push(t);
  }
  return tiles;
}

/** The published manifest as core's type (its extra fields are the assembler's). */
function asManifest(m: AssembledManifest) {
  return m as unknown as Parameters<typeof checkCellIndex>[0]['manifest'];
}

/**
 * A deterministic sample of `n` ids, spread over zooms: the shallow zooms (few tiles) are all taken
 * up to a share, the rest drawn evenly by a seeded generator.
 */
export function sampleIds(ids: Float64Array, n: number): number[] {
  if (ids.length <= n) return [...ids];
  const byZoom = new Map<number, number[]>();
  for (const id of ids) {
    const z = tileIdToZxy(id)[0];
    const list = byZoom.get(z) ?? [];
    list.push(id);
    byZoom.set(z, list);
  }
  const per = Math.max(1, Math.floor(n / byZoom.size));
  const rand = prng(ids.length);
  const out: number[] = [];
  for (const [, list] of [...byZoom].sort(([a], [b]) => a - b)) {
    if (list.length <= per) {
      out.push(...list);
      continue;
    }
    for (let i = 0; i < per; i++) out.push(list[Math.floor(rand() * list.length)] as number);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** The publish prefix's public URL for an object, for the report and the viewer. */
export function publicUrl(
  base: string,
  campaign: string,
  pilot: string | null,
  file: string,
): string {
  return `${base.replace(/\/+$/, '')}/${publishPrefix(campaign, pilot ?? undefined)}${file}`;
}

/**
 * **A second reader of the published archive**: the `pmtiles` CLI's `show` over the public URL,
 * when the CLI is installed (`null` when it isn't). Not `pmtiles verify`: that one takes a local file
 * only — handed a URL it stats it as a path and fails (found by the integration's local run, which
 * is how verify refused a good build wherever the CLI is installed) — and a region's archive is
 * never on the laptop. The structural verify belongs to the assembler's round trip (`pmtiles
 * verify` on a local archive, B05 §7.3).
 */
export async function pmtilesCliCheck(
  run: ProcessRunner,
  archiveUrl: string,
): Promise<CheckResult | null> {
  const res = await run('pmtiles', ['show', archiveUrl]).catch(() => null);
  if (res === null) return null;
  const ok = res.code === 0 && /pmtiles spec version: 3/.test(res.stdout);
  return {
    name: 'pmtiles show',
    problems: ok
      ? []
      : [
          `pmtiles show exited ${res.code}: ${res.stderr.trim().split('\n').slice(-3).join(' ') || 'no spec-3 header'}`,
        ],
    counts: {},
    notes: ok ? ['the pmtiles CLI read the header and metadata over the public URL'] : [],
  };
}
