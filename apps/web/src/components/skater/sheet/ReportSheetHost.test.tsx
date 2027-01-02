import {
  DELETE_WITH_PINS_WORDS,
  openPostSheet,
  type PostDraft,
  type PostSheet,
  skateDoorPath,
} from '@skating/core';
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { hearBackFirst } from '@/lib/backStack';
import { endGpxRun, type GpxRun, gpxDrafts, startGpxRun } from '@/lib/gpxRuns';
import { editOfReport, sending } from '@/lib/sends';
import { whenSheetPhotosSettled } from '@/lib/sheetPhotos';
import {
  bindSheetOwner,
  clearStoredSheet,
  getSheet,
  getSheetAttempt,
  getSheetResend,
  readStoredSheet,
  sendSheet,
  setSheet,
  setSheetAttempt,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import {
  installFakeStore,
  mint,
  openSheet,
  reloadPage,
  stubObjectUrls,
} from '@/lib/sheetStore.fixtures';
import { skaterRootSearchSchema } from '@/lib/skaterSearch';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { withNewReport } from '../chrome';
import { OwnActions } from '../panels/OwnActions';
import { panelLinkState, reportRowState } from '../panels/panelNavigation';
import { SENT_LEAVE_WORDS } from './LeaveQuestion';
import { useOpenNewReport } from './newReportHere';
import { ReportSheetHost } from './ReportSheetHost';
import { SHEET_FRAME } from './sheetFrame';
import { ABANDON_KEY, reportSheetLinkState } from './sheetHostModel';
import { openSheetLayer } from './sheetLayers';

vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  openWebDoor: vi.fn(),
  postSheetOnWeb: vi.fn(),
  slowPost: vi.fn(),
  toastRefusal: vi.fn(),
  openSkateDoor: vi.fn(),
  toast: vi.fn(),
  /** `waterBodies.get`: the lake a door names, `null` for an id that is no lake's. */
  lake: vi.fn(),
  /** This browser couldn't keep a photo that's on the sheet. */
  photosNotKept: false,
  status: 'online' as 'online' | 'offline',
  /** What Convex says about the sign-in: settable, so a token landing late re-renders. */
  auth: { isAuthenticated: true, isLoading: false },
  heard: new Set<() => void>(),
}));
function convexAuthIs(isAuthenticated: boolean) {
  h.auth = { isAuthenticated, isLoading: !isAuthenticated };
  for (const tell of h.heard) tell();
}

vi.mock('@/lib/sheetStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sheetStore')>()),
  useSheetPhotosNotKept: () => h.photosNotKept,
}));
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: h.capture }),
}));
vi.mock('@/lib/useConnection', () => ({
  useConnection: () => ({ status: h.status }),
  useBrowserOnline: () => true,
}));
vi.mock('@/lib/limitToast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/limitToast')>()),
  toastRefusal: (...args: unknown[]) => h.toastRefusal(...args),
}));
vi.mock('convex/react', async () => {
  const { useSyncExternalStore } = await import('react');
  const client = { query: (_ref: unknown, args: unknown) => h.lake(args) };
  return {
    useConvex: () => client,
    useConvexAuth: () =>
      useSyncExternalStore(
        (tell) => {
          h.heard.add(tell);
          return () => h.heard.delete(tell);
        },
        () => h.auth,
      ),
    useQuery: (_ref: unknown, args: unknown) =>
      args === 'skip' ? undefined : { showPutInDefault: true },
    useMutation: () => async () => null,
  };
});
vi.mock('@/lib/sheetDoors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sheetDoors')>()),
  openWebDoor: (...args: unknown[]) => h.openWebDoor(...args),
}));
vi.mock('./watchSkateDoor', () => ({
  openSkateDoor: (...args: unknown[]) => h.openSkateDoor(...args),
}));
vi.mock('@/components/kit/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/kit/toast')>()),
  toast: (...args: unknown[]) => h.toast(...args),
}));
vi.mock('@/lib/sheetActions', () => ({
  postSheetOnWeb: (...args: unknown[]) => h.postSheetOnWeb(...args),
}));
// The sheet's own content is ReportSheet's tests'; here a stub holds the exits the host hands it.
vi.mock('./ReportSheet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ReportSheet')>();
  return {
    LeaveDialog: actual.LeaveDialog,
    ReportSheet: ({
      post,
      exits,
      leaveAsked,
      startOn,
    }: {
      leaveAsked?: boolean;
      startOn?: string;
      post: PostSheet;
      exits: {
        onClose: () => void;
        onSaveForLater: () => void;
        onDiscard: () => void;
        onDone: (id: string) => void;
        onAsking: (asking: boolean) => void;
      };
    }) => (
      <div
        data-testid="sheet"
        data-draft={post.draftId}
        data-mode={post.mode.kind}
        data-start-on={startOn}
        data-leave-asked={leaveAsked ? '' : undefined}
      >
        <input data-attr="which-lake-search" aria-label="Find a lake by name" />
        <button type="button" onClick={exits.onClose}>
          Close
        </button>
        <button type="button" onClick={exits.onSaveForLater}>
          Save for later
        </button>
        <button type="button" onClick={exits.onDiscard}>
          Discard
        </button>
        <button type="button" onClick={() => exits.onDone('rep-9')}>
          Done
        </button>
        <button
          type="button"
          onClick={() =>
            // As the sheet posts: what it tells when that lands is this render's, the form closed or not.
            void sendSheet(h.slowPost).then(
              (r) => r.kind === 'posted' && r.stillOpen && exits.onDone(r.reportId),
            )
          }
        >
          Post, slowly
        </button>
        <button type="button" onClick={() => exits.onAsking(true)}>
          Cancel asks
        </button>
        <button type="button" onClick={() => exits.onAsking(false)}>
          Cancel answered
        </button>
      </div>
    ),
  };
});

function browserAt(url: string) {
  window.history.replaceState(null, '', url);
  return createBrowserHistory();
}

/** A report open on the page, its author's own, with the way to edit it. */
function OwnReport() {
  const report = useRouterState({
    select: (s) => (s.location.search as { report?: string }).report,
  });
  const { pathname, searchStr } = useRouterState({ select: (s) => s.location });
  const newReport = withNewReport(pathname, searchStr, 'b1');
  const openNewReport = useOpenNewReport();
  return (
    <>
      <p>Latest</p>
      {report !== undefined && <OwnActions reportId={report} leaves={null} />}
      <button type="button" onClick={() => openNewReport(newReport)}>
        New report
      </button>
    </>
  );
}

type Router = ReturnType<typeof renderAt>;

/** `phone`: with the app's hold on Back, which on a phone puts away what's open first (`BackClosesOverlays`). */
function renderAt(url: string, kind: 'memory' | 'browser' = 'memory', phone?: boolean) {
  // Before the router listens, as the app has it.
  if (phone !== undefined) hearBackFirst();
  const root = createRootRoute({
    validateSearch: skaterRootSearchSchema,
    component: () => {
      const page = (
        <>
          <Outlet />
          <ReportSheetHost />
        </>
      );
      if (phone === undefined) return page;
      return <BackToCloseProvider overlays={phone}>{page}</BackToCloseProvider>;
    },
  });
  const page = (path: string, text: string) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: path === '/latest' ? OwnReport : () => <p>{text}</p>,
    });
  const router = createRouter({
    routeTree: root.addChildren([
      page('/', 'Explore'),
      page('/latest', 'Latest'),
      page('/report/$id', 'The report'),
    ]),
    history: kind === 'memory' ? createMemoryHistory({ initialEntries: [url] }) : browserAt(url),
  });
  render(<RouterProvider router={router} />);
  if (phone !== undefined) onTestFinished(() => backStackOf(router as never).destroy());
  return router;
}

const search = (router: ReturnType<typeof renderAt>) =>
  router.state.location.search as Record<string, unknown>;
const opened = () => h.capture.mock.calls.filter((c) => c[0] === 'report_sheet_opened');

function freshSheet(waterBodyId?: string): PostSheet {
  const sheet = openSheet();
  return waterBodyId === undefined
    ? sheet
    : {
        ...sheet,
        reports: sheet.reports.map((r) => ({ ...r, sheet: { ...r.sheet, waterBodyId } })),
      };
}

let live: Set<string>;
/** The leave question, whichever sheet it is about. */
const LEAVE_ASKED = /^(Leave without (posting|saving)|Keep this draft)\?$/;

beforeEach(() => {
  h.photosNotKept = false;
  h.status = 'online';
  h.auth = { isAuthenticated: true, isLoading: false };
  window.localStorage.clear();
  live = stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  h.capture.mockReset();
  h.openWebDoor.mockReset();
  h.postSheetOnWeb.mockReset();
  h.toastRefusal.mockReset();
  h.openSkateDoor.mockReset();
  h.toast.mockReset();
  h.lake.mockReset();
  h.lake.mockImplementation(async ({ waterBodyId }: { waterBodyId: string }) => ({
    available: true,
    body: { _id: waterBodyId, name: `Lake ${waterBodyId}` },
  }));
  h.openWebDoor.mockImplementation(async () => freshSheet());
});
afterEach(() => {
  setSheet(null);
  void live;
});

