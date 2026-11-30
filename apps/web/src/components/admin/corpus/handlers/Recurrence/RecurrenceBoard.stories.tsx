import type { CorpusTaskLane } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';

import { CorpusBoard, STORY_REGISTRY } from '../../corpusBoard';
import { type CorpusLanesView, type CorpusTaskItemView, itemRefOf } from '../../corpusTypes';
import type { CorpusHandler } from '../../inspector/handlerRegistry';
import type { TaskListData } from '../../list/TaskTable';
import { lanesWithPass, PASS_STATES } from '../../pass/passFixtures';
import { passGroupShape } from '../../pass/passGroup';
import { passGroupView } from '../../pass/passModel';
import { PASS_WORDS } from '../../pass/passWords';
import { TASK_LANES } from '../../taskLanes';
import type { TaskQuery, TaskTab } from '../../taskSearch';
import { STORY_ZONE } from '../CorpusInspectorStory';
import { DUPLICATE_BOARD_ROWS } from '../Duplicates/duplicatesFixtures';
import { BOARD_7C_LANES } from '../Refits/RefitsBoard.stories';
import { WIDE_WIDTHS } from './recurrenceColumns';
import {
  inRunWindow,
  MASCOMA,
  ONE_WINTER,
  PROMOTED_PATTERN,
  RECURRENCE_BOARD_ROWS,
  RECURRENCE_ITEMS,
  RECURRENCE_NOW,
  RUN_WINDOW_ROWS,
  rowOf,
  STALE_OLDER_RUN,
  STALE_PATTERN,
  SUPPRESSED,
} from './recurrenceFixtures';
import type { RecurrenceRow } from './recurrenceModel';
import { StoryRecurrence } from './recurrenceStory';

/**
 * Board 4.8: the Recurrence lane in the console's frame at the boards' 1440 × 900, on the pinned
 * clock, in the library's layout (the founder's (b), 2026-11-29) — the sidebar with the Pre-Season
 * Pass's card first (3 of 10 decided), the patterns' list taking the wide column with each winter a
 * column across its rows, and Mascoma Lake's ridge open in the inspector at the library's width (its
 * map a still over the lake's real shore). Then each tab, the window the July run computes over (its
 * last winter under way), the list too narrow for the winters (each row's own strip), the narrowest
 * three-column page and below it. Render it beside `corpus-recurrence-v5.html` to compare.
 */

/** The lanes with the boards' figures and the pass open, 3 of 10 decided. */
export const BOARD_7D_LANES: CorpusLanesView = lanesWithPass(BOARD_7C_LANES, PASS_STATES.open);

/** The pass group's shape as the sidebar draws it, open. */
export const BOARD_PASS_SHAPES = (() => {
  const shape = passGroupShape(passGroupView(PASS_STATES.open, STORY_ZONE), false, () => {});
  return shape === null ? {} : { [PASS_WORDS.name]: shape };
})();

const REGISTRY: ReadonlyMap<CorpusTaskLane, CorpusHandler> = new Map<CorpusTaskLane, CorpusHandler>(
  [...STORY_REGISTRY, ['recurrence', StoryRecurrence]],
);

const READ_ONLY = {
  oneWinter: [rowOf(ONE_WINTER)],
  suppressed: [rowOf(SUPPRESSED)],
  promoted: [rowOf(PROMOTED_PATTERN)],
  stale: [rowOf(STALE_PATTERN)],
} as const;

/** The list each place draws: `open` the first tab's rows (the board's, unless said). */
function listWith(open: TaskListData['rows'], stale: TaskListData['rows'] = READ_ONLY.stale) {
  return (query: TaskQuery): TaskListData => {
    if (query.lane.task === 'duplicates') {
      return { status: 'done', rows: DUPLICATE_BOARD_ROWS, pending: false };
    }
    if (query.lane.task !== 'recurrence') return { status: 'done', rows: [], pending: false };
    const rows =
      query.tab === null
        ? open
        : query.tab === 'stale'
          ? stale
          : (READ_ONLY[query.tab as keyof typeof READ_ONLY] ?? []);
    return { status: 'done', rows, pending: false };
  };
}

