import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { SCHEDULE_ONLY } from '../words/machineryWords';
import { RolloversBoard } from './rolloversBoard';
import {
  DRY_FAILED,
  DRY_RUNNING,
  JULY_1_EARLY,
  JULY_3,
  JULY_4,
  JULY_5,
  JULY_6,
  JULY_20,
  JULY_DONE,
  JULY_FAILED_AFTER_WINDOW,
  JULY_FAILED_IN_WINDOW,
  JULY_LIVE,
  JULY_NOT_YET,
  JULY_PASS,
  JULY_RESTARTED,
  NOTHING_YET,
  RECURRENCE_STOPPED,
  ROLLOVER_STANDING_JOB,
  rolloverSummary,
  STANDING_FAILED_SUMMARY,
} from './rolloversFixtures';
import * as R from './rolloversWords';
import { dormantPageOf } from './season/seasonFixtures';
import * as W from './season/seasonWords';

/**
 * Machinery › Rollovers (board 6.7) in the console's frame at 1440 wide, on the cron pieces' clock (Wed
 * 14 Oct 2026, 14:12 in New York; 18:12 UTC) or a July 2027 instant: at rest with a preview from a dry
 * run; the off-season with nothing run yet; a dry run going; the July pass live on page 118 (day 3 of
 * the window), done, failed inside the window (the next check starts it again) and after it (it waits
 * for next July), a killed walk restarted; the recurrence pass stopped (the press in its cell); a past
 * season not run; Health's own red; a read failure's toast; the runs drawer; *Dry run now*'s confirm
 * with a measured cost and with none, its landing and a refusal; the going-dormant list closed until
 * asked, open on a later page from the URL, and its failed read; in both modes, and at a phone's 360.
 * W-B's detail body and presses are drawn through their own views, over a fake read and a fake server
 * (never the real mutations). Counts and kinds only.
 */
const meta = {
  title: 'Admin/Machinery/Rollovers',
  component: RolloversBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof RolloversBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const all = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const row = (root: ParentNode, job: 'standing' | 'recurrence') =>
  must(root.querySelector<HTMLElement>(`[data-slot="job-row"][data-job="${job}"]`));
const pageOf = (root: ParentNode) => slot(root, 'rollovers-page');
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'h-[50rem] w-[22.5rem]' } as const;
const july = (seasons: typeof JULY_LIVE, now: number) =>
  ({ seasons, now, summary: rolloverSummary(now) }) as const;
const frame = (root: ParentNode) => slot(root, 'board-frame');
const toastTitle = () => document.body.querySelector<HTMLElement>('[data-slot="toast-title"]');
const dialog = () => document.body.querySelector<HTMLElement>('[role="alertdialog"]');
/** The July pass's 66 pages: up to 500 a page, fewer at each continuation. */
const julyPages = (p: number) => dormantPageOf(JULY_PASS, p, p === 65 ? 146 : 361);

/** Nothing about the ice, no dollar, no decision number, phase token or person. */
async function plainPage(root: HTMLElement) {
  const page = pageOf(root);
  await expect(page).not.toHaveTextContent('$');
  await expect(page).not.toHaveTextContent(/\b(safe|skateable|good to go|frozen)\b/i);
  await expect(page).not.toHaveTextContent(/\bD\d{2,3}\b|§|B01-|Teagan|standing-seed/);
}

/**
 * The notes' and gates' wide label column (the kit's `labelColumn="wide"`): past the page's `sm`
 * breakpoint the boards' 124 px beside the text, under it each label over its text.
 */
async function wideLabels(root: HTMLElement) {
  const lists = [slot(root, 'season-gates'), slot(root, 'standing-notes')].map((el) =>
    el.tagName === 'DL' ? el : must(el.querySelector<HTMLElement>('dl')),
  );
  const wide = window.matchMedia('(min-width: 40rem)').matches;
  for (const list of lists) {
    await expect(list).toHaveAttribute('data-label-column', 'wide');
    for (const r of list.querySelectorAll<HTMLElement>('[data-slot="label-row"]')) {
      const tracks = getComputedStyle(r).gridTemplateColumns.split(' ');
      await expect(wide ? [tracks.length, tracks[0]] : [tracks.length]).toEqual(
        wide ? [2, '124px'] : [1],
      );
    }
  }
}

