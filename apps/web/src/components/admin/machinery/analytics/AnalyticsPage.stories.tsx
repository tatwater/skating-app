import { ANALYTICS_ROLLUP_JOB } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { SCHEDULE_ONLY } from '../words/machineryWords';
import { AnalyticsBoard } from './analyticsBoard';
import {
  CAPPED_CATALOG,
  CAPPED_RUNS,
  FAILED_CATALOG,
  FAILED_RUNS,
  NO_ROLLUP_CATALOG,
  PRUNE_CUT_OFF_SUMMARY,
  QUIET_RUNS,
  R2_REFUSED_CATALOG,
  R2_REFUSED_RUNS,
  ROLLUP_RETRYING_SUMMARY,
  WAITING_CATALOG,
  WAITING_RUNS,
} from './analyticsFixtures';
import * as A from './analyticsWords';

/**
 * Machinery › Analytics (board 6.8) in the console's frame at the board's size (1440 × 2120), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York; 18:12 UTC): *What we track* chosen (the
 * board's default) with the head's four tiles; the rollup's detail (6.8 | Rollup) on a quiet run,
 * a run still waiting on its parts, one with a failed part of ours and two that never reported
 * back, an R2 reading refused on an OK run, scans at their caps; a prune run cut off; a read
 * failure's toast; a rollup not yet recorded; in both modes, and at a phone's 360. *What we track*
 * and the *By hand* details are W-B's panes in their slots. Counts and kinds only.
 */
