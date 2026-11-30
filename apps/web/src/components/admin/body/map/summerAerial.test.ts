/**
 * The summer aerial's seams (B05-2): what is built now — the configuration (blank means no row and no
 * layer), the archive's names, the source's spec, the credit's line rule — and the shapes of what the
 * new layer fills, pinned so the builds on either side of the seam agree on them.
 */

import {
  formatNaipCreditRange,
  type NaipCellIndex,
  quarterQuadAt,
  quarterQuadsIn,
} from '@skating/core';
import fc from 'fast-check';
import type * as maplibregl from 'maplibre-gl';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { SummerAerialEvent, SummerAerialLoad, SummerAerialState } from './summerAerial';

/** The env module, with the variable this test sets. */
const config = vi.hoisted(() => ({ naipPmtilesUrl: '' }));
vi.mock('@/lib/env', () => ({ env: config }));

const {
  addSummerAerial,
  creditOf,
  forgetNaipIndex,
  loadNaipIndex,
  measureTextIn,
  NaipIndexRefused,
  SUMMER_AERIAL_MAX_ZOOM,
  SUMMER_AERIAL_MIN_ZOOM,
  removeSummerAerial,
  SUMMER_AERIAL_ATTRIBUTION,
  SUMMER_AERIAL_LAYER,
  SUMMER_AERIAL_SOURCE,
  SUMMER_AERIAL_START,
  SUMMER_AERIAL_TILE_SIZE,
  summerAerialArchive,
  summerAerialAvailable,
  summerAerialCredit,
  summerAerialCreditLine,
  summerAerialShortYears,
  summerAerialSource,
  summerAerialStep,
  summerAerialTileZoom,
  tileKey,
  tilesUnder,
} = await import('./summerAerial');
type Seams = typeof import('./summerAerial');

/** The pilot's archive (B05 §7.4), on a stand-in public origin. */
const PILOT =
  'https://pub-0123456789abcdef.r2.dev/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles';

// A test that sets the variable leaves it blank however it ends, so no other test reads it.
afterEach(() => {
  config.naipPmtilesUrl = '';
});

describe('summerAerialAvailable — blank means no row and no layer', () => {
  it('reads the configured URL by default', () => {
    config.naipPmtilesUrl = '';
    expect(summerAerialAvailable()).toBe(false);
    config.naipPmtilesUrl = PILOT;
    expect(summerAerialAvailable()).toBe(true);
    config.naipPmtilesUrl = '';
  });

  it.each([
    ['', false],
    ['   ', false],
    ['\n', false],
    [PILOT, true],
  ])('%j → %s', (url, available) => {
    expect(summerAerialAvailable(url)).toBe(available);
  });
});

describe('summerAerialArchive — every name the layer reads, from the one URL', () => {
  it('derives the pilot’s source, its published date index and the name the index carries', () => {
    expect(summerAerialArchive(PILOT)).toEqual({
      url: PILOT,
      source: `pmtiles://${PILOT}`,
      indexUrl:
        'https://pub-0123456789abcdef.r2.dev/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126-cells.json',
      name: 'naip-summer-20261126.pmtiles',
    });
  });

  it('is nothing when blank, by default from the configured URL', () => {
    config.naipPmtilesUrl = '';
    expect(summerAerialArchive()).toBeNull();
    expect(summerAerialArchive('  ')).toBeNull();
    config.naipPmtilesUrl = ` ${PILOT}\n`;
    expect(summerAerialArchive()?.url).toBe(PILOT); // a stray newline isn't part of the URL
    config.naipPmtilesUrl = '';
  });

  it('refuses a URL that names no archive — a deploy fault, shown as the layer failing', () => {
    expect(() => summerAerialArchive('https://x.r2.dev/dev/naip/')).toThrow(
      /not a summer aerial archive URL/,
    );
  });
});

describe('summerAerialSource — one 512-px raster through the shared protocol', () => {
  it('names the program in the attribution and leaves the zooms to the header', () => {
    const archive = summerAerialArchive(PILOT);
    if (archive === null) throw new Error('the pilot is configured');
    expect(summerAerialSource(archive)).toEqual({
      type: 'raster',
      url: `pmtiles://${PILOT}`,
      tileSize: 512,
      attribution: 'USDA NAIP',
    });
    expect([SUMMER_AERIAL_SOURCE, SUMMER_AERIAL_LAYER]).toEqual(['summer-aerial', 'summer-aerial']);
    expect([SUMMER_AERIAL_ATTRIBUTION, SUMMER_AERIAL_TILE_SIZE]).toEqual(['USDA NAIP', 512]);
  });
});

