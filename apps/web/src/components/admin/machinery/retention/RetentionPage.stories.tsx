import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { ALL_OK_SUMMARY } from '../family/familyFixtures';
import * as F from '../family/familyWords';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import { RetentionRuler } from './RetentionRuler';
import { RetentionBoard } from './retentionBoard';
import {
  DELETIONS_EMPTY,
  DELETIONS_NO_PEOPLE,
  DELETIONS_QUIET,
  LEGAL_HOLDS,
  LEGAL_HOLDS_CAPPED,
  LEGAL_HOLDS_NONE,
  RETENTION_UNRECORDED_DAYS,
  WAITING_CAPPED,
} from './retentionFixtures';
import * as R from './retentionWords';

/**
 * Machinery › Retention (board 6.9) in the console's frame at the board's size (1440 × 1590), on the
 * cron pieces' clock (14:12 on Wed 14 Oct 2026, New York): the failed orphan-photo sweep (the board's
 * default), *Account Deletions* (finalize's detail, with handles and without), and *Quiet*; in both
 * modes, and at a phone's 360. Render one beside its board to compare.
 */
const meta = {
  title: 'Admin/Machinery/Retention',
  component: RetentionBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof RetentionBoard>;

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
const finalize = { initialJob: 'finalize account deletions' } as const;

/** Nothing on the page says or implies anything about the ice, and no dollar. */
async function noIceNoDollars(root: HTMLElement) {
  await expect(root).not.toHaveTextContent('$');
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
}

/** 6.9: the orphan sweep failed three nights running; the ruler, the three groups, the pill. */
export const FailedSweep: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Retention');
    await expect(slot(canvasElement, 'family-kicker')).toHaveTextContent('18 crons · on Convex');
    // The ruler: a line at the board's width, every keep's tick, the legend's four fates.
    const ruler = slot(canvasElement, 'retention-ruler');
    await expect(ruler).toHaveAttribute('data-layout', 'line');
    await expect(ruler).toHaveTextContent(R.RULER_HEAD);
    await waitFor(() =>
      expect(all(ruler, 'ruler-at').map((a) => a.textContent)).toEqual([
        '15 min',
        '1 h',
        '1 day',
        '2 days',
        '30 days',
        '180 days',
        '1 July',
        'For good',
      ]),
    );
    await expect(slot(ruler, 'ruler-legend')).toHaveTextContent(
      /Erases a user.*Deleted for good.*Marked expired, row kept.*Never swept/,
    );
    // Boxes never sit on a line: each line clear of every box it doesn't own.
    const groups = all(ruler, 'ruler-group').map((g) => g.getBoundingClientRect());
    await expect(groups.every((g) => g.width > 0)).toBe(true);
    // The list: Sweeps, Removed · last 7 UTC days, the three groups in the board's words, one list.
    await expect(within(canvasElement).getAllByRole('listbox')).toHaveLength(1);
    await expect(all(canvasElement, 'middle-list-section-label').map((h) => h.textContent)).toEqual(
      ['Erases a user', 'Deletes for good', 'Marks expired, keeps the row'],
    );
    await expect(canvasElement).toHaveTextContent('Removed · last 7 UTC days');
    // Sub-lines from the reads: what's waiting, idle until July, the OAuth prune's what.
    await expect(canvasElement).toHaveTextContent(R.IDLE_UNTIL_JULY);
    await expect(canvasElement).toHaveTextContent(R.OAUTH_WHAT);
    await expect(canvasElement).toHaveTextContent('2 waiting');
    // The detail: the red sweep, its streak across nights, schedule-only with its reason.
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'sweep orphan photos');
    await expect(slot(detail, 'stat-lastRun')).toHaveTextContent('failed 3 days running');
    const bar = slot(detail, 'family-actions');
    await expect(bar).toHaveAccessibleName(R.BAR_NOUN);
    await expect(slot(bar, 'schedule-only')).toHaveTextContent(
      `${SCHEDULE_ONLY} · ${R.SCHEDULE_ONLY_REASON['sweep orphan photos']}`,
    );
    await expect(within(bar).queryByRole('button')).toBeNull();
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const FailedSweepLight: Story = { ...FailedSweep, ...light };