const ITEMS: readonly CorpusTaskItemView[] = [...RECURRENCE_ITEMS, STALE_OLDER_RUN];

/** The narrowest page that keeps three columns: the rail, the lanes, the list's least, the inspector. */
const NARROWEST = 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem)]';

const meta = {
  title: 'Admin/Corpus/Task lane/Recurrence',
  component: CorpusBoard,
  excludeStories: /^BOARD_/,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: {
      lane: TASK_LANES.recurrence,
      tab: null,
      item: MASCOMA.taskId,
      q: '',
      order: 'desc',
    },
    listFor: listWith(RECURRENCE_BOARD_ROWS),
    itemFor: (id: string) => ITEMS.find((i) => itemRefOf(i) === id) ?? null,
    lanes: BOARD_7D_LANES,
    registry: REGISTRY,
    groupShapes: BOARD_PASS_SHAPES,
    status: [<span key="computed">Recurrence computed 2 Jul</span>],
    // The board's tab counts: 1 winter 38 · Suppressed 4 · Promoted 3 · Stale 1.
    tabCounts: {
      oneWinter: { count: 38, capped: false },
      suppressed: { count: 4, capped: false },
      promoted: { count: 3, capped: false },
      stale: { count: 1, capped: false },
    },
    now: RECURRENCE_NOW,
  },
} satisfies Meta<typeof CorpusBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const width = (root: ParentNode, pane: string) =>
  must(root.querySelector<HTMLElement>(`[data-pane="${pane}"]`)).getBoundingClientRect().width;
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const table = (root: ParentNode) => slot(root, 'corpus-task-table');
const grid = (root: HTMLElement) => within(root).getByRole('grid', { name: 'Recurrence' });

/**
 * The wide table, as the board draws it: a head a winter over November to March's letters, one cell
 * a winter in every row with no winter written in it, the letters nowhere in the rows (no key twice),
 * each head over its column, nothing scrolling sideways.
 */
async function expectWide(root: HTMLElement, winters: number) {
  await expect(table(root)).toHaveAttribute('data-columns', 'wide');
  const heads = [...root.querySelectorAll<HTMLElement>('[data-slot="winter-head"]')];
  await expect(heads).toHaveLength(winters);
  for (const h of heads) await expect(h.querySelectorAll('text')).toHaveLength(5);
  const g = grid(root);
  await expect(g.querySelectorAll('[data-slot="winter-head"]')).toHaveLength(0);
  await expect(g.querySelectorAll('[data-slot="winter-strip"]')).toHaveLength(0);
  for (const row of within(g).getAllByRole('row')) {
    await expect(row.querySelectorAll('[data-slot="winter-cell"]')).toHaveLength(winters);
    // A cell alone: its winter is the column's head, not written under it.
    for (const cell of row.querySelectorAll('[data-slot="winter-cell"]')) {
      await expect(cell.children).toHaveLength(1);
    }
  }
  // Each head sits over its column (the heads' table and the rows' share their columns).
  const ths = [...root.querySelectorAll<HTMLElement>('[data-slot="corpus-task-heads"] th')];
  const tds = [...must(within(g).getAllByRole('row')[0]).querySelectorAll<HTMLElement>('td')];
  await expect(ths).toHaveLength(tds.length);
  ths.forEach((th, i) => {
    const td = must(tds[i]).getBoundingClientRect();
    expect(Math.abs(th.getBoundingClientRect().left - td.left)).toBeLessThanOrEqual(1);
  });
  // Nothing in a cell runs past it (a long lake, a long type: they wrap).
  for (const cell of g.querySelectorAll<HTMLElement>('td')) {
    for (const child of cell.querySelectorAll<HTMLElement>('*')) {
      if (child.closest('svg') !== null) continue;
      await expect(child.getBoundingClientRect().right).toBeLessThanOrEqual(
        cell.getBoundingClientRect().right + 1,
      );
    }
  }
  const scroll = slot(root, 'corpus-task-scroll');
  await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
}