/** Nothing red on the page (Health's verdicts are the only red, and none is red here). */
async function noRed(root: HTMLElement) {
  const red = [
    ...pageOf(root).querySelectorAll<HTMLElement>('.text-bad, .bg-bad, [data-tone="bad"]'),
  ].map((el) => el.dataset.slot ?? el.className);
  await expect(red).toEqual([]);
}

/** 6.7 at rest: the head's tiles, the two rows, the preview from today's dry run selected. */
export const AtRest: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent(R.TITLE);
    await expect(slot(canvasElement, 'rollovers-kicker')).toHaveTextContent(R.KICKER);
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EDT');
    await expect(slot(canvasElement, 'tile-checks')).toHaveTextContent('Today’s checks, UTC');
    await expect(slot(canvasElement, 'tile-checks')).toHaveTextContent(`2 of 2${R.WONT_ACT}`);
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent(
      'Didn’t runStanding didn’t run · recurrence didn’t run',
    );
    await expect(slot(canvasElement, 'tile-advisories')).toHaveTextContent(
      `${R.ADVISORIES_OFF}${R.ADVISORIES_OFF_SUB}`,
    );
    const standing = row(canvasElement, 'standing');
    await expect(slot(standing, 'job-countdown')).toHaveTextContent('260 daysTo 1 Jul 2027');
    await expect(slot(standing, 'job-duration')).toHaveTextContent(
      'Expectedabout 1 h 6 m8,334 pagesMeasured by the dry run on 14 Oct',
    );
    await expect(slot(standing, 'run-bar')).toHaveAttribute('data-kind', 'full');
    await expect(slot(standing, 'job-checked')).toHaveTextContent('Checked Tue 13 23:05');
    // Today's dry run finished: Dry run now is held a week, its reason a tooltip, never a toast.
    await expect(slot(standing, 'dry-run-press')).toHaveTextContent(W.DRY_RUN);
    await expect(slot(standing, 'dry-run-press')).toHaveAttribute('data-refused');
    const recurrence = row(canvasElement, 'recurrence');
    await expect(slot(recurrence, 'job-duration')).toHaveTextContent(R.NEVER_WHOLE);
    await expect(slot(recurrence, 'run-bar')).toHaveAttribute('data-kind', 'none');
    // Resume the pass is drawn only while a pass has stopped.
    await expect(recurrence.querySelector('[data-slot="resume-press"]')).toBeNull();
    const list = within(slot(canvasElement, 'rollovers-list'));
    await expect(list.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    await expect(list.getAllByRole('option')[0]).toHaveTextContent('Into 2027–28');
    await expect(slot(canvasElement, 'detail-title')).toHaveTextContent('Into 2027–28');
    await expect(slot(canvasElement, 'detail-date')).toHaveTextContent('1 Jul 2027');
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent(R.BADGE.preview);
    await expect(all(canvasElement, 'row-sub').map((s) => s.textContent)).toEqual([
      '1 Jul 2027 · 56 going dormant',
      R.NEITHER_RAN,
      'Into 2027–28 · 56 would go dormant · kept 1,356',
      '23,520 made dormant · 25,000 read',
    ]);
    // W-B's detail under the head: the preview's stats, its standing, the list closed and unread.
    await expect(slot(canvasElement, 'season-stat-dormant')).toHaveTextContent('56');
    await expect(slot(canvasElement, 'season-standing')).toHaveTextContent(
      'Corpus standing · dry run',
    );
    await expect(slot(canvasElement, 'dormant-toggle')).toHaveTextContent(W.SHOW_LIST);
    await expect(frame(canvasElement)).toHaveAttribute('data-asked', '');
    await expect(slot(canvasElement, 'season-gates')).toHaveTextContent('never during 1–14 July');
    await wideLabels(canvasElement);
    // No board words the record doesn't hold: no person, no promote table, no bodies to recompute.
    await expect(canvasElement).not.toHaveTextContent(
      /what it will promote|to recompute|by Teagan/i,
    );
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const AtRestLight: Story = { ...AtRest, ...light };

/** The off-season with nothing run yet: no measure (a dashed empty bar), no dry run, the next window. */
export const NothingRunYet: Story = {
  args: { seasons: NOTHING_YET },
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(slot(standing, 'job-duration')).toHaveTextContent(
      `${R.EXPECTED}${R.NOT_MEASURED}${R.NOT_MEASURED_FOOT}`,
    );
    await expect(slot(standing, 'run-bar')).toHaveAttribute('data-kind', 'none');
    await expect(slot(standing, 'job-countdown')).toHaveTextContent('To 1 Jul 2027');
    await expect(all(canvasElement, 'row-sub')[0]).toHaveTextContent(
      `1 Jul 2027 · ${R.NO_DRY_RUN}`,
    );
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const NothingRunYetLight: Story = { ...NothingRunYet, ...light };

/** A dry run going: the standing row live, the preview's chip running, its badge on the page. */
export const DryRunGoing: Story = {
  args: { seasons: DRY_RUNNING },
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(standing).toHaveAttribute('data-tone', 'live');
    await expect(slot(standing, 'duration-kick')).toHaveTextContent(R.DRY_RUN);
    await expect(slot(standing, 'duration-foot')).toHaveTextContent(
      'Kept 61 · would go dormant 3 so far',
    );
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent('Dry run · page 412');
    await noRed(canvasElement);
  },
};

/** 6.7 | Live: 3 Jul 2027, the July pass on page 118 of about 8,334, day 3 of the window. */
export const JulyLive: Story = {
  args: july(JULY_LIVE, JULY_3),
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(slot(standing, 'job-countdown')).toHaveTextContent('Day 3 of 14Into 2027–28');
    await expect(slot(standing, 'duration-right')).toHaveTextContent('page 118 of about 8,334');
    await expect(slot(standing, 'run-bar')).toHaveAttribute('data-kind', 'live');
    await expect(slot(standing, 'run-bar-edge')).toBeInTheDocument();
    await expect(slot(standing, 'duration-foot')).toHaveTextContent(
      'Kept 642 · going dormant 27 so far',
    );
    // Inside 1–14 July: Dry run now is held, its reason on the tooltip.
    await expect(slot(standing, 'dry-run-press')).toHaveAttribute('data-refused');
    await expect(slot(canvasElement, 'standing-live')).toHaveTextContent('page 118');
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent(
      'RunningStanding running · recurrence done',
    );
    await expect(slot(canvasElement, 'tile-checks')).toHaveTextContent(R.actingDay(3));
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent('Running · page 118');
    await expect(slot(canvasElement, 'middle-list-section-label')).toHaveTextContent(R.SECTION.now);
    await plainPage(canvasElement);
    await noRed(canvasElement);
  },
};
export const JulyLiveLight: Story = { ...JulyLive, ...light };