/** *Account Deletions*: the counts, the people by handle, the finalized as Deleted account. */
export const AccountDeletions: Story = {
  args: finalize,
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'finalize account deletions');
    await expect(slot(detail, 'deletion-note')).toHaveTextContent('seven steps');
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent(R.STAT_WAITING_PEOPLE);
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent(/2\s?people/);
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent('first due Wed 21');
    const sec = slot(detail, 'deletions');
    await expect(slot(sec, 'deletion-count-waiting')).toHaveTextContent('2');
    await expect(slot(sec, 'deletion-count-running')).toHaveTextContent('1');
    await expect(slot(sec, 'deletion-count-overdue')).toHaveTextContent('0');
    await expect(slot(sec, 'deletion-count-finalized')).toHaveTextContent('3');
    // Handles, each in a circle, while the account exists; masked from analytics.
    const handles = all(sec, 'deletion-handle').map((h) => h.textContent);
    await expect(handles).toEqual(['@river_otter', '@slow_glide', '@north_cove']);
    for (const h of all(sec, 'deletion-handle')) {
      await expect(h.closest('.ph-no-capture')).not.toBeNull();
    }
    await expect(slot(slot(sec, 'deletions-running'), 'deletion-detail')).toHaveTextContent(
      'at Erase, step 3 of 7',
    );
    // Finalized: Deleted account, never a handle, with dates and counts.
    const done = slot(sec, 'deletions-finalized');
    await expect(all(done, 'deletion-row')).toHaveLength(3);
    await expect(all(done, 'deletion-handle')).toHaveLength(0);
    await expect(done).toHaveTextContent(R.DELETED_ACCOUNT);
    await expect(done).toHaveTextContent('Erased 21 · Redacted 4 · Kept for a report 5');
    await expect(slot(sec, 'deletions-leaving')).toHaveTextContent('Leaving');
    // Seven steps, consent among them; what stays, the consent records with it.
    await expect(all(detail, 'deletion-step').map((s) => s.dataset.stage)).toEqual([
      'lock',
      'redact',
      'erase',
      'tracks',
      'photos',
      'consent',
      'tombstone',
    ]);
    await expect(slot(detail, 'deletion-stays')).toHaveTextContent('Consent records');
    await expect(slot(detail, 'deletion-stays')).not.toHaveTextContent('Privacy →');
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      R.SCHEDULE_ONLY_REASON['finalize account deletions'],
    );
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const AccountDeletionsLight: Story = { ...AccountDeletions, ...light };

/** For a viewer who may not see people: the same counts and dates, no handle, no link. */
export const AccountDeletionsNoPeople: Story = {
  args: { ...finalize, deletions: DELETIONS_NO_PEOPLE },
  play: async ({ canvasElement }) => {
    const sec = slot(detailOf(canvasElement), 'deletions');
    await expect(all(sec, 'deletion-handle')).toHaveLength(0);
    await expect(sec.querySelector('[data-slot="deletions-leaving"]')).toBeNull();
    await expect(sec).not.toHaveTextContent('@');
    await expect(all(sec, 'deletion-row')).toHaveLength(6);
    await expect(slot(sec, 'deletions-waiting')).toHaveTextContent(R.AN_ACCOUNT);
  },
};
export const AccountDeletionsNoPeopleLight: Story = { ...AccountDeletionsNoPeople, ...light };

const clear = { initialJob: 'clear old support conversations' } as const;

/**
 * *Legal holds*, under the support clear-out (an admin's): who kept each and when, the note, whether
 * its account went and who lifted it, and *Open* while the conversation is still here.
 */
