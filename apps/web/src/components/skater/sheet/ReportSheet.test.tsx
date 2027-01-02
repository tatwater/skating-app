import {
  ACCESS_LINE_MAX_CHARS,
  ACCESS_LINE_TOO_LONG,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_QUESTIONS,
  ACCIDENT_WAIT,
  type AccidentInput,
  addSpotWords,
  CROSSING_PAST_MESSAGE,
  dayStartOf,
  FUTURE_REPORT_MESSAGE,
  limitRefusal,
  movePhotoToReport,
  OBSERVED_FROM_LABELS,
  openPostSheet,
  PLACED_UNSAID_POST,
  POST_MAX_REPORTS,
  type PostDraft,
  type PostSheet,
  type ReportSheetState,
  reportEndMs,
  type SheetReport,
  SPOT_CLOSED_WORDS,
  STALE_HAZARD_MESSAGE,
  sheetReducer,
  toReportInput,
  updateReport,
  WATCH_WORDS,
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
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { spotOf, withSpot } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { endGpxRun, type GpxRun, resetGpxRunsForTests, startGpxRun } from '@/lib/gpxRuns';
import { anythingSending } from '@/lib/sends';
import { sheetPhotoPreview } from '@/lib/sheetPhotos';
import {
  getSheet,
  getSheetResend,
  restoreStoredSheet,
  setSheet,
  setSheetAttempt,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import {
  installFakeStore,
  openSheet,
  pickPhoto,
  reloadPage,
  stubObjectUrls,
} from '@/lib/sheetStore.fixtures';
import {
  EMPTY_HAZARD_DRAFT,
  type HazardDraft,
  useHazardDraftStore,
} from '@/stores/hazardDraftStore';
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { THIN_ICE_EMAIL_NOTE } from '../thinIce/thinIceWords';
import { AnotherReport, addDifferentLake } from './AnotherReport';
import { DraftQuestion } from './DraftQuestion';
import { seedFromFile } from './GpxImport';
import { NAME_SEARCH_DEBOUNCE_MS } from './LakeNameSearch';
import { LAKE_IS_FILE_TRACKS, LAKE_IS_TRACKS } from './LakePlaceLine';
import { PhotoTileMenu } from './PhotoTileMenu';
import { limitNote, overLimitWords } from './postLimit';
import { EDIT_CLOSED_WORDS, ReportSheet } from './ReportSheet';
import { closeTopSheetLayer } from './sheetLayers';
import { SheetContainerProvider, SheetSlotsProvider } from './sheetSlots';
import { UNREAD_THICKNESS_POST } from './ThicknessPanel';
import { notPhotosWords } from './useAddPhotos';
import { usePhotoDrop } from './usePhotoDrop';

vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  queries: new Map<string, unknown>(),
  bays: [] as unknown[],
  asked: [] as string[],
  lakes: new Map<string, unknown>(),
  status: 'online' as 'online' | 'offline' | 'connecting',
  post: vi.fn(),
  save: vi.fn(),
  /** `hazards.create`: where someone went through, put on the map. */
  pin: vi.fn(),
  flag: false,
  lost: 0,
  notKept: false,
  phone: false,
  /** The hazards on Mascoma Lake; Crystal Lake has none. */
  hazards: [] as unknown[],
  /** What `convex.query` answers — the photo sort's lake lookup. Unset: it throws, as `{}` did. */
  lakeAt: null as null | 'nowhere' | { waterBodyId: string; name: string },
}));
vi.mock('./sheetLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sheetLayout')>()),
  useSheetPhone: () => h.phone,
}));

vi.mock('@/lib/sheetStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sheetStore')>()),
  useSheetPhotosLost: () => h.lost,
  useSheetPhotosNotKept: () => h.notKept,
  dismissSheetPhotosLost: () => {
    h.lost = 0;
  },
}));

vi.mock('@/lib/analytics', () => ({ useAnalytics: () => ({ capture: h.capture }) }));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));
// The share box's "Change" link: an anchor, with no router to mount here.
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children?: React.ReactNode;
  }) => (
    <a href={to.replace('$section', params?.section ?? '')} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: () => h.flag }));
vi.mock('@/lib/useConnection', () => ({
  useConnection: () => ({ status: h.status }),
  useBrowserOnline: () => h.status !== 'offline',
}));
// One client for every render, as `useConvex` hands back: a fresh object each time would re-run
// every effect keyed on it (the photo sort's) on every render, which the app never does.
const convexClient = vi.hoisted(() => ({
  query: async () => {
    if (h.lakeAt === null) throw new Error('No lookup in this test');
    return h.lakeAt === 'nowhere' ? null : h.lakeAt;
  },
  mutation: (...a: unknown[]) => h.pin(...a),
}));
vi.mock('convex/react', () => ({
  // Signed in: the gated reads (B07-2) ask at once.
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => convexClient,
  useMutation: () => vi.fn(),
  useQuery: (ref: unknown, args: unknown) => {
    if (args === 'skip') return undefined;
    h.asked.push(getFunctionName(ref as never));
    return h.queries.get(getFunctionName(ref as never));
  },
  // The lakes' own reads: every lake is one, unless a test says what the server answers.
  // And what they've answered before, which is nothing.
  useQueries: (spec: Record<string, { query: unknown; args: unknown }>) =>
    Object.fromEntries(
      Object.entries(spec).map(([id, { query, args }]) => [
        id,
        // And what its lake is known for, and an accident there, which are read beside them.
        ['bodyFeatures:listForBody', 'accidents:forBody', 'hazardAnswers:mine'].includes(
          getFunctionName(query as never),
        )
          ? (h.queries.get(getFunctionName(query as never)) ??
            (getFunctionName(query as never) === 'accidents:forBody' ? null : []))
          : getFunctionName(query as never) === 'hazards:listOwn'
            ? (h.queries.get('hazards:listOwn') as (args: unknown) => unknown)(args)
            : h.lakes.has(id)
              ? h.lakes.get(id)
              : { available: true, body: { _id: id } },
      ]),
    ),
}));
vi.mock('@/lib/sheetActions', () => ({
  postSheetOnWeb: (...a: unknown[]) => h.post(...a),
  saveSheetEditOnWeb: (...a: unknown[]) => h.save(...a),
  editPhotos: () => ['taken at the press'],
}));
// The instrument's map is MapLibre; its own tests cover it.
vi.mock('./InstrumentMap', () => ({
  InstrumentMap: ({
    label,
    input,
    aim,
    onPick,
  }: {
    label: string;
    input: {
      polygon: { coordinates: number[][][] } | null;
      frame?: { minLat: number };
    };
    aim?: boolean;
    onPick?: (at: { lat: number; lng: number }) => void;
  }) => (
    <section
      aria-label={label}
      data-west={input.polygon?.coordinates[0]?.[0]?.[0]}
      data-bay={input.frame?.minLat}
    >
      {onPick && (aim || /went through|\?$/.test(label)) ? (
        <button type="button" onClick={() => onPick({ lat: 43.65, lng: -72.15 })}>
          Tap the map
        </button>
      ) : null}
    </section>
  ),
}));
vi.mock('./useSkateWeather', () => ({ useSkateWeather: () => [], useSkateWindowHours: () => [] }));
vi.mock('./useSheetBody', () => ({
  useSheetBody: (id: string | undefined) =>
    id === undefined
      ? null
      : {
          waterBodyId: id,
          name: id === 'b2' ? 'Crystal Lake' : 'Mascoma Lake',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [id === 'b2' ? -72.6 : -72.2, 43.6],
                [-72.1, 43.6],
                [-72.1, 43.7],
                [-72.2, 43.6],
              ],
            ],
          },
          silhouette: null,
          frame: null,
          bays: h.bays,
          landmarks: [],
          putIns: [],
          parking: [],
          hazards: id === 'b2' ? [] : h.hazards,
          recentCards: [],
          sunAt: () => null,
          timeZone: 'America/New_York',
        },
}));

const exits = {
  onClose: vi.fn(),
  onSaveForLater: vi.fn(),
  onDiscard: vi.fn(),
  onDone: vi.fn(),
  onAsking: vi.fn(),
};

function Connected({ leaveAsked = false }: { leaveAsked?: boolean }) {
  const post = useSheet();
  return post === null ? null : <ReportSheet post={post} exits={exits} leaveAsked={leaveAsked} />;
}

/**
 * An end time chosen by hand: the desk's When row no longer preselects the pinned minute
 * (founder, 2026-11-07), so a Post that must go out whole says its end here.
 */
function withEnd(post: PostSheet, ms = Date.now() - 60_000): PostSheet {
  return {
    ...post,
    reports: post.reports.map((r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms, precision: 'minute' },
      }),
    })),
  };
}

/** The only Report, on the lake its GPS track is on. */
function onTracksLake(): PostSheet {
  const post = withLake(openSheet());
  return {
    ...post,
    reports: post.reports.map((r) => ({ ...r, activityId: 'a1', trackBodyId: 'b1' })),
  };
}

function withLake(post: PostSheet, bodyName = 'Mascoma Lake'): PostSheet {
  return {
    ...post,
    reports: post.reports.map((r) => ({
      ...r,
      bodyName,
      sheet: { ...r.sheet, waterBodyId: 'b1' },
    })),
  };
}

function blank(): PostSheet {
  const post = openSheet();
  return {
    ...post,
    reports: post.reports.map((r) => {
      const { bodyName: _n, ...rest } = r;
      return { ...rest, sheet: { ...r.sheet, waterBodyId: undefined } };
    }),
  };
}

beforeEach(() => {
  window.localStorage.clear();
  stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  h.capture.mockReset();
  h.post.mockReset();
  h.save.mockReset();
  h.pin.mockReset();
  h.queries.clear();
  h.status = 'online';
  h.flag = false;
  h.lost = 0;
  h.notKept = false;
  h.phone = false;
  h.lakeAt = null;
  h.lakes.clear();
  h.asked.length = 0;
  toasts.toast.mockReset();
  for (const f of Object.values(exits)) f.mockReset();
});
afterEach(() => setSheet(null));

describe('a draft kept with more reports than a post holds', () => {
  const over = (by: number): PostSheet => {
    const post = withEnd(withLake(openSheet()));
    const one = post.reports[0] as SheetReport;
    return {
      ...post,
      reports: Array.from({ length: POST_MAX_REPORTS + by }, (_, i) => ({ ...one, id: `r${i}` })),
    };
  };

  it('says so at once, at the top, with what to do, and never sends it', async () => {
    setSheet(over(2));
    render(<Connected />);
    const words = overLimitWords(-2) as string;
    expect(document.querySelector('[data-slot="notice-over-limit"]')).toHaveTextContent(words);
    expect(screen.getAllByText(words)).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    // Beside *Post* as well, and the server is never asked.
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(h.post).not.toHaveBeenCalled();
  });

  it('notes the count beside Another report from two short of a full post, and not before', () => {
    const noted = () => document.querySelector('[data-slot="limit-note"]')?.textContent ?? null;
    const draw = (by: number, edit = false) => {
      const post = over(by);
      setSheet(edit ? { ...post, mode: { kind: 'edit', reportId: 'r0' } } : post);
      const { unmount } = render(
        <SheetSlotsProvider
          value={{ anotherReport: () => <button type="button">Another report</button> }}
        >
          <Connected />
        </SheetSlotsProvider>,
      );
      const there = [noted(), screen.queryByRole('button', { name: 'Another report' }) !== null];
      unmount();
      return there;
    };
    const says = (n: number) => `${n} of ${POST_MAX_REPORTS} lake reports allowed per post`;
    expect(draw(-3)).toEqual([null, true]);
    expect(draw(-2)).toEqual([says(POST_MAX_REPORTS - 2), true]);
    expect(draw(-1)).toEqual([says(POST_MAX_REPORTS - 1), true]);
    expect(draw(0)).toEqual([says(POST_MAX_REPORTS), false]);
    expect(draw(1)).toEqual([null, false]);
    expect(draw(0, true)[0]).toBeNull();
  });

  it('is told the same when another lake is asked for, and not to post it first', () => {
    render(<DraftQuestion post={over(2)} lake="Lake Morey" onAnswer={vi.fn()} />);
    const asked = screen.getByRole('alertdialog');
    expect(asked).toHaveTextContent(overLimitWords(-2) as string);
    expect(asked).not.toHaveTextContent('Post that one first');
  });

  it('says nothing on a full post, which offers no other report', () => {
    setSheet(over(0));
    render(
      <SheetSlotsProvider
        value={{ anotherReport: () => <button type="button">Another report</button> }}
      >
        <Connected />
      </SheetSlotsProvider>,
    );
    expect(document.querySelector('[data-slot="notice-over-limit"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Another report' })).toBeNull();
    for (const words of limitNote(over(0)) ?? []) expect(screen.getByText(words)).toBeVisible();
  });
});

describe('the last report that fits', () => {
  it('takes Another report away, and leaves the keyboard on the report it opened', async () => {
    const post = withEnd(withLake(openSheet()));
    const one = post.reports[0] as SheetReport;
    setSheet({
      ...post,
      reports: Array.from({ length: POST_MAX_REPORTS - 1 }, (_, i) => ({ ...one, id: `r${i}` })),
    });
    render(
      <SheetSlotsProvider value={{ anotherReport: (args) => <AnotherReport {...args} /> }}>
        <Connected />
      </SheetSlotsProvider>,
    );
    const user = userEvent.setup();
    screen.getByRole('button', { name: /^Another report/ }).focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: /another time/ }));
    expect(getSheet()?.reports).toHaveLength(POST_MAX_REPORTS);
    await waitFor(() => expect(screen.getByRole('tab', { selected: true })).toHaveFocus());
  });
});