/** The July pass done (seen on 20 Jul): measured by itself; both windows shut. */
export const JulyDone: Story = {
  args: july(JULY_DONE, JULY_20),
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    // What measured it is an event, in the viewer's clock: 03:48 UTC on 9 Jul is the 8th in New York.
    await expect(slot(standing, 'duration-foot')).toHaveTextContent(
      'Measured by the July pass on 8 Jul',
    );
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent('Done');
    await noRed(canvasElement);
  },
};

/** Failed inside the window: amber, how far it got, the next check starts it again. */
export const FailedInWindow: Story = {
  args: july(JULY_FAILED_IN_WINDOW, JULY_5),
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(standing).toHaveAttribute('data-tone', 'warn');
    await expect(slot(standing, 'duration-kick')).toHaveAttribute('data-tone', 'warn');
    await expect(slot(standing, 'duration-foot')).toHaveTextContent(
      'Got to page 967 · 2,367 went dormant · starts again at the next check, 23:05',
    );
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent('Failed');
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent(R.BADGE.failed);
    await noRed(canvasElement);
  },
};

/** Failed after the window: it waits for next July — amber, and no press for it. */
export const FailedAfterWindow: Story = {
  args: { ...july(JULY_FAILED_AFTER_WINDOW, JULY_20), initialSearch: { season: 2027 } },
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(slot(standing, 'duration-foot')).toHaveTextContent(
      'Got to page 4,210 · 11,903 went dormant · waits for next July',
    );
    await expect(all(canvasElement, 'row-sub')[1]).toHaveTextContent(
      'walk failed on page 4,210 · waits for next July',
    );
    // The only press on the row is Dry run now; nothing starts the July pass by hand.
    await expect(
      [...standing.querySelectorAll<HTMLElement>('button')].map((b) => b.textContent),
    ).toEqual([R.RUNS, W.DRY_RUN]);
    await expect(slot(canvasElement, 'standing-trouble')).toHaveTextContent(W.RETRY_NEXT_JULY);
    await expect(canvasElement.querySelector('[data-slot="resume-press"]')).toBeNull();
    await noRed(canvasElement);
  },
};
export const FailedAfterWindowLight: Story = { ...FailedAfterWindow, ...light };

