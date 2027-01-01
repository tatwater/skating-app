import { openPostSheet } from '@skating/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import type { HazardFlowMapState } from '../actions/useHazardMap';
import { convexReact, fakes, resetFakes } from '../testMocks';
import type { HazardSheetFrameProps } from './HazardSheetFrame';

/** The photos the frame was last asked to start the hazard with. */
const frame = vi.hoisted(() => ({
  seeds: undefined as readonly File[] | undefined,
  bay: undefined as string | undefined,
}));

/**
 * A hazard stacked on the report, left half done by the browser's Back: the real flow and its real
 * store, since what must survive is theirs.
 */
vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 'me' }),
}));
vi.mock('convex/react', () => convexReact);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('../../photoPipeline', () => ({
  processPhoto: vi.fn(async (file: File) => ({ full: file, thumb: file })),
  uploadToStorage: vi.fn(async () => 'storage_1'),
}));
// The frame is a dialog around a map, tested on its own: here it is only somewhere for the flow to be,
// with a button for the map's press.
vi.mock('./HazardSheetFrame', async () => {
  const { HazardFlow } = await import('../actions/HazardFlow');
  let map: HazardFlowMapState | null = null;
  const instrument = {
    map: null,
    loaded: false,
    onMapState: (state: HazardFlowMapState | null) => {
      map = state;
    },
  };
  return {
    HazardSheetFrame: ({
      waterBodyId,
      subAreaId,
      onClose,
      onDone,
      seedPhotos,
      seenAt,
      drawnInReport,
      onStillThere,
    }: HazardSheetFrameProps) => {
      frame.seeds = seedPhotos;
      frame.bay = subAreaId;
      return (
        <div role="dialog" aria-label="Report a hazard">
          <button
            type="button"
            onClick={() => {
              if (map?.capturing) map.onCapture({ lat: 43.63, lng: -72.15 });
            }}
          >
            Tap the map
          </button>
          <HazardFlow
            waterBodyId={waterBodyId}
            stacked
            instrument={instrument}
            onClose={onClose}
            {...(onDone !== undefined ? { onDone } : {})}
            {...(seenAt !== undefined ? { seenAt } : {})}
            {...(drawnInReport !== undefined ? { drawnInReport } : {})}
            {...(onStillThere !== undefined ? { onStillThere } : {})}
          />
        </div>
      );
    },
  };
});

import { useHazardDraftOwnerBinding } from '@/lib/hazardDraftOwner';
import { getSheet, setSheet } from '@/lib/sheetStore';
import { carryHazard, StackedHazard } from './StackedHazard';
import { closeTopSheetLayer } from './sheetLayers';

const RING = [
  [-72.16, 43.62],
  [-72.14, 43.62],
  [-72.14, 43.64],
  [-72.16, 43.64],
  [-72.16, 43.62],
];
const initial = useHazardDraftStore.getState();

/** The page's life starts over: nothing in memory, whatever was stored still stored. */
function freshMemory() {
  useHazardDraftStore.setState(
    { ...initial, owner: null, bound: false, draft: null, restored: false, photoFiles: [] },
    true,
  );
}

beforeEach(() => {
  resetFakes();
  localStorage.clear();
  freshMemory();
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: {
      _id: 'mascoma',
      name: 'Mascoma Lake',
      polygon: { type: 'Polygon', coordinates: [RING] },
    },
  });
  fakes.queries.set('hazards:listForBody', []);
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:preview');
  globalThis.URL.revokeObjectURL = vi.fn();
});

/** The report under it, as far as this is concerned: a button, and the hazard it opens. */
function Opener({ photo, reportId = 'r1' }: { photo?: File; reportId?: string }) {
  useHazardDraftOwnerBinding();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Report a new hazard
      </button>
      {open ? (
        <StackedHazard
          waterBodyId="mascoma"
          reportId={reportId}
          container={null}
          onClose={() => setOpen(false)}
          {...(photo !== undefined ? { seedPhotos: [photo] } : {})}
        />
      ) : null}
    </>
  );
}

const sheet = () => screen.queryByRole('dialog', { name: 'Report a hazard' });
const back = () => act(() => void closeTopSheetLayer());
async function openHazard() {
  fireEvent.click(screen.getByText('Report a new hazard'));
  await screen.findByRole('dialog', { name: 'Report a hazard' });
}
const note = () => screen.getByRole('textbox', { name: 'Anything worth adding?' });

async function halfAnswer() {
  await openHazard();
  fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tap the map' }));
  fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
  fireEvent.change(note(), { target: { value: 'soft near the inlet' } });
}

describe('a hazard drawn for a day already over', () => {
  it.each([
    ['still being written, by its key', { kind: 'create' as const }],
    ['up already, by its id', { kind: 'edit' as const, reportId: 'rep-9' }],
  ])('takes the end time of the report it was opened from: one %s', async (_, mode) => {
    const endMs = Date.now() - 3 * 86_400_000;
    let id = 0;
    const post = openPostSheet(
      'body',
      { waterBodyId: 'mascoma', gpsWindow: { endMs } },
      Date.now(),
      () => `id${id++}`,
    );
    act(() => setSheet({ ...post, mode }));
    const create = vi.fn().mockResolvedValue('h1');
    fakes.mutations.set('hazards:create', create);
    render(<Opener reportId={post.reports[0]?.id ?? ''} />);
    await halfAnswer();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      seenAt: endMs,
      drawnInReport: mode.kind === 'edit' ? mode.reportId : post.reports[0]?.idempotencyKey,
    });
    act(() => setSheet(null));
  });
});

