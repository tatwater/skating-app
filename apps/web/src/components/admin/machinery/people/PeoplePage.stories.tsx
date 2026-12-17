import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import * as F from '../family/familyWords';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import { PeopleBoard } from './peopleBoard';
import {
  CLERK_SUMMARY,
  CLERK_TODAY,
  DRIFT_SUMMARY,
  FACTS_CLERK,
  FACTS_DRIFT,
  FACTS_LIMIT,
  FACTS_PARKED,
  FACTS_RETRYING,
  FACTS_STOPPED,
  FAILED_SUMMARY,
  LIMIT_SUMMARY,
  NOT_RECORDED_SUMMARY,
  PARKED_ONE,
  PARKED_SUMMARY,
  RESETS_NO_PEOPLE,
  RESETS_NONE,
  RETRYING_SUMMARY,
  retryingRunsFor,
  STOPPED_SUMMARY,
  UNRECORDED_DAYS,
} from './peopleFixtures';
import * as P from './peopleWords';

/**
 * Machinery › People (board 6.13) in the console's frame at the board's size (1440 × 1400), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): the default (the sweep, who it reset this
 * week), *Parked* (Luc's reset out of tries, *Retry parked now* live), *Clerk Locks* (the tally both
 * ways after a repair), *Clerk Retrying* (the ladder, amber), *Rows Drift*, and the States strips —
 * not recorded yet, failed three times, the Clerk check at its limit and stopped, the parked read
 * failing; in both modes, and at a phone's 360. Render one beside its board to compare.
 */
const meta = {
  title: 'Admin/Machinery/People',
  component: PeopleBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PeopleBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const detailOf = (root: ParentNode) => slot(root, 'family-detail');
const pageOf = (root: ParentNode) => slot(root, 'machinery-family-page');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;
const sweep = { initialJob: 'reset lapsed suspensions' } as const;
const clerk = { initialJob: 'reconcile clerk ban locks' } as const;

/** Nothing on the page says or implies anything about the ice, and no dollar. */
async function noIceNoDollars(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
}

/** 6.13: the sweep, quiet; who it reset this week, named; the head's five numbers and People →. */
export const Default: Story = {
  args: sweep,
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('People');
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('4 crons · on Convex');
    // The head: five numbers, People → at its end.
    await expect(all(canvasElement, 'stat-cell')).not.toHaveLength(0);
    await expect(slot(canvasElement, 'head-suspended')).toHaveTextContent(/2\s?people/);
    await expect(slot(canvasElement, 'head-suspended')).toHaveTextContent('Next ends Fri 16');
    await expect(slot(canvasElement, 'head-reset')).toHaveTextContent(/3\s?people/);
    await expect(slot(canvasElement, 'head-parked')).toHaveTextContent('Retried daily at 05:50');
    await expect(slot(canvasElement, 'head-clerk')).toHaveTextContent('In step');
    await expect(slot(canvasElement, 'head-drifted')).toHaveTextContent(/5\s?rows/);
    await expect(slot(canvasElement, 'people-link')).toHaveTextContent('People →');
    // The list: Jobs, Work done, the two groups in the board's words.
    await expect(all(canvasElement, 'middle-list-section-label').map((h) => h.textContent)).toEqual(
      ['Suspensions', 'Keeping in step'],
    );
    await expect(canvasElement).toHaveTextContent('1 reset this week');
    await expect(canvasElement).toHaveTextContent('nothing parked');
    await expect(canvasElement).toHaveTextContent('3 drifted this week');
    // The detail: next to lapse; Reset this week with Jamie in a circle, masked, and its assist.
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'reset lapsed suspensions');
    await expect(slot(detail, 'stat-nextToLapse')).toHaveTextContent('Fri 16');
    const resets = slot(detail, 'people-resets');
    await expect(resets).toHaveTextContent('Jamie Moreau');
    await expect(resets).toHaveTextContent('@jm_ice');
    await expect(slot(resets, 'person-name').querySelector('.ph-no-capture')).not.toBeNull();
    await expect(slot(resets, 'open-in-people')).toHaveTextContent(P.OPEN_IN_PEOPLE);
    await expect(slot(resets, 'people-resets-assist')).toHaveTextContent('ran its course');
    // Schedule only, with its reason.
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      `${SCHEDULE_ONLY} · It runs every 15 minutes on its own.`,
    );
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const DefaultLight: Story = { ...Default, ...light };