const meta = {
  title: 'Admin/Machinery/Analytics',
  component: AnalyticsBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AnalyticsBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const pageOf = (root: ParentNode) => slot(root, 'analytics-page');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;
const rollup = { initialSearch: { job: ANALYTICS_ROLLUP_JOB } } as const;

/** Nothing about the ice, no dollar, no decision number or phase token. */
async function plainPage(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
  await expect(root).not.toHaveTextContent(/\bD\d{2,3}\b|§|B01-/);
}

/** Nothing red on the page outside the shared runs list (Health's verdicts are the only red). */
async function noRed(root: HTMLElement) {
  const red = [...root.querySelectorAll<HTMLElement>('.text-bad, .bg-bad, [data-tone="bad"]')]
    .filter((el) => el.closest('[data-slot="cron-runs-pane"]') === null)
    .map((el) => el.dataset.slot ?? el.className);
  await expect(red).toEqual([]);
}

/** 6.8: the head's four tiles, the list's sections, *What we track* chosen. */
export const WhatWeTrack: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent(A.TITLE);
    await expect(slot(canvasElement, 'analytics-kicker')).toHaveTextContent('5 crons · on Convex');
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EDT');
    await expect(slot(canvasElement, 'tile-metrics')).toHaveTextContent(
      '4435 rolled up · 2 swept weekly · 1 read daily · 5 counted as they happen · 1 catalog',
    );
    await expect(slot(canvasElement, 'tile-rolled')).toHaveTextContent(
      '14:10Today and yesterday, UTC · 35 metrics',
    );
    await expect(slot(canvasElement, 'tile-coverage')).toHaveTextContent(
      'Saturday 01:00Next run · 24,953 listed bodies · 5 states',
    );
    await expect(slot(canvasElement, 'tile-edh')).toHaveTextContent('0 %Measured Mon 3 Aug, UTC');
    const list = within(slot(canvasElement, 'analytics-list'));
    await expect(list.getByRole('option', { name: /What we track/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(slot(canvasElement, 'tracking-sub')).toHaveTextContent('44 metrics');
    await expect(all(canvasElement, 'cron-row-note').map((n) => n.textContent)).toEqual([
      '35 metrics in 27 parts',
      A.CARDS_NOTE,
      '2 metrics',
      'kept 180 days',
      A.CLIENT_SIGNALS_NOTE,
    ]);
    await expect(all(canvasElement, 'by-hand-chip').map((c) => c.textContent)).toEqual([
      A.CHIP_CONVEX_RUN,
      A.CHIP_LOCAL,
    ]);
    // No *Backfill 30 days*, no last-backfill date, no *Tuning →*, no next-run clock on the rollup.
    await expect(canvasElement).not.toHaveTextContent(/Backfill 30 days|Tuning →|next 20:10/);
    await expect(slot(canvasElement, 'by-hand-when')).toHaveTextContent(A.BY_HAND);
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const WhatWeTrackLight: Story = { ...WhatWeTrack, ...light };

/** A metric opened from the URL: its row expanded in *What we track*, its 14 UTC days drawn. */
export const MetricOpen: Story = {
  args: { initialSearch: { metric: 'reports_created' } },
  play: async ({ canvasElement }) => {
    const pane = slot(canvasElement, 'tracking-pane');
    const open = slot(pane, 'metric-open');
    await expect(open).toHaveAttribute('data-metric', 'reports_created');
    await waitFor(() => expect(all(open, 'metric-day')).toHaveLength(14));
    await expect(all(open, 'metric-day').at(-1)).toHaveAttribute('data-date', '2026-10-14');
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const MetricOpenLight: Story = { ...MetricOpen, ...light };

/** The open metric's 14 days failed: the pane's toast, the days held, never drawn as empty. */
export const MetricTrendFailed: Story = {
  args: { initialSearch: { metric: 'reports_created' }, trend: 'failed' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toBeInTheDocument(),
    );
    await expect(slot(canvasElement, 'metric-days-held')).toHaveAttribute('data-state', 'failed');
    await expect(all(canvasElement, 'metric-day')).toHaveLength(0);
  },
};

/** The 3DHP catalog's *By hand* row chosen: its releases and the laptop's command, no button. */
export const CatalogRow: Story = {
  args: { initialSearch: { show: 'catalog' } },
  play: async ({ canvasElement }) => {
    const list = within(slot(canvasElement, 'analytics-list'));
    await expect(list.getByRole('option', { name: /Measure the 3DHP catalog/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const detail = slot(canvasElement, 'catalog-measure');
    await waitFor(() => expect(all(detail, 'catalog-release').length).toBeGreaterThan(0));
    await expect(slot(detail, 'catalog-how')).toBeVisible();
    await expect(within(detail).queryByRole('button', { name: /measure/i })).toBeNull();
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const CatalogRowLight: Story = { ...CatalogRow, ...light };

/** The catalog's history failed: held, never *Not measured yet*. */
export const CatalogRowFailed: Story = {
  args: { initialSearch: { show: 'catalog' }, history: { kind: 'failed' } },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'catalog-held')).toHaveAttribute('data-state', 'failed');
    await expect(canvasElement.querySelector('[data-slot="catalog-never"]')).toBeNull();
  },
};

/** Stale and short metrics: *What we track*'s row says how many, amber, never red. */
export const StaleAndPartial: Story = {
  args: { catalog: CAPPED_CATALOG, rollupRuns: CAPPED_RUNS },
  play: async ({ canvasElement }) => {
    const sub = slot(canvasElement, 'tracking-sub');
    await expect(sub).toHaveTextContent('44 metrics · 2 stale · 2 partial');
    await expect(within(sub).getByText('2 stale')).toHaveClass('text-warn');
    await expect(slot(canvasElement, 'tracking-square')).toHaveAttribute('data-tone', 'warn');
    await noRed(canvasElement);
  },
};
export const StaleAndPartialLight: Story = { ...StaleAndPartial, ...light };

/** 6.8 | Rollup: its stats, its 27 parts, its runs, and Health's *Run now*. */
export const Rollup: Story = {
  args: rollup,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'detail-title')).toHaveTextContent('Roll up operator metrics');
    await expect(slot(canvasElement, 'detail-schedule')).toHaveTextContent(
      'Every 6 hours · last 14:10',
    );
    await expect(slot(canvasElement, 'stat-reported')).toHaveTextContent(/27\s*of 27/);
    await expect(slot(canvasElement, 'stat-reported')).toHaveTextContent('Done in');
    await expect(slot(canvasElement, 'stat-parts')).toHaveTextContent(
      '18 by the day · 9 right now',
    );
    // A dated part writes its metrics for both days: 56 rows of the 35 metrics.
    await expect(slot(canvasElement, 'stat-metrics')).toHaveTextContent('56');
    await expect(slot(canvasElement, 'stat-caps')).toHaveTextContent(/0\s*of 78 scans/);
    const parts = all(canvasElement, 'rollup-part');
    await expect(parts).toHaveLength(27);
    await expect(parts.every((p) => p.dataset.state === 'ok')).toBe(true);
    await expect(slot(canvasElement, 'rollup-parts')).toHaveTextContent('Tue 13 Oct');
    await expect(slot(canvasElement, 'rollup-parts')).toHaveTextContent(A.RIGHT_NOW);
    await expect(within(canvasElement).getByRole('button', { name: /Run now/ })).toBeVisible();
    await expect(canvasElement).not.toHaveTextContent(/Backfill 30 days|next 20:10/);
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const RollupLight: Story = { ...Rollup, ...light };

/** A run still waiting on three parts: *Waiting on 3 parts*, the parts in so far. */
export const RollupWaiting: Story = {
  args: { ...rollup, catalog: WAITING_CATALOG, rollupRuns: WAITING_RUNS },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'stat-reported')).toHaveTextContent(/24\s*of 27/);
    await expect(slot(canvasElement, 'stat-reported')).toHaveTextContent('Waiting on 3 parts');
    await expect(all(canvasElement, 'rollup-part')).toHaveLength(24);
    await noRed(canvasElement);
  },
};

/**
 * A part of ours failed (Health: *retrying*, amber) and two never reported back: the failed part
 * says its class, amber; *Stopped waiting on 2 parts…* amber on the run.
 */
export const RollupFailedPart: Story = {
  args: {
    ...rollup,
    summary: ROLLUP_RETRYING_SUMMARY,
    catalog: FAILED_CATALOG,
    rollupRuns: FAILED_RUNS,
  },
  play: async ({ canvasElement }) => {
    const failed = must(canvasElement.querySelector<HTMLElement>('[data-state="failed"]'));
    await expect(failed).toHaveAttribute('data-tone', 'warn');
    await expect(slot(failed, 'part-outcome')).toHaveTextContent('Failed · TooManyDocumentsRead');
    await expect(slot(failed, 'part-outcome')).toHaveClass('text-warn');
    const reported = slot(canvasElement, 'stat-reported');
    await expect(reported).toHaveTextContent(
      'Stopped waiting on 2 parts of this rollup that never reported back',
    );
    await expect(slot(reported, 'value')).toHaveAttribute('data-tone', 'warn');
    await expect(slot(canvasElement, 'detail-state')).toHaveTextContent(/retrying/i);
    await expect(slot(canvasElement, 'cron-square')).toHaveAttribute('data-tone', 'warn');
    await noRed(canvasElement);
  },
};
export const RollupFailedPartLight: Story = { ...RollupFailedPart, ...light };

/** Cloudflare refused the R2 reading: the service's trouble, amber, the run still OK. */
export const R2Refused: Story = {
  args: { ...rollup, catalog: R2_REFUSED_CATALOG, rollupRuns: R2_REFUSED_RUNS },
  play: async ({ canvasElement }) => {
    const r2 = must(canvasElement.querySelector<HTMLElement>('[data-link="r2Storage"]'));
    await expect(r2).toHaveAttribute('data-state', 'outside');
    await expect(slot(r2, 'part-outcome')).toHaveTextContent(
      'Reading not recorded: refused (HTTP 403)',
    );
    await expect(slot(r2, 'part-outcome')).not.toHaveTextContent(/Failed/);
    await expect(all(canvasElement, 'rollup-part')).toHaveLength(28);
    await expect(slot(canvasElement, 'detail-state')).toHaveTextContent('On time');
    await noRed(canvasElement);
  },
};
export const R2RefusedLight: Story = { ...R2Refused, ...light };

/** Two scans at their caps: the parts read partial, the caps tile amber, *fullest at 100 %*. */
export const CappedScans: Story = {
  args: { ...rollup, catalog: CAPPED_CATALOG, rollupRuns: CAPPED_RUNS },
  play: async ({ canvasElement }) => {
    const capped = all(canvasElement, 'rollup-part').filter((p) => p.dataset.state === 'partial');
    await expect(capped.map((p) => p.dataset.link)).toEqual(['pulse', 'stripCoverage']);
    await expect(slot(capped[1] as HTMLElement, 'part-outcome')).toHaveTextContent(
      '1 metric written short',
    );
    await expect(slot(capped[0] as HTMLElement, 'part-outcome')).toHaveTextContent(
      '1 scan stopped at the cap',
    );
    await expect(slot(canvasElement, 'stat-caps')).toHaveTextContent('Fullest at 100 %');
    await expect(slot(canvasElement, 'stat-metrics')).toHaveTextContent('1 metric written short');
    await noRed(canvasElement);
  },
};

/** A run whose parts haven't reported yet: said in words, never an empty table. */
export const RollupNoPartYet: Story = {
  args: {
    ...rollup,
    catalog: {
      ...WAITING_CATALOG,
      lastRollup: {
        ...(WAITING_CATALOG.lastRollup as NonNullable<typeof WAITING_CATALOG.lastRollup>),
        links: [],
      },
    },
    rollupRuns: WAITING_RUNS,
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'rollup-parts-none')).toHaveTextContent(A.NO_PART_YET);
    await expect(all(canvasElement, 'rollup-part')).toHaveLength(0);
  },
};

/** Before the first recorded rollup: its parts say so, its stats a dash. */
export const NoRollupYet: Story = {
  args: { ...rollup, catalog: NO_ROLLUP_CATALOG, rollupRuns: [] },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'rollup-parts-none')).toHaveTextContent(A.NO_ROLLUP_YET);
    await expect(slot(canvasElement, 'stat-parts')).toHaveTextContent(A.UNKNOWN);
  },
};

