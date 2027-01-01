import { openPostSheet, POST_MAX_REPORTS, type PostSheet, updateReport } from '@skating/core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAccountScoped } from '@/lib/accountScoped';
import {
  bindSheetOwner,
  getSheet,
  getSheetResend,
  restoreStoredSheet,
  setSheet,
  setSheetAttempt,
  throwSheetAway,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import { installFakeStore, reloadPage } from '@/lib/sheetStore.fixtures';
import { recordSheetTrack, resetSheetTracksForTests, sheetTracks } from '@/lib/sheetTracks';
import { SKATE_DOOR_WORDS, WATCH_CARD_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { AddTrack } from './AddTrack';
import { MovedNotes } from './MovedNotes';
import { SheetSlotsProvider } from './sheetSlots';
import { WatchSkates } from './WatchSkates';
import {
  leadSkate,
  SkateShape,
  skateWhen,
  useMoreBelow,
  type WatchSkateListing,
  WatchSkatesList,
} from './WatchSkatesList';
import { WhichLakeCards } from './WhichLakeCards';

const h = vi.hoisted(() => ({
  auth: { isLoading: false, isAuthenticated: true },
  answers: new Map<string, unknown>(),
  oneShot: new Map<string, unknown>(),
  mutation: vi.fn(async () => null),
  /** `connections.begin`, the one mutation a card calls through `useMutation`. */
  begin: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => h.auth,
  useQuery: (ref: unknown, args: unknown) =>
    args === 'skip' ? undefined : h.answers.get(getFunctionName(ref as never)),
  useMutation: () => h.begin,
  useConvex: () => ({
    query: async (ref: unknown) => {
      const a = h.oneShot.get(getFunctionName(ref as never));
      if (a instanceof Error) throw a;
      return a;
    },
    mutation: h.mutation,
  }),
}));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (...args: unknown[]) => h.toast(...args),
}));

const at = (h0: number, m = 0, daysAgo = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h0, m, 0, 0);
  return d.getTime();
};

const listing = (over: Partial<WatchSkateListing> = {}): WatchSkateListing => ({
  activityId: 'a1',
  credit: 'Garmin fēnix 8',
  startTime: at(9, 30),
  endTime: at(11, 30),
  waterBodyId: 'mascoma',
  waterBodyName: 'Mascoma Lake',
  path: {
    type: 'LineString',
    coordinates: [
      [-72.1, 43.6],
      [-72.11, 43.61],
    ],
  },
  dismissed: false,
  ...over,
});
/** The same row as the server lists it: still to report, or reported already. */
const served = (over: Partial<WatchSkateListing> = {}, state = 'postable') => ({
  ...listing(over),
  state,
});

const LIST: WatchSkateListing[] = [
  listing(),
  listing({
    activityId: 'a2',
    waterBodyName: 'Crystal Lake',
    startTime: at(7, 50, 2),
    endTime: at(8, 40, 2),
  }),
  listing({ activityId: 'a3', waterBodyName: 'Goose Pond', dismissed: true }),
];

beforeEach(() => {
  h.auth = { isLoading: false, isAuthenticated: true };
  h.answers.clear();
  h.oneShot.clear();
  h.oneShot.set('gpsActivities:mineByIds', []);
  h.mutation.mockClear();
  h.begin.mockReset();
  h.toast.mockReset();
  installFakeStore();
  reloadPage('user_1');
  resetSheetTracksForTests();
  forgetAccountScoped();
});

describe('skateWhen', () => {
  const now = at(12);

  it('says the day, the clock span in the viewer’s zone and the length', () => {
    expect(skateWhen(listing(), now)).toBe('Today · 9:30–11:30 AM · 2h');
    expect(skateWhen(listing({ elapsedSeconds: 50 * 60 }), now)).toMatch(/ · 50m$/);
  });

  it('says the start alone for a skate with no end', () => {
    expect(skateWhen(listing({ endTime: undefined }), now)).toBe('Today · 9:30 AM');
  });

  it('says the day a skate ended on when it ran past midnight', () => {
    const late = listing({ startTime: at(-2), endTime: at(1) - 30 * 60_000 });
    expect(skateWhen(late, at(12))).toBe('Yesterday · 10:00 PM – Today 12:30 AM · 2h 30m');
  });

  it('reads the day and times in the zone it is given', () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(skateWhen(listing(), now, zone)).toBe(skateWhen(listing(), now));
    // Two zones twenty-five hours apart read the same skate differently, whatever zone CI runs in
    // (a comparison with the runtime's own zone is equal when CI runs at UTC+14).
    expect(skateWhen(listing(), now, 'Pacific/Kiritimati')).not.toBe(
      skateWhen(listing(), now, 'Pacific/Pago_Pago'),
    );
  });
});

