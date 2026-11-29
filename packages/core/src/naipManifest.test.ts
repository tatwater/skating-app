import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { quarterQuadAt } from './naipGrid';
import {
  AERIAL_ENTRY_POINT,
  AERIAL_STAGES,
  type AerialRunOptions,
  aerialRebuildCommand,
  formatNaipCreditRange,
  isCalendarDay,
  NAIP_CELL_INDEX_VERSION,
  NAIP_TILING_VERSION,
  type NaipCellIndex,
  type NaipManifest,
  naipArchiveName,
  naipBuildInputsDiff,
  naipBuildInputsHash,
  naipCatalogHash,
  naipCreditRange,
  naipExclusionsHash,
  naipFoliageStrikesHash,
  naipFramesToCut,
  naipIndexUrl,
  naipWorkTileInputHash,
  parseNaipCellIndex,
  sha256Hex,
} from './naipManifest';
import {
  NAIP_STATES,
  type NaipCandidate,
  type NaipExclusion,
  type NaipFoliageStrike,
} from './naipSelection';

const ARCHIVE = 'naip-summer-20261212.pmtiles';

/** The format's own example (§2.7). */
const EXAMPLE = {
  version: 1,
  archive: ARCHIVE,
  flights: [
    { date: '2023-06-21', gsd: 0.3, state: 'VT' },
    { date: '2022-07-07', gsd: 0.6, state: 'NY' },
  ],
  cells: { '4407339ne': [0], '4407336nw': [0, 1] },
};

