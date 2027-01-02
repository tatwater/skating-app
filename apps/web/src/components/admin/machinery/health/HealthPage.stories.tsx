import { healthVerdict } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';

import { centsWords } from '../frame/ledgerFrame';
import { EMPTY_LEDGER, FILLED_LEDGER } from '../ledger/ledgerFixtures';
import { HealthBoard, type HealthCalls } from './healthBoard';
import {
  CAPPED_SUMMARY,
  healthMetersFixture,
  healthWeekFixture,
  LEDGER_LIMITS_ONLY,
  LEDGER_PRICES_ONLY,
  NO_TIER_SUMMARY,
  NOT_HERE_SUMMARY,
  NOTHING_SUMMARY,
  OK_LANES,
  OK_SUMMARY,
  OK_WEEK,
  PRODUCTION_ONLY,
  SWEEP_UNRUN_SUMMARY,
} from './healthFixtures';

/**
 * Board 6.0 — Machinery › Health in the console's frame at 1440 × 1560, on the cron pieces' clock
 * (14:12 on Wed 14 Oct 2026, New York): the sidebar with *Health* under *Machinery*, the head and its
 * two callouts, *Needs a look* beside the seven days of bars, the thirteen heartbeats, the quotas (dollars only
 * once a ledger's totals are handed in: the *Quotas* stories), and every job by family. Every state the brief lists, each dark and light: the board's
 * busy day, all on time, nothing recorded yet, a failed read, a capped count, the runs drawer with
 * *Run now* pressable and refused, and a moderator without `machinery.crons`. The busy day is the
 * render-compare frame beside the board.
 */
const meta = {
  title: 'Admin/Machinery/Health',
  component: HealthBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {},
} satisfies Meta<typeof HealthBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const LIGHT = { surface: 'admin', mode: 'light' } as const;
const four = { parameters: { fourUp: true } } as const;
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];