describe('leadSkate', () => {
  it('leads with the newest one that may start a report and wasn’t set aside', () => {
    expect(leadSkate(LIST)).toBe('a1');
    expect(leadSkate([LIST[2] as WatchSkateListing])).toBeNull();
  });
});

describe('WatchSkatesList', () => {
  it('lists the skates in the server’s order: Start for each, solid on the first, no delete', async () => {
    const onStart = vi.fn();
    render(
      <WatchSkatesList
        skates={LIST}
        now={at(12)}
        busyId={null}
        onStart={onStart}
        shapeOf={() => null}
      />,
    );
    const card = screen.getByRole('list');
    const rows = within(card).getAllByRole('listitem');
    expect(rows.map((r) => r.querySelector('[data-slot="watch-skate-lake"]')?.textContent)).toEqual(
      ['Mascoma Lake', 'Crystal Lake', 'Goose Pond'],
    );
    expect(rows[0]).toHaveAttribute('data-lead');
    expect(rows[2]).toHaveAttribute('data-dismissed');
    // The lake, its device beneath it, then when.
    const lines = rows[0]?.querySelector('[data-slot="watch-skate-lake"]')?.parentElement;
    expect([...(lines?.children ?? [])].map((el) => (el as HTMLElement).dataset.slot)).toEqual([
      'watch-skate-lake',
      'device-credit',
      'watch-skate-when',
    ]);
    expect(within(card).getAllByRole('button', { name: 'Start' })).toHaveLength(3);
    expect(within(card).queryByRole('button', { name: /delete|remove/i })).toBeNull();
    expect(within(rows[0] as HTMLElement).getByText('Garmin fēnix 8')).toBeVisible();
    await userEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenCalledWith(LIST[1]);
  });

  it('holds every Start while one is under way, and says when there’s nothing yet', () => {
    const { rerender } = render(
      <WatchSkatesList
        skates={LIST}
        now={at(12)}
        busyId="a1"
        onStart={vi.fn()}
        shapeOf={() => null}
      />,
    );
    const starts = screen.getAllByRole('button', { name: 'Start' });
    expect(starts[1]).toBeDisabled();
    rerender(
      <WatchSkatesList
        skates={[]}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
      />,
    );
    expect(screen.getByText(WATCH_CARD_WORDS.empty)).toBeVisible();
    rerender(
      <WatchSkatesList
        skates={undefined}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
      />,
    );
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'true');
  });

  it('marks a skate already on another lake of this Post, never offering it again or leading with it', () => {
    render(
      <WatchSkatesList
        skates={LIST}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
        inThisPost={new Set(['a1'])}
      />,
    );
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveAttribute('data-in-post');
    expect(rows[0]).not.toHaveAttribute('data-lead');
    expect(within(rows[0] as HTMLElement).getByText(WATCH_CARD_WORDS.onThisPost)).toBeVisible();
    expect(within(rows[0] as HTMLElement).queryByRole('button')).toBeNull();
    expect(rows[1]).toHaveAttribute('data-lead');
    expect(leadSkate(LIST, new Set(['a1', 'a2']))).toBeNull();
  });

  it('names a lake it can no longer name plainly', () => {
    render(
      <WatchSkatesList
        skates={[listing({ waterBodyName: null })]}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
      />,
    );
    expect(screen.getByText(WATCH_CARD_WORDS.unknownLake)).toBeVisible();
  });
});

