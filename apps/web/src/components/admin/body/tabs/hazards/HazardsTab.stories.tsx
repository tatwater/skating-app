import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { computedColor, sameColor } from '@/components/kit/measure';
import { faceLoaded, must } from '@/components/kit/storyKit';
import { ThemePair } from '../../../../../../.storybook/theme';
import { HazardsTabView, type HazardsTabViewProps } from './HazardsTabView';
import {
  dailyFrom,
  FEB_ARCHIVED,
  FEB_HAZARDS,
  FEB_NOW,
  LAST_WINTER_DAILY,
  MASCOMA_FEATURE_ROWS,
  MASCOMA_WINTERS,
  PAST_WINTERS,
  SEASON,
  TAKEN_DOWN_PAGE,
  WATCH_OPENED,
} from './hazardsFixtures';
import { archivedRows, hazardRows, takenDownRows, wintersFrom, winterWindow } from './hazardsModel';

/**
 * Board 5.4.7, Body › Hazards' inspector on the Body row's pinned day (14 Oct 2026), at the
 * inspector's width, dark beside light. Render one beside `body-v5.html?tab=hazards` to compare.
 * The Winter and Live boards (the ring clocks) are not this tab's default view.
 */
const meta = {
  title: 'Admin/Body/Hazards',
  component: HazardsTabView,
  globals: { surface: 'admin', mode: 'dark' },
  args: {
    season: SEASON,
    currentSeason: SEASON,
    onSeasonChange: fn(),
    bodyName: 'Mascoma',
    watchOpenedAt: WATCH_OPENED,
    hazards: [],
    archived: [],
    features: MASCOMA_FEATURE_ROWS,
    winters: MASCOMA_WINTERS,
    patternsWaiting: { inPass: 2, waiting: 0, capped: false },
    onRetry: fn(),
    onOpenRecurrence: fn(),
    onDemote: fn(async () => true),
    onAddFeature: fn() as HazardsTabViewProps['onAddFeature'],
    onEditShape: fn() as HazardsTabViewProps['onEditShape'],
    lit: null,
    onLitChange: fn(),
  },
  render: (args) => (
    <Inspector>
      <HazardsTabView {...args} />
    </Inspector>
  ),
} satisfies Meta<typeof HazardsTabView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The inspector's pane: positioned (the action bar floats at its foot), its gutters, its height. */
function Inspector({ children }: { children: ReactNode }) {
  return (
    <ThemePair surface="admin" heading columns="lg">
      {() => (
        <div className="relative h-[46rem] w-inspector overflow-hidden px-gutter pt-(--space-5_5)">
          {children}
        </div>
      )}
    </ThemePair>
  );
}

const quad = (canvas: HTMLElement) => must(canvas.querySelector<HTMLElement>('[data-theme-scope]'));

/** The board: nothing marked yet, the two winters, two known features; no Mark a hazard (D299). */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const q = quad(canvasElement);
    const chip = must(q.querySelector<HTMLElement>('[data-slot="section-chip"]'));
    const feature = must(q.querySelector<HTMLElement>('[data-slot="feature-row"] .text-body'));
    await faceLoaded(chip, 'ON THE LAKE');
    await faceLoaded(feature, 'Mascoma River inlet');
    await expect(must(q.querySelector('[data-slot="hazards-empty"]'))).toHaveTextContent(
      'No hazard reports yet',
    );
    // The season bar spans the pane, edge to edge.
    const bar = must(
      q.querySelector<HTMLElement>('[data-slot="hazards-seasons"]'),
    ).getBoundingClientRect();
    const pane = must(
      q.querySelector<HTMLElement>('[data-slot="hazards-tab"]')?.parentElement,
    ).getBoundingClientRect();
    await expect(Math.abs(bar.left - pane.left)).toBeLessThanOrEqual(1);
    await expect(Math.abs(bar.right - pane.right)).toBeLessThanOrEqual(1);
    // A known feature's kicker is the hazard red: it is a hazard that never fades.
    const kick = must(q.querySelector<HTMLElement>('[data-slot="feature-row"] .text-bad'));
    await expect(getComputedStyle(kick).color).toEqual(
      sameColor(computedColor(kick, 'var(--bad)')),
    );
    // Hazards are marked from the skater apps alone (D299): the console offers no way to.
    await expect(within(q).queryByRole('button', { name: /Mark a hazard/ })).toBeNull();
  },
};

/** A winter with hazards on the lake: the list, its states in words, the groups closed. */
export const OnTheLake: Story = {
  args: {
    hazards: hazardRows(FEB_HAZARDS, FEB_NOW),
    archived: archivedRows(FEB_ARCHIVED),
    lit: 'hazard:h-ridge',
  },
  play: async ({ canvasElement }) => {
    const q = within(quad(canvasElement));
    const ridge = must(q.getByText('Black Point to Wood Island').closest('button'));
    await expect(ridge).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(q.getByRole('button', { name: /Archived this winter/ }));
    await waitFor(() => expect(q.getByText('Last seen 9 Feb')).toBeVisible());
  },
};