/** The client-signal prune's newest run was cut off: amber on its row, its bar says why it can't run. */
export const PruneCutOff: Story = {
  args: {
    summary: PRUNE_CUT_OFF_SUMMARY,
    pruneCutOff: true,
    initialSearch: { job: 'prune client signal events' },
  },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('option', { name: /Prune client signal events/ });
    await expect(slot(row, 'cron-square')).not.toHaveAttribute('data-tone', 'quiet');
    await expect(slot(canvasElement, 'stat-lastRun')).toHaveTextContent(/Cut off/i);
    await expect(slot(canvasElement, 'family-actions')).toHaveTextContent(
      `${SCHEDULE_ONLY} · ${A.SCHEDULE_ONLY_REASON['prune client signal events']}`,
    );
    await expect(slot(canvasElement, 'stat-kept')).toHaveTextContent(/2\s*days/);
  },
};
export const PruneCutOffLight: Story = { ...PruneCutOff, ...light };

/** `catalog` failed: a toast with *Try again*; its tiles skeletons, never a zero, never inline. */
export const ReadFailure: Story = {
  args: { failed: 'catalog' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        A.CATALOG_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'tile-edh')).toHaveAttribute('aria-busy', 'true');
    await expect(slot(canvasElement, 'tracking-sub')).toHaveTextContent(/^44 metrics$/);
    await expect(slot(canvasElement, 'tracking-when')).toHaveTextContent(A.UNKNOWN);
    await expect(canvasElement).not.toHaveTextContent(A.CATALOG_FAILED);
    await expect(canvasElement).not.toHaveTextContent(/0 stale|Never/);
  },
};
export const ReadFailureLight: Story = { ...ReadFailure, ...light };

/** A phone: the list, a row chosen takes the page with *Back to the jobs*; nothing sideways. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(
      within(canvasElement).getByRole('option', { name: /Roll up operator metrics/ }),
    );
    await within(canvasElement).findByRole('button', { name: A.BACK_TO_LIST });
    await expect(slot(canvasElement, 'rollup-parts')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(within(canvasElement).getByRole('button', { name: A.BACK_TO_LIST }));
    await waitFor(() => expect(slot(canvasElement, 'analytics-list')).toBeVisible());
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** The rollup on a phone: its parts fold under each part; its runs fit. */
export const RollupPhone: Story = {
  args: { ...phone, ...rollup, rollupRuns: QUIET_RUNS },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await expect(slot(canvasElement, 'rollup-parts')).toBeVisible();
  },
};
export const RollupPhoneLight: Story = { ...RollupPhone, ...light };