/** A measure that sets every character 6 px wide: widths a test can reason about. */
const sixEach = (text: string) => text.length * 6;

describe('summerAerialShortYears — a range’s years, two digits after an apostrophe', () => {
  it.each([
    ['NAIP Jun 2021 – Aug 2023', 'NAIP Jun ’21 – Aug ’23'],
    ['NAIP Jul 2024 – Aug 2025', 'NAIP Jul ’24 – Aug ’25'],
    ['NAIP Dec 1999 – Jan 2000', 'NAIP Dec ’99 – Jan ’00'],
    // A single month always stays whole; so does anything that isn't a range.
    ['NAIP Aug 2023', null],
    ['NAIP · None in view', null],
  ])('%j → %j', (credit, short) => {
    expect(summerAerialShortYears(credit)).toBe(short);
  });

  it('uses the typographic apostrophe, never a straight quote', () => {
    expect(summerAerialShortYears('NAIP Jun 2021 – Aug 2023')).toContain('’');
    expect(summerAerialShortYears('NAIP Jun 2021 – Aug 2023')).not.toContain("'");
  });
});

describe('summerAerialCreditLine — whole if it fits, else the short years, else cut', () => {
  const range = 'NAIP Jun 2021 – Aug 2023'; // 24 characters, 144 px
  const short = 'NAIP Jun ’21 – Aug ’23'; // 22 characters, 132 px
  it.each([
    ['a month in the line', 'NAIP Aug 2023', 153, { shown: 'NAIP Aug 2023', cut: false }],
    ['a range that fits', range, 144, { shown: range, cut: false }],
    ['a range half a pixel over: the box’s rounding', range, 143.5, { shown: range, cut: false }],
    ['a range that doesn’t: its short years', range, 143, { shown: short, cut: false }],
    ['the short years exactly', range, 132, { shown: short, cut: false }],
    ['nor do they: cut', range, 129, { shown: short, cut: true }],
    [
      'a month that doesn’t fit: cut, never shortened',
      'NAIP Aug 2023',
      40,
      { shown: 'NAIP Aug 2023', cut: true },
    ],
    [
      'a state that doesn’t: cut',
      'NAIP · None in view',
      40,
      { shown: 'NAIP · None in view', cut: true },
    ],
  ])('%s', (_, credit, available, shown) => {
    expect(summerAerialCreditLine(credit, available, sixEach)).toEqual(shown);
  });

  it('shows one of the two forms, the short only when the whole doesn’t fit, never mixed', () => {
    const day = fc
      .date({ min: new Date('2011-01-01'), max: new Date('2026-12-31'), noInvalidDate: true })
      .map((d) => d.toISOString().slice(0, 10));
    fc.assert(
      fc.property(day, day, fc.integer({ min: 0, max: 400 }), (a, b, available) => {
        const [from, to] = a <= b ? [a, b] : [b, a];
        const credit = `NAIP ${formatNaipCreditRange({ from, to })}`;
        const { shown, cut } = summerAerialCreditLine(credit, available, sixEach);
        const short = summerAerialShortYears(credit);
        expect([credit, short]).toContain(shown);
        const fits = sixEach(credit) <= available + 0.5;
        expect(shown === credit).toBe(fits || short === null);
        if (shown !== credit) {
          // Both ends shortened together: no four-digit year left beside a two-digit one.
          expect(shown).not.toMatch(/\d{4}/);
          expect(shown.match(/’\d{2}/g)).toHaveLength(2);
        }
        expect(cut).toBe(sixEach(shown) > available + 0.5);
      }),
    );
  });
});

describe('measureTextIn', () => {
  it('measures an unseen, unwrapped copy of the line beside it and leaves nothing behind', () => {
    const host = document.createElement('span');
    host.id = 'credit';
    host.className = 'text-assist';
    const parent = document.createElement('div');
    parent.append(host);
    const seen: { text: string | null; hidden: string; id: string | null; cls: string }[] = [];
    const measure = measureTextIn(host);
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      seen.push({
        text: this.textContent,
        hidden: this.style.visibility,
        id: this.getAttribute('id'),
        cls: this.className,
      });
      return { width: (this.textContent ?? '').length * 6 } as DOMRect;
    };
    try {
      expect(measure('NAIP Sep 2023')).toBe(78);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
    // The host's own type (its classes), never its id (two nodes, one id), never on screen.
    expect(seen).toEqual([
      { text: 'NAIP Sep 2023', hidden: 'hidden', id: null, cls: 'text-assist' },
    ]);
    expect(parent.children).toHaveLength(1);
  });
});