describe('a draft on an id that is no lake’s', () => {
  const refused = new Error(
    'Server Error ArgumentValidationError: Value does not match validator.',
  );
  const written = (): PostSheet => ({ ...withLake(openSheet()), title: 'Kept words', dirty: true });
  const lakes = () => getSheet()?.reports.map((r) => r.sheet.waterBodyId);

  it.each([
    ['refused', refused],
    ['not found', null],
  ])('%s: asks which lake again, with the words kept', async (_, answer) => {
    h.lakes.set('b1', answer);
    setSheet(written());
    render(<Connected />);
    expect(await screen.findByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
    expect(lakes()).toEqual([undefined]);
    expect(getSheet()).toMatchObject({ title: 'Kept words', dirty: true });
    // Never asked with an id the server would throw on.
    expect(h.asked).not.toContain('groupShares:sheetOffer');
  });

  it('keeps the lake on a failure that doesn’t say the id is bad, and while nothing has answered', () => {
    for (const answer of [new Error('[Request ID: 1] Server Error'), undefined]) {
      h.lakes.set('b1', answer);
      setSheet(written());
      const { unmount } = render(<Connected />);
      expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
      expect(lakes()).toEqual(['b1']);
      unmount();
    }
  });

  it('takes it off an untouched one on any refusal, and leaves an edit’s alone', async () => {
    h.lakes.set('b1', new Error('[Request ID: 1] Server Error'));
    setSheet(withLake(openSheet()));
    const { unmount } = render(<Connected />);
    await waitFor(() => expect(lakes()).toEqual([undefined]));
    expect(getSheet()?.dirty).toBe(false);
    unmount();
    h.lakes.set('b1', null);
    setSheet({ ...withLake(openSheet()), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    expect(lakes()).toEqual(['b1']);
  });
});

/** So photos minutes apart are one day's whenever this runs: 26 hours ago, just after 2 AM, they're two. */
const middayYesterday = () => dayStartOf(Date.now(), 'America/New_York') - 12 * 3_600_000;

describe('on a phone (9.8, 9.9)', () => {
  it.each([true, false])(
    'Change lake on a report nobody has touched goes straight to the search, and leaves it untouched (phone: %s)',
    async (phone) => {
      h.phone = phone;
      setSheet(withLake(openSheet()));
      render(<Connected />);
      fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
      expect(getSheet()?.reports.map((r) => r.sheet.waterBodyId)).toEqual([undefined]);
      // Still untouched, so closing it asks nothing and the next lake's page can fill its own in.
      expect(getSheet()?.dirty).toBe(false);
      await waitFor(() =>
        expect(screen.getByRole('searchbox', { name: 'Find a lake by name' })).toHaveFocus(),
      );
    },
  );

  it.each([true, false])(
    'Change lake asks nothing, however many lakes were tried, while nothing is said (phone: %s)',
    (phone) => {
      h.phone = phone;
      // A lake picked from the search is the author's hand, so the sheet is theirs, and still empty.
      setSheet({ ...withLake(openSheet()), dirty: true });
      render(<Connected />);
      fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
      expect(getSheet()?.dirty).toBe(true);
    },
  );

  it('Change lake asks first on an untouched report that has a skate on it, which would go too', () => {
    h.phone = true;
    const post = withLake(openSheet());
    setSheet({ ...post, reports: post.reports.map((r) => ({ ...r, activityId: 'a1' })) });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(screen.getByRole('alertdialog', { name: 'Change the lake?' })).toBeInTheDocument();
    expect(getSheet()?.reports[0]?.activityId).toBe('a1');
  });

  it('Change lake says a hazard drawn there stays on the map, and the new report starts without it', () => {
    h.phone = true;
    const post = withLake(openSheet());
    setSheet({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'hazardIds', value: ['h-7'] }),
      })),
    });
    const key = getSheet()?.reports[0]?.idempotencyKey;
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    const asked = screen.getByRole('alertdialog', { name: 'Change the lake?' });
    expect(asked).toHaveTextContent(/already put on the map at Mascoma Lake stays there/);
    fireEvent.click(within(asked).getByRole('button', { name: 'Change lake' }));
    const next = getSheet()?.reports[0];
    expect(next?.sheet.scalars.hazardIds).toEqual([]);
    // The hazard was tied to the old report by its key: a new key leaves it nobody's.
    expect(next?.idempotencyKey).not.toBe(key);
  });

  it('says photos that name no lake are in, points at the search, and takes their time once there is one', async () => {
    h.phone = true;
    const wasMedia = window.matchMedia;
    onTestFinished(() => {
      window.matchMedia = wasMedia;
    });
    window.matchMedia = ((query: string) => ({
      ...wasMedia(query),
      matches: query === '(pointer: coarse)',
    })) as typeof window.matchMedia;
    h.lakeAt = 'nowhere';
    setSheet(blank());
    const taken = middayYesterday();
    const { unmount } = render(<Connected />);
    expect(screen.queryByText(/added$/)).toBeNull();
    await act(async () => {
      await pickPhoto({ pool: true }, { takenAtMs: taken });
      await pickPhoto({ pool: true }, { takenAtMs: taken - 600_000 });
    });
    expect(await screen.findByText('2 photos added')).toBeInTheDocument();
    expect(screen.getByText('Next, find the lake by name.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Find the lake' }));
    expect(screen.getByRole('searchbox', { name: 'Find a lake by name' })).toHaveFocus();
    // Nothing guessed of when, with no lake to say it of.
    expect(getSheet()?.reports.map(reportEndMs)).toEqual([undefined]);
    act(() => updateSheet((p) => withLake(p)));
    await waitFor(() => expect(getSheet()?.reports.map(reportEndMs)).toEqual([taken]));
    // And with a time to go by, they're this Report's.
    await waitFor(() => expect(getSheet()?.reports[0]?.photos).toHaveLength(2));
    expect(getSheet()?.photos).toEqual([]);
    unmount();

    h.phone = false;
    setSheet(blank());
    render(<Connected />);
    await act(async () => void (await pickPhoto({ pool: true })));
    expect(screen.queryByText('1 photo added')).toBeNull();
  });

  it('leaves photos from another lake for that lake, and guesses no end from them', async () => {
    h.phone = true;
    const wasMedia = window.matchMedia;
    onTestFinished(() => {
      window.matchMedia = wasMedia;
    });
    window.matchMedia = ((query: string) => ({
      ...wasMedia(query),
      matches: query === '(pointer: coarse)',
    })) as typeof window.matchMedia;
    h.lakeAt = { waterBodyId: 'b2', name: 'Crystal Lake' };
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const taken = middayYesterday();
    const coord = { lat: 43.65, lng: -72.15 };
    await act(async () => {
      await pickPhoto({ pool: true }, { coord, takenAtMs: taken });
      await pickPhoto({ pool: true }, { coord, takenAtMs: taken - 600_000 });
    });
    await waitFor(() => expect(getSheet()?.reports).toHaveLength(2));
    const lakes = getSheet()?.reports.map((r) => [r.bodyName, r.photos.length]);
    expect(lakes).toEqual([
      ['Mascoma Lake', 0],
      ['Crystal Lake', 2],
    ]);
    expect(getSheet()?.reports.map(reportEndMs)[0]).not.toBe(taken);
  });

  it('draws the instrument as its strip, the meter in the foot, and Change asks first', () => {
    h.phone = true;
    setSheet({ ...withEnd(withLake(openSheet())), dirty: true });
    render(<Connected />);
    expect(screen.queryByRole('region', { name: 'The lake and the day' })).toHaveAttribute(
      'data-slot',
      'phone-instrument',
    );
    expect(document.querySelector('[data-slot="instrument"]')).toBeNull();
    expect(document.querySelector('[data-slot="sheet-foot-meter"]')).toHaveTextContent(/of 10/);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    // It says what goes before anything does.
    const asked = screen.getByRole('alertdialog', { name: 'Change the lake?' });
    expect(asked).toHaveTextContent(/comes with you: /);
    expect(asked).toHaveTextContent(/Nothing you’ve said is about a place on Mascoma Lake/);
    expect(asked).not.toHaveTextContent(/on the map/);
    expect(within(asked).getByRole('button', { name: 'Change lake' })).toBeInTheDocument();
    expect(getSheet()?.reports[0]?.sheet.waterBodyId).toBe('b1');
  });

  it('offers no change for the lake a GPS track is on, and says why', () => {
    h.phone = true;
    setSheet(onTracksLake());
    render(<Connected />);
    expect(screen.queryByRole('button', { name: 'Change lake' })).toBeNull();
    expect(screen.getByText(LAKE_IS_TRACKS)).toBeInTheDocument();
  });

  const twoLakes = (): PostSheet => {
    const post = withLake(openSheet());
    const first = post.reports[0] as PostSheet['reports'][number];
    return { ...post, reports: [first, { ...first, id: 'second', bodyName: 'Crystal Lake' }] };
  };

  it('names its one lake once, in the strip; a second brings the tabs', () => {
    h.phone = true;
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.queryByRole('tablist')).toBeNull();
    act(() => setSheet(twoLakes()));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      expect.stringContaining('Mascoma Lake'),
      expect.stringContaining('Crystal Lake'),
    ]);
  });

  it('says how many reports there are, and each one’s day when they’re on two', () => {
    h.phone = true;
    const at = (r: SheetReport, ms: number): SheetReport => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms, precision: 'minute' },
      }),
    });
    const noon = new Date().setHours(12, 0, 0, 0);
    const post = twoLakes();
    const [a, b] = post.reports as [SheetReport, SheetReport];
    setSheet({ ...post, reports: [at(a, noon - 10 * 86_400_000), at(b, noon - 9 * 86_400_000)] });
    render(<Connected />);
    expect(screen.getByText('2 reports')).toBeInTheDocument();
    expect(screen.queryByText('New report')).toBeNull();
    const date = (ms: number) =>
      new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs()).toEqual([
      expect.stringContaining(`${date(noon - 10 * 86_400_000)}`),
      expect.stringContaining(`${date(noon - 9 * 86_400_000)}`),
    ]);
    // On one day the hours are enough.
    act(() => setSheet({ ...post, reports: [at(a, noon - 3_600_000), at(b, noon)] }));
    expect(tabs().join()).not.toMatch(/Today/);
  });

  for (const at of ['phone', 'desk'] as const) {
    it(`another lake starts at its top, not where the last one was scrolled (${at})`, () => {
      h.phone = at === 'phone';
      setSheet(twoLakes());
      render(<Connected />);
      const scroller = document.querySelector(
        at === 'phone' ? '[data-slot="sheet-column"]' : '[data-slot="sheet-questions"]',
      ) as HTMLElement;
      scroller.scrollTop = 900;
      // Answering a question isn't moving to another lake.
      act(() => updateSheet((p) => ({ ...p, title: 'Glassy by the inlet', dirty: true })));
      expect(scroller.scrollTop).toBe(900);
      fireEvent.click(screen.getByRole('tab', { name: /Crystal Lake/ }));
      expect(scroller.scrollTop).toBe(0);
    });
  }

  it('opens the lake over the sheet for a put-in, and Done files the spot', async () => {
    h.phone = true;
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the map' }));
    expect(
      await screen.findByRole('dialog', { name: 'Where did you get on?' }),
    ).toBeInTheDocument();
    const spot = () => getSheet()?.reports[0]?.sheet.scalars.point;
    fireEvent.click(screen.getByRole('button', { name: 'Tap the map' }));
    expect(spot()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(spot()).toEqual({ lat: 43.65, lng: -72.15 });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Where did you get on?' })).toBeNull(),
    );
  });

  it('shows its short save state, and says it in full to a screen reader', () => {
    h.phone = true;
    h.status = 'offline';
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const saved = document.querySelector('[data-slot="sheet-saved"]') as HTMLElement;
    expect(saved.querySelector('[aria-hidden="true"].truncate')?.textContent).toMatch(
      /^(Offline|Not saved yet)$/,
    );
    expect(saved.querySelector('.sr-only')?.textContent).toMatch(/saved/i);
  });
});

describe('Which lake? (5.2)', () => {
  it('asks for the lake first, with the questions waiting behind it', () => {
    setSheet(blank());
    render(<Connected />);
    expect(screen.getByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
    // The pane goes by its heading; the Report's tab still asks which lake.
    expect(screen.getByRole('region', { name: 'Quick start' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Which lake\?/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'From your devices' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'From your photos' })).toBeInTheDocument();
    // The GPX import waits on its flag.
    expect(screen.getAllByText('Coming soon')).toHaveLength(1);
    // The words are live; the questions wait.
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeEnabled();
  });

  it('a bay picked from the search is where the lake’s map opens', () => {
    const bbox = { minLat: 43.62, maxLat: 43.64, minLng: -72.18, maxLng: -72.16 };
    h.bays = [{ id: 's1', name: 'Mascoma North', bbox }];
    h.queries.set('waterBodies:searchByName', [
      {
        kind: 'subArea',
        _id: 's1',
        waterBodyId: 'b1',
        name: 'Mascoma North',
        parentName: 'Mascoma Lake',
        type: 'bay',
        states: ['NH'],
      },
    ]);
    setSheet(blank());
    vi.useFakeTimers();
    try {
      render(<Connected />);
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a lake by name' }), {
        target: { value: 'masc' },
      });
      act(() => vi.advanceTimersByTime(NAME_SEARCH_DEBOUNCE_MS));
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: /Mascoma North/ }));
    expect(screen.getByRole('tab', { name: /Mascoma Lake/ })).toBeInTheDocument();
    expect(document.querySelector('[data-bay]')).toHaveAttribute('data-bay', '43.62');
    h.bays = [];
  });

  it('picks the lake from the search, and the instrument takes its place', async () => {
    h.queries.set('waterBodies:searchByName', [
      {
        kind: 'body',
        _id: 'b1',
        waterBodyId: 'b1',
        name: 'Mascoma Lake',
        type: 'lake',
        states: ['NH'],
      },
    ]);
    setSheet(blank());
    render(<Connected />);
    // The search debounces; on a loaded runner the real 200 ms plus a render outran findBy's
    // 1 s, so the clock steps past the debounce and the rows are there to read synchronously.
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a lake by name' }), {
        target: { value: 'masc' },
      });
      act(() => vi.advanceTimersByTime(NAME_SEARCH_DEBOUNCE_MS));
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(screen.getByRole('button', { name: /Mascoma Lake/ }));
    expect(await screen.findByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Quick start' })).not.toBeInTheDocument();
  });

  it('gives each report with no lake its own empty search', () => {
    let minted = 0;
    setSheet(addDifferentLake(blank(), Date.now(), () => `other-${++minted}`).post);
    render(<Connected />);
    const box = () => screen.getByRole('searchbox', { name: 'Find a lake by name' });
    const tabs = () => screen.getAllByRole('tab', { name: /Which lake/ });
    expect(tabs()).toHaveLength(2);
    fireEvent.change(box(), { target: { value: 'masc' } });
    fireEvent.click(tabs()[1] as HTMLElement);
    expect(box()).toHaveValue('');
    fireEvent.change(box(), { target: { value: 'sunapee' } });
    fireEvent.click(tabs()[0] as HTMLElement);
    expect(box()).toHaveValue('');
  });

  it('shows the GPX import’s mount point when the flag is on', () => {
    h.flag = true;
    setSheet(blank());
    render(<Connected />);
    const gpx = screen.getByRole('region', { name: 'From your devices' });
    expect(within(gpx).getByRole('button', { name: /Choose a file/ })).toBeDisabled();
    expect(screen.queryByText('Coming soon')).not.toBeInTheDocument();
  });
});