/** The board's busy day. */
export const BusyDay: Story = {
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Health');
    await expect(slot(canvasElement, 'health-kicker')).toHaveTextContent(
      '63 crons on Convex · 5 by hand · live',
    );
    // The zone, once in the head; the bars say their days are UTC days themselves.
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EDT');
    await expect(canvasElement).toHaveTextContent('Failures · 7 UTC days');
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent(
      '1 stalled · 2 failed · 1 parked',
    );
    await expect(slot(canvasElement, 'health-retrying')).toHaveTextContent(
      '1 late · 1 retrying · 1 retried',
    );
    // Needs a look: red first, oldest first; a parked row carries Run now.
    const rows = slots(canvasElement, 'health-look-row');
    await expect(rows.map((r) => r.dataset.tone)).toEqual([
      'red',
      'red',
      'red',
      'red',
      'amber',
      'amber',
      'amber',
    ]);
    const flush = must(rows.find((r) => r.dataset.key === 'flush notification queue'));
    await expect(within(flush).getByRole('button', { name: 'Run now' })).toBeEnabled();
    // Seven bars, the oldest no record; thirteen heartbeats; three quotas, no dollars.
    const bars = slots(canvasElement, 'health-bar');
    await expect(bars).toHaveLength(7);
    await expect(must(bars[0]).dataset.recorded).toBeUndefined();
    await expect(slots(canvasElement, 'health-cell')).toHaveLength(13);
    await expect(slot(canvasElement, 'health-quota-fly')).toHaveTextContent('38');
    await expect(canvasElement).not.toHaveTextContent('$');
    // The Cost ledger's lane is in the sidebar; no dollar is drawn while no ledger totals are handed in.
    await expect(
      within(canvasElement).getByRole('navigation', { name: 'Machinery' }),
    ).toHaveTextContent('Cost ledger');
    // Every job: 63 crons, the two laptop runs and the three passes owed; every family links its
    // page (the four last since B01-8i).
    await expect(slots(canvasElement, 'health-job-row')).toHaveLength(68);
    // The passes a campaign owes: quiet, waiting on you, each opening the campaign's page.
    const machine = must(
      canvasElement.querySelector<HTMLElement>(
        '[data-slot="health-family"][data-family="onYourMachine"]',
      ),
    );
    const owed = slots(machine, 'health-job-row').filter((r) => r.dataset.job?.startsWith('owed:'));
    await expect(owed.map((r) => r.dataset.tone)).toEqual(['quiet', 'quiet', 'quiet']);
    await expect(owed.map((r) => slot(r, 'health-job-link').textContent)).toEqual([
      'Prune floor',
      'Seed standing',
      'Retire absorbed',
    ]);
    for (const r of owed) {
      // The board's anchors are story hashes (`#` + the console's path).
      await expect(slot(r, 'health-job-link').closest('[href]')?.getAttribute('href')).toBe(
        '#/admin/machinery/corpus?run=run_campaign_a07a',
      );
      await expect(slot(r, 'health-job-word')).toHaveTextContent('waiting on you');
    }
    await expect(slot(must(owed[2]), 'health-job-when')).toHaveTextContent('—');
    await expect(slots(canvasElement, 'health-family-link').map((a) => a.textContent)).toEqual([
      'Weather→',
      'Imagery→',
      'Notifications→',
      'Rollovers→',
      'Analytics→',
      'Retention→',
      'Privacy→',
      'Lists→',
      'People→',
      'Geometry→',
      'Lake cams→',
    ]);
    // Nothing on the page says anything about the ice (D3).
    await expect(canvasElement).not.toHaveTextContent(/\b(ice|frozen|safe|skateable)\b/i);
    expectNoSidewaysScroll(canvasElement);
  },
};
/** The busy day on a phone: one column, the heartbeats two to a row. */
export const BusyDayAtPhone: Story = {
  args: { className: 'h-[52.75rem] w-[24.375rem]' },
  play: async ({ canvasElement }) => {
    const cells = slots(canvasElement, 'health-cell');
    await expect(cells).toHaveLength(13);
    // Every name has its room, and nothing in the head runs off the side.
    for (const cell of cells) await expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth);
    const edge = slot(canvasElement, 'health-page').getBoundingClientRect().right;
    for (const name of ['health-needs-hand', 'health-retrying'])
      await expect(slot(canvasElement, name).getBoundingClientRect().right).toBeLessThan(edge);
    await expect(slot(canvasElement, 'health-heartbeats')).toHaveTextContent('Heartbeats');
    expectNoSidewaysScroll(canvasElement);
  },
};
export const BusyDayLight: Story = { globals: LIGHT };
export const BusyDayFourUp: Story = { name: 'Busy day · four-up', ...four };

const FLY_OCTOBER = FILLED_LEDGER.totals.thisMonth.find((c) => c.column === 'fly');

/**
 * *Quotas & spend* with the filled ledger, for an editor — the render-compare frame beside board 6.0's
 * section: typed day limits on Open-Meteo and ORS, R2 priced with a reading, Fly's October dollars
 * over its machine-minutes, *Cost ledger →* on the head, and when the rollup last changed a month.
 */
export const QuotasPriced: Story = {
  args: { ledger: FILLED_LEDGER.totals },
  play: async ({ canvasElement }) => {
    const quotas = slot(canvasElement, 'health-quotas');
    await expect(quotas).toHaveTextContent('Quotas & spend');
    await expect(slot(quotas, 'health-cost-ledger')).toHaveTextContent('Cost ledger');
    await expect(slot(quotas, 'health-quota-open-meteo')).toHaveTextContent('Of 10,000 free a day');
    await expect(slot(quotas, 'health-meter')).toBeInTheDocument();
    await expect(slot(quotas, 'health-quota-ors')).toHaveTextContent('Of 2,000 free a day');
    await expect(slot(quotas, 'health-quota-fly')).toHaveTextContent('Fly · October');
    await expect(slot(quotas, 'health-quota-fly')).toHaveTextContent(
      centsWords(must(FLY_OCTOBER).countedCents),
    );
    // The cell reads Cloudflare's whole column, so it is named for Cloudflare; the meter stays R2's.
    await expect(slot(quotas, 'health-quota-r2')).toHaveTextContent('Cloudflare · October');
    await expect(slot(quotas, 'health-quota-r2')).not.toHaveTextContent('R2 · October');
    await expect(slot(quotas, 'health-quota-r2')).toHaveTextContent('GB stored');
    await expect(slot(quotas, 'health-quotas-fresh')).toHaveTextContent(
      'Dollars from the six-hourly rollup · last changed',
    );
    // No invented limit, and nothing about the ice.
    await expect(quotas).not.toHaveTextContent('7,000');
    await expect(canvasElement).not.toHaveTextContent(/\b(ice|frozen|safe|skateable)\b/i);
    // The lane's tail: the season's dollars.
    await expect(
      within(canvasElement).getByRole('navigation', { name: 'Machinery' }),
    ).toHaveTextContent(centsWords(must(FILLED_LEDGER.totals.totals).countedCents));
    expectNoSidewaysScroll(canvasElement);
  },
};
export const QuotasPricedLight: Story = { ...QuotasPriced, globals: LIGHT };

