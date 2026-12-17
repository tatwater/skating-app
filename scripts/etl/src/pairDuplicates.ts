/**
 * **The partner backfill's CLI** (B01-7b, GR3, D320): the pairs a merge queued as
 * `duplicate-candidate`, read off its own `master.ndjson`, sent to `corpusTaskJobs:stampPartners` —
 * which stamps each half's `duplicateOf`, the flags and their evidence exactly as the next campaign's
 * import will. A one-time pass for the bodies loaded before the merge carried `duplicateOf` on the
 * wire. Never re-measured: the merge made the verdict.
 *
 *   pnpm --filter @skating/etl pair-duplicates <master.ndjson> [--pairs <duplicate-pairs.ndjson>]
 *   pnpm --filter @skating/etl pair-duplicates <master.ndjson> --apply [--prod]
 *
 * **Which deployment** (B07-5): dev, or production with `--prod`; either way the deployment is asked
 * what it is before the first page (run-log's `openTarget`), the dry run included, and every page
 * after goes the same way.
 *
 * **Dry by default**: every page read, nothing written, the report printed (pairs that would be
 * flagged, already flagged, held by a settle, and each half no stored body resolves, by name).
 * `--apply` sends the first page and the mutation schedules the rest itself. `--pairs` reads the
 * merge's `duplicate-pairs.ndjson` for each pair's IoU (the rows' *Overlap*); without it the flags
 * carry none.
 *
 * The rules — which lines pair, how a half's catalog ids are read — are the exported functions here,
 * each tested; what is left in {@link main} is file reads, `convex run` and the report.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** One kept body's line in `master.ndjson`, as far as this pass reads it. */
export type MasterLine = {
  key: string;
  name: string;
  /** `"<source>:<id>"`: every catalog feature in the merged group. */
  sources: string[];
  /** Other kept bodies' keys the duplicate sweep found overlapping this one. */
  duplicateOf: string[];
};

/** One half of a pair, as `stampPartners` takes it. */
export type PairHalf = { name: string; ids: { source: 'osm' | 'nhd' | '3dhp'; id: string }[] };
/** One pair, as `stampPartners` takes it. */
export type StampPair = { a: PairHalf; b: PairHalf; iou?: number };

const SOURCES = new Set(['osm', 'nhd', '3dhp']);

/** `master.ndjson`'s lines, blank lines skipped; a line that isn't a kept body throws, by number. */
export function parseMasterLines(text: string): MasterLine[] {
  const out: MasterLine[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line.length === 0) continue;
    let row: Partial<MasterLine>;
    try {
      row = JSON.parse(line) as Partial<MasterLine>;
    } catch {
      throw new Error(`master.ndjson line ${i + 1} is not JSON`);
    }
    if (typeof row.key !== 'string' || !Array.isArray(row.sources)) {
      throw new Error(`master.ndjson line ${i + 1} has no key or sources`);
    }
    out.push({
      key: row.key,
      name: typeof row.name === 'string' ? row.name : '',
      sources: row.sources.filter((s): s is string => typeof s === 'string'),
      duplicateOf: Array.isArray(row.duplicateOf)
        ? row.duplicateOf.filter((s): s is string => typeof s === 'string')
        : [],
    });
  }
  return out;
}

/** A group's catalog ids as `stampPartners` resolves them: `osm:way/1` → `{ osm, way/1 }`. */
export function idsOfSources(sources: readonly string[]): PairHalf['ids'] {
  const out: PairHalf['ids'] = [];
  for (const s of sources) {
    const at = s.indexOf(':');
    const source = s.slice(0, at);
    const id = s.slice(at + 1);
    if (at > 0 && id.length > 0 && SOURCES.has(source)) {
      out.push({ source: source as 'osm' | 'nhd' | '3dhp', id });
    }
  }
  return out;
}

/** The unordered key of a pair of master keys. */
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** `duplicate-pairs.ndjson`'s IoU by pair (blank and unreadable lines skipped). */
export function parsePairIous(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    try {
      const row = JSON.parse(line) as { a?: unknown; b?: unknown; iou?: unknown };
      if (typeof row.a === 'string' && typeof row.b === 'string' && typeof row.iou === 'number') {
        out.set(pairKey(row.a, row.b), row.iou);
      }
    } catch {
      // A line the merge didn't write whole is no IoU, not a failure.
    }
  }
  return out;
}

