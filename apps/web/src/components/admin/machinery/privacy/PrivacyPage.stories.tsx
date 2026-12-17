import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { SCHEDULE_ONLY } from '../words/machineryWords';
import { PrivacyBoard } from './privacyBoard';
import {
  CAPPED_HEAD,
  FAILED_SUMMARY,
  FLOOR_DAYS,
  LATE_SUMMARY,
  NOT_COUNTED_HEAD,
  PARKED,
  PARKED_SUMMARY,
  SETTLEMENTS,
  UNRECORDED_SUMMARY,
} from './privacyFixtures';
import * as P from './privacyWords';

/**
 * Machinery › Privacy (board 6.11) in the console's frame at the board's size (1440 × 1590), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): the erasure all well (the board's
 * default), two items parked, the photo settlement mid-way with one parked, the consent record's
 * purge, and the States board's strips (not recorded yet, failed three times, late, a read failed, a
 * press refused, a press landing, capped counts, held back not counted yet); in both modes, and at a phone's 360. Counts, kinds
 * and short ids only: no person is named anywhere on the page.
 */
const meta = {
  title: 'Admin/Machinery/Privacy',
  component: PrivacyBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PrivacyBoard>;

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
const erase = 'erase withdrawn content' as const;
/** Every toast's words on the dock. */
const toastText = () =>
  [...document.querySelectorAll<HTMLElement>('[data-slot^="toast-"]')]
    .map((t) => t.textContent ?? '')
    .join(' ');

/** Nothing on the page says or implies anything about the ice, no dollar, and no person's handle. */
async function plainPage(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
  await expect(slot(root, 'machinery-family-page')).not.toHaveTextContent('@');
}

/** 6.11: the erasure all well — the head's numbers, the two groups, By kind, What stays. */
export const Erasure: Story = {
  args: { initialJob: erase },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Privacy');
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('5 crons · on Convex');
    // The head: waiting, erased and settled over 30 UTC days, the consent record; Retention →.
    await expect(slot(canvasElement, 'head-waiting')).toHaveTextContent('First due Tue 20 Oct');
    await expect(slot(canvasElement, 'head-held')).toHaveTextContent(`${P.HEAD_HELD}2 items`);
    await expect(slot(canvasElement, 'head-held')).toHaveTextContent(P.HELD_WHY);
    await expect(slot(canvasElement, 'head-erased')).toHaveTextContent(P.HEAD_ERASED);
    await expect(slot(canvasElement, 'head-settled')).toHaveTextContent(
      'kept · still in use or held',
    );
    await expect(slot(canvasElement, 'head-consent')).toHaveTextContent('First purge in 2032');
    await expect(slot(canvasElement, 'retention-link')).toHaveTextContent(P.RETENTION_LINK);
    // The list: two groups in the board's words; Handled · last 7 UTC days.
    await expect(all(canvasElement, 'middle-list-section-label').map((h) => h.textContent)).toEqual(
      [P.GROUP_TITLE.takesBack, P.GROUP_TITLE.consentRecord],
    );
    await expect(canvasElement).toHaveTextContent('Handled · last 7 UTC days');
    await expect(canvasElement).toHaveTextContent('nothing due until 2032');
    await expect(canvasElement).toHaveTextContent(P.NOTHING_PARKED);
    // The detail: Due now, By kind's seven kinds, What stays; schedule only with its reason.
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', erase);
    await expect(slot(detail, 'stat-dueNow')).toHaveTextContent(P.NOTHING_PAST_30);
    await expect(all(detail, 'kind-row')).toHaveLength(7);
    // By kind's Held: a Report and a hazard a decision or a flag keeps.
    await expect(slot(detail, 'privacy-by-kind')).toHaveTextContent(P.HELD);
    const held = (kind: string) =>
      must(detail.querySelector(`[data-slot="kind-row"][data-kind="${kind}"]`)).children[3];
    await expect(held('report')).toHaveTextContent('1');
    await expect(held('hazard')).toHaveTextContent('1');
    await expect(held('comment')).toHaveTextContent('0');
    await expect(all(detail, 'stays-row')).toHaveLength(3);
    const bar = slot(detail, 'family-actions');
    await expect(slot(bar, 'schedule-only')).toHaveTextContent(
      `${SCHEDULE_ONLY} · ${P.SCHEDULE_ONLY_REASON[erase]}`,
    );
    await expect(within(bar).queryByRole('button')).toBeNull();
    await plainPage(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const ErasureLight: Story = { ...Erasure, ...light };
export const ErasurePhone: Story = {
  args: { ...phone, initialJob: erase },
  play: async ({ canvasElement }) => {
    await expect(detailOf(canvasElement)).toHaveAttribute('data-job', erase);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};

const parkedWorld = {
  summary: PARKED_SUMMARY,
  parked: PARKED,
  settlements: SETTLEMENTS,
  parkedRuns: true,
} as const;

/** ?b=parked: two items out of tries — Parked in red, the lockup, the table, Retry parked now. */
export const Parked: Story = {
  args: { ...parkedWorld, initialJob: erase },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'family-needs-hand')).toHaveTextContent('2 need a hand');
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-parked')).toHaveTextContent('2');
    const lockup = slot(detail, 'privacy-parked-lockup');
    await expect(lockup).toHaveTextContent('3 / 3 tries spent');
    await expect(lockup).toHaveTextContent('OverBudget · comment kd81…r3q');
    await expect(all(lockup, 'lockup-steps')).toHaveLength(1);
    const table = slot(detail, 'family-parked');
    await expect(all(table, 'parked-row')).toHaveLength(2);
    await expect(table).toHaveTextContent(P.EARLIER);
    await expect(within(table).getAllByRole('button', { name: 'Copy id' })).toHaveLength(2);
    const bar = slot(detail, 'family-actions');
    await expect(bar).toHaveAccessibleName(P.RETRY_NOUN);
    await expect(
      within(bar).getByRole('button', { name: new RegExp(P.RETRY_LABEL) }),
    ).toBeVisible();
    await plainPage(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const ParkedLight: Story = { ...Parked, ...light };
export const ParkedPhone: Story = {
  args: { ...parkedWorld, ...phone, initialJob: erase },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'family-parked')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};

/** ?b=settle: one uploader mid-way, one moving, one parked — the four steps, Owed, Parked. */
export const Settlement: Story = {
  args: { ...parkedWorld, initialJob: 'settle photos erasure let go of' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-owed')).toHaveTextContent('3');
    const flow = slot(detail, 'privacy-flow');
    await expect(flow).toHaveTextContent('Uploader k2m9…d4c');
    await expect(all(flow, 'flow-step').map((s) => s.dataset.state)).toEqual([
      'done',
      'now',
      'next',
      'next',
    ]);
    await expect(flow).toHaveTextContent(P.FLOW_NOTE);
    await expect(all(detail, 'owed-row')).toHaveLength(3);
    await expect(slot(detail, 'privacy-owed')).toHaveTextContent('Parked at reading their hazards');
    await expect(slot(detail, 'family-parked')).toHaveTextContent('At reading their hazards');
    await plainPage(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const SettlementLight: Story = { ...Settlement, ...light };
export const SettlementPhone: Story = {
  args: { ...parkedWorld, ...phone, initialJob: 'settle photos erasure let go of' },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'privacy-flow')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};

/** ?b=consent: the purge, nothing due until 2032 — First due, the note, schedule only. */
export const ConsentRecord: Story = {
  args: { initialJob: 'purge due consent records' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-firstDue')).toHaveTextContent('2032');
    await expect(slot(detail, 'stat-firstDue')).toHaveTextContent(P.SIX_YEARS_AFTER);
    await expect(slot(detail, 'privacy-consent')).toHaveTextContent(P.CANNOT_BE_UNDONE);
    await expect(slot(detail, 'privacy-consent')).toHaveTextContent(P.CONSENT_NOTE);
    await expect(slot(detail, 'family-nothing-yet')).toBeVisible();
    await expect(slot(slot(detail, 'family-actions'), 'schedule-only')).toHaveTextContent(
      P.SCHEDULE_ONLY_REASON['purge due consent records'],
    );
    await plainPage(canvasElement);
  },
};
export const ConsentRecordLight: Story = { ...ConsentRecord, ...light };

// ── The States board ───────────────────────────────────────────────────────────────────────────

/** States · not recorded yet: quiet, never red; the week's bars are no record. */
export const NotRecordedYet: Story = {
  args: { summary: UNRECORDED_SUMMARY, initialJob: erase },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('Not recorded yet');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent('Not yet');
  },
};

/** States · failed three times in a row: red, the lockup with the error as kept. */
export const FailedThreeTimes: Story = {
  args: { summary: FAILED_SUMMARY, initialJob: erase },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent('failed 3 times in a row');
    const lockup = slot(detail, 'privacy-failed');
    await expect(lockup).toHaveTextContent('3 in a row');
    await expect(lockup).toHaveTextContent('A pass erased nothing and made no progress');
    await expect(lockup).toHaveTextContent(P.FAILED_NOTE[erase] ?? '');
  },
};
export const FailedThreeTimesLight: Story = { ...FailedThreeTimes, ...light };

/** States · late: amber, quiet two hours on an hourly schedule. */
export const Late: Story = {
  args: { summary: LATE_SUMMARY, initialJob: erase },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'detail-state')).toHaveAttribute(
      'data-state',
      'late',
    );
  },
};