/** *Parked*: Luc's reset out of tries — what it means for Luc, the lockup, the table, the press. */
export const Parked: Story = {
  args: { ...sweep, summary: PARKED_SUMMARY, facts: FACTS_PARKED, parked: PARKED_ONE },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(canvasElement, 'head-parked')).toHaveTextContent(/1\s?person/);
    await expect(slot(detail, 'stat-parked')).toHaveTextContent('Out of tries since Mon 12');
    const note = slot(detail, 'people-parked-note');
    await expect(note).toHaveTextContent('Luc can already use the app');
    await expect(note).toHaveTextContent('still show Luc as suspended.');
    await expect(note.querySelectorAll('.ph-no-capture')).toHaveLength(2);
    const lockup = slot(detail, 'people-parked-error');
    await expect(lockup).toHaveTextContent('Parked · Mon 12 14:15');
    await expect(lockup).toHaveTextContent('3 / 3 tries spent');
    await expect(lockup).toHaveTextContent('TypeError · reset jf7x…r2q');
    await expect(all(lockup, 'run-step').map((s) => s.dataset.tone)).toEqual([
      'done',
      'fail',
      'skip',
    ]);
    const table = slot(detail, 'family-parked');
    await expect(table).toHaveTextContent('Luc Pelletier');
    await expect(table).toHaveTextContent('Until Mon 12 13:45');
    await expect(table).toHaveTextContent('Failed again');
    const bar = slot(detail, 'family-actions');
    await expect(bar).toHaveAccessibleName(P.RETRY_NOUN);
    await expect(within(bar).getByRole('button', { name: /Retry parked now/ })).toBeEnabled();
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const ParkedLight: Story = { ...Parked, ...light };

/** *Clerk Locks*: the check after a run that repaired one unlock — the tally both ways, counts only. */
export const ClerkLocks: Story = {
  args: { ...clerk, summary: CLERK_SUMMARY, facts: FACTS_CLERK, today: CLERK_TODAY },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-clerk')).toHaveTextContent('Checked 06:20 · 1 repaired');
    await expect(canvasElement).toHaveTextContent('1 repaired this week');
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-clerkReads')).toHaveTextContent('In 2 steps');
    const tally = slot(detail, 'people-clerk-tally');
    await expect(slot(tally, 'tally-banned')).toHaveTextContent('Banned here, checked in Clerk');
    await expect(slot(tally, 'tally-locked')).toHaveTextContent('Locked in Clerk, checked here');
    await expect(
      slot(tally, 'tally-locked').querySelector('[data-key="unlockAsked"]'),
    ).toHaveTextContent('1');
    await expect(slot(tally, 'tally-over-cap')).toHaveTextContent(
      'Over the run’s repair limit: 0.',
    );
    // Counts only: no person on this cron.
    await expect(detail.querySelector('[data-slot="person-lockup"]')).toBeNull();
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      'It checks everyone against Clerk once a day, at 06:20.',
    );
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const ClerkLocksLight: Story = { ...ClerkLocks, ...light };

/** *Clerk Retrying*: this morning's check turned down for too many requests; the ladder, amber. */
export const ClerkRetrying: Story = {
  args: { ...clerk, summary: RETRYING_SUMMARY, facts: FACTS_RETRYING, runsOf: retryingRunsFor },
  play: async ({ canvasElement }) => {
    const head = slot(canvasElement, 'head-clerk');
    await expect(head).toHaveTextContent('Checking');
    await expect(head).toHaveTextContent('Turned down at 06:20 · trying again');
    const detail = detailOf(canvasElement);
    const trouble = slot(detail, 'people-clerk-trouble');
    await expect(trouble).toHaveAttribute('data-tone', 'warn');
    await expect(trouble).toHaveTextContent('Turned down · Today 06:20');
    await expect(trouble).toHaveTextContent('Trying again at 06:25');
    await expect(trouble).toHaveTextContent('Clerk said too many requests');
    await expect(all(trouble, 'run-step').map((s) => s.dataset.tone)).toEqual([
      'fail',
      'now',
      'skip',
      'skip',
    ]);
    await expect(trouble).toHaveTextContent(P.HALF_READ);
    // The tally so far isn't kept: no last run's tally drawn as this one's.
    await expect(detail.querySelector('[data-slot="people-clerk-tally"]')).toBeNull();
    await noIceNoDollars(canvasElement);
  },
};
export const ClerkRetryingLight: Story = { ...ClerkRetrying, ...light };

/** *Rows Drift*: the backlog, a failing refresh, what had drifted over the month. */
export const RowsDrift: Story = {
  args: { initialJob: 'repair people rows drift', summary: DRIFT_SUMMARY, facts: FACTS_DRIFT },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-stale')).toHaveTextContent(P.ALL_REFRESHED);
    await expect(slot(detail, 'stat-failing')).toHaveTextContent(/1\s?row/);
    const drift = slot(detail, 'people-drift');
    await expect(all(drift, 'drift-row').map((r) => r.dataset.kind)).toEqual([
      'statusDrift',
      'roleDrift',
      'restrictionsDrift',
      'profileDrift',
      'otherDrift',
    ]);
    await expect(drift).toHaveTextContent('Last 30 UTC days');
    await expect(slot(drift, 'people-drift-assist')).toHaveTextContent('worth a look');
    await expect(detail.querySelector('[data-slot="person-lockup"]')).toBeNull();
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      'It runs every ten minutes on its own.',
    );
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const RowsDriftLight: Story = { ...RowsDrift, ...light };

