/**
 * Write the features the wide tiles are made from: the lines and bands of the lakes `wide.ts` picks.
 *
 *   pnpm --filter @skating/bathymetry pick-wide      (`tile.sh` runs it)
 *
 * Reads `.scratch/build/{contours,bands}.geojsonl` and writes `wide-contours.geojsonl` and
 * `wide-bands.geojsonl` beside them, each line copied as it is. Stops if a lake has lines and no bands: it would
 * open as an outline with lines over nothing. File glue; the rule is in `wide.ts`.
 */

import { createReadStream, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import type { MultiPolygon, Polygon } from 'geojson';
import { SCRATCH_ROOT } from './cache';
import { stampBodyId } from './feature';
import { readJoin } from './join';
import { wideLakes } from './wide';

const BUILD_DIR = join(SCRATCH_ROOT, 'build');

async function pick(layer: 'contours' | 'bands', wide: ReadonlySet<string>): Promise<Set<string>> {
  const kept: string[] = [];
  const found = new Set<string>();
  const input = createReadStream(join(BUILD_DIR, `${layer}.geojsonl`));
  for await (const row of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (!row.trim()) continue;
    const { bodyId } = (JSON.parse(row) as { properties: { bodyId: string } }).properties;
    if (!wide.has(bodyId)) continue;
    found.add(bodyId);
    kept.push(row);
  }
  writeFileSync(join(BUILD_DIR, `wide-${layer}.geojsonl`), kept.map((row) => `${row}\n`).join(''));
  process.stderr.write(`[wide] ${layer}: ${kept.length} features of ${found.size} lakes\n`);
  return found;
}

async function main(): Promise<void> {
  const outlines = Object.values(readJoin()).flatMap((body) =>
    [body, ...(body.alsoCovers ?? [])].flatMap((b) =>
      b.polygon ? [[stampBodyId(b), b.polygon as Polygon | MultiPolygon] as const] : [],
    ),
  );
  if (outlines.length === 0) throw new Error('no join cached — run `join` first');
  const wide = wideLakes(outlines);
  const lines = await pick('contours', wide);
  if (!existsSync(join(BUILD_DIR, 'bands.geojsonl'))) return;
  const bands = await pick('bands', wide);
  const bare = [...lines].filter((id) => !bands.has(id));
  if (bare.length > 0) throw new Error(`lines and no bands for ${bare.join(', ')}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`[wide] ${(error as Error).message}\n`);
  process.exit(1);
});