describe('the contracts both sides of the seam build against', () => {
  it('keeps their signatures', () => {
    expectTypeOf<Seams['loadNaipIndex']>().returns.toEqualTypeOf<Promise<NaipCellIndex>>();
    expectTypeOf<Seams['creditOf']>().returns.toEqualTypeOf<
      { credit: string } | { load: 'zoomIn' | 'none' }
    >();
    expectTypeOf<Seams['tilesUnder']>().returns.toEqualTypeOf<Set<string>>();
    expectTypeOf<Seams['summerAerialCredit']>().returns.toEqualTypeOf<string>();
    expectTypeOf<SummerAerialLoad>().toEqualTypeOf<
      'loading' | 'loaded' | 'partial' | 'failed' | 'zoomIn' | 'none'
    >();
    expect(SUMMER_AERIAL_START.load).toBe('loading');
    expect(SUMMER_AERIAL_START.credit).toBeNull();
    expect([SUMMER_AERIAL_MIN_ZOOM, SUMMER_AERIAL_MAX_ZOOM]).toEqual([7, 17]);
  });
});

// ── The date index ──────────────────────────────────────────────────────────────────────────────

/** The pilot's archive, derived. */
const archive = (() => {
  const a = summerAerialArchive(PILOT);
  if (a === null) throw new Error('the pilot is configured');
  return a;
})();

/** An index as the pipeline publishes it, naming `name`. */
const published = (name = archive.name) => ({
  version: 1,
  archive: name,
  flights: [
    { date: '2024-07-14', gsd: 0.6, state: 'NY' },
    { date: '2025-08-02', gsd: 0.3, state: 'VT' },
  ],
  cells: { [quarterQuadAt(44.95, -73.3)]: [0], [quarterQuadAt(44.95, -73.2)]: [1, 0] },
});

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json }) as Response;