// ── States ─────────────────────────────────────────────────────────────────────────────────────

/** States: the sweep before its first recorded tick — quiet, never red. */
export const NotRecordedYet: Story = {
  args: { ...sweep, summary: NOT_RECORDED_SUMMARY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent(F.NOT_YET);
    await expect(detail.querySelector('[data-tone="bad"]')).toBeNull();
  },
};
export const NotRecordedYetLight: Story = { ...NotRecordedYet, ...light };

/** States: the sweep itself threw three times running. */
export const FailedThreeTimes: Story = {
  args: { ...sweep, summary: FAILED_SUMMARY },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-lastRun')).toHaveTextContent('Failed');
  },
};
export const FailedThreeTimesLight: Story = { ...FailedThreeTimes, ...light };

/** States: the Clerk check stopped at its limit — unfinished work, amber. */
export const ClerkAtItsLimit: Story = {
  args: { ...clerk, summary: LIMIT_SUMMARY, facts: FACTS_LIMIT },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-clerk')).toHaveTextContent('Unfinished');
    const trouble = slot(detailOf(canvasElement), 'people-clerk-trouble');
    await expect(trouble).toHaveAttribute('data-tone', 'warn');
    await expect(trouble).toHaveTextContent('It reached its read limit');
  },
};
export const ClerkAtItsLimitLight: Story = { ...ClerkAtItsLimit, ...light };

/** States: the ladder ran out — stopped, the operator emailed, red. */
export const ClerkStopped: Story = {
  args: { ...clerk, summary: STOPPED_SUMMARY, facts: FACTS_STOPPED, runsOf: retryingRunsFor },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-clerk')).toHaveTextContent(
      'Stopped at 06:56 · you were emailed',
    );
    const trouble = slot(detailOf(canvasElement), 'people-clerk-trouble');
    await expect(trouble).toHaveAttribute('data-tone', 'bad');
    await expect(trouble).toHaveTextContent('Tried again after 30 s, 5 min and 30 min');
    await expect(trouble).toHaveTextContent(P.STARTS_OVER);
  },
};
export const ClerkStoppedLight: Story = { ...ClerkStopped, ...light };

/** States: the daily retry with nothing parked — the press drawn off, Health's reason its tooltip. */
export const RetryNothingParked: Story = {
  args: { initialJob: 'retry parked suspension resets' },
  play: async ({ canvasElement }) => {
    const bar = slot(detailOf(canvasElement), 'family-actions');
    await expect(within(bar).getByRole('button', { name: /Retry parked now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  },
};

/** States: the parked read failed — a toast, and *Try again* where the section would be. */
export const ParkedReadFails: Story = {
  args: { ...sweep, summary: PARKED_SUMMARY, facts: FACTS_PARKED, failedRead: 'parked' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        P.PARKED_FAILED,
      ),
    );
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'family-read-failed')).toHaveTextContent('Parked');
    await expect(within(detail).getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(detail.querySelector('[data-slot="people-parked-note"]')).toBeNull();
    await expect(canvasElement).not.toHaveTextContent(P.PARKED_FAILED);
  },
};
export const ParkedReadFailsLight: Story = { ...ParkedReadFails, ...light };

/** For a viewer who may not see people, and a week nobody's suspension ran out. */
export const NobodyNamed: Story = {
  args: { ...sweep, resets: RESETS_NO_PEOPLE },
  play: async ({ canvasElement }) => {
    const resets = slot(detailOf(canvasElement), 'people-resets');
    await expect(resets).toHaveTextContent(P.SOMEONE);
    await expect(resets).not.toHaveTextContent('@');
    await expect(resets.querySelector('[data-slot="open-in-people"]')).toBeNull();
  },
};
export const NobodyReset: Story = {
  args: { ...sweep, resets: RESETS_NONE },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'people-resets-empty')).toHaveTextContent(
      P.NOBODY_RESET,
    );
  },
};

/** Days before the family was counted: the head's totals a floor, never a quiet zero. */
export const DaysNotKeptYet: Story = {
  args: { ...sweep, days: UNRECORDED_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-reset')).toHaveTextContent(/at least \d+/);
  },
};

/** A phone: the head wraps, the jobs alone, then a job chosen takes the page. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(
      within(canvasElement).getByRole('option', { name: /^Reset lapsed suspensions/ }),
    );
    await within(canvasElement).findByRole('button', { name: F.BACK_TO_LIST });
    await expect(slot(detailOf(canvasElement), 'people-resets')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** A phone, the Clerk tally open: its two columns stack, nothing sideways. */
export const PhoneClerkLocks: Story = {
  args: { ...phone, ...clerk, summary: CLERK_SUMMARY, facts: FACTS_CLERK },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'people-clerk-tally')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneClerkLocksLight: Story = { ...PhoneClerkLocks, ...light };