/** The narrow table: each row its own strip, each winter written under its cell; no sideways scroll. */
async function expectStrips(root: HTMLElement) {
  await expect(table(root)).toHaveAttribute('data-columns', 'narrow');
  await expect(root.querySelectorAll('[data-slot="winter-head"]')).toHaveLength(0);
  const g = grid(root);
  for (const row of within(g).getAllByRole('row')) {
    const strip = must(row.querySelector('[data-slot="winter-strip"]'));
    for (const cell of strip.querySelectorAll('[data-slot="winter-cell"]')) {
      await expect(cell.children).toHaveLength(2);
    }
  }
  const scroll = slot(root, 'corpus-task-scroll');
  await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
}

/** The tabs on one row, with at least 16 px to spare (Linux Chromium's glyphs run wider). */
async function expectTabsOneRow(root: HTMLElement) {
  const tools = slot(root, 'corpus-tools');
  const group = must(tools.querySelector<HTMLElement>('[role="group"]'));
  const items = [...group.children] as HTMLElement[];
  await expect(items).toHaveLength(5);
  const tops = new Set(items.map((i) => Math.round(i.getBoundingClientRect().top)));
  await expect(tops.size).toBe(1);
  const style = getComputedStyle(tools);
  const room = tools.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const used =
    must(items.at(-1)).getBoundingClientRect().right - must(items[0]).getBoundingClientRect().left;
  await expect(room - used).toBeGreaterThanOrEqual(16);
}

/**
 * At the narrowest three-column page the inspector holds everything: nothing wider than its pane,
 * the stats side by side without running into each other, and scrolled to its end, the last
 * section clear of the action bar.
 */
