/**
 * **The date index, writer to reader** (B05 §2.7, B05-2): the index the assembler writes is the index
 * the console reads. The pipeline's own `buildCellIndex` and `encodeCellIndex` produce it, the bytes
 * go through the gzip the upload stores, and core's `parseNaipCellIndex` — the reader the web's layer
 * uses — reads them back against the archive name the web derives from `VITE_NAIP_PMTILES_URL`. If
 * either side's format drifts, this fails before a deploy shows an undated (or refused) photograph.
 *
 * The keys too: the web finds the index beside the archive's URL with core's `naipIndexUrl`, and the
 * pipeline publishes it at `indexKey`, which is derived through the same function. Pinned here over
 * every campaign and pilot name, and on the pilot's real published keys.
 */

import { gunzipSync } from 'node:zlib';
import {
  type NaipCellIndex,
  type NaipManifest,
  naipArchiveName,
  naipCreditRange,
  naipIndexUrl,
  parseNaipCellIndex,
  quarterQuadAt,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { archiveKey, archiveName, indexKey, indexName } from '../keys';
import type { ShardCellCounts } from '../shard';
import { buildCellIndex, encodeCellIndex, totalCounts } from './cellIndex';

/** A public origin, as the bucket's `r2.dev` host is one (no real host is needed to derive keys). */
const ORIGIN = 'https://pub-0123456789abcdef.r2.dev';

/** The pilot that was built and published (§7.4). */
const PILOT_CAMPAIGN = 'naip-pilot-20261126';
const PILOT_NAME = 'champlain-nhma-me-ny';

/**
 * Three cells shaped like the pilot's: a Vermont cell from its pick alone, a New York cell whose
 * 2019 fallback fills a strip under the 2024 pick, and a Maine cell whose stacked fallback the pick
 * covers completely (so it is in the stack but never in the dates).
 */
function pilotLikeManifest(): {
  manifest: NaipManifest;
  counts: ShardCellCounts[];
} {
  const frames: NaipManifest['frames'] = {
    vt_m_4407339_ne_18_030_20250812: { acquired: '2025-08-12', gsd: 0.3, year: 2025, state: 'VT' },
    ny_m_4407336_nw_18_060_20240716: { acquired: '2024-07-16', gsd: 0.6, year: 2024, state: 'NY' },
    ny_m_4407336_nw_18_060_20190917: { acquired: '2019-09-17', gsd: 0.6, year: 2019, state: 'NY' },
    me_m_4407012_se_19_030_20230927: { acquired: '2023-09-27', gsd: 0.3, year: 2023, state: 'ME' },
    me_m_4407012_se_19_060_20180714: { acquired: '2018-07-14', gsd: 0.6, year: 2018, state: 'ME' },
  };
  const cell = (key: string, pick: string, stack: string[]) => ({
    key,
    states: [frames[pick]?.state],
    pick,
    step: 'leafOn',
    stack,
    partial: stack.length > 0,
    cloudScore: null,
    workTiles: [],
  });
  const manifest = {
    frames,
    cells: [
      cell('4407339ne', 'vt_m_4407339_ne_18_030_20250812', []),
      cell('4407336nw', 'ny_m_4407336_nw_18_060_20240716', ['ny_m_4407336_nw_18_060_20190917']),
      cell('4407012se', 'me_m_4407012_se_19_030_20230927', ['me_m_4407012_se_19_060_20180714']),
    ],
  } as unknown as NaipManifest;
  // Two work tiles' counts, as the shards' done records carry them.
  const counts: ShardCellCounts[] = [
    {
      '4407339ne': { vt_m_4407339_ne_18_030_20250812: 40_000 },
      '4407336nw': {
        ny_m_4407336_nw_18_060_20240716: 30_000,
        ny_m_4407336_nw_18_060_20190917: 1_200,
      },
    },
    {
      '4407336nw': { ny_m_4407336_nw_18_060_20240716: 5_000 },
      '4407012se': {
        me_m_4407012_se_19_030_20230927: 52_000,
        me_m_4407012_se_19_060_20180714: 0,
      },
    },
  ];
  return { manifest, counts };
}

/** What a browser reads: the stored gzip body, decoded, as JSON. */
function asServed(index: NaipCellIndex): unknown {
  const { gzip, json } = encodeCellIndex(index);
  const decoded = gunzipSync(gzip);
  expect(new Uint8Array(decoded)).toEqual(json);
  return JSON.parse(new TextDecoder().decode(decoded));
}

describe('the date index, from the assembler’s writer to the console’s reader', () => {
  const archiveUrl = `${ORIGIN}/${archiveKey(PILOT_CAMPAIGN, PILOT_NAME)}`;
  const name = naipArchiveName(archiveUrl);

  test('reads back exactly what was written, against the name the web derives', () => {
    const { manifest, counts } = pilotLikeManifest();
    expect(name).toBe(archiveName(PILOT_CAMPAIGN));
    const written = buildCellIndex(manifest, totalCounts(counts), archiveName(PILOT_CAMPAIGN));
    const read = parseNaipCellIndex(asServed(written), name);
    expect(read).toEqual(written);
    // The fallback that supplied no pixel is not a date; the strip that did is.
    expect(read.cells['4407012se']?.map((at) => read.flights[at]?.date)).toEqual(['2023-09-27']);
    expect(read.cells['4407336nw']?.map((at) => read.flights[at]?.date)).toEqual([
      '2024-07-16',
      '2019-09-17',
    ]);
    // And the credit's range over the view reads the dates the writer recorded.
    expect(naipCreditRange(read, ['4407339ne', '4407336nw'])).toEqual({
      from: '2019-09-17',
      to: '2025-08-12',
    });
  });

  test('an index written for another archive is refused by the reader', () => {
    const { manifest, counts } = pilotLikeManifest();
    const other = buildCellIndex(manifest, totalCounts(counts), archiveName('naip-20261212'));
    expect(() => parseNaipCellIndex(asServed(other), name)).toThrow(/names "naip-summer-20261212/);
  });

  test('any index the writer can build, the reader reads unchanged', () => {
    const day = fc
      .date({ min: new Date('2011-01-01'), max: new Date('2026-12-31'), noInvalidDate: true })
      .map((d) => d.toISOString().slice(0, 10));
    const state = fc.constantFrom('VT', 'NH', 'ME', 'MA', 'CT', 'RI', 'NY');
    const frame = fc.record({ acquired: day, gsd: fc.constantFrom(0.3, 0.6, 1), state });
    // A cell anywhere in the seven states' latitudes and longitudes.
    const key = fc
      .tuple(
        fc.double({ min: 40.5, max: 47.4, noNaN: true }),
        fc.double({ min: -79.7, max: -67, noNaN: true }),
      )
      .map(([lat, lng]) => quarterQuadAt(lat, lng));
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({ key, frames: fc.array(frame, { minLength: 1, maxLength: 4 }) }),
          { selector: (c) => c.key, minLength: 1, maxLength: 12 },
        ),
        fc.array(fc.nat(10_000), { minLength: 48, maxLength: 48 }),
        (cells, pixels) => {
          const frames: Record<string, unknown> = {};
          const counts: Record<string, Record<string, number>> = {};
          let p = 0;
          const manifestCells = cells.map((c) => {
            const ids = c.frames.map((f, i) => {
              const id = `${c.key}_${i}`;
              frames[id] = { ...f, year: Number(f.acquired.slice(0, 4)) };
              return id;
            });
            counts[c.key] = Object.fromEntries(ids.map((id) => [id, pixels[p++ % 48] as number]));
            const [pick, ...stack] = ids;
            return { key: c.key, pick, stack, states: [], step: 'leafOn', workTiles: [] };
          });
          const manifest = { frames, cells: manifestCells } as unknown as NaipManifest;
          const written = buildCellIndex(manifest, totalCounts([counts]), name);
          expect(parseNaipCellIndex(asServed(written), name)).toEqual(written);
        },
      ),
    );
  });
});

