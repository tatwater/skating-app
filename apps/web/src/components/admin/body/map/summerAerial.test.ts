/**
 * The summer aerial's seams (B05-2): what is built now — the configuration (blank means no row and no
 * layer), the archive's names, the source's spec, the credit's line rule — and the shapes of what the
 * new layer fills, pinned so the builds on either side of the seam agree on them.
 */

import { formatNaipCreditRange, type NaipCellIndex } from '@skating/core';
import fc from 'fast-check';
import type * as maplibregl from 'maplibre-gl';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { SummerAerialLoad } from './summerAerial';

/** The env module, with the variable this test sets. */
const config = vi.hoisted(() => ({ naipPmtilesUrl: '' }));
vi.mock('@/lib/env', () => ({ env: config }));

const {
  addSummerAerial,
  CREDIT_FIT_SLACK_PX,
  creditOf,
  forgetNaipIndex,
  loadNaipIndex,
  measureTextIn,
  removeSummerAerial,
  SUMMER_AERIAL_ATTRIBUTION,
  SUMMER_AERIAL_LAYER,
  SUMMER_AERIAL_SOURCE,
  SUMMER_AERIAL_START,
  SUMMER_AERIAL_TILE_SIZE,
  summerAerialArchive,
  summerAerialAvailable,
  summerAerialCredit,
  summerAerialCreditLines,
  summerAerialSource,
  summerAerialStep,
  tilesUnder,
} = await import('./summerAerial');
type Seams = typeof import('./summerAerial');

/** The pilot's archive (B05 §7.4), on a stand-in public origin. */
const PILOT =
  'https://pub-0123456789abcdef.r2.dev/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles';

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

describe('summerAerialCreditLines — one line when it fits, a range wraps at its dash', () => {
  it.each([
    // 129 px is the rack's measured line (`SummerAerialCreditFit.stories`).
    ['NAIP Aug 2023', 129, ['NAIP Aug 2023']],
    ['NAIP Jun 2021 – Aug 2023', 129, ['NAIP Jun 2021 –', 'Aug 2023']],
    ['NAIP Jul 2024 – Aug 2025', 129, ['NAIP Jul 2024 –', 'Aug 2025']],
    // A rack wide enough for the range and its slack holds it on one line (option (b)).
    ['NAIP Jun 2021 – Aug 2023', 24 * 6 + CREDIT_FIT_SLACK_PX, ['NAIP Jun 2021 – Aug 2023']],
    // A month or a state that doesn't fit stays whole: never cut, never abbreviated.
    ['NAIP · None in view', 40, ['NAIP · None in view']],
  ])('%j in %i px', (credit, available, lines) => {
    expect(summerAerialCreditLines(credit, available, sixEach)).toEqual(lines);
  });

  it('keeps the slack: a line that fits by less than it still wraps, on every machine', () => {
    const range = 'NAIP Jun 2021 – Aug 2023';
    const exact = sixEach(range);
    expect(summerAerialCreditLines(range, exact + CREDIT_FIT_SLACK_PX - 1, sixEach)).toHaveLength(
      2,
    );
    expect(summerAerialCreditLines(range, exact + CREDIT_FIT_SLACK_PX, sixEach)).toHaveLength(1);
    expect(CREDIT_FIT_SLACK_PX).toBe(16);
  });

  it('never drops a character: the lines rejoin to the credit, whatever the range and width', () => {
    const day = fc
      .date({ min: new Date('2011-01-01'), max: new Date('2026-12-31'), noInvalidDate: true })
      .map((d) => d.toISOString().slice(0, 10));
    fc.assert(
      fc.property(day, day, fc.integer({ min: 0, max: 400 }), (a, b, available) => {
        const [from, to] = a <= b ? [a, b] : [b, a];
        const credit = `NAIP ${formatNaipCreditRange({ from, to })}`;
        const lines = summerAerialCreditLines(credit, available, sixEach);
        const oneMonth = from.slice(0, 7) === to.slice(0, 7);
        const fits = sixEach(credit) + CREDIT_FIT_SLACK_PX <= available;
        expect(lines).toHaveLength(oneMonth || fits ? 1 : 2);
        expect(lines.join(' ')).toBe(credit);
        if (lines.length === 2) expect(lines[0]?.endsWith(' –')).toBe(true);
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

describe('the contracts the new layer fills', () => {
  it('keeps the signatures both sides of the seam build against', () => {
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
  });

  it('says plainly what is not built yet, rather than drawing anything', async () => {
    const archive = summerAerialArchive(PILOT);
    if (archive === null) throw new Error('the pilot is configured');
    const index = {} as NaipCellIndex;
    const bounds = { minLat: 44, minLng: -73.5, maxLat: 45, maxLng: -73 };
    const map = {} as maplibregl.Map;
    await expect(loadNaipIndex(archive)).rejects.toThrow(/not built yet/);
    for (const call of [
      () => forgetNaipIndex(),
      () => summerAerialCredit({ from: '2023-08-01', to: '2023-08-02' }),
      () => creditOf(index, bounds, 12),
      () => tilesUnder(bounds, 12),
      () => addSummerAerial(map, archive, { beforeId: undefined, paint: {} }),
      () => removeSummerAerial(map),
      () => summerAerialStep(SUMMER_AERIAL_START, { type: 'start' }),
    ]) {
      expect(call).toThrow(/not built yet/);
    }
  });
});