async function expectInspectorHolds(root: HTMLElement, lastSlot: string) {
  const scroll = slot(root, 'inbox-inspector-scroll');
  await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  const head = slot(root, 'inbox-inspector-head');
  await expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth + 1);
  const cells = [
    ...slot(root, 'recurrence-stats').querySelectorAll<HTMLElement>('[data-slot="stat-cell"]'),
  ];
  for (const [i, cell] of cells.entries()) {
    const value = must(cell.querySelector<HTMLElement>('[data-slot="value"]'));
    await expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth + 1);
    const next = cells[i + 1];
    if (next !== undefined) {
      await expect(value.getBoundingClientRect().right).toBeLessThanOrEqual(
        next.getBoundingClientRect().left + 1,
      );
    }
  }
  const pins = slot(root, 'recurrence-pins');
  await expect(pins.scrollWidth).toBeLessThanOrEqual(pins.clientWidth + 1);
  scroll.scrollTop = scroll.scrollHeight;
  await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(0));
  const bar = must(
    [...root.querySelectorAll<HTMLElement>('[data-slot="recurrence-actions"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
  );
  // A pixel's slack: a scroll offset and a measured bar both land on fractions of one.
  await waitFor(() =>
    expect(slot(root, lastSlot).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      bar.getBoundingClientRect().top + 1,
    ),
  );
}

/** Board 4.8 — Mascoma Lake's ridge open, the library's layout. */
export const Recurrence: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Recurrence');
    await expect(page.getByRole('button', { name: /^Recurrence/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    // The pass's card leads the sidebar.
    const first = must(canvasElement.querySelector<HTMLElement>('[data-slot="lanes-group"]'));
    await expect(first).toHaveAttribute('data-dress', 'bracketed');
    await expect(first).toHaveTextContent('3 of 10 decided');
    const pageEl = slot(canvasElement, 'corpus-task-page');
    await expect(pageEl).toHaveAttribute('data-layout', 'library');
    await expect(pageEl).not.toHaveAttribute('data-narrow');
    // The lanes at the console's 236, the inspector at the library's 380, the list the rest.
    await expect(Math.abs(width(canvasElement, 'lanes') - 236)).toBeLessThanOrEqual(1);
    await expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(1);
    await expect(width(canvasElement, 'middle')).toBeGreaterThan(
      (WIDE_WIDTHS.patternLeast + 4 * WIDE_WIDTHS.winter + WIDE_WIDTHS.seen + WIDE_WIDTHS.first) *
        rem(),
    );
    const g = grid(canvasElement);
    await expect(within(g).getAllByRole('row')).toHaveLength(RECURRENCE_BOARD_ROWS.length);
    await expect(within(g).getByText('Also a candidate')).toBeVisible();
    await expect(
      within(g).getAllByRole('img', { name: /2024–25: no pins/ }).length,
    ).toBeGreaterThan(0);
    await expectWide(canvasElement, 4);
    await expect(slot(canvasElement, 'corpus-task-heads')).toHaveTextContent(
      /Pattern.*2022–23.*2023–24.*2024–25.*2025–26.*Seen.*First reported/,
    );
    // Seen has its column, and First reported its own (they shared one at 420).
    await expect(within(g).getAllByText('3 / 4').length).toBeGreaterThan(0);
    await expect(within(g).getByText('Dec to early Jan')).toBeVisible();
    await expectTabsOneRow(canvasElement);
    const kicker = slot(canvasElement, 'corpus-kicker');
    await expect(kicker.scrollWidth).toBeLessThanOrEqual(kicker.clientWidth + 1);
    await expectNoSidewaysScroll(pageEl);
  },
};

/** Board 4.8 in the light theme (the board draws the dark one). */
export const RecurrenceLight: Story = {
  name: 'Recurrence, light',
  globals: { mode: 'light' },
};

/** The board in all four maps. */
export const WideFourUp: Story = {
  name: 'Wide, four-up',
  parameters: { fourUp: true },
};

/**
 * The window the July run computes over (as dev draws it): 2023–24 to 2026–27, the last under way
 * when computed — its head marked, its cells *No pins yet*.
 */
export const RunWindow: Story = {
  name: 'The run’s window',
  args: {
    listFor: listWith(RUN_WINDOW_ROWS),
    // The open pattern in the same window as its row.
    itemFor: (id: string) => {
      const { winters, seen } = inRunWindow(rowOf(MASCOMA));
      return id === MASCOMA.taskId ? { ...MASCOMA, winters, seen } : null;
    },
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectWide(canvasElement, 4);
    const heads = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="winter-head"]')];
    await expect(heads.map((h) => h.textContent)).toEqual([
      expect.stringContaining('2023–24'),
      expect.stringContaining('2024–25'),
      expect.stringContaining('2025–26'),
      expect.stringContaining('Under way2026–27'),
    ]);
    await expect(canvasElement.querySelectorAll('[data-slot="winter-head-underway"]')).toHaveLength(
      1,
    );
    // Every row's last cell: no pin yet, never *No pins* (D3: a winter not over says nothing yet).
    await expect(
      within(grid(canvasElement)).getAllByRole('img', { name: /2026–27: not over when computed/ }),
    ).toHaveLength(RUN_WINDOW_ROWS.length);
  },
};

const onTab = (tab: TaskTab, ref: string) => ({
  initialQuery: { lane: TASK_LANES.recurrence, tab, item: ref, q: '', order: 'desc' as const },
});

/** The 1 winter tab: read only, the same table. */
export const OneWinterTab: Story = {
  name: '1 winter tab',
  args: onTab('oneWinter', itemRefOf(ONE_WINTER)),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectWide(canvasElement, 4);
    await expect(within(canvasElement).getByText(/Reported in one winter only/)).toBeVisible();
    await expectTabsOneRow(canvasElement);
  },
};

/** The Suppressed tab: a pattern with no task, *Unsuppress* in its inspector. */
export const SuppressedTab: Story = {
  name: 'Suppressed tab',
  args: onTab('suppressed', itemRefOf(SUPPRESSED)),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectWide(canvasElement, 4);
    await expect(within(grid(canvasElement)).getByText('Suppressed')).toBeVisible();
    await expect(within(canvasElement).getByRole('button', { name: /Unsuppress/ })).toBeVisible();
  },
};

/** The Promoted tab. */
export const PromotedTab: Story = {
  name: 'Promoted tab',
  args: onTab('promoted', itemRefOf(PROMOTED_PATTERN)),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectWide(canvasElement, 4);
    await expect(
      within(grid(canvasElement)).getByText('Promoted to a known feature'),
    ).toBeVisible();
  },
};