describe('opening', () => {
  it('draws nothing without the param', async () => {
    renderAt('/');
    expect(await screen.findByText('Explore')).toBeInTheDocument();
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(h.openWebDoor).not.toHaveBeenCalled();
  });

  it('opens over the page from a landing with a lake, and counts it as the lake’s', async () => {
    renderAt('/?post=new&postBody=b1');
    expect(await screen.findByTestId('sheet')).toBeInTheDocument();
    expect(screen.getByText('Explore')).toBeInTheDocument();
    expect(h.openWebDoor.mock.calls[0]?.[1]).toEqual({ body: 'b1' });
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'water_body' }]]);
  });

  it('leaves an in-app new sheet to the door that recorded it, and counts an edit', async () => {
    h.openWebDoor.mockImplementation(async (_c, params: { edit?: string }) =>
      params.edit
        ? { ...freshSheet('b1'), mode: { kind: 'edit', reportId: params.edit } }
        : freshSheet(),
    );
    const router = renderAt('/');
    await screen.findByText('Explore');
    await act(() => router.navigate({ to: '/', search: { post: 'new' } } as never));
    expect(await screen.findByTestId('sheet')).toBeInTheDocument();
    expect(opened()).toEqual([]);
    await act(() => router.navigate({ to: '/', search: {} } as never));
    setSheet(null);
    await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
    await waitFor(() => expect(screen.getByTestId('sheet')).toHaveAttribute('data-mode', 'edit'));
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'edit' }]]);
  });

  it('counts a bare landing as a deep link', async () => {
    renderAt('/?post=new');
    expect(await screen.findByTestId('sheet')).toBeInTheDocument();
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'deep_link' }]]);
  });

  it('records nothing for a new sheet a door already recorded', async () => {
    const router = renderAt('/');
    await screen.findByText('Explore');
    await act(() =>
      router.navigate({
        to: '/',
        search: { post: 'new', postBody: 'b1' },
        state: reportSheetLinkState(),
      } as never),
    );
    await screen.findByTestId('sheet');
    expect(opened()).toEqual([]);
  });

  it('records nothing for an edit a door already recorded', async () => {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    const router = renderAt('/');
    await screen.findByText('Explore');
    await act(() =>
      router.navigate({ to: '/', search: { post: 'r1' }, state: reportSheetLinkState() } as never),
    );
    await screen.findByTestId('sheet');
    expect(opened()).toEqual([]);
  });

  it('a cold edit link waits for the sign-in token: never "not yours", never a blank sheet', async () => {
    // Before the token lands, `reports.get` answers a signed-out caller with nothing (B07-2); the
    // door is not opened until Convex says the caller is signed in.
    convexAuthIs(false);
    h.openWebDoor.mockImplementation(async (_c, params: { edit?: string }) => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: params.edit },
    }));
    renderAt('/?post=r1');
    await screen.findByText('Explore');
    expect(h.openWebDoor).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('sheet')).toBeNull();
    act(() => convexAuthIs(true));
    await waitFor(() => expect(screen.getByTestId('sheet')).toHaveAttribute('data-mode', 'edit'));
    expect(h.openWebDoor).toHaveBeenCalledOnce();
  });

  it('an edit that can’t be fetched says what it’s waiting for', async () => {
    h.status = 'offline';
    let answer = (_: unknown) => {};
    h.openWebDoor.mockImplementation(() => new Promise((done) => (answer = done)));
    renderAt('/?post=r1');
    expect(
      await screen.findByText('No connection. The report will open once you’re back online.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Editing a post' })).toBeInTheDocument();
    await act(async () => answer({ ...freshSheet('b1'), mode: { kind: 'edit', reportId: 'r1' } }));
    expect(await screen.findByTestId('sheet')).toBeInTheDocument();
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it.each([
    ['the browser’s Forward', null],
    ['its address, over a new report left open', { ...freshSheet('b1'), dirty: true }],
    [
      'its address, over another report’s edit',
      { ...freshSheet('b1'), mode: { kind: 'edit' as const, reportId: 'r2' } },
    ],
  ])('an edit still being saved isn’t opened again from before it, by %s', async (_, kept) => {
    const words = /^Your last changes haven’t been saved yet/;
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    let arrive = () => {};
    void sending(editOfReport('r1'), new Promise<void>((done) => (arrive = done)));
    setSheet(kept);
    const router = renderAt('/');
    await screen.findByText('Explore');
    await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(h.openWebDoor).not.toHaveBeenCalled();
    await act(async () => arrive());
    await waitFor(() => expect(screen.getByTestId('sheet')).toHaveAttribute('data-mode', 'edit'));
    expect(h.openWebDoor).toHaveBeenCalledOnce();
    expect(screen.queryByText(words)).toBeNull();
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'edit' }]]);
  });

  it('another report’s edit isn’t drawn under this one’s address while this one is fetched', async () => {
    h.status = 'offline';
    let answer = (_: unknown) => {};
    h.openWebDoor.mockImplementation(async (_c, params: { edit?: string }) =>
      params.edit === 'r2'
        ? { ...freshSheet('b1'), mode: { kind: 'edit', reportId: 'r2' } }
        : new Promise((done) => (answer = done)),
    );
    const router = renderAt('/?post=r2');
    await screen.findByTestId('sheet');
    await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
    expect(await screen.findByText(/^No connection/)).toBeInTheDocument();
    expect(screen.queryByTestId('sheet')).toBeNull();
    await act(async () => answer({ ...freshSheet('b1'), mode: { kind: 'edit', reportId: 'r1' } }));
    expect(await screen.findByTestId('sheet')).toBeInTheDocument();
    expect(getSheet()?.mode).toMatchObject({ reportId: 'r1' });
  });

  it('the form that’s being saved is still there after a crash', async () => {
    let arrive = () => {};
    void sending(editOfReport('r1'), new Promise<void>((done) => (arrive = done)));
    setSheet({ ...freshSheet('b1'), dirty: true, mode: { kind: 'edit', reportId: 'r1' } });
    renderAt('/?post=r1');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-mode', 'edit');
    expect(h.openWebDoor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Close before it’s saved?' }),
    ).toBeInTheDocument();
    await act(async () => arrive());
  });

  it('says so when the edit door names a report that is not the viewer’s', async () => {
    h.openWebDoor.mockImplementation(async () => null);
    renderAt('/?post=gone');
    expect(await screen.findByRole('alert')).toHaveTextContent("isn't yours to edit");
  });

  it('keeps the sheet already open for the door rather than rebuilding it', async () => {
    const kept = { ...freshSheet(), title: 'Mine', dirty: true };
    setSheet(kept);
    renderAt('/?post=new');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
    expect(h.openWebDoor).not.toHaveBeenCalled();
  });

  it('is made afresh when it is opened again on the same draft, so nothing typed in a field carries over', async () => {
    // What the blank door opens: an untouched draft a lake's page filled in wouldn't be kept for it.
    h.openWebDoor.mockImplementation(async () => openPostSheet('page', {}, Date.now(), mint));
    const router = renderAt('/?post=new');
    const field = () => screen.findByRole('textbox', { name: 'Find a lake by name' });
    fireEvent.change(await field(), { target: { value: 'masc' } });
    const draft = screen.getByTestId('sheet').dataset.draft;
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull());
    await act(() => router.navigate({ to: '/', search: { post: 'new' } } as never));
    expect(await field()).toHaveValue('');
    expect(screen.getByTestId('sheet').dataset.draft).toBe(draft);
  });

  it('sits in the window it shares with the hazard sheet, over the top bar', async () => {
    setSheet(freshSheet());
    renderAt('/?post=new');
    const frame = (await screen.findByTestId('sheet')).closest('[role="dialog"]');
    expect(frame).toHaveClass(...SHEET_FRAME.split(' '));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull());
  });

  it('starts in the lake search without scrolling the page down to it', async () => {
    setSheet(freshSheet());
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      renderAt('/?post=new');
      const field = await screen.findByRole('textbox', { name: 'Find a lake by name' });
      await waitFor(() => expect(field).toHaveFocus());
      const asks = focus.mock.calls.filter((_, n) => focus.mock.contexts[n] === field);
      expect(asks).toEqual([[{ preventScroll: true }]]);
    } finally {
      focus.mockRestore();
    }
  });
});