describe('loadNaipIndex — once a session, never another archive’s', () => {
  afterEach(() => forgetNaipIndex());

  it('fetches the index beside the archive once, shared by every map that asks', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) => ok(published()));
    const [a, b] = await Promise.all([
      loadNaipIndex(archive, fetcher),
      loadNaipIndex(archive, fetcher),
    ]);
    expect(a).toBe(b);
    await loadNaipIndex(archive, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(archive.indexUrl);
    expect(a.flights).toHaveLength(2);
  });

  it('forgets a failure, so the next map (or Try again) asks again', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce(ok(published()));
    await expect(loadNaipIndex(archive, fetcher)).rejects.toThrow(TypeError);
    await expect(loadNaipIndex(archive, fetcher)).rejects.toThrow(/answered 503/);
    await expect(loadNaipIndex(archive, fetcher)).resolves.toMatchObject({ archive: archive.name });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('a network failure is a blip, not a refusal: only a read the file itself fails is refused', async () => {
    const blip = loadNaipIndex(archive, async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(blip).rejects.not.toBeInstanceOf(NaipIndexRefused);
    const dropped = loadNaipIndex(
      archive,
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => {
            throw new TypeError('network error');
          },
        }) as unknown as Response,
    );
    await expect(dropped).rejects.not.toBeInstanceOf(NaipIndexRefused);
  });

  it('refuses an index naming another archive, or one that isn’t an index', async () => {
    await expect(
      loadNaipIndex(archive, async () => ok(published('naip-summer-20250101.pmtiles'))),
    ).rejects.toBeInstanceOf(NaipIndexRefused);
    await expect(
      loadNaipIndex(
        archive,
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => JSON.parse('<html>'),
          }) as unknown as Response,
      ),
    ).rejects.toBeInstanceOf(NaipIndexRefused);
    // Core's own words ride along as the cause, for the one report a session.
    await expect(loadNaipIndex(archive, async () => ok({ version: 2 }))).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/version 2/) }),
    });
  });

  it('forgetNaipIndex drops what it had, so the next ask fetches again', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) => ok(published()));
    await loadNaipIndex(archive, fetcher);
    forgetNaipIndex();
    await loadNaipIndex(archive, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

// ── The credit over the view ────────────────────────────────────────────────────────────────────

describe('summerAerialCredit', () => {
  it.each([
    [{ from: '2023-08-01', to: '2023-08-31' }, 'NAIP Aug 2023'],
    [{ from: '2021-06-30', to: '2023-08-01' }, 'NAIP Jun 2021 – Aug 2023'],
    [{ from: '2024-07-14', to: '2025-08-02' }, 'NAIP Jul 2024 – Aug 2025'],
  ])('%j → %s', (range, words) => {
    expect(summerAerialCredit(range)).toBe(words);
  });

  it('dates a flight by its day as written — the first and last of a month stay in it in every zone', () => {
    // The suite runs under Etc/GMT-14 and Etc/GMT+11 too; a Date would shift these a month.
    expect(summerAerialCredit({ from: '2023-07-01', to: '2023-07-01' })).toBe('NAIP Jul 2023');
    expect(summerAerialCredit({ from: '2023-07-31', to: '2023-07-31' })).toBe('NAIP Jul 2023');
    expect(summerAerialCredit({ from: '2022-12-31', to: '2023-01-01' })).toBe(
      'NAIP Dec 2022 – Jan 2023',
    );
  });
});

/** Champlain's north end on the pilot: a New York 2024 cell beside a Vermont 2025 one. */
const PILOT_INDEX: NaipCellIndex = published() as NaipCellIndex;
const NY_CELL = { minLat: 44.94, minLng: -73.31, maxLat: 44.96, maxLng: -73.29 };
const ACROSS = { minLat: 44.94, minLng: -73.31, maxLat: 44.96, maxLng: -73.19 };
const QUEBEC = { minLat: 45.1, minLng: -73.4, maxLat: 45.2, maxLng: -73.2 };

describe('creditOf — the view’s credit, or why it has none', () => {
  it.each([
    ['one flight in view', NY_CELL, 12, { credit: 'NAIP Jul 2024' }],
    ['two flights across the line', ACROSS, 12, { credit: 'NAIP Jul 2024 – Aug 2025' }],
    ['Québec: no indexed cell', QUEBEC, 12, { load: 'none' }],
    ['a head map at 19: overzoomed, still dated', NY_CELL, 19, { credit: 'NAIP Jul 2024' }],
    [
      'tile zoom 7 (6.5 rounds up): drawn, dated',
      ACROSS,
      6.5,
      { credit: 'NAIP Jul 2024 – Aug 2025' },
    ],
    ['under tile zoom 7: nothing is drawn', ACROSS, 6.49, { load: 'zoomIn' }],
    ['zoomed out over Québec: zoom in first', QUEBEC, 3, { load: 'zoomIn' }],
  ])('%s', (_, bounds, zoom, credit) => {
    expect(creditOf(PILOT_INDEX, bounds, zoom)).toEqual(credit);
  });

  it('reads the tile zoom MapLibre draws a raster at: the camera’s, rounded', () => {
    expect([6.49, 6.5, 7.4, 16.6, 19].map(summerAerialTileZoom)).toEqual([6, 7, 7, 17, 19]);
  });
});

/** A small square of quarter-quads round the pilot's Champlain cells, and flight days in it. */
const LAT0 = 44.75;
const LNG0 = -73.5;
const cellArb = fc
  .record({ y: fc.integer({ min: 0, max: 7 }), x: fc.integer({ min: 0, max: 7 }) })
  .map(({ y, x }) => quarterQuadAt(LAT0 + y / 16 + 1 / 32, LNG0 + x / 16 + 1 / 32));
const dayArb = fc
  .date({ min: new Date('2011-05-01'), max: new Date('2026-10-31'), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));
const indexArb = fc
  .record({
    days: fc.array(dayArb, { minLength: 1, maxLength: 6 }),
    cells: fc.array(fc.tuple(cellArb, fc.array(fc.nat(), { minLength: 1, maxLength: 3 })), {
      maxLength: 20,
    }),
  })
  .map(({ days, cells }): NaipCellIndex => {
    const entries: Record<string, number[]> = {};
    for (const [key, ats] of cells) entries[key] = [...new Set(ats.map((a) => a % days.length))];
    return {
      version: 1,
      archive: archive.name,
      flights: days.map((date) => ({ date, gsd: 0.6, state: 'VT' as const })),
      cells: entries,
    };
  });
const boundsArb = fc
  .record({
    lat: fc.double({ min: LAT0 - 0.1, max: LAT0 + 0.6, noNaN: true }),
    lng: fc.double({ min: LNG0 - 0.1, max: LNG0 + 0.6, noNaN: true }),
    h: fc.double({ min: 0, max: 0.4, noNaN: true }),
    w: fc.double({ min: 0, max: 0.4, noNaN: true }),
  })
  .map(({ lat, lng, h, w }) => ({ minLat: lat, minLng: lng, maxLat: lat + h, maxLng: lng + w }));
const zoomArb = fc.double({ min: 0, max: 22, noNaN: true });

describe('creditOf — over any index and any view', () => {
  it('spans exactly the flights of the indexed cells under the view; none exactly when none is', () => {
    fc.assert(
      fc.property(indexArb, boundsArb, zoomArb, (index, bounds, zoom) => {
        const got = creditOf(index, bounds, zoom);
        if (Math.round(zoom) < 7) {
          expect(got).toEqual({ load: 'zoomIn' });
          return;
        }
        const days = quarterQuadsIn(bounds).flatMap((key) =>
          (index.cells[key] ?? []).map((at) => index.flights[at]?.date as string),
        );
        if (days.length === 0) {
          // Never a dateless NAIP, never a date: no indexed cell is under the view.
          expect(got).toEqual({ load: 'none' });
          return;
        }
        // `YYYY-MM-DD` sorts as it reads.
        const sorted = [...days].sort();
        const from = sorted[0] as string;
        const to = sorted.at(-1) as string;
        expect(got).toEqual({ credit: summerAerialCredit({ from, to }) });
        // Never a single month for a mixed view; both ends are flights in view.
        const months = new Set(days.map((d) => d.slice(0, 7)));
        const words = 'credit' in got ? got.credit : '';
        expect(words.includes(' – ')).toBe(months.size > 1);
      }),
    );
  });
});

describe('tilesUnder — the archive’s tiles under the view', () => {
  it.each([
    // One tile at the archive's floor holds the whole of the pilot's Champlain cells.
    [NY_CELL, 7, ['7/37/46']],
    // Clamped: under 7 counts the tile 7s, over 17 the tile 17s MapLibre overzooms.
    [NY_CELL, 3, ['7/37/46']],
  ])('%j at %f', (bounds, zoom, tiles) => {
    expect([...tilesUnder(bounds, zoom)]).toEqual(tiles);
  });

  it('a head map at 19 counts the tile 17s it overzooms', () => {
    const pond = { minLat: 44.95, minLng: -73.3, maxLat: 44.9502, maxLng: -73.2997 };
    const tiles = [...tilesUnder(pond, 19)];
    expect(tiles.length).toBeGreaterThan(0);
    for (const t of tiles) expect(t.startsWith('17/')).toBe(true);
  });

  it('holds every point of the view, at the rounded, clamped zoom', () => {
    fc.assert(
      fc.property(
        boundsArb,
        zoomArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (bounds, zoom, fy, fx) => {
          const lat = bounds.minLat + fy * (bounds.maxLat - bounds.minLat);
          const lng = bounds.minLng + fx * (bounds.maxLng - bounds.minLng);
          const z = Math.min(17, Math.max(7, Math.round(zoom)));
          const n = 2 ** z;
          const x = Math.floor(((lng + 180) / 360) * n);
          const phi = (lat * Math.PI) / 180;
          const y = Math.floor(
            ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n,
          );
          expect(tilesUnder(bounds, zoom).has(tileKey({ z, x, y }))).toBe(true);
        },
      ),
    );
  });
});

// ── The source and its layer ────────────────────────────────────────────────────────────────────

/** A map that holds sources and layers, as MapLibre keeps them. */
function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers: { id: string; before?: string; spec: unknown }[] = [];
  return {
    sources,
    layers,
    map: {
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, spec: unknown) => sources.set(id, spec),
      removeSource: (id: string) => sources.delete(id),
      getLayer: (id: string) => layers.find((l) => l.id === id),
      addLayer: (spec: { id: string }, before?: string) =>
        layers.push({ id: spec.id, spec, ...(before !== undefined && { before }) }),
      removeLayer: (id: string) =>
        layers.splice(
          layers.findIndex((l) => l.id === id),
          1,
        ),
    } as unknown as maplibregl.Map,
  };
}

