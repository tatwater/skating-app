import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import { FamilyBoard } from './familyBoard';
import { ALL_OK_SUMMARY, FLOOR_DAYS, UNRECORDED_DAYS } from './familyFixtures';
import * as F from './familyWords';

/**
 * The cron-family scaffold (D375) in the console's frame at board 6.9's size (1440 × 1590), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York), with a stand-in family on Retention's
 * thirteen crons and three groups: a red sweep, two crons retrying on their own (one a failure, one
 * work its own walk retries), one not recorded yet, one that has never had anything to do, the rest
 * on time. Every state the brief lists, in both modes, and at a phone's 360. Render one beside board
 * 6.9 to compare (the scaffold's own words stand in for Retention's).
 */
const meta = {
  title: 'Admin/Machinery/Family scaffold',
  component: FamilyBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof FamilyBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const detailOf = (root: ParentNode) =>
  must(root.querySelector<HTMLElement>('[data-slot="family-detail"]'));
/** The page under the frame (the board's 1440 is wider than the test runner's window). */
const pageOf = (root: ParentNode) => slot(root, 'machinery-family-page');
const rowOf = (root: HTMLElement, name: RegExp) => within(root).getByRole('option', { name });
const four = { parameters: { fourUp: true } } as const;
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { args: { className: 'h-[50rem] w-[22.5rem]' } } as const;

/** A busy day: the red sweep opens first, the rows in the board's groups, never re-sorted. */
export const BusyDay: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Retention');
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('13 crons · on Convex');
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EDT');
    await expect(slot(canvasElement, 'family-needs-hand')).toHaveTextContent('1 needs a hand');
    await expect(slot(canvasElement, 'family-retrying')).toHaveTextContent(
      '2 retrying on their own',
    );
    // Three sections, in the spec's order, each its rows in the board's order — one list.
    await expect(within(canvasElement).getAllByRole('listbox')).toHaveLength(1);
    const heads = [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="middle-list-section-label"]'),
    ];
    await expect(heads.map((g) => g.textContent)).toEqual([
      'Erases a user',
      'Deletes for good',
      'Marks expired, keeps the row',
    ]);
    const options = within(canvasElement).getAllByRole('option');
    // Each row is described by its section's name (kept outside the scroller, by the section's place).
    const deletes = options.filter(
      (o) =>
        document.getElementById(o.getAttribute('aria-describedby') ?? '')?.textContent ===
        'Deletes for good',
    );
    await expect(deletes).toHaveLength(10);
    await expect(must(deletes[0])).toHaveTextContent(/^Sweep expired exports/);
    await expect(must(deletes[5])).toHaveTextContent(/^Sweep orphan photos/);
    // The most urgent cron is the one shown: red, its streak across days.
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'sweep orphan photos');
    await expect(slot(detail, 'detail-state')).toHaveTextContent('Failed');
    await expect(slot(detail, 'detail-schedule')).toHaveTextContent('Daily · next tomorrow 02:30');
    await expect(slot(detail, 'detail-schedule')).toHaveAttribute('title', 'Runs at 02:30 EDT');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent('02:30 · failed 3 days running');
    await expect(slot(detail, 'stat-month')).toHaveTextContent('Last 30 UTC days');
    // The red row's trouble in red; the walk's own retries amber, with their age.
    await expect(canvasElement).toHaveTextContent(
      'Daily · next tomorrow 02:30 · failed 3 times in a row · needs a person',
    );
    await expect(canvasElement).toHaveTextContent('2 failing since Sun 11');
    // Its week: red on its last three days, the bars' tones read in one retry with their count.
    await waitFor(() => {
      const bars = [
        ...rowOf(canvasElement, /^Sweep orphan photos/).querySelectorAll<HTMLElement>(
          '[data-slot="week-bar"]',
        ),
      ].map((b) => b.dataset.tone);
      expect(bars).toEqual(['ok', 'ok', 'ok', 'ok', 'red', 'red', 'red']);
    });
    // Nothing to press: the reason in words, never a disabled button.
    const bar = slot(detail, 'family-actions');
    await expect(slot(bar, 'schedule-only')).toHaveTextContent(`${SCHEDULE_ONLY} · `);
    await expect(slot(bar, 'schedule-only')).toBeVisible();
    await expect(within(bar).queryByRole('button')).toBeNull();
    // No dollars, nothing about the ice.
    await expect(canvasElement).not.toHaveTextContent('$');
    await expect(canvasElement).not.toHaveTextContent(/\b(ice|frozen|safe|skateable)\b/i);
    // Nothing sideways, a failed run's long error included.
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const BusyDayLight: Story = { ...light };
export const BusyDayFourUp: Story = { name: 'Busy day · four-up', ...four };

