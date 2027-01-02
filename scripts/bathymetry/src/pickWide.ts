/**
 * Write the features the wide tiles are made from: the lines and bands of the lakes `wide.ts` picks.
 *
 *   pnpm --filter @skating/bathymetry pick-wide [--onto <archive>]      (`tile.sh` runs it)
 *
 * Reads `.scratch/build/{contours,bands}.geojsonl` and writes `wide-contours.geojsonl` and
 * `wide-bands.geojsonl` beside them, each line copied as it is. With no bands built (no file, or an empty one, as
 * `tile.sh` has it) it's lines only, unless the archive they're to be joined onto has bands. Stops if a lake has
 * lines and no bands: it would open as an outline with lines over nothing. File glue; the rules are in `wide.ts`.
 */

import { execFileSync } from 'node:child_process';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import type { MultiPolygon, Polygon } from 'geojson';
import { SCRATCH_ROOT } from './cache';
import { stampBodyId } from './feature';
import { readJoin } from './join';
import { archiveHasBands, wantsWideBands, wideLakes } from './wide';

async function pick(
  dir: string,
  layer: 'contours' | 'bands',
  wide: ReadonlySet<string>,
): Promise<Set<string>> {
  const kept: string[] = [];
  const found = new Set<string>();
  const input = createReadStream(join(dir, `${layer}.geojsonl`));
  for await (const row of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (!row.trim()) continue;
    const { bodyId } = (JSON.parse(row) as { properties: { bodyId: string } }).properties;
    if (!wide.has(bodyId)) continue;
    found.add(bodyId);
    kept.push(row);
  }
  writeFileSync(join(dir, `wide-${layer}.geojsonl`), kept.map((row) => `${row}\n`).join(''));
  process.stderr.write(`[wide] ${layer}: ${kept.length} features of ${found.size} lakes\n`);
  return found;
}

/** Write both files in `dir`. `ontoMetadata` is that of the archive the tiles are to be joined onto, if any. */
export async function pickWide(
  dir: string,
  outlines: Iterable<readonly [id: string, outline: Polygon | MultiPolygon]>,
  ontoMetadata?: string,
): Promise<void> {
  const built = (statSync(join(dir, 'bands.geojsonl'), { throwIfNoEntry: false })?.size ?? 0) > 0;
  const withBands = wantsWideBands(
    built,
    ontoMetadata !== undefined && archiveHasBands(ontoMetadata),
  );
  const wide = wideLakes(outlines);
  const lines = await pick(dir, 'contours', wide);
  if (!withBands) return;
  const bands = await pick(dir, 'bands', wide);
  const bare = [...lines].filter((id) => !bands.has(id));
  if (bare.length > 0) throw new Error(`lines and no bands for ${bare.join(', ')}`);
}

async function main(): Promise<void> {
  const [option, onto] = process.argv.slice(2);
  if (option !== undefined && (option !== '--onto' || !onto))
    throw new Error('usage: pick-wide [--onto <archive>]');
  const outlines = Object.values(readJoin()).flatMap((body) =>
    [body, ...(body.alsoCovers ?? [])].flatMap((b) =>
      b.polygon ? [[stampBodyId(b), b.polygon as Polygon | MultiPolygon] as const] : [],
    ),
  );
  if (outlines.length === 0) throw new Error('no join cached — run `join` first');
  const metadata = onto
    ? execFileSync('pmtiles', ['show', '--metadata', onto], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
    : undefined;
  await pickWide(join(SCRATCH_ROOT, 'build'), outlines, metadata);
}

if (process.argv[1]?.endsWith('pickWide.ts')) {
  main().catch((error: unknown) => {
    process.stderr.write(`[wide] ${(error as Error).message}\n`);
    process.exit(1);
  });
}
