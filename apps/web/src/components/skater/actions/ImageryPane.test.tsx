import type { TimelineStop } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSkaterMapStore } from '@/stores/skaterMapStore';

import { convexReact, fakes, resetFakes } from '../testMocks';

const hooks = vi.hoisted(() => ({
  timeline: {
    timeline: null as null | { season: string; stops: unknown[] },
    loading: false,
    season: null as string | null,
    error: false,
    index: null as null | { season: string; frames: { band: string }[] },
  },
  frames: [] as Array<{ frame: unknown; slot?: string }>,
  seams: [] as unknown[],
  env: { imageryArchiveUrl: 'https://archive.example' },
  prefetch: vi.fn(async () => {}),
  /** The passes' own files, by granule. */
  manifests: {} as Record<string, unknown>,
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/env', () => ({ env: hooks.env }));
vi.mock('../../useFreezeUpTimeline', () => ({ useFreezeUpTimeline: () => hooks.timeline }));
vi.mock('../../useFreezeUpFrame', () => ({
  useFreezeUpFrame: (args: { frame: unknown; slot?: string }) => hooks.frames.push(args),
}));
vi.mock('../../useFreezeUpSeam', () => ({
  useFreezeUpSeam: (args: unknown) => hooks.seams.push(args),
}));
vi.mock('@skating/core', async (load) => ({
  ...(await load<typeof import('@skating/core')>()),
  prefetchFrames: hooks.prefetch,
  statsLookup: () => (granuleId: string) => hooks.manifests[granuleId],
}));

import { ImageryPane } from './ImageryPane';
import { captionOf, dayStep, tickAt } from './ImageryTimeline';

/** The viewer's zone, pinned: a pass's day is theirs, and CI runs this suite in three zones. */
const TZ = 'America/New_York';

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 16, 15, 30);
function stop(dayOffset: number, landable: boolean, band = 'visual'): TimelineStop {
  return {
    frame: {
      granuleId: `g${dayOffset}`,
      capturedAt: new Date(START + dayOffset * DAY).toISOString(),
      cloudCoverPct: landable ? 3 : 94,
      bodies: 1,
      band,
      key: `k${dayOffset}`,
      footprint: { type: 'Polygon', coordinates: [] },
    } as unknown as TimelineStop['frame'],
    landable,
    basis: 'inferred',
    ...(landable ? {} : { blockedBy: 'cloud' as const }),
  };
}
const STOPS = [stop(0, false), stop(1, true), stop(4, true), stop(9, false), stop(12, true)];

beforeEach(() => {
  resetFakes();
  Element.prototype.animate ??= (() => ({ cancel: () => {} })) as unknown as Element['animate'];
  hooks.env.imageryArchiveUrl = 'https://archive.example';
  hooks.timeline = {
    timeline: { season: 'winter-2026-27', stops: STOPS },
    loading: false,
    season: 'winter-2026-27',
    error: false,
    index: null,
  };
  hooks.frames = [];
  hooks.manifests = {};
  hooks.prefetch.mockClear();
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: { _id: 'mascoma', polygon: { type: 'Polygon', coordinates: [] } },
  });
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

function mount(props: Partial<Parameters<typeof ImageryPane>[0]> = {}) {
  const onSearch = vi.fn();
  const utils = render(
    <ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} {...props} />,
  );
  return { ...utils, onSearch };
}

describe('true color (3.14)', () => {
  it('opens on the latest usable pass, paints it, and stands the contours down', () => {
    const { unmount } = mount();
    const slider = screen.getByRole('slider', { name: 'Freeze-up timeline' });
    expect(slider).toHaveAttribute('aria-valuenow', '4');
    expect(
      screen.getByText(/Sentinel-2 true color — 3% cloud over the region/),
    ).toBeInTheDocument();
    expect(hooks.frames.at(-2)).toMatchObject({ frame: { key: 'k12' } });
    // Contours stand down: in the flow spec, and the map's imagery switch (in memory only).
    expect(useSkaterMapStore.getState().specs.flow).toMatchObject({ id: 'imagery' });
    expect(useSkaterMapStore.getState().specs.flow?.layers.depth).toBe(false);
    expect(useSkaterMapStore.getState().layers.imagery).toBe(true);
    expect(hooks.prefetch).toHaveBeenCalledWith(
      'https://archive.example',
      ['k0', 'k1', 'k4', 'k9', 'k12'],
      expect.anything(),
    );
    // Tall ticks for usable days, short for hidden ones.
    const ticks = [...document.querySelectorAll('[data-tick]')].map((t) =>
      t.getAttribute('data-tick'),
    );
    expect(ticks).toEqual(['short', 'tall', 'tall', 'short', 'tall']);
    expect(screen.getByText(/true color can’t tell them apart/)).toBeInTheDocument();
    expect(screen.getByText('Copernicus Sentinel data 2026–2027')).toBeInTheDocument();
    unmount();
    expect(useSkaterMapStore.getState().layers.imagery).toBe(false);
    expect(useSkaterMapStore.getState().specs.flow).toBeNull();
  });

  it('the URL’s day is the one shown', () => {
    mount({ frame: '2026-11-20' });
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '2');
  });

  it('the keys step between usable days and write the day to the URL', async () => {
    const user = userEvent.setup();
    const { onSearch } = mount({ frame: '2026-11-20' });
    screen.getByRole('slider').focus();
    await user.keyboard('{ArrowLeft}');
    expect(onSearch).toHaveBeenLastCalledWith({ frame: '2026-11-17' });
    await user.keyboard('{ArrowRight}');
    expect(onSearch).toHaveBeenLastCalledWith({ frame: '2026-11-28' });
    await user.keyboard('{Home}');
    expect(onSearch).toHaveBeenLastCalledWith({ frame: '2026-11-17' });
    await user.keyboard('{End}');
    expect(onSearch).toHaveBeenLastCalledWith({ frame: '2026-11-28' });
    onSearch.mockClear();
    await user.keyboard('{ArrowUp}a');
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('hovering a hidden day says why; a click on it lands on the nearest usable day', () => {
    const { onSearch } = mount();
    const slider = screen.getByRole('slider');
    slider.getBoundingClientRect = () => ({ left: 0 }) as DOMRect;
    fireEvent.pointerMove(slider, { clientX: 4 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Nov 16 · Too cloudy to show');
    fireEvent.click(slider, { clientX: 4 });
    expect(onSearch).toHaveBeenLastCalledWith({ frame: '2026-11-17' });
    fireEvent.pointerLeave(slider);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('radar (3.15)', () => {
  it('switching keeps the day, counts the band, and draws no short tick', () => {
    const { onSearch, rerender } = mount({ frame: '2026-11-20' });
    fireEvent.click(screen.getByRole('button', { name: 'Radar' }));
    expect(fakes.capture).toHaveBeenCalledWith('imagery_opened', { band: 'vh' });
    expect(onSearch).toHaveBeenLastCalledWith({ band: 'vh', frame: '2026-11-20' });
    hooks.timeline = {
      ...hooks.timeline,
      timeline: {
        season: 'winter-2026-27',
        stops: [stop(0, true, 'vh'), stop(3, false, 'vh'), stop(6, true, 'vh')],
      },
    };
    rerender(
      <ImageryPane
        waterBodyId="mascoma"
        timeZone={TZ}
        onSearch={onSearch}
        band="vh"
        frame="2026-11-20"
      />,
    );
    const ticks = [...document.querySelectorAll('[data-tick]')].map((t) =>
      t.getAttribute('data-tick'),
    );
    expect(ticks).toEqual(['tall', 'tall']);
    expect(screen.getByText('Smooth ice — or open water')).toBeInTheDocument();
    // Back to true color drops the band param; the chosen band again is a no-op.
    fireEvent.click(screen.getByRole('button', { name: 'Radar' }));
    fireEvent.click(screen.getByRole('button', { name: 'True color' }));
    expect(onSearch).toHaveBeenLastCalledWith({ band: null, frame: '2026-11-22' });
  });
});

describe('the infrared pictures', () => {
  const index = (...bands: string[]) => ({
    season: 'winter-2026-27',
    frames: bands.map((band) => ({ band })),
  });

  it.each([
    ['False color', 'fc', /Plants show red/],
    ['Shortwave', 'sw', /Snow shows turquoise/],
  ] as const)('%s is a button, keeps the day, and says what it can’t show', (name, band, hint) => {
    const { onSearch, rerender } = mount({ frame: '2026-11-20' });
    fireEvent.click(screen.getByRole('button', { name }));
    expect(fakes.capture).toHaveBeenCalledWith('imagery_opened', { band });
    expect(onSearch).toHaveBeenLastCalledWith({ band, frame: '2026-11-20' });
    rerender(<ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} band={band} />);
    expect(screen.getByText(hint)).toHaveTextContent(
      /^Open water and clear ice are both near black/,
    );
  });

  it('only the pictures this season published are offered', () => {
    hooks.timeline.index = index('visual', 'scl', 'vh');
    mount();
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['True color', 'Radar']);
  });

  it('⚠ a link to a picture the season lacks never says no satellite passed', () => {
    hooks.timeline.index = index('visual', 'vh');
    hooks.timeline.timeline = { season: 'winter-2025-26', stops: [] };
    mount({ band: 'fc' });
    expect(screen.getByText('This season has no false color pictures.')).toBeInTheDocument();
    expect(screen.queryByText(/No satellite passes/)).toBeNull();
    expect(screen.getByRole('button', { name: 'False color' })).toBeInTheDocument();
  });

  it('⚠ a lake whose passes lack the picture is never told no satellite passed', () => {
    hooks.timeline.index = index('visual', 'falsecolor', 'vh');
    hooks.timeline.timeline = { season: 'winter-2026-27', stops: [] };
    mount({ band: 'fc' });
    expect(screen.getByText('No false color pictures of this lake this season.')).toBeVisible();
    expect(screen.queryByText(/No satellite passes/)).toBeNull();
  });

  it('⚠ with nothing usable in the new band, the old band’s picture comes down', () => {
    const { rerender, onSearch } = mount();
    expect(hooks.frames.at(-2)).toMatchObject({ frame: { key: 'k12' } });
    hooks.timeline = { ...hooks.timeline, timeline: { season: 'winter-2026-27', stops: [] } };
    rerender(<ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} band="sw" />);
    expect(hooks.frames.at(-2)).toMatchObject({ frame: null });
  });

  it('a season with nothing published yet says no passes, as before', () => {
    hooks.timeline.index = index();
    hooks.timeline.timeline = { season: 'winter-2027-28', stops: [] };
    mount();
    expect(screen.getByText(/No satellite passes recorded/)).toBeInTheDocument();
  });
});

describe('the honest states', () => {
  it('no archive configured', () => {
    hooks.env.imageryArchiveUrl = '';
    mount();
    expect(screen.getByText('Imagery isn’t available here yet.')).toBeInTheDocument();
    expect(hooks.prefetch).not.toHaveBeenCalled();
  });

  it('an unreadable archive is about the archive, not the lake', () => {
    hooks.timeline = { ...hooks.timeline, error: true };
    mount();
    expect(screen.getByText(/Couldn’t read the imagery archive/)).toBeInTheDocument();
  });

  it('loading, then no passes at all', () => {
    hooks.timeline = { ...hooks.timeline, timeline: null, season: null };
    const { rerender, onSearch } = mount();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    hooks.timeline = { ...hooks.timeline, timeline: { season: 's', stops: [] }, loading: true };
    rerender(<ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} />);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    hooks.timeline = { ...hooks.timeline, loading: false };
    rerender(<ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} />);
    expect(
      screen.getByText('No satellite passes recorded over this lake this season.'),
    ).toBeInTheDocument();
  });

  it('every pass hidden: the track still draws, nothing is chosen', () => {
    hooks.timeline = {
      ...hooks.timeline,
      timeline: { season: 's', stops: [stop(0, false), stop(2, false)] },
    };
    const { onSearch } = mount();
    expect(screen.getByText('No usable picture this season.')).toBeInTheDocument();
    screen.getByRole('slider').focus();
    act(() => {
      fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    });
    expect(onSearch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('slider'), { clientX: 0 });
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('a delisted lake reads as no lake', () => {
    fakes.queries.set('waterBodies:get', { available: false });
    mount();
    expect(screen.getByRole('slider')).toBeInTheDocument();
  });
});

describe('the track’s geometry', () => {
  it('fits the days to the width, capped', () => {
    expect(dayStep(372, 1)).toBe(0);
    expect(dayStep(372, 62)).toBeCloseTo(6.0, 1);
    expect(dayStep(372, 5)).toBe(12);
    expect(tickAt([], 10, 6)).toBeNull();
  });

  it('captions without a caveat when nothing was in the way', () => {
    const clear = {
      ...stop(1, true),
      frame: { ...stop(1, true).frame, cloudCoverPct: null },
    } as TimelineStop;
    expect(captionOf(clear, TZ)).toEqual({ date: 'Nov 17, 2026', rest: 'Sentinel-2 true color' });
  });
});

describe('the snow index, for staff only (D751)', () => {
  const manifest = (ndsiMean: number | null, ndsiSnowPixels: number | undefined = 50) => ({
    granuleId: 'g12',
    bodies: [
      {
        waterBodyId: 'mascoma',
        coveragePct: 1,
        pixels: 200,
        ndsiMean,
        ndsiPixels: 200,
        ndsiSnowPixels,
      },
    ],
  });
  const card = () => screen.queryByRole('region', { name: 'Snow index (NDSI)' });
  const as = (role: string | null) =>
    fakes.queries.set('profiles:current', role === null ? null : { _id: 'p1', role });

  it.each(['moderator', 'admin'])('a %s sees the pass’s number, with what it can’t say', (role) => {
    as(role);
    hooks.manifests = { g12: manifest(-0.384) };
    mount();
    expect(card()).toHaveTextContent('−0.38');
    expect(card()).toHaveTextContent('25% of the lake reads as snow');
    expect(card()).toHaveTextContent('neither number says anything about ice');
    expect(card()).toHaveTextContent('cloud can throw it off');
  });

  it.each(['member', null])('⚠ a skater (%s) never does', (role) => {
    as(role);
    hooks.manifests = { g12: manifest(0.6) };
    mount();
    expect(screen.getByRole('slider')).toBeInTheDocument();
    expect(card()).toBeNull();
  });

  it('⚠ a pass cut before the fix shows no number', () => {
    as('admin');
    const old = manifest(0.99);
    hooks.manifests = {
      g12: { ...old, bodies: [{ ...old.bodies[0], ndsiSnowPixels: undefined }] },
    };
    mount();
    expect(card()).toHaveTextContent('before a mistake in the index was fixed');
    expect(card()).not.toHaveTextContent('0.99');
  });

  it('⚠ a pass over part of the lake never speaks for all of it', () => {
    as('admin');
    const part = manifest(0.6);
    hooks.manifests = { g12: { ...part, bodies: [{ ...part.bodies[0], coveragePct: 0.559 }] } };
    mount();
    expect(card()).toHaveTextContent(
      'This pass saw only 55% of the lake. 25% of that part reads as snow',
    );
    expect(card()).not.toHaveTextContent('25% of the lake');
  });

  it('⚠ open dark water isn’t called snow, however high its average', () => {
    as('admin');
    hooks.manifests = { g12: manifest(0.93, 0) };
    mount();
    expect(card()).toHaveTextContent('0.93');
    expect(card()).toHaveTextContent('0% of the lake reads as snow');
  });

  it('a share that’s whole in the file isn’t shown a point low', () => {
    as('admin');
    const part = manifest(0.6);
    hooks.manifests = { g12: { ...part, bodies: [{ ...part.bodies[0], coveragePct: 0.29 }] } };
    mount();
    expect(card()).toHaveTextContent('saw only 29% of the lake');
  });

  it('a sliver of the lake isn’t called 0% of it', () => {
    as('admin');
    const part = manifest(0.6);
    hooks.manifests = { g12: { ...part, bodies: [{ ...part.bodies[0], coveragePct: 0.004 }] } };
    mount();
    expect(card()).toHaveTextContent('This pass saw less than 1% of the lake');
  });

  it('a lake with no reading says so', () => {
    as('admin');
    hooks.manifests = { g12: manifest(null) };
    mount();
    expect(card()).toHaveTextContent('No reading of this lake from this pass.');
  });

  it('follows the pass chosen, waits for its file, and stays off radar', () => {
    as('admin');
    hooks.manifests = { g12: manifest(0.6), g4: manifest(-0.001) };
    const { rerender, onSearch } = mount();
    expect(card()).toHaveTextContent('0.60');
    const at = (props: object) =>
      rerender(<ImageryPane waterBodyId="mascoma" timeZone={TZ} onSearch={onSearch} {...props} />);
    at({ frame: '2026-11-20' });
    expect(card()).toHaveTextContent(/NDSI\).*0\.00/);
    expect(card()).not.toHaveTextContent('−0.00');
    at({ frame: '2026-11-17' });
    expect(card()).toBeNull();
    at({ band: 'vh' });
    expect(card()).toBeNull();
  });
});