/** The Stale tab, its one pattern this run's. */
export const StaleTab: Story = {
  name: 'Stale tab',
  args: onTab('stale', itemRefOf(STALE_PATTERN)),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectWide(canvasElement, 4);
    await expect(within(grid(canvasElement)).getByText(/^Stale:/)).toBeVisible();
  },
};

/**
 * The Stale tab with a pattern kept from an older run beside this run's: their windows differ, so no
 * head can name both rows' winters — each row draws its own strip, each winter written under it.
 */
export const StaleOlderRun: Story = {
  name: 'Stale tab, an older run’s pattern',
  args: {
    ...onTab('stale', itemRefOf(STALE_PATTERN)),
    listFor: listWith(RECURRENCE_BOARD_ROWS, [rowOf(STALE_PATTERN), rowOf(STALE_OLDER_RUN)]),
  },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expectStrips(canvasElement);
    await expect(
      within(grid(canvasElement)).getAllByRole('img', { name: /^2020–21:/ }),
    ).toHaveLength(1);
  },
};

/**
 * The width of the scrollbar's gutter this browser keeps, as the list keeps it (`scrollbar-gutter:
 * stable`): 0 on macOS's test browser, 15 px on CI's Linux one — measured on a probe styled the same.
 */
function gutterPx(): number {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:absolute;top:-999px;width:100px;height:50px;overflow-y:auto;scrollbar-gutter:stable';
  document.body.append(probe);
  const px = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return px;
}

/** The board with the rows' room exactly the wide table's least, plus `over` px, whatever the gutter. */
const atTheLeast = (over: number): Story['render'] =>
  function AtTheLeast(args) {
    return (
      <div style={{ '--story-gutter': `${gutterPx() + over}px` } as CSSProperties}>
        <CorpusBoard {...args} />
      </div>
    );
  };

const leastPx = () =>
  (WIDE_WIDTHS.patternLeast + 4 * WIDE_WIDTHS.winter + WIDE_WIDTHS.seen + WIDE_WIDTHS.first) *
  rem();

/**
 * The table at the wide table's least (1377 wide where scrollbars overlay: the rows' 696, their pane's
 * rule, and any scrollbar's gutter): still the winters' columns, the pattern's longest type wrapping
 * in its column rather than running into the first winter's.
 */
export const WideAtItsLeast: Story = {
  name: 'Wide, at its least',
  args: { className: 'h-[56.25rem] w-[calc(86rem+1px+var(--story-gutter))]' },
  render: atTheLeast(0),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(Math.abs(scroll.clientWidth - leastPx())).toBeLessThanOrEqual(0.5);
    await expectWide(canvasElement, 4);
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

/** A pixel under it: each row's own strip. */
export const JustUnderItsLeast: Story = {
  name: 'Just under its least',
  args: { className: 'h-[56.25rem] w-[calc(86rem+1px+var(--story-gutter))]' },
  render: atTheLeast(-1),
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(Math.abs(scroll.clientWidth - (leastPx() - 1))).toBeLessThanOrEqual(0.5);
    await expectStrips(canvasElement);
  },
};

/** Board 4.8's rows, four times over: a list long enough to scroll. */
const MANY_ROWS: readonly RecurrenceRow[] = [0, 1, 2, 3].flatMap((n) =>
  RECURRENCE_BOARD_ROWS.map(
    (r) =>
      ({
        ...r,
        ...('taskId' in r && { taskId: `${r.taskId}${n}` }),
        pattern: `${r.pattern}${n}`,
      }) as RecurrenceRow,
  ),
);

/**
 * A scrolling list where the system draws a classic scrollbar (Windows, Linux, macOS with a mouse):
 * the rows' box and the heads' both keep a scrollbar's gutter, so the heads sit over their columns —
 * the months' letters over the ticks they name — whether or not one is drawn. (The test browser draws
 * none, so the gutters are checked as kept, and the columns as lined up.)
 */
