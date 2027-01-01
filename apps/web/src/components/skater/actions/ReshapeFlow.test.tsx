import {
  deriveShoreBand,
  HAZARD_OFF_WATER_WORDS,
  type HazardShape,
  type HazardType,
  type LatLng,
  RESHAPE_CLOSED_WORDS,
  RESHAPE_OVERTAKEN_WORDS,
  type Units,
} from '@skating/core';
import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useHazardDraftStore } from '@/stores/hazardDraftStore';

import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../kit/toast', async (load) => ({
  ...(await load<typeof import('../../kit/toast')>()),
  toast: toasts.toast,
}));

import { anythingSending } from '@/lib/sends';
import { UnitsProvider } from '@/lib/units';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';

import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { drawnPoints } from './hazardFlowModel';
import { type OpenOffer, ReshapeFlow } from './ReshapeFlow';
import { NOTHING_CHANGED, REDRAW_ONLY } from './reshapeModel';
import type { HazardFlowMapState } from './useHazardMap';

const RING = [
  [-72.16, 43.62],
  [-72.14, 43.62],
  [-72.14, 43.64],
  [-72.16, 43.64],
  [-72.16, 43.62],
];
const LINE: HazardShape = {
  geometryKind: 'line',
  geometry: {
    type: 'LineString',
    coordinates: [
      [-72.156, 43.63],
      [-72.15, 43.63],
      [-72.144, 43.63],
    ],
  },
  bufferMeters: 10,
};
const SPOT: HazardShape = {
  geometryKind: 'point_radius',
  geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
  radiusMeters: 15,
};
/** Two pieces of open water in one drawing, as a lake's own shore can leave it. */
const PIECES: HazardShape = {
  geometryKind: 'polygon',
  geometry: {
    type: 'MultiPolygon',
    coordinates: [0, 0.01].map((dx) => [
      [
        [-72.158 + dx, 43.63],
        [-72.154 + dx, 43.63],
        [-72.154 + dx, 43.633],
        [-72.158 + dx, 43.63],
      ],
    ]),
  },
  bufferMeters: 0,
};

beforeEach(() => {
  resetFakes();
  toasts.toast.mockClear();
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: {
      _id: 'mascoma',
      name: 'Mascoma Lake',
      polygon: { type: 'Polygon', coordinates: [RING] },
    },
  });
  fakes.queries.set('hazards:listForBody', []);
});

const offerOf = (over: Partial<OpenOffer> = {}): OpenOffer => ({
  open: true,
  until: Date.now() + 3_600_000,
  drawing: LINE,
  basedOn: null,
  crossings: [],
  ...over,
});

function mount({
  type = 'pressure_ridge',
  offer = offerOf(),
  units = 'us',
}: {
  type?: HazardType;
  offer?: OpenOffer;
  units?: Units;
} = {}) {
  let state: HazardFlowMapState | null = null;
  const onClose = vi.fn();
  const instrument = {
    onMapState: (next: HazardFlowMapState | null) => {
      state = next;
    },
  };
  const view = render(
    <UnitsProvider units={units}>
      <ReshapeFlow
        hazardId="h1"
        waterBodyId="mascoma"
        type={type}
        offer={offer}
        instrument={instrument}
        onClose={onClose}
      />
    </UnitsProvider>,
  );
  return {
    ...view,
    onClose,
    state: () => state,
    points: () => drawnPoints(state?.drawing?.draft as never),
    /** A point dragged from where it is and let go. */
    move: (index: number, lat: number, lng: number) => {
      const from = drawnPoints(state?.drawing?.draft as never)[index] as LatLng;
      act(() => state?.drawing?.edits.move({ role: 'point', index }, { lat, lng }, from));
    },
    tap: (lat: number, lng: number) => act(() => state?.onCapture({ lat, lng })),
    close: () => act(() => state?.onLeave()),
  };
}
const button = (name: string) => screen.getByRole('button', { name });
const save = () => fireEvent.click(button('Save'));
const reshape = (
  fn = vi.fn().mockResolvedValue({ changed: true, crossings: { moved: 0, removed: 0 } }),
) => {
  fakes.mutations.set('hazardReshape:reshape', fn);
  return fn;
};