describe('the skate door (?postSkate=)', () => {
  const onSkate = (): PostSheet => {
    const sheet = freshSheet('b1');
    return {
      ...sheet,
      door: 'activity',
      reports: sheet.reports.map((r) => ({ ...r, activityId: 'a1' })),
    };
  };

  it('opens the sheet on the skate over any skater page, and counts a recorded skate', async () => {
    const skate = onSkate();
    h.openSkateDoor.mockResolvedValue({ kind: 'sheet', sheet: skate });
    renderAt(skateDoorPath('a1'));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', skate.draftId);
    expect(screen.getByText('Latest')).toBeInTheDocument();
    expect(h.openSkateDoor.mock.calls[0]?.[1]).toBe('a1');
    expect(h.openSkateDoor.mock.calls[0]?.[2]).toBe(true);
    expect(h.openWebDoor).not.toHaveBeenCalled();
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'recorded_skate' }]]);
  });

  it('says a skate that can’t start a report in a toast, never in the sheet, and closes', async () => {
    h.openSkateDoor.mockResolvedValue({
      kind: 'refused',
      refusal: { words: 'That skate isn’t here anymore.' },
    });
    const router = renderAt(skateDoorPath('a1'));
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith({
        title: 'That skate isn’t here anymore.',
        tone: 'warn',
      }),
    );
    await waitFor(() => expect(search(router)).toEqual({}));
    expect(router.state.location.pathname).toBe('/latest');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('sheet')).toBeNull();
    // A door that opened nothing isn't counted as an opened sheet.
    expect(opened()).toEqual([]);
  });

  it('says a failed read as a failure', async () => {
    h.openSkateDoor.mockResolvedValue({
      kind: 'refused',
      refusal: { words: SKATE_DOOR_WORDS.failed },
    });
    renderAt(skateDoorPath('a1'));
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith({ title: SKATE_DOOR_WORDS.failed, tone: 'bad' }),
    );
  });

  it('opens nothing for a door left while the skate was read', async () => {
    h.openSkateDoor.mockResolvedValue({ kind: 'left' });
    renderAt(skateDoorPath('a1'));
    await waitFor(() => expect(h.openSkateDoor).toHaveBeenCalled());
    const stillWanted = h.openSkateDoor.mock.calls[0]?.[4] as (() => boolean) | undefined;
    expect(stillWanted?.()).toBe(true);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(h.toast).not.toHaveBeenCalled();
    expect(opened()).toEqual([]);
  });

  it('goes to the report a skate is already posted on', async () => {
    h.openSkateDoor.mockResolvedValue({
      kind: 'refused',
      refusal: { words: 'You’ve already posted a report from that skate.', reportId: 'r7' },
    });
    const router = renderAt(skateDoorPath('a1'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/r7'));
    expect(h.toast).toHaveBeenCalledTimes(1);
  });

  it('keeps a draft being written, and says where the skate is', async () => {
    const kept = { ...freshSheet(), title: 'Mine', dirty: true };
    setSheet(kept);
    renderAt(skateDoorPath('a1'));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
    expect(h.openSkateDoor).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringMatching(/We kept the report you were writing/),
      }),
    );
    expect(opened()).toEqual([['report_sheet_opened', { entry: 'recorded_skate' }]]);
  });

  it('says nothing over a Post on its way out: it takes no change', async () => {
    const kept = { ...freshSheet(), title: 'Mine', dirty: true };
    setSheet(kept);
    setSheetAttempt({
      kind: 'post',
      id: kept.draftId,
      idempotencyKey: kept.idempotencyKey,
      status: 'creating',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    });
    renderAt(skateDoorPath('a1'));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
    expect(h.openSkateDoor).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('keeps a draft already on that skate without a word', async () => {
    const kept = onSkate();
    setSheet(kept);
    renderAt(skateDoorPath('a1'));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
    expect(h.openSkateDoor).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('keeps a stored draft that a reload brings back, saying where the skate is', async () => {
    setSheet({ ...freshSheet(), title: 'Mine', dirty: true });
    reloadPage('user_1');
    renderAt(skateDoorPath('a1'));
    await screen.findByTestId('sheet');
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
    expect(h.openSkateDoor).not.toHaveBeenCalled();
  });
});

describe('closing', () => {
  it('removes the params and keeps the draft (Close)', async () => {
    const router = renderAt('/latest?post=new');
    const sheet = await screen.findByTestId('sheet');
    const draftId = sheet.getAttribute('data-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(router.state.location.pathname).toBe('/latest');
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    let held: PostSheet | null = null;
    function Probe() {
      held = useSheet();
      return null;
    }
    render(<Probe />);
    expect(held).toMatchObject({ draftId });
  });

  it('Escape closes the sheet', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(search(router).post).toBeUndefined());
  });

  it('a discard throws the draft away and counts the abandonment', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Half', dirty: true })));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(h.capture).toHaveBeenCalledWith('report_sheet_abandoned', { sections_answered: 0 });
    expect(window.localStorage.getItem('skating.reportSheet.v2')).toBeNull();
  });

  it('goes to the published report when the sheet is done', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-9'));
  });
});

describe('the leave guard (5.31)', () => {
  // The browser's own history: Back is a popstate, which only a real history can block.
  async function editOpen() {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    const router = renderAt('/', 'browser');
    await screen.findByText('Explore');
    await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    return router;
  }

  it('lets an untouched sheet go without asking', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    await act(() => router.navigate({ to: '/latest' } as never));
    expect(router.state.location.pathname).toBe('/latest');
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
  });

  it('asks before the page goes with photos this browser couldn’t keep, but not to close over them', async () => {
    const leaves = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const router = renderAt('/?post=new', 'browser');
    await screen.findByTestId('sheet');
    expect(leaves()).toBe(false);
    h.photosNotKept = true;
    act(() => updateSheet((p) => ({ ...p, title: 'With photos' })));
    expect(leaves()).toBe(true);
    // Closing the sheet keeps them in the page, so it asks nothing; leaving the page still does.
    await act(() => router.navigate({ to: '/latest' } as never));
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(leaves()).toBe(true);
    // Posted, thrown away or stored after all: nothing is at stake.
    h.photosNotKept = false;
    act(() => setSheet(null));
    expect(leaves()).toBe(false);
  });

  it('asks before the page goes with a GPX file on its way to the draft, and while it’s kept', async () => {
    const leaves = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const router = renderAt('/?post=new', 'browser');
    await screen.findByTestId('sheet');
    const draftId = getSheet()?.draftId as string;
    let run: ReturnType<typeof startGpxRun> = null;
    const give = (to: string) =>
      act(() => {
        run = startGpxRun(to, 'r', new File(['x'], 'a.gpx'));
      });
    const ends = () => act(() => endGpxRun(run as NonNullable<typeof run>));
    expect(leaves()).toBe(false);
    give(draftId);
    expect(leaves()).toBe(true);
    // Closed and kept, it goes on, and leaving the page would still lose it.
    act(() => void router.navigate({ to: '/latest' } as never));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep draft' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/latest'));
    expect(leaves()).toBe(true);
    // An edit takes the screen, and the draft waits in the browser.
    const draft = getSheet();
    act(() => setSheet({ ...freshSheet('b1'), mode: { kind: 'edit', reportId: 'r1' } }));
    expect(leaves()).toBe(true);
    ends();
    expect(leaves()).toBe(false);
    // Thrown away while one was on its way: there's nothing left for it to land on.
    act(() => setSheet(draft));
    give(draftId);
    act(() => {
      setSheet(null);
      clearStoredSheet();
    });
    expect(leaves()).toBe(false);
    ends();
  });

  it('tells the sheet while it asks, so a lake’s Remove gives way to it', async () => {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    renderAt('/?post=r1');
    const sheet = await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    expect(sheet).not.toHaveAttribute('data-leave-asked');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    expect(screen.getByTestId('sheet')).toHaveAttribute('data-leave-asked');
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.getByTestId('sheet')).not.toHaveAttribute('data-leave-asked'),
    );
  });

  it('asks before Back takes a touched edit away; Keep writing stays', async () => {
    const router = await editOpen();
    act(() => router.history.back());
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() => expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument());
    expect(search(router).post).toBe('r1');
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
  });

  // A phone's placing map has no address: Back means out of it, never out of the report (D3's frame).
  it('Back closes what is open over the sheet, one at a time, before it means leave', async () => {
    // The router puts a held Back's entry back by going forward: each lands before the next one, the
    // last test's included.
    const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));
    await settle();
    const router = renderAt('/latest', 'browser');
    await screen.findByText('Latest');
    await act(async () => {
      await router.navigate({ to: '/latest', search: { post: 'new' } } as never);
    });
    await screen.findByTestId('sheet');
    const closed: string[] = [];
    const layer = (name: string) => {
      const off = openSheetLayer(() => {
        closed.push(name);
        off();
      });
    };
    layer('hazard');
    layer('its map');
    act(() => router.history.back());
    await waitFor(() => expect(closed).toEqual(['its map']));
    await settle();
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
    act(() => router.history.back());
    await waitFor(() => expect(closed).toEqual(['its map', 'hazard']));
    await settle();
    expect(search(router).post).toBe('new');
    expect(screen.queryByText(LEAVE_ASKED)).toBeNull();
    // Nothing left over it: Back is the sheet's again.
    act(() => router.history.back());
    await settle();
    await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull());
    expect(search(router).post).toBeUndefined();
    // And the draft is kept, as closing it always kept it.
    expect(getSheet()).not.toBeNull();
  });

  // Raised by the ×, not Back: jsdom's Back is a popstate queued on the file's shared history.
  it('Esc on the question keeps writing: the sheet under it does not take the Esc too', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument());
    expect(search(router).post).toBe('r1');
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
  });

  // Its own memory history: the browser one is shared across the file, and a Back left queued by an
  // earlier test can land here.
  it('never asks over Cancel’s own question: the leave is held, and asked again once it is answered', async () => {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    const router = renderAt('/?post=r1');
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel asks' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(search(router).post).toBe('r1');
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    // Held, not left waiting: once Cancel's question is answered, a leave asks as it always does.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel answered' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
  });

  it('asks before the × closes a touched edit; Leave goes and forgets the edit', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
  });

  it('with its changes on their way, × says that closing it doesn’t stop them, and leaves', async () => {
    const router = await editOpen();
    let arrive = () => {};
    void sending(editOfReport('r1'), new Promise<void>((done) => (arrive = done)));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Close before it’s saved?' });
    expect(asked).toHaveTextContent('Gli will still try to send them, as long as you keep it open');
    expect(asked).not.toHaveTextContent('The report stays as it was');
    fireEvent.click(within(asked).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    await act(async () => arrive());
  });

  // The blocker still holds the touched sheet from the last render when these navigate.
  it('a saved edit goes to its report without asking', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-9'));
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
  });

  it('a discarded edit leaves without asking a second time', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
  });
});