/** A past winter: read-only, in a solid badge; no tools. */
export const PastWinter: Story = {
  args: { season: SEASON - 1, hazards: [], winters: PAST_WINTERS },
  play: async ({ canvasElement }) => {
    const badge = must(quad(canvasElement).querySelector<HTMLElement>('[data-slot="badge"]'));
    await expect(badge).toHaveTextContent('Read-only');
    await expect(getComputedStyle(badge).backgroundColor).toEqual(
      sameColor(computedColor(badge, 'var(--fg)')),
    );
  },
};

/**
 * As the console wires it: the feature tools live; beside this winter, last winter's strip marks
 * each archived hazard's first report from its own read, under the caption, its archived hazards
 * unknown to the season's end in words.
 */
export const Wired: Story = {
  play: async ({ canvasElement }) => {
    const q = within(quad(canvasElement));
    await expect(q.getByRole('button', { name: /Add a feature/ })).not.toHaveAttribute(
      'data-unavailable',
    );
    await expect(q.getByText(/archived reports have no recorded end/)).toBeVisible();
    await expect(q.getByText(/Each is marked on the day it was first reported/)).toBeVisible();
    await expect(
      quad(canvasElement).querySelectorAll('[data-slot="day-strip-mark"]').length,
    ).toBeGreaterThan(0);
  },
};