/** A row pressed: its detail, its week, its runs with the three filters. */
export const PressARow: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(rowOf(canvasElement, /^Expire bounties/));
    await waitFor(() =>
      expect(detailOf(canvasElement)).toHaveAttribute('data-job', 'expire bounties'),
    );
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('On time');
    await expect(slot(detail, 'detail-schedule')).toHaveTextContent(/^Every 6 hours · next /);
    const filters = within(detail).getByRole('group', { name: 'Which runs' });
    await expect(within(filters).getByText('Did something')).toBeVisible();
    await expect(within(filters).getByText('Failed')).toBeVisible();
  },
};

/** A chained run's passes: its outcome says them, never a column. */
export const PassesFollowed: Story = {
  args: { initialJob: 'prune weather cache' },
  play: async ({ canvasElement }) => {
    await expect(detailOf(canvasElement)).toHaveTextContent('First pass · 3 more followed');
  },
};

/** A rollup that missed two days: every total is a floor. */
export const FloorTotal: Story = {
  args: { initialJob: 'expire bounties', days: FLOOR_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-month')).toHaveTextContent(/at least \d+/);
  },
};
export const FloorTotalLight: Story = { ...FloorTotal, ...light };

/**
 * Two days rolled up before work was kept (`recorded: false`): the totals are a floor, and those
 * days' bars are no record (a dotted stub), never a quiet day.
 */
export const UnrecordedDays: Story = {
  args: { initialJob: 'expire bounties', days: UNRECORDED_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-month')).toHaveTextContent(/at least \d+/);
    await waitFor(() => {
      const tones = [
        ...rowOf(canvasElement, /^Expire bounties/).querySelectorAll<HTMLElement>(
          '[data-slot="week-bar"]',
        ),
      ].map((b) => b.dataset.tone);
      expect(tones.slice(4, 6)).toEqual(['none', 'none']);
    });
  },
};
export const UnrecordedDaysLight: Story = { ...UnrecordedDays, ...light };

/** The days read failed: a toast with *Try again*, its totals and bars not drawn as current. */
export const ReadFailure: Story = {
  args: { failed: 'days', initialJob: 'expire bounties' },
  play: async ({ canvasElement }) => {
    // The toast itself (a screen reader's announcement repeats its words elsewhere).
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        F.DAYS_FAILED,
      ),
    );
    const toast = must(
      document.body
        .querySelector<HTMLElement>('[data-slot="toast-title"]')
        ?.closest<HTMLElement>('[data-slot="toast"]'),
    );
    await expect(slot(toast, 'toast-action')).toHaveTextContent('Try again');
    await expect(slot(detailOf(canvasElement), 'stat-month')).toHaveTextContent('—');
    await expect(
      canvasElement.querySelectorAll('[data-slot="week-bar"]:not([data-tone="none"])'),
    ).toHaveLength(0);
    // Never inline.
    await expect(canvasElement).not.toHaveTextContent(F.DAYS_FAILED);
  },
};
export const ReadFailureLight: Story = { ...ReadFailure, ...light };

/** Runs on schedule only: its reason in plain words, readable without a hover or a tap. */
export const ScheduleOnly: Story = {
  args: { initialJob: 'sweep expired exports' },
  play: async ({ canvasElement }) => {
    const bar = slot(detailOf(canvasElement), 'family-actions');
    await expect(bar).toHaveAccessibleName(F.BAR);
    // Weather's line, word for word: *Runs on schedule only · <why>*.
    await expect(slot(bar, 'schedule-only')).toHaveTextContent(
      `${SCHEDULE_ONLY} · It deletes for good, so it only runs on its schedule`,
    );
  },
};

