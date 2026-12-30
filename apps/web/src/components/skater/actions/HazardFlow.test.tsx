import { STALE_SIGHTING_MESSAGE } from '@skating/core';
import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import type * as maplibregl from 'maplibre-gl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import { effectiveMapSpec, useSkaterMapStore } from '@/stores/skaterMapStore';
import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';

import { activeMapHandlers, publishMapInstance } from '../map/useMapSpec';
import { convexReact, fakes, resetFakes } from '../testMocks';

const draw = vi.hoisted(() => ({
  control: {
    startDrawing: vi.fn(),
    startEditing: vi.fn(),
    undoCorner: vi.fn(),
    stopDrawing: vi.fn(),
    setPolygon: vi.fn(),
    clear: vi.fn(),
    destroy: vi.fn(),
  },
  onChange: null as null | ((p: GeoJSON.Polygon | null) => void),
  onCorners: null as null | ((corners: GeoJSON.Position[]) => void),
  onFinish: null as null | (() => void),
  fail: false,
}));

const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: true as boolean,
  userId: 'me' as string | null,
}));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => auth }));
vi.mock('convex/react', () => convexReact);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/polygonDraw', () => ({
  createPolygonDraw: vi.fn(async (_map: unknown, options: Omit<typeof draw, 'control'>) => {
    if (draw.fail) throw new Error('chunk');
    draw.onChange = options.onChange;
    draw.onCorners = options.onCorners;
    draw.onFinish = options.onFinish;
    return draw.control;
  }),
}));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../kit/toast', async (load) => ({
  ...(await load<typeof import('../../kit/toast')>()),
  toast: toasts.toast,
}));
vi.mock('../../photoPipeline', () => ({
  processPhoto: vi.fn(async (file: File) => ({ full: file, thumb: file })),
  uploadToStorage: vi.fn(async () => 'storage_1'),
}));

import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { useHazardDraftOwnerBinding } from '@/lib/hazardDraftOwner';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';

import { HazardFlow } from './HazardFlow';
import { CROSSING_TOO_OLD } from './hazardFlowModel';
import type { HazardFlowMapState } from './useHazardMap';

/** The skater layout's binding, which the flow waits on. */
function Binding() {
  useHazardDraftOwnerBinding();
  return null;
}

// A square lake around Mascoma's middle, outline in lng/lat.
const RING = [
  [-72.16, 43.62],
  [-72.14, 43.62],
  [-72.14, 43.64],
  [-72.16, 43.64],
  [-72.16, 43.62],
];
const LAKE = {
  available: true,
  body: { _id: 'mascoma', name: 'Mascoma Lake', polygon: { type: 'Polygon', coordinates: [RING] } },
};

const initialDraftStore = useHazardDraftStore.getState();

pinBoardClock();
beforeEach(() => {
  resetFakes();
  localStorage.clear();
  useHazardDraftStore.setState(
    {
      ...initialDraftStore,
      owner: null,
      bound: false,
      draft: null,
      restored: false,
      photoFiles: [],
    },
    true,
  );
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
  Object.assign(auth, { isLoaded: true, isSignedIn: true, userId: 'me' });
  fakes.queries.set('waterBodies:get', LAKE);
  fakes.queries.set('hazards:listForBody', []);
  draw.onChange = null;
  draw.onCorners = null;
  draw.onFinish = null;
  draw.fail = false;
  for (const fn of Object.values(draw.control)) fn.mockClear();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:preview');
  globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(() => publishMapInstance(null, false));

const IGNORE = () => {};
const flowSpec = () => useSkaterMapStore.getState().specs.flow;

function mount(props: Partial<Parameters<typeof HazardFlow>[0]> = {}) {
  const onClose = vi.fn();
  const utils = render(
    <>
      <Binding />
      <HazardFlow waterBodyId="mascoma" onClose={onClose} {...props} />
    </>,
  );
  return { ...utils, onClose };
}

/** In its frame, whose map and Close the flow is handed: the region map has no way out of its own. */
function mountFramed(props: Partial<Parameters<typeof HazardFlow>[0]> = {}) {
  let state: HazardFlowMapState | null = null;
  const instrument = {
    map: null,
    loaded: false,
    onMapState: (next: HazardFlowMapState | null) => {
      state = next;
    },
  };
  return {
    ...mount({ instrument, ...props }),
    tap: (lat: number, lng: number) => act(() => state?.onCapture({ lat, lng })),
    close: () => act(() => state?.onLeave()),
  };
}

const capture = (lat: number, lng: number) =>
  act(() => activeMapHandlers().onCapture?.({ lat, lng }));

describe('a spot off the lake (D508)', () => {
  it('isn’t taken: the map says why and goes on listening', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.12);
    expect(toasts.toast).toHaveBeenCalledWith({
      title: 'That’s off the lake. Pick a spot on the water.',
    });
    expect(useHazardDraftStore.getState().draft).toMatchObject({ placing: true });
    toasts.toast.mockClear();
    capture(43.63, -72.15);
    // The second half of a double tap is nobody's, and isn't told it missed.
    capture(43.63, -72.12);
    expect(toasts.toast).not.toHaveBeenCalled();
    expect(screen.getByText('Placed on the map.')).toBeInTheDocument();
  });

  it('a line put down off it can’t be posted, and says so', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    capture(43.63, -72.12);
    capture(43.631, -72.121);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(
      screen.getAllByText('That’s off the lake. Pick a spot on the water.').length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Post pressure ridge' })).toHaveAttribute(
      'aria-disabled',
    );
  });
});