/** Nothing priced and no limit typed: the quantities alone, *No free limit entered*, never a `$0`. */
export const QuotasUnpriced: Story = {
  args: { ledger: EMPTY_LEDGER.totals },
  play: async ({ canvasElement }) => {
    const quotas = slot(canvasElement, 'health-quotas');
    await expect(quotas).toHaveTextContent('Quotas & spend');
    await expect(quotas).not.toHaveTextContent('$');
    await expect(slot(quotas, 'health-quota-open-meteo')).toHaveTextContent(
      'No free limit entered · Enter one',
    );
    await expect(slot(quotas, 'health-quota-ors')).toHaveTextContent(
      'No free limit entered · Enter one',
    );
    await expect(slots(quotas, 'health-meter')).toHaveLength(0);
    await expect(slot(quotas, 'health-quota-fly')).toHaveTextContent('38');
    // The lane's tail: nothing yet, never $0.00.
    await expect(
      within(canvasElement).getByRole('navigation', { name: 'Machinery' }),
    ).toHaveTextContent('nothing yet');
  },
};
export const QuotasUnpricedLight: Story = { ...QuotasUnpriced, globals: LIGHT };

/** Limits typed, nothing priced: the bars, no dollar. */
export const QuotasLimitsOnly: Story = {
  args: { ledger: LEDGER_LIMITS_ONLY },
  play: async ({ canvasElement }) => {
    const quotas = slot(canvasElement, 'health-quotas');
    await expect(slot(quotas, 'health-quota-ors')).toHaveTextContent('Of 2,000 free a day');
    await expect(quotas).not.toHaveTextContent('$');
  },
};
export const QuotasLimitsOnlyLight: Story = { ...QuotasLimitsOnly, globals: LIGHT };

/** Prices and no limit typed: the dollars, and each meter's count alone. */
export const QuotasPricesNoLimits: Story = {
  args: { ledger: LEDGER_PRICES_ONLY },
  play: async ({ canvasElement }) => {
    const quotas = slot(canvasElement, 'health-quotas');
    await expect(slot(quotas, 'health-quota-fly')).toHaveTextContent('$');
    await expect(slot(quotas, 'health-quota-open-meteo')).toHaveTextContent(
      'No free limit entered',
    );
  },
};
export const QuotasPricesNoLimitsLight: Story = { ...QuotasPricesNoLimits, globals: LIGHT };

/**
 * A viewer the ledger's dollars are withheld from: *Quotas*, the quantities, no dollar, no *Cost
 * ledger →* — even with totals at hand.
 */
export const QuotasWithheld: Story = {
  args: { ledger: FILLED_LEDGER.totals, ledgerAccess: 'withheld' },
  play: async ({ canvasElement }) => {
    const quotas = slot(canvasElement, 'health-quotas');
    await expect(quotas).not.toHaveTextContent('Quotas & spend');
    await expect(quotas).not.toHaveTextContent('$');
    await expect(canvasElement.querySelector('[data-slot="health-cost-ledger"]')).toBeNull();
    await expect(slot(quotas, 'health-quota-fly')).toHaveTextContent('38');
  },
};
export const QuotasWithheldLight: Story = { ...QuotasWithheld, globals: LIGHT };