/**
 * **The pairs the merge found**, each once: a line's `duplicateOf` naming another kept line, with
 * both halves' catalog ids and the IoU where `ious` has it. A partner key no line carries is
 * `dangling` (named, never sent).
 */
export function pairsFromMaster(
  lines: readonly MasterLine[],
  ious: ReadonlyMap<string, number> = new Map(),
): { pairs: StampPair[]; dangling: string[] } {
  const byKey = new Map(lines.map((l) => [l.key, l]));
  const seen = new Set<string>();
  const pairs: StampPair[] = [];
  const dangling: string[] = [];
  for (const line of lines) {
    for (const other of line.duplicateOf) {
      if (other === line.key) continue;
      const partner = byKey.get(other);
      if (partner === undefined) {
        dangling.push(`${line.key} → ${other}`);
        continue;
      }
      const key = pairKey(line.key, other);
      if (seen.has(key)) continue;
      seen.add(key);
      const [a, b] = line.key < other ? [line, partner] : [partner, line];
      const iou = ious.get(key);
      pairs.push({
        a: { name: a.name, ids: idsOfSources(a.sources) },
        b: { name: b.name, ids: idsOfSources(b.sources) },
        ...(iou !== undefined ? { iou } : {}),
      });
    }
  }
  return { pairs, dangling };
}

/** Pairs per `convex run` call: well inside the argument's 8,192-item cap and its bytes. */
export const PAIRS_PER_CALL = 1_000;

/* v8 ignore start -- the shell: file reads, `convex run` and the report; every rule is above. */
async function main(): Promise<void> {
  const { convexRun, openTarget } = await import('@skating/run-log');
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const pairsAt = args.indexOf('--pairs');
  const pairsFile = pairsAt >= 0 ? args[pairsAt + 1] : undefined;
  const file = args.find((a) => a.endsWith('.ndjson') && a !== pairsFile);
  if (file === undefined) {
    process.stderr.write(
      'usage: pair-duplicates <master.ndjson> [--pairs <file>] [--apply] [--prod]\n',
    );
    process.exit(1);
  }
  const lines = parseMasterLines(readFileSync(file, 'utf8'));
  const ious = pairsFile ? parsePairIous(readFileSync(pairsFile, 'utf8')) : new Map();
  const { pairs, dangling } = pairsFromMaster(lines, ious);
  const { call, target } = openTarget(convexRun, { prod: args.includes('--prod'), tag: 'pair' });
  process.stderr.write(
    `[pair] ${pairs.length} pair(s) from ${lines.length} line(s); ${dangling.length} dangling\n` +
      `[pair] target ${target.label}${apply ? '' : ' — DRY RUN, nothing will be written'}\n`,
  );
  type Answer = {
    written: number;
    alreadyFlagged: number;
    held: number;
    unresolved: { name: string; key: string }[];
    unresolvedCount: number;
    next: number | null;
  };
  const totals = { written: 0, alreadyFlagged: 0, held: 0, unresolved: 0 };
  for (let at = 0; at < pairs.length; at += PAIRS_PER_CALL) {
    const chunk = pairs.slice(at, at + PAIRS_PER_CALL);
    let from: number | null = 0;
    // Applied, the mutation schedules the rest of its chunk itself; dry, this pages it.
    while (from !== null) {
      const answer: Answer = call<Answer>('corpusTaskJobs:stampPartners', {
        pairs: chunk,
        from,
        ...(apply ? { apply: true } : {}),
      });
      totals.written += answer.written;
      totals.alreadyFlagged += answer.alreadyFlagged;
      totals.held += answer.held;
      totals.unresolved += answer.unresolvedCount;
      for (const u of answer.unresolved) {
        process.stdout.write(`unresolved  ${u.key}  ${u.name || '(unnamed)'}\n`);
      }
      from = apply ? null : answer.next;
    }
  }
  for (const d of dangling) process.stdout.write(`dangling  ${d}\n`);
  process.stderr.write(
    `[pair] ${apply ? 'flagged' : 'would flag'} ${totals.written} · ${totals.alreadyFlagged} ` +
      `already flagged · ${totals.held} held by a settle · ${totals.unresolved} half(s) unresolved` +
      (apply ? ' (first page of each chunk; the rest run scheduled)' : '') +
      '\n',
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`[pair] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
/* v8 ignore stop */
