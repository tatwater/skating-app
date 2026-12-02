import {
  type MapOutline,
  type MapRow,
  type OutlineLod,
  type OutlineLookup,
  outlineKey,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NO_OUTLINES, useSkaterMapStore } from '@/stores/skaterMapStore';

import { convexReact, fakes, resetFakes } from '../testMocks';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { push: fakes.push, replace: nav.replace } }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: fakes.location }),
}));

import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';
import { ExplorePage } from './ExplorePage';
import { buildInViewModel, rowSilhouette } from './InViewList';
import { resetWaterBodyOpenSource, takeWaterBodyOpenSource } from './openSource';

const ACRE = 4046.8564224;
const now = BOARD_NOON;

const square = (lng: number, lat: number, d = 0.01): MapOutline => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

/** A map row, active, the way a tile serves it. */
const body = (id: string, name: string, acres: number, over: Partial<MapRow> = {}): MapRow => ({
  id,
  name,
  type: 'lakePond',
  standing: 'active',
  anchor: { lat: 43.605, lng: -72.095 },
  centroid: { lat: 43.6, lng: -72.1 },
  surfaceAreaSqM: acres * ACRE,
  bbox: { minLat: 43.6, minLng: -72.1, maxLat: 43.61, maxLng: -72.09 },
  stamp: 's1',
  coarseVertices: 5,
  fullVertices: 5,
  ...over,
});

/** A device's outline store, by `outlineKey`. */
function held(entries: [id: string, stamp: string, lod: OutlineLod, MapOutline][]): OutlineLookup {
  const store = new Map(entries.map(([id, stamp, lod, o]) => [outlineKey(id, stamp, lod), o]));
  return (id, stamp, lod) => store.get(outlineKey(id, stamp, lod));
}
/** Every row's coarse outline, held. */
const coarseOf = (rows: readonly MapRow[]) =>
  held(rows.map((r, i) => [r.id, r.stamp, 'coarse', square(-72.1 + i / 100, 43.6)]));

const BODIES = [
  body('smith', 'Smith Pond', 67),
  body('mascoma', 'Mascoma Lake', 1143, { type: 'reservoir', maxDepthM: 24 }),
  body('george', 'George Pond', 47, { standing: 'dormant' }),
  body('nameless', '', 30),
];

beforeAll(() => {
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
  Element.prototype.getAnimations ??= () => [];
});

beforeEach(() => {
  resetFakes();
  resetWaterBodyOpenSource();
  nav.replace = vi.fn();
  fakes.location = { pathname: '/', searchStr: '' };
  useSkaterMapStore.setState({
    viewportLakes: null,
    viewportOutlineOf: NO_OUTLINES,
    hoveredBodyId: null,
    specs: { view: null, flow: null },
  });
});
afterEach(() => useSkaterMapStore.setState({ viewportLakes: null }));

pinBoardClock();