/** Every cron on time: nothing needs a look, both callouts *None*, the week quiet. */
export const AllOk: Story = {
  args: { summary: OK_SUMMARY, lanes: OK_LANES, week: OK_WEEK },
  play: async ({ canvasElement }) => {
    await expect(slots(canvasElement, 'health-look-row')).toHaveLength(0);
    await expect(slot(canvasElement, 'health-nothing')).toHaveTextContent('Nothing needs a look');
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('None');
    await expect(slot(canvasElement, 'health-retrying')).toHaveTextContent('None');
  },
};
export const AllOkLight: Story = { ...AllOk, globals: LIGHT };

/**
 * **A deployment that doesn't write the shared data** (B07 §2.3: dev after the cutover): its
 * production-only jobs read *not run here* in *Every job*, none of them late, failed or stalled, and
 * nothing needs a look; the head's note says where the shared data is written.
 */
export const NotRunHere: Story = {
  args: { summary: NOT_HERE_SUMMARY, lanes: OK_LANES, week: OK_WEEK },
  play: async ({ canvasElement }) => {
    await expect(slots(canvasElement, 'health-look-row')).toHaveLength(0);
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('None');
    await expect(slot(canvasElement, 'health-retrying')).toHaveTextContent('None');
    await expect(slot(canvasElement, 'health-shared-data')).toHaveTextContent(
      'This deployment doesn’t write the shared data',
    );
    const rows = slots(canvasElement, 'health-job-row');
    for (const job of PRODUCTION_ONLY) {
      const row = rows.find((r) => r.dataset.job === job);
      if (row === undefined) continue;
      await expect(slot(row, 'health-job-word')).toHaveTextContent('not run here');
      await expect(row).not.toHaveTextContent(/Late|Failed|Stalled/);
    }
    await expect(
      rows.filter((r) => r.textContent?.includes('not run here')).length,
    ).toBeGreaterThan(0);
  },
};
export const NotRunHereLight: Story = { ...NotRunHere, globals: LIGHT };

/**
 * **A deployment that states no tier** (B07 §2.3): its production-only jobs read *not run here* as
 * on dev after the cutover, but the head's note is red and names the variable, so a missing or
 * misspelled `DEPLOYMENT_TIER` can't pass for production's turn — and it is one item needing a
 * hand: a red row in *Needs a look* opening Imagery, counted in the callout (and so the rail's
 * badge and the Overview card, which draw the same count).
 */
export const NoTier: Story = {
  args: { summary: NO_TIER_SUMMARY, lanes: OK_LANES, week: OK_WEEK },
  play: async ({ canvasElement }) => {
    const note = slot(canvasElement, 'health-shared-data');
    await expect(note).toHaveTextContent('DEPLOYMENT_TIER is missing');
    await expect(note.dataset.tone).toBe('bad');
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('1 no tier set');
    const look = slots(canvasElement, 'health-look-row');
    await expect(look).toHaveLength(1);
    const row = must(look[0]);
    await expect(row.dataset.tone).toBe('red');
    await expect(row).toHaveTextContent('This deployment’s tier');
    await expect(row).toHaveTextContent('DEPLOYMENT_TIER isn’t set right here');
    const rows = slots(canvasElement, 'health-job-row');
    await expect(
      rows.filter((r) => r.textContent?.includes('not run here')).length,
    ).toBeGreaterThan(0);
  },
};
export const NoTierLight: Story = { ...NoTier, globals: LIGHT };

/**
 * **A summer aerial build that refused** (D370): Health's row for it says *Refused*, as the build page
 * and the sidebar's lane do — red, a person's to look at, the rail's count — never *Failed*.
 */
export const AerialRefused: Story = {
  args: {
    summary: {
      ...OK_SUMMARY,
      aerial: {
        runId: 'run_assemble_refused' as never,
        label: 'assemble naip-20261201',
        verdict: healthVerdict('refused'),
        at: OK_SUMMARY.answeredAt - 6 * 60_000,
      },
    },
    lanes: { ...OK_LANES, aerial: { state: 'refused', at: OK_SUMMARY.answeredAt - 6 * 60_000 } },
    week: OK_WEEK,
  },
  play: async ({ canvasElement }) => {
    const rows = slots(canvasElement, 'health-look-row');
    await expect(rows).toHaveLength(1);
    const row = must(rows[0]);
    await expect(row).toHaveTextContent('Summer aerial · assemble naip-20261201');
    await expect(row).toHaveTextContent('Refused');
    await expect(row).toHaveTextContent('its reason is on the build page');
    await expect(row).not.toHaveTextContent(/failed|slower/i);
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('1');
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('button', { name: /^Summer aerial/ });
    await expect(lane).toHaveTextContent('refused');
  },
};
export const AerialRefusedLight: Story = { ...AerialRefused, globals: LIGHT };

