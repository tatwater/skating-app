import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { AnalyticsBoard } from '../analyticsBoard';
import { CATALOG_FAILED as PAGE_CATALOG_FAILED } from '../analyticsWords';
import { ByHandBoard, TrackingBoard } from './trackingBoard';
import {
  AUGUST,
  AUGUST_NOW,
  CAPPED_PULSE,
  CATALOG_HISTORY,
  CATALOG_NONE,
  EVERY_STATE,
  OPERATIONAL_FAILED,
  QUIET_TRACKING,
  R2_REFUSED_TRACKING,
  SEASON_NEVER,
  TEXT_NULL,
} from './trackingFixtures';
import * as T from './trackingWords';

/**
 * *What we track* (board 6.8's *Every metric*, a freshness table) and the *By hand* details, on the
 * page's pinned clock (Wed 14 Oct 2026, 14:12 New York, 18:12 UTC): inside the page (its board,
 * nothing open, so nothing is read) and alone at the detail's size — every state at once, a quiet
 * day, the operational part failed, an R2 reading refused, a text-length kind saved as null, the
 * season walk in August and never written, the pulse at its cap, a row opened with its 14 days, the
 * trend's failure toast, `catalog` not in; the backfill and the 3DHP catalog's releases; in both
 * modes, and at a phone's 360. Counts and kinds only; nothing red.
 */