describe('opened on a hazard that’s up', () => {
  it('has its drawing in hand, with the map not listening and nothing to save yet', () => {
    const { points, state } = mount();
    expect(points()).toHaveLength(3);
    expect(state()?.capturing).toBe(false);
    expect(screen.getByText('Pressure ridge')).toBeInTheDocument();
    expect(screen.getByText(/It keeps the day you saw it/)).toBeInTheDocument();
    expect(button('Save')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(`${NOTHING_CHANGED}.`)).toBeInTheDocument();
    // Nothing else a hazard is asked about: what it is, when, a note, a photo.
    expect(screen.queryByRole('button', { name: /Pick a different type/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it.each([
    ['us', 'About 0.6 miles long, through 3 points.', 'about 35 ft to either side of the line'],
    ['metric', 'About 950 m long, through 3 points.', 'about 10 m to either side of the line'],
  ] as const)('says how big it is in their units (%s)', (units, long, wide) => {
    mount({ units });
    expect(screen.getByText(long)).toBeInTheDocument();
    expect(screen.getByText(wide)).toBeInTheDocument();
  });

  it('never touches the hazard they had half drawn for a post of its own', () => {
    const before = useHazardDraftStore.getState();
    const { move } = mount();
    move(1, 43.632, -72.15);
    expect(useHazardDraftStore.getState()).toBe(before);
  });

  it('saves what was moved, against the drawing it opened, and says so', async () => {
    const send = reshape();
    const { move, onClose } = mount({ offer: offerOf({ basedOn: 7 }) });
    move(1, 43.632, -72.15);
    save();
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith({
      hazardId: 'h1',
      geometryKind: 'line',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-72.156, 43.63],
          [-72.15, 43.632],
          [-72.144, 43.63],
        ],
      },
      bufferMeters: 10,
      basedOn: 7,
      crossings: [],
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Your hazard is where you put it.',
    });
  });

  it('put back where it was, there’s nothing to save again', () => {
    const { move } = mount();
    move(1, 43.632, -72.15);
    expect(button('Save')).not.toHaveAttribute('aria-disabled');
    fireEvent.click(button('Undo'));
    expect(button('Save')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button('Save'));
    expect(fakes.mutations.get('hazardReshape:reshape')).not.toHaveBeenCalled();
  });

  it('a spot goes with its size, and off the lake is refused where it’s pressed', async () => {
    const send = reshape();
    const { tap, state } = mount({ type: 'thin_ice', offer: offerOf({ drawing: SPOT }) });
    fireEvent.click(button('Move on map'));
    expect(state()?.capturing).toBe(true);
    tap(43.7, -72.15);
    expect(toasts.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: HAZARD_OFF_WATER_WORDS }),
    );
    tap(43.631, -72.151);
    fireEvent.click(button('Bigger'));
    save();
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [-72.151, 43.631] },
    });
    expect(send.mock.calls[0]?.[0].radiusMeters).toBeGreaterThan(15);
    expect(send.mock.calls[0]?.[0]).not.toHaveProperty('crossesHazardId');
  });

  it('one in pieces is drawn again, and says why', () => {
    const { state } = mount({ type: 'open_water', offer: offerOf({ drawing: PIECES }) });
    expect(screen.getByText(REDRAW_ONLY)).toBeInTheDocument();
    fireEvent.click(button('A spot'));
    expect(state()?.capturing).toBe(true);
  });
});

