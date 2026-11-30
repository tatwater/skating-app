import { describe, expect, it } from 'vitest';

import { CONTOUR_LAYER_ID } from '@/lib/contourMap';
import {
  AERIAL_PAINT,
  type AerialLoad,
  aerialCreditLine,
  aerialLoadView,
  aerialStateWords,
  consoleAerialAnchor,
} from './consoleAerial';
import { contourAnchor, glLayerIds, rasterAnchor } from './glLayers';
import { SUMMER_AERIAL_LAYER } from './summerAerial';

describe('where the summer aerial goes', () => {
  const ours = glLayerIds();

  it('at the console’s raster band: over the fills, under the fields and every line', () => {
    const order = ['water', 'roads_minor', ...ours];
    const anchor = consoleAerialAnchor(order) as string;
    const at = order.indexOf(anchor);
    expect(order.slice(0, at)).toEqual(
      expect.arrayContaining(['body-console-fill-body', 'body-console-fill-footprint']),
    );
    expect(anchor).toBe('body-console-field-dots');
    expect(order.slice(at)).toContain('body-console-outline-body');
  });

  it('under a winter pass already up (the newer, more specific picture)', () => {
    const order = [
      'water',
      ...ours.slice(0, 2),
      'freeze-up-frame-raster-companion-0',
      'freeze-up-frame-raster-0',
      ...ours.slice(2),
    ];
    expect(consoleAerialAnchor(order)).toBe('freeze-up-frame-raster-companion-0');
  });

  it('nowhere of its own before the console’s layers are in', () => {
    expect(consoleAerialAnchor(['water', 'roads_minor'])).toBeUndefined();
  });

  /** A layer inserted as MapLibre's `addLayer(spec, before)` inserts it (at the end without one). */
  const insert = (order: readonly string[], id: string, before: string | undefined) => {
    const at = before === undefined ? -1 : order.indexOf(before);
    return at < 0 ? [...order, id] : [...order.slice(0, at), id, ...order.slice(at)];
  };
  const addAerial = (order: readonly string[]) =>
    insert(order, SUMMER_AERIAL_LAYER, consoleAerialAnchor(order));
  const addContours = (order: readonly string[]) =>
    insert(order, CONTOUR_LAYER_ID, contourAnchor(order));
  const addPass = (order: readonly string[]) =>
    insert(order, 'freeze-up-frame-raster-0', rasterAnchor(order));

  it.each([
    ['the aerial, then Bathy', [addAerial, addContours]],
    ['Bathy, then the aerial', [addContours, addAerial]],
    ['a winter pass, the aerial, then Bathy', [addPass, addAerial, addContours]],
    ['Bathy, a winter pass, then the aerial', [addContours, addPass, addAerial]],
    ['the aerial, Bathy, then a winter pass', [addAerial, addContours, addPass]],
    ['Bathy, the aerial, then a winter pass', [addContours, addAerial, addPass]],
  ] as const)(
    'under the Bathy lines and every field and line, whichever came first: %s',
    (_order, adds) => {
      const order = adds.reduce<readonly string[]>((o, add) => add(o), ['water', ...ours]);
      const at = (id: string) => order.indexOf(id);
      expect(at(SUMMER_AERIAL_LAYER)).toBeGreaterThan(at('body-console-fill-body'));
      expect(at(SUMMER_AERIAL_LAYER)).toBeLessThan(at(CONTOUR_LAYER_ID));
      expect(at(CONTOUR_LAYER_ID)).toBeLessThan(at('body-console-field-dots'));
      expect(at(CONTOUR_LAYER_ID)).toBeLessThan(at('body-console-outline-body'));
      // A winter pass is the newer picture: the summer photograph lies under it, and both under the lines.
      if (order.includes('freeze-up-frame-raster-0')) {
        expect(at(SUMMER_AERIAL_LAYER)).toBeLessThan(at('freeze-up-frame-raster-0'));
        expect(at('freeze-up-frame-raster-0')).toBeLessThan(at(CONTOUR_LAYER_ID));
      }
    },
  );
});

