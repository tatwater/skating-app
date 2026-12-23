import { openPostSheet, type PostSheet } from '@skating/core';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSheet, setSheet } from '@/lib/sheetStore';
import { installFakeStore, reloadPage } from '@/lib/sheetStore.fixtures';
import { resetSheetTracksForTests, sheetTracks } from '@/lib/sheetTracks';
import { SKATE_DOOR_WORDS, WATCH_CARD_WORDS } from '@/lib/watchWords';
import { WatchSkates } from './WatchSkates';
import {
  leadSkate,
  SkateShape,
  skateWhen,
  useMoreBelow,
  type WatchSkateListing,
  WatchSkatesCard,
} from './WatchSkatesCard';
import { WhichLakeCards } from './WhichLakeCards';

const h = vi.hoisted(() => ({
  answers: new Map<string, unknown>(),
  oneShot: new Map<string, unknown>(),
  mutation: vi.fn(async () => null),
  toast: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: unknown, args: unknown) =>
    args === 'skip' ? undefined : h.answers.get(getFunctionName(ref as never)),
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
  h.answers.clear();
  h.oneShot.clear();
  h.mutation.mockClear();
  h.toast.mockReset();
  installFakeStore();
  reloadPage('user_1');
  resetSheetTracksForTests();
});

describe('skateWhen', () => {
  const now = at(12);

  it('says the day, the clock span in the viewer’s zone and the length', () => {
    expect(skateWhen(listing(), now)).toBe('Today · 9:30–11:30 AM · 2\u00a0h');
    expect(skateWhen(listing({ elapsedSeconds: 50 * 60 }), now)).toMatch(/ · 50\u00a0m$/);
  });

  it('says the start alone for a skate with no end', () => {
    expect(skateWhen(listing({ endTime: undefined }), now)).toBe('Today · 9:30 AM');
  });

  it('says the day a skate ended on when it ran past midnight', () => {
    const late = listing({ startTime: at(-2), endTime: at(1) - 30 * 60_000 });
    expect(skateWhen(late, at(12))).toBe(
      'Yesterday · 10:00 PM – Today 12:30 AM · 2\u00a0h 30\u00a0m',
    );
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

describe('WatchSkatesCard', () => {
  it('lists the skates in the server’s order: Start for each, solid on the first, no delete', async () => {
    const onStart = vi.fn();
    render(
      <WatchSkatesCard
        skates={LIST}
        now={at(12)}
        busyId={null}
        onStart={onStart}
        shapeOf={() => null}
        foot={<p>the foot</p>}
      />,
    );
    const card = screen.getByRole('region', { name: WATCH_CARD_WORDS.title });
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
    expect(screen.getByText('the foot')).toBeVisible();
    await userEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenCalledWith(LIST[1]);
  });

  it('holds every Start while one is under way, and says when there’s nothing yet', () => {
    const { rerender } = render(
      <WatchSkatesCard
        skates={LIST}
        now={at(12)}
        busyId="a1"
        onStart={vi.fn()}
        shapeOf={() => null}
        foot={null}
      />,
    );
    const starts = screen.getAllByRole('button', { name: 'Start' });
    expect(starts[1]).toBeDisabled();
    rerender(
      <WatchSkatesCard
        skates={[]}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
        foot={null}
      />,
    );
    expect(screen.getByText(WATCH_CARD_WORDS.empty)).toBeVisible();
    rerender(
      <WatchSkatesCard
        skates={undefined}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
        foot={null}
      />,
    );
    expect(screen.getByRole('list')).toHaveAttribute('aria-busy', 'true');
  });

  it('marks a skate already on another lake of this Post, never offering it again or leading with it', () => {
    render(
      <WatchSkatesCard
        skates={LIST}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
        foot={null}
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
      <WatchSkatesCard
        skates={[listing({ waterBodyName: null })]}
        now={at(12)}
        busyId={null}
        onStart={vi.fn()}
        shapeOf={() => null}
        foot={null}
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

describe('WhichLakeCards with a watch card', () => {
  const cards = (gpxEnabled: boolean, gpx?: React.ReactNode, ordinal = 1, connected = true) =>
    render(
      <WhichLakeCards
        ordinal={ordinal}
        gpxEnabled={gpxEnabled}
        {...(gpx !== undefined ? { gpx } : {})}
        photosBusy={false}
        onPhotos={vi.fn()}
        search={null}
        watch={({ gpxCard, gpxFoot, page }) =>
          connected
            ? page(<section aria-label="watch">{gpxFoot}</section>, true)
            : page(gpxCard, false)
        }
      />,
    );

  it('heads a connected person’s first report Quick start, and asks Which lake? of anyone else', () => {
    const first = cards(true);
    expect(screen.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
    expect(screen.queryByText('First')).toBeNull();
    first.unmount();
    // A second report keeps its number and its question.
    const second = cards(true, undefined, 2);
    expect(screen.getByRole('heading', { level: 2, name: 'Which lake?' })).toBeVisible();
    expect(screen.getByText('Report 2')).toBeVisible();
    second.unmount();
    cards(true, undefined, 1, false);
    expect(screen.getByRole('heading', { level: 2, name: 'Which lake?' })).toBeVisible();
    expect(screen.getByText('First')).toBeVisible();
    expect(screen.getByRole('region', { name: 'From a GPX file' })).toBeVisible();
  });

  it('takes the GPX card’s place, with the GPX import as its foot line', () => {
    cards(true, <button type="button">Choose a file</button>);
    expect(screen.queryByRole('region', { name: 'From a GPX file' })).toBeNull();
    const foot = screen.getByRole('region', { name: 'watch' });
    expect(within(foot).getByText('Record on a different device?')).toBeVisible();
    expect(within(foot).getByText('Drop a GPX file')).toBeVisible();
    expect(within(foot).getByRole('button', { name: 'Choose a file' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'From your photos' })).toBeVisible();
  });

  it('says Coming soon at the foot while GPX import is off', () => {
    cards(false);
    expect(
      within(screen.getByRole('region', { name: 'watch' })).getByText('Coming soon'),
    ).toBeVisible();
  });
});

describe('WatchSkates (the slot)', () => {
  const blank = (): PostSheet => openPostSheet('page', {}, at(12), () => crypto.randomUUID());
  const gpxCard = <p>the GPX card</p>;
  /** The page around the first card, saying whether it's a connected watch's. */
  const page = (first: React.ReactNode, connected: boolean) => (
    <main data-connected={connected}>{first}</main>
  );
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
    render(
      <WatchSkates reportId={reportId} page={page} gpxCard={gpxCard} gpxFoot={<p>the foot</p>} />,
    );
    return reportId;
  }

  it('is the GPX card for anyone whose watch isn’t connected', () => {
    h.answers.set('connections:status', { ...connected, connected: false });
    mount();
    expect(screen.getByText('the GPX card')).toBeVisible();
    expect(screen.queryByRole('region', { name: WATCH_CARD_WORDS.title })).toBeNull();
    expect(screen.getByRole('main')).toHaveAttribute('data-connected', 'false');
  });

  it('offers only the skates not reported yet, and says so when none is left', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [
      served(),
      served({ activityId: 'a4', waterBodyName: 'Smith Pond' }, 'reported'),
    ]);
    const { unmount } = render(
      <WatchSkates reportId="r" page={page} gpxCard={gpxCard} gpxFoot={null} />,
    );
    expect(screen.getByRole('main')).toHaveAttribute('data-connected', 'true');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Smith Pond')).toBeNull();
    unmount();
    h.answers.set('deliveries:myWatchSkates', [served({}, 'reported')]);
    render(<WatchSkates reportId="r" page={page} gpxCard={gpxCard} gpxFoot={null} />);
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

  it('leaves a Report whose lake disagrees alone, and says why', async () => {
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
      track: null,
    });
    const post = openPostSheet(
      'body',
      { waterBodyId: 'crystal', bodyName: 'Crystal Lake' },
      at(12),
      () => crypto.randomUUID(),
    );
    setSheet(post);
    render(
      <WatchSkates
        reportId={post.reports[0]?.id as string}
        page={page}
        gpxCard={gpxCard}
        gpxFoot={null}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
    expect(getSheet()?.reports[0]?.activityId).toBeUndefined();
    expect(h.mutation).not.toHaveBeenCalled();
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

  it('does nothing when the Report it was opened for is gone by the time the skate is read', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', postableA1());
    mount();
    setSheet(blank());
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
    expect(getSheet()?.reports[0]?.activityId).toBeUndefined();
    expect(h.mutation).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('never offers a skate another Report of this Post already holds', () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    const post = blank();
    const first = post.reports[0];
    const other = { ...(first as PostSheet['reports'][number]), id: 'r2', activityId: 'a1' };
    setSheet({ ...post, reports: [...post.reports, other] });
    render(
      <WatchSkates reportId={first?.id as string} page={page} gpxCard={gpxCard} gpxFoot={null} />,
    );
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.getByText(WATCH_CARD_WORDS.onThisPost)).toBeVisible();
  });

  it('stamps nothing when the Report took no change', async () => {
    h.answers.set('connections:status', connected);
    h.answers.set('deliveries:myWatchSkates', [served()]);
    h.oneShot.set('deliveries:skateForSheet', postableA1());
    const reportId = mount();
    const store = await import('@/lib/sheetStore');
    const spy = vi.spyOn(store, 'updateSheet').mockImplementation(() => {});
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
    const { container } = render(
      <WatchSkates reportId="r" page={page} gpxCard={gpxCard} gpxFoot={null} />,
    );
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
    const { container } = render(
      <WatchSkates reportId="r" page={page} gpxCard={gpxCard} gpxFoot={null} />,
    );
    expect(container.querySelectorAll('[data-slot="skate-shape"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-slot="skate-shape"] path')).toHaveLength(3);
  });
});