describe('parseNaipCellIndex', () => {
  test("reads the format's example", () => {
    expect(parseNaipCellIndex(EXAMPLE, ARCHIVE)).toEqual(EXAMPLE);
  });

  test('keeps only what the format names', () => {
    const extra = {
      ...EXAMPLE,
      note: 'x',
      flights: [{ ...EXAMPLE.flights[0], extra: 1 }],
      cells: { '4407339ne': [0] },
    };
    expect(parseNaipCellIndex(extra, ARCHIVE)).toEqual({
      version: 1,
      archive: ARCHIVE,
      flights: [EXAMPLE.flights[0]],
      cells: { '4407339ne': [0] },
    });
  });

  test.each<[string, unknown, RegExp]>([
    ['not an object', [], /is not an object/],
    ['null', null, /is not an object/],
    ['another version', { ...EXAMPLE, version: 2 }, /version 2, not 1/],
    [
      "another archive's index",
      { ...EXAMPLE, archive: 'naip-summer-20250101.pmtiles' },
      /names "naip-summer-20250101.pmtiles"/,
    ],
    ['no flights', { ...EXAMPLE, flights: undefined }, /has no flights/],
    [
      'a flight that is not an object',
      { ...EXAMPLE, flights: ['2023-06-21'] },
      /flight 0 is not an object/,
    ],
    [
      'a flight with no real day',
      { ...EXAMPLE, flights: [{ date: '2023-02-30', gsd: 0.3, state: 'VT' }] },
      /flight 0 has no real day/,
    ],
    [
      'a program year for a day',
      { ...EXAMPLE, flights: [{ date: '2023', gsd: 0.3, state: 'VT' }] },
      /no real day/,
    ],
    [
      'a flight with no resolution',
      { ...EXAMPLE, flights: [{ date: '2023-06-21', gsd: 0, state: 'VT' }] },
      /no resolution/,
    ],
    [
      'a flight of another state',
      { ...EXAMPLE, flights: [{ date: '2023-06-21', gsd: 0.3, state: 'NJ' }] },
      /no state of the seven/,
    ],
    ['no cells', { ...EXAMPLE, cells: [] }, /has no cells/],
    ['a cell that is not a key', { ...EXAMPLE, cells: { foo: [0] } }, /a cell that isn't one/],
    [
      'an entry with no flight',
      { ...EXAMPLE, cells: { '4407339ne': [] } },
      /dates no flight for 4407339ne/,
    ],
    ['an entry that is not a list', { ...EXAMPLE, cells: { '4407339ne': 0 } }, /dates no flight/],
    [
      'an out-of-range flight',
      { ...EXAMPLE, cells: { '4407339ne': [2] } },
      /points 4407339ne at no flight: 2/,
    ],
    ['a fractional index', { ...EXAMPLE, cells: { '4407339ne': [0.5] } }, /at no flight/],
    ['a negative index', { ...EXAMPLE, cells: { '4407339ne': [-1] } }, /at no flight/],
    [
      'a flight named twice',
      { ...EXAMPLE, cells: { '4407339ne': [1, 1] } },
      /names flight 1 twice/,
    ],
  ])('refuses %s', (_, json, message) => {
    expect(() => parseNaipCellIndex(json, ARCHIVE)).toThrow(message);
  });
});

describe('naipIndexUrl', () => {
  test.each([
    [
      'https://x.r2.dev/dev/naip/naip-summer-20261212.pmtiles',
      'https://x.r2.dev/dev/naip/naip-summer-20261212-cells.json',
    ],
    ['/local/naip-summer-20261212.pmtiles?v=2#f', '/local/naip-summer-20261212-cells.json?v=2#f'],
    ['naip.pmtiles#x.pmtiles', 'naip-cells.json#x.pmtiles'],
  ])('%s → %s', (url, index) => {
    expect(naipIndexUrl(url)).toBe(index);
  });

  test.each([
    'https://x/naip.mbtiles',
    'https://x/naip.pmtiles.json',
    '.pmtiles',
    '',
    'https://x/a?b.pmtiles',
    // A path whose last segment is the bare suffix names no archive.
    'https://x/.pmtiles',
    'https://x/naip.pmtiles/',
  ])('refuses %j', (url) => {
    expect(() => naipIndexUrl(url)).toThrow(/not a summer aerial archive URL/);
    expect(() => naipArchiveName(url)).toThrow(/not a summer aerial archive URL/);
  });

  /**
   * The pilot's real published keys (B05 §7.4, `naip-pilot-20261126`, `champlain-nhma-me-ny`):
   * what the web derives from `VITE_NAIP_PMTILES_URL` set to the pilot's archive must be the key
   * the assembler published the index at, and the name the index carries.
   */
  test('derives the pilot’s published index and archive name from its archive URL', () => {
    const base = 'https://pub-0123456789abcdef.r2.dev';
    const archive = `${base}/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles`;
    expect(naipIndexUrl(archive)).toBe(
      `${base}/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126-cells.json`,
    );
    expect(naipArchiveName(archive)).toBe('naip-summer-20261126.pmtiles');
  });
});

describe('naipArchiveName', () => {
  test.each([
    ['https://x.r2.dev/dev/naip/naip-summer-20261212.pmtiles', 'naip-summer-20261212.pmtiles'],
    ['/local/naip-summer-20261212.pmtiles?v=2#f', 'naip-summer-20261212.pmtiles'],
    ['naip-summer-20261212.pmtiles', 'naip-summer-20261212.pmtiles'],
    ['dev/naip/pilot/p/naip-summer-20261201.pmtiles', 'naip-summer-20261201.pmtiles'],
  ])('%s → %s', (url, name) => {
    expect(naipArchiveName(url)).toBe(name);
  });

  test('is the name the index beside it is parsed against, for any archive URL', () => {
    fc.assert(
      fc.property(
        fc.webUrl({ withQueryParameters: true, withFragments: true }),
        fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,30}$/),
        (site, stem) => {
          const url = new URL(site);
          url.pathname = `${url.pathname.replace(/\/$/, '')}/${stem}.pmtiles`;
          const archive = url.toString();
          const name = naipArchiveName(archive);
          expect(name).toBe(`${stem}.pmtiles`);
          // The index sits beside it, named for the same stem, with the query left where it was.
          const beside = new URL(archive);
          beside.pathname = `${beside.pathname.slice(0, -'.pmtiles'.length)}-cells.json`;
          expect(naipIndexUrl(archive)).toBe(beside.toString());
          expect(parseNaipCellIndex({ ...EXAMPLE, archive: name }, name).archive).toBe(name);
        },
      ),
    );
  });
});