describe('an edit opened from a report over Latest', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const pause = () => act(() => new Promise((r) => setTimeout(r, 50)));
  /** Latest, a report opened from it, and *Edit report* pressed there. */
  async function editing(kind: 'memory' | 'browser', phone?: boolean, landed = '/latest') {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    if (kind === 'browser') await pause();
    const router = renderAt(landed, kind, phone);
    await screen.findByText('Latest');
    if (landed === '/latest')
      await act(async () => router.history.push('/latest?report=r1', panelLinkState('latest')));
    const report = router.state.location.state;
    fireEvent.click(await screen.findByRole('button', { name: 'Edit report' }));
    await screen.findByTestId('sheet');
    expect(router.state.location.href).toBe('/latest?report=r1&post=r1');
    return { router, report };
  }

  it.each([
    ['Close', 'memory'],
    ['Done', 'memory'],
    ['Discard', 'memory'],
    ['Close', 'browser'],
    ['Done', 'browser'],
    ['Discard', 'browser'],
  ] as const)('%s is the step back to it, as it was opened (%s)', async (name, kind) => {
    const { router, report } = await editing(kind);
    if (name !== 'Close') act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    const button = screen.getByRole('button', { name });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
    await pause();
    // The very entry, with what closes it to Latest: not another in its place, nor a page further.
    expect(router.state.location.state).toEqual(report);
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    // And it can be edited again at once.
    press('Edit report');
    await screen.findByTestId('sheet');
    press('Close');
    await waitFor(() => expect(router.state.location.state).toEqual(report));
  });

  it('asks before it closes a touched one: Keep writing stays, Leave is the step back', async () => {
    const { router, report } = await editing('browser');
    act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    press('Close');
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() => expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument());
    await pause();
    expect(search(router).post).toBe('r1');
    press('Close');
    fireEvent.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(router.state.location.state).toEqual(report));
  });

  // The save answers the question itself. A step back the browser has made already, and the router is
  // holding, isn't made again; a link's is still to make.
  describe.each([
    ['on a laptop', false],
    ['with a phone’s Back', true],
  ])('saved while it asks whether to lose the changes, %s', (_, phone) => {
    const savedUnderTheQuestion = async () => {
      expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
      await pause();
      fireEvent.click(screen.getByRole('button', { name: 'Done', hidden: true }));
      await waitFor(() => expect(screen.queryByTestId('sheet')).not.toBeInTheDocument());
      await pause();
    };

    it.each([
      ['Close', () => press('Close')],
      ['the browser’s Back', () => window.history.back()],
      ['a link', (router: Router) => void router.navigate({ to: '/' } as never)],
    ] as const)('with %s held, it’s on the report over Latest', async (_, leave) => {
      const { router, report } = await editing('browser', phone);
      act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
      await act(async () => leave(router));
      await savedUnderTheQuestion();
      expect(router.state.location.href).toBe('/latest?report=r1');
      expect(router.state.location.state).toEqual(report);
      expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
      // The browser is where the router says, and the next Back is Latest.
      expect(window.location.search).toBe('?report=r1');
      await act(async () => window.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest'));
    });

    it('on the tab’s first page, it’s on that page, and not on the site before it', async () => {
      const { router } = await editing('browser', phone, '/latest?report=r1');
      const edit = window.history.state.__TSR_index;
      act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
      await act(async () => press('Close'));
      await savedUnderTheQuestion();
      expect(router.state.location.href).toBe('/latest?report=r1');
      expect(window.history.state.__TSR_index).toBe(edit - 1);
    });
  });
});

describe('a new report opened over a page', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const pause = () => act(() => new Promise((r) => setTimeout(r, 50)));
  /** Latest, a page opened from it that knows its own way back, and *New report* pressed there. */
  async function opened(kind: 'memory' | 'browser', phone?: boolean) {
    h.openWebDoor.mockImplementation(async () => freshSheet('b1'));
    if (kind === 'browser') await pause();
    const router = renderAt('/latest', kind, phone);
    await screen.findByText('Latest');
    const state = { ...panelLinkState('latest'), ...reportRowState() };
    await act(async () => router.history.push('/latest?report=r1', state));
    const page = router.state.location.state;
    const door = screen.getByRole('button', { name: 'New report' });
    fireEvent.click(door);
    fireEvent.click(door);
    await screen.findByTestId('sheet');
    expect(router.state.location.href).toBe('/latest?report=r1&post=new&postBody=b1');
    return { router, page };
  }

  it.each(['memory', 'browser'] as const)(
    'closes by the step back to it, as it was, though pressed twice (%s)',
    async (kind) => {
      const { router, page } = await opened(kind);
      // Under the sheet it still knows what it was opened from.
      expect(router.state.location.state).toMatchObject({ panelSource: 'latest', panelReport: 1 });
      press('Close');
      await waitFor(() => expect(router.state.location.state).toEqual(page));
      await pause();
      expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest'));
    },
  );

  it('closes so once it’s kept, or once it’s about another lake', async () => {
    const { router, page } = await opened('browser');
    act(() =>
      updateSheet((p) => ({
        ...p,
        dirty: true,
        reports: p.reports.map((r) => ({ ...r, sheet: { ...r.sheet, waterBodyId: 'b3' } })),
      })),
    );
    await waitFor(() => expect(search(router).postBody).toBeUndefined());
    press('Close');
    expect(await screen.findByText('Keep this draft?')).toBeInTheDocument();
    await pause();
    fireEvent.click(screen.getByRole('button', { name: /^Keep draft/ }));
    await waitFor(() => expect(router.state.location.state).toEqual(page));
    await pause();
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(window.location.search).toBe('?report=r1');
  });

  it.each(['memory', 'browser'] as const)(
    'posted, it’s the report, and Back is that page as it was, never an empty New report (%s)',
    async (kind) => {
      const { router, page } = await opened(kind);
      act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
      press('Done');
      await waitFor(() => expect(router.state.location.href).toBe('/report/rep-9'));
      await pause();
      expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
      expect(router.state.location.state).toEqual(page);
      await pause();
      expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
      // And the next is the page that one was opened from.
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest'));
    },
  );

  describe.each([
    ['on a laptop', undefined],
    ['with a phone’s Back', true],
  ])('a Post that lands while it asks, %s', (_, phone) => {
    it.each([
      ['Close', () => press('Close')],
      ['the browser’s Back', () => window.history.back()],
      ['a link', (router: Router) => void router.navigate({ to: '/' } as never)],
    ] as const)(
      'with %s held, is its own report, with the page it was over behind',
      async (_, leave) => {
        const { router, page } = await opened('browser', phone);
        act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
        await act(async () => leave(router));
        expect(await screen.findByText('Keep this draft?')).toBeInTheDocument();
        await pause();
        fireEvent.click(screen.getByRole('button', { name: 'Done', hidden: true }));
        await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-9'));
        await pause();
        expect(window.location.pathname).toBe('/report/rep-9');
        expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
        await act(async () => window.history.back());
        await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
        expect(router.state.location.state).toEqual(page);
        await pause();
        expect(window.location.search).toBe('?report=r1');
      },
    );
  });
});

