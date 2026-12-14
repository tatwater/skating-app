import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { computedColor, JUNCTION_TOLERANCE_PX, sameColor } from '@/components/kit/measure';
import { faceLoaded, must } from '@/components/kit/storyKit';

import { OverviewBoard } from './overviewBoard';
import {
  HOME,
  HOME_MODERATOR,
  HOME_WITHOUT_SUPPORT,
  LAST_CHECKED_LIVE,
  LAST_CHECKED_QUIET,
} from './overviewFixtures';

/**
 * Boards 1.1–1.3: the Overview's Home tab in the console's frame, at the boards' 1440 × 900, on the
 * pinned clock. Render one beside its board to compare.
 */
const meta = {
  title: 'Admin/Overview/Home',
  component: OverviewBoard,
  globals: { surface: 'admin', mode: 'dark' },
  args: { data: HOME, live: 'live', lastCheckedAt: LAST_CHECKED_LIVE },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OverviewBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];

/** Board 1.1 — Home as the founder reviewed it, the live mark's plate open. */
export const Home: Story = {
  args: { plateOpen: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    // The tab is Home.
    await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
    // The heads row: one state per badge, never a bullet inside one.
    const heads = slots(canvasElement, 'head');
    await expect(heads.map((h) => h.getAttribute('aria-label'))).toEqual([
      'Needs a person',
      'Needs a hand',
    ]);
    const badges = heads.flatMap((h) => slots(h, 'badge').map((b) => b.textContent));
    // Machinery's: the jobs that need a hand by the one state rule, as one count.
    await expect(badges).toEqual(['19 in the inbox', '2 re-fits', '3 jobs']);
    // Safety is red the moment anything waits in it.
    const safety = must(
      slots(canvasElement, 'count-row').find((r) => r.textContent?.startsWith('Safety')),
    );
    const value = slot(safety, 'count-value');
    await expect(getComputedStyle(value).color).toEqual(
      sameColor(computedColor(value, 'var(--bad)')),
    );
    // The plate says when the feed last checked, to the second.
    await waitFor(() => expect(document.querySelector('[data-slot="live-time"]')).not.toBeNull());
    await expect(must(document.querySelector('[data-slot="live-time"]'))).toHaveTextContent(
      '11:59:31',
    );
  },
};

/**
 * Board 1.2 — go-mode: G pressed, everything but the rail steps back and the go bar names the next
 * key. The shell does the dimming; Home only has to sit inside it.
 */
export const GoMode: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await userEvent.keyboard('g');
    const bar = slot(canvasElement, 'go-bar');
    await waitFor(() => expect(bar).toHaveAttribute('data-open'));
    const main = slot(canvasElement, 'shell-main');
    await waitFor(() =>
      expect(Math.abs(Number(getComputedStyle(main).opacity) - 0.28)).toBeLessThanOrEqual(0.01),
    );
  },
};

/** Board 1.3 — the feed gone quiet: the mark is hollow, *Not live*, and the plate offers Refresh. */
export const NotLive: Story = {
  args: { live: 'off', lastCheckedAt: LAST_CHECKED_QUIET, plateOpen: true },
  play: async ({ canvasElement }) => {
    const mark = slot(canvasElement, 'live-mark');
    await expect(mark).toHaveAttribute('data-state', 'off');
    await expect(mark).toHaveTextContent('Not live');
    const plate = await within(document.body).findByRole('button', { name: 'Refresh' });
    await expect(plate).toBeVisible();
    await expect(must(document.querySelector('[data-slot="live-time"]'))).toHaveTextContent(
      '11:53:34',
    );
    // The lamp reads the same.
    await expect(slot(canvasElement, 'status-lamp')).toHaveTextContent('Convex not live');
  },
};

/** Board 1.1 in the console's light map. */
export const HomeLight: Story = {
  globals: { surface: 'admin', mode: 'light' },
  args: { plateOpen: true },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const word = slot(canvasElement, 'page-word');
    await expect(getComputedStyle(word).color).toEqual(sameColor(computedColor(word, 'var(--fg)')));
  },
};

/** A moderator's Home: the Support lane and the appeals open, as a moderator reads support. */
export const Moderator: Story = {
  args: { data: HOME_MODERATOR },
  play: async ({ canvasElement }) => {
    const labels = slots(canvasElement, 'count-label').map((l) => l.textContent);
    await expect(labels).toContain('Support');
    await expect(labels).toContain('Appeals open');
    await expect(labels).toContain('Content flags');
  },
};

/**
 * A viewer the server serves no support figures (no console role today): no Support lane and no
 * appeals — not marked, simply not drawn.
 */
export const WithoutSupport: Story = {
  args: { data: HOME_WITHOUT_SUPPORT },
  play: async ({ canvasElement }) => {
    const labels = slots(canvasElement, 'count-label').map((l) => l.textContent);
    await expect(labels).not.toContain('Support');
    await expect(labels).not.toContain('Appeals open');
    await expect(labels).toContain('Content flags');
  },
};

/** The Inbox's backfill still running: the heading and the card say so, never a short count. */
export const InboxPreparing: Story = {
  args: { data: { ...HOME, inbox: { ...must(HOME.inbox), pending: true } } },
  play: async ({ canvasElement }) => {
    const badges = slots(canvasElement, 'badge').map((b) => b.textContent);
    await expect(badges).toContain('Inbox still being prepared');
    await expect(badges.some((b) => b?.endsWith('in the inbox'))).toBe(false);
    await expect(within(canvasElement).getByText('Still being prepared')).toBeInTheDocument();
  },
};