const meta = {
  title: 'Admin/Machinery/Analytics/What we track',
  component: TrackingBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof TrackingBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const row = (root: ParentNode, metric: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="metric-row"][data-metric="${metric}"]`));
const stateOf = (root: ParentNode, metric: string) => slot(row(root, metric), 'metric-state');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;

/** Nothing about the ice, no dollar, no decision number or phase token. */
async function plain(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
  await expect(root).not.toHaveTextContent(/\bD\d{2,3}\b|§|B01-/);
}

/** Nothing red: every state but on time and never written reads amber. */
async function noRed(root: HTMLElement) {
  const red = [...root.querySelectorAll<HTMLElement>('.text-bad, .bg-bad, [data-tone="bad"]')]
    .filter((el) => el.closest('[data-slot="cron-runs-pane"]') === null)
    .map((el) => el.dataset.slot ?? el.className);
  await expect(red).toEqual([]);
}

// ── Inside the page ────────────────────────────────────────────────────────────────────────────

/** 6.8 at 1440: the page's head and list, *What we track* chosen, the table in the detail. */
export const OnThePage: Story = {
  render: () => <AnalyticsBoard catalog={QUIET_TRACKING} />,
  play: async ({ canvasElement }) => {
    const pane = slot(canvasElement, 'tracking-pane');
    await expect(all(pane, 'metric-row')).toHaveLength(43);
    await expect(all(pane, 'metric-group').map((g) => g.textContent)).toEqual([
      'Activity12',
      'Bounties7',
      'Trust3',
      'Disagreements4 · as they happen',
      'Hazards5',
      'The map2 · weekly',
      'Operations9',
      'Catalogs1',
    ]);
    await expect(slot(pane, 'tracking-head')).toHaveTextContent(T.ALL_ON_TIME);
    // The viewer's zone is named once, in the head; no UTC note is said for the page.
    await expect(slot(canvasElement, 'zone-note')).toBeVisible();
    await expect(pane).not.toHaveTextContent(/Days are UTC|midnight to midnight/);
    // No six charts, no inbox tile, no per-row trend.
    await expect(canvasElement).not.toHaveTextContent(/Last 14 days|Waiting in the inbox/);
    await plain(canvasElement);
    await noRed(canvasElement);
  },
};
export const OnThePageLight: Story = { ...OnThePage, ...light };

/** Every state at once, on the page. */
export const OnThePageEveryState: Story = {
  render: () => <AnalyticsBoard catalog={EVERY_STATE} />,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(
      '2 stale · 2 partial · 1 not recorded · 2 failed · 1 never written',
    );
    await noRed(canvasElement);
  },
};
export const OnThePageEveryStateLight: Story = { ...OnThePageEveryState, ...light };

/** `catalog` failed: the page's toast; the table a skeleton, never empty, never *Never written*. */
export const OnThePageReadFailure: Story = {
  render: () => <AnalyticsBoard failed="catalog" />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        PAGE_CATALOG_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'tracking-loading')).toHaveAttribute('aria-busy', 'true');
    await expect(all(canvasElement, 'metric-row')).toHaveLength(0);
    await expect(slot(canvasElement, 'tracking-pane')).not.toHaveTextContent(
      /Never written|On time|0 stale/,
    );
  },
};

/** The backfill's row chosen on the page: words and a command, no button, no date. */
export const OnThePageBackfill: Story = {
  render: () => <AnalyticsBoard initialSearch={{ show: 'backfill' }} />,
  play: async ({ canvasElement }) => {
    const detail = slot(canvasElement, 'by-hand-detail');
    await expect(slot(detail, 'by-hand-title')).toHaveTextContent(T.BACKFILL_TITLE);
    await expect(slot(detail, 'command-line')).toHaveTextContent(T.BACKFILL_COMMAND);
    await expect(within(detail).queryByRole('button', { name: /backfill/i })).toBeNull();
    await expect(detail).not.toHaveTextContent(/15 Sep|Last run/);
    await plain(canvasElement);
  },
};
export const OnThePageBackfillLight: Story = { ...OnThePageBackfill, ...light };

/** The page on a phone, *What we track* chosen: the table fits, nothing sideways. */
export const OnThePagePhone: Story = {
  render: () => (
    <AnalyticsBoard
      catalog={EVERY_STATE}
      initialSearch={{ show: 'tracking' }}
      className="h-[50rem] w-[22.5rem]"
    />
  ),
  play: async ({ canvasElement }) => {
    const page = slot(canvasElement, 'analytics-page');
    await expect(slot(canvasElement, 'tracking-pane')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoSidewaysScroll(slot(canvasElement, 'tracking-scroll'));
  },
};
export const OnThePagePhoneLight: Story = { ...OnThePagePhone, ...light };

// ── The pane alone ──────────────────────────────────────────────────────────────────────────────

/** Every state at once: failed, stale, partial and not recorded amber; never written quiet. */
export const EveryState: Story = {
  args: { catalog: EVERY_STATE },
  play: async ({ canvasElement }) => {
    const expected: Record<string, [string, string]> = {
      flag_queue_depth: [T.STATE_WORDS.failed, 'warn'],
      season_reach: [T.STATE_WORDS.stale, 'warn'],
      weather_strip_coverage: [T.STATE_WORDS.partial, 'warn'],
      text_lengths: [T.STATE_WORDS.partial, 'warn'],
      comments_created: [T.STATE_WORDS.notRecorded, 'warn'],
      report_rejected_future_skate: [T.STATE_WORDS.never, 'quiet'],
      reports_created: [T.STATE_WORDS.fresh, 'ok'],
    };
    for (const [metric, [word, tone]] of Object.entries(expected)) {
      const s = stateOf(canvasElement, metric);
      await expect(s).toHaveTextContent(word);
      await expect(s).toHaveAttribute('data-tone', tone);
    }
    await expect(stateOf(canvasElement, 'season_reach')).toHaveClass('text-warn');
    await expect(slot(row(canvasElement, 'comments_created'), 'metric-newest')).toHaveTextContent(
      T.NOT_RECORDED,
    );
    await expect(
      slot(row(canvasElement, 'report_rejected_future_skate'), 'metric-last'),
    ).toHaveTextContent(T.NONE);
    // A six-hourly row's last write: its day and clock in the viewer's zone (New York, pinned); a
    // weekly one's stored UTC day, said so.
    await expect(slot(row(canvasElement, 'reports_created'), 'metric-last')).toHaveTextContent(
      'Wed 14 Oct · 14:10',
    );
    await expect(slot(row(canvasElement, 'state_coverage'), 'metric-last')).toHaveTextContent(
      /^Sat 10 Oct, UTC$/,
    );
    await plain(canvasElement);
    await noRed(canvasElement);
  },
};
export const EveryStateLight: Story = { ...EveryState, ...light };

/** A quiet day: on time, every row; the head says written, never "right". */
export const Quiet: Story = {
  args: { catalog: QUIET_TRACKING },
  play: async ({ canvasElement }) => {
    const states = all(canvasElement, 'metric-state');
    await expect(states).toHaveLength(43);
    await expect(states.every((s) => s.dataset.tone === 'ok')).toBe(true);
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(
      /^Everything written on time$/,
    );
    await expect(
      slot(row(canvasElement, 'reputation_points_hist'), 'metric-newest'),
    ).toHaveTextContent(/across 8 bands$/);
    await expect(slot(row(canvasElement, 'photo_orphans'), 'metric-drawn')).toHaveTextContent(
      T.ONLY_HERE,
    );
  },
};
export const QuietLight: Story = { ...Quiet, ...light };

/** The rollup's operational part failed: the flag queue's two metrics, amber, no other. */
export const OperationalFailed: Story = {
  args: { catalog: OPERATIONAL_FAILED },
  play: async ({ canvasElement }) => {
    const failed = all(canvasElement, 'metric-row').filter((r) => r.dataset.state === 'failed');
    await expect(failed.map((r) => r.dataset.metric)).toEqual([
      'flag_queue_depth',
      'flag_oldest_open_age_h',
    ]);
    await expect(failed.every((r) => r.dataset.tone === 'warn')).toBe(true);
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(/^2 failed$/);
    await noRed(canvasElement);
  },
};

/** Cloudflare refused the R2 reading: the service's trouble, no metric marked. */
export const R2Refused: Story = {
  args: { catalog: R2_REFUSED_TRACKING },
  play: async ({ canvasElement }) => {
    await expect(all(canvasElement, 'metric-row').every((r) => r.dataset.state === 'fresh')).toBe(
      true,
    );
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(T.ALL_ON_TIME);
  },
};

/** A text-length kind's read stopped at its cap, saved as null: the row reads partial. */
export const TextLengthNull: Story = {
  args: { catalog: TEXT_NULL },
  play: async ({ canvasElement }) => {
    await expect(stateOf(canvasElement, 'text_lengths')).toHaveTextContent(T.STATE_WORDS.partial);
    await expect(slot(row(canvasElement, 'text_lengths'), 'metric-newest')).toHaveTextContent(
      'at least 35 across 2 kinds',
    );
  },
};

/** August: the season walk's rows are six weeks old and read on time (its season is closed). */
export const SeasonWalkInAugust: Story = {
  args: { catalog: AUGUST, now: AUGUST_NOW },
  play: async ({ canvasElement }) => {
    await expect(stateOf(canvasElement, 'season_reach')).toHaveTextContent(T.STATE_WORDS.fresh);
    await expect(slot(row(canvasElement, 'season_reach'), 'metric-last')).toHaveTextContent(
      /^Tue 30 Jun · /,
    );
  },
};

/** The pulse's comments at their cap: not recorded, amber. */
export const CappedPulse: Story = {
  args: { catalog: CAPPED_PULSE },
  play: async ({ canvasElement }) => {
    await expect(stateOf(canvasElement, 'comments_created')).toHaveAttribute('data-tone', 'warn');
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(/^1 not recorded$/);
  },
};

/** The season walk never written: quiet, and the head counts it apart from the amber. */
export const SeasonWalkNever: Story = {
  args: { catalog: SEASON_NEVER },
  play: async ({ canvasElement }) => {
    await expect(stateOf(canvasElement, 'season_reach')).toHaveAttribute('data-tone', 'quiet');
    await expect(slot(canvasElement, 'tracking-head')).toHaveTextContent(
      'Everything written on time · 2 never written',
    );
  },
};

/** A row opened: its description, writer and state in full, and its 14 UTC days with two gaps. */
export const Opened: Story = {
  args: { catalog: EVERY_STATE, initialMetric: 'reports_created' },
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'reports_created')).toHaveAttribute('aria-expanded', 'true');
    const open = slot(canvasElement, 'metric-open');
    await expect(open).toHaveTextContent('Visible reports whose skate ended this day');
    await expect(open).toHaveTextContent('by the rollup’s part for reports and sign-ups');
    const days = all(open, 'metric-day');
    await expect(days).toHaveLength(14);
    await expect(days.filter((d) => d.dataset.kind === 'notWritten')).toHaveLength(2);
    await expect(days[13]).toHaveAttribute('data-date', '2026-10-14');
    await expect(slot(days[4] as HTMLElement, 'day-figure')).toHaveTextContent(T.NOT_WRITTEN);
    // A wide pane stands the days in one row of columns: laid out by the pane, its container.
    await waitFor(() =>
      expect(new Set(days.map((d) => Math.round(d.getBoundingClientRect().top))).size).toBe(1),
    );
    await noRed(canvasElement);
  },
};
export const OpenedLight: Story = { ...Opened, ...light };

/** Another row opens in the open one's place; pressing the open row closes it. */
export const OpenAnother: Story = {
  args: { catalog: EVERY_STATE, initialMetric: 'reports_created' },
  play: async ({ canvasElement }) => {
    await userEvent.click(row(canvasElement, 'comments_created'));
    await waitFor(() =>
      expect(slot(canvasElement, 'metric-open')).toHaveAttribute('data-metric', 'comments_created'),
    );
    await waitFor(() =>
      expect(
        all(canvasElement, 'metric-day').filter((d) => d.dataset.kind === 'notRecorded'),
      ).toHaveLength(1),
    );
    await userEvent.click(row(canvasElement, 'comments_created'));
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-slot="metric-open"]')).toBeNull(),
    );
  },
};

/** The trend read failed: a toast with *Try again*; the days hold their box, never empty. */
export const TrendFailed: Story = {
  args: { catalog: QUIET_TRACKING, initialMetric: 'reports_created', trend: 'failed' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        T.TREND_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'metric-days-held')).toHaveAttribute('data-state', 'failed');
    await expect(all(canvasElement, 'metric-day')).toHaveLength(0);
    await expect(canvasElement).not.toHaveTextContent(T.TREND_FAILED);
    await expect(canvasElement).not.toHaveTextContent(T.NOT_WRITTEN);
  },
};

/** `catalog` not in: skeleton rows and the head held. */
export const NotIn: Story = {
  args: { catalog: 'notIn' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'tracking-loading')).toHaveAttribute('aria-busy', 'true');
    await expect(canvasElement.querySelector('[data-slot="tracking-head"]')).toBeNull();
  },
};

/** A phone: metric and state, its write and value under its name; nothing sideways. */
export const Phone: Story = {
  args: { ...phone, catalog: EVERY_STATE },
  play: async ({ canvasElement }) => {
    const scroll = slot(canvasElement, 'tracking-scroll');
    await expectNoSidewaysScroll(scroll);
    await expect(slot(row(canvasElement, 'reports_created'), 'metric-last-narrow')).toBeVisible();
    await expect(slot(row(canvasElement, 'reports_created'), 'metric-newest')).not.toBeVisible();
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** A phone, a row opened: its days in rows; Back closes it. */
export const PhoneOpened: Story = {
  args: { ...phone, catalog: EVERY_STATE, initialMetric: 'reports_created', browserBack: true },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(slot(canvasElement, 'tracking-scroll'));
    await expect(all(canvasElement, 'metric-day')).toHaveLength(14);
    // A phone's pane lays them in rows, a day a line.
    await waitFor(() =>
      expect(
        new Set(
          all(canvasElement, 'metric-day').map((d) => Math.round(d.getBoundingClientRect().top)),
        ).size,
      ).toBe(14),
    );
    await expect(slot(canvasElement, 'metric-open')).toHaveTextContent('Overview');
  },
};
export const PhoneOpenedLight: Story = { ...PhoneOpened, ...light };

/** A phone, a row opened: the browser's Back closes it. */
export const PhoneBack: Story = {
  args: { ...phone, catalog: EVERY_STATE, initialMetric: 'reports_created', browserBack: true },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-slot="metric-open"]')).toBeNull(),
    );
  },
};

// ── By hand ─────────────────────────────────────────────────────────────────────────────────────

/** The backfill: what it does, when, and the command to copy; no button, no date. */
export const Backfill: Story = {
  render: () => <ByHandBoard which="backfill" />,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'by-hand-kicker')).toHaveTextContent(T.BACKFILL_KICKER);
    await expect(canvasElement).toHaveTextContent(T.BACKFILL_NOT_A_BUTTON);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Copy this command' }));
    await waitFor(() =>
      expect(slot(canvasElement, 'by-hand-board')).toHaveAttribute(
        'data-copied',
        T.BACKFILL_COMMAND,
      ),
    );
    await plain(canvasElement);
  },
};
export const BackfillLight: Story = { ...Backfill, ...light };

/** The 3DHP catalog: the newest measure, the live service, the releases, and how it's measured. */
export const Catalog: Story = {
  render: () => (
    <ByHandBoard which="catalog" history={{ kind: 'view', history: CATALOG_HISTORY }} />
  ),
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'catalog-derived')).toHaveTextContent(
      'Elevation-derived0 of 274,994FY26 release · measured Mon 3 Aug',
    );
    await expect(slot(canvasElement, 'catalog-upstream')).toHaveTextContent('1,590 of 276,584');
    // The measure's own NHD count: 14 bodies it couldn't label are not counted as NHD's.
    await expect(slot(canvasElement, 'catalog-nhd')).toHaveTextContent('274,980');
    const releases = all(canvasElement, 'catalog-release');
    await expect(releases.map((r) => r.dataset.date)).toEqual(['2026-08-03', '2025-08-21']);
    await expect(slot(releases[0] as HTMLElement, 'release-corpus')).toHaveTextContent(
      '0 of 274,994 · 0 %',
    );
    await expect(slot(canvasElement, 'catalog-how')).toHaveTextContent(
      'pnpm --filter @skating/etl measure-3dhp',
    );
    await plain(canvasElement);
    await noRed(canvasElement);
  },
};
export const CatalogLight: Story = { ...Catalog, ...light };

/** No measure yet: it says so, and how to make the first. */
export const CatalogNone: Story = {
  render: () => <ByHandBoard which="catalog" history={{ kind: 'view', history: CATALOG_NONE }} />,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'catalog-never')).toHaveTextContent(T.CATALOG_NEVER);
    await expect(canvasElement.querySelector('[data-slot="catalog-stats"]')).toBeNull();
  },
};

/** The releases' read failed: a toast; the detail holds its box, never *Not measured yet*. */
export const CatalogFailed: Story = {
  render: () => <ByHandBoard which="catalog" history={{ kind: 'failed' }} />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        T.CATALOG_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'catalog-held')).toHaveAttribute('data-state', 'failed');
    await expect(canvasElement).not.toHaveTextContent(T.CATALOG_NEVER);
  },
};

/** Both *By hand* details on a phone: nothing sideways. */
export const ByHandPhone: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-4)">
      <ByHandBoard which="backfill" className="h-[40rem] w-[22.5rem]" />
      <ByHandBoard
        which="catalog"
        history={{ kind: 'view', history: CATALOG_HISTORY }}
        className="h-[50rem] w-[22.5rem]"
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const s of all(canvasElement, 'by-hand-scroll')) await expectNoSidewaysScroll(s);
  },
};
export const ByHandPhoneLight: Story = { ...ByHandPhone, ...light };