describe('a form closed while its Post is on its way', () => {
  const pause = () => act(() => new Promise((r) => setTimeout(r, 50)));
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  /** Pressed, closed before it's out, and then it lands. */
  async function postedAfterClosing(router: Router) {
    let land = (_: unknown) => {};
    h.slowPost.mockImplementation(() => new Promise((done) => (land = done)));
    act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
    press('Post, slowly');
    press('Close');
    await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
    await pause();
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    const page = router.state.location.state;
    await act(async () => land({ kind: 'posted', postId: 'p1', reportId: 'rep-9' }));
    await waitFor(() => expect(router.state.location.href).toBe('/report/rep-9'));
    await pause();
    return page;
  }

  it.each(['memory', 'browser'] as const)(
    'opens the report over the page they closed it to, which Back is (%s)',
    async (kind) => {
      h.openWebDoor.mockImplementation(async () => freshSheet('b1'));
      if (kind === 'browser') await pause();
      const router = renderAt('/latest', kind);
      await screen.findByText('Latest');
      await act(async () =>
        router.history.push('/latest?report=r1', {
          ...panelLinkState('latest'),
          ...reportRowState(),
        }),
      );
      press('New report');
      await screen.findByTestId('sheet');
      const page = await postedAfterClosing(router);
      expect(page).toMatchObject({ panelSource: 'latest', panelReport: 1 });
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
      expect(router.state.location.state).toEqual(page);
      await pause();
      expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    },
  );

  it.each(['memory', 'browser'] as const)(
    'landed on by its address, leaves the page it closed to as it was (%s)',
    async (kind) => {
      h.openWebDoor.mockImplementation(async () => freshSheet('b1'));
      if (kind === 'browser') await pause();
      const router = renderAt('/latest?report=r1&post=new&postBody=b1', kind);
      await screen.findByTestId('sheet');
      const page = await postedAfterClosing(router);
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
      // The very entry: what the page knows of its own way back is with it.
      expect(router.state.location.state).toEqual(page);
    },
  );

  it.each(['memory', 'browser'] as const)(
    'landed on by its address and opened again from the page, is in the history once (%s)',
    async (kind) => {
      h.openWebDoor.mockImplementation(async () => freshSheet('b1'));
      let land = (_: unknown) => {};
      h.slowPost.mockImplementation(() => new Promise((done) => (land = done)));
      if (kind === 'browser') await pause();
      const router = renderAt('/latest?report=r1&post=new&postBody=b1', kind);
      await screen.findByTestId('sheet');
      const first = router.state.location.state.__TSR_index;
      act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
      press('Post, slowly');
      press('Close');
      await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
      const page = router.state.location.state;
      press('New report');
      await screen.findByTestId('sheet');
      await act(async () => land({ kind: 'posted', postId: 'p1', reportId: 'rep-9' }));
      await waitFor(() => expect(router.state.location.href).toBe('/report/rep-9'));
      await pause();
      // One step on from the page, and not two.
      expect(router.state.location.state.__TSR_index).toBe(first + 1);
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe('/latest?report=r1'));
      expect(router.state.location.state).toEqual(page);
    },
  );
});

describe('a sheet landed on by its own address', () => {
  const pause = () => act(() => new Promise((r) => setTimeout(r, 50)));
  const done = async (url: string, kind: 'memory' | 'browser', edit: boolean) => {
    h.openWebDoor.mockImplementation(async () =>
      edit ? { ...freshSheet('b1'), mode: { kind: 'edit', reportId: 'rep-9' } } : freshSheet('b1'),
    );
    if (kind === 'browser') await pause();
    const router = renderAt(url, kind);
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(router.state.location.href).toBe('/report/rep-9'));
    await pause();
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    return router;
  };

  it.each([
    ['memory', '/latest?report=r1&post=new&postBody=b1', '/latest?report=r1', false],
    ['browser', '/latest?report=r1&post=new&postBody=b1', '/latest?report=r1', false],
    ['browser', '/?post=new', '/', false],
    ['browser', '/latest?post=rep-9', '/latest', true],
  ] as const)(
    'posted or saved, leaves that page under the report (%s, %s)',
    async (kind, url, page, edit) => {
      const router = await done(url, kind, edit);
      await act(async () => router.history.back());
      await waitFor(() => expect(router.state.location.href).toBe(page));
      await pause();
      expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
      if (kind === 'browser') {
        expect(`${window.location.pathname}${window.location.search}`).toBe(page);
      }
    },
  );

  it('saved over the report’s own page, is that page, and not it twice', async () => {
    const router = await done('/report/rep-9?post=rep-9', 'browser', true);
    expect(router.history.canGoBack()).toBe(false);
    expect(window.location.pathname).toBe('/report/rep-9');
    expect(window.location.search).toBe('');
  });
});

describe('closing a new report with something in it', () => {
  const QUESTION = 'Keep this draft?';
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const asked = () => screen.findByText(QUESTION);
  const abandoned = () => h.capture.mock.calls.filter((c) => c[0] === 'report_sheet_abandoned');
  const pause = () => act(() => new Promise((r) => setTimeout(r, 50)));
  /** A new report with words in it, opened from the page before it. */
  async function written(kind: 'memory' | 'browser' = 'memory') {
    if (kind === 'browser') await pause();
    const router = renderAt('/latest', kind);
    await screen.findByText('Latest');
    await act(async () => {
      await router.navigate({ to: '/latest', search: { post: 'new' } } as never);
    });
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Black ice', dirty: true })));
    return router;
  }
  const gone = (router: ReturnType<typeof renderAt>) =>
    waitFor(() => expect(search(router).post).toBeUndefined());

  it('Keep draft closes it, and the next open has it back', async () => {
    const router = await written();
    const draftId = getSheet()?.draftId as string;
    press('Close');
    await asked();
    expect(screen.getByText(/hold on to it on this device/)).toBeVisible();
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
    press('Keep draft');
    await gone(router);
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(getSheet()?.draftId).toBe(draftId);
    expect(readStoredSheet(Date.now())?.sheet.draftId).toBe(draftId);
    expect(abandoned()).toEqual([]);
    await act(() => router.navigate({ to: '/latest', search: { post: 'new' } } as never));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', draftId);
  });

  it('Discard closes it, counts it once, and the next open is blank', async () => {
    const router = await written();
    const draftId = getSheet()?.draftId as string;
    press('Close');
    await asked();
    press('Discard');
    await gone(router);
    expect(getSheet()).toBeNull();
    expect(readStoredSheet(Date.now())).toBeNull();
    expect(abandoned()).toHaveLength(1);
    await act(() => router.navigate({ to: '/latest', search: { post: 'new' } } as never));
    await waitFor(() =>
      expect(screen.getByTestId('sheet').getAttribute('data-draft')).not.toBe(draftId),
    );
    expect(abandoned()).toHaveLength(1);
  });

  it('Keep writing, and Esc, leave it as it was', async () => {
    const router = await written();
    const before = getSheet();
    press('Close');
    await asked();
    press('Keep writing');
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    // Esc on the sheet asks too, and Esc on the question is no answer to it.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await asked();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    expect(search(router).post).toBe('new');
    expect(getSheet()).toBe(before);
  });

  it.each([['Keep draft'], ['Discard']])(
    'a link away waits for the answer, then goes where it was going: %s',
    async (answer) => {
      const router = await written();
      act(() => void router.navigate({ to: '/report/$id', params: { id: 'r7' } } as never));
      await asked();
      expect(router.state.location.pathname).toBe('/latest');
      press(answer);
      await waitFor(() => expect(router.state.location.pathname).toBe('/report/r7'));
      expect(getSheet() === null).toBe(answer === 'Discard');
    },
  );

  it.each([['Keep draft'], ['Discard']])(
    'Back waits for the answer, then goes back: %s',
    async (answer) => {
      const router = await written('browser');
      act(() => router.history.back());
      await asked();
      await pause();
      expect(search(router).post).toBe('new');
      press(answer);
      await gone(router);
      expect(router.state.location.pathname).toBe('/latest');
      await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull());
      expect(getSheet() === null).toBe(answer === 'Discard');
      await pause();
    },
  );

  it('Discard ends a file on its way to it, and nothing holds the page after', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    const draftId = getSheet()?.draftId as string;
    // Nothing written, and a file given to it: that is something in it.
    act(() => void startGpxRun(draftId, 'r', new File(['x'], 'a.gpx')));
    press('Close');
    await asked();
    press('Discard');
    await gone(router);
    expect(gpxDrafts()).toEqual([]);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('a file refused while it asks leaves the question to be answered', async () => {
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    let run: ReturnType<typeof startGpxRun> = null;
    act(() => {
      run = startGpxRun(getSheet()?.draftId as string, 'r', new File(['x'], 'a.gpx'));
    });
    press('Close');
    await asked();
    act(() => endGpxRun(run as NonNullable<typeof run>));
    expect(screen.getByText(QUESTION)).toBeVisible();
    press('Keep draft');
    await gone(router);
  });

  it('says what discarding can’t undo: a Post that may be up, a pin on the map', async () => {
    await written();
    act(() =>
      setSheetAttempt({
        kind: 'post',
        id: getSheet()?.draftId as string,
        idempotencyKey: 'k',
        status: 'creating',
        reports: [{ idempotencyKey: 'k', photos: [], sentPinIds: ['pin-1'] }],
        createdAt: 1,
        updatedAt: 1,
      } as unknown as PostDraft),
    );
    press('Close');
    await asked();
    expect(screen.getByText(SENT_LEAVE_WORDS)).toBeVisible();
    expect(screen.getByText(DELETE_WITH_PINS_WORDS)).toBeVisible();
    expect(screen.queryByText(/its photos if the page reloads/)).toBeNull();
  });

  it('doesn’t promise photos this browser wouldn’t keep', async () => {
    await written();
    h.photosNotKept = true;
    press('Close');
    await asked();
    expect(screen.getByText(/won’t keep its photos if the page reloads/)).toBeVisible();
  });

  it('Keep draft stores it again when another tab’s draft had taken its place', async () => {
    const router = await written();
    const draftId = getSheet()?.draftId as string;
    window.localStorage.clear();
    press('Close');
    await asked();
    press('Keep draft');
    await gone(router);
    expect(readStoredSheet(Date.now())?.sheet.draftId).toBe(draftId);
  });

  it('Keep draft that can’t store it after all asks whether to lose it', async () => {
    const router = await written();
    window.localStorage.clear();
    press('Close');
    await asked();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    press('Keep draft');
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    expect(search(router).post).toBe('new');
    expect(getSheet()?.title).toBe('Black ice');
    write.mockRestore();
  });

  it('with nowhere to keep it, asks whether to lose it, and Leave does', async () => {
    const router = await written();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    act(() => updateSheet((p) => ({ ...p, title: 'More' })));
    press('Close');
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    expect(screen.queryByText(QUESTION)).toBeNull();
    press('Leave without posting');
    await gone(router);
    expect(getSheet()).toBeNull();
    // Nor does the older copy the browser did store come back in its place.
    expect(readStoredSheet(Date.now())).toBeNull();
    expect(abandoned()).toHaveLength(1);
    write.mockRestore();
  });

  it('never asks over Cancel’s own question', async () => {
    const router = await written();
    press('Cancel asks');
    press('Close');
    await pause();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(search(router).post).toBe('new');
    press('Cancel answered');
    press('Close');
    await asked();
  });

  it('doesn’t ask about the draft kept behind another door’s loader', async () => {
    const router = await written();
    press('Close');
    await asked();
    press('Keep draft');
    await gone(router);
    h.openWebDoor.mockImplementation(async () => null);
    await act(() => router.navigate({ to: '/latest', search: { post: 'r1' } } as never));
    await screen.findByRole('alert');
    press('Close');
    await gone(router);
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(getSheet()?.title).toBe('Black ice');
  });

  it.each([[true], [false]])(
    'asks nothing on the way to another new report, which finds this one still up (stored: %s)',
    async (stored) => {
      const router = await written();
      if (!stored) {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('full', 'QuotaExceededError');
        });
        act(() => updateSheet((p) => ({ ...p, title: 'More' })));
      }
      act(
        () =>
          void router.navigate({ to: '/latest', search: { post: 'new', postBody: 'b9' } } as never),
      );
      expect(await screen.findByText(/You have a report started/)).toBeInTheDocument();
      expect(screen.queryByText(LEAVE_ASKED)).toBeNull();
      vi.restoreAllMocks();
    },
  );

  it('asks nothing while the Post is on its way out', async () => {
    const router = await written();
    let land: (v: unknown) => void = () => {};
    act(
      () =>
        void sendSheet(
          () => new Promise((resolve) => (land = resolve as (v: unknown) => void)) as never,
        ),
    );
    press('Close');
    await gone(router);
    expect(screen.queryByText(QUESTION)).toBeNull();
    await act(async () => land({ kind: 'posted', reportId: 'rep-1' }));
  });
});

