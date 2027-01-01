import {
  type FeedCardData,
  type FilterableReport,
  filterFitOf,
  latestFeedGroups,
  type PostCardData,
  type ThicknessReading,
  thicknessForCard,
  thinIceOf,
  type Where,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { resolvePx } from '../../kit/measure';
import { faceLoaded, must, phoneScreen } from '../../kit/storyKit';
import { CARD_PAT } from '../panels/panelFixtures';
import { pairQuads, SkaterPair } from '../storySupport';
import { LatestFrame } from './LatestFrame';
import { MapBanner } from './LatestMapView';
import { latestSections, mapBannerLine } from './latestModel';
import {
  CRYSTAL,
  GroupsHarness,
  MATCH,
  NOW,
  noop,
  PAT,
  Page,
  ReportHarness,
  WANTED,
} from './latestStoryPage';
import { RecommendedStrip } from './RecommendedStrip';
import { WantedColumn } from './WantedColumn';

/**
 * Row 4, Latest (4.1–4.18), props only: the filter column, the feed, Recommended and *Wanted near
 * you*, in the skater dark / light pair. The page wires these to Convex and the router; here the
 * filters are a story's own state, so the keyboard paths really change them.
 */
const meta = {
  title: 'Skater/Latest',
  component: LatestFrame,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof LatestFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

const quads = (root: HTMLElement) => pairQuads(root);

/** 4.1 (4.3 is the light quad): the three columns. Keyboard: the quality segment and Clear all. */
export const Default: Story = {
  args: {} as never,
  render: () => {
    const onFilters = fn();
    return (
      <SkaterPair height="82rem">
        {(mode) => <Page onFilters={mode === 'dark' ? onFilters : undefined} />}
      </SkaterPair>
    );
  },
  play: async ({ canvasElement }) => {
    const [dark] = quads(canvasElement);
    const q = within(must(dark));
    await expect(q.getByRole('heading', { name: 'Filters · 2' })).toBeVisible();
    // Only what you press is rounded: the segment is 2 px, the plates square.
    const good = q.getByRole('button', { name: 'Good or better' });
    await expect(good).toHaveAttribute('aria-pressed', 'true');
    const recommended = must(dark?.querySelector<HTMLElement>('[data-slot="recommended-card"]'));
    await expect(getComputedStyle(recommended).borderRadius).toBe('0px');
    // **Both segment rows fit the column.** At the boards' 17 rem the Quality row did not, which is
    // why `--size-latest-filters` is 18.5 rem. A segment is `whitespace-nowrap`, so flex cannot
    // shrink one below its own label — the row either fits or spills, and only a layout engine can
    // say which, so this is measured here rather than in jsdom.
    //
    // Load the segment's face before measuring, or this reads whatever is on screen mid-swap:
    // Saira is a webfont with `display=swap`, and the system stack it swaps from wants ~285 px for
    // the Quality row against Saira's 273.5 — a 12 px swing, which is the whole margin under test.
    await faceLoaded(good, 'Good or better');
    const column = must(dark?.querySelector<HTMLElement>('[data-slot="latest-filters"]'));
    const rows = [...column.querySelectorAll<HTMLElement>('[data-slot="toggle-group"]')];
    await expect(rows).toHaveLength(2);
    for (const row of rows) {
      const segments = [...row.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')];
      const last = must(segments[segments.length - 1]);
      // Sub-pixel: a fitting row's last segment ends on the row's edge, a spilling one past it.
      await expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(
        row.getBoundingClientRect().right + 0.5,
      );
    }
    // Arrow along the segment, Enter chooses.
    good.focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(q.getByRole('button', { name: 'Great' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(q.getByRole('button', { name: 'Great' })).toHaveAttribute('aria-pressed', 'true'),
    );
    // Tab reaches Clear all from the search-less column's head, and Enter clears.
    q.getByRole('button', { name: 'Clear all' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(q.getByRole('heading', { name: 'Filters' })).toBeVisible());
  },
};

/** 4.2: the weather filter on — its box, and the matched lakes among the posts. */
export const WeatherFilter: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="92rem">
      {() => <Page initial={{ weather: { thresholdF: 20, minNights: 3, noSnowSince: true } }} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [dark] = quads(canvasElement);
    const q = within(must(dark));
    const box = q.getByRole('group', { name: 'Weather' });
    await expect(within(box).getByText(/never the ice/)).toBeVisible();
    const match = q.getByRole('link', { name: /^Weather match: Smith Pond/ });
    await expect(getComputedStyle(match).borderRadius).toBe('0px');
    await expect(q.getByText(/Showing the 1 most recently matched lakes/)).toBeVisible();
  },
};

export const ReportOpen: Story = {
  args: {} as never,
  render: () => <SkaterPair height="60rem">{() => <ReportHarness />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const [dark] = quads(canvasElement);
    const root = must(dark);
    const q = within(root);
    const scroller = q.getByRole('main');
    const feed = q.getByRole('region', { name: 'Latest' });
    scroller.scrollTop = 120;
    const card = q.getByRole('link', { name: /^Report on Mascoma South/ });
    const feedLeft = feed.getBoundingClientRect().left;
    card.focus();
    // The browser brings a focused card whole into view, so the place is read after.
    const scrolled = scroller.scrollTop;
    await expect(scrolled).toBeGreaterThan(0);
    await userEvent.keyboard('{Enter}');
    const drawer = await q.findByRole('dialog');
    await expect(drawer).toHaveAttribute('data-slot', 'panel-drawer');
    // It slides in; wait for it to land rather than read a frame mid-flight.
    await waitFor(() => expect(getComputedStyle(drawer).translate).toBe('none'));
    await expect(within(drawer).getByRole('button', { name: /Back to Latest/ })).toBeVisible();
    // The board's drawer: 500 wide, docked to the page's right edge, the scrim over the whole page.
    const area = must(root.querySelector<HTMLElement>('[data-slot="skater-page-box"]'));
    const page = area.getBoundingClientRect();
    const box = drawer.getBoundingClientRect();
    await expect(Math.abs(box.width - resolvePx(drawer, 'var(--size-sheet-md)'))).toBeLessThan(1);
    await expect(Math.abs(box.right - page.right)).toBeLessThan(1);
    await expect(Math.abs(box.height - page.height)).toBeLessThan(1);
    const scrim = must(area.querySelector<HTMLElement>('[data-slot="sheet-scrim"]'));
    const dim = scrim.getBoundingClientRect();
    await expect([dim.left, dim.top, dim.width, dim.height]).toEqual([
      page.left,
      page.top,
      page.width,
      page.height,
    ]);
    // The feed stays put under it: mounted, inert, and not shifted by the drawer.
    await expect(feed).toHaveAttribute('inert');
    await expect(feed.getBoundingClientRect().left).toBe(feedLeft);
    await expect(scroller.scrollTop).toBe(scrolled);
    await expect(drawer.querySelector('[data-slot="panel-drawer-body"]')).toHaveClass(
      'ph-no-capture',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(q.queryByRole('dialog')).toBeNull());
    await expect(scroller.scrollTop).toBe(scrolled);
    await waitFor(() => expect(card).toHaveFocus());
  },
};

/** 4.9: text search — the line, the words in the box (behind `latest-text-search`). */
export const SearchReports: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="60rem">{() => <Page initial={{}} search="narrows" />}</SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(quads(canvasElement)[0]));
    await expect(q.getByText('3 reports mention “narrows”, newest first')).toBeVisible();
    const box = q.getByRole('searchbox', { name: 'Search reports' });
    box.focus();
    await userEvent.keyboard('{Escape}');
    await expect(box).toHaveValue('');
  },
};

/** Under "at least 3 in", with no home to measure a drive time from: three headings, and the notice over them. */
export const InGroups: Story = {
  args: {} as never,
  render: () => <SkaterPair height="90rem">{() => <GroupsHarness homeUnset />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const q = within(must(quads(canvasElement)[0]));
    await expect(q.getAllByText('3 in, and 1.75 in by the inlet')).toHaveLength(3);
    await expect(q.getByText('You haven’t set a home yet.')).toBeVisible();
    // The keyboard: the group's button keeps the focus while its page comes, and after.
    const more = q.getByRole('button', { name: /: Every thickness/ });
    more.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(more).toHaveAttribute('aria-busy', 'true'));
    await expect(more).toHaveFocus();
  },
};

/** 4.10: no reports this season — the lakes with a recent run of cold nights fill the feed. */
export const NoReportsYet: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="56rem">
      {() => (
        <Page
          initial={{}}
          state="no-reports"
          feed={{
            recentCold: [
              MATCH,
              { ...MATCH, waterBodyId: 'crystal', name: 'Crystal Lake', isFavorite: true },
            ],
          }}
        />
      )}
    </SkaterPair>
  ),
};

