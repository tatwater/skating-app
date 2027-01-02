import { api } from '@skating/convex/api';
import {
  type DraftPhoto,
  dropPhoto,
  limitRefusal,
  openPostSheet,
  POST_MAX_REPORTS,
  type PostSheet,
  postSheetForEdit,
  type ReportSheetState,
  removeReport,
  reportEndMs,
  type SheetReport,
  selectedValues,
  sheetReducer,
  updateReport,
} from '@skating/core';
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { Polygon } from 'geojson';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toastManager } from '@/components/kit/toast';
import { forgetAccountScoped } from '@/lib/accountScoped';
import { recordBodyOutline, resetBodyOutlinesForTests } from '@/lib/bodyOutlines';
import { endGpxRunsFor, gpxDrafts, resetGpxRunsForTests } from '@/lib/gpxRuns';
import * as sheetStore from '@/lib/sheetStore';
import {
  bindSheetOwner,
  clearStoredSheet,
  getSheet,
  getSheetResend,
  resendSheet,
  restoreStoredSheet,
  sendSheet,
  setSheet,
  throwSheetAway,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import { installFakeStore, reloadPage, stubObjectUrls } from '@/lib/sheetStore.fixtures';
import { resetSheetTracksForTests, sheetTracks } from '@/lib/sheetTracks';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import { convexReact, fakes, resetFakes } from '../testMocks';

/** The fake action for a function — the same one the component's `useAction` gets. */
const actionOf = convexReact.useAction;

const h = vi.hoisted(() => ({
  flow: null as null | Record<string, unknown>,
  pick: null as null | ((c: { lat: number; lng: number }) => void),
  convexQuery: vi.fn(),
  toast: vi.fn(),
  body: null as unknown,
  bodyAsked: vi.fn(),
  captured: vi.fn(),
  doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
  resized: new Set<() => void>(),
  panBy: vi.fn(),
}));

vi.mock('@sentry/tanstackstart-react', async (original) => ({
  ...(await original<typeof import('@sentry/tanstackstart-react')>()),
  captureException: h.captured,
}));
vi.mock('@/lib/env', async (original) => {
  const real = await original<typeof import('@/lib/env')>();
  return { ...real, isConfigured: { ...real.isConfigured, sentry: true } };
});
vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));
vi.mock('convex/react', () => ({
  ...convexReact,
  useConvex: () => ({ query: h.convexQuery }),
}));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (...args: unknown[]) => h.toast(...args),
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
// The hazard sheet's Back guard, with no router to mount here; its own tests cover it.
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useBlocker: () => {},
}));
vi.mock('../actions/HazardFlow', () => ({
  HazardFlow: (p: Record<string, unknown>) => {
    h.flow = p;
    return <p>hazard questions</p>;
  },
}));
vi.mock('./useSheetBody', () => ({
  useSheetBody: (id: string | undefined) => {
    h.bodyAsked(id);
    return h.body;
  },
}));
vi.mock('./InstrumentMap', async () => {
  const { useEffect } = await import('react');
  return {
    InstrumentMap: ({
      label,
      onPick,
      onMap,
      children,
    }: {
      label: string;
      onPick: (c: { lat: number; lng: number }) => void;
      onMap?: (m: unknown) => void;
      children?: React.ReactNode;
    }) => {
      h.pick = onPick;
      useEffect(() => {
        onMap?.({
          project: ([lng, lat]: [number, number]) => ({ x: lng, y: lat }),
          unproject: ([x, y]: [number, number]) => ({ lng: x, lat: y }),
          getContainer: () => ({ clientWidth: 600, clientHeight: 400 }),
          getCenter: () => ({ lng: 0, lat: 0 }),
          on: (type: string, listener: () => void) => {
            if (type === 'resize') h.resized.add(listener);
          },
          off: (_type: string, listener: () => void) => void h.resized.delete(listener),
          panBy: h.panBy,
          doubleClickZoom: h.doubleClickZoom,
        });
      }, [onMap]);
      return (
        <section aria-label={label} data-testid="instrument">
          {children}
        </section>
      );
    },
  };
});

import { BOARD_NOON } from '@/test/boardNow';
import { HazardSheetHost } from '../actions/HazardSheetHost';
import { AnotherReport, addAnotherVisit, addDifferentLake } from './AnotherReport';
import {
  type ConsoleMode,
  ConsoleModeProvider,
  useConsoleMode,
  useMapQuestion,
} from './ConsoleMode';
import { GooglePhotosSlot, missedWords } from './GooglePhotos';
import {
  GPX_READ_MS,
  GPX_SEND_MS,
  GpxImport,
  GpxImportView,
  ingestMessage,
  seedFromTrack,
} from './GpxImport';
import { HazardSheetFrame } from './HazardSheetFrame';
import { useInstrumentHeld } from './instrumentLease';
import { MovedNotes } from './MovedNotes';
import { addSheetPhotos, PhotoSorter } from './PhotoSorter';
import { PhotoTileMenu } from './PhotoTileMenu';
import { carryHazard, StackedHazard } from './StackedHazard';
import { SHEET_FRAME } from './sheetFrame';
import { lakeIsTracks, setReportBody, withLake } from './sheetModel';
import { SheetContainerProvider, type TakesFiles } from './sheetSlots';
import { WhichLakeCards } from './WhichLakeCards';

/**
 * ⚠ **Noon in the runner's own zone, not the NH instant** (`BOARD_NOON`, not `BOARD_NOW_NH`).
 *
 * `PhotoSorter` groups a pool into tabs by each photo's **local date**, and its line names the
 * result ("on two lakes" against "over two days"), so the fixtures below — `NOW - 3 h` and
 * `NOW - 1 h` — have to land on the same local date as `NOW`. Pinned to 16:52 UTC this file read
 * 01:52 local on a UTC+9 runner, which put the 3-hours-ago photo on the day before and turned CI
 * red in exactly the window `boardNow.ts` describes. Noon leaves ~12 h of headroom either side.
 * Nothing here asserts an absolute clock or calendar string, so the zone-naive constant is the
 * right one.
 */
const NOW = BOARD_NOON;
let seq = 0;
const mint = () => `m-${++seq}`;
const POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.6],
    ],
  ],
};

beforeEach(() => {
  resetGpxRunsForTests();
  window.localStorage.clear();
  stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  resetFakes();
  h.flow = null;
  h.pick = null;
  h.convexQuery = vi.fn();
  h.toast.mockReset();
  h.captured.mockReset();
  forgetAccountScoped();
  h.body = { name: 'Mascoma Lake', polygon: POLY, bays: [], putIns: [], parking: [], hazards: [] };
  useHazardDraftStore.setState({ bound: false, draft: null, photoFiles: [] });
});