describe('a leave question left over (5.31)', () => {
  // A Post can land while the leave question is up (a reconnect's resend) and close the sheet past
  // the blocker. What it was holding must not come back with the next sheet.
  async function heldThenPosted(router: ReturnType<typeof renderAt>, raise: () => void) {
    h.openWebDoor.mockImplementation(async () => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: 'r1' },
    }));
    await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Changed', dirty: true })));
    raise();
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    // The resend's Post landing: no press, so the question over the sheet doesn't stand in its way.
    fireEvent.click(screen.getByRole('button', { name: 'Done', hidden: true }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-9'));
    // Whatever was held is settled as the sheet goes, and never takes the author off the report.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(router.state.location.pathname).toBe('/report/rep-9');
    h.openWebDoor.mockImplementation(async () => freshSheet());
    await act(() =>
      router.navigate({
        to: '/report/$id',
        params: { id: 'rep-9' },
        search: { post: 'new' },
      } as never),
    );
    await screen.findByTestId('sheet');
  }

  it('a held × does not come back with the next sheet, nor go where it was going', async () => {
    const router = renderAt('/');
    await screen.findByText('Explore');
    await heldThenPosted(router, () =>
      fireEvent.click(screen.getByRole('button', { name: 'Close' })),
    );
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/report/rep-9');
    expect(search(router).post).toBe('new');
  });

  it('a held link does not come back with the next sheet, nor go where it was going', async () => {
    const router = renderAt('/');
    await screen.findByText('Explore');
    await heldThenPosted(router, () =>
      act(() => {
        void router.navigate({ to: '/latest' } as never);
      }),
    );
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    expect(screen.queryByText('Latest')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/report/rep-9');
    expect(search(router).post).toBe('new');
  });

  it('a held Back does not come back with the next sheet, and the next Back still works', async () => {
    const router = renderAt('/', 'browser');
    await screen.findByText('Explore');
    await heldThenPosted(router, () => act(() => router.history.back()));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText(LEAVE_ASKED)).not.toBeInTheDocument();
    // The untouched new sheet lets Back go without asking: the router follows the browser.
    act(() => router.history.back());
    await waitFor(() => expect(search(router).post).toBeUndefined());
  });
});

describe('the restore', () => {
  it('lands back on the draft a reload left, and says so', async () => {
    const kept = { ...freshSheet(), title: 'Before the reload', dirty: true };
    setSheet(kept);
    reloadPage('user_1');
    renderAt('/?post=new');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
    expect(h.openWebDoor).not.toHaveBeenCalled();
    expect(h.capture).toHaveBeenCalledWith('report_draft_restored');
  });

  it('sends once, after a restore that comes back owed a resend', async () => {
    const kept = { ...freshSheet('b1'), title: 'As pressed', dirty: true };
    setSheet(kept);
    const failed: PostDraft = {
      kind: 'post',
      id: kept.draftId,
      idempotencyKey: kept.idempotencyKey,
      status: 'pending',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    };
    setSheetAttempt(failed);
    reloadPage('user_1');
    h.postSheetOnWeb.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-7' });
    const router = renderAt('/?post=new');
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-7'));
    expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1);
    expect(h.capture).toHaveBeenCalledWith('report_post_retried', { offline: true });
    expect(h.capture).toHaveBeenCalledWith('report_posted', { report_count: 1 });
  });

  it('a restore whose resend a limit still holds says when it can go, and keeps the Post', async () => {
    const kept = { ...freshSheet('b1'), title: 'As pressed', dirty: true };
    setSheet(kept);
    const failed: PostDraft = {
      kind: 'post',
      id: kept.draftId,
      idempotencyKey: kept.idempotencyKey,
      status: 'pending',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    };
    setSheetAttempt(failed);
    reloadPage('user_1');
    const refusal = {
      code: 'rate_limited',
      message: 'You can send it at 4:10 PM.',
      limit: 'report',
      retryAt: Date.now() + 60_000,
    };
    h.postSheetOnWeb.mockResolvedValue({
      kind: 'refused',
      message: refusal.message,
      draft: failed,
      refusal,
    });
    renderAt('/?post=new');
    await waitFor(() => expect(h.toastRefusal).toHaveBeenCalledWith(refusal));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
  });

  /** A restore owed a resend, whose resend is held until the test lands it. */
  function restoreOwedResend() {
    const kept = { ...freshSheet('b1'), title: 'As pressed', dirty: true };
    setSheet(kept);
    setSheetAttempt({
      kind: 'post',
      id: kept.draftId,
      idempotencyKey: kept.idempotencyKey,
      status: 'pending',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    });
    reloadPage('user_1');
    const held: { land: (v: unknown) => void; draftId: string } = {
      land: () => {},
      draftId: kept.draftId,
    };
    h.postSheetOnWeb.mockImplementation(() => new Promise((r) => (held.land = r)));
    return held;
  }

  it('a resend that lands after another sheet opened leaves that sheet alone', async () => {
    const held = restoreOwedResend();
    const router = renderAt('/?post=new');
    await waitFor(() => expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    // Another sheet is open by the time the old resend lands (an account change, say).
    const other = { ...freshSheet('b2'), title: 'New work', dirty: true };
    act(() => setSheet(other));
    await act(() => router.navigate({ to: '/', search: { post: 'new' } } as never));
    await waitFor(() =>
      expect(screen.getByTestId('sheet')).toHaveAttribute('data-draft', other.draftId),
    );

    await act(async () => held.land({ kind: 'posted', postId: 'p1', reportId: 'rep-7' }));
    expect(h.capture).toHaveBeenCalledWith('report_posted', { report_count: 1 });
    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByTestId('sheet')).toHaveAttribute('data-draft', other.draftId);
    let open: PostSheet | null = null;
    function Probe() {
      open = useSheet();
      return null;
    }
    render(<Probe />);
    expect(open).toMatchObject({ draftId: other.draftId, title: 'New work' });
  });

  it('a resend that lands after the author closed its sheet does not pull them to the report', async () => {
    const held = restoreOwedResend();
    const router = renderAt('/?post=new');
    await waitFor(() => expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    await act(() => router.navigate({ to: '/latest' } as never));

    await act(async () => held.land({ kind: 'posted', postId: 'p1', reportId: 'rep-7' }));
    expect(h.capture).toHaveBeenCalledWith('report_posted', { report_count: 1 });
    expect(router.state.location.pathname).toBe('/latest');
    // Posted is posted: the store forgot it, so it never comes back as a draft.
    expect(window.localStorage.getItem('skating.reportSheet.v2')).toBeNull();
  });

  it('nor once they have left the pages it is on', async () => {
    const { draftId } = restoreOwedResend();
    const run = startGpxRun(draftId, 'r', new File([''], 'a.gpx')) as GpxRun;
    renderAt('/?post=new');
    await screen.findByTestId('sheet');
    await act(() => new Promise((r) => setTimeout(r, 50)));
    cleanup();
    endGpxRun(run);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.postSheetOnWeb).not.toHaveBeenCalled();
  });

  it('a resend waiting on a file doesn’t go once the author has closed its sheet', async () => {
    const { draftId } = restoreOwedResend();
    const run = startGpxRun(draftId, 'r', new File([''], 'a.gpx')) as GpxRun;
    const router = renderAt('/?post=new');
    await screen.findByTestId('sheet');
    await act(() => new Promise((r) => setTimeout(r, 50)));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep draft' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    await act(async () => endGpxRun(run));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(h.postSheetOnWeb).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalledWith('report_post_retried', expect.anything());
  });

  it('a lake filled in and left untouched is not on the next blank report', async () => {
    const seeded: PostSheet = { ...freshSheet('b1'), door: 'body', dirty: false };
    const blank: PostSheet = { ...freshSheet(), door: 'page' };
    h.openWebDoor.mockResolvedValue(blank);
    setSheet(seeded);
    renderAt('/latest?post=new');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', blank.draftId);
    expect(blank.draftId).not.toBe(seeded.draftId);
    expect(h.openWebDoor.mock.calls[0]?.[1]).toEqual({});
  });

  it('opens fresh when the stored draft answers another door', async () => {
    setSheet({ ...freshSheet('other'), dirty: false });
    reloadPage('user_1');
    renderAt('/?post=new&postBody=b1');
    await screen.findByTestId('sheet');
    expect(h.openWebDoor).toHaveBeenCalledTimes(1);
    expect(h.capture).not.toHaveBeenCalledWith('report_draft_restored');
  });
});