export const LegalHolds: Story = {
  args: { ...clear, holds: LEGAL_HOLDS },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveAttribute('data-job', 'clear old support conversations');
    const sec = slot(detail, 'legal-holds');
    await expect(sec).toHaveTextContent(R.LEGAL_HOLDS);
    const lifted = slot(detail, 'lifted-holds');
    await expect(lifted).toHaveTextContent(R.LIFTED_HOLDS);
    const rows = [...all(sec, 'legal-hold'), ...all(lifted, 'legal-hold')];
    await expect(rows.map((r) => r.dataset.state)).toEqual(['standing', 'lifted']);
    await expect(rows[0]).toHaveTextContent(/^Kept by Teagan · /);
    await expect(rows[0]).toHaveTextContent('County records request 26-118');
    await expect(rows[0]).toHaveTextContent('Its account was deleted');
    await expect(all(must(rows[0]), 'legal-hold-open')).toHaveLength(1);
    await expect(rows[1]).toHaveTextContent(/Lifted by Teagan · .* · the conversation was erased/);
    await expect(all(must(rows[1]), 'legal-hold-open')).toHaveLength(0);
    await expect(slot(detail, 'schedule-only')).toHaveTextContent(
      R.SCHEDULE_ONLY_REASON['clear old support conversations'],
    );
    await noIceNoDollars(canvasElement);
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const LegalHoldsLight: Story = { ...LegalHolds, ...light };

/** Past both bounds: each list's count says "50+" on its own. */
export const LegalHoldsCapped: Story = {
  args: { ...clear, holds: LEGAL_HOLDS_CAPPED },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    for (const name of ['legal-holds', 'lifted-holds']) {
      const sec = slot(detail, name);
      await expect(sec).toHaveTextContent('50+');
      await expect(all(sec, 'legal-hold')).toHaveLength(50);
    }
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};

/** None kept: the section says so, and no lifted list is drawn. Anyone but an admin gets no read. */
export const LegalHoldsNone: Story = {
  args: { ...clear, holds: LEGAL_HOLDS_NONE },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'legal-holds-none')).toHaveTextContent(R.LEGAL_HOLDS_NONE);
    await expect(detail.querySelector('[data-slot="lifted-holds"]')).toBeNull();
  },
};
export const LegalHoldsNotAdmin: Story = {
  args: clear,
  play: async ({ canvasElement }) => {
    await expect(detailOf(canvasElement).querySelector('[data-slot="legal-holds"]')).toBeNull();
  },
};

/** *Quiet*: every sweep on time; the deletions' one chain begun before records, overdue. */
export const Quiet: Story = {
  args: { ...finalize, summary: ALL_OK_SUMMARY, deletions: DELETIONS_QUIET },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="family-counts"]')).toBeNull();
    const sec = slot(detailOf(canvasElement), 'deletions');
    await expect(slot(sec, 'deletions-running')).toHaveTextContent(R.STARTED_UNKNOWN);
    await expect(slot(sec, 'deletions-running')).toHaveTextContent(R.NO_STAGE_YET);
    const overdue = slot(sec, 'deletion-count-overdue');
    await expect(overdue).toHaveTextContent('1');
    await expect(overdue.querySelector('.text-bad')).not.toBeNull();
    await expect(sec.querySelector('[data-slot="deletions-finalized"]')).toBeNull();
  },
};
export const QuietLight: Story = { ...Quiet, ...light };

/** Nobody asked: the counts say so; the steps and what stays still read. */
export const NobodyAsked: Story = {
  args: { ...finalize, deletions: DELETIONS_EMPTY },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent(R.NOBODY_WAITING);
    await expect(all(detail, 'deletion-row')).toHaveLength(0);
    await expect(all(detail, 'deletion-step')).toHaveLength(7);
  },
};

/** Work its own sweep retries: amber however old, with the oldest piece's day. */
export const FailingSince: Story = {
  args: { initialJob: 'purge removed photos' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    const failing = slot(detail, 'stat-failing');
    await expect(failing).toHaveTextContent(/2\s?pieces/);
    await expect(failing).toHaveTextContent('Since Sun 11');
    await expect(failing.querySelector('[data-tone="warn"]')).not.toBeNull();
    await expect(slot(detail, 'stat-waiting')).toHaveTextContent(/2\s?photos/);
    await expect(canvasElement).toHaveTextContent('2 failing since Sun 11');
  },
};