describe('useMoreBelow', () => {
  /** A list of the given heights, scrolled to `top`. */
  function list(scrollHeight: number, clientHeight: number) {
    const el = document.createElement('ul');
    el.appendChild(document.createElement('li'));
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
    return el;
  }

  it('says there is more below while rows sit under the fold, and not once scrolled to the end', () => {
    const el = list(600, 400);
    const { result } = renderHook(() => useMoreBelow(el, 'a b c d e f'));
    expect(result.current).toBe(true);
    act(() => {
      el.scrollTop = 200;
      fireEvent.scroll(el);
    });
    expect(result.current).toBe(false);
  });

  it('looks again when the rows change, even to the same count', () => {
    const el = list(300, 400);
    const { result, rerender } = renderHook(({ rows }) => useMoreBelow(el, rows), {
      initialProps: { rows: 'a b' },
    });
    expect(result.current).toBe(false);
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 600 });
    rerender({ rows: 'a c' });
    expect(result.current).toBe(true);
  });

  it('says nothing for a list that fits, or before it exists', () => {
    expect(renderHook(() => useMoreBelow(list(300, 400), 'a b c')).result.current).toBe(false);
    expect(renderHook(() => useMoreBelow(null, 'a b c')).result.current).toBe(false);
  });

  it('watches the list and its rows for size, and lets go on unmount', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        disconnect = disconnect;
      },
    );
    try {
      const el = list(600, 400);
      const { unmount } = renderHook(() => useMoreBelow(el, 'a'));
      expect(observe).toHaveBeenCalledTimes(2);
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('SkateShape', () => {
  const outline = {
    rings: [
      [
        [-72.2, 43.5],
        [-72.0, 43.5],
        [-72.0, 43.7],
        [-72.2, 43.7],
        [-72.2, 43.5],
      ] as [number, number][],
    ],
    bbox: { minLng: -72.2, minLat: 43.5, maxLng: -72.0, maxLat: 43.7 },
  };

  it('draws the lake with the skate on it', () => {
    const { container } = render(<SkateShape outline={outline} path={listing().path} />);
    expect(container.querySelectorAll('path')).toHaveLength(2);
    expect(container.querySelector('[data-slot="skate-shape-track"]')).not.toBeNull();
  });

  it('draws the lake alone for a skate kept without a track, and the track alone before the lake lands', () => {
    const lakeOnly = render(<SkateShape outline={outline} path={null} />);
    expect(lakeOnly.container.querySelectorAll('path')).toHaveLength(1);
    lakeOnly.unmount();
    const trackOnly = render(<SkateShape outline={null} path={listing().path} />);
    expect(trackOnly.container.querySelector('[data-slot="skate-shape-track"]')).not.toBeNull();
    trackOnly.unmount();
  });

  it('keeps an empty slot with neither, so nothing shifts', () => {
    const { container } = render(<SkateShape outline={null} path={null} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.firstChild).toHaveClass('h-9.5', 'w-13');
    const empty = render(<SkateShape outline={null} path={{ coordinates: [] }} />);
    expect(empty.container.querySelector('svg')).toBeNull();
  });
});

describe('WhichLakeCards', () => {
  const cards = (over: Partial<React.ComponentProps<typeof WhichLakeCards>> = {}) =>
    render(
      <WhichLakeCards
        ordinal={1}
        gpxEnabled
        photosBusy={false}
        onPhotos={vi.fn()}
        search={null}
        watch={<p>the watch</p>}
        {...over}
      />,
    );

  it('is headed Quick start on every report, a second one saying which it is', () => {
    const first = cards();
    expect(screen.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
    expect(screen.queryByText(/^(First|Report 1)$/)).toBeNull();
    first.unmount();
    cards({ ordinal: 2 });
    expect(screen.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
    expect(screen.getByText('Report 2')).toBeVisible();
  });

  it('gives the watch’s card the GPX import as its foot line, beside the photos card', () => {
    cards({
      gpx: (lead) => (
        <div>
          {lead}
          <button type="button">Choose a file</button>
        </div>
      ),
    });
    const foot = screen.getByRole('region', { name: WATCH_CARD_WORDS.title });
    expect(within(foot).getByText('the watch')).toBeVisible();
    expect(within(foot).getByText('Record on a different device?')).toBeVisible();
    expect(within(foot).getByText('Drop a GPX file')).toBeVisible();
    expect(within(foot).getByRole('button', { name: 'Choose a file' })).toBeVisible();
    const photos = screen.getByRole('region', { name: 'From your photos' });
    expect(within(photos).getByText('Detects the lake and time if available')).toBeVisible();
  });

  it('says Coming soon at the foot while GPX import is off', () => {
    cards({ gpxEnabled: false });
    expect(
      within(screen.getByRole('region', { name: WATCH_CARD_WORDS.title })).getByText('Coming soon'),
    ).toBeVisible();
  });
});

describe('WatchSkates (the slot)', () => {
  const blank = (): PostSheet => openPostSheet('page', {}, at(12), () => crypto.randomUUID());
  const connected = {
    connected: true,
    connectedAt: 1,
    accountName: null,
    refusal: null,
    invited: true,
    available: true,
  };

  function mount() {
    const post = blank();
    setSheet(post);
    const reportId = post.reports[0]?.id as string;
    render(<WatchSkates reportId={reportId} />);
    return reportId;
  }

  const PROMPT = WATCH_SCREEN_COPY.garmin.prompt;
  const SOON = WATCH_SCREEN_COPY.garmin.soon;

  it('prompts someone who can connect, through Settings’ explainer to the maker’s sign-in', async () => {
    h.answers.set('connections:status', { ...connected, connected: false });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    h.begin.mockResolvedValue({ authorizeUrl: 'https://maker.example/sign-in' });
    try {
      mount();
      expect(screen.getByText(PROMPT)).toBeVisible();
      expect(screen.getByRole('img', { name: 'Garmin Connect' })).toBeVisible();
      expect(screen.getByText('Garmin Connect™')).toBeVisible();
      expect(screen.queryByText(SOON)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
      const dialog = await screen.findByRole('dialog', {
        name: WATCH_SCREEN_COPY.garmin.explainer.title,
      });
      expect(h.begin).not.toHaveBeenCalled();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
      expect(h.begin).toHaveBeenCalledWith({ provider: 'garmin' });
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://maker.example/sign-in'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says a refused connect in a toast, and keeps the explainer up', async () => {
    h.answers.set('connections:status', { ...connected, connected: false });
    h.begin.mockRejectedValue(new ConvexError('Not just now.'));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Not just now.' })),
    );
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it.each([
    ['not invited', { invited: false, refusal: 'Not invited.' }],
    ['refused for the account', { refusal: 'This account is closing.' }],
    ['on a deployment that can’t start a connect', { available: false }],
  ])('says coming soon to someone %s, with nothing to press', (_who, over) => {
    h.answers.set('connections:status', { ...connected, connected: false, ...over });
    mount();
    expect(screen.getByText(SOON)).toBeVisible();
    // The prompt's own tile and name, without its button.
    expect(screen.getByRole('img', { name: 'Garmin Connect' })).toBeVisible();
    expect(screen.getByText('Garmin Connect™')).toBeVisible();
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says neither while the connection is still loading', () => {
    mount();
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(screen.queryByText(SOON)).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('keeps what it knew when the connection to Gli drops, never turning into coming soon', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    const { rerender } = render(<WatchSkates reportId="r" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    h.auth = { isLoading: false, isAuthenticated: false };
    rerender(<WatchSkates reportId="r" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText(SOON)).toBeNull();
  });

  it('says neither to someone who opens the sheet offline, and has no answer yet', () => {
    h.auth = { isLoading: false, isAuthenticated: false };
    mount();
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(SOON)).toBeNull();
  });

  it('leaves for nobody after Not now, however late the sign-in comes back', async () => {
    h.answers.set('connections:status', { ...connected, connected: false });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    let answer: (v: { authorizeUrl: string }) => void = () => {};
    h.begin.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    try {
      mount();
      await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
      await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
      await act(async () => answer({ authorizeUrl: 'https://maker.example/sign-in' }));
      expect(assign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never disturbs a file being read at the foot while its own state changes', () => {
    const page = () => (
      <WhichLakeCards
        ordinal={1}
        gpxEnabled
        gpx={(lead) => (
          <div>
            {lead}
            <input aria-label="a file being read" />
          </div>
        )}
        photosBusy={false}
        onPhotos={vi.fn()}
        search={null}
        watch={<WatchSkates reportId="r" />}
      />
    );
    const { rerender } = render(page());
    const field = screen.getByLabelText('a file being read');
    for (const status of [
      { ...connected, connected: false, invited: false, refusal: 'Not invited.' },
      { ...connected, connected: false },
      connected,
    ]) {
      h.answers.set('connections:status', status);
      rerender(page());
      expect(screen.getByLabelText('a file being read')).toBe(field);
    }
    expect(screen.queryByText(PROMPT)).toBeNull();
  });

  it('is the skates for a connection that outlived its invitation', () => {
    h.answers.set('connections:status', { ...connected, invited: false, refusal: 'Not invited.' });
    h.answers.set('deliveries:myWatchSkates', [served()]);
    mount();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText(SOON)).toBeNull();
  });

  it('offers only the skates not reported yet, and says so when none is left', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [
      served(),
      served({ activityId: 'a4', waterBodyName: 'Smith Pond' }, 'reported'),
    ]);
    const { unmount } = render(<WatchSkates reportId="r" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Smith Pond')).toBeNull();
    unmount();
    h.answers.set('deliveries:myWatchSkates', [served({}, 'reported')]);
    render(<WatchSkates reportId="r" />);
    expect(screen.getByText(WATCH_CARD_WORDS.empty)).toBeVisible();
  });

  it('puts a postable skate on the Report: lake, times, track and the opened stamp', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', {
      state: 'postable',
      activityId: 'a1',
      provider: 'garmin',
      credit: 'Garmin fēnix 8',
      startTime: at(9, 30),
      endTime: at(11, 30),
      waterBodyId: 'mascoma',
      track: { path: listing().path, times: [at(9, 30), at(11, 30)] },
    });
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(getSheet()?.reports[0]?.activityId).toBe('a1'));
    expect(getSheet()?.reports[0]?.bodyName).toBe('Mascoma Lake');
    expect(sheetTracks().a1).toHaveLength(2);
    expect(h.mutation).toHaveBeenCalledTimes(1);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it.each([
    [{ state: 'gone' }, SKATE_DOOR_WORDS.gone],
    [{ state: 'posted', reportId: 'r1' }, SKATE_DOOR_WORDS.posted],
    [{ state: 'tooOld' }, SKATE_DOOR_WORDS.tooOld],
    [new Error('offline'), SKATE_DOOR_WORDS.failed],
  ])('says %o in a toast and changes nothing', async (answer, words) => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', answer);
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: words })),
    );
    expect(getSheet()?.reports[0]?.activityId).toBeUndefined();
    expect(h.mutation).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  });

  const postableA1 = (over: Record<string, unknown> = {}) => ({
    state: 'postable',
    activityId: 'a1',
    provider: 'garmin',
    credit: 'Garmin fēnix 8',
    startTime: at(9, 30),
    endTime: at(11, 30),
    waterBodyId: 'mascoma',
    track: null,
    ...over,
  });

  /** The card on a Post's first Report, with one skate to start. */
  const startOn = async (post: PostSheet) => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', postableA1());
    setSheet(post);
    render(<WatchSkates reportId={post.reports[0]?.id as string} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
    return h.toast.mock.calls[0]?.[0];
  };
  const onCrystal = () =>
    openPostSheet('body', { waterBodyId: 'crystal', bodyName: 'Crystal Lake' }, at(12), () =>
      crypto.randomUUID(),
    );

  it('gives a skate that doesn’t fit the Report one of its own, leaves that one alone, and says so', async () => {
    const post = onCrystal();
    expect(await startOn(post)).toEqual({
      title: 'That track is on Mascoma Lake, so it has its own report.',
    });
    expect(getSheet()?.reports[0]).toEqual(post.reports[0]);
    expect(getSheet()?.reports[1]).toMatchObject({ activityId: 'a1', bodyName: 'Mascoma Lake' });
    expect(h.mutation).toHaveBeenCalledTimes(1);
    // The sheet says it too, with the press that puts it where they started it.
    const id = post.reports[0]?.id as string;
    render(<MovedNotes post={getSheet() as PostSheet} activeId={id} onActivate={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(getSheet()?.reports).toMatchObject([{ id, activityId: 'a1', bodyName: 'Mascoma Lake' }]);
  });

  it('gives one started on a Report that has its track one of its own', async () => {
    const post = blank();
    const had = { ...(post.reports[0] as PostSheet['reports'][number]), activityId: 'gpx' };
    expect(await startOn({ ...post, reports: [had] })).toEqual({
      title: 'That track has its own report, for Mascoma Lake.',
    });
    expect(getSheet()?.reports.map((r) => r.activityId)).toEqual(['gpx', 'a1']);
  });

  it('says so when the Post can’t take another report, and stamps nothing', async () => {
    const post = onCrystal();
    const reports = Array.from({ length: POST_MAX_REPORTS }, (_, i) => ({
      ...(post.reports[0] as PostSheet['reports'][number]),
      id: `r${i}`,
    }));
    expect(await startOn({ ...post, reports })).toEqual({
      title: `A post can carry at most ${POST_MAX_REPORTS} reports, so this skate wasn't added.`,
      tone: 'bad',
    });
    expect(getSheet()?.reports).toHaveLength(POST_MAX_REPORTS);
    expect(h.mutation).not.toHaveBeenCalled();
  });

  /** The person's file of the skate `listing()` is, as its track says it: trimmed a little. */
  const fileOfA1 = () =>
    recordSheetTrack('file', [
      { lat: 43.6, lng: -72.1, t: at(9, 34) },
      { lat: 43.7, lng: -72.1, t: at(11, 25) },
    ]);

  it('says a skate whose file landed while it was read is on the Post already', async () => {
    let read: (skate: unknown) => void = () => {};
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', new Promise((resolve) => (read = resolve)));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    fileOfA1();
    act(() =>
      updateSheet((p) => ({ ...p, reports: p.reports.map((r) => ({ ...r, activityId: 'file' })) })),
    );
    await act(async () => read(postableA1()));
    expect(h.toast.mock.calls).toEqual([
      [{ title: 'That track is already on this post.', tone: 'warn' }],
    ]);
    expect(getSheet()?.reports.map((r) => r.activityId)).toEqual(['file']);
    expect(h.mutation).not.toHaveBeenCalled();
  });

  it('asks the server about a track on the Post that nothing here says the time of', async () => {
    const post = blank();
    const has = { ...(post.reports[0] as PostSheet['reports'][number]), activityId: 'file' };
    const file = { activityId: 'file', startTime: at(9, 34), endTime: at(11, 25) };
    h.oneShot.set('gpsActivities:mineByIds', [file]);
    expect(await startOn({ ...post, reports: [has] })).toEqual({
      title: 'That track is already on this post.',
      tone: 'warn',
    });
    expect(getSheet()?.reports.map((r) => r.activityId)).toEqual(['file']);
  });

  it('marks a skate this Post has, by its file or its own id, its lake still to be picked', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [
      served(),
      served({ activityId: 'a2', startTime: at(7), endTime: at(8) }),
    ]);
    const reportId = mount();
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(2);
    const holds = (activityId: string) =>
      act(() => updateSheet((p) => updateReport(p, reportId, (r) => ({ ...r, activityId }))));
    holds('file');
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(2);
    // A draft's tracks come back after it does.
    act(fileOfA1);
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(1);
    expect(screen.getAllByRole('listitem')[0]).toHaveAttribute('data-in-post');
    holds('a2');
    expect(screen.getAllByRole('listitem')[0]).not.toHaveAttribute('data-in-post');
    expect(screen.getAllByRole('listitem')[1]).toHaveAttribute('data-in-post');
  });

  describe('once the Report has its lake (`AddTrack`)', () => {
    const LINK = 'Add from Garmin Connect™';
    const link = () => screen.queryByRole('button', { name: LINK });
    const onLake = (waterBodyId: string, bodyName: string) =>
      openPostSheet('body', { waterBodyId, bodyName }, at(12), () => crypto.randomUUID());
    /** The links on the open sheet's first Report, as the sheet draws them. */
    function Links() {
      const report = useSheet()?.reports[0];
      return report === undefined ? null : (
        <SheetSlotsProvider value={{ watchSkates: (props) => <WatchSkates {...props} /> }}>
          <AddTrack report={report} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone} />
        </SheetSlotsProvider>
      );
    }
    const openOn = (post: PostSheet, skates = [served()]) => {
      h.answers.set('connections:status', connected);
      h.answers.set('deliveries:myWatchSkates', skates);
      h.oneShot.set('deliveries:skateForSheet', postableA1());
      setSheet(post);
      return render(<Links />);
    };
    const pick = async () => {
      await userEvent.click(screen.getByRole('button', { name: LINK }));
      const list = await screen.findByRole('dialog', { name: 'Garmin Connect™' });
      await userEvent.click(within(list).getByRole('button', { name: 'Start' }));
    };

    it('opens the card’s own list, under the maker’s tile and name', async () => {
      openOn(onLake('mascoma', 'Mascoma Lake'), [served(), served({ activityId: 'a2' })]);
      await userEvent.click(screen.getByRole('button', { name: LINK }));
      const list = await screen.findByRole('dialog', { name: 'Garmin Connect™' });
      expect(within(list).getByRole('img', { name: 'Garmin Connect' })).toBeInTheDocument();
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
      expect(within(list).getAllByText('Garmin fēnix 8')).toHaveLength(2);
    });

    it('puts a skate that fits on this Report, and the link goes with it', async () => {
      openOn(onLake('mascoma', 'Mascoma Lake'));
      await pick();
      await waitFor(() => expect(getSheet()?.reports[0]?.activityId).toBe('a1'));
      expect(getSheet()?.reports).toHaveLength(1);
      expect(h.toast).not.toHaveBeenCalled();
      expect(h.mutation).toHaveBeenCalledTimes(1);
      expect(link()).toBeNull();
    });

    it('starts another Report for one that doesn’t, says so, and closes the list', async () => {
      const post = onLake('crystal', 'Crystal Lake');
      const another = { startTime: at(7), endTime: at(8), waterBodyName: 'Goose Pond' };
      openOn(post, [served(), served({ activityId: 'a2', ...another })]);
      await userEvent.click(screen.getByRole('button', { name: LINK }));
      await userEvent.click(screen.getAllByRole('button', { name: 'Start' })[0] as HTMLElement);
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith({
          title: 'That track is on Mascoma Lake, so it has its own report.',
        }),
      );
      expect(getSheet()?.reports[0]).toEqual(post.reports[0]);
      expect(getSheet()?.reports[1]).toMatchObject({ activityId: 'a1', bodyName: 'Mascoma Lake' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // The other skate can still go on this one.
      expect(link()).toBeVisible();
    });

    it('goes when the only skate there is on the Post by its file, on another Report', () => {
      const post = onLake('mascoma', 'Mascoma Lake');
      const other = { ...(post.reports[0] as PostSheet['reports'][number]), id: 'r2' };
      openOn({ ...post, reports: [...post.reports, { ...other, activityId: 'file' }] });
      expect(link()).toBeVisible();
      act(fileOfA1);
      expect(link()).toBeNull();
    });

    it('says a refused one in a toast, makes nothing, and leaves the list up', async () => {
      const post = onLake('mascoma', 'Mascoma Lake');
      openOn(post);
      h.oneShot.set('deliveries:skateForSheet', { state: 'tooOld' });
      await pick();
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith({ title: SKATE_DOOR_WORDS.tooOld, tone: 'warn' }),
      );
      expect(getSheet()?.reports).toEqual(post.reports);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it.each([
      ['hasn’t connected', { connected: false }],
      ['can’t yet', { connected: false, invited: false, refusal: 'Not invited.' }],
    ])('is nothing at all to someone who %s', (_who, over) => {
      const { container } = openOn(onLake('mascoma', 'Mascoma Lake'));
      cleanup();
      h.answers.set('connections:status', { ...connected, ...over });
      const { container: again } = render(<Links />);
      expect(again.querySelector('[data-slot="add-track"]')).toBeEmptyDOMElement();
      expect(container).toBeEmptyDOMElement();
    });

    it('is nothing while the connection or the skates aren’t known', () => {
      setSheet(onLake('mascoma', 'Mascoma Lake'));
      const { rerender } = render(<Links />);
      expect(link()).toBeNull();
      h.answers.set('connections:status', connected);
      rerender(<Links />);
      expect(link()).toBeNull();
      h.answers.set('deliveries:myWatchSkates', [served()]);
      rerender(<Links />);
      expect(link()).toBeVisible();
    });

    it('is nothing with no skate to add: none, all reported, or all on this Post', () => {
      const post = onLake('mascoma', 'Mascoma Lake');
      openOn(post, []);
      expect(link()).toBeNull();
      cleanup();
      openOn(post, [served({}, 'reported')]);
      expect(link()).toBeNull();
      cleanup();
      const other = { ...(post.reports[0] as PostSheet['reports'][number]), id: 'r2' };
      openOn({ ...post, reports: [...post.reports, { ...other, activityId: 'a1' }] });
      expect(link()).toBeNull();
    });

    it('is nothing on a Report that has its track, or on an edit', () => {
      const post = onLake('mascoma', 'Mascoma Lake');
      const first = post.reports[0] as PostSheet['reports'][number];
      openOn({ ...post, reports: [{ ...first, activityId: 'gpx' }] });
      expect(link()).toBeNull();
      cleanup();
      openOn({ ...post, mode: { kind: 'edit', reportId: 'rep' } });
      expect(link()).toBeNull();
    });
  });

  it('puts a skate whose lake can’t be named on the Report without a lake, for the person to pick', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served({ waterBodyName: null })]);
    h.oneShot.set('deliveries:skateForSheet', postableA1({ endTime: undefined }));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(getSheet()?.reports[0]?.activityId).toBe('a1'));
    expect(getSheet()?.reports[0]?.sheet.waterBodyId).toBeUndefined();
    expect(h.mutation).toHaveBeenCalledTimes(1);
  });

  it('puts it nowhere when the Report it was opened for is gone by the time it’s read, and says so', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', postableA1());
    mount();
    setSheet(blank());
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
    expect(getSheet()?.reports[0]?.activityId).toBeUndefined();
    expect(h.mutation).not.toHaveBeenCalled();
    expect(h.toast.mock.calls).toEqual([
      [
        {
          title: "That skate came in too late to go on its report. It's still waiting for one.",
          tone: 'bad',
        },
      ],
    ]);
  });

  it('never offers a skate another Report of this Post already holds', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    const post = blank();
    const first = post.reports[0];
    const other = { ...(first as PostSheet['reports'][number]), id: 'r2', activityId: 'a1' };
    setSheet({ ...post, reports: [...post.reports, other] });
    render(<WatchSkates reportId={first?.id as string} />);
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.getByText(WATCH_CARD_WORDS.onThisPost)).toBeVisible();
  });

  it('lands on its draft with an edit up by the time it’s read, and says nothing to the next person', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    let read: (skate: unknown) => void = () => {};
    const reading = () =>
      h.oneShot.set('deliveries:skateForSheet', new Promise((resolve) => (read = resolve)));
    reading();
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() =>
      setSheet({
        ...openPostSheet('body', { waterBodyId: 'morey' }, at(12), () => crypto.randomUUID()),
        mode: { kind: 'edit', reportId: 'rep' },
      }),
    );
    await act(async () => read(postableA1()));
    await waitFor(() => expect(h.mutation).toHaveBeenCalledTimes(1));
    expect(getSheet()?.reports[0]?.activityId).toBeUndefined();
    expect(h.toast).not.toHaveBeenCalled();
    act(() => setSheet(null));
    const stored = await restoreStoredSheet(at(12));
    expect(stored?.sheet.reports[0]?.activityId).toBe('a1');

    cleanup();
    reading();
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => bindSheetOwner('user_2'));
    await act(async () => read({ state: 'gone' }));
    expect(h.toast).not.toHaveBeenCalled();
  });

  it.each([
    ['ready', () => postableA1()],
    ['gone', () => ({ state: 'gone' })],
    ['unread', () => ({ state: 'failed' })],
  ])('says nothing, and lands nowhere, once its draft is thrown away: %s', async (_how, answer) => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    let read: (skate: unknown) => void = () => {};
    h.oneShot.set('deliveries:skateForSheet', new Promise((resolve) => (read = resolve)));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => throwSheetAway());
    await act(async () => read(answer()));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
    expect(getSheet()).toBeNull();
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.mutation).not.toHaveBeenCalled();
  });

  it('to be started again takes an owed resend back: not read, or not kept under an edit', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', new Error('offline'));
    mount();
    const post = getSheet() as PostSheet;
    const owe = () =>
      act(() =>
        setSheetAttempt({
          kind: 'post',
          id: post.draftId,
          idempotencyKey: post.idempotencyKey,
          status: 'pending',
          reports: [],
          createdAt: 1,
          updatedAt: 1,
        }),
      );
    owe();
    expect(getSheetResend()).toBe('waiting');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(getSheetResend()).toBe('none'));

    h.toast.mockReset();
    owe();
    let read: (skate: unknown) => void = () => {};
    h.oneShot.set('deliveries:skateForSheet', new Promise((resolve) => (read = resolve)));
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() =>
      setSheet({
        ...openPostSheet('body', { waterBodyId: 'morey' }, at(12), () => crypto.randomUUID()),
        mode: { kind: 'edit', reportId: 'rep' },
      }),
    );
    const record = () => window.localStorage.getItem('skating.reportSheet.v2');
    expect(record()).toContain('"resendArmed":true');
    // Too big with the skate on it; without, it's written.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('QuotaExceededError');
    });
    await act(async () => read(postableA1()));
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
    expect(record()).toContain(post.draftId);
    expect(record()).not.toContain('resendArmed');
    expect(h.toast).toHaveBeenCalledWith({
      title:
        "This browser couldn't save that skate to your draft. Go back to the draft and start it again.",
      tone: 'bad',
    });
    expect(h.mutation).not.toHaveBeenCalled();
  });

  it('stamps nothing when the Report took no change', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', postableA1());
    const reportId = mount();
    const store = await import('@/lib/sheetStore');
    const spy = vi.spyOn(store, 'updateDraft').mockResolvedValue('gone');
    try {
      await userEvent.click(screen.getByRole('button', { name: 'Start' }));
      await waitFor(() => expect(spy).toHaveBeenCalled());
      expect(getSheet()?.reports.find((r) => r.id === reportId)?.activityId).toBeUndefined();
      expect(h.mutation).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('draws no lake for an outline too small to draw', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served({ path: null })]);
    h.answers.set('waterBodies:get', {
      available: true,
      body: {
        name: 'Puddle',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-72, 43],
              [-72, 43],
              [-72, 43],
            ],
          ],
        },
      },
    });
    const { container } = render(<WatchSkates reportId="r" />);
    expect(container.querySelector('[data-slot="skate-shape"]')).toBeNull();
  });

  it('draws each row’s lake from its outline', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [
      served(),
      served({ activityId: 'a9', waterBodyId: undefined }),
    ]);
    h.answers.set('waterBodies:get', {
      available: true,
      body: {
        name: 'Mascoma Lake',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-72.2, 43.5],
              [-72.0, 43.5],
              [-72.0, 43.7],
              [-72.2, 43.7],
              [-72.2, 43.5],
            ],
          ],
        },
      },
    });
    const { container } = render(<WatchSkates reportId="r" />);
    expect(container.querySelectorAll('[data-slot="skate-shape"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-slot="skate-shape"] path')).toHaveLength(3);
  });
});