describe('a report begun on another lake', () => {
  const begun = (): PostSheet => {
    const sheet = freshSheet('b1');
    return {
      ...sheet,
      title: 'Typed',
      dirty: true,
      reports: sheet.reports.map((r) => ({ ...r, bodyName: 'Mascoma Lake' })),
    };
  };
  const lakes = () => getSheet()?.reports.map((r) => r.sheet.waterBodyId);
  const question = () => screen.queryByRole('alertdialog');
  const answer = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it.each([
    ['still open in this page', false],
    ['kept by the browser', true],
  ])('asks before a draft %s opens on another lake', async (_, reloaded) => {
    const draft = begun();
    setSheet(draft);
    if (reloaded) reloadPage('user_1');
    const router = renderAt('/latest?post=new&postBody=b2');
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleName(
      'You have a report started for Mascoma Lake',
    );
    // Nothing of the other lake's report is up behind it, nor a frame waiting for one.
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(screen.queryByLabelText('Opening the report')).toBeNull();

    answer('Keep writing it');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', draft.draftId);
    expect(question()).toBeNull();
    expect(getSheet()).toMatchObject({ title: 'Typed', dirty: true });
    expect(lakes()).toEqual(['b1']);
    expect(h.openWebDoor).not.toHaveBeenCalled();
    // A reload of the report they went back to isn't asked about the lake they turned down.
    await waitFor(() => expect(search(router)).toEqual({ post: 'new' }));
    expect(screen.getByTestId('sheet')).toHaveAttribute('data-draft', draft.draftId);
    expect(question()).toBeNull();
  });

  it('adds the lake as another stop on the same post, and opens on it', async () => {
    const draft = begun();
    setSheet(draft);
    const router = renderAt('/latest?post=new&postBody=b2');
    await screen.findByRole('alertdialog');
    answer('Add Lake b2 to it');
    const sheet = await screen.findByTestId('sheet');
    expect(sheet).toHaveAttribute('data-draft', draft.draftId);
    expect(lakes()).toEqual(['b1', 'b2']);
    expect(getSheet()?.reports[1]?.bodyName).toBe('Lake b2');
    expect(sheet).toHaveAttribute('data-start-on', getSheet()?.reports[1]?.id);
    // The draft is about it now, so the address still says so.
    expect(search(router)).toEqual({ post: 'new', postBody: 'b2' });
  });

  it.each([
    ['Not now', () => answer('Not now')],
    ['Escape', () => fireEvent.keyDown(question() as HTMLElement, { key: 'Escape' })],
  ])('%s leaves them on the page, and the draft as it was', async (_, leave) => {
    const draft = begun();
    setSheet(draft);
    const router = renderAt('/latest?post=new&postBody=b2');
    await screen.findByRole('alertdialog');
    leave();
    await waitFor(() => expect(search(router)).toEqual({}));
    expect(router.state.location.pathname).toBe('/latest');
    expect(question()).toBeNull();
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(getSheet()).toBe(draft);
  });

  it('Back from the question is the page before, and it asks again next time', async () => {
    setSheet(begun());
    const router = renderAt('/latest');
    const ask = () =>
      act(() =>
        router.navigate({ to: '/latest', search: { post: 'new', postBody: 'b2' } } as never),
      );
    await ask();
    await screen.findByRole('alertdialog');
    act(() => router.history.back());
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(lakes()).toEqual(['b1']);
    await ask();
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });

  describe('with a send still owed it', () => {
    /** Pressed *Post* on, the connection lost, the tab reloaded. */
    function owed() {
      const draft = begun();
      setSheet(draft);
      setSheetAttempt({
        kind: 'post',
        id: draft.draftId,
        idempotencyKey: draft.idempotencyKey,
        status: 'pending',
        reports: [],
        createdAt: 1,
        updatedAt: 1,
      });
      reloadPage('user_1');
      const held: { land: (v: unknown) => void } = { land: () => {} };
      h.postSheetOnWeb.mockImplementation(() => new Promise((r) => (held.land = r)));
      return { draft, held };
    }
    const posted = { kind: 'posted', postId: 'p1', reportId: 'rep-7' };

    it.each([
      ['Keep writing it', ['b1']],
      ['Add Lake b2 to it', ['b1', 'b2']],
    ])('%s sends nothing: it was said not to be posted, and Post is theirs', async (name, on) => {
      const { draft } = owed();
      renderAt('/latest?post=new&postBody=b2');
      await screen.findByRole('alertdialog');
      answer(name);
      expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', draft.draftId);
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(lakes()).toEqual(on);
      expect(h.postSheetOnWeb).not.toHaveBeenCalled();
      // Nor after a reload: what was owed was let go of, not put off.
      expect(getSheetResend()).toBe('none');
      expect(window.localStorage.getItem('skating.reportSheet.v2')).not.toContain('resendArmed');
    });

    it.each([
      ['is no lake', null],
      [
        'was merged into one the draft has',
        { available: true, body: { _id: 'b1', name: 'Mascoma Lake' } },
      ],
    ])('goes out, and to its report, when the lake asked for %s', async (_, read) => {
      h.lake.mockResolvedValue(read);
      const { held } = owed();
      const router = renderAt('/latest?post=new&postBody=b2');
      await waitFor(() => expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1));
      // The address drops the lake while the send is out; it's the same opening for all that.
      await waitFor(() => expect(search(router)).toEqual({ post: 'new' }));
      await act(async () => held.land(posted));
      await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-7'));
      expect(screen.queryByTestId('sheet')).toBeNull();
      expect(h.openWebDoor).not.toHaveBeenCalled();
      expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1);
    });

    it('goes to its report when it lands just as the address drops the lake', async () => {
      h.lake.mockResolvedValue(null);
      const { held } = owed();
      const router = renderAt('/latest?post=new&postBody=b2');
      const off = router.subscribe('onBeforeLoad', () => {
        if (router.latestLocation.href !== '/latest?post=new') return;
        off();
        held.land(posted);
      });
      await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-7'));
      expect(h.openWebDoor).not.toHaveBeenCalled();
    });

    it('goes to its report when it lands on the draft closed and opened again', async () => {
      const { held } = owed();
      const router = renderAt('/latest?post=new');
      await waitFor(() => expect(h.postSheetOnWeb).toHaveBeenCalledTimes(1));
      fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
      await waitFor(() => expect(search(router)).toEqual({}));
      await act(() => router.navigate({ to: '/latest', search: { post: 'new' } } as never));
      await screen.findByTestId('sheet');
      await act(async () => held.land(posted));
      await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-7'));
    });
  });

  describe('when the lake’s own read doesn’t answer', () => {
    const slow = () => h.lake.mockImplementation(() => new Promise(() => {}));
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('says it’s opening, then asks without the lake: keep it, or not now', async () => {
      slow();
      const draft = begun();
      setSheet(draft);
      const router = renderAt('/latest?post=new&postBody=b2');
      expect(await screen.findByLabelText('Opening the report')).toBeInTheDocument();
      expect(question()).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(question()).toHaveTextContent(/We can’t reach this lake’s details right now/);
      expect(screen.queryByLabelText('Opening the report')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
      answer('Keep writing it');
      expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', draft.draftId);
      await waitFor(() => expect(search(router)).toEqual({ post: 'new' }));
    });

    it('asks almost at once offline', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      slow();
      setSheet(begun());
      renderAt('/latest?post=new&postBody=b2');
      await waitFor(() => expect(h.lake).toHaveBeenCalled());
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(question()).not.toBeNull();
    });

    it('can be closed while it waits, and the late answer asks nothing', async () => {
      let land: (v: unknown) => void = () => {};
      h.lake.mockImplementation(() => new Promise((r) => (land = r)));
      const draft = begun();
      setSheet(draft);
      const router = renderAt('/latest?post=new&postBody=b2');
      await screen.findByLabelText('Opening the report');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(search(router)).toEqual({}));
      await act(async () => land({ available: true, body: { _id: 'b2', name: 'Lake b2' } }));
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(question()).toBeNull();
      expect(screen.queryByTestId('sheet')).toBeNull();
      expect(getSheet()).toBe(draft);
    });
  });

  it('never leaves the loader up with no way out of it', async () => {
    h.openWebDoor.mockImplementation(() => new Promise(() => {}));
    const router = renderAt('/latest?post=new&postBody=b2');
    await screen.findByLabelText('Opening the report');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(search(router)).toEqual({}));
    expect(screen.queryByLabelText('Opening the report')).toBeNull();
  });

  it('opens on the lake’s own stop without asking, when the draft has one', async () => {
    const draft = begun();
    const other = { ...draft.reports[0], id: 'stop-2' } as PostSheet['reports'][number];
    const both = {
      ...draft,
      reports: [
        ...draft.reports,
        { ...other, bodyName: 'Lake Morey', sheet: { ...other.sheet, waterBodyId: 'b2' } },
      ],
    };
    setSheet(both);
    renderAt('/?post=new&postBody=b2');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-start-on', 'stop-2');
    expect(h.lake).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it('gives an untouched draft’s place to the new lake, as it always did', async () => {
    setSheet({ ...begun(), dirty: false });
    renderAt('/?post=new&postBody=b2');
    await screen.findByTestId('sheet');
    expect(h.openWebDoor.mock.calls[0]?.[1]).toEqual({ body: 'b2' });
    expect(question()).toBeNull();
  });

  it('opens a Post that went out as it is: it takes no lake', async () => {
    const sheet = begun();
    setSheet(sheet);
    setSheetAttempt({
      kind: 'post',
      id: sheet.draftId,
      idempotencyKey: sheet.idempotencyKey,
      status: 'creating',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    });
    renderAt('/?post=new&postBody=b2');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', sheet.draftId);
    expect(h.lake).not.toHaveBeenCalled();
  });

  it('opens the draft when the address names no lake at all', async () => {
    h.lake.mockResolvedValue(null);
    const draft = begun();
    setSheet(draft);
    renderAt('/?post=new&postBody=nonsense');
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', draft.draftId);
    expect(question()).toBeNull();
    expect(lakes()).toEqual(['b1']);
  });

  it('asks nothing of someone who changes the lake in the report they opened', async () => {
    const router = renderAt('/?post=new&postBody=b1');
    h.openWebDoor.mockResolvedValue(freshSheet('b1'));
    const before = await screen.findByTestId('sheet');
    act(() =>
      updateSheet((p) => ({
        ...p,
        dirty: true,
        reports: p.reports.map((r) => ({ ...r, sheet: { ...r.sheet, waterBodyId: 'b3' } })),
      })),
    );
    await waitFor(() => expect(search(router)).toEqual({ post: 'new' }));
    // The very same sheet: rebuilt, it would lose which tab and which question they were on.
    expect(screen.getByTestId('sheet')).toBe(before);
    expect(question()).toBeNull();
    expect(lakes()).toEqual(['b3']);
    expect(opened()).toHaveLength(1);
  });
});