/** States · the parked read fails: a toast, and Try again where Parked would be. */
export const ParkedReadFails: Story = {
  args: { ...parkedWorld, failedRead: 'parked', initialJob: erase },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'family-read-failed')).toHaveTextContent(P.STAT_PARKED);
    await expect(detail.querySelector('[data-slot="family-parked"]')).toBeNull();
    await waitFor(() => expect(toastText()).toContain(P.PARKED_FAILED));
  },
};

/** States · Retry parked now, refused: the server's sentence as a toast. */
export const RetryRefused: Story = {
  args: {
    ...parkedWorld,
    initialJob: 'retry parked erasure work',
    refuse: 'Nothing is parked right now, so there’s nothing for it to retry.',
  },
  play: async ({ canvasElement }) => {
    const bar = slot(detailOf(canvasElement), 'family-actions');
    await userEvent.click(within(bar).getByRole('button', { name: new RegExp(P.RETRY_LABEL) }));
    await waitFor(() =>
      expect(toastText()).toContain(
        'Nothing is parked right now, so there’s nothing for it to retry.',
      ),
    );
  },
};

/** States · Retry parked now, pressed: the daily retry's runs, the press its own manual run. */
export const RetryPressed: Story = {
  args: { ...parkedWorld, initialJob: 'retry parked erasure work' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-parked')).toHaveTextContent('3');
    await expect(slot(detail, 'family-parked')).toHaveTextContent(P.PHOTO_SETTLEMENT);
    const bar = slot(detail, 'family-actions');
    await userEvent.click(within(bar).getByRole('button', { name: new RegExp(P.RETRY_LABEL) }));
    // The press lands: Health's toast names the run it started, and nothing is refused.
    await within(document.body).findByText('Started · Retry parked erasure work');
    await expect(toastText()).not.toMatch(/couldn’t|refused/i);
  },
};