/** 4.18: no reports, and no lake has had a run of cold nights. */
export const NoReportsNoWeather: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="56rem">
      {() => <Page initial={{}} state="no-reports" feed={{ recentCold: [] }} />}
    </SkaterPair>
  ),
};

/** 4.11: the filters emptied this page. Keyboard: Tab to Clear all filters, Enter clears. */
export const NothingMatches: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="56rem">
      {() => (
        <Page
          initial={{ thicknessFloorCm: 15.24, qualityFloor: 'great' }}
          state="nothing-on-page"
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(quads(canvasElement)[0]));
    q.getByRole('button', { name: 'Clear all filters' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(q.getByRole('heading', { name: 'Filters' })).toBeVisible());
  },
};

/** 4.12: a weather filter that matched no lake. */
export const NoLakeMatches: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="70rem">
      {() => <Page initial={{ weather: { thresholdF: 20, minNights: 3 } }} state="no-lake-match" />}
    </SkaterPair>
  ),
};

/** 4.13: a weather filter with no weather data this season — the knobs disabled, and why. */
export const NoWeatherData: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="62rem">
      {() => (
        <Page
          initial={{ weather: { thresholdF: 20, minNights: 3 } }}
          state="no-weather-data"
          weatherAvailable={false}
        />
      )}
    </SkaterPair>
  ),
};

