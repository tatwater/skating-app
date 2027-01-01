import { api } from '@skating/convex/api';
import { HAZARD_OFF_WATER_WORDS, STALE_SIGHTING_MESSAGE } from '@skating/core';
import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import { effectiveMapSpec, useSkaterMapStore } from '@/stores/skaterMapStore';
import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';

import { activeMapHandlers, publishMapInstance } from '../map/useMapSpec';
import { convexReact, fakes, resetFakes } from '../testMocks';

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

import { FOR_A_HAZARD, FOR_A_REPORT } from '../sheet/GooglePhotos';
import { HazardFlow } from './HazardFlow';
import { CROSSING_TOO_OLD } from './hazardFlowModel';
import { SHORE_TOO_FAR_WORDS } from './useDrawing';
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

/** Three corners of an area on it, lng/lat. */
const CORNERS: [number, number][] = [
  [-72.1524, 43.6335],
  [-72.1485, 43.6328],
  [-72.1493, 43.6297],
];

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
    onMapState: (next: HazardFlowMapState | null) => {
      state = next;
    },
  };
  return {
    ...mount({ instrument, ...props }),
    state: () => state,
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

describe('what the frame is told can be posted', () => {
  it('a line from its second point on, its kind taken back or not', async () => {
    const { state, tap } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    tap(43.63, -72.15);
    const clear = () => act(() => useHazardDraftStore.getState().updateDraft({ hazardType: null }));
    clear();
    expect(state()).toMatchObject({ drawing: null, postable: false });
    act(() => useHazardDraftStore.getState().updateDraft({ hazardType: 'pressure_ridge' }));
    tap(43.631, -72.151);
    expect(state()?.postable).toBe(true);
    clear();
    expect(state()).toMatchObject({ drawing: null, postable: true });
  });

  it('nothing drawn wholly off the lake', async () => {
    const { state, tap } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    tap(43.63, -72.12);
    tap(43.631, -72.121);
    expect(state()?.postable).toBe(false);
  });
});

describe('a crossing', () => {
  const RIDGE = {
    _id: 'h_ridge',
    status: 'active',
    type: 'pressure_ridge',
    geometryKind: 'line',
    geometry: {
      type: 'LineString',
      coordinates: [
        [-72.158, 43.63],
        [-72.142, 43.63],
      ],
    },
    bufferMeters: 10,
    bbox: { minLat: 43.63, maxLat: 43.63, minLng: -72.158, maxLng: -72.142 },
  };
  const spot = () => useHazardDraftStore.getState().draft?.shape as { coord: unknown };

  it('pressed beside the ridge it crosses goes on it, and says so; further off, it stays', async () => {
    fakes.queries.set('hazards:listForBody', [RIDGE, { ...RIDGE, _id: 'gone', status: 'healed' }]);
    fakes.queries.set('subAreas:listForBody', [
      { _id: 'bay', name: 'Shaker Bay', polygon: { type: 'Polygon', coordinates: [RING] } },
    ]);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    expect(state()?.mode?.line).toBe('Click where someone got across');
    // Some 22 m north of it, where a press may be 30 m off.
    act(() => state()?.onCapture({ lat: 43.6302, lng: -72.15 }, 30));
    expect(spot().coord).toEqual({ lat: expect.closeTo(43.63, 6), lng: expect.closeTo(-72.15, 6) });
    expect(screen.getByText('Placed on the pressure ridge, in Shaker Bay.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move on map' }));
    act(() => state()?.onCapture({ lat: 43.6302, lng: -72.15 }, 10));
    expect(spot().coord).toEqual({ lat: 43.6302, lng: -72.15 });
    expect(screen.getByText('Placed in Shaker Bay.')).toBeInTheDocument();
  });

  it('dragged beside it goes on it as well, and a nudge from the keyboard doesn’t', async () => {
    fakes.queries.set('hazards:listForBody', [RIDGE]);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    act(() => state()?.onCapture({ lat: 43.635, lng: -72.15 }, 10));
    const [from, to] = [
      { lat: 43.635, lng: -72.15 },
      { lat: 43.6302, lng: -72.151 },
    ];
    const point = { role: 'point', index: 0 } as const;
    act(() => state()?.drawing?.edits.move(point, to, from));
    expect(spot().coord).toEqual({
      lat: expect.closeTo(43.6302, 6),
      lng: expect.closeTo(-72.151, 6),
    });
    act(() => state()?.drawing?.edits.move(point, to, from, { reachMeters: 30 }));
    expect(spot().coord).toEqual({
      lat: expect.closeTo(43.63, 6),
      lng: expect.closeTo(-72.151, 6),
    });
    expect(screen.getByText('Placed on the pressure ridge.')).toBeInTheDocument();
  });

  it('goes on the ridge itself where another hazard is marked on the same spot', async () => {
    // The two marks stand side by side there, neither of them on the line.
    const lead = {
      ...RIDGE,
      _id: 'h_lead',
      type: 'open_water',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
      radiusMeters: 25,
    };
    fakes.queries.set('hazards:listForBody', [lead, RIDGE]);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    act(() => state()?.onCapture({ lat: 43.6301, lng: -72.1502 }, 30));
    expect(spot().coord).toEqual({
      lat: expect.closeTo(43.63, 6),
      lng: expect.closeTo(-72.1502, 6),
    });
  });

  it('tapped on its own handle goes on the ridge as well', async () => {
    fakes.queries.set('hazards:listForBody', [RIDGE]);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    act(() => state()?.drawing?.edits.tap({ lat: 43.6302, lng: -72.15 }, 30));
    expect(spot().coord).toEqual({ lat: expect.closeTo(43.63, 6), lng: expect.closeTo(-72.15, 6) });
  });

  it('goes up naming the ridge it’s on, and none when it’s on none (D546)', async () => {
    fakes.queries.set('hazards:listForBody', [RIDGE]);
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    for (const [lat, reach, tie] of [
      [43.6302, 30, { crossesHazardId: 'h_ridge' }],
      // Beside it, as one dragged a little off its line is: the ridge drawn by eye is out by as much.
      [43.6305, 0, { crossesHazardId: 'h_ridge' }],
      [43.635, 10, {}],
    ] as const) {
      const { state, unmount } = mountFramed();
      fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
      act(() => state()?.onCapture({ lat, lng: -72.15 }, reach));
      fireEvent.click(screen.getByRole('button', { name: /^Post / }));
      await waitFor(() => expect(create).toHaveBeenCalledOnce());
      const sent = create.mock.calls[0]?.[0] as Record<string, unknown>;
      expect('crossesHazardId' in sent ? { crossesHazardId: sent.crossesHazardId } : {}).toEqual(
        tie,
      );
      create.mockClear();
      unmount();
    }
  });

  it('goes on the far end of a ridge that somebody else’s was folded into, and names that ridge', async () => {
    const to = (lng: number) => ({
      geometryKind: 'line',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-72.158, 43.63],
          [lng, 43.63],
        ],
      },
    });
    const ridge = { ...RIDGE, ...to(-72.15), foldedDrawings: [to(-72.144)] };
    fakes.queries.set('hazards:listForBody', [ridge]);
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    act(() => state()?.onCapture({ lat: 43.6301, lng: -72.1445 }, 30));
    expect(spot().coord).toEqual({
      lat: expect.closeTo(43.63, 6),
      lng: expect.closeTo(-72.1445, 6),
    });
    fireEvent.click(screen.getByRole('button', { name: /^Post / }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[0]).toMatchObject({ crossesHazardId: 'h_ridge' });
  });

  it('marked on a ridge that has just gone up keeps to that one, wherever it’s put', async () => {
    fakes.queries.set('hazards:listForBody', []);
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    act(() => {
      const { draft, setDraft } = useHazardDraftStore.getState();
      if (draft !== null) setDraft({ ...draft, crossesHazardId: 'h_just' });
    });
    act(() => state()?.onCapture({ lat: 43.63, lng: -72.15 }, 10));
    fireEvent.click(screen.getByRole('button', { name: /^Post / }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    // How near it has to be is the server's to say.
    expect(create.mock.calls[0]?.[0]).toMatchObject({ crossesHazardId: 'h_just' });
  });

  it('is the only thing a ridge draws to it', async () => {
    fakes.queries.set('hazards:listForBody', [RIDGE]);
    const { state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    act(() => state()?.onCapture({ lat: 43.6302, lng: -72.15 }, 30));
    expect(spot().coord).toEqual({ lat: 43.6302, lng: -72.15 });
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
    const onDone = vi.fn();
    mount({ onDone });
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
    // Which file became which row, for a report the photo is on too.
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onDone.mock.lastCall?.[0]).toMatchObject({ photos: [{ photoId: 'p1' }] });
    expect(onDone.mock.lastCall?.[0].photos[0].file).toBe(file);
    expect(fakes.capture).toHaveBeenCalledWith(
      'hazard_reported',
      expect.objectContaining({ photo_count: 1 }),
    );
  });

  it('takes photos from Google Photos as files, beside one added while they were picked', async () => {
    fakes.queries.set('googlePhotos:available', true);
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(win as never);
    fakes.mutations.set(
      'googlePhotos:begin',
      vi.fn().mockResolvedValue({ state: 's1', consentUrl: 'https://accounts.example/consent' }),
    );
    const action = (ref: never) => convexReact.useAction(ref) as ReturnType<typeof vi.fn>;
    let picked: (v: unknown) => void = () => {};
    action(api.googlePhotos.status as never).mockImplementation(
      () => new Promise((r) => (picked = r)),
    );
    action(api.googlePhotos.list as never).mockResolvedValue([{ id: 'g1', filename: 'lead.jpg' }]);
    action(api.googlePhotos.photo as never).mockResolvedValue({
      bytes: new ArrayBuffer(4),
      mimeType: 'image/jpeg',
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    await screen.findByText('Waiting for Google Photos…');
    // Never the window of a pick the report under it still has on.
    expect(open.mock.calls[0]?.[1]).toBe(FOR_A_HAZARD.window);
    expect(FOR_A_HAZARD.window).not.toBe(FOR_A_REPORT.window);
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveAttribute('aria-disabled');
    const mine = new File(['x'], 'ridge.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('hazard-photo-input'), { target: { files: [mine] } });
    await act(async () => picked({ phase: 'picked' }));
    await screen.findByRole('button', { name: 'Remove lead.jpg' });
    expect(screen.getByRole('button', { name: 'Remove ridge.jpg' })).toBeInTheDocument();
    expect(useHazardDraftStore.getState().photoFiles[1]).toBeInstanceOf(File);
    for (const source of ['device', 'google_photos'])
      expect(fakes.capture).toHaveBeenCalledWith('hazard_photos_added', { source, count: 1 });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Post thin ice' })).not.toHaveAttribute(
        'aria-disabled',
      ),
    );
  });

  it('offers no Google Photos where it isn’t set up', async () => {
    mount();
    await screen.findByRole('button', { name: 'Add' });
    expect(screen.queryByRole('button', { name: 'From Google Photos' })).toBeNull();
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
    expect(await screen.findByText(/There is already thin ice marked here/)).toBeInTheDocument();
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

  it('a change to the drawing asks again: the question was about the old one', async () => {
    const create = vi.fn().mockResolvedValue('h_new');
    fakes.mutations.set('hazards:create', create);
    await raise();
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      nearbyHazardId: null,
      step: 'details',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(await screen.findByText(/There is already/)).toBeInTheDocument();
    // A step back is a change as much as a step on.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('asked, a corner in the hand withdraws nothing until it’s let go; and it’s asked of a new shape', async () => {
    fakes.queries.set('hazards:listForBody', [NEARBY]);
    const { tap, state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    tap(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    const [from, to] = [
      { lat: 43.63, lng: -72.15 },
      { lat: 43.6301, lng: -72.15 },
    ];
    const edits = () => state()?.drawing?.edits;
    act(() => edits()?.hold({ role: 'point', index: 0 }, to, from));
    expect(screen.getByText(/There is already/)).toBeInTheDocument();
    act(() => edits()?.move({ role: 'point', index: 0 }, to, from));
    // Post is back where the question stood.
    expect(screen.queryByText(/There is already/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    expect(screen.getByText(/There is already/)).toBeInTheDocument();
    // Drawn another way, it's another shape.
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    expect(screen.queryByText(/There is already/)).toBeNull();
  });

  it('answered, the drawing holds still until the answer is in', async () => {
    let fail: (e: Error) => void = () => {};
    fakes.mutations.set(
      'hazardConfirmations:confirm',
      vi.fn(() => new Promise((_, no) => (fail = no))),
    );
    await raise();
    const shape = () => useHazardDraftStore.getState().draft?.shape;
    const asked = shape();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm that one' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(shape()).toEqual(asked);
    expect(screen.getByText(/There is already/)).toBeInTheDocument();
    await act(async () => fail(new Error('offline')));
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    expect(shape()).not.toEqual(asked);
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
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    capture(43.628, -72.153);
    capture(43.629, -72.149);
    capture(43.6298, -72.146);
    expect(screen.getByText(/^About [\d,]+ ft long, through 3 points\.$/)).toBeInTheDocument();
    expect(flowSpec()?.mode?.step).toBe('3 points');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText(/^About [\d,]+ ft long, through 2 points\.$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(flowSpec()?.mode).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep tracing' }));
    expect(flowSpec()?.mode?.mode).toBe('Tracing a line');
  });

  it('an area: each click is a corner, Done closes it, and a step back opens it again', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    expect(flowSpec()?.interactions.click).toBe('capture');
    for (const [lng, lat] of CORNERS) capture(lat, lng);
    // A fourth right beside the first is a corner too: nothing closes an area but closing it.
    capture(43.6336, -72.1524);
    expect(
      screen.getByText(/^About [\d,]+ ft across at its widest, with 4 corners\.$/),
    ).toBeInTheDocument();
    expect(flowSpec()?.mode?.step).toBe('4 corners');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(flowSpec()?.interactions.click).toBe('none');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(flowSpec()?.interactions.click).toBe('capture');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(
      screen.getByText(/^About [\d,]+ ft across at its widest, with 3 corners\.$/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(
      screen.getByText(/^About [\d,]+ ft across at its widest, with 4 corners\.$/),
    ).toBeInTheDocument();
  });

  it('Ctrl+Z steps back in the drawing, and leaves a note’s own to the note', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    capture(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    const radius = () => useHazardDraftStore.getState().draft?.shape;
    const bigger = radius();
    const note = screen.getByRole('textbox', { name: 'Anything worth adding?' });
    fireEvent.keyDown(note, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(radius()).toEqual(bigger);
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(radius()).not.toEqual(bigger);
    fireEvent.keyDown(document.body, { key: 'Z', metaKey: true, shiftKey: true });
    expect(radius()).toEqual(bigger);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    // Back to nothing on the map, which is listening for it again, and no further.
    expect(radius()).toMatchObject({ coord: null });
    expect(flowSpec()?.interactions.click).toBe('capture');
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
    expect(radius()).toMatchObject({ coord: { lat: 43.63, lng: -72.15 } });
  });

  it('another type keeps what’s drawn, and the steps back through it', async () => {
    mount();
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const draft = () => useHazardDraftStore.getState().draft;
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    capture(43.63, -72.155);
    capture(43.631, -72.15);
    press('Done');
    press('Pick a different type');
    press('Thin ice');
    expect(draft()).toMatchObject({ drawKind: 'line', hazardType: 'thin_ice' });
    expect(screen.getByText(/long, through 2 points/)).toBeInTheDocument();
    press('Undo');
    expect(draft()).toMatchObject({ drawKind: 'line', hazardType: 'thin_ice' });
    expect(screen.getByText(/Traced with 1 point/)).toBeInTheDocument();
  });

  it('a stretch of shore left behind is said, and Undo has it back with its kind', async () => {
    mount();
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const draft = () => useHazardDraftStore.getState().draft;
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    press('Along the shore');
    capture(43.62, -72.158);
    capture(43.62, -72.145);
    press('Wider');
    const { shape, shore } = draft() ?? {};
    press('Pick a different type');
    expect(screen.getByText(/only goes with thin ice or open water/)).toBeInTheDocument();
    press('Shell ice');
    expect(draft()).toMatchObject({ drawKind: 'spot', shore: null, shape: { coord: null } });
    expect(screen.getByRole('status')).toHaveTextContent(/left out\. Undo brings it back\.$/);
    press('Undo');
    expect(draft()).toMatchObject({ hazardType: 'thin_ice', drawKind: 'shore', shape, shore });
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toBeInTheDocument();
    // Forward again is shell ice again, with nothing drawn: never shell ice in the shape of a shore.
    press('Redo');
    expect(draft()).toMatchObject({ hazardType: 'shell_area', drawKind: 'spot', shore: null });
    press('Undo');
    press('Undo');
    expect(draft()).toMatchObject({ hazardType: 'thin_ice', shore: { halfWidthMeters: 25 } });
  });

  it('one brought back by picking its kind again is a step to take back too', async () => {
    mount();
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const draft = () => useHazardDraftStore.getState().draft;
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    press('Along the shore');
    capture(43.62, -72.158);
    capture(43.62, -72.145);
    const { shape, shore } = draft() ?? {};
    press('Pick a different type');
    press('Shell ice');
    press('Pick a different type');
    press('Open water / lead');
    expect(draft()).toMatchObject({ hazardType: 'open_water', drawKind: 'shore', shape, shore });
    press('Undo');
    expect(draft()).toMatchObject({ hazardType: 'shell_area', drawKind: 'spot', shore: null });
    press('Undo');
    expect(draft()).toMatchObject({ hazardType: 'thin_ice', drawKind: 'shore', shape, shore });
  });

  it('what a handle does is the drawing’s next step, and what it’s doing is only shown', async () => {
    const { tap, state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    tap(43.63, -72.15);
    const drawn = () => state()?.drawing;
    const [from, to] = [
      { lat: 43.63, lng: -72.15 },
      { lat: 43.631, lng: -72.149 },
    ];
    act(() => drawn()?.edits.hold({ role: 'point', index: 0 }, to, from));
    expect(drawn()?.draft.shape).toMatchObject({ coord: to });
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({ coord: from });
    act(() => drawn()?.edits.drop());
    expect(drawn()?.draft.shape).toMatchObject({ coord: from });
    act(() => drawn()?.edits.move({ role: 'point', index: 0 }, to, from));
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({ coord: to });
    // Off the lake it isn't taken, and says so.
    act(() => drawn()?.edits.move({ role: 'point', index: 0 }, { lat: 43.7, lng: -72.15 }, to));
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({ coord: to });
    expect(toasts.toast).toHaveBeenLastCalledWith({ title: HAZARD_OFF_WATER_WORDS });
    act(() => drawn()?.edits.hold({ role: 'size' }, { lat: 43.633, lng: -72.149 }, to));
    expect(drawn()?.draft.shape).toMatchObject({ radiusMeters: expect.closeTo(222, 0) });
    act(() => drawn()?.edits.move({ role: 'size' }, { lat: 43.632, lng: -72.149 }, to));
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({
      radiusMeters: expect.closeTo(111, 0),
    });
    act(() => drawn()?.edits.resize(-1));
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({ radiusMeters: 100 });
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useHazardDraftStore.getState().draft?.shape).toMatchObject({ coord: from });
  });

  it('while it’s being sent, the drawing stays the one that was sent', async () => {
    let fail: (e: Error) => void = () => {};
    const create = vi.fn(() => new Promise((_, no) => (fail = no)));
    fakes.mutations.set('hazards:create', create);
    const { tap, state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    tap(43.63, -72.15);
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    const shape = () => useHazardDraftStore.getState().draft?.shape;
    const sent = shape();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    const [from, to] = [
      { lat: 43.63, lng: -72.15 },
      { lat: 43.631, lng: -72.149 },
    ];
    const edits = () => state()?.drawing?.edits;
    act(() => edits()?.hold({ role: 'point', index: 0 }, to, from));
    expect(state()?.drawing?.draft.shape).toEqual(sent);
    act(() => edits()?.move({ role: 'point', index: 0 }, to, from));
    act(() => edits()?.resize(1));
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(shape()).toEqual(sent);
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    await act(async () => fail(new Error('offline')));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    act(() => edits()?.move({ role: 'point', index: 0 }, to, from));
    expect(shape()).toMatchObject({ coord: to });
  });

  it('a held arrow key is one step, and an end of shore dropped far out isn’t taken', async () => {
    const { tap, state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    tap(43.62, -72.16);
    // The first end is there to see while the second is picked.
    expect(state()?.drawing?.draft.shore?.taps).toHaveLength(1);
    tap(43.62, -72.15);
    const edits = () => state()?.drawing?.edits;
    const end = { role: 'point', index: 1 } as const;
    const at = (lng: number) => ({ lat: 43.62, lng });
    act(() => edits()?.move(end, at(-72.149), at(-72.15), { more: false }));
    act(() => edits()?.move(end, at(-72.148), at(-72.149), { more: true }));
    act(() => edits()?.move(end, at(-72.147), at(-72.148), { more: true }));
    expect(useHazardDraftStore.getState().draft?.shore?.taps[1]?.lng).toBeCloseTo(-72.147, 6);
    act(() => edits()?.move(end, { lat: 43.63, lng: -72.15 }, at(-72.147)));
    expect(toasts.toast).toHaveBeenLastCalledWith({ title: SHORE_TOO_FAR_WORDS });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useHazardDraftStore.getState().draft?.shore?.taps[1]?.lng).toBeCloseTo(-72.15, 6);
  });

  it('a line of its last corner removed goes back to being drawn', async () => {
    const { tap, state } = mountFramed();
    fireEvent.click(await screen.findByRole('button', { name: 'Pressure ridge' }));
    tap(43.63, -72.15);
    act(() => state()?.drawing?.edits.tap({ lat: 43.631, lng: -72.15 }, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    act(() => state()?.drawing?.edits.remove(0));
    expect(state()?.capturing).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    for (const [lng, lat] of CORNERS) tap(lat, lng);
    act(() => state()?.drawing?.edits.close());
    expect(state()).toMatchObject({ capturing: false, mode: null });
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
      render(<RouterProvider router={router as never} />);
      const held = () => (window.history.state as { overlayEntry?: boolean }).overlayEntry === true;
      // The person's own: `history.back()` is the app's.
      const back = () => act(async () => History.prototype.back.call(window.history));

      fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
      fireEvent.click(screen.getByRole('button', { name: 'An area' }));
      for (const [lng, lat] of CORNERS) capture(lat, lng);
      await waitFor(() => expect(held()).toBe(true));
      await back();
      await waitFor(() =>
        expect(useHazardDraftStore.getState().draft).toMatchObject({ placing: false }),
      );
      expect(
        screen.getByText(/^About [\d,]+ ft across at its widest, with 3 corners\.$/),
      ).toBeInTheDocument();
      expect(window.location.search).toBe('?act=hazard');
      // A step back opens it again, and that's the map listening again.
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(held()).toBe(true));
      await back();
      expect(await screen.findByText(/^Drag a corner to move it/)).toBeInTheDocument();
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
    const { onClose } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    for (const [lng, lat] of CORNERS.slice(0, 2)) capture(lat, lng);
    act(() => activeMapHandlers().onExitMode?.());
    expect(onClose).not.toHaveBeenCalled();
    cleanup();
    mount();
    expect(
      await screen.findByText('Drawn with 2 corners — an area needs at least three.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveAttribute('aria-disabled');
    // The steps didn't come back with it, so its last corner is the step to take.
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep drawing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText(/^Drawn with 1 corner/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    // The third, then Done: the ring closes itself.
    const [lng, lat] = CORNERS[2] as [number, number];
    capture(lat, lng);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Post thin ice' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('along the shore: two clicks, then the toggle flips between the two ways round', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Open water / lead' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    expect(flowSpec()?.mode?.mode).toBe('Along the shore');
    capture(43.62, -72.16);
    capture(43.62, -72.14);
    expect(
      screen.getByText(/^Following about [\d,.]+ (ft|miles?) of shoreline\.$/),
    ).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Long way around' });
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Shortest distance' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Narrower' }));
    expect(screen.getByText(/out from the shoreline/)).toBeInTheDocument();
  });

  it('a drawing another way of drawing takes off the map is said to be, with the way back to it', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    // There was nothing drawn to lose.
    expect(screen.queryByText(/Undo brings it back/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'An area' }));
    for (const [lng, lat] of CORNERS) capture(lat, lng);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Along the shore' }));
    expect(
      screen.getByText('What you’d drawn is off the map. Undo brings it back.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText(/Undo brings it back/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Post thin ice' })).not.toHaveAttribute(
      'aria-disabled',
    );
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

  it('a crossing on a ridge that’s already up asks about the crossing alone', async () => {
    fakes.queries.set('hazards:listForBody', [
      { _id: 'h_ridge', status: 'active', type: 'pressure_ridge', geometryKind: 'line' },
    ]);
    mountFramed({ stacked: true });
    fireEvent.click(await screen.findByRole('button', { name: /^Ridge crossing/ }));
    const mark = (crossesHazardId?: string) =>
      act(() =>
        useHazardDraftStore.getState().updateDraft({
          note: 'by the point',
          ...(crossesHazardId !== undefined ? { crossesHazardId } : {}),
        }),
      );
    const ask = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      return screen.findByRole('alertdialog', { name: 'Discard this crossing?' });
    };
    mark();
    expect(await ask()).toHaveTextContent('What you marked and added here will be gone.');
    fireEvent.click(screen.getByRole('button', { name: 'Keep going' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    mark('h_ridge');
    expect(await ask()).toHaveTextContent(
      'Only the crossing will be gone. The pressure ridge you posted is on the map already, and stays there. Your report stays.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discard crossing' }));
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
          <HazardFlow waterBodyId="mascoma" instrument={{ onMapState: IGNORE }} onClose={vi.fn()} />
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
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'filed', hazardId: 'h_late' }),
      { open: false },
    );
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
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'filed', hazardId: 'h_old' }),
      { open: false },
    );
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

  it('tells its sheet when it went up as seen, for what comes after it', async () => {
    const onDone = vi.fn();
    const result = () => onDone.mock.lastCall?.[0];
    mount({ onDone });
    await draw();
    await sent();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(result()).toEqual({ outcome: 'filed', hazardId: 'h_new', type: 'thin_ice' });
    cleanup();
    mount({ onDone });
    await draw();
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    const { seenAt } = await sent();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
    expect(result()).toMatchObject({ seenAt, seen: { at: seenAt, exact: false } });
    cleanup();
    // In a report, when it was seen is the report's.
    mount({ onDone, stacked: true, seenAt: BOARD_NOON - HOUR });
    await draw();
    await sent();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(3));
    expect(result()).toMatchObject({ seenAt: BOARD_NOON - HOUR });
    expect(result()).not.toHaveProperty('seen');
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
    expect(screen.getByText('It isn’t that late yet. Put in the time you saw it.')).toBeVisible();
    seen(BOARD_NOON - 8 * 24 * HOUR);
    // Under the time itself, and by Post.
    expect(screen.getAllByText('Hazards can be posted up to a week after you saw them.')).toEqual([
      document.querySelector('[data-slot="hazard-seen-line"]'),
      document.querySelector('[data-slot="hazard-post-held"]'),
    ]);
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
      instrument: { onMapState },
      onDone,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    // The report sheet's opener records the start; stacked, the flow doesn't record it again.
    expect(fakes.capture).not.toHaveBeenCalledWith('hazard_flow_started', expect.anything());
    expect(useHazardDraftStore.getState().draft?.stackedInReport).toBe(true);
    expect(flowSpec()).toBeNull();
    const state = onMapState.mock.calls.at(-1)?.[0];
    expect(state).toMatchObject({ capturing: true, mode: { mode: 'Placing a spot' } });
    // Who'll see it, and when, is said once there's something to post, before it's posted.
    const said = () => document.querySelector('[data-slot="hazard-post-public"]');
    expect(said()).toBeNull();
    act(() => state.onCapture({ lat: 43.63, lng: -72.15 }));
    expect(said()).toHaveTextContent(
      'This goes on the map as soon as you post it, for everyone to see. It doesn’t wait for your report.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'filed', hazardId: 'h_stacked' }),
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
    mount({ stacked: true, instrument: { onMapState: vi.fn() } });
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