// ── The credit's range (§4.2) ────────────────────────────────────────────────────────────────────

const dayArb = fc
  .date({
    min: new Date('2011-01-01T00:00:00Z'),
    max: new Date('2026-12-31T00:00:00Z'),
    noInvalidDate: true,
  })
  .map((d) => d.toISOString().slice(0, 10));
const keyArb = fc
  .record({
    lat: fc.double({ min: 40.5, max: 47.4, noNaN: true }),
    lng: fc.double({ min: -79.7, max: -67, noNaN: true }),
  })
  .map(({ lat, lng }) => quarterQuadAt(lat, lng));
const indexArb: fc.Arbitrary<NaipCellIndex> = fc
  .array(
    fc.record({
      date: dayArb,
      gsd: fc.constantFrom(0.3, 0.6),
      state: fc.constantFrom(...NAIP_STATES),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .chain((flights) =>
    fc
      .dictionary(
        keyArb,
        fc.uniqueArray(fc.nat(flights.length - 1), { minLength: 1, maxLength: flights.length }),
        { maxKeys: 12 },
      )
      .map((cells) => ({ version: NAIP_CELL_INDEX_VERSION, archive: ARCHIVE, flights, cells })),
  );

describe('naipCreditRange', () => {
  test('is null exactly when no key is indexed; otherwise it holds every flight and attains both ends', () => {
    fc.assert(
      fc.property(
        indexArb,
        fc.array(keyArb, { maxLength: 10 }),
        fc.boolean(),
        (index, extra, withIndexed) => {
          const keys = withIndexed ? [...extra, ...Object.keys(index.cells).slice(0, 3)] : extra;
          const range = naipCreditRange(index, keys);
          const dates = keys.flatMap((k) =>
            Object.hasOwn(index.cells, k)
              ? (index.cells[k] as number[]).map((i) => index.flights[i]?.date as string)
              : [],
          );
          if (dates.length === 0) {
            expect(range).toBeNull();
            return;
          }
          expect(range).not.toBeNull();
          const { from, to } = range as { from: string; to: string };
          for (const d of dates) {
            expect(d >= from && d <= to).toBe(true);
          }
          expect(dates).toContain(from);
          expect(dates).toContain(to);
        },
      ),
    );
  });

  test("dates every cell under the view, not the first one's flight", () => {
    const index = parseNaipCellIndex(EXAMPLE, ARCHIVE);
    expect(naipCreditRange(index, ['4407339ne', '4407336nw'])).toEqual({
      from: '2022-07-07',
      to: '2023-06-21',
    });
    expect(naipCreditRange(index, ['4407339ne'])).toEqual({ from: '2023-06-21', to: '2023-06-21' });
    expect(naipCreditRange(index, new Set(['4407336nw', 'nope']))).toEqual({
      from: '2022-07-07',
      to: '2023-06-21',
    });
    expect(naipCreditRange(index, [])).toBeNull();
    // An inherited name is not a cell.
    expect(naipCreditRange(index, ['constructor', 'toString'])).toBeNull();
  });
});

describe('formatNaipCreditRange', () => {
  test.each([
    [{ from: '2023-06-21', to: '2023-06-21' }, 'Jun 2023'],
    [{ from: '2023-06-01', to: '2023-06-30' }, 'Jun 2023'],
    [{ from: '2021-06-14', to: '2023-08-02' }, 'Jun 2021 – Aug 2023'],
    [{ from: '2023-10-02', to: '2023-10-02' }, 'Oct 2023'],
    [{ from: '2023-01-31', to: '2023-12-01' }, 'Jan 2023 – Dec 2023'],
  ])('%j reads %j', (range, words) => {
    expect(formatNaipCreditRange(range)).toBe(words);
  });

  test.each([
    [{ from: '2023-08-01', to: '2023-06-01' }, /runs forward/],
    [{ from: '2023-13-01', to: '2023-13-01' }, /not a YYYY-MM-DD day/],
    [{ from: '2023', to: '2023-06-01' }, /not a YYYY-MM-DD day/],
  ])('refuses %j', (range, message) => {
    expect(() => formatNaipCreditRange(range)).toThrow(message);
  });
});

describe('isCalendarDay', () => {
  test.each([
    ['2024-02-29', true],
    ['2023-02-29', false],
    ['2023-00-10', false],
    ['2023-6-1', false],
    ['20230601', false],
  ])('%s: %s', (day, ok) => {
    expect(isCalendarDay(day)).toBe(ok);
  });
});

// ── The hashes ───────────────────────────────────────────────────────────────────────────────────

describe('sha256Hex', () => {
  test.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
  ])('the FIPS 180-4 vector %j', (text, hex) => {
    expect(sha256Hex(text)).toBe(hex);
  });

  test("agrees with node's, across block boundaries and multi-byte text (a property)", () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (text) => {
        expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
      }),
    );
  });
});