export const ScrollingList: Story = {
  name: 'A scrolling list',
  args: { listFor: listWith(MANY_ROWS) },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const scroll = slot(canvasElement, 'corpus-task-scroll');
    await expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
    const heads = slot(canvasElement, 'corpus-task-heads-box');
    for (const box of [scroll, heads]) {
      await expect(getComputedStyle(box).scrollbarGutter).toBe('stable');
    }
    await expect(heads.clientWidth).toBe(scroll.clientWidth);
    await expectWide(canvasElement, 4);
  },
};

/**
 * A laptop's 1280 × 800: three columns still, but the list narrower than the four winters need — the
 * rows' own strips, never a sideways scroll.
 */
export const ListTooNarrowForWinters: Story = {
  name: 'List too narrow for the winters',
  args: { className: 'h-[50rem] w-[80rem]' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'corpus-task-page')).not.toHaveAttribute('data-narrow');
    await expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(1);
    await expectStrips(canvasElement);
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

/** The narrow fallback in all four maps. */
export const ListTooNarrowFourUp: Story = {
  name: 'List too narrow, four-up',
  args: { className: 'h-[50rem] w-[80rem]' },
  parameters: { fourUp: true },
};

/**
 * The narrowest page that keeps three columns: the list at its least (the boards' 420, its strips),
 * the inspector at the library's width with everything in it whole and its last section clear of the
 * bar.
 */
export const Narrowest: Story = {
  args: { className: NARROWEST },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'corpus-task-page')).not.toHaveAttribute('data-narrow');
    await expect(Math.abs(width(canvasElement, 'middle') - 420)).toBeLessThanOrEqual(1);
    await expectStrips(canvasElement);
    await expectInspectorHolds(canvasElement, 'recurrence-reason');
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

/** Below three columns: the open pattern takes the page, its way back above it. */
export const BelowThreeColumns: Story = {
  name: 'Below three columns',
  args: { className: 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem-1rem)]' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'corpus-task-page')).toHaveAttribute('data-narrow');
    await expect(
      within(canvasElement).getByRole('button', { name: 'Back to the list' }),
    ).toBeVisible();
    await expectNoSidewaysScroll(slot(canvasElement, 'corpus-task-page'));
  },
};

/**
 * Below three columns with no pattern open, the list takes the page — wide enough for the winters'
 * columns. Opening a pattern hides the list; it keeps its columns while hidden, so the way back
 * draws the wide table at once rather than the strips for a frame.
 */
export const BelowThreeColumnsListFirst: Story = {
  name: 'Below three columns, the list first',
  args: {
    className: 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem-1rem)]',
    initialQuery: { lane: TASK_LANES.recurrence, tab: null, item: null, q: '', order: 'desc' },
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await waitFor(() => expect(table(canvasElement)).toHaveAttribute('data-columns', 'wide'));
    await userEvent.click(must(within(grid(canvasElement)).getAllByRole('row')[0]));
    const back = await page.findByRole('button', { name: 'Back to the list' });
    await expect(slot(canvasElement, 'corpus-task-table')).not.toBeVisible();
    await expect(table(canvasElement)).toHaveAttribute('data-columns', 'wide');
    await userEvent.click(back);
    await waitFor(() => expect(grid(canvasElement)).toBeVisible());
    await expect(table(canvasElement)).toHaveAttribute('data-columns', 'wide');
  },
};

/**
 * From a task lane to Recurrence and back, with no resize: the page and the table measure again —
 * the library's layout and the wide table on the way in, the lane's own list width on the way out.
 */
