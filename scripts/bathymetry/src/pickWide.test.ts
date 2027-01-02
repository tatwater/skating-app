import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pickWide } from './pickWide';

const box = (west: number, south: number, east: number, north: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ],
});
const OUTLINES = [
  ['big', box(-73.46, 43.56, -73.08, 45.09)],
  ['small', box(-72.17, 43.6, -72.1, 43.64)],
] as const;
const row = (bodyId: string) => `${JSON.stringify({ properties: { bodyId } })}\n`;
const archive = (...ids: string[]) => JSON.stringify({ vector_layers: ids.map((id) => ({ id })) });
const LINES_ONLY = archive('bathymetry');
const WITH_BANDS = archive('bathymetry', 'bathymetry_bands');

let dir: string;
const write = (layer: string, rows: string) => writeFileSync(join(dir, `${layer}.geojsonl`), rows);
const picked = (layer: string) => readFileSync(join(dir, `wide-${layer}.geojsonl`), 'utf8');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pick-wide-'));
  write('contours', row('big') + row('small'));
});
afterEach(() => rmSync(dir, { recursive: true }));

describe('pick-wide', () => {
  it('copies the big lakes’ lines and bands, and no other’s', async () => {
    write('bands', row('small') + row('big'));
    await pickWide(dir, OUTLINES, WITH_BANDS);
    expect([picked('contours'), picked('bands')]).toEqual([row('big'), row('big')]);
  });

  it('stops at a lake with lines and no bands', async () => {
    write('bands', row('small'));
    await expect(pickWide(dir, OUTLINES)).rejects.toThrow('lines and no bands for big');
  });

  // `tile.sh` asks for a file with something in it (`-s`), so an empty one has to mean what none does.
  describe.each([
    ['no bands.geojsonl', undefined],
    ['an empty bands.geojsonl', ''],
  ])('with %s', (_, bands) => {
    beforeEach(() => {
      if (bands !== undefined) write('bands', bands);
    });

    it.each([
      ['a full build', undefined],
      ['an archive with no bands', LINES_ONLY],
    ])('is lines only for %s', async (_onto, metadata) => {
      await pickWide(dir, OUTLINES, metadata);
      expect(picked('contours')).toBe(row('big'));
    });

    it('stops before an archive that has bands, and writes nothing', async () => {
      await expect(pickWide(dir, OUTLINES, WITH_BANDS)).rejects.toThrow(
        'bands.geojsonl is missing or empty',
      );
      expect(existsSync(join(dir, 'wide-contours.geojsonl'))).toBe(false);
    });
  });
});