/** Every read on its way: each section holds its place, and nothing is claimed. */
export const Loading: Story = {
  args: {
    hazards: undefined,
    archived: undefined,
    features: undefined,
    winters: undefined,
    patternsWaiting: undefined,
  },
  play: async ({ canvasElement }) => {
    const q = quad(canvasElement);
    await expect(q.querySelector('[data-slot="hazards-empty"]')).toBeNull();
    await expect(within(q).getByRole('region', { name: 'On the lake' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  },
};

/** Every read failed: each says so in its place, with Try again; nothing reads as empty. */
export const Failed: Story = {
  args: { hazards: 'error', features: 'error', patternsWaiting: 'error' },
  play: async ({ canvasElement, args }) => {
    const q = within(quad(canvasElement));
    await expect(q.queryByText(/No hazard reports/)).toBeNull();
    await userEvent.click(must(q.getAllByRole('button', { name: 'Try again' })[0]));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};

const FEB_START = winterWindow(SEASON - 1).start;

/** A past winter's hazards as its list hands them: two still up, three archived. */
const MARKED_WINTER = [
  { day: 70, active: false },
  { day: 95, active: true },
  { day: 110, active: false },
  { day: 120, active: false },
  { day: 130, active: true },
].map((h) => ({ first: FEB_START + h.day * 86_400_000, active: h.active }));

/**
 * A season's strip over its list, from the day-by-day read alone: the two hazards still up are bars
 * from their first report on; each archived one, whose end isn't recorded, is one bright mark on the
 * day it was first reported and nothing after, under the caption that says so; the days it may
 * still have been on the lake are said in words, never drawn as a tower; the count stopped short.
 */
export const FirstReportMarks: Story = {
  args: {
    season: SEASON - 1,
    hazards: hazardRows(FEB_HAZARDS, FEB_NOW),
    archived: archivedRows(FEB_ARCHIVED),
    winters: wintersFrom(
      [dailyFrom(SEASON - 1, MARKED_WINTER, FEB_NOW, { capped: true })],
      FEB_NOW,
    ) as NonNullable<ReturnType<typeof wintersFrom>>,
  },
  play: async ({ canvasElement }) => {
    const q = quad(canvasElement);
    // One mark per archived hazard, on its first-report day; no tower of unknown days.
    const marks = [...q.querySelectorAll<SVGRectElement>('[data-slot="day-strip-mark"]')];
    await expect(marks.reduce((n, m) => n + Number(m.dataset.count ?? 1), 0)).toBe(3);
    await expect(
      within(q).getByText(/A bright mark is the day a hazard with no recorded end/),
    ).toBeVisible();
    await expect(within(q).getByText(/each day is at least what it shows/)).toBeVisible();
  },
};

/** Between 1 July and 1 October: a new season is an honestly empty record from 1 July to today. */
export const EarlySeason: Story = {
  args: {
    watchOpenedAt: null,
    winters: wintersFrom(
      [
        {
          season: SEASON,
          days: [],
          unknownEnds: 0,
          hazards: [],
          capped: false,
          watchOpensOn: null,
        },
        LAST_WINTER_DAILY,
      ],
      new Date(2026, 7, 20, 12, 0).getTime(),
    ) as NonNullable<ReturnType<typeof wintersFrom>>,
  },
  play: async ({ canvasElement }) => {
    const q = within(quad(canvasElement));
    await expect(q.getByText('Today: No hazard reports')).toBeVisible();
    await expect(q.queryByText(/The record for 2026–27 begins/)).toBeNull();
  },
};

/**
 * A lit hazard with reports folded into it (B01-7d, GR47; no board draws it — for the founder's
 * QA): *Merged with 2 other reports* under the lit row, each with who reported it, how it was merged
 * and *Unmerge* (a reason asked); and the Promotion section's two lines (GR49). Dark beside light.
 */
export const MergedReports: Story = {
  name: 'Merged reports, Unmerge',
  args: {
    season: SEASON - 1,
    currentSeason: SEASON - 1,
    hazards: hazardRows(FEB_HAZARDS, FEB_NOW),
    archived: archivedRows(FEB_ARCHIVED),
    lit: 'hazard:h-ridge',
    folded: {
      rows: [
        {
          id: 'h-folded-1',
          pin: 'Pressure ridge · reported 10 Feb 2026 by Sam',
          merged: 'Merged automatically 10 Feb 2026',
        },
        {
          id: 'h-folded-2',
          pin: 'Pressure ridge · reported 12 Feb 2026 by Rowan',
          merged: 'Merged by Avery 13 Feb 2026',
        },
      ],
      capped: false,
    },
    onUnmerge: fn(async () => true),
    patternsWaiting: { inPass: 2, waiting: 1, capped: false },
  },
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const block = must(q.querySelector<HTMLElement>('[data-slot="hazard-folded"]'));
      await expect(within(block).getByText('Merged with 2 other reports')).toBeVisible();
      await expect(within(block).getAllByRole('button', { name: /^Unmerge / })).toHaveLength(2);
      await expect(within(q).getByText('1 more waits for next July’s pass')).toBeVisible();
      await expect(block.scrollWidth).toBeLessThanOrEqual(block.clientWidth + 1);
    }
  },
};

/**
 * **The pins taken down** (Bo45) under a winter's reports, opened: one withdrawn by its author (its
 * erasure due, never restored), one removed and one hidden by a moderator, each with the reason and
 * *Restore*. Each says it is not on the map; the section's count is the lake's reports alone. Dark
 * beside light.
 */
export const TakenDown: Story = {
  name: 'Taken down, Restore',
  args: {
    hazards: hazardRows(FEB_HAZARDS, FEB_NOW),
    archived: archivedRows(FEB_ARCHIVED),
    takenDown: takenDownRows(TAKEN_DOWN_PAGE),
    onRestore: fn(async () => true),
  },
  play: async ({ canvasElement, args }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const scope = within(q);
      await userEvent.click(scope.getByRole('button', { name: /Taken down this winter/ }));
      const group = must(q.querySelector<HTMLElement>('[data-slot="taken-down"]'));
      await waitFor(() => expect(within(group).getAllByText('Not on the map')).toHaveLength(3));
      await expect(
        within(group).getByText(
          'Not on the map for skaters, and not counted among the reports on the lake.',
        ),
      ).toBeVisible();
      await expect(within(group).getAllByRole('button', { name: /^Restore / })).toHaveLength(2);
      await expect(group.scrollWidth).toBeLessThanOrEqual(group.clientWidth + 1);
    }
    const first = within(quad(canvasElement)).getAllByRole('button', { name: /^Restore / })[0];
    await userEvent.click(must(first));
    await expect(args.onRestore).toHaveBeenCalledWith('h-down-removed');
  },
};

/**
 * A quiet winter with pins taken down, the read stopped short: the count a floor, the line under
 * the rows; and a past winter's, which names its winter and offers no Restore.
 */
export const TakenDownCapped: Story = {
  name: 'Taken down, capped',
  args: {
    takenDown: { ...takenDownRows(TAKEN_DOWN_PAGE), capped: true },
    onRestore: fn(async () => true),
  },
  play: async ({ canvasElement }) => {
    const q = within(quad(canvasElement));
    await expect(q.getByText('No hazard reports yet')).toBeVisible();
    const trigger = q.getByRole('button', { name: /Taken down this winter/ });
    await expect(trigger).toHaveTextContent('3+');
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(
        q.getByText(
          'The newest 3 are listed. More were taken down this winter; History has every decision.',
        ),
      ).toBeVisible(),
    );
  },
};

/** The taken-down read failed: said in its place with Try again, never drawn as none. */
export const TakenDownFailed: Story = {
  name: 'Taken down, failed',
  args: { takenDown: 'error' },
  play: async ({ canvasElement, args }) => {
    const q = within(quad(canvasElement));
    await expect(q.getByText('The taken-down pins couldn’t be read')).toBeVisible();
    await expect(q.queryByRole('button', { name: /Taken down/ })).toBeNull();
    await userEvent.click(must(q.getAllByRole('button', { name: 'Try again' })[0]));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};