/** A killed walk, restarted by the check: the newest run is live, page 2,104. */
export const KilledAndRestarted: Story = {
  args: july(JULY_RESTARTED, JULY_6),
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(slot(standing, 'duration-right')).toHaveTextContent('page 2,104 of about 8,334');
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent('Running · page 2,104');
    // The restart lists again what the killed try made dormant.
    await expect(slot(canvasElement, 'season-standing')).toHaveTextContent(W.carriedLine(2_740));
    await noRed(canvasElement);
  },
};

/** The recurrence pass stopped: amber, W-B's Resume the pass in its cell. */
export const RecurrenceStopped: Story = {
  args: july(RECURRENCE_STOPPED, JULY_4),
  play: async ({ canvasElement }) => {
    const recurrence = row(canvasElement, 'recurrence');
    await expect(recurrence).toHaveAttribute('data-tone', 'warn');
    await expect(slot(recurrence, 'duration-kick')).toHaveTextContent(R.STOPPED_PASS);
    await expect(slot(recurrence, 'duration-main')).toHaveTextContent('after 41 steps');
    await expect(slot(recurrence, 'resume-press')).toHaveTextContent(W.RESUME);
    // The detail says it stopped too, by the same rule.
    await expect(slot(canvasElement, 'season-recurrence')).toHaveAttribute('data-tone', 'warn');
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent(
      'StoppedStanding done · recurrence stopped',
    );
    await noRed(canvasElement);
  },
};
export const RecurrenceStoppedLight: Story = { ...RecurrenceStopped, ...light };

/** 1 Jul before the first check: inside the windows, not yet. */
export const JulyNotYet: Story = {
  args: july(JULY_NOT_YET, JULY_1_EARLY),
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent('Not yet');
    await expect(slot(canvasElement, 'tile-checks')).toHaveTextContent(`0 of 2${R.actingDay(1)}`);
  },
};

/** A past season not run, chosen from the list. */
export const PastNotRun: Story = {
  args: { initialSearch: { season: 2026 } },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'detail-title')).toHaveTextContent('Into 2026–27');
    await expect(slot(canvasElement, 'detail-badge')).toHaveTextContent(R.BADGE.notRun);
    await expect(slot(canvasElement, 'detail-badge')).toHaveAttribute('data-tone', 'dim');
    await noRed(canvasElement);
  },
};

/** The standing check failed three days running: Health's red, the page's one red. */
export const HealthSaysFailed: Story = {
  args: { summary: STANDING_FAILED_SUMMARY },
  play: async ({ canvasElement }) => {
    const standing = row(canvasElement, 'standing');
    await expect(standing).toHaveAttribute('data-tone', 'bad');
    await expect(slot(standing, 'job-checked')).toHaveTextContent('Failed');
    await expect(slot(canvasElement, 'family-needs-hand')).toHaveTextContent('1 needs a hand');
    const red = [
      ...pageOf(canvasElement).querySelectorAll<HTMLElement>('[data-tone="bad"], .text-bad'),
    ].map((el) => el.dataset.slot);
    await expect(
      red.every((s) =>
        ['job-row', 'job-square', 'job-checked', 'family-needs-hand', 'value'].includes(s ?? ''),
      ),
    ).toBe(true);
  },
};

/** `seasons` failed: its toast; the rows, tiles and list claim nothing (no zero, no empty). */
export const SeasonsFailed: Story = {
  args: { seasons: 'failed' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="toast-title"]')).toHaveTextContent(
        R.SEASONS_FAILED,
      ),
    );
    await expect(slot(canvasElement, 'tile-july')).toHaveTextContent(R.UNKNOWN);
    await expect(all(canvasElement, 'job-duration').map((d) => d.dataset.state)).toEqual([
      'failed',
      'failed',
    ]);
    await expect(slot(canvasElement, 'rollovers-list-failed')).toBeEmptyDOMElement();
    await expect(canvasElement).not.toHaveTextContent(R.EMPTY_LIST);
    await expect(canvasElement).not.toHaveTextContent(R.NOT_MEASURED);
    await expect(canvasElement).not.toHaveTextContent(R.NEVER_WHOLE);
  },
};

