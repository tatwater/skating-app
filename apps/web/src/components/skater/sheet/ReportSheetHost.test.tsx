import { accidentSheet, type PostDraft, type PostSheet, skateDoorPath } from '@skating/core';
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { whenSheetPhotosSettled } from '@/lib/sheetPhotos';
import {
  bindSheetOwner,
  getSheet,
  getSheetAttempt,
  setSheet,
  setSheetAttempt,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import { installFakeStore, openSheet, reloadPage, stubObjectUrls } from '@/lib/sheetStore.fixtures';
import { skaterRootSearchSchema } from '@/lib/skaterSearch';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { ReportSheetHost } from './ReportSheetHost';
import { SHEET_FRAME } from './sheetFrame';
import { ABANDON_KEY, reportSheetLinkState } from './sheetHostModel';

vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  openWebDoor: vi.fn(),
  postSheetOnWeb: vi.fn(),
  toastRefusal: vi.fn(),
  openSkateDoor: vi.fn(),
  toast: vi.fn(),
  /** This browser couldn't keep a photo that's on the sheet. */
  photosNotKept: false,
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
vi.mock('@/lib/analytics', () => ({ useAnalytics: () => ({ capture: h.capture }) }));
vi.mock('@/lib/limitToast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/limitToast')>()),
  toastRefusal: (...args: unknown[]) => h.toastRefusal(...args),
}));
vi.mock('convex/react', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useConvex: () => ({}),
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
      accidentAt,
    }: {
      leaveAsked?: boolean;
      accidentAt?: string | null;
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
        data-leave-asked={leaveAsked ? '' : undefined}
        data-accident-at={accidentAt ?? undefined}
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

/** `reload`: the browser's own entry as the page left it, its state with it, as a reload finds it. */
function renderAt(url: string, kind: 'memory' | 'browser' | 'reload' = 'memory') {
  const root = createRootRoute({
    validateSearch: skaterRootSearchSchema,
    component: () => (
      <>
        <Outlet />
        <ReportSheetHost />
      </>
    ),
  });
  const page = (path: string, text: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => <p>{text}</p> });
  const router = createRouter({
    routeTree: root.addChildren([
      page('/', 'Explore'),
      page('/latest', 'Latest'),
      page('/report/$id', 'The report'),
    ]),
    history:
      kind === 'memory'
        ? createMemoryHistory({ initialEntries: [url] })
        : kind === 'browser'
          ? browserAt(url)
          : createBrowserHistory(),
  });
  render(<RouterProvider router={router} />);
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
beforeEach(() => {
  h.photosNotKept = false;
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
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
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
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
    expect(leaves()).toBe(true);
    // Posted, thrown away or stored after all: nothing is at stake.
    h.photosNotKept = false;
    act(() => setSheet(null));
    expect(leaves()).toBe(false);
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
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    expect(screen.getByTestId('sheet')).toHaveAttribute('data-leave-asked');
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.getByTestId('sheet')).not.toHaveAttribute('data-leave-asked'),
    );
  });

  it('asks before Back takes a touched edit away; Keep writing stays', async () => {
    const router = await editOpen();
    act(() => router.history.back());
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument(),
    );
    expect(search(router).post).toBe('r1');
    expect(screen.getByTestId('sheet')).toBeInTheDocument();
  });

  // Raised by the ×, not Back: jsdom's Back is a popstate queued on the file's shared history.
  it('Esc on the question keeps writing: the sheet under it does not take the Esc too', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument(),
    );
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
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
    // Held, not left waiting: once Cancel's question is answered, a leave asks as it always does.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel answered' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
  });

  it('asks before the × closes a touched edit; Leave goes and forgets the edit', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Leave without posting/ }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(screen.queryByTestId('sheet')).not.toBeInTheDocument();
  });

  // The blocker still holds the touched sheet from the last render when these navigate.
  it('a saved edit goes to its report without asking', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/report/rep-9'));
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
  });

  it('a discarded edit leaves without asking a second time', async () => {
    const router = await editOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(search(router).post).toBeUndefined());
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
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
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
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
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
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
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
    expect(screen.queryByText('Latest')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/report/rep-9');
    expect(search(router).post).toBe('new');
  });

  it('a held Back does not come back with the next sheet, and the next Back still works', async () => {
    const router = renderAt('/', 'browser');
    await screen.findByText('Explore');
    await heldThenPosted(router, () => act(() => router.history.back()));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument();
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
    const held: { land: (v: unknown) => void } = { land: () => {} };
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

  it('opens fresh when the stored draft answers another door', async () => {
    setSheet({ ...freshSheet('other'), dirty: false });
    reloadPage('user_1');
    renderAt('/?post=new&postBody=b1');
    await screen.findByTestId('sheet');
    expect(h.openWebDoor).toHaveBeenCalledTimes(1);
    expect(h.capture).not.toHaveBeenCalledWith('report_draft_restored');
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

describe('Someone went through the ice, as the door (D503)', () => {
  const door = '/?post=new&postBody=b1&postAccident=true';
  const accidentDoor = () =>
    h.openWebDoor.mockImplementation(async (_c, params: { body?: string; accident?: true }) => {
      const sheet = freshSheet(params.body);
      return params.accident
        ? {
            ...sheet,
            reports: sheet.reports.map((r) => ({
              ...r,
              sheet: accidentSheet(Date.now(), r.sheet.waterBodyId),
            })),
          }
        : sheet;
    });
  const added = () => h.capture.mock.calls.filter((c) => c[0] === 'accident_section_added');
  const sheet = () => screen.getByTestId('sheet');

  it('opens a new report at that section, and counts where from', async () => {
    accidentDoor();
    renderAt(door);
    await waitFor(() =>
      expect(sheet()).toHaveAttribute('data-accident-at', getSheet()?.reports[0]?.id),
    );
    expect(h.openWebDoor.mock.calls[0]?.[1]).toEqual({ body: 'b1', accident: true });
    expect(added()).toEqual([['accident_section_added', { entry: 'water_body' }]]);
  });

  it('joins a report already being written, which keeps everything, and says so', async () => {
    accidentDoor();
    const kept = { ...freshSheet('b1'), title: 'A long day', dirty: true };
    setSheet(kept);
    renderAt(door);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: ACCIDENT_WEB_WORDS.joined }));
    expect(getSheet()).toMatchObject({ draftId: kept.draftId, title: 'A long day' });
    expect(getSheet()?.reports).toHaveLength(1);
    expect(getSheet()?.reports[0]?.sheet.scalars.accident).toEqual({ who: [] });
    expect(sheet()).toHaveAttribute('data-accident-at', kept.reports[0]?.id);
  });

  it('joins one a reload brings back', async () => {
    accidentDoor();
    const kept = { ...freshSheet('b1'), title: 'Half written', dirty: true };
    setSheet(kept);
    await whenSheetPhotosSettled();
    reloadPage('user_1');
    renderAt(door);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: ACCIDENT_WEB_WORDS.joined }));
    expect(getSheet()).toMatchObject({ draftId: kept.draftId, title: 'Half written' });
    expect(getSheet()?.reports[0]?.sheet.scalars.accident).toEqual({ who: [] });
  });

  it('is answered once: a reload doesn’t put back a section taken out, or a lake changed since', async () => {
    accidentDoor();
    renderAt(door, 'browser');
    await screen.findByTestId('sheet');
    // They picked the wrong lake, and nobody went in after all.
    act(() =>
      updateSheet((post) => ({
        ...freshSheet('b2'),
        draftId: post.draftId,
        title: 'A quiet day',
        dirty: true,
      })),
    );
    await act(() => whenSheetPhotosSettled());
    cleanup();
    reloadPage('user_1');
    renderAt(door, 'reload');
    await screen.findByTestId('sheet');
    await act(async () => {});
    expect(getSheet()).toMatchObject({ title: 'A quiet day' });
    expect(getSheet()?.reports).toHaveLength(1);
    expect(getSheet()?.reports[0]?.sheet.scalars.accident).toBeUndefined();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('a reload still opens at the section while it’s there', async () => {
    accidentDoor();
    renderAt(door, 'browser');
    await screen.findByTestId('sheet');
    act(() => updateSheet((post) => ({ ...post, title: 'Half written', dirty: true })));
    await act(() => whenSheetPhotosSettled());
    cleanup();
    reloadPage('user_1');
    renderAt(door, 'reload');
    await waitFor(() =>
      expect(sheet()).toHaveAttribute('data-accident-at', getSheet()?.reports[0]?.id),
    );
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('goes to the section that’s there already, with nothing to say', async () => {
    accidentDoor();
    const base = freshSheet('b1');
    setSheet({
      ...base,
      dirty: true,
      reports: base.reports.map((r) => ({ ...r, sheet: accidentSheet(Date.now(), 'b1') })),
    });
    renderAt(door);
    await waitFor(() => expect(sheet()).toHaveAttribute('data-accident-at', base.reports[0]?.id));
    expect(h.toast).not.toHaveBeenCalled();
    expect(added()).toEqual([]);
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