describe('opening', () => {
  it('starts a fresh draft for the account and says where it came from', async () => {
    mount();
    await screen.findByRole('heading', { name: 'What did you see?' });
    expect(fakes.capture).toHaveBeenCalledWith('hazard_flow_started', { entry: 'water_body' });
    expect(useHazardDraftStore.getState().owner).toBe('me');
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      waterBodyId: 'mascoma',
      stackedInReport: false,
    });
    // The flow's spec sits over the view's, the map not listening yet.
    expect(flowSpec()).toMatchObject({ id: 'hazard-flow', mode: null });
    expect(flowSpec()?.interactions.click).toBe('none');
    expect(effectiveMapSpec(useSkaterMapStore.getState().specs).id).toBe('hazard-flow');
  });

  it('waits for the account before opening', () => {
    Object.assign(auth, { isLoaded: false, isSignedIn: false, userId: null });
    mount();
    expect(screen.queryByRole('heading', { name: 'What did you see?' })).toBeNull();
    expect(flowSpec()?.id).toBe('hazard-flow');
  });

  it('brings this lake’s draft back, and says the photos didn’t come with it', async () => {
    localStorage.setItem(
      'gli-hazard-draft',
      JSON.stringify({
        owner: 'me',
        draft: {
          ...useHazardDraftStore.getState().draft,
          waterBodyId: 'mascoma',
          hazardType: 'thin_ice',
          drawKind: 'spot',
          shape: {
            geometryKind: 'point_radius',
            coord: { lat: 43.63, lng: -72.15 },
            radiusMeters: 25,
          },
          placing: true,
          note: 'soft by the point',
          photoCount: 2,
        },
      }),
    );
    mount();
    expect(
      await screen.findByText(/The 2 photos you added didn’t come with it/),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Anything worth adding?' })).toHaveValue(
      'soft by the point',
    );
    // A restored draft is never mid-placement.
    expect(flowSpec()?.mode).toBeNull();
  });

  it('another lake’s draft isn’t carried here, and is still there when that lake opens', async () => {
    localStorage.setItem(
      'gli-hazard-draft',
      JSON.stringify({ owner: 'me', draft: { waterBodyId: 'crystal', hazardType: 'thin_ice' } }),
    );
    mount();
    await screen.findByRole('heading', { name: 'What did you see?' });
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      waterBodyId: 'mascoma',
      hazardType: null,
    });
    expect(screen.queryByText(/didn’t come with it/)).toBeNull();
    cleanup();
    mount({ waterBodyId: 'crystal' });
    expect(await screen.findByRole('button', { name: 'Pick a different type' })).toBeVisible();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      waterBodyId: 'crystal',
      hazardType: 'thin_ice',
    });
  });
});