function lakeSheet(): PostSheet {
  return openPostSheet('body', { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' }, NOW, mint);
}

function SheetProbe({ onSheet }: { onSheet: (p: PostSheet | null) => void }) {
  onSheet(useSheet());
  return null;
}

// ── 5.10.1 / 3.1–3.8: the hazard sheet frame ──────────────────────────────────────────────────

describe('HazardSheetFrame', () => {
  type MapState = {
    mode: { mode: string; line?: string; step?: string } | null;
    draft: { key: string; data: GeoJSON.FeatureCollection } | null;
    capturing: boolean;
    onCapture: (c: unknown) => void;
    onExitMode: () => void;
    onLeave: () => void;
  };
  const instrumentOf = () => h.flow?.instrument as { onMapState: (s: MapState | null) => void };

  it('stands as a sheet: the lake on the left, J’s flow on the right, its map state drawn', async () => {
    const onClose = vi.fn();
    render(<HazardSheetFrame waterBodyId="mascoma" onClose={onClose} />);
    const dialog = await screen.findByRole('dialog', { name: 'Report a hazard' });
    expect(within(dialog).getAllByText('Mascoma Lake').length).toBeGreaterThan(0);
    expect(within(dialog).getByText('hazard questions')).toBeInTheDocument();
    expect(dialog).toHaveClass(...SHEET_FRAME.split(' '));
    expect(h.flow).toMatchObject({ waterBodyId: 'mascoma', stacked: false, onClose });
    const onCapture = vi.fn();
    const onExitMode = vi.fn();
    const onLeave = vi.fn();
    act(() =>
      instrumentOf().onMapState({
        mode: { mode: 'Placing a spot', line: 'Click the water where it is', step: '1 of 1' },
        draft: {
          key: 'k',
          data: {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties: {} },
              { type: 'Feature', geometry: POLY, properties: {} },
            ],
          },
        },
        capturing: true,
        onCapture,
        onExitMode,
        onLeave,
      }),
    );
    expect(screen.getByText('Placing a spot')).toBeInTheDocument();
    // The shading, and none of the points: those are the drawing's own handles.
    expect(document.querySelector('[data-slot="instrument-draft"] path')).not.toBeNull();
    expect(document.querySelector('[data-slot="instrument-draft"] circle')).toBeNull();
    // The pane takes another size, and what was drawn is brought back into it.
    expect(h.panBy).not.toHaveBeenCalled();
    act(() => {
      for (const heard of h.resized) heard();
    });
    expect(h.panBy).toHaveBeenCalledOnce();
    // Two quick taps are two points while it listens, and never a zoom.
    expect(h.doubleClickZoom.disable).toHaveBeenCalledOnce();
    act(() => h.pick?.({ lat: 43.65, lng: -72.15 }));
    expect(onCapture).toHaveBeenCalledWith({ lat: 43.65, lng: -72.15 }, expect.any(Number));

    // The mode bar's button is the drawing's way out.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onExitMode).toHaveBeenCalledOnce();
    expect(onLeave).not.toHaveBeenCalled();
    // An Esc the flow leaves alone, and the sheet's Close, are the flow's own way out.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(onLeave).toHaveBeenCalledOnce());
    fireEvent.click(dialog.querySelector('[data-attr="hazard-sheet-close"]') as HTMLElement);
    expect(onLeave).toHaveBeenCalledTimes(2);
    expect(onExitMode).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('tells its chrome while the flow is placing, so a narrow frame gives the map more room', async () => {
    render(<HazardSheetFrame waterBodyId="mascoma" onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: 'Report a hazard' });
    const lake = within(dialog).getByRole('region', { name: 'The lake' });
    expect(lake).not.toHaveAttribute('data-placing');
    act(() =>
      useHazardDraftStore.setState({ draft: { waterBodyId: 'mascoma', placing: true } as never }),
    );
    expect(lake).toHaveAttribute('data-placing', '');
  });

  it('hands the focus back to whatever opened it when one Esc closes it', async () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Report a hazard
          </button>
          {open && <HazardSheetFrame waterBodyId="mascoma" onClose={() => setOpen(false)} />}
        </>
      );
    }
    const user = userEvent.setup();
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Report a hazard' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Report a hazard' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('a click is nobody’s while the flow isn’t placing; Close leaves before the flow is ready', async () => {
    const onClose = vi.fn();
    render(<HazardSheetFrame waterBodyId="mascoma" onClose={onClose} />);
    await screen.findByRole('dialog');
    act(() => h.pick?.({ lat: 1, lng: 1 }));
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('a ridge or a crack that has just gone up', () => {
    const filed = (type: string, how = { open: true }, when: object = {}) =>
      act(() =>
        (h.flow as { onDone: (r: unknown, how: unknown) => void }).onDone(
          { outcome: 'filed', hazardId: 'h1', type, ...when },
          how,
        ),
      );
    const question = () => screen.queryByRole('heading', { name: 'Did you get across it?' });

    it('is asked about, and the crossing starts on the same map', async () => {
      const [onClose, onDone] = [vi.fn(), vi.fn()];
      render(<HazardSheetFrame waterBodyId="mascoma" onClose={onClose} onDone={onDone} />);
      await screen.findByRole('dialog');
      filed('wet_crack');
      expect(onDone).toHaveBeenLastCalledWith(expect.objectContaining({ hazardId: 'h1' }), {
        open: false,
        asking: true,
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(question()).toHaveFocus();
      expect(screen.getByText(/^Your crack is posted\./)).toBeInTheDocument();
      // Never a word that it can be crossed now.
      expect(screen.getByText(/never says anyone\s+still can\.$/)).toBeInTheDocument();
      expect(screen.queryByText('hazard questions')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Mark where someone crossed' }));
      expect(screen.getByText('hazard questions')).toBeInTheDocument();
      expect(useHazardDraftStore.getState().draft).toMatchObject({
        waterBodyId: 'mascoma',
        hazardType: 'ridge_crossing',
        drawKind: 'spot',
        placing: true,
      });
      // The crossing itself is the end of it.
      filed('ridge_crossing');
      expect(question()).toBeNull();
      expect(onDone).toHaveBeenLastCalledWith(expect.anything(), { open: true });
    });

    it('is asked of nobody who has left, of nothing nobody crosses, and of no old one', async () => {
      const onClose = vi.fn();
      render(<HazardSheetFrame waterBodyId="mascoma" onClose={onClose} />);
      await screen.findByRole('dialog');
      filed('pressure_ridge', { open: false });
      expect(question()).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      filed('thin_ice');
      expect(question()).toBeNull();
      expect(onClose).toHaveBeenCalledOnce();
      // A crossing from then would be off the map already.
      filed('pressure_ridge', { open: true }, { seenAt: Date.now() - 4 * 86_400_000 });
      expect(question()).toBeNull();
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('carries when the ridge was seen to the crossing, as they said it or as it went', async () => {
      const mark = () =>
        fireEvent.click(screen.getByRole('button', { name: 'Mark where someone crossed' }));
      const draft = () => useHazardDraftStore.getState().draft;
      render(<HazardSheetFrame waterBodyId="mascoma" onClose={vi.fn()} />);
      await screen.findByRole('dialog');
      const at = Date.now() - 86_400_000;
      // Their own answer, still theirs to change.
      filed('pressure_ridge', { open: true }, { seenAt: at, seen: { at, exact: true } });
      mark();
      expect(draft()?.seen).toEqual({ at, exact: true });
      expect(draft()?.startedAt).toBeGreaterThan(at);
      // A draft left since yesterday went up as seen then, and so does the crossing.
      filed('pressure_ridge', { open: true }, { seenAt: at });
      mark();
      expect(draft()).toMatchObject({ startedAt: at });
      expect(draft()).not.toHaveProperty('seen');
      // One seen as it was posted says nothing of when, and nor does this.
      filed('pressure_ridge');
      mark();
      expect(draft()?.startedAt).toBeGreaterThan(at);
      expect(draft()).not.toHaveProperty('seen');
    });
  });

  it('waits for the lake before it draws a map', async () => {
    h.body = null;
    render(<HazardSheetFrame waterBodyId="mascoma" onClose={vi.fn()} />);
    expect(await screen.findByText('Drawing the lake…')).toBeInTheDocument();
    expect(screen.queryByTestId('instrument')).toBeNull();
  });

  it('stacked: inside the report’s element, holding the GL slot, seeding its photos once', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const seen: boolean[] = [];
    function Held() {
      seen.push(useInstrumentHeld());
      return null;
    }
    const photo = new File(['x'], 'ice.jpg');
    const { unmount } = render(
      <>
        <Held />
        <HazardSheetFrame
          waterBodyId="mascoma"
          stacked
          container={host}
          onClose={vi.fn()}
          seedPhotos={[photo]}
        />
      </>,
    );
    await waitFor(() => expect(host.querySelector('[data-slot="hazard-sheet"]')).not.toBeNull());
    expect(host.querySelector('[data-stacked]')).not.toBeNull();
    expect(h.flow).toMatchObject({ stacked: true });
    await waitFor(() => expect(seen.at(-1)).toBe(true));
    // The flow's draft for this lake arrives: the seed lands, once.
    act(() =>
      useHazardDraftStore.setState({
        bound: true,
        draft: { waterBodyId: 'mascoma' } as never,
        photoFiles: [],
      }),
    );
    await waitFor(() => expect(useHazardDraftStore.getState().photoFiles).toEqual([photo]));
    act(() => useHazardDraftStore.setState({ draft: { waterBodyId: 'mascoma', x: 1 } as never }));
    expect(useHazardDraftStore.getState().photoFiles).toHaveLength(1);
    unmount();
    host.remove();
  });
});

describe('HazardSheetHost (?act=hazard)', () => {
  it('opens the frame, and steps aside while a report sheet has the page', async () => {
    const { rerender } = render(
      <HazardSheetHost
        waterBodyId="mascoma"
        subAreaId="north"
        reportOpen={false}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole('dialog', { name: 'Report a hazard' });
    expect(h.flow).toMatchObject({ subAreaId: 'north' });
    rerender(<HazardSheetHost waterBodyId="mascoma" reportOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('StackedHazard (5.10.1)', () => {
  it('a hazard filed from a Report rides on it; a nearby one confirmed does not', async () => {
    const post = lakeSheet();
    const reportId = post.reports[0]?.id as string;
    setSheet(post);
    const onClose = vi.fn();
    const onFiled = vi.fn();
    render(
      <StackedHazard
        waterBodyId="mascoma"
        reportId={reportId}
        container={null}
        onClose={onClose}
        onFiled={onFiled}
      />,
    );
    await screen.findByRole('dialog');
    const done = h.flow?.onDone as (
      r: { outcome: string; hazardId: string; type?: string },
      how: { open: boolean },
    ) => void;
    act(() => done({ outcome: 'confirmed', hazardId: 'old' }, { open: true }));
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.sheet.scalars.hazardIds).toEqual([]);
    expect(onFiled).not.toHaveBeenCalled();
    act(() => done({ outcome: 'filed', hazardId: 'h1' }, { open: true }));
    act(() => carryHazard(reportId, 'h1'));
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.sheet.scalars.hazardIds).toEqual(['h1']);
    expect((sheet as PostSheet | null)?.reports[0]?.hazardsChanged).toBe(true);
    expect(onFiled).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
    // Filed, and the sheet stays to ask who got across it: what a filing takes with it (a photo's own
    // tile, which is what opened this) goes only when the sheet does.
    act(() => done({ outcome: 'filed', hazardId: 'h1', type: 'pressure_ridge' }, { open: true }));
    expect(onFiled).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'No, I’m done' }));
    expect(onFiled).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(3);
    // A Post that lands after the skater left still rides on the report, but closes nothing: the
    // opener may have shown another hazard sheet since.
    act(() => done({ outcome: 'filed', hazardId: 'h2' }, { open: false }));
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.sheet.scalars.hazardIds).toEqual(['h1', 'h2']);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

// ── 5.16 / 5.17: Another report ───────────────────────────────────────────────────────────────

describe('Another report', () => {
  it('adds the same lake after the Report it is about, or a blank one for another lake', () => {
    const post = lakeSheet();
    const first = post.reports[0]?.id as string;
    const same = addAnotherVisit(post, first, NOW, mint);
    expect(same?.post.reports.map((r) => r.bodyName)).toEqual(['Mascoma Lake', 'Mascoma Lake']);
    expect(same?.post.reports[1]?.id).toBe(same?.reportId);
    expect(same?.post.dirty).toBe(true);
    // Another visit's map opens on the bay the first one's did, and another lake's doesn't.
    const bayed = updateReport(post, first, (r) => ({ ...r, bayId: 'north' }));
    expect(addAnotherVisit(bayed, first, NOW, mint)?.post.reports[1]?.bayId).toBe('north');
    expect(addDifferentLake(bayed, NOW, mint).post.reports[1]?.bayId).toBeUndefined();
    expect(addAnotherVisit(post, 'nope', NOW, mint)).toBeNull();
    const blank = openPostSheet('page', {}, NOW, mint);
    expect(addAnotherVisit(blank, blank.reports[0]?.id as string, NOW, mint)).toBeNull();
    const other = addDifferentLake(post, NOW, mint);
    expect(other.post.reports[1]?.sheet.waterBodyId).toBeUndefined();
  });

  it('starts the next with how the last was seen and its day, whichever way it’s added', () => {
    const post = updateReport(lakeSheet(), lakeSheet().reports[0]?.id ?? '', (r) => r);
    const answered = {
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: [
          { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' } as const,
          { type: 'select', field: 'quality', key: 'fair', value: 'fair' } as const,
          {
            type: 'select',
            field: 'endTime',
            key: 'chosen',
            value: { ms: NOW - 30 * 3_600_000, precision: 'minute' },
          } as const,
        ].reduce((sheet, action) => sheetReducer(sheet, action), r.sheet),
      })),
    };
    const first = answered.reports[0]?.id as string;
    const added = [
      addAnotherVisit(answered, first, NOW, mint)?.post,
      addDifferentLake(answered, NOW, mint).post,
      withLake(answered, { waterBodyId: 'morey', name: 'Lake Morey' }, NOW, mint),
    ];
    const day = (ms: number) => new Date(ms).toDateString();
    for (const next of added) {
      const sheet = next?.reports[1]?.sheet as ReportSheetState;
      expect(selectedValues(sheet, 'observedFrom')).toEqual(['shore']);
      expect(day(sheet.endDayMs ?? 0)).toBe(day(NOW - 30 * 3_600_000));
      expect(selectedValues(sheet, 'endTime')).toEqual([]);
      expect(selectedValues(sheet, 'quality')).toEqual([]);
    }
  });

  it('the menu adds a Report and opens its tab, by keyboard', async () => {
    const post = lakeSheet();
    setSheet(post);
    const onAdded = vi.fn();
    const user = userEvent.setup();
    render(<AnotherReport activeReportId={post.reports[0]?.id as string} onAdded={onAdded} />);
    const trigger = screen.getByRole('button', { name: /Another report/ });
    trigger.focus();
    await user.keyboard('{Enter}');
    const same = await screen.findByRole('menuitem', { name: /^Mascoma Lake, another time/ });
    expect(screen.getByText('A second visit to the lake this report is about')).toBeInTheDocument();
    await user.click(same);
    expect(onAdded).toHaveBeenCalledTimes(1);
    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: /^A different lake/ }));
    expect(onAdded).toHaveBeenCalledTimes(2);
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports).toHaveLength(3);
  });

  it('cannot offer the same lake before there is one', async () => {
    const blank = openPostSheet('page', {}, NOW, mint);
    setSheet(blank);
    render(<AnotherReport activeReportId={blank.reports[0]?.id as string} onAdded={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /Another report/ }));
    expect(
      await screen.findByRole('menuitem', { name: /^This lake, another time/ }),
    ).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Another report, on a post that’s filling up', () => {
  const holding = (reports: number): PostSheet => {
    let post = lakeSheet();
    while (post.reports.length < reports) post = addDifferentLake(post, NOW, mint).post;
    return post;
  };
  const draw = (post: PostSheet, variant?: 'icon') => {
    setSheet(post);
    const onAdded = vi.fn();
    render(
      <AnotherReport
        activeReportId={post.reports[0]?.id as string}
        onAdded={onAdded}
        {...(variant !== undefined ? { variant } : {})}
      />,
    );
    return onAdded;
  };

  it('says nothing of the limit itself, which the note beside it has', async () => {
    draw(holding(POST_MAX_REPORTS - 1));
    await userEvent.click(screen.getByRole('button', { name: 'Another report' }));
    expect(await screen.findByRole('menu')).not.toHaveTextContent(String(POST_MAX_REPORTS));
  });

  it('is no button at all once the post is full', () => {
    draw(holding(POST_MAX_REPORTS));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('adds nothing when the last of the room went while its menu was open', async () => {
    const onAdded = draw(holding(POST_MAX_REPORTS - 1));
    await userEvent.click(screen.getByRole('button', { name: /Another report/ }));
    const other = await screen.findByRole('menuitem', { name: /^A different lake/ });
    // A track lands between the press and the add: the store has moved on, the menu hasn't yet.
    let after: PostSheet | null = null;
    updateSheet((p) => addDifferentLake(p, NOW, mint).post);
    fireEvent.click(other);
    render(<SheetProbe onSheet={(p) => (after = p)} />);
    expect((after as PostSheet | null)?.reports).toHaveLength(POST_MAX_REPORTS);
    expect(onAdded).not.toHaveBeenCalled();
  });
});

// ── 5.2: GPX import ───────────────────────────────────────────────────────────────────────────

/** A GPX file; `zoneless` writes its times without the `Z` some exporters leave off. */
function gpxText(points: number, minutesAgo: number, zoneless = false): string {
  const start = NOW - minutesAgo * 60_000;
  const time = (ms: number) => new Date(ms).toISOString().slice(0, zoneless ? -1 : undefined);
  const pts = Array.from(
    { length: points },
    (_, i) =>
      `<trkpt lat="${(43.62 + i * 0.0003).toFixed(5)}" lon="${(-72.15 + i * 0.0002).toFixed(5)}"><time>${time(start + i * 60_000)}</time></trkpt>`,
  ).join('');
  return `<gpx><trk><trkseg>${pts}</trkseg></trk></gpx>`;
}
const gpxFile = (points = 30, minutesAgo = 90, zoneless = false) =>
  new File([gpxText(points, minutesAgo, zoneless)], 'skate.gpx');

describe('GPX import (flag on)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  it('seeds the lake and the times where the sheet is blank, never over an answer', () => {
    const blank = openPostSheet('page', {}, NOW, mint);
    const id = blank.reports[0]?.id as string;
    const seeded = seedFromTrack(
      blank,
      id,
      'a1',
      { startTime: 100, endTime: 200 },
      {
        waterBodyId: 'mascoma',
        name: 'Mascoma Lake',
      },
    );
    const r = seeded.reports[0];
    expect(r).toMatchObject({
      activityId: 'a1',
      bodyName: 'Mascoma Lake',
      trackBodyId: 'mascoma',
    });
    expect(lakeIsTracks(r as never)).toBe(true);
    expect(selectedValues(r?.sheet as never, 'endTime')[0]).toEqual({ ms: 200, precision: 'gps' });
    expect(r?.sheet.scalars.skateStartTime).toBe(100);
    // Already answered: the end and the lake stay as they are.
    const again = seedFromTrack(
      seeded,
      id,
      'a2',
      { startTime: 1, endTime: 2 },
      {
        waterBodyId: 'other',
        name: 'Other',
      },
    );
    expect(reportEndMs(again.reports[0] as never)).toBe(200);
    expect(again.reports[0]?.bodyName).toBe('Mascoma Lake');
    // A length given beside a phone's guess is counted back from the track's end, not the guess's.
    const guessed = updateReport(blank, id, (r) => ({
      ...r,
      sheet: [
        {
          type: 'select',
          field: 'endTime',
          key: 'pinned',
          value: { ms: 10_000, precision: 'minute' },
          defaulted: true,
        } as const,
        { type: 'giveLength', startMs: 9_940, ms: 60 } as const,
      ].reduce(sheetReducer, r.sheet),
    }));
    const tracked = seedFromTrack(guessed, id, 'a4', { startTime: 100, endTime: 200 }, null);
    expect(tracked.reports[0]?.sheet.scalars.skateStartTime).toBe(140);
    // On no lake we know: the lake is the author's to pick, and to change.
    const nowhere = seedFromTrack(blank, id, 'a3', { startTime: 100, endTime: 200 }, null);
    expect(lakeIsTracks(nowhere.reports[0] as never)).toBe(false);
    const picked = setReportBody(nowhere, id, { waterBodyId: 'other', name: 'Other' });
    expect(lakeIsTracks(picked.reports[0] as never)).toBe(false);
    expect(seedFromTrack(blank, 'nope', 'a', { startTime: 1, endTime: 2 }, null)).toBe(blank);
  });

  it('shows the server’s refusal verbatim', () => {
    expect(ingestMessage(new ConvexError('That skate is more than 7 days old.'))).toBe(
      'That skate is more than 7 days old.',
    );
    expect(ingestMessage(new Error('network'))).toMatch(/Couldn't import that track/);
  });

  it('reads, thins and ingests a picked file, then lands the track on the Report', async () => {
    vi.useRealTimers();
    const blank = openPostSheet('page', {}, Date.now(), mint);
    setSheet(blank);
    const id = blank.reports[0]?.id as string;
    const ingest = vi.fn().mockResolvedValue('act_1');
    fakes.mutations.set('gpsActivities:ingestTrack', ingest);
    h.convexQuery.mockResolvedValue([
      { activityId: 'act_1', waterBodyId: 'mascoma', waterBodyName: 'Mascoma Lake' },
    ]);
    const onImported = vi.fn();
    render(<GpxImport reportId={id} onImported={onImported} />);
    const input = screen.getByLabelText('A GPX file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [gpxFile(30, 90)] } });
    await waitFor(() => expect(onImported).toHaveBeenCalled());
    expect(ingest.mock.calls[0]?.[0]).toMatchObject({ provider: 'gpx' });
    expect(fakes.capture).toHaveBeenCalledWith('gpx_import_started');
    expect(fakes.capture).toHaveBeenCalledWith('gpx_import_completed', {
      point_count_bucket: '1-99',
    });
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]).toMatchObject({
      activityId: 'act_1',
      bodyName: 'Mascoma Lake',
    });
    // Its points stay in the tab with their minutes, for the photos (D478); the server got none.
    const held = sheetTracks().act_1 ?? [];
    expect(held.length).toBeGreaterThan(1);
    expect(held.every((p) => Number.isFinite(p.timestamp))).toBe(true);
    expect(ingest.mock.calls[0]?.[0]).not.toHaveProperty('points');
  });

  it('imports a file whose times name no zone, and holds none of its points for the photos (D478)', async () => {
    vi.useRealTimers();
    resetSheetTracksForTests();
    const blank = openPostSheet('page', {}, Date.now(), mint);
    setSheet(blank);
    const id = blank.reports[0]?.id as string;
    fakes.mutations.set('gpsActivities:ingestTrack', vi.fn().mockResolvedValue('act_9'));
    h.convexQuery.mockResolvedValue([]);
    const onImported = vi.fn();
    render(<GpxImport reportId={id} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('A GPX file'), {
      target: { files: [gpxFile(30, 90, true)] },
    });
    await waitFor(() => expect(onImported).toHaveBeenCalled());
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.activityId).toBe('act_9');
    // Its times were read in this browser's zone, a guess: nothing places a photo along it.
    expect(sheetTracks()).toEqual({});
  });

  it('says what was wrong with the file, or what the server refused, in a toast and nowhere else', async () => {
    vi.useRealTimers();
    const post = openPostSheet('page', {}, Date.now(), mint);
    setSheet(post);
    const ingest = vi.fn().mockRejectedValue(new ConvexError('That skate is in the future.'));
    fakes.mutations.set('gpsActivities:ingestTrack', ingest);
    render(<GpxImport reportId={post.reports[0]?.id as string} onImported={vi.fn()} />);
    const input = screen.getByLabelText('A GPX file');
    fireEvent.change(input, { target: { files: [new File(['<html/>'], 'x.gpx')] } });
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
    expect(h.toast).toHaveBeenLastCalledWith({
      title: "That file isn't a GPX track with times in it.",
      tone: 'bad',
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled(),
    );
    fireEvent.drop(screen.getByRole('group', { name: 'Import a GPX file' }), {
      dataTransfer: { files: [gpxFile()] },
    });
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(2));
    expect(h.toast).toHaveBeenLastCalledWith({
      title: 'That skate is in the future.',
      tone: 'bad',
    });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(input, { target: { files: [] } });
    expect(ingest).toHaveBeenCalledTimes(1);
  });
});

/**
 * A server that answers when told to. `h.toast` hears the toasts; each file's activity is its own,
 * and on Crystal Lake unless said.
 */
function slowServer() {
  vi.useRealTimers();
  const asked: {
    answer: (id: string) => void;
    refuse: (words: string) => void;
    fail: () => void;
  }[] = [];
  type Sent = { startTime: number; endTime: number };
  const took: (Sent & Record<string, unknown>)[] = [];
  const ingest = vi.fn(
    ({ startTime, endTime }: Sent) =>
      new Promise((resolve, reject) =>
        asked.push({
          answer: (activityId) => {
            took.push({
              activityId,
              startTime,
              endTime,
              waterBodyId: 'crystal',
              waterBodyName: 'Crystal Lake',
            });
            resolve(activityId);
          },
          refuse: (words) => reject(new ConvexError(words)),
          fail: () => reject(new Error('network')),
        }),
      ),
  );
  fakes.mutations.set('gpsActivities:ingestTrack', ingest);
  // The author's own activities: what it has taken in lately (`listMine`), and any they ask for by id.
  const older: Sent[] = [];
  h.convexQuery.mockImplementation(async (_ref: unknown, args: object) =>
    'activityIds' in args ? older : [...took],
  );
  return {
    ingest,
    /** One it has already, from a watch say, too long ago for the author's newest few. */
    has: (activityId: string, startTime: number, endTime: number) =>
      void older.push({ activityId, startTime, endTime } as Sent),
    asked: async (n: number) => {
      await waitFor(() => expect(asked).toHaveLength(n));
    },
    answer: (i: number, id: string) => act(async () => asked[i]?.answer(id)),
    refuse: (i: number, words: string) => act(async () => asked[i]?.refuse(words)),
    fail: (i: number) => asked[i]?.fail(),
  };
}
const OWN = 'That track is on Crystal Lake, so it has its own report.';
const FUTURE = 'That skate is in the future.';
const LATE =
  "That track came in too late to go on its report, so it isn't on one. Add the file to a new report to use it.";
const toasts = () => h.toast.mock.calls.map(([t]) => t);
const reportsNow = () => getSheet()?.reports ?? [];
const give = (...files: File[]) =>
  fireEvent.drop(screen.getByRole('group', { name: 'Import a GPX file' }), {
    dataTransfer: { files },
  });
const named = (name: string, minutesAgo = 90) => new File([gpxText(30, minutesAgo)], name);
/** An empty Post up, and the import on its one Report. */
const openWith = (over: Partial<Parameters<typeof GpxImport>[0]> = {}) => {
  const post = openPostSheet('page', {}, Date.now(), mint);
  setSheet(post);
  const id = post.reports[0]?.id as string;
  const view = render(<GpxImport reportId={id} onImported={vi.fn()} {...over} />);
  return { id, view };
};
const pickLake = (id: string, waterBodyId: string) =>
  act(() => updateSheet((p) => setReportBody(p, id, { waterBodyId, name: waterBodyId })));
/** An edit of a published report takes the screen; the draft waits in the stored record. */
const openAnEdit = () =>
  act(() =>
    setSheet(
      postSheetForEdit(
        { reportId: 'rep', waterBodyId: 'morey', skateEndTime: 1, photoIds: [] },
        null,
        Date.now(),
        mint,
      ),
    ),
  );
const backToTheDraft = async () => {
  await act(async () => {
    setSheet(null);
    const stored = await restoreStoredSheet(Date.now());
    if (stored !== null) setSheet(stored.sheet, stored.attempt, stored.resendArmed);
  });
};

describe('a GPX file answered after the author has moved on', () => {
  it('keeps the reading with its Report, and says a refusal once, wherever they are', async () => {
    const server = slowServer();
    const { id, view } = openWith();
    give(gpxFile());
    await server.asked(1);
    expect(screen.getByRole('button', { name: 'Reading the track…' })).toBeInTheDocument();
    view.rerender(<GpxImport reportId="two" onImported={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
    view.unmount();
    openAnEdit();
    await server.refuse(0, FUTURE);
    await waitFor(() => expect(toasts()).toEqual([{ title: FUTURE, tone: 'bad' }]));
    await backToTheDraft();
    render(<GpxImport reportId={id} onImported={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(toasts()).toHaveLength(1);
  });

  it('lands on its Report while an edit is up, and is there when they come back', async () => {
    const server = slowServer();
    const { id, view } = openWith();
    give(gpxFile());
    await server.asked(1);
    view.unmount();
    openAnEdit();
    await server.answer(0, 'act_1');
    await waitFor(() =>
      expect(fakes.capture).toHaveBeenCalledWith('gpx_import_completed', expect.anything()),
    );
    expect(reportsNow()).toMatchObject([{ id: 'rep' }]);
    expect(reportsNow()[0]?.activityId).toBeUndefined();
    await backToTheDraft();
    expect(reportsNow()).toMatchObject([
      { id, activityId: 'act_1', bodyName: 'Crystal Lake', sheet: { waterBodyId: 'crystal' } },
    ]);
    expect(toasts()).toEqual([]);
  });

  it('judges it by the lake the Report has by then', async () => {
    const server = slowServer();
    const { id } = openWith();
    pickLake(id, 'mascoma');
    give(gpxFile());
    await server.asked(1);
    pickLake(id, 'crystal');
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_1'));
    expect(toasts()).toEqual([]);
  });

  it('gets a report of its own when it disagrees with that lake, an edit up or not', async () => {
    const server = slowServer();
    const { id, view } = openWith();
    pickLake(id, 'mascoma');
    give(gpxFile());
    await server.asked(1);
    view.unmount();
    openAnEdit();
    await server.answer(0, 'act_1');
    await waitFor(() => expect(toasts()).toEqual([{ title: OWN }]));
    await backToTheDraft();
    expect(reportsNow()).toMatchObject([
      { id, sheet: { waterBodyId: 'mascoma' } },
      { activityId: 'act_1', sheet: { waterBodyId: 'crystal' } },
    ]);
    expect(reportsNow()[0]?.activityId).toBeUndefined();
    // Said on the draft too, once they're back on it, and undone from there.
    render(<MovedNotes post={getSheet() as PostSheet} activeId={id} onActivate={vi.fn()} />);
    expect(screen.getByText(OWN)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(reportsNow()).toMatchObject([
      { id, activityId: 'act_1', bodyName: 'Crystal Lake', sheet: { waterBodyId: 'crystal' } },
    ]);
  });

  it('says it wasn’t saved when the browser won’t store it under an edit', async () => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    await server.asked(1);
    openAnEdit();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await server.answer(0, 'act_1');
    await waitFor(() =>
      expect(toasts()).toEqual([
        {
          title:
            "This browser couldn't save that track to your draft. Go back to the draft and add the file again.",
          tone: 'bad',
        },
      ]),
    );
    write.mockRestore();
    expect(fakes.capture).not.toHaveBeenCalledWith('gpx_import_completed', expect.anything());
  });

  it.each([
    [
      'the Post went out from another tab',
      () => {
        setSheet(null);
        clearStoredSheet();
      },
    ],
    [
      'its report was taken off the Post',
      () =>
        updateSheet((p) => ({
          ...addDifferentLake(p, NOW, mint).post,
          reports: addDifferentLake(p, NOW, mint).post.reports.slice(1),
        })),
    ],
  ])('says it has nowhere to go when %s', async (_when, gone) => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    await server.asked(1);
    act(gone);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(toasts()).toEqual([{ title: LATE, tone: 'bad' }]));
    expect(reportsNow().some((r) => r.activityId !== undefined)).toBe(false);
    expect(fakes.capture).not.toHaveBeenCalledWith('gpx_import_completed', expect.anything());
  });

  // What the host does with a discarded draft, whichever question the answer was to.
  const throwAway = () =>
    act(() => {
      const thrown = getSheet()?.draftId as string;
      throwSheetAway();
      endGpxRunsFor(thrown);
    });

  it.each<[string, (server: ReturnType<typeof slowServer>) => unknown]>([
    ['taken in', (server) => server.answer(0, 'act_1')],
    ['refused', (server) => server.refuse(0, FUTURE)],
    ['lost on the way', (server) => act(async () => server.fail(0))],
  ])('ends without a word when its draft is thrown away, the file then %s', async (_how, ends) => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    await server.asked(1);
    throwAway();
    expect(gpxDrafts()).toEqual([]);
    const next = openPostSheet('page', {}, Date.now(), mint);
    act(() => setSheet(next));
    await ends(server);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(toasts()).toEqual([]);
    // The blank report that came after it is none of its business.
    expect(getSheet()).toBe(next);
    expect(fakes.capture).not.toHaveBeenCalledWith('gpx_import_completed', expect.anything());
  });

  it('is never sent when its draft is thrown away before it’s read', async () => {
    const server = slowServer();
    openWith();
    give(named('a.gpx'), named('b.gpx'));
    throwAway();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(server.ingest).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('says nothing to whoever is signed in next', async () => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    await server.asked(1);
    act(() => bindSheetOwner('user_2'));
    await server.refuse(0, FUTURE);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled(),
    );
    expect(toasts()).toEqual([]);
  });
});

describe('one GPX file, one Report', () => {
  it('starts a Report for each file past the first, when several are given at once', async () => {
    const server = slowServer();
    const onImported = vi.fn();
    const { id } = openWith({ onImported });
    expect(screen.getByLabelText('A GPX file')).toHaveAttribute('multiple');
    fireEvent.change(screen.getByLabelText('A GPX file'), {
      target: { files: [named('a.gpx', 300), named('b.gpx', 90)] },
    });
    await server.asked(2);
    // No Report for a file that isn't in yet, and the first given goes first.
    await server.answer(1, 'act_2');
    expect(reportsNow()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Reading the track…' })).toBeInTheDocument();
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()).toHaveLength(2));
    const [first, second] = reportsNow();
    expect(first?.id).toBe(id);
    expect(second).toMatchObject({ activityId: 'act_2', bodyName: 'Crystal Lake' });
    // Each has its own file's times.
    expect(reportEndMs(second as never) as number).toBeGreaterThan(
      reportEndMs(first as never) as number,
    );
    // Sent under different keys, so neither is the other's on the server.
    const keys = server.ingest.mock.calls.map(
      ([args]: unknown[]) => (args as { idempotencyKey: string }).idempotencyKey,
    );
    expect(new Set(keys).size).toBe(2);
    expect(toasts()).toEqual([
      { title: '1 of those tracks has its own report, for Crystal Lake.' },
    ]);
    expect(onImported).toHaveBeenCalledTimes(1);
    const captured = fakes.capture.mock.calls.map(([event]) => event);
    expect(captured.filter((e) => e === 'gpx_import_started')).toHaveLength(2);
    expect(captured.filter((e) => e === 'gpx_import_completed')).toHaveLength(2);
  });

  it('starts another for one given while the first is on its way, and none for one refused', async () => {
    const server = slowServer();
    openWith();
    give(named('a.gpx', 300));
    await server.asked(1);
    give(named('b.gpx'));
    give(named('c.gpx', 200));
    await server.answer(0, 'act_1');
    await server.asked(2);
    expect(screen.getByRole('button', { name: 'Reading the track…' })).toBeInTheDocument();
    await server.refuse(1, FUTURE);
    await server.asked(3);
    expect(toasts()).toEqual([{ title: `b.gpx: ${FUTURE}`, tone: 'bad', timeout: 0 }]);
    expect(reportsNow()).toMatchObject([{ activityId: 'act_1' }]);
    await server.answer(2, 'act_3');
    await waitFor(() => expect(reportsNow().map((r) => r.activityId)).toEqual(['act_1', 'act_3']));
    expect(toasts().at(-1)).toEqual({ title: 'That track has its own report, for Crystal Lake.' });
  });

  it('a file the server refuses leaves its report to the next one given with it', async () => {
    const server = slowServer();
    const { id } = openWith();
    give(named('a.gpx'), named('b.gpx'));
    await server.asked(2);
    await server.answer(1, 'act_2');
    await server.refuse(0, FUTURE);
    await waitFor(() => expect(reportsNow()).toMatchObject([{ id, activityId: 'act_2' }]));
    expect(toasts()).toEqual([{ title: `a.gpx: ${FUTURE}`, tone: 'bad', timeout: 0 }]);
  });

  it('starts one for a track on another lake, and leaves the report it was given to alone', async () => {
    const server = slowServer();
    const { id } = openWith();
    pickLake(id, 'mascoma');
    const before = reportsNow()[0];
    give(gpxFile());
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()).toHaveLength(2));
    expect(reportsNow()[0]).toEqual(before);
    expect(reportsNow()[1]).toMatchObject({ activityId: 'act_1', bodyName: 'Crystal Lake' });
    expect(toasts()).toEqual([{ title: OWN }]);
  });

  it('uses a report nobody has begun before it starts one', async () => {
    const server = slowServer();
    const { id } = openWith();
    pickLake(id, 'mascoma');
    act(() => updateSheet((p) => addDifferentLake(p, NOW, mint).post));
    const blank = reportsNow()[1]?.id;
    give(gpxFile());
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[1]?.activityId).toBe('act_1'));
    expect(reportsNow()).toMatchObject([{ id }, { id: blank }]);
  });

  const FULL = `A post can carry at most ${POST_MAX_REPORTS} reports, so this file wasn't added.`;
  const fillTo = (n: number) =>
    act(() => {
      while (reportsNow().length < n)
        updateSheet((p) => {
          const { post, reportId } = addDifferentLake(p, NOW, mint);
          return setReportBody(post, reportId, { waterBodyId: 'morey', name: 'Lake Morey' });
        });
    });

  it('refuses the files a Post has no room for before sending them, once it’s sure', async () => {
    const server = slowServer();
    openWith();
    fillTo(POST_MAX_REPORTS - 1);
    const photo = new File(['not a track'], 'IMG_1.jpg');
    give(named('a.gpx'), photo, named('b.gpx', 200), named('c.gpx', 300), named('d.gpx', 400));
    // Room for two, and which of the four it's for waits on the server.
    await server.asked(2);
    expect(toasts()).toHaveLength(1);
    await server.refuse(0, FUTURE);
    await server.answer(1, 'act_1');
    await server.asked(3);
    await server.answer(2, 'act_2');
    await waitFor(() => expect(reportsNow()).toHaveLength(POST_MAX_REPORTS));
    await waitFor(() =>
      expect(toasts()).toEqual([
        {
          title: "IMG_1.jpg: That file isn't a GPX track with times in it.",
          tone: 'bad',
          timeout: 0,
        },
        { title: `a.gpx: ${FUTURE}`, tone: 'bad', timeout: 0 },
        { title: `d.gpx: ${FULL}`, tone: 'bad', timeout: 0 },
        { title: '1 of those tracks has its own report, for Crystal Lake.' },
      ]),
    );
    expect(server.ingest).toHaveBeenCalledTimes(3);
  });

  it('takes the same file given again while it’s being read as the one file it is', async () => {
    const server = slowServer();
    const { view } = openWith();
    const file = named('a.gpx');
    give(file);
    give(file);
    await server.asked(1);
    give(file);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_1'));
    // Given to another report, it's sent for that one, and is the same skate.
    act(() => updateSheet((p) => addDifferentLake(p, NOW, mint).post));
    view.rerender(<GpxImport reportId={reportsNow()[1]?.id as string} onImported={vi.fn()} />);
    give(file);
    await server.asked(2);
    await server.answer(1, 'act_2');
    await waitFor(() =>
      expect(toasts()).toEqual([{ title: 'That track is already on this post.', tone: 'warn' }]),
    );
    expect(server.ingest).toHaveBeenCalledTimes(2);
    expect(reportsNow().map((r) => r.activityId)).toEqual(['act_1', undefined]);
  });

  /** *Post* pressed with no connection: it goes by itself when there's one. */
  const owedAResend = async () => {
    await act(async () => {
      await sendSheet(async (sheet) => ({
        kind: 'refused',
        message: 'No connection.',
        draft: {
          kind: 'post',
          id: sheet.draftId,
          idempotencyKey: sheet.idempotencyKey,
          status: 'pending',
          reports: [],
          createdAt: 1,
          updatedAt: 1,
        },
      }));
    });
    expect(getSheetResend()).toBe('waiting');
  };

  it('a landed track disarms a resend, since its route is the author’s to see first; a refused file doesn’t', async () => {
    const server = slowServer();
    openWith();
    await owedAResend();
    give(new File(['x'], 'x.gpx'));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(getSheetResend()).toBe('waiting');
    give(named('a.gpx'));
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_1'));
    expect(getSheetResend()).toBe('none');
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 8])(
    'one to be given again holds back a restored Post’s resend, called %i ticks after it gave out',
    async (ticks) => {
      const server = slowServer();
      openWith();
      await owedAResend();
      give(named('a.gpx'));
      await server.asked(1);
      openAnEdit();
      const send = vi.fn(async () => ({ kind: 'posted' as const, postId: 'p', reportId: 'r' }));
      await act(async () => {
        server.fail(0);
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        // Back to the draft, and its resend goes at once, as the reconnect hook has it.
        const stored = await restoreStoredSheet(Date.now());
        if (stored === null) throw new Error('no draft');
        setSheet(stored.sheet, stored.attempt, stored.resendArmed);
        await resendSheet(send);
      });
      expect(send).not.toHaveBeenCalled();
      expect(getSheetResend()).toBe('none');
    },
  );

  /** A file whose words come when they're told to, as one a cloud folder has yet to fetch. */
  const slowFile = (name: string) => {
    let read: (text: string) => void = () => {};
    const file = new File(['x'], name);
    file.text = () => new Promise((resolve) => (read = resolve));
    return { file, read: (text: string) => read(text) };
  };

  it('files are taken in the order they were given, however long each takes to read', async () => {
    const server = slowServer();
    const { id } = openWith();
    fillTo(POST_MAX_REPORTS - 1);
    const slow = slowFile('slow.gpx');
    give(slow.file);
    give(named('b.gpx'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(server.ingest).not.toHaveBeenCalled();
    slow.read(gpxText(30, 300));
    await server.asked(1);
    await server.answer(0, 'act_1');
    await server.asked(2);
    await server.answer(1, 'act_2');
    await waitFor(() => expect(reportsNow()).toHaveLength(POST_MAX_REPORTS));
    expect(reportsNow()[0]).toMatchObject({ id, activityId: 'act_1' });
  });

  it('one that turns out to be no track leaves its report, and the room, to one given after it', async () => {
    const server = slowServer();
    const onImported = vi.fn();
    const { id } = openWith({ onImported });
    fillTo(POST_MAX_REPORTS);
    const slow = slowFile('slow.gpx');
    give(slow.file);
    give(named('c.gpx'));
    slow.read('no track');
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]).toMatchObject({ id, activityId: 'act_1' }));
    expect(reportsNow()).toHaveLength(POST_MAX_REPORTS);
    expect(toasts()).toHaveLength(1);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  describe('a file that takes forever', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    });
    afterEach(() => void vi.useRealTimers());

    it('to read is refused, and the next one goes on', async () => {
      const server = slowServer();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      const { id } = openWith();
      give(slowFile('stuck.gpx').file, named('b.gpx'));
      await act(() => vi.advanceTimersByTimeAsync(GPX_READ_MS - 1000));
      expect(toasts()).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(toasts()).toEqual([
        {
          title:
            "stuck.gpx: That file took too long to read, so it wasn't added. Make sure it's on this device, then try again.",
          tone: 'bad',
          timeout: 0,
        },
      ]);
      await server.asked(1);
      await server.answer(0, 'act_1');
      await waitFor(() => expect(reportsNow()).toMatchObject([{ id, activityId: 'act_1' }]));
    });

    it('is never one that only waited behind the others given with it', async () => {
      const server = slowServer();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      openWith();
      give(named('a.gpx', 300), named('b.gpx', 200), named('c.gpx'));
      await server.asked(3);
      await act(() => vi.advanceTimersByTimeAsync(GPX_SEND_MS - 5000));
      await server.answer(0, 'act_1');
      await act(() => vi.advanceTimersByTimeAsync(GPX_SEND_MS - 5000));
      await server.answer(1, 'act_2');
      await waitFor(() => expect(reportsNow()).toHaveLength(2));
      expect(toasts()).toEqual([]);
      // The last one stalls, with nothing else getting through.
      await act(() => vi.advanceTimersByTimeAsync(GPX_SEND_MS));
      expect(toasts()).toContainEqual({
        title: "c.gpx: Couldn't import that track. Check your connection and try again.",
        tone: 'bad',
        timeout: 0,
      });
      expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
    });

    it('to send is refused, and an answer after that changes nothing', async () => {
      const server = slowServer();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      openWith();
      await owedAResend();
      give(gpxFile());
      await server.asked(1);
      await act(() => vi.advanceTimersByTimeAsync(GPX_SEND_MS));
      expect(toasts()).toEqual([
        {
          title: "Couldn't import that track. Check your connection and try again.",
          tone: 'bad',
        },
      ]);
      expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
      // Asked to give it again, so the Post doesn't go by itself without it.
      expect(getSheetResend()).toBe('none');
      await server.answer(0, 'act_1');
      expect(reportsNow()).toHaveLength(1);
      expect(reportsNow()[0]?.activityId).toBeUndefined();
    });
  });

  it('starts one for a file whose report took a track while it was read', async () => {
    const server = slowServer();
    const { id } = openWith();
    const slow = slowFile('slow.gpx');
    give(slow.file);
    act(() =>
      updateSheet((p) => seedFromTrack(p, id, 'watch', { startTime: NOW - 2, endTime: NOW }, null)),
    );
    slow.read(gpxText(30, 90));
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow().map((r) => r.activityId)).toEqual(['watch', 'act_1']));
  });

  it('starts one, too, when the track was put on it while the file was being sent', async () => {
    const server = slowServer();
    const onImported = vi.fn();
    const { id } = openWith({ onImported });
    give(gpxFile());
    await server.asked(1);
    act(() =>
      updateSheet((p) => seedFromTrack(p, id, 'watch', { startTime: NOW - 2, endTime: NOW }, null)),
    );
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow().map((r) => r.activityId)).toEqual(['watch', 'act_1']));
    expect(onImported).not.toHaveBeenCalled();
    expect(toasts()).toEqual([{ title: 'That track has its own report, for Crystal Lake.' }]);
  });

  it('a file that never finishes reading holds up no other report', async () => {
    const server = slowServer();
    const { view } = openWith();
    give(slowFile('stuck.gpx').file);
    act(() => updateSheet((p) => addDifferentLake(p, NOW, mint).post));
    const other = reportsNow()[1]?.id as string;
    view.rerender(<GpxImport reportId={other} onImported={vi.fn()} />);
    give(named('a.gpx'));
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[1]?.activityId).toBe('act_1'));
  });

  it('sends nothing for a report taken off the Post while its files were read', async () => {
    const server = slowServer();
    openWith();
    give(named('a.gpx'), named('b.gpx'));
    act(() =>
      updateSheet((p) => {
        const { post } = addDifferentLake(p, NOW, mint);
        return { ...post, reports: post.reports.slice(1) };
      }),
    );
    await waitFor(() =>
      expect(toasts().map(({ title }) => title)).toEqual([`a.gpx: ${LATE}`, `b.gpx: ${LATE}`]),
    );
    expect(server.ingest).not.toHaveBeenCalled();
    expect(reportsNow()).toHaveLength(1);
  });

  it('sends nothing for a Post that went out while a file was read', async () => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    act(() => {
      setSheet(null);
      clearStoredSheet();
    });
    await waitFor(() => expect(toasts()).toEqual([{ title: LATE, tone: 'bad' }]));
    expect(server.ingest).not.toHaveBeenCalled();
  });

  it('a skate already on the Post isn’t added twice', async () => {
    const server = slowServer();
    openWith();
    const text = gpxText(30, 90);
    const a = new File([text], 'a.gpx');
    // The very file twice is one; a copy under another name, the server knows.
    give(a, a, new File([text], 'a (1).gpx'));
    await server.asked(2);
    const keys = server.ingest.mock.calls.map(
      ([args]: unknown[]) => (args as { idempotencyKey: string }).idempotencyKey,
    );
    expect(keys[0]).toBe(keys[1]);
    await server.answer(0, 'act_1');
    await server.answer(1, 'act_1');
    await waitFor(() =>
      expect(toasts()).toEqual([
        {
          title: 'a (1).gpx: That track is already on this post.',
          tone: 'warn',
          timeout: 0,
        },
      ]),
    );
    expect(reportsNow()).toHaveLength(1);
  });

  it('nor when its file is given to another Report, which is another activity to the server', async () => {
    const server = slowServer();
    const { id, view } = openWith();
    const file = named('a.gpx');
    give(file);
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_1'));
    view.unmount();
    fillTo(2);
    const other = reportsNow().find((r) => r.id !== id)?.id as string;
    render(<GpxImport reportId={other} onImported={vi.fn()} />);
    give(file);
    await server.asked(2);
    const [first, second] = server.ingest.mock.calls.map(
      ([args]: unknown[]) => args as { idempotencyKey: string; startTime: number; endTime: number },
    );
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
    await server.answer(1, 'act_2');
    await waitFor(() =>
      expect(toasts()).toEqual([{ title: 'That track is already on this post.', tone: 'warn' }]),
    );
    expect(reportsNow()).toHaveLength(2);
    expect(reportsNow().find((r) => r.id === other)?.activityId).toBeUndefined();
  });

  it('nor for a skate it has from a watch, or another device, which each time it their own way', async () => {
    const server = slowServer();
    const { id } = openWith();
    const start = NOW - 200 * 60_000;
    // The watch's, on another Report: started four minutes before the phone's file did.
    server.has('watch', start - 4 * 60_000, start + 25 * 60_000);
    fillTo(2);
    const other = reportsNow().find((r) => r.id !== id)?.id as string;
    act(() => updateSheet((p) => updateReport(p, other, (r) => ({ ...r, activityId: 'watch' }))));
    give(named('phone.gpx', 200));
    await server.asked(1);
    await server.answer(0, 'act_1');
    const ALREADY = 'That track is already on this post.';
    await waitFor(() => expect(toasts()).toEqual([{ title: ALREADY, tone: 'warn' }]));
    const tracks = () => reportsNow().map((r) => r.activityId);
    expect(tracks()).toEqual([undefined, 'watch']);
    // Two devices' files of one skate, and then the one after it.
    give(named('bike-computer.gpx', 100));
    await server.asked(2);
    await server.answer(1, 'act_2');
    await waitFor(() => expect(tracks()).toEqual(['act_2', 'watch']));
    give(named('phone (2).gpx', 95));
    await server.asked(3);
    await server.answer(2, 'act_3');
    await waitFor(() => expect(toasts()).toHaveLength(2));
    expect(toasts()[1]).toEqual({ title: ALREADY, tone: 'warn' });
    expect(tracks()).toEqual(['act_2', 'watch']);
  });

  it.each([0, 2, 4])(
    'a refused file’s blank Report is free at once, its draft still being restored (%i ticks on)',
    async (ticks) => {
      const server = slowServer();
      const { id, view } = openWith();
      fillTo(2);
      const other = reportsNow().find((r) => r.id !== id)?.id as string;
      give(named('a.gpx', 300));
      await server.asked(1);
      view.unmount();
      render(<GpxImport reportId={other} onImported={vi.fn()} />);
      give(named('b.gpx'));
      await server.asked(2);
      openAnEdit();
      await act(async () => {
        // For Crystal, so not the Report it was given to, Morey's.
        void server.answer(1, 'act_1');
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        server.fail(0);
        const restoring = restoreStoredSheet(Date.now());
        const stored = await restoring;
        if (stored !== null) setSheet(stored.sheet, stored.attempt, stored.resendArmed);
      });
      await waitFor(() =>
        expect(reportsNow().map((r) => [r.id, r.activityId])).toEqual([
          [id, 'act_1'],
          [other, undefined],
        ]),
      );
    },
  );

  it('nor when both Reports’ files are still on their way, the copy taken in before the other landed', async () => {
    const server = slowServer();
    const { id, view } = openWith();
    fillTo(2);
    const other = reportsNow().find((r) => r.id !== id)?.id as string;
    give(named('slow.gpx', 200), named('a.gpx'));
    await server.asked(2);
    // Answered before the file ahead of it, and before any copy is on the post.
    await server.answer(1, 'act_1');
    view.unmount();
    render(<GpxImport reportId={other} onImported={vi.fn()} />);
    give(named('a.gpx'));
    await server.asked(3);
    await server.answer(2, 'act_2');
    const tracks = () => reportsNow().flatMap((r) => r.activityId ?? []);
    await waitFor(() => expect(tracks()).toEqual(['act_2']));
    await server.refuse(0, 'too old');
    await waitFor(() =>
      expect(toasts().map((t) => t.title)).toContain('a.gpx: That track is already on this post.'),
    );
    expect(tracks()).toEqual(['act_2']);
  });

  it('a fault while they’re read says so of each, and holds up nothing', async () => {
    const server = slowServer();
    openWith();
    fakes.capture.mockImplementationOnce(() => {
      throw new Error('fault');
    });
    give(named('a.gpx'), named('b.gpx', 200));
    const words = "Couldn't import that track. Check your connection and try again.";
    await waitFor(() =>
      expect(toasts().map((t) => t.title)).toEqual([`a.gpx: ${words}`, `b.gpx: ${words}`]),
    );
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
    expect(server.ingest).not.toHaveBeenCalled();
    expect(h.captured.mock.calls).toEqual([[new Error('fault')]]);
  });

  it('one that can’t be put on a report for a fault of ours is refused, and holds up nothing', async () => {
    const server = slowServer();
    openWith();
    const record = vi.spyOn(sheetStore, 'updateDraft').mockRejectedValueOnce(new Error('fault'));
    give(named('a.gpx'), named('b.gpx', 200));
    await server.asked(2);
    await server.answer(0, 'act_1');
    await server.answer(1, 'act_2');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_2'));
    expect(toasts()).toEqual([
      {
        title: "a.gpx: Couldn't import that track. Check your connection and try again.",
        tone: 'bad',
        timeout: 0,
      },
    ]);
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled();
    expect(h.captured.mock.calls).toEqual([[new Error('fault')]]);
    record.mockRestore();
  });

  it('sends nothing for whoever is signed in by the time a file is read', async () => {
    const server = slowServer();
    openWith();
    give(gpxFile());
    act(() => bindSheetOwner('user_2'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Choose a file' })).toBeEnabled(),
    );
    expect(server.ingest).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('takes what it said down when the person signs out', async () => {
    // What the tests before this one said.
    forgetAccountScoped();
    const close = vi.spyOn(toastManager, 'close');
    h.toast.mockReturnValueOnce('t1').mockReturnValueOnce('t2');
    slowServer();
    openWith();
    give(new File(['x'], 'a.gpx'), new File(['yy'], 'b.gpx'));
    await waitFor(() => expect(toasts()).toHaveLength(2));
    expect(close).not.toHaveBeenCalled();
    forgetAccountScoped();
    expect(close.mock.calls).toEqual([['t1'], ['t2']]);
    close.mockRestore();
  });

  it('refuses one the Post has filled up behind', async () => {
    const server = slowServer();
    openWith();
    give(named('a.gpx'), named('b.gpx', 200));
    await server.asked(2);
    fillTo(POST_MAX_REPORTS);
    await server.answer(0, 'act_1');
    await server.answer(1, 'act_2');
    await waitFor(() =>
      expect(toasts()).toEqual([{ title: `b.gpx: ${FULL}`, tone: 'bad', timeout: 0 }]),
    );
    expect(reportsNow()).toHaveLength(POST_MAX_REPORTS);
  });

  it('a file given to a Report that already has its track starts another', async () => {
    const server = slowServer();
    openWith();
    h.convexQuery.mockResolvedValue([]);
    give(named('a.gpx', 300));
    await server.asked(1);
    await server.answer(0, 'act_1');
    await waitFor(() => expect(reportsNow()[0]?.activityId).toBe('act_1'));
    const first = reportsNow()[0];
    give(named('b.gpx', 200));
    await server.asked(2);
    await server.answer(1, 'act_2');
    await waitFor(() => expect(reportsNow()).toHaveLength(2));
    expect(reportsNow()[0]).toEqual(first);
    expect(reportEndMs(reportsNow()[1] as never)).toBeGreaterThan(reportEndMs(first as never) ?? 0);
    expect(toasts()).toEqual([{ title: 'That track has its own report.' }]);
  });
});

describe('the GPX import as one row', () => {
  it('takes files dropped on its words', () => {
    const onFiles = vi.fn();
    render(<GpxImportView lead={<span>Drop a GPX file</span>} busy={false} onFiles={onFiles} />);
    const files = [gpxFile(), gpxFile()];
    fireEvent.drop(screen.getByText('Drop a GPX file'), { dataTransfer: { files } });
    expect(onFiles).toHaveBeenCalledWith(files);
  });
});

describe('From your devices takes a file dropped anywhere on it', () => {
  const cards = (onFiles: TakesFiles, gpxEnabled = true) => (
    <WhichLakeCards
      ordinal={1}
      gpxEnabled={gpxEnabled}
      gpx={(lead, takesFiles) => (
        <GpxImportView lead={lead} takesFiles={takesFiles} busy={false} onFiles={onFiles} />
      )}
      photosBusy={false}
      onPhotos={vi.fn()}
      search={null}
      watch={<p>What the watch says</p>}
    />
  );
  const card = () => screen.getByRole('region', { name: 'From your devices' });
  /** jsdom has no drag event of its own, so where the file went to is put on it by hand. */
  const leave = (from: Element, to: Element) =>
    fireEvent(from, Object.assign(createEvent.dragLeave(from), { relatedTarget: to }));

  it('on its heading, its middle or the import’s own row, and only the once', () => {
    const onFiles = vi.fn();
    const later = vi.fn();
    const { rerender } = render(cards(onFiles));
    const files = [gpxFile()];
    for (const on of [
      card(),
      screen.getByText('What the watch says'),
      screen.getByText('Drop a GPX file'),
    ]) {
      onFiles.mockClear();
      // Cancelled, or the browser would open the file in the app's place.
      expect(fireEvent.dragOver(on)).toBe(false);
      expect(fireEvent.drop(on, { dataTransfer: { files } })).toBe(false);
      expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
    }
    // The import as it stands now, never the one it was when the card was drawn.
    rerender(cards(later));
    fireEvent.drop(card(), { dataTransfer: { files } });
    expect(later).toHaveBeenCalledExactlyOnceWith(files);
  });

  it('says so while a file is over it, until it’s dropped or taken away', () => {
    render(cards(vi.fn()));
    const inside = screen.getByText('What the watch says');
    fireEvent.dragOver(inside);
    expect(card()).toHaveAttribute('data-dragging');
    // Crossing from one thing on the card to another isn't leaving it.
    leave(inside, screen.getByText('Drop a GPX file'));
    expect(card()).toHaveAttribute('data-dragging');
    leave(card(), document.body);
    expect(card()).not.toHaveAttribute('data-dragging');
    fireEvent.dragOver(inside);
    fireEvent.drop(inside, { dataTransfer: { files: [] } });
    expect(card()).not.toHaveAttribute('data-dragging');
  });

  it('takes nothing where importing a file isn’t open yet', () => {
    const onFiles = vi.fn();
    render(cards(onFiles, false));
    expect(fireEvent.dragOver(card())).toBe(true);
    expect(card()).not.toHaveAttribute('data-dragging');
    fireEvent.drop(card(), { dataTransfer: { files: [gpxFile()] } });
    expect(onFiles).not.toHaveBeenCalled();
  });
});

// ── 5.19 / 5.20: the tile menu ────────────────────────────────────────────────────────────────

describe('PhotoTileMenu', () => {
  afterEach(resetBodyOutlinesForTests);
  function twoLakesWithPhoto(): PostSheet {
    const post = lakeSheet();
    const second = addDifferentLake(post, NOW, mint).post;
    const crystal = {
      ...second,
      reports: second.reports.map((r, i) =>
        i === 1
          ? {
              ...r,
              bodyName: 'Crystal Lake',
              sheet: { ...r.sheet, waterBodyId: 'crystal' },
            }
          : r,
      ),
    };
    return {
      ...crystal,
      reports: crystal.reports.map((r, i) =>
        i === 0
          ? {
              ...r,
              photos: [{ id: 'ph', fullUri: 'ph:full', thumbUri: 'ph:thumb', placeOnMap: false }],
            }
          : r,
      ),
    };
  }

  let lastMode: ReturnType<typeof useConsoleMode>['mode'] = null;
  function ModeProbe({ onMode }: { onMode: (kind: string | null) => void }) {
    lastMode = useConsoleMode().mode;
    onMode(lastMode?.kind ?? null);
    return null;
  }

  /** A question left open in another section, which the map beside the sheet is answering. */
  const ASKED: ConsoleMode = { kind: 'putIn', onPickPin: () => {}, onPickShore: () => {} };
  function OpenQuestion() {
    useMapQuestion(ASKED);
    return null;
  }

  function mount(
    post: PostSheet,
    onMode: (kind: string | null) => void = () => {},
    instrument = true,
    asked = false,
  ) {
    setSheet(post);
    const photo = post.reports[0]?.photos[0] as never;
    return render(
      <ConsoleModeProvider instrument={instrument}>
        <SheetContainerProvider value={document.body}>
          <PhotoTileMenu
            photo={photo}
            reportId={post.reports[0]?.id as string}
            trigger={<span>1</span>}
          />
          <ModeProbe onMode={onMode} />
          {asked ? <OpenQuestion /> : null}
        </SheetContainerProvider>
      </ConsoleModeProvider>,
    );
  }

  it('lists the lakes by tab and moves the photo to the one chosen', async () => {
    const post = twoLakesWithPhoto();
    mount(post);
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    expect(await screen.findByText('This photo is from')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /Crystal Lake/ }));
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[1]?.photos.map((p) => p.id)).toEqual(['ph']);
  });

  it('offers a hazard from it only while one that old could still be posted', async () => {
    const post = twoLakesWithPhoto();
    const endingAt = (ms: number): PostSheet => ({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms, precision: 'half_hour' },
        }),
      })),
    });
    const open = async (daysAgo: number) => {
      const { unmount } = mount(endingAt(Date.now() - daysAgo * 86_400_000));
      await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
      await screen.findByText('This photo is from');
      const offered = screen.queryByRole('menuitem', { name: 'This is a hazard…' }) !== null;
      unmount();
      return offered;
    };
    expect(await open(6)).toBe(true);
    // A report edited weeks on: past the week, the server says no to it.
    expect(await open(10)).toBe(false);
  });

  it('on a phone, places it through the map that opens over the sheet', async () => {
    const modes: (string | null)[] = [];
    const post = twoLakesWithPhoto();
    mount(post, (k) => modes.push(k), false);
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    const item = await screen.findByRole('menuitem', { name: 'Place it on the lake' });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(item);
    expect(modes.at(-1)).toBe('place');
    // The photo's own report, whichever tab is showing: the map is that report's lake.
    expect(lastMode).toMatchObject({ photoId: 'ph', reportId: post.reports[0]?.id });
  });

  it('places it on the lake through the instrument', async () => {
    const modes: (string | null)[] = [];
    mount(twoLakesWithPhoto(), (k) => {
      modes.push(k);
    });
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Place it on the lake' }));
    expect(modes.at(-1)).toBe('place');
  });

  /** The menu's photo placed along the track, as the sheet leaves it (D478). */
  function trackPlaced(): PostSheet {
    const post = twoLakesWithPhoto();
    return {
      ...post,
      reports: post.reports.map((r, i) =>
        i === 0
          ? {
              ...r,
              photos: r.photos.map((p) => ({
                ...p,
                coord: { lat: 43.65, lng: -72.15 },
                placeOnMap: true,
                placement: 'track' as const,
              })),
            }
          : r,
      ),
    };
  }

  it('moves a photo the track placed by hand, and it is the author’s from then on', async () => {
    mount(trackPlaced());
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    // It has a spot, so it's moved from it.
    const item = await screen.findByRole('menuitem', { name: 'Move it on the map' });
    expect(screen.queryByRole('menuitem', { name: 'Place it on the lake' })).toBeNull();
    await userEvent.click(item);
    const mode = lastMode;
    if (mode?.kind !== 'place') throw new Error('expected the place mode');
    act(() => mode.onPlace({ lat: 43.61, lng: -72.16 }));
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.photos[0]).toMatchObject({
      coord: { lat: 43.61, lng: -72.16 },
      placeOnMap: true,
      placement: 'hand',
    });
  });

  it.each([
    ['placed', () => twoLakesWithPhoto(), 'Place it on the lake'],
    ['moved', () => trackPlaced(), 'Move it on the map'],
  ])(
    'beside an open question, a photo is %s and the map goes back to the question (D749)',
    async (_, post, name) => {
      mount(post(), undefined, true, true);
      expect(lastMode).toBe(ASKED);
      await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
      await userEvent.click(await screen.findByRole('menuitem', { name }));
      const mode = lastMode as ConsoleMode | null;
      if (mode?.kind !== 'place') throw new Error('expected the place mode');
      act(() => mode.onPlace({ lat: 43.61, lng: -72.16 }));
      expect(lastMode).toBe(ASKED);
      let sheet: PostSheet | null = null;
      render(<SheetProbe onSheet={(p) => (sheet = p)} />);
      expect((sheet as PostSheet | null)?.reports[0]?.photos[0]).toMatchObject({
        coord: { lat: 43.61, lng: -72.16 },
        placeOnMap: true,
      });
    },
  );

  it('beside an open question, taking a photo off leaves the map with the question', async () => {
    mount(trackPlaced(), undefined, true, true);
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Take it off the map' }));
    expect(lastMode).toBe(ASKED);
  });

  it('takes a placed photo off the map, keeping it on the report', async () => {
    mount(trackPlaced());
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Take it off the map' }));
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.photos).toMatchObject([
      { id: 'ph', placeOnMap: false, placement: 'off' },
    ]);
  });

  it('offers no way off the map for a photo that isn’t on it', async () => {
    mount(twoLakesWithPhoto());
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await screen.findByRole('menuitem', { name: 'Leave it out' });
    expect(screen.queryByRole('menuitem', { name: 'Take it off the map' })).toBeNull();
  });

  /** The menu's photo, saying it was taken at `coord`, off the map or on it. */
  function takenAt(
    coord: { lat: number; lng: number },
    placeOnMap = false,
    more: Partial<DraftPhoto> = {},
  ): PostSheet {
    const post = twoLakesWithPhoto();
    return {
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        photos: r.photos.map((p) => ({ ...p, coord, placeOnMap, ...more })),
      })),
    };
  }
  const lakeId = () => lakeSheet().reports[0]?.sheet.waterBodyId as string;
  /** What the menu offers of a photo's place, and whether it can be pressed. */
  const offered = () =>
    screen
      .getAllByRole('menuitem')
      .filter((i) => /\bmap$|on the lake$|from the lake$/.test(i.textContent ?? ''))
      .map((i) => [i.textContent, i.getAttribute('aria-disabled') !== 'true']);
  const square: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.18, 43.63],
        [-72.13, 43.63],
        [-72.13, 43.67],
        [-72.18, 43.67],
        [-72.18, 43.63],
      ],
    ],
  };

  it('puts a photo that says where it was taken back there, with no map to pick on', async () => {
    for (const coord of [
      { lat: 43.65, lng: -72.15 },
      { lat: 43.6298, lng: -72.15 }, // ~22 m up the bank
    ]) {
      recordBodyOutline(lakeId(), square);
      const modes: (string | null)[] = [];
      const { unmount } = mount(takenAt(coord), (k) => modes.push(k));
      await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
      await screen.findByText('This photo is from');
      expect(offered()).toEqual([['Put it on the map', true]]);
      await userEvent.click(screen.getByRole('menuitem', { name: 'Put it on the map' }));
      expect(getSheet()?.reports[0]?.photos[0]).toMatchObject({ coord, placeOnMap: true });
      expect(modes.every((m) => m === null)).toBe(true);
      unmount();
    }
  });

  it('offers only the way off for one that’s on the map where it was taken', async () => {
    recordBodyOutline(lakeId(), square);
    mount(takenAt({ lat: 43.65, lng: -72.15 }, true));
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await screen.findByText('This photo is from');
    expect(offered()).toEqual([['Take it off the map', true]]);
  });

  it('takes one the track placed off the map, and puts it back where the track was, with no map (D746)', async () => {
    recordBodyOutline(lakeId(), square);
    const along = { lat: 43.65, lng: -72.15 };
    const fileCoord = { lat: 43.5, lng: -72.15 }; // too far to go on the map by its own word
    const modes: (string | null)[] = [];
    const press = async (post: PostSheet, name: string): Promise<PostSheet> => {
      const { unmount } = mount(post, (k) => modes.push(k));
      await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
      await screen.findByText('This photo is from');
      expect(offered()).toEqual([[name, true]]);
      await userEvent.click(screen.getByRole('menuitem', { name }));
      unmount();
      return getSheet() as PostSheet;
    };
    const on = takenAt(along, true, { fileCoord, placement: 'track' });
    const off = await press(on, 'Take it off the map');
    expect(off.reports[0]?.photos[0]).toMatchObject({ placeOnMap: false, placement: 'off' });
    const back = await press(off, 'Put it on the map');
    expect(back.reports[0]?.photos[0]).toEqual(on.reports[0]?.photos[0]);
    expect(modes.every((m) => m === null)).toBe(true);
  });

  it('says so of one taken too far from the lake, and offers nothing until the lake is here', async () => {
    mount(takenAt({ lat: 43.5, lng: -72.15 }));
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await screen.findByText('This photo is from');
    expect(offered()).toEqual([['Put it on the map', false]]);
    // Its tab may never have been opened, so the menu asks for the lake itself.
    expect(h.bodyAsked).toHaveBeenLastCalledWith(lakeId());
    act(() => recordBodyOutline(lakeId(), square));
    expect(offered()).toEqual([['Taken too far from the lake', false]]);
  });

  it('leaves it out', async () => {
    mount(twoLakesWithPhoto());
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Leave it out' }));
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.photos).toEqual([]);
  });

  it('opens a hazard over the report with the photo; filed, the photo goes with it', async () => {
    mount(twoLakesWithPhoto());
    await userEvent.click(screen.getByRole('button', { name: 'This photo’s lake and options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'This is a hazard…' }));
    expect(fakes.capture).toHaveBeenCalledWith('hazard_flow_started', { entry: 'report_sheet' });
    await screen.findByRole('dialog', { name: 'Report a hazard' });
    expect(h.flow).toMatchObject({ waterBodyId: 'mascoma', stacked: true });
    act(() =>
      ((h.flow as Record<string, unknown>).onDone as (r: unknown, how: unknown) => void)(
        { outcome: 'filed', hazardId: 'hz' },
        { open: true },
      ),
    );
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports[0]?.photos).toEqual([]);
    expect((sheet as PostSheet | null)?.reports[0]?.sheet.scalars.hazardIds).toEqual(['hz']);
  });

  it('is the bare trigger with no sheet open', () => {
    render(
      <PhotoTileMenu
        photo={{ id: 'x', fullUri: '', thumbUri: '', placeOnMap: false }}
        reportId={null}
        trigger={<span>?</span>}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('?')).toBeInTheDocument();
  });
});