/** 4.15: the first page loading. */
export const Loading: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="56rem">{() => <Page initial={{}} state="loading" />}</SkaterPair>
  ),
};

/**
 * 4.16 (4.17 is Default: none, so the section is absent): the right column on its own, at its
 * board width — the page hides it below `xl`, which a side-by-side pair always is.
 */
export const WantedNearYou: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <div className="flex w-[18.75rem] flex-col gap-(--space-6) p-(--space-7)">
          <RecommendedStrip
            bundles={[{ waterBodyId: 'crystal', cards: [CRYSTAL, { ...CRYSTAL, reportId: 'c2' }] }]}
            now={NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={noop}
          />
          <WantedColumn places={WANTED} now={NOW} onOpenBounty={noop} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [dark] = quads(canvasElement);
    const q = within(must(dark));
    await expect(q.getByRole('heading', { name: 'Wanted near you' })).toBeVisible();
    await expect(q.getByText('Rob Tremblay')).toBeVisible();
    const card = must(dark?.querySelector<HTMLElement>('[data-slot="wanted-card"]'));
    await expect(getComputedStyle(card).borderRadius).toBe('0px');
    // Keyboard: the bounty opens from its button.
    q.getByRole('button', { name: /Open the bounty at Mascoma North/ }).focus();
    await userEvent.keyboard('{Enter}');
  },
};

/** 4.4: the banner over the map (the map itself is the layout's one instance — see SkaterMap). */
export const OnTheMapBanner: Story = {
  args: {} as never,
  render: () => {
    const back = fn();
    return (
      <SkaterPair height="8rem">
        {(mode) => (
          <div className="relative h-full">
            <MapBanner
              line={mapBannerLine(
                { weather: { thresholdF: 20, minNights: 3, noSnowSince: true }, radiusMinutes: 60 },
                NOW - 86_400_000,
              )}
              weatherOn
              onBack={mode === 'dark' ? back : noop}
              onClearWeather={noop}
            />
          </div>
        )}
      </SkaterPair>
    );
  },
  play: async ({ canvasElement }) => {
    const q = within(must(quads(canvasElement)[0]));
    await expect(q.getByRole('status')).toHaveTextContent(/never|Showing lakes with 3\+ nights/);
    q.getByRole('button', { name: 'Back to Latest' }).focus();
    await userEvent.keyboard('{Enter}');
  },
};

/** What leads the feed at a width where the right column has stepped out, and the feed's first post. */
const leads = (root: HTMLElement) => ({
  recommended: root.querySelector<HTMLElement>('[data-slot="latest-recommended"]'),
  wanted: root.querySelector<HTMLElement>('[data-slot="latest-wanted"]'),
  post: must(root.querySelector<HTMLElement>('[data-slot="feed-card"]')),
});

/** Nothing in the feed runs past its column, and a card's names keep a readable line. */
async function expectFeedFits(root: HTMLElement) {
  const feed = must(root.querySelector<HTMLElement>('[data-slot="latest-feed-column"]'));
  await expect(feed.scrollWidth).toBeLessThanOrEqual(feed.clientWidth);
  for (const card of root.querySelectorAll<HTMLElement>('[data-slot="report-card"]')) {
    const edge = card.getBoundingClientRect().right + 0.5;
    const name = must(card.querySelector<HTMLElement>('b'));
    // A name long enough to wrap has the line to itself: never two slivers side by side.
    const lines = document.createRange();
    lines.selectNodeContents(name);
    const beside = name.nextElementSibling;
    if (lines.getClientRects().length > 1 && beside !== null) {
      await expect(beside.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom,
      );
    }
    for (const el of card.querySelectorAll<HTMLElement>('b, span')) {
      await expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    }
  }
}