describe('the photograph’s paint', () => {
  it('keeps it in full color', () => {
    expect(AERIAL_PAINT['raster-saturation']).toBe(0);
  });

  it('dims it lightly, under light inks: the top off its brightest, its shadows left dark', () => {
    const top = AERIAL_PAINT['raster-brightness-max'] as number;
    // A short step — a quarter of the gray paint's 0.42 — never untouched, never gray.
    expect(top).toBeGreaterThanOrEqual(0.8);
    expect(top).toBeLessThan(1);
    // The inks over it are light in both themes: lifting its shadows would gray the ground under
    // them, so its darkest stays where it was.
    expect(AERIAL_PAINT['raster-brightness-min']).toBeUndefined();
  });
});

describe('the credit as one line, in each state', () => {
  const month = 'NAIP Jun 2023';
  const range = 'NAIP Jul 2024 – Aug 2025';

  it.each<[string | null, AerialLoad, string]>([
    [month, 'loaded', month],
    [range, 'loaded', range],
    // The dates in while the first view's tiles land: the dates alone (the spinner went with them).
    [month, 'loading', month],
    // The dates not in yet: the program alone (the spinner says the rest).
    [null, 'loading', 'NAIP'],
    // A photograph on screen keeps its date.
    [month, 'partial', 'NAIP Jun 2023 · Part didn’t load'],
    [range, 'failed', 'NAIP Jul 2024 – Aug 2025 · Didn’t load'],
    // No dates, no photograph.
    [null, 'failed', 'NAIP · Didn’t load'],
    // Never a date where the view has none of the archive, and never a dateless NAIP.
    [null, 'zoomIn', 'NAIP · Zoom in'],
    [month, 'zoomIn', 'NAIP · Zoom in'],
    [null, 'none', 'NAIP · None in view'],
    [month, 'none', 'NAIP · None in view'],
  ])('%j, %s → %j', (credit, load, line) => {
    expect(aerialCreditLine(credit, load)).toBe(line);
  });

  it('adds words only where the photograph isn’t simply in', () => {
    expect(aerialStateWords('loaded')).toBeNull();
    expect(aerialStateWords('loading')).toBeNull();
    expect(aerialStateWords('failed')).toBe('Didn’t load');
    expect(aerialStateWords('partial')).toBe('Part didn’t load');
    expect(aerialStateWords('zoomIn')).toBe('Zoom in');
    expect(aerialStateWords('none')).toBe('None in view');
  });

  it('never says anything about the ice, or that the photograph is current', () => {
    for (const load of ['loading', 'loaded', 'failed', 'partial', 'zoomIn', 'none'] as const) {
      for (const credit of [null, month, range]) {
        expect(aerialCreditLine(credit, load)).not.toMatch(
          /ice|safe|skat|frozen|good to go|current|live|today|now/i,
        );
      }
    }
  });
});

describe('where the photograph stands, as the credit offers it', () => {
  it('offers Try again only where it can help, and holds it while a retry is answered', () => {
    const retry = () => {};
    expect(aerialLoadView('loaded', retry, false)).toEqual({ load: 'loaded' });
    expect(aerialLoadView('loading', retry, false)).toEqual({ load: 'loading' });
    expect(aerialLoadView('zoomIn', retry, false)).toEqual({ load: 'zoomIn' });
    expect(aerialLoadView('none', retry, true)).toEqual({ load: 'none' });
    expect(aerialLoadView('failed', retry, false)).toEqual({
      load: 'failed',
      onRetry: retry,
      pending: false,
    });
    expect(aerialLoadView('partial', retry, true)).toEqual({
      load: 'partial',
      onRetry: retry,
      pending: true,
    });
    // Pressed: the credit says loading again, the button holds as Trying again…
    expect(aerialLoadView('loading', retry, true)).toEqual({
      load: 'loading',
      onRetry: retry,
      pending: true,
    });
    // Answered: in, and the button goes even if the flag were left up.
    expect(aerialLoadView('loaded', retry, true)).toEqual({ load: 'loaded' });
  });
});