/** States · the head's counts capped and short: 100+, at least N, a day not counted yet. */
export const CappedHead: Story = {
  args: { head: CAPPED_HEAD, days: FLOOR_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'head-waiting')).toHaveTextContent('104+');
    await expect(slot(canvasElement, 'head-erased')).toHaveTextContent('at least');
    await expect(slot(canvasElement, 'head-erased')).toHaveTextContent(P.DAYS_NOT_COUNTED);
  },
};
export const CappedHeadLight: Story = { ...CappedHead, ...light };

/**
 * States · just after the deploy that brought *Held back*: what was held before it is still being
 * filled in, so the head and By kind say it isn't counted yet — never a smaller number.
 */
export const HeldNotCountedYet: Story = {
  args: { head: NOT_COUNTED_HEAD, initialJob: erase },
  play: async ({ canvasElement }) => {
    const head = slot(canvasElement, 'head-held');
    await expect(head).toHaveTextContent('—');
    await expect(head).toHaveTextContent(P.NOT_COUNTED_YET);
    const rows = all(detailOf(canvasElement), 'kind-row');
    await expect(rows.map((r) => r.children[3]?.textContent)).toEqual(Array(7).fill('—'));
    // Waiting reads as ever.
    await expect(slot(canvasElement, 'head-waiting')).toHaveTextContent('9');
  },
};
export const HeldNotCountedYetLight: Story = { ...HeldNotCountedYet, ...light };