describe('abandonment', () => {
  it('a hidden page leaves a marker; the next open counts it when the draft did not come back', async () => {
    renderAt('/?post=new');
    await screen.findByTestId('sheet');
    act(() => updateSheet((p) => ({ ...p, title: 'Typed', dirty: true })));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(JSON.parse(window.localStorage.getItem(ABANDON_KEY) ?? 'null')).toMatchObject({
      sectionsAnswered: 0,
    });
    // The next page: a different account's browser state, so the draft does not come back.
    window.localStorage.removeItem('skating.reportSheet.v2');
    reloadPage('user_1');
    h.capture.mockReset();
    renderAt('/?post=new');
    await waitFor(() =>
      expect(h.capture).toHaveBeenCalledWith('report_sheet_abandoned', { sections_answered: 0 }),
    );
    expect(window.localStorage.getItem(ABANDON_KEY)).toBeNull();
  });

  it('a reload that brings the draft back is not an abandonment', async () => {
    const kept = { ...freshSheet(), title: 'Typed', dirty: true };
    setSheet(kept);
    window.localStorage.setItem(
      ABANDON_KEY,
      JSON.stringify({ draftId: kept.draftId, sectionsAnswered: 2 }),
    );
    reloadPage('user_1');
    renderAt('/?post=new');
    await screen.findByTestId('sheet');
    expect(h.capture).not.toHaveBeenCalledWith('report_sheet_abandoned', expect.anything());
    expect(getSheetAttempt()).toBeNull();
    bindSheetOwner('user_1');
  });
});

describe('a link from when an accident had a door of its own (D503)', () => {
  const stale = '/?post=new&postBody=b1&postAccident=true';
  const nothingAdded = () => {
    expect(getSheet()?.reports).toHaveLength(1);
    expect(getSheet()?.reports[0]?.sheet.scalars.accident).toBeUndefined();
    expect(h.capture).not.toHaveBeenCalledWith('accident_section_added', expect.anything());
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.toastRefusal).not.toHaveBeenCalled();
  };

  it('opens an ordinary new report on its lake, and closes like one', async () => {
    const router = renderAt(stale);
    await screen.findByTestId('sheet');
    expect(h.openWebDoor.mock.calls[0]?.[1]).toEqual({ body: 'b1' });
    nothingAdded();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('sheet')).toBeNull());
    // The old param is nobody's now, so it's left in the address and read by nothing.
    expect(search(router)).not.toHaveProperty('post');
    expect(search(router)).not.toHaveProperty('postBody');
  });

  it('leaves a report already being written as it is', async () => {
    const kept = { ...freshSheet('b1'), title: 'A long day', dirty: true };
    setSheet(kept);
    renderAt(stale);
    await screen.findByTestId('sheet');
    expect(getSheet()).toMatchObject({ draftId: kept.draftId, title: 'A long day' });
    nothingAdded();
  });
});

describe('Save it for later (D503)', () => {
  const told = () => ({ ...freshSheet('b1'), title: 'Tell it tomorrow', dirty: true });
  const settled = async () => {
    await screen.findByTestId('sheet');
    await act(() => whenSheetPhotosSettled());
  };

  it('closes, says where the draft is, and New report brings it back', async () => {
    const kept = told();
    setSheet(kept);
    const router = renderAt('/?post=new');
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => expect(screen.queryByTestId('sheet')).not.toBeInTheDocument());
    expect(h.toast).toHaveBeenCalledWith({ title: ACCIDENT_WEB_WORDS.saved });
    await act(() => router.navigate({ to: '/latest', search: { post: 'new' } } as never));
    expect(await screen.findByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId);
  });

  it('outlives an edit of another report, saved or thrown away', async () => {
    h.openWebDoor.mockImplementation(async (_c, params: { edit?: string }) => ({
      ...freshSheet('b1'),
      mode: { kind: 'edit', reportId: params.edit },
    }));
    const kept = told();
    setSheet(kept);
    const router = renderAt('/?post=new');
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => expect(screen.queryByTestId('sheet')).not.toBeInTheDocument());
    for (const leave of ['Discard', 'Done']) {
      await act(() => router.navigate({ to: '/', search: { post: 'r1' } } as never));
      await waitFor(() => expect(sheetMode()).toBe('edit'));
      fireEvent.click(screen.getByRole('button', { name: leave }));
      await waitFor(() => expect(screen.queryByTestId('sheet')).not.toBeInTheDocument());
    }
    expect(h.capture.mock.calls.some((c) => c[0] === 'report_sheet_abandoned')).toBe(false);
    await act(() => router.navigate({ to: '/', search: { post: 'new' } } as never));
    await waitFor(() =>
      expect(screen.getByTestId('sheet')).toHaveAttribute('data-draft', kept.draftId),
    );
  });

  it('stores it again when another tab’s draft had taken its place', async () => {
    const kept = told();
    setSheet(kept);
    renderAt('/?post=new');
    await settled();
    window.localStorage.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => expect(screen.queryByTestId('sheet')).not.toBeInTheDocument());
    expect(readStoredSheet(Date.now())?.sheet.draftId).toBe(kept.draftId);
  });

  it('promises nothing when this browser wouldn’t keep it: the leave asks instead', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    setSheet(told());
    renderAt('/?post=new');
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(h.toast).not.toHaveBeenCalledWith({ title: ACCIDENT_WEB_WORDS.saved });
    vi.restoreAllMocks();
  });

  const sheetMode = () => screen.queryByTestId('sheet')?.getAttribute('data-mode');
});