describe('the map a hazard is drawn on', () => {
  it('opens on the bay the report’s lake was found by', async () => {
    const post = openPostSheet('page', { waterBodyId: 'mascoma' }, Date.now(), () => 'r1');
    act(() => setSheet({ ...post, reports: post.reports.map((r) => ({ ...r, bayId: 'north' })) }));
    render(<Opener />);
    await openHazard();
    expect(frame.bay).toBe('north');
    act(() => setSheet(null));
  });
});

describe('the one already marked there', () => {
  it('is the report’s answer, to go with it and be dated by it: nothing is sent from here', async () => {
    const confirm = vi.fn().mockResolvedValue(null);
    const create = vi.fn().mockResolvedValue('h1');
    fakes.mutations.set('hazardConfirmations:confirm', confirm);
    fakes.mutations.set('hazards:create', create);
    fakes.queries.set('hazards:listForBody', [
      {
        _id: 'h_old',
        type: 'thin_ice',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72.15, 43.63] },
        radiusMeters: 25,
        bbox: { minLat: 43.6298, maxLat: 43.6302, minLng: -72.1503, maxLng: -72.1497 },
        firstReportedAt: 1,
        createdAt: 1,
        lastConfirmedAt: 1,
      },
    ]);
    // No day picked yet: the report doesn't know when this was.
    let id = 0;
    const post = openPostSheet('body', { waterBodyId: 'mascoma' }, Date.now(), () => `id${id++}`);
    act(() => setSheet(post));
    render(<Opener reportId={post.reports[0]?.id ?? ''} />);
    await halfAnswer();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm that one' }));
    await waitFor(() => expect(sheet()).toBeNull());
    const scalars = getSheet()?.reports[0]?.sheet.scalars;
    expect(scalars?.passedVerdicts).toEqual({ h_old: 'still_there' });
    // Somebody else's: not one this report put on the map.
    expect(scalars?.hazardIds).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    act(() => setSheet(null));
  });
});

it('a hazard added to a report that’s up is no unsaved change of it, and to a new one it is', () => {
  let id = 0;
  const post = openPostSheet('body', { waterBodyId: 'mascoma' }, Date.now(), () => `id${id++}`);
  const reportId = post.reports[0]?.id ?? '';
  for (const [mode, dirty] of [
    [{ kind: 'edit', reportId: 'r1' }, false],
    [{ kind: 'create' }, true],
  ] as const) {
    act(() => {
      setSheet({ ...post, mode });
      carryHazard(reportId, 'h1');
    });
    expect(getSheet()?.dirty).toBe(dirty);
    expect(getSheet()?.reports[0]).toMatchObject({ hazardsChanged: true });
  }
  act(() => setSheet(null));
});

describe('Back out of a hazard half told', () => {
  it('keeps every answer: the kind, the spot, its size, the words and the photo', async () => {
    render(<Opener />);
    await halfAnswer();
    const file = new File(['x'], 'crack.jpg', { type: 'image/jpeg' });
    act(() => useHazardDraftStore.getState().setPhotoFiles([file]));
    const before = useHazardDraftStore.getState().draft;
    back();
    await waitFor(() => expect(sheet()).toBeNull());

    await openHazard();
    expect(screen.getByText('Placed on the map.')).toBeInTheDocument();
    expect(note()).toHaveValue('soft near the inlet');
    expect(useHazardDraftStore.getState().draft).toEqual(before);
    expect(useHazardDraftStore.getState().photoFiles).toEqual([file]);
    expect(screen.getByRole('button', { name: 'Post thin ice' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('opened again from the same report photo, doesn’t take that photo twice', async () => {
    const file = new File(['x'], 'crack.jpg', { type: 'image/jpeg' });
    render(<Opener photo={file} />);
    await halfAnswer();
    expect(frame.seeds).toEqual([file]);
    act(() => useHazardDraftStore.getState().setPhotoFiles([file]));
    back();
    await openHazard();
    expect(frame.seeds).toEqual([]);
  });

  it('keeps the answers over a reload too', async () => {
    render(<Opener />);
    await halfAnswer();
    back();
    cleanup();
    freshMemory();
    render(<Opener />);
    await openHazard();
    expect(await screen.findByText('Placed on the map.')).toBeInTheDocument();
    expect(note()).toHaveValue('soft near the inlet');
  });

  it('left while the map was still asking, comes back with the map quiet and the kind kept', async () => {
    render(<Opener />);
    await openHazard();
    fireEvent.click(await screen.findByRole('button', { name: 'Thin ice' }));
    expect(useHazardDraftStore.getState().draft?.placing).toBe(true);
    back();
    expect(useHazardDraftStore.getState().draft).toMatchObject({
      hazardType: 'thin_ice',
      placing: false,
    });
  });

  it('a Post that lands after Back leaves the hazard opened since alone', async () => {
    let land: (id: string) => void = () => {};
    fakes.mutations.set(
      'hazards:create',
      vi.fn(() => new Promise<string>((resolve) => (land = resolve))),
    );
    render(<Opener />);
    await halfAnswer();
    fireEvent.click(screen.getByRole('button', { name: 'Post thin ice' }));
    await waitFor(() => expect(fakes.mutations.get('hazards:create')).toHaveBeenCalled());
    back();
    await waitFor(() => expect(sheet()).toBeNull());
    await openHazard();
    await act(async () => land('h1'));
    expect(sheet()).not.toBeNull();
  });
});