describe('a spot, posted (3.1 → 3.2 → 3.7)', () => {
  it('places on one click, and posts the type, primitive and photo count', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    const { onClose } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    expect(flowSpec()?.mode).toEqual({
      mode: 'Placing a spot',
      line: 'Click where it is',
      exitLabel: 'Done',
    });
    expect(flowSpec()?.interactions.click).toBe('capture');
    // Post sleeps until it's placed, and says why.
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    capture(43.63, -72.15);
    expect(screen.getByText('Placed on the map.')).toBeInTheDocument();
    expect(flowSpec()?.mode).toBeNull();
    expect(flowSpec()?.overlays.draft).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Anything worth adding?' }), {
      target: { value: 'soft near the inlet' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      waterBodyId: 'mascoma',
      type: 'thin_ice',
      geometryKind: 'point_radius',
      description: 'soft near the inlet',
    });
    expect(fakes.capture).toHaveBeenCalledWith('hazard_reported', {
      hazard_type: 'thin_ice',
      geometry_kind: 'point_radius',
      photo_count: 0,
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(useHazardDraftStore.getState().draft).toBeNull();
  });

  it('uploads photos at Post and sends no location with them', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    const createPhoto = vi.fn().mockResolvedValue('p1');
    fakes.mutations.set('hazards:create', create);
    fakes.mutations.set('photos:create', createPhoto);
    fakes.mutations.set('photos:generateUploadUrl', vi.fn().mockResolvedValue('https://upload'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    const file = new File(['x'], 'ridge.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('hazard-photo-input'), { target: { files: [file] } });
    expect(screen.getByRole('button', { name: 'Remove ridge.jpg' })).toBeInTheDocument();
    const extra = new File(['y'], 'extra.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('hazard-photo-input'), { target: { files: [extra] } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove extra.jpg' }));
    fireEvent.change(screen.getByTestId('hazard-photo-input'), { target: { files: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(createPhoto).toHaveBeenCalledWith({
      storageId: 'storage_1',
      thumbStorageId: 'storage_1',
      placeOnMap: false,
      // Granted for a hazard (B07-2), so the row is a hazard's.
      purpose: 'hazard',
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({ photoIds: ['p1'] });
    expect(fakes.capture).toHaveBeenCalledWith(
      'hazard_reported',
      expect.objectContaining({ photo_count: 1 }),
    );
  });

  it('a refused Post is a toast in the server’s words, and keeps the draft', async () => {
    fakes.mutations.set(
      'hazards:create',
      vi.fn().mockRejectedValue(new ConvexError('Minors cannot post')),
    );
    const { onClose } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith({ title: 'Minors cannot post', tone: 'bad' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(useHazardDraftStore.getState().draft).not.toBeNull();
  });

  it('a network failure reads as one', async () => {
    fakes.mutations.set('hazards:create', vi.fn().mockRejectedValue(new Error('offline')));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Check your connection/);
  });
});

describe('the nearby nudge (3.8)', () => {
  const NEARBY = {
    _id: 'h_old',
    type: 'thin_ice',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
    radiusMeters: 25,
    bbox: { minLat: 43.6298, maxLat: 43.6302, minLng: -72.1503, maxLng: -72.1497 },
    firstReportedAt: BOARD_NOON - 2 * 86_400_000,
    lastConfirmedAt: BOARD_NOON - 2 * 86_400_000,
  };

  async function raise() {
    fakes.queries.set('hazards:listForBody', [NEARBY]);
    const utils = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(await screen.findByText(/There is already a thin ice marked here/)).toBeInTheDocument();
    return utils;
  }

  it('confirming the one already here records that, not a second pin', async () => {
    const confirm = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('hazardConfirmations:confirm', confirm);
    const create = vi.fn();
    fakes.mutations.set('hazards:create', create);
    const { onClose } = await raise();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm that one' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledWith({
      hazardId: 'h_old',
      verdict: 'still_there',
      via: 'duplicate_nudge',
    });
    expect(fakes.capture).toHaveBeenCalledWith('existing_hazard_confirmed', {
      confirmation_source: 'duplicate_nudge',
    });
    expect(toasts.toast).toHaveBeenCalledWith({
      title: 'Thanks. That’s noted on the one already there.',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('a different hazard files in the same tap, carrying the answer', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'It’s a different one: post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[0]).toMatchObject({ dismissedDuplicateOf: 'h_old' });
  });

  it('called different, then moved after the send failed, it’s asked again', async () => {
    fakes.mutations.set('hazards:create', vi.fn().mockRejectedValue(new Error('offline')));
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'It’s a different one: post thin ice' }));
    await screen.findByRole('alert');
    fireEvent.click(await screen.findByRole('button', { name: 'Bigger' }));
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(await screen.findByText(/There is already/)).toBeInTheDocument();
  });

  it('gone back from, or its place changed, it’s asked again at Post', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(screen.getByText(/There is already/)).toBeInTheDocument();
    // A wider one is a different question.
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      nearbyHazardId: null,
      step: 'details',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(screen.getByText(/There is already/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('a change of type takes the nudge down and gives Post back', async () => {
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'Pick a different type' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Open water / lead' }));
    // The prompt was asked about a thin ice; the new type has not been asked anything yet.
    expect(screen.queryByText(/There is already/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Post open water / lead' })).toBeEnabled();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      hazardType: 'open_water',
      nearbyHazardId: null,
    });
  });

  it('a failed confirm takes the nudge down and says so', async () => {
    fakes.mutations.set('hazardConfirmations:confirm', vi.fn().mockRejectedValue(new Error('x')));
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm that one' }));
    expect(await screen.findByText(/File yours instead/)).toBeInTheDocument();
    expect(screen.queryByText(/There is already/)).toBeNull();
    expect(useHazardDraftStore.getState().draft?.step).toBe('details');
  });
});

describe('the other ways to draw', () => {
  it('a line: clicks append, undo steps back, Done leaves by a click', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    expect(screen.getByRole('button', { name: 'Undo point' })).toBeDisabled();
    capture(43.628, -72.153);
    capture(43.629, -72.149);
    capture(43.6298, -72.146);
    expect(screen.getByText('Traced with 3 points.')).toBeInTheDocument();
    expect(flowSpec()?.mode?.step).toBe('3 points');
    fireEvent.click(screen.getByRole('button', { name: 'Undo point' }));
    expect(screen.getByText('Traced with 2 points.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(flowSpec()?.mode).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep tracing' }));
    expect(flowSpec()?.mode?.mode).toBe('Tracing a line');
  });

  it('an area: the drawing tool owns the map, its corners land, Done takes it off', async () => {
    const map = {} as maplibregl.Map;
    act(() => publishMapInstance(map, true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    // The map's own click stands down: terra-draw has it.
    expect(flowSpec()?.interactions.click).toBe('none');
    await waitFor(() => expect(draw.control.startDrawing).toHaveBeenCalled());
    act(() =>
      draw.onChange?.({
        type: 'Polygon',
        coordinates: [
          [
            [-72.1524, 43.6335],
            [-72.1485, 43.6328],
            [-72.1493, 43.6297],
            [-72.1524, 43.6335],
          ],
        ],
      }),
    );
    expect(screen.getByText('Drawn with 3 corners.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(draw.control.destroy).toHaveBeenCalled();
    // Adjusting hands the corners back for dragging.
    fireEvent.click(screen.getByRole('button', { name: 'Adjust corners' }));
    await waitFor(() => expect(draw.control.startEditing).toHaveBeenCalled());
    expect(draw.control.setPolygon).toHaveBeenCalled();
  });

  // Over the browser's own history, whichever way the pointer points: Back is Back on a laptop too.
  for (const overlays of [true, false]) {
    it(`Back puts the drawing down and leaves the hazard open (${overlays ? 'phone' : 'laptop'})`, async () => {
      window.history.pushState(null, '', '/latest');
      window.history.pushState(null, '', '/water/mascoma?act=hazard');
      const onClose = vi.fn();
      const component = () => (
        <BackToCloseProvider overlays={overlays}>
          <Binding />
          <HazardFlow waterBodyId="mascoma" onClose={onClose} />
        </BackToCloseProvider>
      );
      const history = createBrowserHistory();
      const router = createRouter({ routeTree: createRootRoute({ component }), history });
      act(() => publishMapInstance({} as maplibregl.Map, true));
      render(<RouterProvider router={router as never} />);
      const held = () => (window.history.state as { overlayEntry?: boolean }).overlayEntry === true;
      // The person's own: `history.back()` is the app's.
      const back = () => act(async () => History.prototype.back.call(window.history));

      fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
      fireEvent.click(screen.getByRole('button', { name: 'An area' }));
      await waitFor(() => expect(draw.control.startDrawing).toHaveBeenCalled());
      act(() =>
        draw.onCorners?.([
          [-72.1524, 43.6335],
          [-72.1485, 43.6328],
          [-72.1493, 43.6297],
        ]),
      );
      await waitFor(() => expect(held()).toBe(true));
      await back();
      await waitFor(() => expect(draw.control.destroy).toHaveBeenCalled());
      expect(useHazardDraftStore.getState().draft).toMatchObject({ placing: false });
      expect(screen.getByText('Drawn with 3 corners.')).toBeInTheDocument();
      expect(window.location.search).toBe('?act=hazard');
      // Adjusting is the same map, listening again.
      fireEvent.click(screen.getByRole('button', { name: 'Adjust corners' }));
      await waitFor(() => expect(held()).toBe(true));
      await back();
      expect(await screen.findByRole('button', { name: 'Adjust corners' })).toBeInTheDocument();
      expect(window.location.search).toBe('?act=hazard');
      expect(onClose).not.toHaveBeenCalled();
      // With nothing on top, Back is the page before.
      await back();
      await waitFor(() => expect(window.location.pathname).toBe('/latest'));
      cleanup();
      backStackOf(router as never).destroy();
      history.destroy();
    });
  }

  it('an area left with two corners down comes back with them, and carries on', async () => {
    act(() => publishMapInstance({} as maplibregl.Map, true));
    const { onClose } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    await waitFor(() => expect(draw.control.startDrawing).toHaveBeenCalledWith([]));
    const corners = [
      [-72.1524, 43.6335],
      [-72.1485, 43.6328],
    ];
    expect(screen.getByRole('button', { name: 'Undo corner' })).toBeDisabled();
    act(() => draw.onCorners?.(corners));
    // The tool's own corner, so the tool's to take back.
    fireEvent.click(screen.getByRole('button', { name: 'Undo corner' }));
    expect(draw.control.undoCorner).toHaveBeenCalledOnce();
    // Taking the tool off empties it, which is nobody's edit.
    draw.control.destroy.mockImplementationOnce(() => draw.onChange?.(null));
    act(() => activeMapHandlers().onExitMode?.());
    expect(onClose).not.toHaveBeenCalled();
    cleanup();
    mount();
    expect(
      await screen.findByText('Drawn with 2 corners — an area needs at least three.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveAttribute('aria-disabled');
    fireEvent.click(screen.getByRole('button', { name: 'Keep drawing' }));
    await waitFor(() => expect(draw.control.startDrawing).toHaveBeenLastCalledWith(corners));
    // The third, then Done: the ring closes itself.
    act(() => draw.onCorners?.([...corners, [-72.1493, 43.6297]]));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Post thin ice' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('a closed area’s corners are live at once, and handing them back loses none', async () => {
    act(() => publishMapInstance({} as maplibregl.Map, true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    await waitFor(() => expect(draw.control.startDrawing).toHaveBeenCalled());
    const ring = [
      [-72.1524, 43.6335],
      [-72.1485, 43.6328],
      [-72.1493, 43.6297],
      [-72.1524, 43.6335],
    ];
    act(() => {
      draw.onFinish?.();
      draw.onChange?.({ type: 'Polygon', coordinates: [ring] });
      // A drag finishes too, and the editor is already on.
      draw.onFinish?.();
    });
    expect(draw.control.startEditing).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Undo corner' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // The tool is emptied before it takes the ring.
    draw.control.setPolygon.mockImplementationOnce(() => draw.onChange?.(null));
    fireEvent.click(screen.getByRole('button', { name: 'Adjust corners' }));
    await waitFor(() => expect(draw.control.setPolygon).toHaveBeenCalled());
    expect(screen.getByText('Drawn with 3 corners.')).toBeInTheDocument();
  });

  it('an area finished before its tool loads takes the tool down as it arrives', async () => {
    act(() => publishMapInstance({} as maplibregl.Map, true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(draw.control.destroy).toHaveBeenCalled());
    expect(draw.control.startDrawing).not.toHaveBeenCalled();
  });

  it('an area tool that fails to load leaves the other ways working', async () => {
    draw.fail = true;
    act(() => publishMapInstance({} as maplibregl.Map, true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    fireEvent.click(screen.getByRole('button', { name: 'A spot' }));
    expect(flowSpec()?.mode?.mode).toBe('Placing a spot');
  });

  it('along the shore: two clicks, then the toggle flips between the two ways round', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Open water / lead' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    expect(flowSpec()?.mode?.mode).toBe('Along the shore');
    capture(43.62, -72.16);
    capture(43.62, -72.14);
    expect(screen.getByText(/^Following about [\d,]+ ft of shoreline\.$/)).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Long way around' });
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Shortest distance' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Narrower' }));
    expect(screen.getByText(/out from the shoreline/)).toBeInTheDocument();
  });

  it('a shore click far out on the ice is refused, in amber, with the way out', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    capture(43.62, -72.16);
    capture(43.7, -72.0);
    expect(screen.getByRole('alert')).toHaveTextContent(/close enough to the shore/);
  });

  it('the × goes back to every type', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick a different type' }));
    expect(screen.getByRole('button', { name: 'Pressure ridge' })).toBeInTheDocument();
    expect(flowSpec()?.mode).toBeNull();
  });
});

describe('leaving', () => {
  it('Cancel with only a type picked asks nothing, and discards the draft', async () => {
    const { onClose } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(useHazardDraftStore.getState().draft).toBeNull();
  });

  it('Cancel asks before it throws a drawing and a note away', async () => {
    const { onClose } = mount({ stacked: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    act(() =>
      useHazardDraftStore.getState().updateDraft({
        shape: {
          geometryKind: 'point_radius',
          coord: { lat: 43.63, lng: -72.15 },
          radiusMeters: 25,
        },
        note: 'soft by the point',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Discard this hazard?' });
    expect(asked).toHaveTextContent(
      'What you marked and added here will be gone. Your report stays.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep going' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(useHazardDraftStore.getState().draft?.note).toBe('soft by the point');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard hazard' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(useHazardDraftStore.getState().draft).toBeNull();
  });

  it('Close leaves while the map is listening, once, keeping the draft, mode off', async () => {
    const { onClose, close, unmount } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    close();
    close();
    expect(onClose).toHaveBeenCalledOnce();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      hazardType: 'thin_ice',
      placing: false,
    });
    unmount();
  });

  it('Esc puts the drawing down and keeps it; the next is the page’s', async () => {
    const { onClose, unmount } = mount();
    const page = vi.fn();
    window.addEventListener('keydown', page);
    onTestFinished(() => window.removeEventListener('keydown', page));
    const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    fireEvent.click(screen.getByRole('button', { name: 'A line' }));
    capture(43.63, -72.15);
    capture(43.631, -72.151);
    expect(flowSpec()?.mode).toMatchObject({ mode: 'Tracing a line', step: '2 points' });
    const drawn = useHazardDraftStore.getState().draft?.shape;

    // The top bar's search over it goes first.
    act(() => useChromeStore.setState({ overlay: 'search' }));
    esc();
    expect(flowSpec()?.mode).not.toBeNull();
    act(() => useChromeStore.setState({ overlay: null }));
    page.mockClear();

    esc();
    expect(page).not.toHaveBeenCalled();
    expect(flowSpec()?.mode).toBeNull();
    expect(useHazardDraftStore.getState().draft).toMatchObject({ placing: false, shape: drawn });
    esc();
    expect(page).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    // The flow's spec goes with it, so the view's comes back.
    expect(flowSpec()).toBeNull();
  });

  it('in its sheet, the first Esc puts the drawing down and the second is the sheet’s', async () => {
    const asked = vi.fn();
    const user = userEvent.setup();
    render(
      <Dialog open onOpenChange={asked}>
        <DialogContent>
          <DialogTitle>Report a hazard</DialogTitle>
          <Binding />
          <HazardFlow
            waterBodyId="mascoma"
            instrument={{ map: null, loaded: false, onMapState: IGNORE }}
            onClose={vi.fn()}
          />
        </DialogContent>
      </Dialog>,
    );
    await user.click(await screen.findByRole('button', { name: 'Thin ice' }));
    expect(useHazardDraftStore.getState().draft?.placing).toBe(true);
    await user.keyboard('{Escape}');
    expect(asked).not.toHaveBeenCalled();
    expect(useHazardDraftStore.getState().draft?.placing).toBe(false);
    await user.keyboard('{Escape}');
    expect(asked).toHaveBeenCalledWith(false, expect.anything());
  });

  it('Esc on the question about discarding is the question’s, not the drawing’s', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    fireEvent.click(screen.getByRole('button', { name: 'A line' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const question = await screen.findByRole('alertdialog');
    fireEvent.keyDown(question, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(useHazardDraftStore.getState().draft?.placing).toBe(true);
  });

  it('a Post still in flight when the flow closes still clears the filed draft', async () => {
    let land: (id: string) => void = () => {};
    const create = vi.fn(() => new Promise<string>((resolve) => (land = resolve)));
    fakes.mutations.set('hazards:create', create);
    const onDone = vi.fn();
    const { onClose, tap, close, unmount } = mountFramed({ onDone });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    tap(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    close();
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    await act(async () => land('h_late'));
    // Never restores to be filed twice; the host that carries the result still hears of it.
    expect(useHazardDraftStore.getState().draft).toBeNull();
    expect(onDone).toHaveBeenCalledWith({ outcome: 'filed', hazardId: 'h_late' }, { open: false });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('a Post that lands once the skater is on another lake ends the filed one, not theirs', async () => {
    let land: (id: string) => void = () => {};
    const create = vi.fn(() => new Promise<string>((resolve) => (land = resolve)));
    fakes.mutations.set('hazards:create', create);
    const { tap, close } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    tap(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    close();
    cleanup();
    mount({ waterBodyId: 'crystal' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    expect(useHazardDraftStore.getState().aside).toHaveProperty('mascoma');
    await act(async () => land('h_filed'));
    // Back on the first lake it would only be filed twice.
    expect(useHazardDraftStore.getState().aside).toEqual({});
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      waterBodyId: 'crystal',
      hazardType: 'pressure_ridge',
    });
  });

  it('an old Post that lands after a new draft started clears only its own draft', async () => {
    let land: (id: string) => void = () => {};
    const create = vi.fn(() => new Promise<string>((resolve) => (land = resolve)));
    fakes.mutations.set('hazards:create', create);
    const onDone = vi.fn();
    const first = mountFramed({ onDone });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    first.tap(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    const filed = useHazardDraftStore.getState().draft?.draftId;
    expect(filed).toEqual(expect.any(String));
    // Close while it's in flight, reopen on the same lake, throw the old draft away, start another.
    first.close();
    first.unmount();
    const second = mount();
    // The old draft comes back (same lake, same draft); Cancel throws it away.
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard hazard' }));
    expect(useHazardDraftStore.getState().draft).toBeNull();
    second.unmount();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    const photo = new File(['x'], 'ridge.jpg', { type: 'image/jpeg' });
    act(() => useHazardDraftStore.getState().setPhotoFiles([photo]));
    const fresh = useHazardDraftStore.getState().draft?.draftId;
    expect(fresh).toEqual(expect.any(String));
    expect(fresh).not.toBe(filed);

    // The old Post lands now.
    await act(async () => land('h_old'));
    expect(onDone).toHaveBeenCalledWith({ outcome: 'filed', hazardId: 'h_old' }, { open: false });
    // The new draft and its photo are untouched.
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      draftId: fresh,
      hazardType: 'pressure_ridge',
    });
    expect(useHazardDraftStore.getState().photoFiles).toEqual([photo]);
  });
});

describe('when it was seen, for one of its own', () => {
  const HOUR = 3_600_000;
  const draw = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
  };
  const post = () => fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
  let create: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
  });
  const sent = async () => {
    create.mockClear();
    post();
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    return create.mock.calls[0]?.[0] as { seenAt?: number };
  };

  it('left alone, the server’s own now; answered, their answer', async () => {
    mount();
    await draw();
    expect(screen.getByText('Leave this and it goes up as seen just now.')).toBeInTheDocument();
    expect(await sent()).not.toHaveProperty('seenAt');
    // And it says so, now that the form it was posted from is gone.
    expect(toasts.toast).toHaveBeenCalledWith({ title: 'On the map: thin ice.' });
    cleanup();
    mount();
    await draw();
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    const { seenAt } = await sent();
    const yesterday = new Date(BOARD_NOON);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(8, 0, 0, 0);
    expect(seenAt).toBe(yesterday.getTime());
  });

  it('a draft from hours ago goes up as seen then, never as seen now', async () => {
    mount();
    await draw();
    const startedAt = BOARD_NOON - 30 * HOUR;
    act(() => useHazardDraftStore.getState().updateDraft({ startedAt }));
    expect(screen.getByText(/^You started this /)).toBeInTheDocument();
    expect((await sent()).seenAt).toBe(startedAt);
  });

  it('a form left open goes up as seen when it was begun, though nothing drew it again', async () => {
    mount();
    await draw();
    vi.setSystemTime(BOARD_NOON + 3 * HOUR);
    expect((await sent()).seenAt).toBe(BOARD_NOON);
  });

  it('confirming the one already there is as of that day too', async () => {
    const confirm = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('hazardConfirmations:confirm', confirm);
    mount();
    await draw();
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    fakes.queries.set('hazards:listForBody', [
      {
        _id: 'h_old',
        type: 'thin_ice',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
        radiusMeters: 25,
        bbox: { minLat: 43.6298, maxLat: 43.6302, minLng: -72.1503, maxLng: -72.1497 },
        firstReportedAt: BOARD_NOON - 48 * HOUR,
        lastConfirmedAt: BOARD_NOON - 48 * HOUR,
      },
    ]);
    // Any change draws it again with the hazard that's there now.
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    post();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm that one' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    const observedAt: number = confirm.mock.calls[0]?.[0].observedAt;
    expect(new Date(observedAt).getHours()).toBe(8);
    expect(observedAt).toBeLessThan(BOARD_NOON - 8 * HOUR);
  });

  it('a time that can’t be is why Post is asleep, and a refusal is a toast', async () => {
    mount();
    await draw();
    const seen = (at: number) =>
      act(() => useHazardDraftStore.getState().updateDraft({ seen: { at, exact: true } }));
    seen(BOARD_NOON + 3 * HOUR);
    expect(screen.getByText('That time hasn’t come yet. Check when you saw it.')).toBeVisible();
    seen(BOARD_NOON - 8 * 24 * HOUR);
    expect(
      screen.getByText('Hazards can be posted up to a week after you saw them.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveAttribute('aria-disabled');
    seen(BOARD_NOON - 2 * HOUR);
    toasts.toast.mockClear();
    create.mockRejectedValue(new ConvexError(STALE_SIGHTING_MESSAGE));
    post();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: STALE_SIGHTING_MESSAGE }),
      ),
    );
    expect(useHazardDraftStore.getState().draft?.hazardType).toBe('thin_ice');
  });

  it('in a report, it isn’t asked: the report’s day is its day', async () => {
    mount({ stacked: true });
    await draw();
    expect(screen.queryByRole('heading', { name: /When did you see it/ })).toBeNull();
    act(() =>
      useHazardDraftStore
        .getState()
        .updateDraft({ startedAt: BOARD_NOON - 30 * HOUR, seen: { at: 5, exact: true } }),
    );
    expect(await sent()).not.toHaveProperty('seenAt');
  });
});

describe('a hazard drawn while writing up an earlier day', () => {
  const seenAt = BOARD_NOON - 3 * 86_400_000;

  it('is sent as seen when the report says, and one of its own as seen now', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    const { unmount } = mount({ seenAt, drawnInReport: 'report-key' });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[0]).toMatchObject({ seenAt, drawnInReport: 'report-key' });
    unmount();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]?.[0]).not.toHaveProperty('seenAt');
    expect(create.mock.calls[1]?.[0]).not.toHaveProperty('drawnInReport');
  });

  it('answers the one already there as of that day too', async () => {
    const confirm = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('hazardConfirmations:confirm', confirm);
    fakes.queries.set('hazards:listForBody', [
      {
        _id: 'h_old',
        type: 'thin_ice',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
        radiusMeters: 25,
        bbox: { minLat: 43.6298, maxLat: 43.6302, minLng: -72.1503, maxLng: -72.1497 },
        firstReportedAt: seenAt,
        lastConfirmedAt: seenAt,
      },
    ]);
    mount({ seenAt });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm that one' }));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ observedAt: seenAt })),
    );
  });
});

describe('a crossing from an earlier day', () => {
  const crossing = async (daysAgo: number) => {
    mount({ seenAt: BOARD_NOON - daysAgo * 86_400_000 });
    fireEvent.click(await screen.findByRole('button', { name: /^Crossed here|[Cc]rossing/ }));
    capture(43.63, -72.15);
    return screen.getByRole('button', { name: /^Post / });
  };

  it('older than the map keeps one can’t be posted to vanish, and Post says why', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    const post = await crossing(4);
    expect(post).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(post);
    expect(await screen.findByText(new RegExp(CROSSING_TOO_OLD))).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('from the day before yesterday posts', async () => {
    expect(await crossing(2)).not.toHaveAttribute('aria-disabled', 'true');
  });
});

describe('stacked inside the report sheet (5.10.1)', () => {
  it('draws on the host’s map, never the region map, and hands the result back', async () => {
    const onMapState = vi.fn();
    const onDone = vi.fn();
    const create = vi.fn().mockResolvedValue('h_stacked');
    fakes.mutations.set('hazards:create', create);
    const { onClose, unmount } = mount({
      stacked: true,
      instrument: { map: null, loaded: false, onMapState },
      onDone,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    // The report sheet's opener records the start; stacked, the flow doesn't record it again.
    expect(fakes.capture).not.toHaveBeenCalledWith('hazard_flow_started', expect.anything());
    expect(useHazardDraftStore.getState().draft?.stackedInReport).toBe(true);
    expect(flowSpec()).toBeNull();
    const state = onMapState.mock.calls.at(-1)?.[0];
    expect(state).toMatchObject({ capturing: true, mode: { mode: 'Placing a spot' } });
    act(() => state.onCapture({ lat: 43.63, lng: -72.15 }));
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(
        { outcome: 'filed', hazardId: 'h_stacked' },
        { open: true },
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    expect(onMapState).toHaveBeenLastCalledWith(null);
  });

  it('sits still while the map waits: a host that keeps its map state is told once', async () => {
    const told = vi.fn();
    function Host() {
      const [, setState] = useState<HazardFlowMapState | null>(null);
      const [instrument] = useState(() => ({
        map: null,
        loaded: false,
        onMapState: (state: HazardFlowMapState | null) => {
          told();
          // The loop this guards against never ends, and would take the test run with it.
          if (told.mock.calls.length < 50) setState(state);
        },
      }));
      return (
        <>
          <Binding />
          <HazardFlow waterBodyId="mascoma" stacked instrument={instrument} onClose={vi.fn()} />
        </>
      );
    }
    render(<Host />);
    const tile = await screen.findByRole('button', { name: 'Thin ice' });
    told.mockClear();
    fireEvent.click(tile);
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(told).toHaveBeenCalledOnce();
  });

  it('reopening a draft in a report marks it stacked', async () => {
    useHazardDraftStore.getState().bindOwner('me');
    useHazardDraftStore.getState().setDraft({
      ...(useHazardDraftStore.getState().draft ?? {}),
      step: 'what',
      waterBodyId: 'mascoma',
      hazardType: null,
      drawKind: null,
      shape: null,
      shore: null,
      placing: false,
      note: '',
      photoCount: 0,
      nearbyHazardId: null,
      dismissedDuplicateOf: null,
      stackedInReport: false,
    });
    mount({ stacked: true, instrument: { map: null, loaded: false, onMapState: vi.fn() } });
    await screen.findByRole('heading', { name: 'What did you see?' });
    expect(useHazardDraftStore.getState().draft?.stackedInReport).toBe(true);
  });
});

describe('the keyboard path', () => {
  it('a type, a way to draw and Cancel are all reachable and pressable from the keys', async () => {
    const user = userEvent.setup();
    const { onClose } = mount();
    const tile = await screen.findByRole('button', { name: 'Pressure ridge' });
    tile.focus();
    await user.keyboard('{Enter}');
    expect(useHazardDraftStore.getState().draft?.hazardType).toBe('pressure_ridge');
    screen.getByRole('button', { name: 'A spot' }).focus();
    await user.keyboard(' ');
    expect(flowSpec()?.mode?.mode).toBe('Placing a spot');
    screen.getByRole('button', { name: 'Cancel' }).focus();
    await user.keyboard('{Enter}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