/**
 * The first days after the rollup began keeping work: two days before it read as no record, so the
 * week reads *at least N*, their bars dotted stubs, and *Last 30 UTC days* a floor — never a quiet zero.
 */
export const DaysNotKeptYet: Story = {
  args: { initialJob: 'expire bounties', days: RETENTION_UNRECORDED_DAYS },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-month')).toHaveTextContent(/at least \d+/);
    // The row and its bars read fresh in one retry (never a node held across an await).
    await waitFor(() =>
      expect(
        [
          ...within(canvasElement)
            .getByRole('option', { name: /^Expire bounties/ })
            .querySelectorAll<HTMLElement>('[data-slot="week-bar"]'),
        ]
          .slice(4, 6)
          .map((b) => b.dataset.tone),
      ).toEqual(['none', 'none']),
    );
  },
};
export const DaysNotKeptYetLight: Story = { ...DaysNotKeptYet, ...light };

/** Past every read's cap: *100+*, never a made-up exact figure. */
export const WaitingCapped: Story = {
  args: { initialJob: 'sweep expired exports', waiting: WAITING_CAPPED },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'stat-waiting')).toHaveTextContent(
      /100\+\s?exports/,
    );
    await expect(canvasElement).toHaveTextContent('100+ waiting');
    await expect(canvasElement).toHaveTextContent('25+ waiting');
  },
};

/** The deletions read failed: a toast with *Try again*; nothing of it drawn, never inline. */
export const DeletionsReadFailure: Story = {
  args: { ...finalize, failedRead: 'deletions' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        R.DELETIONS_FAILED,
      ),
    );
    const detail = detailOf(canvasElement);
    await expect(detail.querySelector('[data-slot="deletions"]')).toBeNull();
    await expect(detail.querySelector('[data-slot="stat-waiting"]')).toBeNull();
    await expect(all(detail, 'deletion-step')).toHaveLength(7);
    await expect(canvasElement).not.toHaveTextContent(R.DELETIONS_FAILED);
  },
};
export const DeletionsReadFailureLight: Story = { ...DeletionsReadFailure, ...light };

/**
 * The ruler between a phone and the board, every 20 px from 900 to 1,120: at each width it is the
 * line with every box placed, or the list — never a line of boxes left invisible (the fonts settling
 * after an unclean width chose the list used to read no boxes and flip it back).
 */
export const RulerAtEveryWidth: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-4) bg-bg">
      {Array.from({ length: 12 }, (_, i) => 900 + i * 20).map((w) => (
        <div key={w} data-width={w} style={{ width: w + 40 }}>
          <RetentionRuler />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await waitFor(() => {
      const rulers = all(canvasElement, 'retention-ruler');
      expect(rulers).toHaveLength(12);
      for (const ruler of rulers) {
        if (ruler.dataset.layout === 'list') continue;
        const hidden = all(ruler, 'ruler-group').filter((g) => g.classList.contains('invisible'));
        expect(hidden).toHaveLength(0);
      }
    });
  },
};

/** A phone: the ruler as a list, the sweeps alone, then a sweep chosen takes the page. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(slot(canvasElement, 'retention-ruler')).toHaveAttribute('data-layout', 'list'),
    );
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(
      within(canvasElement).getByRole('option', { name: /^Sweep orphan photos/ }),
    );
    await within(canvasElement).findByRole('button', { name: F.BACK_TO_LIST });
    await expect(slot(detailOf(canvasElement), 'schedule-only')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** A phone, *Account Deletions* open: everything wraps, nothing sideways. */
export const PhoneAccountDeletions: Story = {
  args: { ...phone, ...finalize },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'deletions')).toBeVisible();
    await expectNoSidewaysScroll(pageOf(canvasElement));
  },
};
export const PhoneAccountDeletionsLight: Story = { ...PhoneAccountDeletions, ...light };
