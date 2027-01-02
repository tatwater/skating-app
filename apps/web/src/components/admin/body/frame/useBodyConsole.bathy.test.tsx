import { api } from '@skating/convex/api';
import { renderHook } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The frame's scene offers the Bathy layer from what the console already reads — the extras'
 * `hasBathymetry` — and the deployment's contour archive: the item while both say yes, the rack's
 * note otherwise. Mocked at the Convex hook boundary, as the route's own test is.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  archive: 'https://tiles.example/dev/bathymetry.pmtiles',
}));

vi.mock('convex/react', async () => {
  const { getFunctionName: name } = await import('convex/server');
  const answer = (ref: Parameters<typeof name>[0]) => mocks.results.get(name(ref));
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) =>
      args === 'skip' ? undefined : answer(ref),
    useQueries: (queries: Record<string, { query: never }>) =>
      Object.fromEntries(Object.entries(queries).map(([k, q]) => [k, answer(q.query)])),
    useMutation: () => vi.fn(),
  };
});
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: () => true, isLoading: false }) }));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) =>
        key === 'bathymetryPmtilesUrl' ? mocks.archive : Reflect.get(target, key),
    }),
  };
});

const { resetConsoleReads } = await import('@/components/admin/reads/consoleReads');
const { MASCOMA_EXTRAS, MASCOMA_ID, MASCOMA_RECORD } = await import('./bodyFixtures');
const { BATHY_WORDS } = await import('../map/bathyContours');
const { useBodyConsole } = await import('./useBodyConsole');
const { litId, spotsFrom } = await import('../tabs/access/accessModel');

const set = (ref: Parameters<typeof getFunctionName>[0], value: unknown) =>
  mocks.results.set(getFunctionName(ref), value);

function sceneOf() {
  const { result } = renderHook(() => useBodyConsole(MASCOMA_ID));
  const data = result.current;
  if (data.state !== 'ready') throw new Error(`not ready: ${data.state}`);
  return data.scene;
}

beforeEach(() => {
  resetConsoleReads();
  mocks.results.clear();
  mocks.archive = 'https://tiles.example/dev/bathymetry.pmtiles';
  set(api.waterBodies.get, { available: true, body: { ...MASCOMA_RECORD, externalId: 'way/42' } });
});

describe('the frame’s Bathy offer', () => {
  it('offers the body’s lines from the archive when the extras say it has contours', () => {
    set(api.bodyConsole.consoleExtras, { ...MASCOMA_EXTRAS, hasBathymetry: true });
    const scene = sceneOf();
    expect(scene.items.find((i) => i.kind === 'contours')).toMatchObject({
      layer: 'bathy',
      archive: mocks.archive,
      bodyKey: 'way/42',
    });
    expect(scene.notes).toEqual({});
  });

  it('says why not while the extras load, and when they say none', () => {
    expect(sceneOf().notes).toEqual({ bathy: BATHY_WORDS.checking });
    set(api.bodyConsole.consoleExtras, MASCOMA_EXTRAS);
    const scene = sceneOf();
    expect(scene.items.some((i) => i.kind === 'contours')).toBe(false);
    expect(scene.notes).toEqual({ bathy: BATHY_WORDS.none });
  });

  it('has no row at all without the archive', () => {
    mocks.archive = '';
    set(api.bodyConsole.consoleExtras, { ...MASCOMA_EXTRAS, hasBathymetry: true });
    const scene = sceneOf();
    expect(scene.items.some((i) => i.kind === 'contours')).toBe(false);
    expect(scene.notes).toEqual({ bathy: null });
  });
});

describe('the frame’s marks for the launches from reports', () => {
  it('are the ones the Access tab’s rows light', () => {
    const coord = { lat: 43.6, lng: -72.1 };
    set(api.putIns.listForBody, [
      { id: 'p1', coord, source: 'official' },
      { coord, source: 'derived', reportCount: 2 },
    ]);
    const [row] = spotsFrom({
      reported: [{ mark: 1, coord, reportCount: 2, covers: [] }],
      covering: [],
      hidden: [],
    }).reported;
    expect(sceneOf().items.map((i) => i.id)).toContain(litId.putIn(row?.id ?? ''));
  });
});

describe('the frame’s launches and lots', () => {
  it('calls one nobody named what skaters’ maps do, so its plate is never empty', () => {
    const at = { lat: 43.63, lng: -72.15 };
    set(api.putIns.listForBody, [
      { id: 'p1', coord: at, source: 'osm', called: 'South side launch' },
      {
        id: 'p2',
        coord: at,
        source: 'osm',
        name: 'Town Dock',
        called: 'Town Dock, by Main St lot',
      },
      { coord: at, source: 'derived' },
    ]);
    set(api.accessPoints.accessForBody, {
      putIns: [],
      parking: [{ id: 'l1', coord: at, called: 'South side parking' }],
    });
    const { items } = sceneOf();
    const names = (mark: 'putIn' | 'lot') =>
      items.flatMap((i) => (i.kind === 'point' && i.mark === mark ? [i.name] : []));
    expect(names('putIn')).toEqual(['South side launch', 'Town Dock, by Main St lot', undefined]);
    expect(names('lot')).toEqual(['South side parking']);
  });
});