export const SwitchingLanes: Story = {
  name: 'Switching lanes',
  args: {
    initialQuery: { lane: TASK_LANES.duplicates, tab: null, item: null, q: '', order: 'desc' },
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    const pageEl = slot(canvasElement, 'corpus-task-page');
    await expect(pageEl).toHaveAttribute('data-layout', 'task');
    await expect(Math.abs(width(canvasElement, 'middle') - 448)).toBeLessThanOrEqual(1);
    await userEvent.click(page.getByRole('button', { name: /^Recurrence/ }));
    await waitFor(() => expect(pageEl).toHaveAttribute('data-layout', 'library'));
    await waitFor(() =>
      expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(1),
    );
    await waitFor(() => expect(table(canvasElement)).toHaveAttribute('data-columns', 'wide'));
    await userEvent.click(page.getByRole('button', { name: /^Duplicates/ }));
    await waitFor(() => expect(pageEl).toHaveAttribute('data-layout', 'task'));
    await waitFor(() =>
      expect(Math.abs(width(canvasElement, 'middle') - 448)).toBeLessThanOrEqual(1),
    );
  },
};

/** The lanes whose page differs: the two library lanes, Known features, and the three list widths. */
const SWITCHED: readonly {
  name: RegExp;
  layout: 'task' | 'library';
  listPx: number;
}[] = [
  { name: /^Recurrence/, layout: 'library', listPx: 420 },
  { name: /^Promotion candidates/, layout: 'library', listPx: 420 },
  { name: /^Known features/, layout: 'task', listPx: 420 },
  { name: /^Duplicates/, layout: 'task', listPx: 448 },
  { name: /^Chord re-fits/, layout: 'task', listPx: 432 },
  { name: /^Place names/, layout: 'task', listPx: 420 },
];

/**
 * Every pair of those lanes, one after the other, at one page width with no resize: each lane's
 * layout, the narrow rule's answer for its widths (`narrowFrom`: the least list width that no longer
 * keeps three columns here), and — where three columns stand — the inspector never under its 380 and
 * the list never under its least.
 */
function everyPair(narrowFrom: number): Story['play'] {
  return async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    const pageEl = slot(canvasElement, 'corpus-task-page');
    const check = async (lane: (typeof SWITCHED)[number]) => {
      await userEvent.click(page.getByRole('button', { name: lane.name }));
      await waitFor(() => expect(pageEl).toHaveAttribute('data-layout', lane.layout));
      await waitFor(() =>
        expect(pageEl.hasAttribute('data-narrow'), String(lane.name)).toBe(
          lane.listPx >= narrowFrom,
        ),
      );
      if (lane.listPx >= narrowFrom) return;
      await waitFor(() =>
        expect(width(canvasElement, 'detail')).toBeGreaterThanOrEqual(23.75 * rem() - 0.5),
      );
      await expect(width(canvasElement, 'middle')).toBeGreaterThanOrEqual(lane.listPx - 0.5);
      if (lane.layout === 'library') {
        await expect(Math.abs(width(canvasElement, 'detail') - 23.75 * rem())).toBeLessThanOrEqual(
          1,
        );
      } else {
        await expect(Math.abs(width(canvasElement, 'middle') - lane.listPx)).toBeLessThanOrEqual(1);
      }
      await expectNoSidewaysScroll(pageEl);
    };
    for (const [i, a] of SWITCHED.entries()) {
      for (const b of SWITCHED.slice(i + 1)) {
        await check(a);
        await check(b);
      }
    }
  };
}

/**
 * Every pair at a page that keeps three columns for the 420 lanes alone (the lanes' 236, 420 and the
 * inspector's 380, and 8 px over): Chord re-fits' 432 and Duplicates' 448 go master–detail.
 */
export const SwitchingEveryPair: Story = {
  name: 'Switching lanes, every pair',
  args: {
    className: 'h-[56.25rem] w-[calc(4rem+14.75rem+26.25rem+23.75rem+0.5rem)]',
    initialQuery: { lane: TASK_LANES.placeNames, tab: null, item: null, q: '', order: 'desc' },
  },
  play: everyPair(432),
};

/** Every pair at Chord re-fits' least three-column page: only Duplicates' 448 goes master–detail. */
export const SwitchingEveryPairAt432: Story = {
  name: 'Switching lanes, every pair, at 432',
  args: {
    className: 'h-[56.25rem] w-[calc(4rem+14.75rem+27rem+23.75rem)]',
    initialQuery: { lane: TASK_LANES.placeNames, tab: null, item: null, q: '', order: 'desc' },
  },
  play: everyPair(448),
};