describe('naipFramesToCut', () => {
  test('the pick alone, unless it is partial or the cell is on a state line', () => {
    const c = { pick: 'p', stack: ['a', 'b'], partial: false, states: ['VT'] };
    expect(naipFramesToCut(c)).toEqual(['p']);
    expect(naipFramesToCut({ ...c, partial: true })).toEqual(['p', 'a', 'b']);
    expect(naipFramesToCut({ ...c, states: ['NY', 'VT'] })).toEqual(['p', 'a', 'b']);
    expect(naipFramesToCut({ ...c, stack: [], partial: true })).toEqual(['p']);
  });
});

describe('naipWorkTileInputHash', () => {
  const cell = (
    key: string,
    pick: string,
    stack: string[] = [],
    partial = false,
    states: string[] = ['VT'],
  ) => ({ key, pick, stack, partial, states });
  const cells = [cell('4407236se', 'a', ['b', 'c']), cell('4407236sw', 'd', [], true)];
  const base = naipWorkTileInputHash('11/610/742', cells, 1);

  test("is a hex SHA-256 that doesn't depend on the cells' order", () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(naipWorkTileInputHash('11/610/742', [...cells].reverse(), 1)).toBe(base);
  });

  test('changes with anything that decides the pixels', () => {
    const variants = [
      naipWorkTileInputHash('11/610/743', cells, 1),
      naipWorkTileInputHash('11/610/742', cells, 2),
      naipWorkTileInputHash(
        '11/610/742',
        [cell('4407236se', 'b', ['a', 'c']), cells[1] as never],
        1,
      ),
      naipWorkTileInputHash(
        '11/610/742',
        [cell('4407236se', 'a', ['c', 'b']), cells[1] as never],
        1,
      ),
      naipWorkTileInputHash('11/610/742', [cell('4407236se', 'a', ['b']), cells[1] as never], 1),
      naipWorkTileInputHash(
        '11/610/742',
        [cells[0] as never, cell('4407236sw', 'd', [], false)],
        1,
      ),
      naipWorkTileInputHash('11/610/742', [cells[0] as never], 1),
      // A cell that becomes a border cell has its fallbacks cut: other pixels, another hash.
      naipWorkTileInputHash(
        '11/610/742',
        [cell('4407236se', 'a', ['b', 'c'], false, ['NY', 'VT']), cells[1] as never],
        1,
      ),
    ];
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1);
  });

  test('covers every input of the frames the worker cuts (a property)', () => {
    // Two cells that differ in what the worker cuts never hash alike; a change that cuts the same
    // frames from the same pick, stack and partial (a border cell gaining a third state) keeps it.
    const ids = fc.constantFrom('a', 'b', 'c', 'd');
    const arb = fc.record({
      pick: ids,
      stack: fc.uniqueArray(ids, { maxLength: 3 }),
      partial: fc.boolean(),
      states: fc.subarray(['MA', 'NH', 'NY', 'VT'], { minLength: 1 }),
    });
    fc.assert(
      fc.property(arb, arb, (x, y) => {
        const hx = naipWorkTileInputHash('11/610/742', [{ key: '4407236se', ...x }], 1);
        const hy = naipWorkTileInputHash('11/610/742', [{ key: '4407236se', ...y }], 1);
        const cutX = JSON.stringify(naipFramesToCut(x));
        const cutY = JSON.stringify(naipFramesToCut(y));
        if (cutX !== cutY) return hx !== hy;
        const same =
          x.pick === y.pick &&
          x.partial === y.partial &&
          JSON.stringify(x.stack) === JSON.stringify(y.stack);
        return same === (hx === hy);
      }),
    );
  });

  test('refuses a work tile that lists a cell twice', () => {
    expect(() =>
      naipWorkTileInputHash('11/610/742', [cells[0] as never, cells[0] as never], 1),
    ).toThrow(/listed twice/);
  });

  test('names the tiling version it hashes', () => {
    // 2: the worker fills strips narrower than a counts' pixel (B05-1's review, 2026-11-27).
    expect(NAIP_TILING_VERSION).toBe(2);
  });
});