/** Not in yet: every box holds its place. */
export const Loading: Story = {
  args: { seasons: 'loading', summaryLoading: true },
  play: async ({ canvasElement }) => {
    await expect(all(canvasElement, 'job-duration')[0]).toHaveAttribute('aria-busy', 'true');
    await expect(slot(canvasElement, 'season-detail-loading')).toBeInTheDocument();
  },
};

/** 6.7 | Runs: the drawer on the standing check — two tabs, 35 days of checks, schedule only. */
export const RunsDrawer: Story = {
  args: { initialSearch: { job: ROLLOVER_STANDING_JOB } },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(document.body.querySelectorAll('[data-slot="cron-tab"]')).toHaveLength(2),
    );
    const tabs = [...document.body.querySelectorAll<HTMLElement>('[data-slot="cron-tab"]')];
    await expect(tabs.map((t) => t.querySelector('b')?.textContent)).toEqual([
      R.CRON_TAB.standing,
      R.CRON_TAB.recurrence,
    ]);
    await expect(
      document.body.querySelector('[data-slot="drawer-schedule-only"]'),
    ).toHaveTextContent(SCHEDULE_ONLY);
    await expect(document.body).toHaveTextContent(R.stripLabel(R.STRIP_DAYS));
    await userEvent.click(must(tabs[1]));
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="drawer-schedule-only"]')).toHaveTextContent(
        R.SCHEDULE_ONLY_REASON.recurrence,
      ),
    );
    await plainPage(canvasElement);
  },
};
export const RunsDrawerLight: Story = { ...RunsDrawer, ...light };

/** A phone: the rows stack, the list; a row chosen takes the page with Back; nothing sideways. */
export const Phone: Story = {
  args: phone,
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(within(canvasElement).getByRole('option', { name: /Into 2026–27/ }));
    await within(canvasElement).findByRole('button', { name: R.BACK_TO_LIST });
    await expect(slot(canvasElement, 'detail-title')).toHaveTextContent('Into 2026–27');
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await userEvent.click(within(canvasElement).getByRole('button', { name: R.BACK_TO_LIST }));
    await waitFor(() => expect(slot(canvasElement, 'rollovers-list')).toBeVisible());
  },
};
export const PhoneLight: Story = { ...Phone, ...light };

/** July live on a phone: the bar on a line of its own, nothing sideways. */
export const JulyLivePhone: Story = {
  args: { ...july(JULY_LIVE, JULY_3), ...phone },
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(pageOf(canvasElement));
    await expect(slot(row(canvasElement, 'standing'), 'run-bar')).toBeVisible();
  },
};
export const JulyLivePhoneLight: Story = { ...JulyLivePhone, ...light };

/** The confirm, warned with the last measured walk: what it reads, how big and how long. */
export const ConfirmMeasured: Story = {
  args: { seasons: DRY_FAILED },
  play: async ({ canvasElement }) => {
    // A failed dry run starts no week's wait: the press is open.
    const press = slot(row(canvasElement, 'standing'), 'dry-run-press');
    await expect(press).not.toHaveAttribute('data-refused');
    await userEvent.click(press);
    await waitFor(() => expect(dialog()).not.toBeNull());
    const cost = slot(must(dialog()), 'dry-run-cost');
    await expect(cost).toHaveTextContent('so it’s expensive');
    await expect(cost).toHaveTextContent(
      'read about 205 MB over 8,334 pages and took about 66 minutes',
    );
    await expect(must(dialog())).toHaveTextContent(W.CONFIRM_CHANGES_NOTHING);
    // Opening it wrote nothing.
    await expect(frame(canvasElement)).toHaveAttribute('data-calls', '');
  },
};
export const ConfirmMeasuredLight: Story = { ...ConfirmMeasured, ...light };