describe('a stretch of shore', () => {
  const LAKE = { type: 'Polygon' as const, coordinates: [RING] };
  const [FROM, TO] = [
    { lat: 43.62, lng: -72.157 },
    { lat: 43.62, lng: -72.15 },
  ];
  /** As one is stored: an outline, and what it's grown by. */
  const stored = (halfWidthMeters: number, bufferMeters: number, [a, b] = [FROM, TO]) => {
    const result = deriveShoreBand(LAKE, a, b, { halfWidthMeters });
    const ring = (result.ok ? result.band.vertices : []).map(({ lat, lng }) => [lng, lat]);
    return {
      geometryKind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [[...ring, ring[0] as number[]]] },
      bufferMeters,
    } satisfies HazardShape;
  };
  const thin = (drawing: HazardShape) => ({
    type: 'thin_ice' as const,
    offer: offerOf({ drawing }),
  });
  const isChosen = (name: string) => button(name).getAttribute('aria-pressed') === 'true';

  it('opens as one: its two ends, how far out it goes, and nothing to save', () => {
    const { points } = mount(thin(stored(25, 0)));
    expect(isChosen('Along the shore')).toBe(true);
    expect(points()).toHaveLength(2);
    expect(screen.getByText('Following about 1,850 ft of shoreline.')).toBeInTheDocument();
    expect(screen.getByText('about 80 ft out from the shoreline')).toBeInTheDocument();
    expect(screen.getByText('Drag either end to move it.')).toBeInTheDocument();
    expect(screen.queryByText(/corners/)).toBeNull();
    expect(screen.getByText(`${NOTHING_CHANGED}.`)).toBeInTheDocument();
  });

  it('saved, it opens as one again, and again', async () => {
    let drawing: HazardShape = stored(25, 0);
    for (const [press, words] of [
      ['Wider', 'about 130 ft out from the shoreline'],
      ['Wider', 'about 195 ft out from the shoreline'],
      ['Narrower', 'about 130 ft out from the shoreline'],
    ] as const) {
      const send = reshape();
      const { move, points, unmount } = mount(thin(drawing));
      const [, end] = points() as [LatLng, LatLng];
      move(1, end.lat, end.lng + 0.001);
      fireEvent.click(button(press));
      expect(screen.getByText(words)).toBeInTheDocument();
      save();
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      drawing = send.mock.calls[0]?.[0] as HazardShape;
      expect(drawing.bufferMeters).toBe(0);
      unmount();
    }
    const { points } = mount(thin(drawing));
    expect(isChosen('Along the shore')).toBe(true);
    const [start, end] = points() as [LatLng, LatLng];
    const [west, east] = start.lng < end.lng ? [start, end] : [end, start];
    expect(west.lng).toBeCloseTo(FROM.lng, 5);
    expect(east.lng).toBeCloseTo(TO.lng + 0.003, 5);
  });

  it.each([
    // Fifteen and ten more: what's on the map is what it says.
    [15, 25, 'about 80 ft out from the shoreline', false],
    // The furthest out a stretch could go, and ten more: past every step, so there's only in from here.
    [60, 70, 'about 230 ft out from the shoreline', true],
  ])(
    'one drawn past its own depth, as they once were, never comes in when it’s changed: %s m',
    async (half, out, words, widest) => {
      const send = reshape();
      const { points, move } = mount(thin(stored(half, 10)));
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(button('Wider').getAttribute('aria-disabled') === 'true').toBe(widest);
      expect(screen.getByText(`${NOTHING_CHANGED}.`)).toBeInTheDocument();
      const [, end] = points() as [LatLng, LatLng];
      move(1, end.lat, end.lng + 0.001);
      save();
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      expect(send.mock.calls[0]?.[0].bufferMeters).toBe(0);
      const lats = send.mock.calls[0]?.[0].geometry.coordinates[0].map(([, lat]: number[]) => lat);
      expect((Math.max(...lats) - 43.62) * 111_195).toBeCloseTo(out, 0);
    },
  );

  it('is told once the lake’s outline is here, and never over a change already begun', () => {
    const lake = fakes.queries.get('waterBodies:get');
    fakes.queries.set('waterBodies:get', undefined);
    const offer = thin(stored(25, 0));
    const flow = () => (
      <ReshapeFlow
        hazardId="h1"
        waterBodyId="mascoma"
        type="thin_ice"
        offer={offer.offer}
        instrument={instrument}
        onClose={vi.fn()}
      />
    );
    const instrument = { onMapState: vi.fn() };
    const waiting = render(flow());
    expect(isChosen('An area')).toBe(true);
    fakes.queries.set('waterBodies:get', lake);
    waiting.rerender(flow());
    expect(isChosen('Along the shore')).toBe(true);
    waiting.unmount();

    fakes.queries.set('waterBodies:get', undefined);
    const begun = render(flow());
    fireEvent.click(button('A spot'));
    fakes.queries.set('waterBodies:get', lake);
    begun.rerender(flow());
    expect(isChosen('A spot')).toBe(true);
  });

  it('a kind that isn’t drawn along the shore has an area of that shape', () => {
    mount({ type: 'shell_area', offer: offerOf({ drawing: stored(25, 0) }) });
    expect(isChosen('An area')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Along the shore' })).toBeNull();
  });
});