describe('naipFoliageStrikesHash', () => {
  const review = { reason: 'turned', reviewedBy: 'founder', reviewedOn: '2026-11-27' } as const;
  const day: NaipFoliageStrike = {
    flight: { state: 'ME', acquired: '2023-09-27' },
    keep: ['b', 'a'],
    ...review,
  };
  const one: NaipFoliageStrike = { itemId: 'x', ...review };

  test("hashes the list, not its order, nor the order of a day's keeps, nor a note", () => {
    expect(naipFoliageStrikesHash([day, one])).toBe(naipFoliageStrikesHash([one, day]));
    expect(naipFoliageStrikesHash([{ ...day, keep: ['a', 'b'] }])).toBe(
      naipFoliageStrikesHash([day]),
    );
    expect(naipFoliageStrikesHash([{ ...one, note: 'brown' }])).toBe(naipFoliageStrikesHash([one]));
    expect(naipFoliageStrikesHash([])).toBe(sha256Hex('[]'));
  });

  test('changes with any field that strikes differently, or with who reviewed it', () => {
    const hashes = [
      naipFoliageStrikesHash([day, one]),
      naipFoliageStrikesHash([day]),
      naipFoliageStrikesHash([{ ...day, keep: ['a'] }, one]),
      naipFoliageStrikesHash([{ ...day, flight: { state: 'NH', acquired: '2023-09-27' } }, one]),
      naipFoliageStrikesHash([{ ...day, flight: { state: 'ME', acquired: '2023-09-28' } }, one]),
      naipFoliageStrikesHash([day, { ...one, itemId: 'y' }]),
      naipFoliageStrikesHash([day, { ...one, reviewedBy: 'proposed' }]),
      naipFoliageStrikesHash([{ ...day, reviewedOn: '2026-11-28' }, one]),
      // A day that keeps the one frame is not the frame struck.
      naipFoliageStrikesHash([{ itemId: 'ME 2023-09-27', ...review }]),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe('naipCatalogHash', () => {
  const f = (itemId: string, acquired = '2023-09-27', gsd = 0.3) =>
    ({ itemId, acquired, gsd }) as NaipCandidate;
  test('hashes the frames, not their order; any id, day or gsd changes it', () => {
    expect(naipCatalogHash([f('a'), f('b')])).toBe(naipCatalogHash([f('b'), f('a')]));
    expect(naipCatalogHash([])).toBe(sha256Hex('[]'));
    const hashes = [
      naipCatalogHash([f('a'), f('b')]),
      naipCatalogHash([f('a'), f('c')]), // as many frames, one reprocessed under a new id
      naipCatalogHash([f('a'), f('b', '2023-09-28')]),
      naipCatalogHash([f('a'), f('b', '2023-09-27', 0.6)]),
      naipCatalogHash([f('a')]),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe('naipExclusionsHash', () => {
  const a: NaipExclusion = {
    itemId: 'a',
    reason: 'glare',
    reviewedBy: 'founder',
    reviewedOn: '2026-11-26',
  };
  const b: NaipExclusion = {
    itemId: 'b',
    reason: 'cloud',
    reviewedBy: 'builder',
    reviewedOn: '2026-11-26',
  };

  test('hashes the list, not its order', () => {
    expect(naipExclusionsHash([a, b])).toBe(naipExclusionsHash([b, a]));
    expect(naipExclusionsHash([])).toBe(sha256Hex('[]'));
    const twice = { ...a, reason: 'cloud' as const };
    expect(naipExclusionsHash([a, twice, b])).toBe(naipExclusionsHash([b, twice, a]));
  });

  test('changes with any field of any entry', () => {
    const hashes = [
      naipExclusionsHash([a, b]),
      naipExclusionsHash([a]),
      naipExclusionsHash([{ ...a, reason: 'cloud' }, b]),
      naipExclusionsHash([{ ...a, reviewedBy: 'builder' }, b]),
      naipExclusionsHash([{ ...a, reviewedOn: '2026-11-27' }, b]),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

// ── What a build is built from ──────────────────────────────────────────────────────────────────

describe('naipBuildInputsHash and naipBuildInputsDiff', () => {
  const frame = (acquired: string, gsd = 0.3) => ({
    acquired,
    gsd,
    year: 2025,
    state: 'VT' as const,
  });
  const base: NaipManifest = {
    version: 2,
    campaign: 'naip-20261212',
    pilot: null,
    createdAt: '2026-12-12T01:00:00.000Z',
    ruleVersion: 2,
    catalog: { walkedOn: '2026-12-11', items: 3, perState: { VT: 2, NY: 1 }, archivedAt: null },
    exclusionsHash: 'e'.repeat(64),
    foliageStrikesHash: 'f'.repeat(64),
    offSeasonCells: [{ key: '4407236sw', why: 'noLeafOn' }],
    basedOn: null,
    frames: { a: frame('2025-07-14'), b: frame('2023-08-02', 0.6), c: frame('2025-07-15') },
    cells: [
      {
        key: '4407236se',
        states: ['VT'],
        pick: 'a',
        step: 'leafOn',
        stack: ['b'],
        partial: false,
        cloudScore: 0.01,
        workTiles: ['11/610/742'],
      },
      {
        key: '4407236sw',
        states: ['VT'],
        pick: 'c',
        step: 'offSeason',
        stack: [],
        partial: true,
        cloudScore: null,
        workTiles: ['11/610/742'],
      },
    ],
    workTiles: [
      {
        key: '11/610/742',
        inputHash: 'a'.repeat(64),
        cells: ['4407236se', '4407236sw'],
        retile: true,
      },
    ],
  };
  const hash = naipBuildInputsHash(base);

  test('is the decision, not when it was written nor what the assembler adds', () => {
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    // The select stage re-run on the same walk: the same build.
    expect(naipBuildInputsHash({ ...base, createdAt: '2026-12-13T00:00:00.000Z' })).toBe(hash);
    // The manifest as the assembler publishes it: archive, index and counts added.
    const published: NaipManifest = {
      ...base,
      archive: { name: 'naip-summer-20261212.pmtiles', bytes: 1, sha256: '0'.repeat(64) },
      cellIndex: { name: 'naip-summer-20261212-cells.json', bytes: 1, sha256: '1'.repeat(64) },
      workTiles: base.workTiles.map((w) => ({ ...w, cellCounts: { '4407236se': { a: 9 } } })),
    };
    expect(naipBuildInputsHash(published)).toBe(hash);
    expect(naipBuildInputsDiff(base, published)).toEqual([]);
    // …and read back from JSON, a state's count listed in another order.
    const read = JSON.parse(JSON.stringify(published)) as NaipManifest;
    read.catalog.perState = { NY: 1, VT: 2 };
    expect(naipBuildInputsHash(read)).toBe(hash);
  });

  test('changes with every part of the decision, and the difference says which', () => {
    const variants: [Partial<NaipManifest>, string][] = [
      [{ version: 1 as never }, 'format: 2 → 1'],
      [{ campaign: 'naip-20261213' }, 'campaign: "naip-20261212" → "naip-20261213"'],
      [{ pilot: 'champlain' }, 'pilot: null → "champlain"'],
      [{ ruleVersion: 3 }, 'rule: 2 → 3'],
      [{ catalog: { ...base.catalog, walkedOn: '2026-12-12' } }, 'catalog: changed'],
      [
        { catalog: { ...base.catalog, archivedAt: 'naip/inventory/2026-12-11/' } },
        'catalog: changed',
      ],
      [{ exclusionsHash: '0'.repeat(64) }, 'exclusion list: changed'],
      [{ foliageStrikesHash: '0'.repeat(64) }, 'foliage strikes: changed'],
      [{ offSeasonCells: [{ key: '4407236sw', why: 'allTurned' }] }, 'off-season cells: changed'],
      [{ basedOn: { archive: 'x.pmtiles', manifest: 'x-manifest.json' } }, 'based on: changed'],
      [{ frames: { ...base.frames, b: frame('2023-08-03', 0.6) } }, 'frames: 1 changed (b)'],
      [{ frames: { ...base.frames, d: frame('2021-07-01') } }, 'frames: 1 added (d)'],
      [
        {
          cells: [
            { ...(base.cells[0] as NaipManifest['cells'][number]), pick: 'b', stack: ['a'] },
            base.cells[1] as never,
          ],
        },
        'cells: 1 changed (4407236se)',
      ],
      [{ cells: [base.cells[0] as never] }, 'cells: 1 removed (4407236sw)'],
      [
        { cells: base.cells.map((c) => ({ ...c, cloudScore: 0.5 })) },
        'cells: 2 changed (4407236se, 4407236sw)',
      ],
      [
        { workTiles: base.workTiles.map((w) => ({ ...w, inputHash: 'b'.repeat(64) })) },
        'work tiles: 1 changed (11/610/742)',
      ],
      [
        { workTiles: base.workTiles.map((w) => ({ ...w, retile: false })) },
        'work tiles: 1 changed (11/610/742)',
      ],
    ];
    const hashes = new Set([hash]);
    for (const [patch, said] of variants) {
      const next = { ...base, ...patch } as NaipManifest;
      hashes.add(naipBuildInputsHash(next));
      expect(naipBuildInputsDiff(base, next)).toEqual([said]);
    }
    expect(hashes.size).toBe(variants.length + 1);
  });

  test('names a few keys of a long difference, and every section that differs', () => {
    const many = Object.fromEntries('pqrstu'.split('').map((id) => [id, frame('2021-07-01')]));
    const next = { ...base, ruleVersion: 3, frames: { ...many, a: base.frames.a } } as NaipManifest;
    expect(naipBuildInputsDiff(base, next)).toEqual([
      'rule: 2 → 3',
      'frames: 6 added (p, q, r, …), 2 removed (b, c)',
    ]);
  });

  test('reads an older manifest (no foliage hash) as one that differs, and refuses a key twice', () => {
    const { foliageStrikesHash: _, ...older } = base;
    expect(naipBuildInputsDiff(base, older as NaipManifest)).toEqual([`foliage strikes: changed`]);
    const twice = { ...base, cells: [base.cells[0], base.cells[0]] } as NaipManifest;
    expect(() => naipBuildInputsHash(twice)).toThrow('lists cells 4407236se twice');
    expect(() => naipBuildInputsDiff(base, twice)).toThrow('twice');
  });

  test('the hash agrees exactly when the difference is empty (property)', () => {
    const mutations: ((m: NaipManifest) => NaipManifest)[] = [
      (m) => m,
      (m) => ({ ...m, createdAt: '2027-01-01T00:00:00.000Z' }),
      (m) => ({ ...m, ruleVersion: m.ruleVersion + 1 }),
      (m) => ({
        ...m,
        cells: m.cells.map((c, i) => (i === 0 ? { ...c, partial: !c.partial } : c)),
      }),
      (m) => ({ ...m, cells: [...m.cells].reverse() }),
      (m) => ({
        ...m,
        workTiles: m.workTiles.map((w) => ({ ...w, cells: [...w.cells].reverse() })),
      }),
      (m) => ({ ...m, frames: Object.fromEntries(Object.entries(m.frames).reverse()) }),
      (m) => ({ ...m, catalog: { ...m.catalog, items: m.catalog.items + 1 } }),
    ];
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: mutations.length - 1 }),
        fc.integer({ min: 0, max: mutations.length - 1 }),
        (i, j) => {
          const a = (mutations[i] as (m: NaipManifest) => NaipManifest)(base);
          const b = (mutations[j] as (m: NaipManifest) => NaipManifest)(base);
          const same = naipBuildInputsHash(a) === naipBuildInputsHash(b);
          return same === (naipBuildInputsDiff(a, b).length === 0);
        },
      ),
    );
  });
});

// ── The one command ─────────────────────────────────────────────────────────────────────────────

describe('aerialRebuildCommand', () => {
  test('the July offer’s line: the campaign and its flags, from the repo root', () => {
    expect(
      aerialRebuildCommand('naip-20270712', { fromCurrent: true, states: ['VT', 'NH', 'VT'] }),
    ).toBe(`${AERIAL_ENTRY_POINT} naip-20270712 --states NH,VT --from-current`);
  });

  test('every flag, in a fixed order; `all` is the default and left out', () => {
    expect(
      aerialRebuildCommand('naip-pilot-20261201', {
        stage: 'select',
        cells: '/tmp/pilot cells.txt',
        pilot: 'champlain-nhma-me-ny',
        dryRun: true,
      }),
    ).toBe(
      "scripts/aerial/run-aerial.sh naip-pilot-20261201 --stage select --cells '/tmp/pilot cells.txt' --pilot champlain-nhma-me-ny --dry-run",
    );
    expect(aerialRebuildCommand('naip-20270712', { stage: 'all', states: [] })).toBe(
      'scripts/aerial/run-aerial.sh naip-20270712',
    );
    expect(
      aerialRebuildCommand('naip-20270712', { stage: 'cleanup', old: "dev/naip/it's.pmtiles" }),
    ).toBe(
      `scripts/aerial/run-aerial.sh naip-20270712 --stage cleanup --old 'dev/naip/it'\\''s.pmtiles'`,
    );
    expect(
      aerialRebuildCommand('naip-20270712', {
        stage: 'cleanup',
        old: 'dev/naip/naip-summer-20261212.pmtiles',
        liveSince: '2027-07-20',
      }),
    ).toBe(
      'scripts/aerial/run-aerial.sh naip-20270712 --stage cleanup --old dev/naip/naip-summer-20261212.pmtiles --live-since 2027-07-20',
    );
    expect(aerialRebuildCommand('naip-20270712', { cells: '' })).toBe(
      "scripts/aerial/run-aerial.sh naip-20270712 --cells ''",
    );
  });

  test.each<[string, AerialRunOptions, RegExp]>([
    ['naip-2027071', {}, /is not naip-<YYYYMMDD>/],
    ['naip-20270712; rm -rf /', {}, /is not naip-<YYYYMMDD>/],
    ['naip-pilot-20270712', { pilot: 'Champlain NH' }, /lowercase words/],
    ['naip-20270712', { stage: 'deploy' as never }, /unknown stage/],
  ])('refuses %j %j', (campaign, options, message) => {
    expect(() => aerialRebuildCommand(campaign, options)).toThrow(message);
  });

  test('knows every stage', () => {
    for (const stage of AERIAL_STAGES)
      expect(() => aerialRebuildCommand('naip-20270712', { stage })).not.toThrow();
  });
});