describe('where the index sits: one rule for the pipeline and the web', () => {
  test('the pilot’s published keys', () => {
    expect(archiveKey(PILOT_CAMPAIGN, PILOT_NAME)).toBe(
      'dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles',
    );
    expect(indexKey(PILOT_CAMPAIGN, PILOT_NAME)).toBe(
      'dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126-cells.json',
    );
    // What the web derives from the pilot's public archive URL is the key the index was published at.
    const archiveUrl = `${ORIGIN}/${archiveKey(PILOT_CAMPAIGN, PILOT_NAME)}`;
    expect(naipIndexUrl(archiveUrl)).toBe(`${ORIGIN}/${indexKey(PILOT_CAMPAIGN, PILOT_NAME)}`);
  });

  test('for every campaign and pilot, the web’s index URL is the pipeline’s index key', () => {
    const date = fc
      .date({ min: new Date('2000-01-01'), max: new Date('2099-12-31'), noInvalidDate: true })
      .map((d) => d.toISOString().slice(0, 10).replaceAll('-', ''));
    const pilotName = fc.stringMatching(/^[a-z0-9]+(?:-[a-z0-9]+){0,3}$/);
    fc.assert(
      fc.property(date, fc.option(pilotName, { nil: undefined }), (day, pilot) => {
        const campaign = pilot === undefined ? `naip-${day}` : `naip-pilot-${day}`;
        expect(indexName(campaign)).toBe(naipIndexUrl(archiveName(campaign)));
        const archiveUrl = `${ORIGIN}/${archiveKey(campaign, pilot)}`;
        expect(naipIndexUrl(archiveUrl)).toBe(`${ORIGIN}/${indexKey(campaign, pilot)}`);
        expect(naipArchiveName(archiveUrl)).toBe(archiveName(campaign));
      }),
    );
  });
});