/** The three somebody who was on the ice has to answer, by their chips (D783). */
function answerTheTop() {
  for (const name of ['On the ice', 'Good', /^Experienced only/])
    fireEvent.click(screen.getByRole('button', { name }));
}

describe('the sheet (5.1)', () => {
  it('draws the lake, the words first, then the questions in their fixed order', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
    const sections = screen
      .getAllByRole('button', { expanded: true })
      .concat(screen.getAllByRole('button', { expanded: false }))
      .map((b) => b.getAttribute('data-attr'))
      .filter((a) => a?.startsWith('section-'));
    expect(sections).toEqual(
      expect.arrayContaining(['section-when', 'section-ice', 'section-note']),
    );
    const order = Array.from(document.querySelectorAll('[data-slot="sheet-section"]')).map(
      (el) =>
        el.querySelector('[data-slot="sheet-section-trigger"] span:nth-child(2)')?.textContent,
    );
    expect(order).toEqual([
      'When',
      'Thickness',
      'Hazards',
      'Ice and surface',
      'Snow',
      'Access',
      'Anything else',
    ]);
    // Over them, and always open: how it was seen first, since it changes what the other two offer.
    const top = screen.getAllByRole('group', { name: /^(How|Who) .*\?/ });
    expect(top.map((q) => q.querySelector('span:nth-child(2)')?.textContent)).toEqual([
      'How did you see it?',
      'How was it?',
      'Who is it for?',
    ]);
    const firstSection = document.querySelector('[data-slot="sheet-section"]') as Element;
    for (const question of top) {
      expect(question.querySelector('[aria-expanded]')).toBeNull();
      expect(
        question.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // The meter counts; it never says "ready".
    expect(screen.getByRole('img', { name: /of 10 questions answered/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/ready/i);
  });

  it('folds and unfolds a question from its row, by keyboard too', async () => {
    const user = userEvent.setup();
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const snow = screen.getByRole('button', { name: 'Snow' });
    expect(snow).toHaveAttribute('aria-expanded', 'false');
    snow.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Snow' })).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: 'Snow' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes from its own Close (the Esc key is the frame’s)', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(exits.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('posting (5.23–5.27)', () => {
  it('a refused Post marks what it needs, says so, and never sends', async () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Before this can post|add/i);
    expect(h.post).not.toHaveBeenCalled();
    const refused = h.capture.mock.calls.find((c) => c[0] === 'report_sheet_refused');
    expect(refused?.[1]).toEqual({ missing_count: expect.any(Number) });
    expect(screen.getAllByText('Needed').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cell="need"]').length).toBeGreaterThan(0);
  });

  it('says which it needs before anybody posts, and from shore needs only the first (D783)', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const wanted = () => screen.queryAllByText('Needed to post').length;
    expect(wanted()).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'On the ice' }));
    expect(wanted()).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: /^Experienced only/ }));
    expect(wanted()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    expect(wanted()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: OBSERVED_FROM_LABELS.shore }));
    expect(wanted()).toBe(0);
  });

  it('says only what it still needs as each is answered, and nothing once they all are', async () => {
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    const all = (await screen.findByRole('alert')).textContent;
    // Folding a question answers nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(screen.getByRole('alert')).toHaveTextContent(all as string);
    const needed = screen.getAllByText('Needed').length;
    answerTheTop();
    expect(screen.getByRole('alert').textContent).not.toBe(all);
    expect(screen.getAllByText('Needed')).toHaveLength(needed - 3);
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Needed')).toBeNull();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('holds a Post over a thickness it couldn’t read, goes to it, and sends once it’s put right', async () => {
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ A measurement' }));
    const box = screen.getByLabelText('Thickness in inches');
    fireEvent.change(box, { target: { value: '3 or so' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(UNREAD_THICKNESS_POST);
    expect(box).toHaveFocus();
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '3 1/2' } });
    // Put right, it isn't still said, nor again while they type the next one.
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(box, { target: { value: '3 1/' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(box, { target: { value: '3 1/2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    const sent = h.post.mock.calls[0]?.[1] as PostSheet;
    expect(
      sent.reports[0]?.sheet.fields.thickness.chips.map(
        (c) => (c.value as { valueCm: number }).valueCm,
      ),
    ).toEqual([3.5 * 2.54]);
  });

  /** A Post with everything but its thickness, a spot added there, and its place given and done with. */
  const withASpotPlaced = (from: 'secondhand' | 'on_ice') => {
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: OBSERVED_FROM_LABELS[from] }));
    if (from === 'on_ice') {
      fireEvent.click(screen.getByRole('button', { name: 'Good' }));
      fireEvent.click(screen.getByRole('button', { name: /Experienced only/ }));
    }
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
    fireEvent.click(screen.getByRole('button', { name: addSpotWords(from) as string }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the lake' }));
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    fireEvent.click(
      document.querySelector('[data-attr="sheet-question-done"]') as HTMLButtonElement,
    );
  };
  const thicknessSent = () => {
    const sent = h.post.mock.calls[0]?.[1] as PostSheet;
    return toReportInput((sent.reports[0] as SheetReport).sheet).iceThickness;
  };

  it('sends a spot somebody was told didn’t hold, by the button and its place alone', async () => {
    withASpotPlaced('secondhand');
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(thicknessSent()).toEqual({
      readings: [{ method: 'told', supportable: false, where: { sector: 'N' } }],
    });
  });

  it('holds a Post over a spot with its place and no answer, goes to it, and sends it answered', async () => {
    withASpotPlaced('on_ice');
    expect(getSheet()?.dirty).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
    expect(screen.getByRole('button', { name: /^Thickness/ })).toHaveTextContent('One to fix');
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PLACED_UNSAID_POST);
    const held = screen.getByRole('button', { name: 'Held me' });
    expect(held).toHaveFocus();
    // Theirs to say which.
    for (const answer of [held, screen.getByRole('button', { name: "Didn't hold me" })])
      expect(answer).toHaveAttribute('aria-pressed', 'false');
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: "Didn't hold me" }));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(thicknessSent()).toEqual({
      readings: [{ method: 'estimated', supportable: false, where: { sector: 'N' } }],
    });
  });

  it('says what still holds the Post once the first of two things has been put right', async () => {
    withASpotPlaced('on_ice');
    const unread = { mode: 'single', method: 'measured', value: '3 or so' } as const;
    act(() =>
      updateSheet((p) => {
        const [spot] = p.reports as [SheetReport];
        const typedThickness = { 'reading:9': { ...unread, min: '', max: '', pokes: '' } };
        const second = { ...spot, id: 'second', sheet: { ...spot.sheet, typedThickness } };
        return { ...p, reports: [second, spot] };
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    act(() =>
      updateSheet((p) =>
        updateReport(p, 'second', (r) => ({ ...r, sheet: { ...r.sheet, typedThickness: {} } })),
      ),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(PLACED_UNSAID_POST);
  });

  it('holds a Post over a line that’s too long, opens Access on it, and sends it once it fits', async () => {
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
    const post = withEnd(withLake(openSheet()));
    const [first] = post.reports as [SheetReport];
    const sheet = [
      { type: 'select' as const, field: 'quality' as const, key: 'good', value: 'good' },
      {
        type: 'select' as const,
        field: 'observedFrom' as const,
        key: 'on_ice',
        value: 'on_ice',
      },
      {
        type: 'select' as const,
        field: 'suitability' as const,
        key: 'not_for_beginners',
        value: 'not_for_beginners',
      },
      {
        type: 'select' as const,
        field: 'iceTypes' as const,
        key: 'black_ice',
        value: { type: 'black_ice' },
      },
      { type: 'setScalar' as const, key: 'putInId' as const, value: 'pi-1' },
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'plank_needed',
        value: 'plank_needed',
      },
      {
        type: 'setScalar' as const,
        key: 'accessNote' as const,
        value: 'x'.repeat(ACCESS_LINE_MAX_CHARS + 3),
      },
    ].reduce(sheetReducer, first.sheet);
    setSheet({ ...post, reports: [{ ...first, sheet }] });
    render(<Connected />);
    const access = screen.getByRole('button', { name: /^Access/ });
    expect(access).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(ACCESS_LINE_TOO_LONG);
    expect(access).toHaveAttribute('aria-expanded', 'true');
    const line = screen.getByLabelText(/what you found at the launch/i);
    expect(line).toHaveFocus();
    // It isn't something missing.
    expect(screen.queryByText('Needed')).toBeNull();
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.change(line, { target: { value: 'By the ramp' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
  });

  it('holds a Post over a thickness on another tab too, after a reload, and goes there', async () => {
    const post = withEnd(withLake(openSheet()));
    const first = post.reports[0] as SheetReport;
    setSheet({ ...post, reports: [first, { ...first, id: 'second', bodyName: 'Crystal Lake' }] });
    const { unmount } = render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ A measurement' }));
    const box = () => screen.getByLabelText('Thickness in inches');
    fireEvent.change(box(), { target: { value: '11/2' } });
    // Typed and not read is still something they did: closing asks about it.
    expect(getSheet()?.dirty).toBe(true);
    unmount();
    reloadPage('user_1');
    const restored = await restoreStoredSheet(Date.now());
    setSheet((restored as { sheet: PostSheet }).sheet);
    render(<Connected />);
    fireEvent.click(screen.getByRole('tab', { name: /Crystal Lake/ }));
    expect(screen.queryByLabelText('Thickness in inches')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(UNREAD_THICKNESS_POST);
    expect(screen.getByRole('tab', { name: /Mascoma Lake/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(box()).toHaveValue('11/2');
    expect(box()).toBeInvalid();
    expect(box()).toHaveFocus();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('is busy while a file given to the Post is on its way, and comes back once it’s in or refused', async () => {
    resetGpxRunsForTests();
    setSheet(withLake(openSheet()));
    const { draftId, reports } = getSheet() as PostSheet;
    render(<Connected />);
    const button = () => screen.getByRole('button', { name: 'Post' });
    const runs = ['a.gpx', 'b.gpx'].map((name) => {
      let run: GpxRun | null = null;
      act(() => {
        run = startGpxRun(draftId, reports[0]?.id as string, new File([''], name));
      });
      return run as unknown as GpxRun;
    });
    expect(button()).toHaveAttribute('aria-busy', 'true');
    button().focus();
    fireEvent.click(button());
    fireEvent.keyDown(button(), { key: 'Enter' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    act(() => endGpxRun(runs[0] as GpxRun));
    expect(button()).toHaveAttribute('aria-busy', 'true');
    act(() => endGpxRun(runs[1] as GpxRun));
    expect(button()).not.toHaveAttribute('aria-busy');
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    // A file for another draft holds nothing here.
    act(() => void startGpxRun('another', 'r', new File([''], 'c.gpx')));
    expect(button()).not.toHaveAttribute('aria-busy');
    resetGpxRunsForTests();
  });

  describe('where a refused Post goes', () => {
    const post = () => fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    const needed = (id: string) =>
      document.querySelector(`#${id} [data-slot="sheet-section-trigger"]`) as HTMLElement;
    /** What was scrolled to, in turn. */
    function watchScrolls(): Element[] {
      const seen: Element[] = [];
      const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
      onTestFinished(() => {
        if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had);
        else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      });
      Element.prototype.scrollIntoView = function (this: Element) {
        seen.push(this);
      };
      return seen;
    }

    for (const phone of [true, false]) {
      it(`opens the first question it needs and goes there, each time (${phone ? 'phone' : 'laptop'})`, async () => {
        h.phone = phone;
        const seen = watchScrolls();
        setSheet(withLake(openSheet()));
        render(<Connected />);
        if (needed('section-when').getAttribute('aria-expanded') === 'true') {
          fireEvent.click(needed('section-when'));
        }
        post();
        await screen.findByRole('alert');
        // The first of the three at the top: its first answer has the keyboard, and it's all in view.
        const question = document.getElementById('section-seen') as HTMLElement;
        const first = within(question).getByRole('button', { name: 'On the ice' });
        expect(question).toHaveAttribute('data-gap');
        expect(question).toHaveAccessibleName('How did you see it? Needed');
        expect(first).toHaveFocus();
        expect(seen).toContain(question);
        screen.getByRole('textbox', { name: 'Title' }).focus();
        seen.length = 0;
        post();
        await waitFor(() => expect(first).toHaveFocus());
        expect(seen).toContain(question);
      });
      it(`goes on down to a folded one once those are answered (${phone ? 'phone' : 'laptop'})`, async () => {
        h.phone = phone;
        const seen = watchScrolls();
        setSheet(withLake(openSheet()));
        render(<Connected />);
        for (const name of ['On the ice', 'Good', /^Experienced only/])
          fireEvent.click(screen.getByRole('button', { name }));
        if (needed('section-when').getAttribute('aria-expanded') === 'true') {
          fireEvent.click(needed('section-when'));
        }
        post();
        await screen.findByRole('alert');
        const first = needed('section-when');
        expect(first).toHaveFocus();
        expect(first).toHaveAttribute('aria-expanded', 'true');
        expect(seen).toContain(first);
      });
    }

    it('goes to the report that needs it, on its own tab', async () => {
      const bare = withLake(openSheet());
      const [first] = withEnd(bare).reports as [SheetReport];
      // Whole: when, and who went in, is all an accident's report is held to.
      const whole = {
        ...first,
        sheet: sheetReducer(first.sheet, {
          type: 'setScalar',
          key: 'accident',
          value: { who: ['me'] },
        }),
      };
      const second = { ...(bare.reports[0] as SheetReport), id: 'second' };
      setSheet({ ...bare, reports: [whole, { ...second, bodyName: 'Crystal Lake' }] });
      render(<Connected />);
      post();
      expect(await screen.findByRole('alert')).toHaveTextContent('Crystal Lake');
      expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Crystal Lake');
      expect(document.activeElement?.closest('[data-gap]')).not.toBeNull();
    });

    it('says how many lakes are short, and goes to the first when it’s pressed', async () => {
      const seen = watchScrolls();
      const bare = withLake(openSheet());
      const [first] = bare.reports as [SheetReport];
      setSheet({
        ...bare,
        reports: [first, { ...first, id: 'second', bodyName: 'Crystal Lake' }],
      });
      render(<Connected />);
      // Each tab counts its own from the start, before any Post has been refused.
      const tabs = () => screen.getAllByRole('tab');
      for (const tab of tabs()) expect(tab).toHaveAccessibleName(/, [2-9] answers still needed$/);
      post();
      const said = await screen.findByRole('alert');
      expect(said).toHaveTextContent(/^2 reports still need something. Mascoma Lake: Before this/);
      fireEvent.click(tabs()[1] as HTMLElement);
      expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
      seen.length = 0;
      fireEvent.click(within(said).getByRole('button'));
      await waitFor(() => expect(tabs()[0]).toHaveAttribute('aria-selected', 'true'));
      const at = document.activeElement?.closest('[data-gap]');
      expect(at).toHaveAttribute('id', 'section-seen');
      expect(seen).toContain(at);
    });

    it('goes to the first of two things to put right, in the questions that are always open', async () => {
      const bare = withEnd(withLake(openSheet()));
      const [first] = bare.reports as [SheetReport];
      const sheet = [
        { type: 'setScalar' as const, key: 'accident' as const, value: { who: ['me' as const] } },
        {
          type: 'select' as const,
          field: 'sightings' as const,
          key: 'open',
          value: { type: 'open' as const },
        },
        {
          type: 'select' as const,
          field: 'thickness' as const,
          key: 'reading:1',
          value: { method: 'measured' as const },
        },
        { type: 'setCollapsed' as const, section: 'observedFrom' as const, collapsed: true },
        { type: 'setCollapsed' as const, section: 'thickness' as const, collapsed: true },
      ].reduce(sheetReducer, first.sheet);
      setSheet({ ...bare, reports: [{ ...first, sheet }] });
      render(<Connected />);
      post();
      await screen.findByRole('alert');
      expect(document.activeElement).toHaveTextContent('On the ice');
      expect(document.activeElement).toBeVisible();
    });

    it('goes to the search while a report has no lake', async () => {
      setSheet(blank());
      render(<Connected />);
      post();
      await screen.findByRole('alert');
      expect(document.activeElement).toHaveAttribute('data-attr', 'which-lake-search');
    });
  });

  it('folds Ice and surface to the board’s row, the whole list under More (5.9)', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const section = document.getElementById('section-ice') as HTMLElement;
    // The fold's row: the chips before its More / Fewer control, by their names.
    const chipNames = () => {
      const fold = section.querySelector('[data-attr="sheet-ice-more"]') as HTMLElement;
      return [
        ...(fold.parentElement as HTMLElement).querySelectorAll('[data-attr="sheet-chip"]'),
      ].map((c) => c.getAttribute('aria-label'));
    };
    expect(chipNames()).toEqual(['Glass', 'Smooth', 'Rough', 'Bumpy']);
    expect(within(section).queryByRole('button', { name: 'Black ice' })).toBeNull();
    // A chosen chip stays in the folded row wherever it sits in the list.
    fireEvent.click(within(section).getByRole('button', { name: 'More' }));
    expect(within(section).getByRole('button', { name: 'Fewer' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    fireEvent.click(within(section).getByRole('button', { name: 'Black ice' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Fewer' }));
    expect(chipNames()).toEqual(['Black ice', 'Glass', 'Smooth', 'Rough', 'Bumpy']);
  });

  it('hints at a title in the report’s own lake', () => {
    setSheet(withLake(openSheet(), 'Caspian Lake'));
    render(<Connected />);
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAttribute(
      'placeholder',
      'Title — Caspian Lake',
    );
  });

  it('writes the story on the underline, as the board draws it (5.1)', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.getByRole('textbox', { name: 'How was it?' })).toHaveAttribute(
      'data-variant',
      'underline',
    );
  });

  it('fades everything while posting, the tab included, then hands over the posted report', async () => {
    let land: (v: unknown) => void = () => {};
    h.post.mockImplementation(() => new Promise((r) => (land = r)));
    const post = withEnd(withLake(openSheet()));
    // A minimum set, so the Post goes out.
    setSheet(post);
    render(<Connected />);
    answerTheTop();
    const ice = screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement;
    fireEvent.click(ice);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="report-sheet"]')).toHaveAttribute('data-posting'),
    );
    expect(screen.getByRole('tablist')).toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: /Cancel/ })).toBeDisabled();
    await act(async () => land({ kind: 'posted', postId: 'p1', reportId: 'rep-1' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(h.capture).toHaveBeenCalledWith('report_posted', { report_count: 1 });
  });

  it('a Post that lands after another sheet opened counts, but hands nothing over', async () => {
    let land: (v: unknown) => void = () => {};
    h.post.mockImplementation(() => new Promise((r) => (land = r)));
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    // Another sheet is open by the time it lands (an account change, say).
    act(() => setSheet(withLake(openSheet())));
    await act(async () => land({ kind: 'posted', postId: 'p1', reportId: 'rep-1' }));
    expect(h.capture).toHaveBeenCalledWith('report_posted', { report_count: 1 });
    expect(exits.onDone).not.toHaveBeenCalled();
  });

  it('a Post sent with no answer says it may be up, takes no change, and offers Try again', () => {
    const post = withLake(openSheet());
    setSheet(post);
    const sent: PostDraft = {
      kind: 'post',
      id: post.draftId,
      idempotencyKey: post.idempotencyKey,
      status: 'creating',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    };
    setSheetAttempt(sent);
    render(<Connected />);
    expect(screen.getByText(/may already be up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Title' }).closest('[inert]')).not.toBeNull();
  });

  it('doesn’t say the server hasn’t responded while an ordinary post is on its way', async () => {
    let land: (v: unknown) => void = () => {};
    h.post.mockImplementation(() => new Promise((r) => (land = r)));
    const post = withEnd(withLake(openSheet()));
    setSheet(post);
    const view = render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    // What the flush writes as the create goes out, before any answer could be back.
    const going: PostDraft = {
      kind: 'post',
      id: post.draftId,
      idempotencyKey: post.idempotencyKey,
      status: 'creating',
      reports: [],
      createdAt: 1,
      updatedAt: 1,
    };
    act(() => setSheetAttempt(going));
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeInTheDocument();
    expect(screen.queryByText(/may already be up/)).toBeNull();
    // The signal goes mid-send: the answer isn't coming until it's back.
    h.status = 'offline';
    view.rerender(<Connected />);
    expect(screen.getByText(/may already be up/)).toBeInTheDocument();
    h.status = 'online';
    view.rerender(<Connected />);
    expect(screen.queryByText(/may already be up/)).toBeNull();
    // Over, with no answer: now it's so.
    await act(async () =>
      land({ kind: 'refused', message: 'Couldn’t reach the server.', draft: going }),
    );
    expect(screen.getByText(/may already be up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offline, the sheet keeps working and the Post waits', () => {
    h.status = 'offline';
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();
    expect(screen.getByText(/Post once you’re back online/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Still' },
    });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Still');
  });
});

describe('sharing to a skating group (9.7, 9.8)', () => {
  // The day's share count, not a day label: no clock reaches these words.
  const THREE_LEFT = '3 left today';
  const DAY_FULL = 'You’ve shared three posts today. You can share again tomorrow.';
  const OFFER = {
    groups: [
      { id: 'g1', name: 'NHNordicSkating' },
      { id: 'g2', name: 'VTNordicSkating' },
    ],
    states: ['NH', 'VT'],
    left: 3,
    replyTo: 'kate@example.test',
    allowed: true,
  };

  function fillMinimum() {
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
  }

  it('says the email will carry a note about thin ice, once a reading is thin', () => {
    h.queries.set('groupShares:sheetOffer', OFFER);
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    const box = () => screen.getByRole('checkbox', { name: /Also share to 2 groups/ });
    expect(screen.queryByText(new RegExp(THIN_ICE_EMAIL_NOTE))).toBeNull();
    act(() =>
      updateSheet((post) => ({
        ...post,
        reports: post.reports.map((r) => ({
          ...r,
          sheet: sheetReducer(r.sheet, { type: 'selectThicknessBand', band: 'under_2' }),
        })),
      })),
    );
    expect(
      screen.getByText(`Emails your whole post to the NH and VT lists. ${THIN_ICE_EMAIL_NOTE}`),
    ).toBeInTheDocument();
    fireEvent.click(box());
    expect(
      screen.getByText(new RegExp(`cancel it\\. ${THIN_ICE_EMAIL_NOTE}$`)),
    ).toBeInTheDocument();
  });

  it('says so for thin ice they drew on the map, and for an answer that will put it there', () => {
    const note = () => screen.queryByText(new RegExp(THIN_ICE_EMAIL_NOTE));
    const skim = (where?: unknown) =>
      sheetWith((sheet) => {
        const picked = sheetReducer(sheet, {
          type: 'select',
          field: 'sightings',
          key: 'skim',
          value: { type: 'skim' },
        });
        return where === undefined
          ? picked
          : sheetReducer(picked, {
              type: 'setWhere',
              field: 'sightings',
              key: 'skim',
              where: where as never,
            });
      });
    const sheetWith = (edit: (sheet: ReportSheetState) => ReportSheetState) => {
      const post = withEnd(withLake(openSheet()));
      setSheet({ ...post, reports: post.reports.map((r) => ({ ...r, sheet: edit(r.sheet) })) });
      return render(<Connected />);
    };
    h.queries.set('groupShares:sheetOffer', OFFER);

    // Nothing on the map is asked about being the same one.
    h.lakes.set('asked', []);

    // Skim ice with no place goes nowhere on the map, and with one it does.
    const plain = skim();
    expect(note()).toBeNull();
    plain.unmount();
    const placed = skim({ sector: 'N' });
    expect(note()).not.toBeNull();
    placed.unmount();

    const drawn = (type: string) => {
      h.queries.set('hazards:listOwn', () => ({ hazards: [{ _id: 'h1', type }], takenBack: [] }));
      return sheetWith((sheet) =>
        sheetReducer(sheet, { type: 'setScalar', key: 'hazardIds', value: ['h1'] }),
      );
    };
    const ridge = drawn('pressure_ridge');
    expect(note()).toBeNull();
    ridge.unmount();
    const thin = drawn('thin_ice');
    expect(note()).not.toBeNull();
    thin.unmount();

    // Each lake's are asked about by themselves: one request holds no more than a report does.
    const asked: unknown[] = [];
    h.queries.set('hazards:listOwn', (args: { hazardIds: string[] }) => {
      asked.push(args.hazardIds);
      const type = args.hazardIds.includes('h2') ? 'thin_ice' : 'pressure_ridge';
      return { hazards: args.hazardIds.map((_id) => ({ _id, type })), takenBack: [] };
    });
    const post = withEnd(withLake(openSheet()));
    const one = post.reports[0] as (typeof post.reports)[number];
    const holding = (id: string, hazardId: string) => ({
      ...one,
      id,
      sheet: sheetReducer(one.sheet, { type: 'setScalar', key: 'hazardIds', value: [hazardId] }),
    });
    setSheet({ ...post, reports: [holding(one.id, 'h1'), holding('second', 'h2')] });
    render(<Connected />);
    expect(note()).not.toBeNull();
    expect(asked).toContainEqual(['h1']);
    expect(asked).toContainEqual(['h2']);
    expect(asked).not.toContainEqual(['h1', 'h2']);
  });

  it('one unticked box; ticked, Post reads Post and share and the post carries it', async () => {
    h.queries.set('groupShares:sheetOffer', OFFER);
    h.post.mockImplementation(async (...a: unknown[]) => {
      const share = a[4] as { shareToGroups: boolean; onShare: (x: unknown) => void };
      share.onShare({ kind: 'started', sendAfter: 600_000 });
      return { kind: 'posted', postId: 'p1', reportId: 'rep-1' };
    });
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    const box = screen.getByRole('checkbox', { name: /Also share to 2 groups/ });
    expect(box).not.toBeChecked();
    expect(screen.getByText(THREE_LEFT)).toBeInTheDocument();
    expect(screen.getByText('Emails your whole post to the NH and VT lists.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post' })).toBeInTheDocument();
    fireEvent.click(box);
    expect(screen.getByRole('checkbox', { name: /Also share to 2 groups/ })).toBeChecked();
    expect(
      screen.getByText(
        'Your whole post goes to the NH and VT lists 10 minutes after you post, so you can still cancel it.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('kate@example.test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change' })).toHaveAttribute(
      'href',
      '/settings/reporting',
    );
    fillMinimum();
    fireEvent.click(screen.getByRole('button', { name: 'Post and share' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(h.post.mock.calls[0]?.[4]).toMatchObject({ shareToGroups: true });
    expect(toasts.toast).not.toHaveBeenCalled();
  });

  it('a share refused at the post: the post still opens, and a toast says why', async () => {
    h.queries.set('groupShares:sheetOffer', {
      ...OFFER,
      groups: [OFFER.groups[0]],
      states: ['NH'],
    });
    h.post.mockImplementation(async (...a: unknown[]) => {
      const share = a[4] as { onShare: (x: unknown) => void };
      share.onShare({ kind: 'refused', message: 'This post can’t be shared.' });
      return { kind: 'posted', postId: 'p1', reportId: 'rep-1' };
    });
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Also share to NHNordicSkating/ }));
    fillMinimum();
    fireEvent.click(screen.getByRole('button', { name: 'Post and share' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(toasts.toast).toHaveBeenCalledWith({ title: 'This post can’t be shared.', tone: 'bad' });
  });

  it('unticked, the post goes without sharing', async () => {
    h.queries.set('groupShares:sheetOffer', OFFER);
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    fillMinimum();
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(h.post.mock.calls[0]?.[4]).toMatchObject({ shareToGroups: false });
  });

  it('a sheet back with a failed “Post and share” is still ticked; a fresh one is not', () => {
    h.queries.set('groupShares:sheetOffer', OFFER);
    const post = withLake(openSheet());
    setSheet(post);
    const failed: PostDraft = {
      kind: 'post',
      id: post.draftId,
      idempotencyKey: post.idempotencyKey,
      status: 'pending',
      reports: [],
      shareToGroups: true,
      createdAt: 1,
      updatedAt: 1,
    };
    setSheetAttempt(failed);
    const { unmount } = render(<Connected />);
    expect(screen.getByRole('checkbox', { name: /Also share to 2 groups/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Post and share' })).toBeInTheDocument();
    unmount();
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.getByRole('checkbox', { name: /Also share to 2 groups/ })).not.toBeChecked();
  });

  it('three shared today: the box can’t be ticked; not allowed or no group: no box', () => {
    h.queries.set('groupShares:sheetOffer', { ...OFFER, left: 0 });
    setSheet(withLake(openSheet()));
    const { unmount } = render(<Connected />);
    expect(screen.getByRole('checkbox', { name: /Also share/ })).toHaveAttribute('aria-disabled');
    expect(screen.getByText(DAY_FULL)).toBeInTheDocument();
    unmount();
    h.queries.set('groupShares:sheetOffer', { ...OFFER, allowed: false });
    const second = render(<Connected />);
    expect(screen.queryByRole('checkbox', { name: /Also share/ })).toBeNull();
    second.unmount();
    h.queries.set('groupShares:sheetOffer', null);
    render(<Connected />);
    expect(screen.queryByRole('checkbox', { name: /Also share/ })).toBeNull();
  });
});

describe('leaving and removing (5.4.1, 5.31)', () => {
  it('Cancel on a touched sheet asks first: Keep writing stays, Leave discards', async () => {
    setSheet({ ...withLake(openSheet()), dirty: true });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument(),
    );
    expect(exits.onDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: /Leave without posting/ }));
    expect(exits.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('Cancel asks over a file still on its way, with nothing else in the report', async () => {
    resetGpxRunsForTests();
    setSheet(openSheet());
    const { draftId, reports, dirty } = getSheet() as PostSheet;
    expect(dirty).toBe(false);
    render(<Connected />);
    const cancel = () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    let run: GpxRun | null = null;
    act(() => {
      run = startGpxRun(draftId, reports[0]?.id as string, new File([''], 'a.gpx'));
    });
    cancel();
    expect(await screen.findByText('Leave without posting?')).toBeInTheDocument();
    expect(exits.onDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument(),
    );
    // Refused, or another draft's: there's nothing in it again, and it goes without asking.
    act(() => {
      endGpxRun(run as unknown as GpxRun);
      startGpxRun('another', 'r', new File([''], 'b.gpx'));
    });
    cancel();
    expect(exits.onDiscard).toHaveBeenCalledTimes(1);
    resetGpxRunsForTests();
  });

  // The sheet is a viewer, above an ordinary dialog's layer: on the page's layer its questions open
  // unseen behind it, and Cancel looked dead.
  it("the sheet's own questions open inside its frame: Cancel's and a lake's change", async () => {
    const frame = document.createElement('div');
    document.body.append(frame);
    // Gone however the test ends, after the tree portaled into it has unmounted.
    onTestFinished(() => frame.remove());
    setSheet({ ...withEnd(withLake(openSheet())), dirty: true });
    render(
      <SheetContainerProvider value={frame}>
        <Connected />
      </SheetContainerProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(frame).toContainElement(await screen.findByText('Leave without posting?'));
    // The host is told, so a Back meanwhile doesn't ask a second time over it.
    expect(exits.onAsking).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: /Keep writing/ }));
    await waitFor(() =>
      expect(screen.queryByText('Leave without posting?')).not.toBeInTheDocument(),
    );
    expect(exits.onAsking).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(frame).toContainElement(await screen.findByText('Change the lake?'));
  });

  it('Cancel on an untouched sheet just goes, a question opened to look at it included', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const snow = screen.getByRole('button', { name: /^Snow/ });
    const was = snow.getAttribute('aria-expanded');
    fireEvent.click(snow);
    expect(snow.getAttribute('aria-expanded')).not.toBe(was);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(exits.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('the X on a lake whose photos have a place removes it, and the photo sort does not open it again', async () => {
    // Two lakes, the second holding a photo with a place — sorted onto it as it was added, or
    // restored that way. Its lake lookup answers Crystal Lake.
    const one = withLake(openSheet());
    setSheet(one);
    const first = one.reports[0] as PostSheet['reports'][number];
    const photo = await pickPhoto(
      { pool: true },
      { coord: { lat: 43.65, lng: -72.15 }, takenAtMs: Date.now() - 3_600_000 },
    );
    const second = {
      ...first,
      id: 'second',
      idempotencyKey: 'k2',
      bodyName: 'Crystal Lake',
      sheet: { ...first.sheet, waterBodyId: 'b2' },
      photos: [photo],
    };
    setSheet({ ...one, photos: [], reports: [first, second] });
    h.lakeAt = { waterBodyId: 'b2', name: 'Crystal Lake' };
    render(<Connected />);
    expect(screen.getAllByRole('tab')).toHaveLength(2);

    // The author removes it: the dialog says where its photo goes, and the tab goes.
    fireEvent.click(screen.getByRole('tab', { name: /Crystal Lake/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Crystal Lake from the report' }));
    expect(
      await screen.findByText(
        /Its photos stay in this post: one taken during another lake’s visit moves there/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(getSheet()?.reports).toHaveLength(1));
    // Give the sort every chance to look the photo up and lay it back onto a tab.
    for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    const after = getSheet();
    expect(after?.reports).toHaveLength(1);
    expect(after?.photos?.map((p) => [p.id, p.placeOnMap])).toEqual([[photo.id, false]]);
  });

  it('the X on an edit’s new photo removes it, and then lets its file go', async () => {
    setSheet({ ...withLake(openSheet()), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    const reportId = getSheet()?.reports[0]?.id as string;
    const photo = await act(() => pickPhoto({ reportId }));
    expect(sheetPhotoPreview(photo.id)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove this photo' }));
    expect(getSheet()?.reports[0]?.photos).toEqual([]);
    expect(sheetPhotoPreview(photo.id)).toBeNull();
  });

  it('changing the only lake asks, then keeps the answers for the next one', async () => {
    const post = withLake(openSheet());
    setSheet(
      updateReport(post, post.reports[0]?.id as string, (r) => ({
        ...r,
        sheet: sheetReducer(
          sheetReducer(r.sheet, { type: 'select', field: 'quality', key: 'good', value: 'good' }),
          {
            type: 'select',
            field: 'thickness',
            key: 'r1',
            value: { method: 'drilled', valueCm: 10, where: { sector: 'N' } },
          },
        ),
      })),
    );
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(await screen.findByText('Change the lake?')).toBeInTheDocument();
    const asked = screen.getByRole('alertdialog', { name: 'Change the lake?' });
    expect(asked).toHaveTextContent(/keeps its number and loses the place/);
    fireEvent.click(within(asked).getByRole('button', { name: 'Change lake' }));
    expect(await screen.findByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
    const { fields } = getSheet()?.reports[0]?.sheet ?? {};
    expect(fields?.quality.chips).toHaveLength(1);
    expect(fields?.thickness.chips.map((c) => c.value)).toEqual([
      { method: 'drilled', valueCm: 10 },
    ]);
  });

  it('stops saying a time hasn’t come once it has, with nothing touched', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    onTestFinished(() => void vi.useRealTimers());
    const post = withEnd(withLake(openSheet()), Date.now() + 15.5 * 60_000);
    const answered = (sheet: SheetReport['sheet']) =>
      [
        { type: 'selectThicknessBand' as const, band: '3_4' as const },
        { type: 'select' as const, field: 'observedFrom' as const, key: 'on_ice', value: 'on_ice' },
        { type: 'select' as const, field: 'quality' as const, key: 'good', value: 'good' },
        {
          type: 'select' as const,
          field: 'suitability' as const,
          key: 'experienced_only',
          value: 'experienced_only',
        },
      ].reduce(sheetReducer, sheet);
    setSheet({ ...post, reports: post.reports.map((r) => ({ ...r, sheet: answered(r.sheet) })) });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText(FUTURE_REPORT_MESSAGE)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.queryByText(FUTURE_REPORT_MESSAGE)).toBeNull();
    expect(screen.queryByText('Needed')).toBeNull();
  });

  describe('Remove track, on a report with a file’s track', () => {
    const withFile = (post: PostSheet) =>
      seedFromFile(
        post,
        post.reports[0]?.id as string,
        'a1',
        { startTime: Date.now() - 7_200_000, endTime: Date.now() - 3_600_000 },
        { waterBodyId: 'b1', name: 'Mascoma Lake' },
      );
    const ask = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove track' }));
      return screen.getByRole('alertdialog', { name: 'Remove this track?' });
    };

    it('asks, and then the lake they picked can be changed, with their answers on it', async () => {
      setSheet(withFile(withLake(openSheet())));
      render(<Connected />);
      expect(screen.getByText(LAKE_IS_FILE_TRACKS)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Change lake' })).toBeNull();
      fireEvent.click(within(ask()).getByRole('button', { name: 'Keep it' }));
      expect(getSheet()?.reports[0]?.activityId).toBe('a1');
      fireEvent.click(within(ask()).getByRole('button', { name: 'Remove track' }));
      await waitFor(() => expect(getSheet()?.reports[0]?.activityId).toBeUndefined());
      expect(getSheet()?.reports[0]?.sheet.waterBodyId).toBe('b1');
      expect(screen.queryByText(LAKE_IS_FILE_TRACKS)).toBeNull();
      expect(screen.getByRole('button', { name: 'Change lake' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove track' })).toBeNull();
    });

    it('goes back to Which lake? when the track picked the lake, and says what stays on its map', async () => {
      h.phone = true;
      const post = withFile(openPostSheet('page', {}, Date.now(), () => crypto.randomUUID()));
      setSheet({
        ...post,
        reports: post.reports.map((r) => ({
          ...r,
          sheet: { ...r.sheet, scalars: { ...r.sheet.scalars, hazardIds: ['h1'], notes: 'Cold' } },
        })),
      });
      render(<Connected />);
      const asked = ask();
      expect(asked).toHaveTextContent(
        /It also picked Mascoma Lake, so you’ll choose the lake again/,
      );
      expect(asked).toHaveTextContent(/already put on the map at Mascoma Lake stays there/);
      fireEvent.click(within(asked).getByRole('button', { name: 'Remove track' }));
      expect(await screen.findByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
      expect(getSheet()?.reports[0]?.sheet.scalars.notes).toBe('Cold');
      await waitFor(() =>
        expect(document.activeElement).toHaveAttribute('data-attr', 'which-lake-search'),
      );
    });

    it('lets go of a place waiting for a number, so it can’t land on the next lake', async () => {
      setSheet(withFile(openPostSheet('page', {}, Date.now(), () => crypto.randomUUID())));
      render(<Connected />);
      const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
      const type = (value: string) =>
        fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
      press('+ A measurement');
      press('Choose on the lake');
      press('North end');
      // The card's own, or the map's: either ends it.
      fireEvent.click(screen.getAllByRole('button', { name: 'Done' })[0] as HTMLElement);
      type('4 or so');
      expect(Object.values(getSheet()?.reports[0]?.sheet.typedThickness ?? {})).toEqual([
        expect.objectContaining({ value: '4 or so', where: { sector: 'N' } }),
      ]);
      fireEvent.click(within(ask()).getByRole('button', { name: 'Remove track' }));
      await waitFor(() => expect(getSheet()?.reports[0]?.sheet.waterBodyId).toBeUndefined());
      act(() => updateSheet((p) => withLake(p)));
      // Their words are still in the box, and the place isn't.
      expect(screen.getByLabelText('Thickness in inches')).toHaveValue('4 or so');
      type('4');
      const [reading] = getSheet()?.reports[0]?.sheet.fields.thickness.chips ?? [];
      expect(reading?.value.valueCm).toBeCloseTo(10.16);
      expect(reading?.value.where).toBeUndefined();
    });

    it('isn’t offered for a skate from a watch', () => {
      setSheet(onTracksLake());
      render(<Connected />);
      expect(screen.queryByRole('button', { name: 'Remove track' })).toBeNull();
    });
  });

  it('the only report keeps the lake its track is on; one of several can still be taken off', async () => {
    const one = onTracksLake();
    setSheet(one);
    render(<Connected />);
    expect(screen.getByText(LAKE_IS_TRACKS)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change lake' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove Mascoma/ })).toBeNull();
    const first = one.reports[0] as PostSheet['reports'][number];
    const { trackBodyId: _, activityId: __, ...picked } = first;
    act(() =>
      setSheet({
        ...one,
        reports: [
          first,
          {
            ...picked,
            id: 'second',
            bodyName: 'Crystal Lake',
            sheet: { ...picked.sheet, waterBodyId: 'b2' },
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mascoma Lake from the report' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Remove Mascoma Lake?' });
    expect(asked).toHaveTextContent('Its GPS track leaves this post too.');
    fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(getSheet()?.reports.map((r) => r.id)).toEqual(['second']));
  });
});

describe('taking one of several lakes off by its key', () => {
  const three = () => {
    const one = withLake(openSheet());
    const [first] = one.reports as [SheetReport];
    const named = (id: string, bodyName: string) => ({ ...first, id, bodyName });
    return {
      ...one,
      reports: [named('a', 'Mascoma Lake'), named('b', 'Crystal Lake'), named('c', 'Goose Pond')],
    };
  };
  const open = () => screen.getByRole('tab', { selected: true });

  it('asks as the × does, and goes on to the lake that’s open after', async () => {
    setSheet(three());
    render(<Connected />);
    act(() => open().focus());
    fireEvent.keyDown(open(), { key: 'a' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.keyDown(open(), { key: 'Delete' });
    const asked = await screen.findByRole('alertdialog', { name: 'Remove Mascoma Lake?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(getSheet()?.reports.map((r) => r.id)).toEqual(['b', 'c']));
    await waitFor(() => expect(open()).toHaveFocus());
  });

  it.each([
    ['one in the middle', 'Crystal Lake', 'Goose Pond'],
    ['the last', 'Goose Pond', 'Crystal Lake'],
    ['the first', 'Mascoma Lake', 'Crystal Lake'],
  ])('opens the lake beside %s once it’s gone', async (_, lake, then) => {
    setSheet(three());
    render(<Connected />);
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(lake) }));
    await waitFor(() => expect(open()).toHaveTextContent(lake));
    fireEvent.keyDown(open(), { key: 'Delete' });
    const asked = await screen.findByRole('alertdialog', { name: `Remove ${lake}?` });
    fireEvent.click(within(asked).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(getSheet()?.reports).toHaveLength(2));
    expect(open()).toHaveTextContent(then);
    await waitFor(() => expect(open()).toHaveFocus());
  });

  it('starts on the button that keeps it, so Delete and then Enter takes nothing away', async () => {
    setSheet(three());
    render(<Connected />);
    act(() => open().focus());
    await userEvent.keyboard('{Delete}');
    const asked = await screen.findByRole('alertdialog', { name: 'Remove Mascoma Lake?' });
    await waitFor(() =>
      expect(within(asked).getByRole('button', { name: 'Keep it' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(getSheet()?.reports.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('kept, is back on its own tab', async () => {
    setSheet(three());
    render(<Connected />);
    act(() => open().focus());
    fireEvent.keyDown(open(), { key: 'Backspace' });
    const asked = await screen.findByRole('alertdialog', { name: 'Remove Mascoma Lake?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(open()).toHaveFocus());
    expect(open()).toHaveTextContent('Mascoma Lake');
    expect(getSheet()?.reports).toHaveLength(3);
  });

  it('does nothing on the only lake, whose × is a stop of its own', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.keyDown(open(), { key: 'Delete' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change lake' })).not.toHaveAttribute('tabindex');
  });
});

describe('the restore’s notices and the edit (5.28–5.30)', () => {
  it('reads as an edit, with Save changes', () => {
    setSheet({ ...withLake(openSheet()), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    expect(screen.getByText('Editing a post')).toBeInTheDocument();
    expect(screen.getByText('Editing the published report')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Remove Mascoma Lake from the report/ }),
    ).not.toBeInTheDocument();
  });

  it('has nothing to save until something is changed', () => {
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    const save = () => screen.getByRole('button', { name: 'Save changes' });
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    expect(save()).toBeEnabled();
  });

  it('is never held to the three at the top: one posted without them can still be changed (D783)', async () => {
    h.save.mockResolvedValue('r1');
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    expect(screen.queryByText('Needed to post')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('r1'));
  });

  it('has nothing to save, or to ask about, once a change is taken back', () => {
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    const save = () => screen.getByRole('button', { name: 'Save changes' });
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    expect(save()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(exits.onDiscard).toHaveBeenCalled();
  });

  it('still has a change to save when it’s taken back after a save that failed: it may have landed', async () => {
    h.save.mockRejectedValue(new Error('No answer.'));
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/No answer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
    expect(getSheet()?.dirty).toBe(true);
  });

  it('left part way, asks about the changes and says the report stays', async () => {
    setSheet({ ...withLake(openSheet()), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    const asked = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    expect(asked).toHaveTextContent('Your changes will be gone. The report stays as it was.');
    fireEvent.click(within(asked).getByRole('button', { name: 'Leave without saving' }));
    expect(exits.onDiscard).toHaveBeenCalled();
  });

  it('left part way with a hazard added or taken back, says that one stays', async () => {
    const post = withLake(openSheet());
    setSheet({
      ...post,
      dirty: true,
      mode: { kind: 'edit', reportId: 'r1' },
      reports: post.reports.map((r) => ({ ...r, hazardsChanged: true as const })),
    });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    const asked = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    expect(asked).toHaveTextContent('Your unsaved changes to the report will be gone.');
    expect(asked).toHaveTextContent('The hazards you added or took back stay that way.');
    expect(asked).not.toHaveTextContent('stays as it was');
  });

  it('saves an edit and hands over the report', async () => {
    h.save.mockResolvedValue('r1');
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('r1'));
    expect(h.capture).toHaveBeenCalledWith('report_updated');
  });

  describe('saved with no signal', () => {
    let land: (reportId: string) => void;
    let fail: (error: Error) => void;
    const save = () => {
      h.status = 'offline';
      h.save.mockImplementation(
        () =>
          new Promise((done, no) => {
            land = done;
            fail = no;
          }),
      );
      setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
      const view = render(<Connected />);
      fireEvent.click(screen.getByRole('button', { name: 'Good' }));
      fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      return view;
    };

    it.each([false, true])('says what it’s waiting for, on a phone: %s', async (phone) => {
      h.phone = phone;
      save();
      expect(await screen.findByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      // So a reload and *Sign out* ask first.
      expect(anythingSending()).toBe(true);
      await act(async () => land('r1'));
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      expect(anythingSending()).toBe(false);
      expect(exits.onDone).toHaveBeenCalledExactlyOnceWith('r1');
    });

    it('closing it says that Gli still tries to send the changes, not that they’re gone', async () => {
      save();
      const foot = document.querySelector<HTMLElement>('[data-slot="sheet-foot"]');
      fireEvent.click(within(foot as HTMLElement).getByRole('button', { name: 'Close' }));
      const asked = await screen.findByRole('alertdialog', { name: 'Close before it’s saved?' });
      expect(asked).toHaveTextContent(
        'Your changes haven’t been saved yet. You can close this and Gli will still try to send them, as long as you keep it open. We’ll tell you how it went. If you reload or close the tab, they’re lost.',
      );
      fireEvent.click(within(asked).getByRole('button', { name: 'Close' }));
      expect(exits.onDiscard).toHaveBeenCalledOnce();
      // Its photos go with the form: the save had them already.
      expect(h.save.mock.calls[0]?.[4]).toEqual(['taken at the press']);
      await act(async () => land('r1'));
    });

    it('drawn again after a crash, still waits for that save, and can’t send a second', async () => {
      save().unmount();
      render(<Connected />);
      expect(await screen.findByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /^Saving/ }));
      expect(h.save).toHaveBeenCalledOnce();
      await act(async () => land('r1'));
      expect(exits.onDone).toHaveBeenCalledExactlyOnceWith('r1');
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
    });

    it('drawn again after a crash, a save that didn’t go through is said, and can be tried again', async () => {
      save().unmount();
      render(<Connected />);
      await act(async () => fail(new Error('Not now.')));
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: EDIT_CLOSED_WORDS.notSaved,
        description: 'Not now.',
        tone: 'bad',
        timeout: 0,
      });
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    });

    it('closed, says it when they’re saved, and leaves alone what’s been opened since', async () => {
      save().unmount();
      const next = withLake(openSheet());
      setSheet(next);
      await act(async () => land('r1'));
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: EDIT_CLOSED_WORDS.saved });
      expect(exits.onDone).not.toHaveBeenCalled();
      expect(getSheet()).toEqual(next);
    });

    it('closed, says so if they weren’t, until it’s dismissed', async () => {
      save().unmount();
      const next = withLake(openSheet());
      setSheet(next);
      await act(async () => fail(new Error('Not yours.')));
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: EDIT_CLOSED_WORDS.notSaved,
        description: 'Not yours.',
        tone: 'bad',
        timeout: 0,
      });
      expect(getSheet()).toEqual(next);
    });
  });
});

describe('the rest of the paths', () => {
  const failed = (post: PostSheet): PostDraft => ({
    kind: 'post',
    id: post.draftId,
    idempotencyKey: post.idempotencyKey,
    status: 'pending',
    reports: [],
    createdAt: 1,
    updatedAt: 1,
  });

  it('a send the server refuses says why; pressing again counts as a retry', async () => {
    const post = withEnd(withLake(openSheet()));
    h.post.mockResolvedValue({
      kind: 'refused',
      message: 'The server said no.',
      draft: failed(post),
    });
    setSheet(post);
    setSheetAttempt(failed(post));
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server said no.');
    expect(h.capture).toHaveBeenCalledWith('report_post_retried', { offline: false });
    // Said until they change something, which opening a question to look isn't.
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Experienced only/ }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['nothing more is typed', null, true],
    ['a thickness it can’t read is typed', ['Thickness in inches', '3 or so'], false],
    ['a poke count it can’t read is typed', ['Pokes to go through', 'a few'], false],
  ] as const)('a failed Post, when the connection is back and %s', async (_, typed, goes) => {
    const post = withEnd(withLake(openSheet()));
    h.post.mockResolvedValueOnce({
      kind: 'refused',
      message: 'No connection.',
      draft: failed(post),
    });
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
    setSheet(post);
    const view = render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /^Thickness/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ A measurement' }));
    if (typed?.[0] === 'Pokes to go through')
      fireEvent.click(screen.getByRole('button', { name: 'Pokes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection.');
    expect(getSheetResend()).toBe('waiting');
    h.status = 'offline';
    view.rerender(<Connected />);
    if (typed !== null)
      fireEvent.change(screen.getByLabelText(typed[0]), { target: { value: typed[1] } });
    expect(getSheetResend()).toBe(goes ? 'waiting' : 'none');
    h.status = 'online';
    view.rerender(<Connected />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(h.post).toHaveBeenCalledTimes(goes ? 2 : 1);
  });

  it('a limit holding the Post is a toast in its own words; no line on the sheet (B07-2)', async () => {
    const post = withEnd(withLake(openSheet()));
    const refusal = limitRefusal('report', Date.now() + 3_600_000, Date.now());
    h.post.mockResolvedValue({
      kind: 'refused',
      message: refusal.message,
      draft: failed(post),
      refusal,
    });
    setSheet(post);
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith({
        title: refusal.message,
        tone: 'bad',
        id: 'limit:report',
      }),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(exits.onDone).not.toHaveBeenCalled();
  });

  it('a watch maker’s posting switch is a toast in its own words, never a line on the sheet', async () => {
    const post = withEnd(withLake(openSheet()));
    const closed = WATCH_WORDS.postingClosed('Garmin');
    h.post.mockResolvedValue({
      kind: 'refused',
      message: `Mascoma Lake: ${closed}`,
      draft: failed(post),
    });
    setSheet(post);
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(toasts.toast).toHaveBeenCalledWith({ title: closed, tone: 'warn' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(exits.onDone).not.toHaveBeenCalled();
  });

  it('a day its hazards can’t have is a toast, on a post or an edit, never a line on the sheet', async () => {
    const post = withEnd(withLake(openSheet()));
    h.post.mockResolvedValue({
      kind: 'refused',
      message: `Mascoma Lake: ${CROSSING_PAST_MESSAGE}`,
      draft: failed(post),
    });
    h.save.mockRejectedValue(new Error(STALE_HAZARD_MESSAGE));
    for (const [mode, name, words] of [
      [{ kind: 'create' }, 'Post', CROSSING_PAST_MESSAGE],
      [{ kind: 'edit', reportId: 'r1' }, 'Save changes', STALE_HAZARD_MESSAGE],
    ] as const) {
      setSheet({ ...post, mode });
      const { unmount } = render(<Connected />);
      answerTheTop();
      fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(toasts.toast).toHaveBeenCalledWith({ title: words, tone: 'bad' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      unmount();
    }
    expect(exits.onDone).not.toHaveBeenCalled();
  });

  it('a Post that went with photos left off says so in a toast (B07-2)', async () => {
    const post = withEnd(withLake(openSheet()));
    h.post.mockResolvedValue({
      kind: 'posted',
      postId: 'p1',
      reportId: 'rep-2',
      notice: 'Your post is up. One photo didn’t go with it.',
    });
    setSheet(post);
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith({
        title: 'Your post is up. One photo didn’t go with it.',
      }),
    );
  });

  it('resends on the way back online, and counts it', async () => {
    h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-2' });
    h.status = 'offline';
    // A Post that went out whole: its end time chosen, so nothing on the sheet moves when it mounts.
    const base = withLake(openSheet());
    const post = {
      ...base,
      reports: base.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms: Date.now() - 60_000, precision: 'minute' },
        }),
      })),
    };
    setSheet(post);
    setSheetAttempt(failed(post));
    const { rerender } = render(<Connected />);
    h.status = 'online';
    rerender(<Connected />);
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-2'));
    expect(h.capture).toHaveBeenCalledWith('report_post_retried', { offline: true });
  });

  it('an edit the server refuses keeps the sheet and says why', async () => {
    h.save.mockRejectedValue(new Error('Not yours.'));
    setSheet({ ...withEnd(withLake(openSheet())), mode: { kind: 'edit', reportId: 'r1' } });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Good' }));
    fireEvent.click(screen.getByRole('button', { name: 'Glass' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not yours.');
    expect(exits.onDone).not.toHaveBeenCalled();
  });

  it('takes photos from the Which lake? card, and counts them', async () => {
    setSheet(blank());
    render(<Connected />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Photos from the day'), {
        target: {
          files: [
            new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
            new File(['y'], 'n.txt', { type: 'text/plain' }),
          ],
        },
      });
    });
    await waitFor(() =>
      expect(h.capture).toHaveBeenCalledWith('report_photos_added', { source: 'device', count: 1 }),
    );
    // A photo nobody has placed waits on the Post: its tile says so.
    expect(document.querySelector('[data-unassigned]')).not.toBeNull();
  });

  describe('a hazard begun on one of its lakes and never posted', () => {
    const begun = (over: Partial<HazardDraft> = {}): HazardDraft => ({
      ...EMPTY_HAZARD_DRAFT,
      draftId: 'd1',
      waterBodyId: 'b1',
      hazardType: 'pressure_ridge',
      note: 'Runs from the point',
      ...over,
    });
    const stacked = vi.fn((p: { waterBodyId: string; reportId: string; onClose: () => void }) => (
      <button type="button" onClick={p.onClose}>{`Hazard form on ${p.waterBodyId}`}</button>
    ));
    const asked = () => screen.queryByRole('alertdialog', { name: 'Your hazard isn’t posted yet' });
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    /** A post that would go out, on a lake with a half-told hazard. */
    function ready(post = withEnd(withLake(openSheet()))) {
      h.post.mockResolvedValue({ kind: 'posted', postId: 'p1', reportId: 'rep-1' });
      setSheet(post);
      render(
        <SheetSlotsProvider value={{ stackedHazard: stacked }}>
          <Connected />
        </SheetSlotsProvider>,
      );
      answerTheTop();
      fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    }
    beforeEach(() => {
      stacked.mockClear();
      useHazardDraftStore.setState({ draft: begun(), aside: {} });
    });
    afterEach(() => useHazardDraftStore.setState({ draft: null, aside: {} }));

    it('asks at Post, and posts without it when told to, the hazard kept', async () => {
      ready();
      press('Post');
      expect(asked()).toHaveTextContent(/Pressure ridge on Mascoma Lake: you started it/);
      expect(h.post).not.toHaveBeenCalled();
      press('Post without it');
      await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
      expect(h.post).toHaveBeenCalledTimes(1);
      expect(useHazardDraftStore.getState().draft?.draftId).toBe('d1');
    });

    it('goes back into it, and asks again while it’s still not posted', () => {
      ready();
      press('Post');
      press('Finish the hazard');
      expect(asked()).toBeNull();
      expect(stacked.mock.lastCall?.[0]).toMatchObject({
        waterBodyId: 'b1',
        reportId: getSheet()?.reports[0]?.id,
      });
      expect(h.capture).toHaveBeenCalledWith('hazard_flow_started', { entry: 'report_sheet' });
      press('Hazard form on b1');
      expect(screen.queryByRole('button', { name: 'Hazard form on b1' })).toBeNull();
      press('Post');
      expect(asked()).not.toBeNull();
      expect(h.post).not.toHaveBeenCalled();
    });

    it('Escape goes back to the report, with nothing sent or opened', () => {
      ready();
      press('Post');
      fireEvent.keyDown(asked() as HTMLElement, { key: 'Escape' });
      expect(asked()).toBeNull();
      expect(stacked).not.toHaveBeenCalled();
      expect(h.post).not.toHaveBeenCalled();
    });

    it('asks nothing once the hazard has gone, or about another lake’s', async () => {
      useHazardDraftStore.setState({ draft: begun({ waterBodyId: 'elsewhere' }) });
      ready();
      press('Post');
      expect(asked()).toBeNull();
      await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    });
  });

  it('brings the open lake’s tab back into the row when the phone is turned', () => {
    h.phone = true;
    const post = withLake(openSheet());
    const first = post.reports[0] as PostSheet['reports'][number];
    setSheet({
      ...post,
      reports: [first, { ...first, id: 'second', bodyName: 'Crystal Lake' }],
    });
    const into = vi.fn(function (this: Element) {
      return this.getAttribute('data-report');
    });
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    onTestFinished(() => {
      if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had);
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });
    Element.prototype.scrollIntoView = into;
    const { unmount } = render(<Connected />);
    fireEvent.click(screen.getAllByRole('tab')[1] as HTMLElement);
    into.mockClear();
    fireEvent(window, new Event('resize'));
    expect(into).toHaveReturnedWith('second');
    unmount();
    into.mockClear();
    fireEvent(window, new Event('resize'));
    expect(into).not.toHaveBeenCalled();
  });

  it('switches between the lakes of a Post by their tabs', () => {
    const post = withLake(openSheet());
    const first = post.reports[0] as PostSheet['reports'][number];
    setSheet({
      ...post,
      reports: [first, { ...first, id: 'second', bodyName: 'Crystal Lake' }],
    });
    render(<Connected />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    fireEvent.click(tabs[1] as HTMLElement);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  });

  describe('placing a photo from another tab', () => {
    /** Two lakes, or a lake and a tab still to be told which: the photo is on the second. */
    async function photoOnCrystal(firstHasLake = true): Promise<string> {
      const one = firstHasLake ? withLake(openSheet()) : blank();
      setSheet(one);
      const first = one.reports[0] as PostSheet['reports'][number];
      // With no location of its own: one that has one is never asked about (D746).
      const { coord: _coord, ...photo } = await pickPhoto(
        { pool: true },
        { takenAtMs: Date.now() - 3_600_000, fileCoord: null },
      );
      const second = {
        ...first,
        id: 'second',
        idempotencyKey: 'k2',
        bodyName: 'Crystal Lake',
        sheet: { ...first.sheet, waterBodyId: 'b2' },
        photos: [photo],
      };
      setSheet({ ...one, photos: [], reports: [first, second] });
      return photo.id;
    }
    const renderWithMenus = () =>
      render(
        <SheetSlotsProvider value={{ photoTileMenu: (p) => <PhotoTileMenu {...p} /> }}>
          <Connected />
        </SheetSlotsProvider>,
      );
    async function askToPlace() {
      const trigger = document.querySelector('[data-attr="photo-tile-menu"]') as HTMLElement;
      const user = userEvent.setup();
      await user.click(trigger);
      await user.click(await screen.findByRole('menuitem', { name: 'Place it on the lake' }));
    }
    const west = () => screen.getByRole('button', { name: 'Tap the map' }).parentElement;

    it('asks on the photo’s own lake, files the spot there, then goes back to the open tab', async () => {
      const id = await photoOnCrystal();
      renderWithMenus();
      fireEvent.click(screen.getAllByRole('tab')[0] as HTMLElement);
      await askToPlace();
      // The open tab stays the open tab; only the map is the photo's.
      expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
      expect(
        screen.getByText('On Crystal Lake. Click the water where you took it'),
      ).toBeInTheDocument();
      expect(west()).toHaveAttribute('data-west', '-72.6');
      fireEvent.click(screen.getByRole('button', { name: 'Tap the map' }));
      const filed = getSheet()?.reports.find((r) => r.id === 'second')?.photos[0];
      expect([filed?.id, filed?.placeOnMap, filed?.coord]).toEqual([
        id,
        true,
        { lat: 43.65, lng: -72.15 },
      ]);
      expect(screen.getByRole('region', { name: /^Mascoma Lake, with/ })).toHaveAttribute(
        'data-west',
        '-72.2',
      );
    });

    it('has a map to ask on when the open tab has no lake yet, and Done gives the tab back', async () => {
      await photoOnCrystal(false);
      renderWithMenus();
      expect(screen.queryByRole('region', { name: /with your put-in/ })).toBeNull();
      await askToPlace();
      expect(west()).toHaveAttribute('data-west', '-72.6');
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('region', { name: /with your put-in/ })).toBeNull();
    });

    it('follows the photo when it changes reports with the question open', async () => {
      const id = await photoOnCrystal();
      renderWithMenus();
      fireEvent.click(screen.getAllByRole('tab')[0] as HTMLElement);
      await askToPlace();
      const first = getSheet()?.reports[0]?.id as string;
      act(() => updateSheet((p) => movePhotoToReport(p, id, first, [])));
      expect(west()).toHaveAttribute('data-west', '-72.2');
      expect(screen.getByText('Click the water where you took it')).toBeInTheDocument();
    });

    it('on a phone opens that lake over the sheet', async () => {
      h.phone = true;
      const id = await photoOnCrystal();
      renderWithMenus();
      await askToPlace();
      await screen.findByRole('dialog', { name: 'Where was this photo taken?' });
      expect(west()).toHaveAttribute('data-west', '-72.6');
      fireEvent.click(screen.getByRole('button', { name: 'Tap the map' }));
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      const filed = getSheet()?.reports.find((r) => r.id === 'second')?.photos[0];
      expect([filed?.id, filed?.coord]).toEqual([id, { lat: 43.65, lng: -72.15 }]);
    });
  });

  it('a hazard being shown on the map goes with its lake', () => {
    const bbox = { minLat: 43.64, maxLat: 43.65, minLng: -72.16, maxLng: -72.15 };
    h.hazards = [
      { id: 'hz', type: 'open_water', seen: { firstReportedAt: Date.now() - 86_400_000 }, bbox },
    ];
    h.queries.set('profiles:current', null);
    const one = withLake(openSheet());
    const first = one.reports[0] as PostSheet['reports'][number];
    const second = {
      ...first,
      id: 'second',
      idempotencyKey: 'k2',
      bodyName: 'Crystal Lake',
      sheet: { ...first.sheet, waterBodyId: 'b2' },
    };
    setSheet({ ...one, reports: [first, second] });
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Hazards' }));
    fireEvent.click(screen.getByRole('button', { name: /^See on map/ }));
    expect(screen.getByText('Where it was reported')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('tab')[1] as HTMLElement);
    expect(screen.queryByText('Where it was reported')).toBeNull();
    // Nor is it back with the lake: they've gone on to something else.
    fireEvent.click(screen.getAllByRole('tab')[0] as HTMLElement);
    expect(screen.queryByText('Where it was reported')).toBeNull();
    h.hazards = [];
  });

  it('keeps a lake when the author thinks better of removing it', async () => {
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByText('Change the lake?')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
  });

  it('a lake’s Remove gives way to the host’s leave question, as if kept', async () => {
    setSheet(withEnd(withLake(openSheet())));
    const { rerender } = render(<Connected />);
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(await screen.findByText('Change the lake?')).toBeInTheDocument();
    rerender(<Connected leaveAsked />);
    await waitFor(() => expect(screen.queryByText('Change the lake?')).not.toBeInTheDocument());
    // Answered Keep writing: the lake is still there, and its Remove asks afresh.
    rerender(<Connected />);
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(await screen.findByText('Change the lake?')).toBeInTheDocument();
  });

  it('says what a restore could not keep, and lets the author dismiss it', () => {
    h.lost = 2;
    h.notKept = true;
    setSheet(withLake(openSheet()));
    const { rerender } = render(<Connected />);
    expect(screen.getByText(/2 photos couldn't be kept/)).toBeInTheDocument();
    expect(screen.getByText(/won't keep these photos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    rerender(<Connected />);
    expect(screen.queryByText(/couldn't be kept/)).not.toBeInTheDocument();
  });

  describe('adding a track, wherever the sheet is', () => {
    const slots = {
      gpxImport: (p: { reportId: string; variant?: string }) => (
        <button type="button" data-variant={p.variant ?? 'drop'}>
          GPX for {p.reportId}
        </button>
      ),
    };
    const gpxFor = (id: string) => screen.queryByRole('button', { name: `GPX for ${id}` });

    beforeEach(() => {
      h.flag = true;
    });

    it('before the lake, on its card; after the lake, on the instrument', () => {
      setSheet(blank());
      render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      const id = getSheet()?.reports[0]?.id as string;
      expect(gpxFor(id)).toHaveAttribute('data-variant', 'drop');
      act(() => setSheet(withLake(getSheet() as PostSheet)));
      expect(gpxFor(id)).toHaveAttribute('data-variant', 'link');
    });

    it('on a second report, after a failed send, and after a reload', async () => {
      const one = withLake(openSheet());
      const first = one.reports[0] as PostSheet['reports'][number];
      setSheet({ ...one, reports: [first, { ...first, id: 'second', idempotencyKey: 'k2' }] });
      setSheetAttempt({
        kind: 'post',
        id: one.draftId,
        idempotencyKey: one.idempotencyKey,
        status: 'pending',
        reports: [],
        createdAt: 1,
        updatedAt: 1,
      });
      const { unmount } = render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      expect(gpxFor(first.id)).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('tab')[1] as HTMLElement);
      expect(gpxFor('second')).toBeInTheDocument();
      unmount();
      reloadPage('user_1');
      const restored = await restoreStoredSheet(Date.now());
      act(() => setSheet(restored?.sheet ?? null, restored?.attempt ?? null));
      render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      expect(gpxFor(first.id)).toBeInTheDocument();
    });

    it('not once a track is on the report, nor with the flag off, nor on an edit', () => {
      const one = withLake(openSheet());
      const first = one.reports[0] as PostSheet['reports'][number];
      setSheet({ ...one, reports: [{ ...first, activityId: 'act_1' }] });
      const { unmount } = render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      expect(gpxFor(first.id)).not.toBeInTheDocument();
      unmount();
      setSheet({ ...one, mode: { kind: 'edit', reportId: 'r1' } });
      const edit = render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      expect(gpxFor(first.id)).not.toBeInTheDocument();
      edit.unmount();
      h.flag = false;
      setSheet(one);
      render(
        <SheetSlotsProvider value={slots}>
          <Connected />
        </SheetSlotsProvider>,
      );
      expect(gpxFor(first.id)).not.toBeInTheDocument();
    });
  });

  it('mounts Google Photos and the second half’s flows where they belong', () => {
    setSheet(blank());
    render(
      <SheetSlotsProvider
        value={{
          googlePhotos: () => <button type="button">From Google Photos</button>,
          anotherReport: () => <button type="button">Another report</button>,
          gpxImport: () => <button type="button">Choose a GPX file</button>,
        }}
      >
        <Connected />
      </SheetSlotsProvider>,
    );
    expect(screen.getAllByRole('button', { name: 'From Google Photos' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Another report' })).toBeInTheDocument();
  });
});

describe('someone went through the ice (D503)', () => {
  const wentIn = (accident: AccidentInput, post = withEnd(withLake(openSheet()))): PostSheet => ({
    ...post,
    reports: post.reports.map((r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'accident', value: accident }),
    })),
  });
  const first = () => getSheet()?.reports[0] as PostSheet['reports'][number];
  const dialog = () => screen.queryByRole('alertdialog', { name: ACCIDENT_WAIT.title });
  const post = () => fireEvent.click(screen.getByRole('button', { name: 'Post' }));
  const landed = { kind: 'posted', postId: 'p1', reportId: 'rep-1' };
  const pickSpot = async () => {
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.pickSpot }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tap the map' }));
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.spotDone }));
  };

  it('is enough to post with, once it says who', async () => {
    h.post.mockResolvedValue(landed);
    setSheet(wentIn({ who: [] }));
    render(<Connected />);
    post();
    expect(await screen.findByRole('alert')).toHaveTextContent(/who went through the ice/);
    expect(screen.getByRole('button', { name: 'Me' })).toHaveFocus();
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Me' }));
    post();
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(dialog()).toBeNull();
  });

  it('half told and left by Back, is all there when the report opens again, a reload between', async () => {
    h.phone = true;
    setSheet(withLake(openSheet()));
    const { unmount } = render(<Connected />);
    const words = (name: string) => screen.getByRole('textbox', { name });
    fireEvent.click(
      screen.getByRole('button', { name: `${ACCIDENT_WEB_WORDS.add}: ${ACCIDENT_WEB_WORDS.row}` }),
    );
    // Before anything that is needed: words nobody has finished are the ones to lose.
    fireEvent.change(words(ACCIDENT_QUESTIONS.whyNote), { target: { value: 'thin by the inl' } });
    fireEvent.change(words(ACCIDENT_QUESTIONS.rescue), { target: { value: 'the dive te' } });
    // Back over its map closes the map alone.
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.pickSpot }));
    await screen.findByRole('button', { name: 'Tap the map' });
    act(() => void closeTopSheetLayer());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tap the map' })).toBeNull());
    expect(words(ACCIDENT_QUESTIONS.whyNote)).toHaveValue('thin by the inl');
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_OUTCOME_LABELS.serious }));

    // Back again leaves the report; the page is loaded afresh before it is opened again.
    unmount();
    reloadPage('user_1');
    const restored = await restoreStoredSheet(Date.now());
    act(() => setSheet(restored?.sheet ?? null, restored?.attempt ?? null));
    render(<Connected />);
    expect(words(ACCIDENT_QUESTIONS.whyNote)).toHaveValue('thin by the inl');
    expect(words(ACCIDENT_QUESTIONS.rescue)).toHaveValue('the dive te');
    expect(first().sheet.scalars.accident).toMatchObject({ who: [], outcome: 'serious' });
  });

  it('is asked in the form alone: Quick start has no row of its own, with the section on or off', () => {
    const addName = `${ACCIDENT_WEB_WORDS.add}: ${ACCIDENT_WEB_WORDS.row}`;
    for (const start of [blank(), wentIn({ who: [] }, blank())]) {
      setSheet(start);
      const { unmount } = render(<Connected />);
      const pane = screen.getByRole('region', { name: 'Quick start' });
      expect(within(pane).queryByText(ACCIDENT_WEB_WORDS.row)).toBeNull();
      expect(within(pane).queryByText(ACCIDENT_QUESTIONS.emergency)).toBeNull();
      // Out of reach with the rest of the form until there's a lake.
      expect(screen.queryByRole('button', { name: addName })).toBeNull();
      unmount();
    }
    setSheet(withLake(openSheet()));
    render(<Connected />);
    expect(screen.getAllByRole('button', { name: addName })).toHaveLength(1);
  });

  it('for the hardest answer asks once at Post, and Post it now posts', async () => {
    h.post.mockResolvedValueOnce({
      kind: 'refused',
      message: 'The server said no.',
      draft: { kind: 'post', id: 'd', idempotencyKey: 'k', status: 'pending', reports: [] },
    });
    setSheet(wentIn({ who: ['companion'], outcome: 'serious' }));
    render(<Connected />);
    post();
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    expect(h.post).not.toHaveBeenCalled();
    // Keep writing puts it down, and the next Post asks again.
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.keepWriting }));
    await waitFor(() => expect(dialog()).toBeNull());
    post();
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WAIT.post }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    // Answered: a send that didn't land isn't asked about again.
    h.post.mockResolvedValue(landed);
    fireEvent.click(await screen.findByRole('button', { name: /Try again|Post/ }));
    await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('rep-1'));
    expect(dialog()).toBeNull();
    // Nothing recorded says how anyone is.
    expect(JSON.stringify(h.capture.mock.calls)).not.toMatch(/serious|hurt|okay/);
  });

  it('Save it for later leaves the draft as it is and hands the closing to the host', async () => {
    setSheet(wentIn({ who: ['companion'], outcome: 'serious' }));
    render(<Connected />);
    post();
    fireEvent.click(await screen.findByRole('button', { name: ACCIDENT_WAIT.save }));
    expect(exits.onSaveForLater).toHaveBeenCalledTimes(1);
    expect(h.post).not.toHaveBeenCalled();
    expect(first().sheet.scalars.accident).toMatchObject({ outcome: 'serious' });
  });

  it('the spot can go up from the question, and the report then carries that pin', async () => {
    h.pin.mockResolvedValue('h-1');
    setSheet(wentIn({ who: ['companion'], outcome: 'serious' }));
    render(<Connected />);
    post();
    const asked = await screen.findByRole('alertdialog', { name: ACCIDENT_WAIT.title });
    fireEvent.click(within(asked).getByRole('button', { name: ACCIDENT_WEB_WORDS.pickSpot }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tap the map' }));
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.spotDone }));
    // Back to the question, with the spot on it.
    const again = await screen.findByRole('alertdialog', { name: ACCIDENT_WAIT.title });
    await act(async () => {
      fireEvent.click(within(again).getByRole('button', { name: ACCIDENT_QUESTIONS.pinNow }));
    });
    expect(within(again).getByRole('status')).toHaveTextContent(ACCIDENT_QUESTIONS.pinned);
    expect(h.pin).toHaveBeenCalledTimes(1);
    expect(spotOf(first())).toMatchObject({ hazardId: 'h-1' });
    expect(JSON.stringify(h.pin.mock.calls[0]?.[1])).not.toMatch(/serious/);
  });

  it('a spot that didn’t reach the map stays picked, and says so in a toast', async () => {
    h.pin
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ConvexError('You can’t post hazards right now.'));
    setSheet(wentIn({ who: ['me'], outcome: 'serious' }));
    render(<Connected />);
    await pickSpot();
    const send = async () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: ACCIDENT_QUESTIONS.pinNow }));
      });
    await send();
    expect(toasts.toast).toHaveBeenLastCalledWith({
      title: ACCIDENT_WEB_WORDS.pinFailed,
      tone: 'bad',
    });
    await send();
    expect(toasts.toast).toHaveBeenLastCalledWith({
      title: 'You can’t post hazards right now.',
      tone: 'bad',
    });
    expect(spotOf(first())).toMatchObject({ coord: { lat: 43.65, lng: -72.15 } });
    expect(spotOf(first())?.hazardId).toBeUndefined();
  });

  it('a spot that got there with its answer lost is found, and isn’t offered to move', async () => {
    const start = wentIn({ who: ['me'] });
    const [r, ...rest] = start.reports;
    const sent = withSpot(r as PostSheet['reports'][number], {
      coord: { lat: 43.65, lng: -72.15 },
      key: 'k-lost',
    });
    setSheet({ ...start, reports: [sent, ...rest] });
    const { rerender } = render(<Connected />);
    const move = () => screen.queryByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot });
    // Until the server has said, it can't be moved: the same key would answer with where it was.
    expect(move()).toBeDisabled();
    h.queries.set('hazards:filedUnder', []);
    rerender(<Connected />);
    expect(move()).toBeEnabled();
    h.queries.set('hazards:filedUnder', [{ idempotencyKey: 'k-lost', hazardId: 'h-9' }]);
    rerender(<Connected />);
    expect(await screen.findByText(ACCIDENT_QUESTIONS.pinned)).toBeInTheDocument();
    expect(move()).toBeNull();
    expect(spotOf(first())).toMatchObject({ hazardId: 'h-9' });
  });

  it('leaving after the spot went up asks, since the pin stays', async () => {
    h.pin.mockResolvedValue('h-1');
    setSheet(wentIn({ who: ['me'], outcome: 'serious' }));
    render(<Connected />);
    await pickSpot();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ACCIDENT_QUESTIONS.pinNow }));
    });
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/map/);
    expect(exits.onDiscard).not.toHaveBeenCalled();
  });

  describe('on a report already posted', () => {
    const edit = (accident: AccidentInput) => ({
      ...wentIn(accident),
      mode: { kind: 'edit' as const, reportId: 'r1' },
    });
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    it('puts a spot added now on the map, and gives the report that pin', async () => {
      h.save.mockResolvedValue('r1');
      h.pin.mockResolvedValue('h-2');
      setSheet(edit({ who: ['me'] }));
      render(<Connected />);
      await pickSpot();
      save();
      await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('r1'));
      expect(h.save.mock.calls[0]?.[2]).toEqual(['h-2']);
    });

    it('a spot that’s on the map can be moved from here while it’s open, and stays with its line after', async () => {
      const start = edit({ who: ['me'] });
      const [r, ...rest] = start.reports;
      const up = withSpot(r as PostSheet['reports'][number], {
        coord: { lat: 43.65, lng: -72.15 },
        key: 'k-up',
        hazardId: 'h-9',
      });
      setSheet({ ...start, reports: [up, ...rest] });
      const drawing = {
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72.15, 43.65] },
        radiusMeters: 40,
      };
      h.queries.set('hazardReshape:offer', {
        open: true,
        spot: true,
        until: Date.now() + 3_600_000,
        drawing,
        basedOn: null,
        crossings: [],
      });
      const { rerender } = render(<Connected />);
      expect(screen.getByText(ACCIDENT_QUESTIONS.pinned)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeEnabled();
      h.queries.set('hazardReshape:offer', { open: false, spot: true, why: 'answered' });
      rerender(<Connected />);
      expect(screen.queryByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeNull();
      expect(screen.getByText(SPOT_CLOSED_WORDS.answered)).toBeInTheDocument();
    });

    it('a refused spot is said, and the words are saved all the same', async () => {
      h.save.mockResolvedValue('r1');
      h.pin.mockRejectedValue(new ConvexError('Not on this lake'));
      setSheet(edit({ who: ['me'] }));
      render(<Connected />);
      await pickSpot();
      save();
      await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('r1'));
      expect(h.save.mock.calls[0]?.[2]).toEqual([]);
      expect(toasts.toast).toHaveBeenCalledWith({ title: ACCIDENT_WEB_WORDS.pinLeftOff });
    });

    it('that said the hardest answer already isn’t asked about it again', async () => {
      h.save.mockResolvedValue('r1');
      setSheet(edit({ who: ['companion'], outcome: 'serious' }));
      render(<Connected />);
      fireEvent.click(screen.getByRole('button', { name: 'Good' }));
      save();
      await waitFor(() => expect(exits.onDone).toHaveBeenCalledWith('r1'));
    });

    it('that says it now is, with no draft to promise', async () => {
      setSheet(edit({ who: ['companion'] }));
      render(<Connected />);
      fireEvent.click(screen.getByRole('button', { name: ACCIDENT_OUTCOME_LABELS.serious }));
      save();
      await waitFor(() => expect(dialog()).toBeInTheDocument());
      expect(screen.queryByRole('button', { name: ACCIDENT_WAIT.save })).toBeNull();
      expect(h.save).not.toHaveBeenCalled();
    });
  });
});

describe('photos dropped on the sheet', () => {
  const file = (name: string, type: string) => new File([name], name, { type });
  const photo = file('bare.jpg', 'image/jpeg');
  const root = () => document.querySelector('[data-slot="report-sheet"]') as HTMLElement;
  const carrying = (...files: File[]) => ({ dataTransfer: { types: ['Files'], files } });
  /** On the report, or waiting to be told which: these say neither where nor when. */
  const photos = () => {
    const post = getSheet();
    return (post?.photos?.length ?? 0) + (post?.reports[0]?.photos.length ?? 0);
  };
  const said = () => toasts.toast.mock.calls.map(([t]) => t.title);
  /** jsdom's drag events don't say where to. */
  const leaveFor = (from: Element, to: Element | null) => {
    const event = createEvent.dragLeave(from);
    Object.defineProperty(event, 'relatedTarget', { value: to });
    fireEvent(from, event);
  };

  it('takes them on the map, the words and the “+” alike, and is lit while one is over it', async () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    const spots = [
      () => screen.getByRole('region', { name: /^Mascoma Lake/ }),
      () => screen.getAllByRole('textbox')[0] as HTMLElement,
      () => screen.getByRole('button', { name: 'Add photos' }),
    ];
    for (const [i, spot] of spots.entries()) {
      fireEvent.dragOver(spot(), carrying(photo));
      expect(root()).toHaveAttribute('data-dropping');
      expect(screen.getByText('Drop to add to your photos')).toBeInTheDocument();
      // Over to something else on it, it's still there; off it, it isn't.
      leaveFor(spot(), root().firstElementChild);
      expect(root()).toHaveAttribute('data-dropping');
      fireEvent.drop(spot(), carrying(photo));
      expect(root()).not.toHaveAttribute('data-dropping');
      await waitFor(() => expect(photos()).toBe(i + 1));
    }
    fireEvent.dragOver(root(), carrying(photo));
    leaveFor(root(), document.body);
    expect(root()).not.toHaveAttribute('data-dropping');
    expect(toasts.toast).not.toHaveBeenCalled();
  });

  it('says so of a file that’s no photo, and takes the ones beside it that are', async () => {
    h.flag = true;
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.drop(root(), carrying(file('notes.pdf', 'application/pdf')));
    fireEvent.drop(root(), carrying(photo, file('notes.pdf', 'application/pdf')));
    fireEvent.drop(root(), carrying(file('skate.gpx', '')));
    await waitFor(() => expect(photos()).toBe(1));
    expect(said()).toEqual([
      'That file isn’t a photo, so it wasn’t added.',
      'One of those files isn’t a photo, so it was left out.',
      'That’s a GPS track, not a photo. Drop it on “Add your GPS track” instead.',
    ]);
  });

  it('sends a track to the card on Quick start before there’s a lake', () => {
    h.flag = true;
    setSheet(openPostSheet('page', {}, Date.now(), () => crypto.randomUUID()));
    render(<Connected />);
    fireEvent.drop(root(), carrying(file('skate.gpx', '')));
    expect(said()).toEqual([
      'That’s a GPS track, not a photo. Drop it on “From your devices” instead.',
    ]);
    expect(screen.getByRole('heading', { name: 'From your devices' })).toBeInTheDocument();
    // On the photo box itself too, and the sheet under it says it only the once.
    fireEvent.drop(screen.getByText('Drop photos from the day'), carrying(file('skate.gpx', '')));
    expect(said()).toEqual(Array(2).fill(said()[0]));
  });

  it('keeps the browser on the page when a file is let go over a question, and takes nothing', () => {
    const took = vi.fn();
    // A dialog is on the page beside the sheet, and what happens on it comes up through the sheet.
    function Asked() {
      const { over, handlers } = usePhotoDrop(took);
      return (
        <div data-testid="sheet" data-over={over} {...handlers}>
          {createPortal(<p>Keep this draft?</p>, document.body)}
        </div>
      );
    }
    render(<Asked />);
    const question = screen.getByText('Keep this draft?');
    // `false`: the browser's own answer to it was called off.
    expect(fireEvent.dragOver(question, carrying(photo))).toBe(false);
    expect(screen.getByTestId('sheet')).toHaveAttribute('data-over', 'false');
    expect(fireEvent.drop(question, carrying(photo))).toBe(false);
    expect(took).not.toHaveBeenCalled();
    fireEvent.drop(screen.getByTestId('sheet'), carrying(photo));
    expect(took).toHaveBeenCalledExactlyOnceWith([photo]);
  });

  it('holds the “+” while a drop is being read', async () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.drop(root(), carrying(photo));
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled();
    await waitFor(() => expect(photos()).toBe(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add photos' })).toBeEnabled());
  });

  it('puts them on the report being edited, and doesn’t send a track to a button that isn’t there', async () => {
    h.flag = true;
    const post = withLake(openSheet());
    setSheet({ ...post, mode: { kind: 'edit', reportId: post.reports[0]?.id ?? '' } });
    render(<Connected />);
    fireEvent.drop(root(), carrying(photo));
    await waitFor(() => expect(photos()).toBe(1));
    fireEvent.drop(root(), carrying(file('a.gpx', ''), file('b.gpx', '')));
    expect(said()).toEqual(['Those files aren’t photos, so they weren’t added.']);
  });

  it('leaves alone words dragged into the story, and a picture of its own', () => {
    setSheet(withLake(openSheet()));
    render(<Connected />);
    fireEvent.dragOver(root(), { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(root()).not.toHaveAttribute('data-dropping');
    fireEvent.dragStart(root());
    fireEvent.dragOver(root(), carrying(photo));
    expect(root()).not.toHaveAttribute('data-dropping');
    fireEvent.drop(root(), carrying(photo));
    expect(photos()).toBe(0);
    fireEvent.dragEnd(root());
    fireEvent.dragOver(root(), carrying(photo));
    expect(root()).toHaveAttribute('data-dropping');
  });

  it('takes nothing while the post is on its way', async () => {
    h.post.mockReturnValue(new Promise(() => {}));
    setSheet(withEnd(withLake(openSheet())));
    render(<Connected />);
    answerTheTop();
    fireEvent.click(screen.getAllByRole('button', { name: 'Glass' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(root()).toHaveAttribute('data-posting'));
    const over = carrying(photo);
    fireEvent.dragOver(root(), over);
    expect(root()).not.toHaveAttribute('data-dropping');
    fireEvent.drop(root(), over);
    expect(photos()).toBe(0);
  });
});

describe('notPhotosWords', () => {
  it('counts what was left out, and says nothing where nothing was', () => {
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    const gpx = new File(['x'], 'a.GPX');
    const unnamed = new File(['x'], 'IMG_1');
    expect(notPhotosWords([unnamed], 'the box')).toBeNull();
    expect(notPhotosWords([unnamed, pdf, pdf], 'the box')).toBe(
      '2 of those files aren’t photos, so they were left out.',
    );
    expect(notPhotosWords([gpx, pdf], 'the box')).toBe(
      'Those files aren’t photos, so they weren’t added.',
    );
    expect(notPhotosWords([gpx, gpx], 'the box')).toBe(
      'Those are GPS tracks, not photos. Drop them on “the box” instead.',
    );
    expect(notPhotosWords([gpx], null)).toBe('That file isn’t a photo, so it wasn’t added.');
  });
});