describe('the crossings its author marked on it', () => {
  it('are said to go along, or to come off, before it’s saved', async () => {
    reshape(vi.fn().mockResolvedValue({ changed: true, crossings: { moved: 1, removed: 0 } }));
    const { move } = mount({
      offer: offerOf({ crossings: [{ lat: 43.63, lng: -72.144, radiusMeters: 8 }] }),
    });
    expect(screen.queryByText(/crossing you marked on it/)).toBeNull();
    move(1, 43.6302, -72.15);
    expect(screen.getByText(/The crossing you marked on it goes along/)).toBeInTheDocument();
    move(2, 43.638, -72.15);
    const off = screen.getByText(/is too far from it now, and comes off the map/);
    // Beside Save, which is all of the form a phone may be showing.
    expect(off.closest('[data-slot="hazard-flow-foot"]')).toContainElement(button('Save'));
    save();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Your hazard is where you put it. The crossing on it went along.',
      }),
    );
  });

  it('one put on the ridge right where it stands has that to save', async () => {
    const send = vi.fn().mockResolvedValue({ changed: true, crossings: { moved: 0, removed: 0 } });
    fakes.mutations.set('hazardReshape:reshape', send);
    fakes.queries.set('hazards:listForBody', [
      { _id: 'h_ridge', status: 'active', type: 'pressure_ridge', ...LINE },
    ]);
    const { state } = mount({ type: 'ridge_crossing', offer: offerOf({ drawing: SPOT }) });
    const save = () => screen.getByRole('button', { name: 'Save' });
    // Only looked at, there's nothing to save.
    expect(screen.getByText(`${NOTHING_CHANGED}.`)).toBeInTheDocument();
    for (const lat of [43.631, 43.63]) {
      fireEvent.click(screen.getByRole('button', { name: 'Move on map' }));
      act(() => state()?.onCapture({ lat, lng: -72.15 }, 5));
    }
    fireEvent.click(save());
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      geometry: SPOT.geometry,
      crossesHazardId: 'h_ridge',
    });
  });

  it('a crossing moved on to a ridge says which one it’s on now', async () => {
    const send = reshape();
    fakes.queries.set('hazards:listForBody', [
      { _id: 'h_ridge', status: 'active', type: 'pressure_ridge', ...LINE },
    ]);
    const { state } = mount({
      type: 'ridge_crossing',
      offer: offerOf({
        drawing: { ...SPOT, geometry: { type: 'Point', coordinates: [-72.15, 43.635] } },
      }),
    });
    fireEvent.click(button('Move on map'));
    act(() => state()?.onCapture({ lat: 43.6301, lng: -72.15 }, 30));
    save();
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]?.[0]).toMatchObject({ crossesHazardId: 'h_ridge' });
  });
});