// ── 5.21: Google Photos ───────────────────────────────────────────────────────────────────────

describe('Google Photos (slot)', () => {
  it('stays out of the way when the server says it isn’t available', () => {
    fakes.queries.set('googlePhotos:available', false);
    const { container } = render(<GooglePhotosSlot disabled={false} onPhotos={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('waits on Google’s window with a Cancel, then brings the picks over and counts them', async () => {
    fakes.queries.set('googlePhotos:available', true);
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(win as never);
    fakes.mutations.set(
      'googlePhotos:begin',
      vi.fn().mockResolvedValue({ state: 's1', consentUrl: 'https://accounts.example/consent' }),
    );
    const onPhotos = vi.fn();
    render(<GooglePhotosSlot disabled={false} onPhotos={onPhotos} />);
    let release: (v: unknown) => void = () => {};
    (actionOf(api.googlePhotos.status) as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((r) => (release = r)),
    );
    (actionOf(api.googlePhotos.list) as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'g1', filename: 'ice.jpg', takenAtMs: 5, takenAtExact: true },
    ]);
    (actionOf(api.googlePhotos.photo) as ReturnType<typeof vi.fn>).mockResolvedValue({
      bytes: new ArrayBuffer(4),
      mimeType: 'image/jpeg',
    });
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(await screen.findByText('Waiting for Google Photos…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await act(async () => release({ phase: 'picked' }));
    await waitFor(() => expect(onPhotos).toHaveBeenCalled());
    // Google's time, an instant: it may place the photo along a track (D478).
    expect(onPhotos.mock.calls[0]?.[0][0]).toMatchObject({ takenAtMs: 5, takenAtExact: true });
    expect(fakes.capture).toHaveBeenCalledWith('report_photos_added', {
      source: 'google_photos',
      count: 1,
    });
    expect(getFunctionName(api.googlePhotos.list)).toBe('googlePhotos:list');
  });

  it('lets the file’s own time decide where, Google’s the day, and Google’s where only for a file with none (D478)', async () => {
    fakes.queries.set('googlePhotos:available', true);
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(win as never);
    fakes.mutations.set(
      'googlePhotos:begin',
      vi.fn().mockResolvedValue({ state: 's1', consentUrl: 'https://accounts.example/consent' }),
    );
    const onPhotos = vi.fn();
    render(<GooglePhotosSlot disabled={false} onPhotos={onPhotos} />);
    (actionOf(api.googlePhotos.status) as ReturnType<typeof vi.fn>).mockResolvedValue({
      phase: 'picked',
    });
    // The first file has an instant of its own; the second a clock with no zone; the third no
    // time at all, so Google's, which names no zone here, is all there is; the fourth a time the
    // reader refused, which Google's, an instant, must not stand in for.
    (actionOf(api.googlePhotos.list) as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'g1', filename: 'exact-ice.jpg', takenAtMs: 5, takenAtExact: true },
      { id: 'g2', filename: 'wall-ice.jpg', takenAtMs: 5, takenAtExact: true },
      { id: 'g3', filename: 'bare-ice.jpg', takenAtMs: 5 },
      { id: 'g4', filename: 'refused-ice.jpg', takenAtMs: 5, takenAtExact: true },
    ]);
    (actionOf(api.googlePhotos.photo) as ReturnType<typeof vi.fn>).mockResolvedValue({
      bytes: new ArrayBuffer(4),
      mimeType: 'image/jpeg',
    });
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    await waitFor(() => expect(onPhotos).toHaveBeenCalled());
    const [own, wall, bare, refused] = onPhotos.mock.calls[0]?.[0] ?? [];
    // The file's instant places it; Google's time still assigns the report and day, as on main.
    expect(own).toMatchObject({ takenAtMs: 5, takenAtInstantMs: 1_000 });
    expect(own).not.toHaveProperty('takenAtExact');
    // The file's clock, kept for the lake's zone; the day by Google's time.
    expect(wall).toMatchObject({ takenAtMs: 5, takenAtWall: '2026-01-10T14:05:00' });
    expect(wall).not.toHaveProperty('takenAtExact');
    // Google's time, and not an instant: it names no zone.
    expect(bare).toMatchObject({ takenAtMs: 5 });
    expect(bare).not.toHaveProperty('takenAtExact');
    expect(bare).not.toHaveProperty('takenAtWall');
    // The file's time was refused: Google's assigns the day and never places it.
    expect(refused).toEqual(expect.objectContaining({ takenAtMs: 5, takenAtRefused: true }));
    expect(refused).not.toHaveProperty('takenAtExact');
    expect(refused).not.toHaveProperty('takenAtInstantMs');
  });

  it('stops asking after a limit refuses one, and counts it and the rest as missed (B07-2)', async () => {
    fakes.queries.set('googlePhotos:available', true);
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(win as never);
    fakes.mutations.set(
      'googlePhotos:begin',
      vi.fn().mockResolvedValue({ state: 's1', consentUrl: 'https://accounts.example/consent' }),
    );
    const onPhotos = vi.fn();
    render(<GooglePhotosSlot disabled={false} onPhotos={onPhotos} />);
    (actionOf(api.googlePhotos.status) as ReturnType<typeof vi.fn>).mockResolvedValue({
      phase: 'picked',
    });
    (actionOf(api.googlePhotos.list) as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'g1', filename: 'a.jpg' },
      { id: 'g2', filename: 'b.jpg' },
      { id: 'g3', filename: 'c.jpg' },
      { id: 'g4', filename: 'd.jpg' },
    ]);
    const refused = Object.assign(new Error('rate_limited'), {
      name: 'ConvexError',
      data: limitRefusal('googlePhotosFetch', Date.now() + 60_000, Date.now()),
    });
    const photo = actionOf(api.googlePhotos.photo) as ReturnType<typeof vi.fn>;
    photo
      .mockReset()
      .mockResolvedValueOnce({ bytes: new ArrayBuffer(4), mimeType: 'image/jpeg' })
      .mockRejectedValueOnce(refused)
      .mockResolvedValue({ bytes: new ArrayBuffer(4), mimeType: 'image/jpeg' });
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    await waitFor(() => expect(onPhotos).toHaveBeenCalled());
    expect(onPhotos.mock.calls[0]?.[0]).toHaveLength(1);
    expect(photo).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByText("3 photos couldn't be brought over. The rest were added."),
    ).toBeInTheDocument();
  });

  it('never says "the rest" when none came over', () => {
    expect(missedWords(1, 0)).toBe("That photo couldn't be brought over.");
    expect(missedWords(4, 0)).toBe("Those 4 photos couldn't be brought over.");
    expect(missedWords(1, 2)).toBe("One photo couldn't be brought over. The rest were added.");
    expect(missedWords(2, 1)).toBe("2 photos couldn't be brought over. The rest were added.");
  });
});