/** A cron that ticks but has never had anything to do: words that point at its schedule. */
export const NothingToDoYet: Story = {
  args: { initialJob: 'purge last season notifications' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'family-nothing-yet')).toHaveTextContent(F.NOTHING_TO_DO_YET);
    await expect(detail).not.toHaveTextContent('No runs yet');
  },
};

/** A cron not recorded yet: quiet, hollow, its stats *Not yet*. */
export const NotRecordedYet: Story = {
  args: { initialJob: 'sweep photo files' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('Not recorded yet');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent('Not yet');
  },
};

/** Every cron on time: no counts in the head, the one that last ran longest ago opens. */
export const AllOnTime: Story = {
  args: { summary: ALL_OK_SUMMARY },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="family-counts"]')).toBeNull();
    await expect(detailOf(canvasElement)).toHaveAttribute(
      'data-job',
      'purge last season notifications',
    );
  },
};

/** The summary not in yet. */
export const Loading: Story = {
  args: { status: 'loading' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'family-loading')).toHaveAttribute('aria-busy', 'true');
  },
};

/**
 * A mid-width window (1,100 px): three columns still fit, the detail is narrow, so its runs take
 * their narrow layout — nothing in the detail scrolls sideways.
 */
export const MidWidth: Story = {
  args: { className: 'h-[62rem] w-[68.75rem]', initialJob: 'sweep orphan photos' },
  play: async ({ canvasElement }) => {
    await expect(pageOf(canvasElement)).not.toHaveAttribute('data-narrow');
    await waitFor(() => {
      const scroll = slot(detailOf(canvasElement), 'detail-scroll');
      expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
      // The narrow runs: one column for the run (its counts in its outcome's words), no *Started*.
      const heads = [...slot(detailOf(canvasElement), 'detail-runs').querySelectorAll('th')].map(
        (th) => th.textContent?.trim(),
      );
      expect(heads).toContain('Run');
      expect(heads).not.toContain('Started');
    });
  },
};

/** A phone: the list alone, then a cron chosen takes the page with *Back to the crons*. */
export const Phone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-slot="machinery-family-page"]')).toHaveAttribute(
        'data-narrow',
      ),
    );
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(rowOf(canvasElement, /^Sweep orphan photos/));
    await within(canvasElement).findByRole('button', { name: F.BACK_TO_LIST });
    await expect(slot(detailOf(canvasElement), 'schedule-only')).toBeVisible();
    // The runs in their narrow layout: nothing sideways.
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneLight: Story = { ...phone, ...light };

/**
 * A phone, from the keys: ↓ then ⏎ on the list opens the cron and focus lands in its detail (never
 * on the page), so Esc takes it back to the list; nothing of the detail is drawn behind the list.
 */
export const PhoneKeys: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(pageOf(canvasElement)).toHaveAttribute('data-narrow'));
    await expect(canvasElement.querySelector('[data-slot="family-detail"]')).toBeNull();
    within(canvasElement).getByRole('listbox').focus();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() =>
      expect(document.activeElement).toBe(canvasElement.querySelector('[data-pane="detail"]')),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(canvasElement).getByRole('listbox')),
    );
  },
};
/** A phone, the detail open (the pill's reason wrapping under its label). */
export const PhoneDetail: Story = {
  args: { ...phone.args, initialJob: 'purge removed photos' },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-month')).toBeVisible();
    // The tiles stack flush on a phone, each under the first (never stepped in), read in one go.
    await waitFor(() => {
      const lefts = [
        ...detailOf(canvasElement).querySelectorAll<HTMLElement>('[data-slot="stat-label"]'),
      ].map((t) => Math.round(t.getBoundingClientRect().left));
      expect(lefts.length).toBeGreaterThan(2);
      expect(new Set(lefts).size).toBe(1);
    });
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneDetailLight: Story = { ...PhoneDetail, ...light };