describe('a save that doesn’t land', () => {
  const refuse = (error: unknown) => reshape(vi.fn().mockRejectedValue(error));

  it('refused for good: the server’s own words, and the sheet closes', async () => {
    refuse(new ConvexError({ code: 'reshape_closed', message: RESHAPE_CLOSED_WORDS.answered }));
    const { move, onClose } = mount();
    move(1, 43.632, -72.15);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
      title: RESHAPE_CLOSED_WORDS.answered,
      tone: 'bad',
    });
  });

  it('changed somewhere else since: said, and closed, so it opens on how it stands', async () => {
    refuse(new ConvexError({ code: 'reshape_overtaken', message: RESHAPE_OVERTAKEN_WORDS }));
    const { move, onClose } = mount();
    move(1, 43.632, -72.15);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(toasts.toast).toHaveBeenCalledWith({ title: RESHAPE_OVERTAKEN_WORDS, tone: 'bad' });
  });

  it('refused for this drawing, or never sent: it stays up with what they drew', async () => {
    refuse(new ConvexError('That’s too long to be one hazard.'));
    const { move, onClose } = mount();
    move(1, 43.632, -72.15);
    save();
    await waitFor(() => expect(toasts.toast).toHaveBeenCalledOnce());
    fakes.mutations.get('hazardReshape:reshape')?.mockRejectedValue(new Error('offline'));
    await waitFor(() => expect(button('Save')).not.toHaveAttribute('data-loading'));
    save();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenLastCalledWith({
        title: 'Not saved. Check your connection and try again.',
        tone: 'bad',
      }),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('left on its way: the sheet goes, and it’s still said when it lands', async () => {
    let land = (_: unknown) => {};
    reshape(vi.fn(() => new Promise((done) => (land = done))) as never);
    const { move, close, onClose } = mount();
    move(1, 43.632, -72.15);
    save();
    expect(anythingSending()).toBe(true);
    close();
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => land({ changed: true, crossings: { moved: 0, removed: 0 } }));
    expect(toasts.toast).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(anythingSending()).toBe(false);
  });

  const AREA: HazardShape = {
    geometryKind: 'polygon',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-72.156, 43.63],
          [-72.15, 43.633],
          [-72.144, 43.63],
          [-72.156, 43.63],
        ],
      ],
    },
    bufferMeters: 0,
  };
  it.each([
    ['a line', 'pressure_ridge', LINE],
    ['an area', 'open_water', AREA],
  ] as const)(
    '%s redrawn with no signal says what it’s waiting for, can be closed, and is sent once',
    async (_, type, drawing) => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      let land = (_: unknown) => {};
      const send = reshape(vi.fn(() => new Promise((done) => (land = done))) as never);
      const { move, onClose } = mount({ type, offer: offerOf({ drawing }) });
      move(1, 43.632, -72.15);
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      save();
      expect(await screen.findByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      fireEvent.click(button('Save'));
      expect(anythingSending()).toBe(true);
      fireEvent.click(button('Close'));
      expect(onClose).toHaveBeenCalledOnce();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await act(async () => land({ changed: true, crossings: { moved: 0, removed: 0 } }));
      expect(send).toHaveBeenCalledOnce();
      const sent = send.mock.calls[0]?.[0];
      expect(sent.geometryKind).toBe(drawing.geometryKind);
      expect(sent.geometry.coordinates.flat(type === 'open_water' ? 1 : 0)).toContainEqual([
        -72.15, 43.632,
      ]);
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Your hazard is where you put it.',
      });
      expect(anythingSending()).toBe(false);
      online.mockRestore();
    },
  );
});

describe('leaving', () => {
  it('with nothing changed just closes; with something, it asks', async () => {
    const { close, onClose, move } = mount();
    move(1, 43.632, -72.15);
    fireEvent.click(button('Cancel'));
    await screen.findByRole('alertdialog', { name: 'Leave it as it was?' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(button('Keep going'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(button('Undo'));
    close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaving it as it was sends nothing', async () => {
    const send = reshape();
    const { onClose, move } = mount();
    move(1, 43.632, -72.15);
    fireEvent.click(button('Cancel'));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave it as it was' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('Back puts the drawing down first, then asks, and only then leaves', async () => {
    window.history.pushState(null, '', '/latest');
    window.history.pushState(null, '', '/hazard/h1');
    const onClose = vi.fn();
    const states: (HazardFlowMapState | null)[] = [];
    const instrument = { onMapState: (next: HazardFlowMapState | null) => void states.push(next) };
    const offer = offerOf({ drawing: SPOT });
    const component = () => (
      <BackToCloseProvider overlays={false}>
        <ReshapeFlow
          hazardId="h1"
          waterBodyId="mascoma"
          type="thin_ice"
          offer={offer}
          instrument={instrument}
          onClose={onClose}
        />
      </BackToCloseProvider>
    );
    const history = createBrowserHistory();
    const router = createRouter({ routeTree: createRootRoute({ component }), history });
    render(<RouterProvider router={router as never} />);
    const held = () => (window.history.state as { overlayEntry?: boolean }).overlayEntry === true;
    const back = async () => {
      await waitFor(() => expect(held()).toBe(true));
      await act(async () => History.prototype.back.call(window.history));
    };
    fireEvent.click(await screen.findByRole('button', { name: 'Move on map' }));
    act(() => states.at(-1)?.onCapture({ lat: 43.631, lng: -72.151 }));
    fireEvent.click(button('Move on map'));
    await back();
    await waitFor(() => expect(states.at(-1)?.capturing).toBe(false));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await back();
    await screen.findByRole('alertdialog', { name: 'Leave it as it was?' });
    // On a laptop the question has no Back of its own: another is staying.
    await back();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(window.location.pathname).toBe('/hazard/h1');
    expect(onClose).not.toHaveBeenCalled();
    cleanup();
    backStackOf(router as never).destroy();
    history.destroy();
  });
});