/** Nothing measured yet: the confirm still warns, and says there's no size to show. */
export const ConfirmUnmeasured: Story = {
  args: { seasons: NOTHING_YET },
  play: async ({ canvasElement }) => {
    await userEvent.click(slot(row(canvasElement, 'standing'), 'dry-run-press'));
    await waitFor(() => expect(dialog()).not.toBeNull());
    await expect(slot(must(dialog()), 'dry-run-cost')).toHaveTextContent(W.COST_UNMEASURED);
  },
};

/** A landing: the receipt's estimate is the warning's measure, and the coming season is selected. */
export const DryRunLanded: Story = {
  args: { seasons: DRY_FAILED, initialSearch: { season: 2026 } },
  play: async ({ canvasElement }) => {
    await userEvent.click(slot(row(canvasElement, 'standing'), 'dry-run-press'));
    await waitFor(() => expect(dialog()).not.toBeNull());
    await userEvent.click(
      within(must(dialog())).getByRole('button', { name: /Start the dry run/ }),
    );
    await waitFor(() => expect(toastTitle()).toHaveTextContent(W.STARTED));
    await expect(document.body).toHaveTextContent(W.startedLine('about 66 minutes'));
    await expect(frame(canvasElement)).toHaveAttribute('data-calls', 'dryRun');
    await waitFor(() =>
      expect(frame(canvasElement)).toHaveAttribute('data-search', '{"season":2027}'),
    );
  },
};

/** A refusal that still comes back: the server's sentence in a toast, never inline; nothing selected. */
export const DryRunRefused: Story = {
  args: { seasons: DRY_FAILED, answer: 'recent', initialSearch: { season: 2026 } },
  play: async ({ canvasElement }) => {
    await userEvent.click(slot(row(canvasElement, 'standing'), 'dry-run-press'));
    await waitFor(() => expect(dialog()).not.toBeNull());
    await userEvent.click(
      within(must(dialog())).getByRole('button', { name: /Start the dry run/ }),
    );
    await waitFor(() => expect(toastTitle()).toHaveTextContent(W.NOT_STARTED));
    await expect(frame(canvasElement)).toHaveAttribute('data-search', '{"season":2026}');
    await expect(pageOf(canvasElement)).not.toHaveTextContent(W.NOT_STARTED);
  },
};

/** The July pass's list, opened from the URL on a later page: read at once, that page only. */
export const ListOnLaterPage: Story = {
  args: {
    ...july(JULY_DONE, JULY_20),
    initialSearch: { season: 2027, page: 12 },
    pages: julyPages,
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(slot(canvasElement, 'pager-page-of')).toHaveTextContent('Page 13 of 66'),
    );
    await expect(frame(canvasElement)).toHaveAttribute('data-asked', '12');
    await expect(all(canvasElement, 'dormant-row')).toHaveLength(361);
    await plainPage(canvasElement);
  },
};
export const ListOnLaterPageLight: Story = { ...ListOnLaterPage, ...light };

/** The list's page didn't load: a toast with Try again, never an empty list. */
export const ListPageFailed: Story = {
  args: { ...july(JULY_DONE, JULY_20), initialSearch: { season: 2027 }, pages: () => 'fail' },
  play: async ({ canvasElement }) => {
    await expect(frame(canvasElement)).toHaveAttribute('data-asked', '');
    await userEvent.click(slot(canvasElement, 'dormant-toggle'));
    await waitFor(() => expect(toastTitle()).toHaveTextContent(W.LIST_FAILED));
    await expect(canvasElement.querySelectorAll('[data-slot="dormant-row"]')).toHaveLength(0);
    await expect(canvasElement).not.toHaveTextContent(W.listEmpty(true));
  },
};

/** A phone, the season's detail open with its list on a page: nothing sideways. */
export const PhoneDetail: Story = {
  args: {
    ...july(JULY_DONE, JULY_20),
    ...phone,
    initialSearch: { season: 2027, page: 1 },
    pages: julyPages,
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: R.BACK_TO_LIST });
    await waitFor(() =>
      expect(slot(canvasElement, 'pager-page-of')).toHaveTextContent('Page 2 of 66'),
    );
    // The list's table scrolls in its own box by design; nothing else moves sideways.
    await expectNoSidewaysScroll(pageOf(canvasElement), { except: ['dormant-scroll'] });
  },
};
export const PhoneDetailLight: Story = { ...PhoneDetail, ...light };