/** Two long names on one line, which a narrow card can't hold side by side. */
const LONG_NAMES: PostCardData = {
  ...PAT,
  postId: 'post-long',
  reports: [
    {
      ...CARD_PAT,
      reportId: 'long',
      bodyName: 'Lake Winnipesaukee',
      subAreaName: 'Moultonborough Bay',
    },
  ],
} as PostCardData;

/** A phone's Reports: Recommended leads, because its reports are left out of the feed under it. */
const onPhone = (width: number, height: number): Story => ({
  args: {} as never,
  tags: ['!dev'],
  render: () => (
    <div className="h-dvh">
      <Page
        wanted
        feed={{
          sections: latestSections([LONG_NAMES, PAT], new Set(), [], true, NOW, { lift: false }),
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(width, height);
    // Wanted waits behind its own tab. The page starts at the runner's own width, where it leads.
    await waitFor(() => expect(leads(canvasElement).wanted).not.toBeVisible());
    await waitFor(() => expect(leads(canvasElement).recommended).not.toBeNull());
    const { recommended, post } = leads(canvasElement);
    await expect(must(recommended).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      post.getBoundingClientRect().top,
    );
    await expect(must(recommended)).toBeVisible();
    await expectFeedFits(canvasElement);
  },
});
export const Phone390: Story = onPhone(390, 664);
export const Phone320: Story = onPhone(320, 568);

const IN = 2.54;
type SeenReading = NonNullable<FilterableReport['iceThickness']>['readings'][number] & {
  method: ThicknessReading['method'];
};
const seen = (
  reportId: string,
  bodyName: string,
  readings: SeenReading[],
  over: Partial<FeedCardData> = {},
  floorIn?: number,
): FeedCardData => {
  const { subAreaName: _bay, ...rest } = CARD_PAT;
  const thinIce = thinIceOf({ readings });
  const report = { ...CARD_PAT, iceThickness: { readings } };
  return {
    ...rest,
    reportId,
    bodyName,
    thicknessFound: thicknessForCard({ readings }),
    ...(thinIce ? { thinIce } : {}),
    ...(floorIn !== undefined
      ? { filterFit: filterFitOf(report, { thicknessFloorCm: floorIn * IN }) }
      : {}),
    ...over,
  };
};
const measured = (inches: number, where?: Where): SeenReading => ({
  method: 'measured',
  valueCm: inches * IN,
  ...(where ? { where } : {}),
});

/** The badges that broke in half while the lake's shape stood beside them, and the hazards by name. */
const longBadges = (floorIn?: number): PostCardData[] => [
  {
    ...PAT,
    postId: 'post-long-badges',
    title: 'Three ponds before lunch',
    reports: [
      seen(
        'lb1',
        'Canaan Street Lake',
        [measured(3), measured(3.5), measured(4)],
        { hazardTypes: ['pressure_ridge', 'spring_current'] },
        floorIn,
      ),
      seen(
        'lb2',
        'Halfmoon Pond',
        [measured(1.5, { words: 'by the old boathouse inlet' }), measured(4), measured(2.5)],
        { hazardTypes: ['open_water', 'wet_crack', 'ice_heave', 'pressure_ridge'] },
        floorIn,
      ),
      seen(
        'lb3',
        'Grafton Pond',
        [{ method: 'estimated', valueCm: 3 * IN }],
        {
          observedFrom: 'shore',
          suitability: 'dont_go',
          skateQuality: undefined,
          skateStartTime: undefined,
          sightings: [
            { type: 'open', where: { sector: 'NW' } },
            { type: 'snow_covered', where: { sector: 'near_shore' } },
          ],
        } as Partial<FeedCardData>,
        floorIn,
      ),
    ],
  } as PostCardData,
  {
    ...PAT,
    postId: 'post-one-lake',
    title: 'Post Pond at last',
    body: 'Went around twice and then it started to snow.',
    reports: [
      seen(
        'lb4',
        'Post Pond',
        [measured(4), { method: 'estimated', minCm: 5 * IN, maxCm: 6 * IN }],
        {},
        floorIn,
      ),
    ],
  } as PostCardData,
];

/**
 * A card on a phone runs near to the screen's edges and never to them, and its badges and chips have its
 * whole width, under the row with the name and the lake's shape: one breaks only where it's wider than the card.
 */
const cardsOnPhone = (width: number, floorIn?: number): Story => ({
  args: {} as never,
  tags: ['!dev'],
  render: () => (
    <div className="h-dvh">
      <Page
        {...(floorIn !== undefined ? { initial: { thicknessFloorCm: floorIn * IN } } : {})}
        feed={
          floorIn === undefined
            ? {
                sections: latestSections(longBadges(), new Set(), [], true, NOW, { lift: false }),
              }
            : {
                sections: [],
                groups: latestFeedGroups({
                  posts: longBadges(floorIn),
                  bodies: [],
                  exhausted: true,
                  recommendedIds: new Set(),
                  filters: { thicknessFloorCm: floorIn * IN },
                  units: 'us',
                  stops: {},
                }),
              }
        }
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(width, 740);
    const feed = must(canvasElement.querySelector<HTMLElement>('[data-slot="latest-feed"]'));
    await waitFor(() => expect(feed.getBoundingClientRect().width).toBeLessThan(width));
    await expectFeedFits(canvasElement);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const page = within(canvasElement).getByRole('main');
    const cards = [...feed.querySelectorAll<HTMLElement>('[data-slot="report-card"]')];
    await expect(cards).toHaveLength(4);
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      await expect(box.left).toBeGreaterThanOrEqual(8);
      // From the scroll bar, where the browser draws one beside the page and not over it.
      await expect(page.getBoundingClientRect().left + page.clientWidth - box.right).toBeCloseTo(
        8,
        0,
      );
      const style = getComputedStyle(card);
      const inner = card.clientWidth - Number.parseFloat(style.paddingLeft) * 2;
      const claims = must(card.querySelector<HTMLElement>('[data-slot="report-claims"]'));
      await expect(claims.getBoundingClientRect().width).toBeCloseTo(inner, 0);
      for (const above of [
        must(card.querySelector('svg[role="img"]')),
        must(card.querySelector('b')),
      ])
        await expect(claims.getBoundingClientRect().top).toBeGreaterThanOrEqual(
          above.getBoundingClientRect().bottom,
        );
      const badges = [...claims.querySelectorAll<HTMLElement>('[data-slot="badge"]')];
      await expect(badges.length).toBeGreaterThan(2);
      const spread = card.querySelector<HTMLElement>('[data-slot="report-thickness-spread"]');
      await expect(spread !== null).toBe(
        floorIn !== undefined && card.textContent?.includes('Halfmoon'),
      );
      if (spread !== null) await expect(claims).toContainElement(spread);
      for (const badge of badges) {
        await expect(badge.scrollWidth).toBeLessThanOrEqual(badge.clientWidth);
        const words = document.createRange();
        words.selectNodeContents(badge);
        if (new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size === 1) continue;
        badge.style.whiteSpace = 'nowrap';
        badge.style.maxWidth = 'none';
        const whole = badge.getBoundingClientRect().width;
        badge.style.whiteSpace = '';
        badge.style.maxWidth = '';
        await expect(whole).toBeGreaterThan(inner);
      }
    }
  },
});
export const PhoneCards390: Story = cardsOnPhone(390);
export const PhoneCards360: Story = cardsOnPhone(360);
export const PhoneCards320: Story = cardsOnPhone(320);
export const PhoneCardsFiltered390: Story = cardsOnPhone(390, 3);
export const PhoneCardsFiltered360: Story = cardsOnPhone(360, 3);
export const PhoneCardsFiltered320: Story = cardsOnPhone(320, 3);

/** Between the phone and the three columns, both strips lead the feed, Wanted at a line a place. */
export const MidWidth: Story = {
  args: {} as never,
  tags: ['!dev'],
  render: () => (
    <div className="h-dvh">
      <Page wanted compact />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(844, 390);
    await waitFor(() => expect(leads(canvasElement).wanted).toBeVisible());
    const { recommended, wanted, post } = leads(canvasElement);
    const top = (el: HTMLElement | null) => must(el).getBoundingClientRect().top;
    await expect(top(recommended)).toBeLessThan(top(wanted));
    await expect(top(wanted)).toBeLessThan(top(post));
    await expect(within(canvasElement).queryByRole('complementary', { name: /anted$/ })).toBeNull();
    await expectFeedFits(canvasElement);
  },
};