describe('addSummerAerial / removeSummerAerial', () => {
  it('adds the source and one raster layer at the anchor, painted, once', () => {
    const { map, sources, layers } = fakeMap();
    const paint = { 'raster-brightness-max': 0.85 };
    addSummerAerial(map, archive, { beforeId: 'body-console-field-dots', paint });
    addSummerAerial(map, archive, { beforeId: 'body-console-field-dots', paint });
    expect(sources.get('summer-aerial')).toEqual(summerAerialSource(archive));
    expect(layers).toEqual([
      {
        id: 'summer-aerial',
        before: 'body-console-field-dots',
        spec: { id: 'summer-aerial', type: 'raster', source: 'summer-aerial', paint },
      },
    ]);
    removeSummerAerial(map);
    removeSummerAerial(map);
    expect(sources.size).toBe(0);
    expect(layers).toHaveLength(0);
  });
});

// ── The states ──────────────────────────────────────────────────────────────────────────────────

const ONE = { credit: 'NAIP Jul 2024' };
const T = (...keys: string[]) => new Set(keys);
const run = (...events: SummerAerialEvent[]): SummerAerialState =>
  events.reduce(summerAerialStep, SUMMER_AERIAL_START);
const ready = (
  under = T('a', 'b'),
  credit: { credit: string } | { load: 'zoomIn' | 'none' } = ONE,
) => ({ type: 'ready', credit, under }) as const;
const moved = (
  under = T('a', 'b'),
  credit: { credit: string } | { load: 'zoomIn' | 'none' } = ONE,
) => ({ type: 'moved', credit, under }) as const;
const settled = { type: 'settled' } as const;
const loadedTile = (tile: string) => ({ type: 'tileLoaded', tile }) as const;
const erroredTile = (tile: string) => ({ type: 'tileError', tile }) as const;