// ── 5.17.1: the sort, connected ───────────────────────────────────────────────────────────────

describe('PhotoSorter', () => {
  it('looks the pool’s places up, opens a tab per lake and day, and says so', async () => {
    const blank = openPostSheet('page', {}, NOW, mint);
    const photos = [
      {
        id: 'a',
        fullUri: 'a',
        thumbUri: 'a',
        placeOnMap: false,
        coord: { lat: 43.63, lng: -72.15 },
        takenAtMs: NOW - 3 * 3600_000,
      },
      {
        id: 'b',
        fullUri: 'b',
        thumbUri: 'b',
        placeOnMap: false,
        coord: { lat: 43.52, lng: -72.05 },
        takenAtMs: NOW - 3600_000,
      },
      { id: 'c', fullUri: 'c', thumbUri: 'c', placeOnMap: false },
    ];
    setSheet(blank);
    h.convexQuery.mockImplementation(async (_ref: unknown, args: { coord: { lat: number } }) =>
      args.coord.lat > 43.6
        ? { waterBodyId: 'mascoma', name: 'Mascoma Lake' }
        : { waterBodyId: 'crystal', name: 'Crystal Lake' },
    );
    const onActivate = vi.fn();
    function Live() {
      const current = useSheet();
      return current ? (
        <PhotoSorter
          post={current}
          activeId={blank.reports[0]?.id as string}
          onActivate={onActivate}
        />
      ) : null;
    }
    render(<Live />);
    // Photos dropped once the sheet is open are the ones sorted.
    act(() => updateSheet((p) => ({ ...p, photos })));
    expect(
      await screen.findByText(
        'Your 3 photos were taken on two lakes, so they start two reports, one per tab. A photo’s number is its tab.',
      ),
    ).toBeInTheDocument();
    expect(onActivate).toHaveBeenCalledWith(blank.reports[0]?.id);
    expect(h.convexQuery).toHaveBeenCalledTimes(2);
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports.map((r) => r.bodyName)).toEqual([
      'Mascoma Lake',
      'Crystal Lake',
    ]);
    // It counts the photos that are still there.
    act(() => updateSheet((p) => dropPhoto(p, 'c')));
    expect(screen.getByRole('status')).toHaveTextContent(/^Your 2 photos were taken on two lakes/);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('leaves photos with no place, and an edit, alone; a failed lookup sorts nothing', async () => {
    const blank = openPostSheet('page', {}, NOW, mint);
    const z = {
      id: 'z',
      fullUri: 'z',
      thumbUri: 'z',
      placeOnMap: false,
      coord: { lat: 1, lng: 1 },
    };
    // A restored draft's pool is the author's: not sorted on open.
    setSheet({ ...blank, photos: [{ ...z, id: 'kept' }] });
    h.convexQuery.mockRejectedValue(new Error('offline'));
    function Live() {
      const current = useSheet();
      return current ? <PhotoSorter post={current} activeId="x" onActivate={vi.fn()} /> : null;
    }
    render(<Live />);
    expect(h.convexQuery).not.toHaveBeenCalled();
    act(() => updateSheet((p) => ({ ...p, photos: [...(p.photos ?? []), z] })));
    await waitFor(() => expect(h.convexQuery).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
    const edit = { ...blank, mode: { kind: 'edit' as const, reportId: 'r' }, photos: [] };
    render(<PhotoSorter post={edit} activeId="x" onActivate={vi.fn()} />);
    const noPlace = {
      ...blank,
      photos: [{ id: 'q', fullUri: 'q', thumbUri: 'q', placeOnMap: false }],
    };
    render(<PhotoSorter post={noPlace} activeId="x" onActivate={vi.fn()} />);
    expect(h.convexQuery).toHaveBeenCalledTimes(1);
  });

  /**
   * One rule for whose a photo is, however the Report got its lake and its time: one taken at
   * another lake is another visit, whatever the clock says.
   */
  describe('a photo taken today, at the hour of the report', () => {
    const HOUR = 3_600_000;
    const onMascoma = { lat: 43.61, lng: -72.12 };
    const shot = (id: string, coord?: typeof onMascoma) => ({
      id,
      fullUri: id,
      thumbUri: id,
      placeOnMap: false,
      takenAtMs: NOW - HOUR,
      ...(coord ? { coord } : {}),
    });
    const LAKE_BY = {
      search: (r: SheetReport) => r,
      photo: (r: SheetReport) => ({ ...r, photos: [shot('first', onMascoma)] }),
      track: (r: SheetReport) => ({ ...r, activityId: 'track1' }),
    };
    const end = (r: SheetReport, defaulted?: true) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: NOW, precision: 'minute' },
        ...(defaulted ? { defaulted } : {}),
      }),
    });
    const TIME_BY = {
      hand: (r: SheetReport) => end(r),
      file: (r: SheetReport) => {
        const ended = end(r);
        return {
          ...ended,
          sheet: sheetReducer(ended.sheet, {
            type: 'setScalar',
            key: 'skateStartTime',
            value: NOW - 2 * HOUR,
          }),
        };
      },
      guess: (r: SheetReport) => end(r, true),
      nobody: (r: SheetReport) => r,
    };
    const cases = (Object.keys(LAKE_BY) as (keyof typeof LAKE_BY)[]).flatMap((lake) =>
      (Object.keys(TIME_BY) as (keyof typeof TIME_BY)[]).map((time) => ({ lake, time })),
    );

    const lay = (lake: keyof typeof LAKE_BY, time: keyof typeof TIME_BY) => {
      const post = lakeSheet();
      const [report] = post.reports as [SheetReport];
      const home = TIME_BY[time](LAKE_BY[lake](report));
      setSheet({ ...post, reports: [home] });
      function Live() {
        const current = useSheet();
        return current ? (
          <PhotoSorter post={current} activeId={home.id} onActivate={vi.fn()} />
        ) : null;
      }
      render(<Live />);
      return home;
    };

    it.each(cases)('at another lake: its own report, lake by $lake, time by $time', async (c) => {
      const home = lay(c.lake, c.time);
      h.convexQuery.mockResolvedValue({ waterBodyId: 'crystal', name: 'Crystal Lake' });
      act(() => addSheetPhotos([shot('away', { lat: 43.9, lng: -71.5 })], { mascoma: POLY }));
      expect(
        await screen.findByText('That photo was taken at Crystal Lake, so it has its own report.'),
      ).toBeInTheDocument();
      const [first, second, ...more] = (getSheet() as PostSheet).reports;
      expect(more).toEqual([]);
      expect(first?.photos).toEqual(home.photos);
      expect(first?.sheet.waterBodyId).toBe('mascoma');
      expect(second?.sheet.waterBodyId).toBe('crystal');
      expect(second?.photos.map((p) => p.id)).toEqual(['away']);
      expect(getSheet()?.photos).toEqual([]);
    });

    it('says it of the ones still there, once some are taken off', async () => {
      lay('search', 'hand');
      h.convexQuery.mockResolvedValue({ waterBodyId: 'crystal', name: 'Crystal Lake' });
      const away = { lat: 43.9, lng: -71.5 };
      act(() => addSheetPhotos([shot('a', away), shot('b', away)], { mascoma: POLY }));
      await screen.findByText(
        'Those photos were taken at Crystal Lake, so they have their own report.',
      );
      const post = getSheet() as PostSheet;
      act(() =>
        setSheet({
          ...post,
          reports: post.reports.map((r) => ({
            ...r,
            photos: r.photos.filter((p) => p.id !== 'a'),
          })),
        }),
      );
      expect(
        screen.getByText('That photo was taken at Crystal Lake, so it has its own report.'),
      ).toBeInTheDocument();
    });

    it.each(cases)('on its lake: that report, lake by $lake, time by $time', (c) => {
      const home = lay(c.lake, c.time);
      act(() => addSheetPhotos([shot('here', onMascoma)], { mascoma: POLY }));
      expect(getSheet()?.reports).toHaveLength(1);
      expect(getSheet()?.reports[0]?.photos).toHaveLength(home.photos.length + 1);
      expect(h.convexQuery).not.toHaveBeenCalled();
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('where there’s no lake of ours, like lunch on the way, its time says whose it is', async () => {
      const home = lay('search', 'hand');
      h.convexQuery.mockResolvedValue(null);
      act(() => addSheetPhotos([shot('lunch', { lat: 43.9, lng: -71.5 })], { mascoma: POLY }));
      await waitFor(() => expect(getSheet()?.photos).toEqual([]));
      expect(getSheet()?.reports.map((r) => r.id)).toEqual([home.id]);
      expect(getSheet()?.reports[0]?.photos.map((p) => p.id)).toEqual(['lunch']);
    });

    // Mascoma's outline here is a triangle, and this is in its box but off it.
    const beside = { lat: 43.69, lng: -72.19 };

    it('on the pond next door: its own report, though the lake’s box holds it', async () => {
      lay('search', 'hand');
      h.convexQuery.mockResolvedValue({ waterBodyId: 'pond', name: 'Mud Pond' });
      act(() => addSheetPhotos([shot('pond', beside)], { mascoma: POLY }));
      expect(
        await screen.findByText('That photo was taken at Mud Pond, so it has its own report.'),
      ).toBeInTheDocument();
      const [first, second] = (getSheet() as PostSheet).reports;
      expect(first?.photos).toEqual([]);
      expect(second?.sheet.waterBodyId).toBe('pond');
    });

    it.each(Object.keys(TIME_BY) as (keyof typeof TIME_BY)[])(
      'on the shore: looked up, and added as one on the ice is, time by %s',
      async (time) => {
        lay('search', time);
        act(() => addSheetPhotos([shot('ice', onMascoma)], { mascoma: POLY }));
        const end = JSON.stringify(getSheet()?.reports[0]?.sheet.fields.endTime);
        h.convexQuery.mockResolvedValue({ waterBodyId: 'mascoma', name: 'Mascoma Lake' });
        act(() => addSheetPhotos([shot('shore', beside)], { mascoma: POLY }));
        await waitFor(() => expect(getSheet()?.photos).toEqual([]));
        expect(getSheet()?.reports).toHaveLength(1);
        expect(getSheet()?.reports[0]?.photos.map((p) => p.id)).toEqual(['ice', 'shore']);
        // Nothing is filled in from it that the first didn't, and there's nothing to say.
        expect(JSON.stringify(getSheet()?.reports[0]?.sheet.fields.endTime)).toBe(end);
        expect(screen.queryByRole('status')).toBeNull();
      },
    );

    it('given to a report still waiting for its lake: answers it, or opens the visit it’s from', async () => {
      const post = lakeSheet();
      const [there] = post.reports as [SheetReport];
      const blank = openPostSheet('page', {}, NOW, mint).reports[0] as SheetReport;
      setSheet({ ...post, reports: [end(there), blank] });
      const onActivate = vi.fn();
      function Live() {
        const current = useSheet();
        return current ? (
          <PhotoSorter post={current} activeId={blank.id} onActivate={onActivate} />
        ) : null;
      }
      render(<Live />);
      h.convexQuery.mockResolvedValue({ waterBodyId: 'mascoma', name: 'Mascoma Lake' });
      // From the visit there already: that report is opened, and the blank one is still the author's.
      act(() => addSheetPhotos([shot('same', beside)], { mascoma: POLY }));
      await waitFor(() => expect(onActivate).toHaveBeenLastCalledWith(there.id));
      expect(getSheet()?.reports.map((r) => r.photos.length)).toEqual([1, 0]);
      // From another day there: the blank one is that day's, and no third is opened.
      const before = { ...shot('before', beside), takenAtMs: NOW - 48 * HOUR };
      act(() => addSheetPhotos([before], { mascoma: POLY }));
      await waitFor(() => expect(onActivate).toHaveBeenLastCalledWith(blank.id));
      const [, second, ...more] = (getSheet() as PostSheet).reports;
      expect(more).toEqual([]);
      expect(second?.sheet.waterBodyId).toBe('mascoma');
      expect(second?.photos.map((p) => p.id)).toEqual(['before']);
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('added with one from another lake, each goes its own way, and one with no answer waits', async () => {
      const home = lay('search', 'hand');
      const lunch = { lat: 43.7, lng: -71.8 };
      const unknown = { lat: 43.8, lng: -71.7 };
      h.convexQuery.mockImplementation(async (_ref, { coord }) => {
        if (coord.lat === lunch.lat) return null;
        if (coord.lat === unknown.lat) throw new Error('offline');
        return { waterBodyId: 'crystal', name: 'Crystal Lake' };
      });
      act(() =>
        addSheetPhotos(
          [shot('lunch', lunch), shot('unknown', unknown), shot('away', { lat: 43.9, lng: -71.5 })],
          { mascoma: POLY },
        ),
      );
      await waitFor(() => expect(getSheet()?.reports).toHaveLength(2));
      const [first, second] = (getSheet() as PostSheet).reports;
      expect(first?.id).toBe(home.id);
      expect(first?.photos.map((p) => p.id)).toEqual(['lunch']);
      expect(second?.sheet.waterBodyId).toBe('crystal');
      expect(second?.photos.map((p) => p.id)).toEqual(['away']);
      expect(getSheet()?.photos?.map((p) => p.id)).toEqual(['unknown']);
    });
  });

  it('says so when photos added after the lake are from two days, and sorts them without a lookup', async () => {
    setSheet(lakeSheet());
    function Live() {
      const current = useSheet();
      return current ? <PhotoSorter post={current} activeId="x" onActivate={vi.fn()} /> : null;
    }
    render(<Live />);
    const on = { lat: 43.61, lng: -72.12 };
    const photo = (id: string, takenAtMs: number) => ({
      id,
      fullUri: id,
      thumbUri: id,
      placeOnMap: false,
      coord: on,
      takenAtMs,
    });
    act(() =>
      addSheetPhotos([photo('then', NOW - 2 * 86_400_000), photo('now', NOW)], { mascoma: POLY }),
    );
    expect(
      await screen.findByText(
        'Your 2 photos were taken on one lake over two days, so they start two reports, one per tab. A photo’s number is its tab.',
      ),
    ).toBeInTheDocument();
    let sheet: PostSheet | null = null;
    render(<SheetProbe onSheet={(p) => (sheet = p)} />);
    expect((sheet as PostSheet | null)?.reports.map((r) => r.photos.map((p) => p.id))).toEqual([
      ['then'],
      ['now'],
    ]);
    expect(h.convexQuery).not.toHaveBeenCalled();
    // With one of them removed, the photos didn't start two.
    const [first] = (sheet as PostSheet | null)?.reports ?? [];
    act(() => updateSheet((p) => removeReport(p, first?.id as string)));
    expect(screen.queryByText(/^Your 2 photos were taken/)).toBeNull();
    // Another Post has none of it, and one visit's photos have no line.
    act(() => setSheet(lakeSheet()));
    expect(screen.queryByRole('status')).toBeNull();
    act(() => addSheetPhotos([photo('one', NOW)], { mascoma: POLY }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('Google Photos (slot), the ways a pick ends', () => {
  async function actions() {
    return {
      status: actionOf(api.googlePhotos.status) as ReturnType<typeof vi.fn>,
      close: actionOf(api.googlePhotos.close) as ReturnType<typeof vi.fn>,
    };
  }
  beforeEach(() => {
    fakes.queries.set('googlePhotos:available', true);
    fakes.mutations.set(
      'googlePhotos:begin',
      vi.fn().mockResolvedValue({ state: 's2', consentUrl: 'https://accounts.example/consent' }),
    );
  });

  it('says so when the browser blocks the window', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    render(<GooglePhotosSlot disabled={false} onPhotos={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/blocked the Google Photos window/);
  });

  it('ends quietly when the person cancels, and when Google closes with nothing picked', async () => {
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(win as never);
    const { status } = await actions();
    status.mockImplementation(() => new Promise(() => {}));
    const onPhotos = vi.fn();
    const { unmount } = render(<GooglePhotosSlot disabled={false} onPhotos={onPhotos} />);
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(win.close).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'From Google Photos' })).toBeInTheDocument();
    status.mockResolvedValue({ phase: 'gone' });
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google Photos closed without adding anything.',
    );
    expect(onPhotos).not.toHaveBeenCalled();
    unmount();
  });

  it('says a pick past its time timed out, and a pick of nothing usable says so', async () => {
    const win = { location: { href: '' }, closed: false, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(win as never);
    const { status } = await actions();
    status.mockResolvedValue({ phase: 'gone', why: 'expired' });
    const onPhotos = vi.fn();
    const { unmount } = render(<GooglePhotosSlot disabled={false} onPhotos={onPhotos} />);
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That Google Photos pick timed out. Try again when you’re ready.',
    );

    // Picked, and Google handed back nothing it could bring over (videos only, say).
    status.mockResolvedValue({ phase: 'picked' });
    (actionOf(api.googlePhotos.list) as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    await userEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(await screen.findByText(/Nothing came over from Google Photos/)).toBeInTheDocument();
    expect(onPhotos).not.toHaveBeenCalled();
    unmount();
  });
});

describe('SHEET_SLOTS', () => {
  it('fills every slot the sheet offers', async () => {
    const { SHEET_SLOTS } = await import('./slots');
    expect(Object.keys(SHEET_SLOTS).sort()).toEqual([
      'anotherReport',
      'googlePhotos',
      'gpxImport',
      'photoTileMenu',
      'stackedHazard',
      'watchSkates',
    ]);
    setSheet(lakeSheet());
    fakes.queries.set('googlePhotos:available', true);
    render(
      <>
        {SHEET_SLOTS.anotherReport?.({ activeReportId: 'r', onAdded: vi.fn() })}
        {SHEET_SLOTS.gpxImport?.({ reportId: 'r', onImported: vi.fn() })}
        {SHEET_SLOTS.googlePhotos?.({ disabled: false, onPhotos: vi.fn() })}
        {SHEET_SLOTS.photoTileMenu?.({
          photo: { id: 'p', fullUri: '', thumbUri: '', placeOnMap: false },
          reportId: null,
          trigger: <span>?</span>,
        })}
        {SHEET_SLOTS.stackedHazard?.({
          waterBodyId: 'mascoma',
          reportId: 'r',
          container: null,
          onClose: vi.fn(),
        })}
      </>,
    );
    expect(await screen.findByRole('dialog', { name: 'Report a hazard' })).toBeInTheDocument();
    // Behind the modal hazard sheet, the rest is hidden from the tree but drawn.
    const hidden = { hidden: true };
    expect(screen.getByRole('button', { name: /Another report/, ...hidden })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a file', ...hidden })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'From Google Photos', ...hidden }),
    ).toBeInTheDocument();
  });
});