/** Everything on its way: each block holds its place, so nothing moves when the numbers land. */
export const Loading: Story = {
  args: { data: {}, live: 'checking', lastCheckedAt: null },
  play: async ({ canvasElement }) => {
    const cards = slots(canvasElement, 'count-card');
    await expect(cards).toHaveLength(4);
    for (const card of cards) await expect(card).toHaveAttribute('aria-busy', 'true');
    await expect(slot(canvasElement, 'live-mark')).toHaveTextContent('Checking');
  },
};

/**
 * As the app mounts it today: the reads that exist (the Inbox, Corpus and People counts, the
 * feed), and every block no read serves yet — the season's four, cost, Machinery — saying so.
 */
export const NotReadYet: Story = {
  name: 'Not read yet',
  args: {
    data: {
      ...HOME,
      watch: null,
      winter: null,
      imagery: null,
      firstSkate: null,
      cost: null,
      machinery: null,
    },
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(page.getAllByText('Not recorded yet')).toHaveLength(8);
    await expect(page.getByText('Spend by month lands here')).toBeVisible();
    await expect(page.queryByRole('link', { name: /Ledger|Health/ })).toBeNull();
    // The rest of the page stands as it does with every read.
    await expect(page.getByText('19 open')).toBeVisible();
  },
};

/**
 * The cost block from the Cost ledger's filled season (an admin): the season's dollars with what was
 * invoiced and estimated, the groups by core's map — tooling among them — each its providers and
 * this month, the meters with a typed free limit, *Last changed*, and the ledger's link.
 */
export const CostFilled: Story = {
  play: async ({ canvasElement }) => {
    const cost = slot(canvasElement, 'cost-section');
    const services = slots(cost, 'cost-service').map((s) => s.dataset.id);
    // No AI group: TypeSafe has no bill, and Anthropic's counts with the founder's tooling.
    await expect(services.slice(0, 3)).toEqual(['hosting', 'compute', 'tooling']);
    await expect(cost).toHaveTextContent('Apple Developer');
    await expect(slot(cost, 'cost-fresh')).toHaveTextContent('Last changed');
    await expect(within(cost).getByRole('link', { name: /Ledger/ })).toBeVisible();
    await expect(slots(canvasElement, 'spend-labels')[0]?.children).toHaveLength(4);
    await expect(cost).not.toHaveTextContent(/\b(ice|frozen|safe|skateable)\b/i);
  },
};
export const CostFilledLight: Story = {
  ...CostFilled,
  globals: { surface: 'admin', mode: 'light' },
};

/** Nothing entered in the ledger yet: *Not recorded yet*, never zeros, no link. */
export const CostEmpty: Story = {
  args: { data: { ...HOME, cost: null } },
  play: async ({ canvasElement }) => {
    const cost = slot(canvasElement, 'cost-section');
    await expect(cost).toHaveTextContent('Not recorded yet');
    await expect(cost).not.toHaveTextContent('$');
    await expect(within(canvasElement).getByText('Spend by month lands here')).toBeVisible();
    await expect(within(cost).queryByRole('link', { name: /Ledger/ })).toBeNull();
  },
};
export const CostEmptyLight: Story = { ...CostEmpty, globals: { surface: 'admin', mode: 'light' } };

/**
 * A viewer without `machinery.read` (a moderator): the block and its stat withheld — nothing read,
 * no dollar, no link — their columns kept so the feed stays on its line, as the Machinery card is.
 */
export const CostWithheld: Story = {
  args: { data: HOME_MODERATOR },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="cost-section"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="monthly-spend"]')).toBeNull();
    await expect(slot(canvasElement, 'cost-withheld')).toBeInTheDocument();
    await expect(canvasElement).not.toHaveTextContent('$');
    await expect(within(canvasElement).queryByRole('link', { name: /Ledger/ })).toBeNull();
  },
};
export const CostWithheldLight: Story = {
  ...CostWithheld,
  globals: { surface: 'admin', mode: 'light' },
};

/** The ledger's read failed with nothing held: its toast said elsewhere; the place empty, no zero. */
export const CostFailed: Story = {
  args: { data: { ...HOME, cost: 'failed' } },
  play: async ({ canvasElement }) => {
    const cost = slot(canvasElement, 'cost-section');
    await expect(cost).toHaveAttribute('data-state', 'failed');
    await expect(cost).not.toHaveTextContent('$');
    await expect(cost).not.toHaveTextContent('Not recorded yet');
  },
};
export const CostFailedLight: Story = {
  ...CostFailed,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * The page fits the screen: the lower half runs to the page's foot and the feed scrolls inside it,
 * so the frame never scrolls.
 */
export const FitsTheScreen: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const main = slot(canvasElement, 'shell-main').getBoundingClientRect();
    const home = slot(canvasElement, 'overview-home').getBoundingClientRect();
    await expect(home.bottom).toBeLessThanOrEqual(main.bottom + JUNCTION_TOLERANCE_PX);
    const feed = slot(canvasElement, 'audit-feed').getBoundingClientRect();
    await expect(feed.bottom).toBeLessThanOrEqual(main.bottom + JUNCTION_TOLERANCE_PX);
  },
};