/**
 * **A summer aerial build whose verify's checks failed** (D370): Health's row says *Checks failed*,
 * as the build page and the sidebar's lane do — red, a person's to look at, the rail's count — and
 * points at the report, never a bare *Failed* (a verify that crashed) or *slower than usual*.
 */
export const AerialChecksFailed: Story = {
  args: {
    summary: {
      ...OK_SUMMARY,
      aerial: {
        runId: 'run_verify_checks' as never,
        label: 'verify naip-20261201',
        verdict: healthVerdict('checksFailed'),
        at: OK_SUMMARY.answeredAt - 6 * 60_000,
      },
    },
    lanes: {
      ...OK_LANES,
      aerial: { state: 'checksFailed', at: OK_SUMMARY.answeredAt - 6 * 60_000 },
    },
    week: OK_WEEK,
  },
  play: async ({ canvasElement }) => {
    const rows = slots(canvasElement, 'health-look-row');
    await expect(rows).toHaveLength(1);
    const row = must(rows[0]);
    await expect(row).toHaveTextContent('Summer aerial · verify naip-20261201');
    await expect(row).toHaveTextContent('Checks failed');
    await expect(row).toHaveTextContent('the report is on the build page');
    await expect(row).not.toHaveTextContent(/(?<!Checks )failed|slower/i);
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('1');
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('button', { name: /^Summer aerial/ });
    await expect(lane).toHaveTextContent('checks failed');
  },
};
export const AerialChecksFailedLight: Story = { ...AerialChecksFailed, globals: LIGHT };

/**
 * **A cron that never ran since recording began** (Ma157): the coverage sweep, past its first
 * Saturday 05:00 since its stamp — amber *late*, its line saying it hasn't run, never a last tick.
 */
export const NeverRanSinceRecording: Story = {
  args: { summary: SWEEP_UNRUN_SUMMARY, lanes: OK_LANES, week: OK_WEEK },
  play: async ({ canvasElement }) => {
    const rows = slots(canvasElement, 'health-look-row');
    await expect(rows).toHaveLength(1);
    const row = must(rows[0]);
    await expect(row).toHaveTextContent('Sweep water-body coverage');
    await expect(row).toHaveTextContent('Late');
    await expect(row).toHaveTextContent('Hasn’t run since recording began');
    await expect(row).not.toHaveTextContent(/Last tick/);
    await expect(slot(canvasElement, 'health-retrying')).toHaveTextContent('1');
    await expect(slot(canvasElement, 'health-needs-hand')).toHaveTextContent('None');
  },
};
export const NeverRanSinceRecordingLight: Story = { ...NeverRanSinceRecording, globals: LIGHT };

/** Nothing recorded yet: every cron *not recorded yet*, six days of no record, nothing metered. */
export const NothingRecorded: Story = {
  args: {
    summary: NOTHING_SUMMARY,
    lanes: {},
    week: healthWeekFixture(),
    meters: healthMetersFixture(),
    openMeteoToday: null,
    openMeteoHistory: null,
  },
  play: async ({ canvasElement }) => {
    const words = slots(canvasElement, 'health-job-word');
    await expect(words).toHaveLength(63);
    for (const w of words) await expect(w).toHaveTextContent('not recorded yet');
    await expect(
      slots(canvasElement, 'health-bar').filter((b) => b.dataset.recorded === undefined),
    ).toHaveLength(6);
    await expect(slot(canvasElement, 'health-quota-fly')).toHaveTextContent(
      'Nothing cut this season yet',
    );
  },
};
export const NothingRecordedLight: Story = { ...NothingRecorded, globals: LIGHT };