describe('summerAerialStep — where the photograph stands', () => {
  it.each<[string, SummerAerialEvent[], SummerAerialLoad]>([
    ['loading until the dates are in', [], 'loading'],
    ['loading from the dates until the first view settles', [ready()], 'loading'],
    ['loaded once it settles', [ready(), loadedTile('a'), loadedTile('b'), settled], 'loaded'],
    ['a settle before the dates is no settle', [settled, ready()], 'loading'],
    ['the index or header refused: Didn’t load', [{ type: 'refused' }], 'failed'],
    ['the archive itself failed after it was added', [ready(), { type: 'sourceError' }], 'failed'],
    [
      'a tile failed, another came: Part didn’t load',
      [ready(), loadedTile('a'), erroredTile('b'), settled],
      'partial',
    ],
    [
      'every tile that answered failed: Didn’t load',
      [ready(), erroredTile('a'), erroredTile('b'), settled],
      'failed',
    ],
    ['zoomed out: Zoom in at once', [ready(T('a'), { load: 'zoomIn' })], 'zoomIn'],
    ['nothing indexed in view: None in view at once', [ready(T('a'), { load: 'none' })], 'none'],
    ['a later pan never says Loading… again', [ready(), settled, moved(T('c', 'd'))], 'loaded'],
    [
      'an errored tile that leaves the view stops counting',
      [ready(), loadedTile('a'), erroredTile('b'), settled, moved(T('a', 'c'))],
      'loaded',
    ],
    [
      'one that comes back counts again',
      [ready(), loadedTile('a'), erroredTile('b'), settled, moved(T('a', 'c')), moved(T('a', 'b'))],
      'partial',
    ],
    [
      'a tile that comes after it failed (a reload) counts as in',
      [ready(), loadedTile('a'), erroredTile('b'), settled, loadedTile('b')],
      'loaded',
    ],
    ['Try again starts over', [ready(), erroredTile('a'), settled, { type: 'start' }], 'loading'],
    ['refused wins over a view', [ready(), settled, { type: 'refused' }, moved()], 'failed'],
  ])('%s', (_, events, load) => {
    expect(run(...events).load).toBe(load);
  });

  it('keeps the credit the view last had, and none before the dates', () => {
    expect(run().credit).toBeNull();
    expect(run(ready(), moved(T('a'), { load: 'none' })).credit).toEqual({ load: 'none' });
    expect(run(ready(), { type: 'start' }).credit).toBeNull();
  });

  it('never says loaded while a tile under the view has failed, whatever the order', () => {
    const tile = fc.constantFrom('a', 'b', 'c');
    const event = fc.oneof(
      tile.map(loadedTile),
      tile.map(erroredTile),
      fc.constant(settled),
      fc.subarray(['a', 'b', 'c']).map((keys) => moved(new Set(keys))),
    );
    fc.assert(
      fc.property(fc.array(event, { maxLength: 30 }), (events) => {
        const s = run(ready(T('a', 'b')), ...events);
        const failing = [...s.under].some((t) => s.errored.has(t));
        if (s.settled && failing) expect(['partial', 'failed']).toContain(s.load);
        if (!failing) expect(['loaded', 'loading']).toContain(s.load);
      }),
    );
  });
});