describe('Explore, nothing chosen (1.1)', () => {
  it('holds the loading frame until the map answers, and declares the explore map', () => {
    render(<ExplorePage search={{}} />);
    expect(screen.getByRole('complementary', { name: 'Lakes in view' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(useSkaterMapStore.getState().specs.view?.id).toBe('explore');
  });

  it('lists the named lakes in view: favorites first, inactive gray, recent reports at the end', () => {
    fakes.queries.set('waterBodyFavorites:mapRowsForUser', [BODIES[0]]);
    fakes.queries.set('reports:recentCardsForBodies', [
      { waterBodyId: 'mascoma', skateEndTime: now - 60_000 },
      { waterBodyId: 'mascoma', skateEndTime: now - 120_000 },
    ]);
    act(() => useSkaterMapStore.getState().setViewportLakes(BODIES, coarseOf(BODIES)));
    render(<ExplorePage search={{}} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('3 lakes');
    const rows = screen.getAllByRole('link');
    // The first run in a row is its name.
    const names = rows.map((r) => r.querySelector('span.truncate')?.textContent);
    expect(names).toEqual(['Smith Pond', 'Mascoma Lake', 'George Pond']);
    expect(within(rows[0] as HTMLElement).getByLabelText('A favorite')).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('2 reports');
    expect(rows[1]).toHaveTextContent('Today');
    expect(rows[1]).toHaveTextContent('Reservoir · 1,143 acres · 79 ft max');
    expect(rows[2]).toHaveAttribute('data-inactive', '');
    expect(rows[2]).toHaveTextContent('Inactive');
    expect(rows[0]).toHaveTextContent('No recent reports');
    expect(fakes.calls.find((c) => c.name === 'reports:recentCardsForBodies')?.args).toEqual({
      waterBodyIds: ['smith', 'mascoma', 'george'],
    });
  });

  it('opens a lake from the list, marked as the list', () => {
    act(() => useSkaterMapStore.getState().setViewportLakes(BODIES));
    render(<ExplorePage search={{}} />);
    const mascoma = screen.getByRole('link', { name: /Mascoma Lake/ });
    fireEvent.mouseEnter(mascoma);
    expect(useSkaterMapStore.getState().hoveredBodyId).toBe('mascoma');
    fireEvent.mouseLeave(mascoma);
    expect(useSkaterMapStore.getState().hoveredBodyId).toBeNull();
    fireEvent.focus(mascoma);
    expect(useSkaterMapStore.getState().hoveredBodyId).toBe('mascoma');
    fireEvent.blur(mascoma);
    fireEvent.click(mascoma, { metaKey: true });
    expect(fakes.push).not.toHaveBeenCalled();
    fireEvent.click(mascoma);
    expect(fakes.push).toHaveBeenCalledWith('/water/mascoma');
    expect(takeWaterBodyOpenSource('/water/mascoma', { entryPath: null })).toBe('list');
  });

  it('says what to do when nothing listed is in view', () => {
    act(() => useSkaterMapStore.getState().setViewportLakes([body('x', '', 3)]));
    render(<ExplorePage search={{}} />);
    expect(screen.getByText(/No listed lakes in view/)).toBeInTheDocument();
  });

  it('opens request-a-lake over the sidebar, and Esc drops it', () => {
    fakes.location = { pathname: '/', searchStr: '?act=request' };
    render(<ExplorePage search={{ act: 'request' }} />);
    expect(screen.getByRole('region', { name: 'Request a lake' })).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(nav.replace).toHaveBeenCalledWith('/');
  });
});

describe('the In view model', () => {
  it('says how many more are past the cap, and keeps the slot of a silhouette not held yet', () => {
    const many = Array.from({ length: 52 }, (_, i) => body(`b${i}`, `Pond ${i}`, 100 - i));
    // Every coarse outline held but the first's: its row keeps an empty slot, nothing shifts.
    const outlineOf = held(many.slice(1).map((r) => [r.id, r.stamp, 'coarse', square(-72, 43)]));
    const model = buildInViewModel(many, new Set(), [], now, outlineOf);
    expect(model.rows).toHaveLength(50);
    expect(model.hiddenCount).toBe(2);
    expect(model.rows?.[0]?.silhouette).toBeNull();
    expect(model.rows?.[1]?.silhouette?.rings.length).toBe(1);
    // An outline is simplified once: the map keeps a held outline's identity, so the cache holds.
    expect(buildInViewModel(many, new Set(), [], now, outlineOf).rows?.[1]?.silhouette).toBe(
      model.rows?.[1]?.silhouette,
    );
  });

  it('draws the silhouette from the coarse outline, the full one only while the coarse isn’t held', () => {
    const row = body('a', 'A', 5);
    const coarse = square(-72, 43, 0.01);
    const full = square(-72, 43, 0.03);
    const both = held([
      ['a', 's1', 'coarse', coarse],
      ['a', 's1', 'full', full],
    ]);
    const span = (s: ReturnType<typeof rowSilhouette>) => (s ? s.bbox.maxLng - s.bbox.minLng : 0);
    expect(span(rowSilhouette(row, both))).toBeCloseTo(0.01);
    expect(span(rowSilhouette(row, held([['a', 's1', 'full', full]])))).toBeCloseTo(0.03);
    expect(rowSilhouette(row, held([]))).toBeNull();
    // Another stamp's outline is another shoreline: not drawn.
    expect(rowSilhouette(body('a', 'A', 5, { stamp: 's2' }), both)).toBeNull();
  });

  it('orders favorites first, no public access last, then area, name and id; unnamed counted, never listed', () => {
    const rows = [
      body('shut', 'Shut Pond', 900, { access: 'none', standing: 'dormant' }),
      body('removed', 'Gone Lake', 500, { standing: 'removed' }),
      body('dormant', 'Quiet Pond', 400, { standing: 'dormant' }),
      body('fav', 'Mill Pond', 1),
      body('big', 'Big Lake', 600),
      body('twin-b', 'Twin', 10),
      body('twin-a', 'Twin', 10),
      body('unnamed', '', 10_000),
    ];
    const model = buildInViewModel(rows, new Set(['fav']), [], now, NO_OUTLINES);
    expect(model.rows?.map((r) => [r.id, r.favorite, r.inactive])).toEqual([
      ['fav', true, false],
      ['big', false, false],
      ['removed', false, true],
      ['dormant', false, true],
      ['twin-a', false, false],
      ['twin-b', false, false],
      ['shut', false, true],
    ]);
    expect(model.rows?.find((r) => r.id === 'removed')?.trailing).toEqual({
      kind: 'note',
      text: 'Inactive',
    });
  });

  it('renders the overflow line', () => {
    const many = Array.from({ length: 51 }, (_, i) => body(`b${i}`, `Pond ${i}`, 100 - i));
    act(() => useSkaterMapStore.getState().setViewportLakes(many));
    render(<ExplorePage search={{}} />);
    expect(screen.getByText('1 more in view — zoom in to list them.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('51 lakes');
  });

  it('draws a silhouette once the map holds its outline, from the map’s own lookup', () => {
    const rows = [body('a', 'A Pond', 5)];
    act(() => useSkaterMapStore.getState().setViewportLakes(rows));
    const { container } = render(<ExplorePage search={{}} />);
    expect(container.querySelector('[data-slot="lake-silhouette"]')).toBeNull();
    act(() => useSkaterMapStore.getState().setViewportLakes(rows, coarseOf(rows)));
    expect(container.querySelector('[data-slot="lake-silhouette"]')).not.toBeNull();
  });

  it('is the loading frame while the map hasn’t answered', () => {
    expect(buildInViewModel(null, new Set(), [], now, NO_OUTLINES)).toEqual({
      rows: null,
      hiddenCount: 0,
    });
  });

  it('draws a gap for an outline with nothing to draw', () => {
    const empty: MapOutline = { type: 'Polygon', coordinates: [] };
    expect(rowSilhouette(body('a', 'A', 5), held([['a', 's1', 'coarse', empty]]))).toBeNull();
  });
});