/** The page's reads failed: their toasts said; the bars' place empty, no number drawn as current. */
export const FailedRead: Story = {
  args: { failed: ['week', 'meters', 'openMeteo'] },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body).toHaveTextContent('Couldn’t load the last seven days'),
    );
    await expect(document.body).toHaveTextContent('Couldn’t load the quotas');
    await expect(slot(canvasElement, 'health-bars-failed')).toBeInTheDocument();
    await expect(slot(canvasElement, 'health-quota-ors')).toHaveTextContent('—');
    // An unread meter never reads as nothing cut.
    await expect(slot(canvasElement, 'health-quota-fly')).not.toHaveTextContent('Nothing cut');
    // The summary's sections stay drawn.
    await expect(slots(canvasElement, 'health-look-row')).toHaveLength(7);
  },
};
export const FailedReadLight: Story = { ...FailedRead, globals: LIGHT };

/** A count the summary stopped at: *20+ parked*, with the geometry retry's Run now. */
export const CappedCount: Story = {
  args: { summary: CAPPED_SUMMARY, lanes: OK_LANES, week: OK_WEEK },
  play: async ({ canvasElement }) => {
    const row = must(slots(canvasElement, 'health-look-row')[0]);
    await expect(row).toHaveTextContent('20+ parked · out of tries, needs a person');
    await expect(within(row).getByRole('button', { name: 'Run now' })).toBeEnabled();
  },
};
export const CappedCountLight: Story = { ...CappedCount, globals: LIGHT };

/** The runs drawer on a cron with no page of its own, *Run now* in its foot; a press starts it. */
export const DrawerRunNow: Story = {
  args: { drawerJob: 'retry parked notifications', calls: { sent: [] } },
  play: async ({ canvasElement, args }) => {
    const foot = await waitFor(() =>
      must(
        document.querySelector<HTMLElement>(
          '[data-slot="health-run-now"][data-job="retry parked notifications"]:not([data-size="row"])',
        ),
      ),
    );
    await userEvent.click(foot);
    const calls = args.calls as HealthCalls;
    await waitFor(() => expect(calls.sent).toEqual([{ job: 'retry parked notifications' }]));
    await within(document.body).findByText('Started · Retry parked notifications');
    await expect(canvasElement).toBeInTheDocument();
  },
};
export const DrawerRunNowLight: Story = {
  ...DrawerRunNow,
  args: { drawerJob: 'retry parked notifications', calls: { sent: [] } },
  globals: LIGHT,
};

/** Refused: drawn disabled where the summary knows nothing is parked; a server refusal is a toast. */
export const DrawerRefused: Story = {
  args: {
    summary: OK_SUMMARY,
    lanes: OK_LANES,
    week: OK_WEEK,
    drawerJob: 'retry parked notifications',
  },
  play: async () => {
    const button = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="health-run-now"]')),
    );
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    button.focus();
    await waitFor(() =>
      expect(document.body).toHaveTextContent(
        'Nothing is parked right now, so there’s nothing for it to retry.',
      ),
    );
  },
};
export const DrawerRefusedLight: Story = { ...DrawerRefused, globals: LIGHT };

/** The server turns a press down: one toast in its words, never inline. */
export const RunNowRefusedByServer: Story = {
  args: {
    drawerJob: 'roll up operator metrics',
    refuse: 'It ran 3 minutes ago. Give it a few minutes.',
  },
  play: async () => {
    const button = await waitFor(() =>
      must(
        document.querySelector<HTMLElement>(
          '[data-slot="health-run-now"][data-job="roll up operator metrics"]',
        ),
      ),
    );
    await userEvent.click(button);
    await waitFor(() =>
      expect(
        document.body.querySelector('[data-slot="toast-title"][data-type="bad"]'),
      ).toHaveTextContent('Didn’t start · Roll up operator metrics'),
    );
    await expect(document.body).toHaveTextContent('It ran 3 minutes ago. Give it a few minutes.');
  },
};

/** A moderator (no `machinery.crons`): the whole page, and no Run now anywhere — the drawer has no foot. */
export const Moderator: Story = {
  args: { canCrons: false, drawerJob: 'retry parked notifications' },
  play: async ({ canvasElement }) => {
    await expect(slots(canvasElement, 'health-look-row')).toHaveLength(7);
    await expect(document.querySelector('[data-slot="health-run-now"]')).toBeNull();
  },
};
export const ModeratorLight: Story = { ...Moderator, globals: LIGHT };

/** The page before the console's summary lands. */
export const Loading: Story = { args: { summary: null } };
