import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';

import { EMPTY_LEDGER } from '../ledger/ledgerFixtures';
import { WeatherBoard, type WeatherCalls } from './weatherBoard';
import {
  BUSY,
  BUSY_REPAIR_PAGE,
  DEFERRED_PAGE,
  DUE_SOON,
  DUE_SOON_PAGE,
  FAILURES_PAGE,
  NEAR_TRIGGER_TODAY,
  NORMAL_PAGE,
  NOTHING_HISTORY,
  NOTHING_PAGE,
  NOTHING_TODAY,
  PARKED_PAGE,
  PAST_FREE_TODAY,
  QUIET_PAGE,
  RETRYING_PAGE,
  RUNNING_PAGE,
  SHUT,
  SHUT_PAGE,
  STOPPED_PAGE,
} from './weatherFixtures';

/**
 * Board 6.5 — Machinery › Weather in the console's frame at 1440 × 1240, on the board's clock (14:12
 * on Mon 14 Dec 2026, New York): the sidebar with *Weather* under *Pipelines*, the head's five stats,
 * the seven crons next run first, and the selected cron's detail with its bar. Every state the brief
 * lists: a normal in-season day, out of season, a chain running, quiet and cut off, a run with
 * failures of several causes, a gap repair with partial days deferred, the meter near and past its
 * marks with *Run now* refused, a reader without the capability, and nothing recorded yet. Each has
 * a four-up (both modes, both densities). Render one beside its board to compare.
 */
const meta = {
  title: 'Admin/Machinery/Weather',
  component: WeatherBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { view: NORMAL_PAGE },
} satisfies Meta<typeof WeatherBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const maybe = (root: ParentNode, name: string) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const detailOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-pane="detail"]'));
const rowNames = (root: HTMLElement) =>
  within(within(root).getByRole('listbox', { name: 'Weather crons' }))
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
const four = { parameters: { fourUp: true } } as const;

/** A normal in-season day: every cron on time, the most urgent (next due) selected. */
export const InSeason: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Weather');
    await expect(slot(canvasElement, 'weather-kicker')).toHaveTextContent(
      '7 crons · Open-Meteo and the NWS · on Convex',
    );
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent('Times in EST');
    // The sidebar: Weather under Pipelines, after Imagery, with its Convex tag; no dollars.
    const nav = page.getByRole('navigation', { name: 'Machinery' });
    const weather = within(nav).getByRole('button', { name: /^Weather/ });
    await expect(weather).toHaveAttribute('aria-current', 'true');
    await expect(weather).toHaveTextContent('Convex');
    await expect(canvasElement).not.toHaveTextContent('$');
    // The head's five stats.
    const head = slot(canvasElement, 'weather-head');
    await expect(slot(head, 'stat-meter')).toHaveTextContent('4,118');
    // Against the Open-Meteo day limit typed in the ledger — no 7,000 mark, no invented limit.
    await expect(slot(head, 'stat-meter')).toHaveTextContent('Of 10,000 free a day');
    await expect(slot(head, 'stat-meter')).not.toHaveTextContent('7,000');
    await expect(slot(head, 'stat-meter')).toHaveTextContent(
      'Yesterday 4,410 · peak this week 4,521',
    );
    await expect(maybe(head, 'meter-due')).toBeNull();
    await expect(slot(head, 'weather-meter')).toHaveAccessibleName(
      /entered in the ledger: 10,000 weighted calls a day/,
    );
    await expect(slot(head, 'stat-sentinels')).toHaveTextContent('Overnight air lows');
    // The night the lows are for, as its date: never the watch's tick as a fetch time.
    await expect(slot(head, 'stat-sentinels')).toHaveTextContent('Last stored night');
    await expect(slot(head, 'stat-sentinels')).toHaveTextContent('Mon 12 Oct · 3 of 3');
    await expect(slot(head, 'stat-archive')).toHaveTextContent('3,043 / 3,043');
    await expect(slot(head, 'stat-archive')).toHaveTextContent('Append done · bays complete');
    await expect(slot(head, 'stat-registry')).toHaveTextContent('3,043');
    await expect(slot(head, 'stat-registry')).toHaveTextContent('Reconciled Sunday');
    await expect(slot(head, 'stat-alerts')).toHaveTextContent('5 states · 14:01');
    // Nothing on the page says anything about the ice (D3).
    await expect(canvasElement).not.toHaveTextContent(/\b(ice|frozen|safe|skat)/i);
    // The seven, next run first: the interval crons' estimated next due leads.
    const names = rowNames(canvasElement);
    await expect(names).toHaveLength(7);
    await expect(must(names[0])).toMatch(/^Refresh NWS alerts/);
    // A fixed-time cron's cadence and next run in the viewer's clock; its time with the zone the tooltip.
    const rows = slots(canvasElement, 'cron-row-sub');
    const append = must(rows.find((r) => r.textContent?.startsWith('Daily · next 02:00 ·')));
    await expect(append).toHaveAttribute('title', 'Runs at 02:00 EST');
    await expect(canvasElement).toHaveTextContent('Every 15 minutes · 14:01 · 2 active');
    await expect(canvasElement).toHaveTextContent(
      'Weekly · next Sunday 00:00 · and after each load',
    );
    // The bar: Run now (R) pressable; Repair gaps now only where an append is selected.
    const bar = page.getByRole('toolbar', { name: 'This cron' });
    await expect(within(bar).getByRole('button', { name: /Run now/ })).toBeEnabled();
    await expect(within(bar).queryByRole('button', { name: /Repair gaps now/ })).toBeNull();
    expectNoSidewaysScroll(canvasElement);
  },
};
export const InSeasonLight: Story = { globals: { surface: 'admin', mode: 'light' } };
export const InSeasonFourUp: Story = { name: 'In season · four-up', ...four };

/** The board's own selection: the filter append, beside board 6.5. */
export const AppendSelected: Story = { args: { initialJob: 'append daily weather archive' } };
export const AppendSelectedLight: Story = {
  args: { initialJob: 'append daily weather archive' },
  globals: { surface: 'admin', mode: 'light' },
};

/** A cron pressed: its detail shows, its four stats, and Run now sends its job. */
export const PressRunNow: Story = {
  args: { initialJob: 'append daily weather archive', calls: { sent: [] } },
  play: async ({ canvasElement, args }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-title')).toHaveTextContent('Append daily weather archive');
    await expect(slot(detail, 'detail-state')).toHaveTextContent('On time');
    await expect(slot(detail, 'stat-run')).toHaveTextContent('77 steps');
    await expect(slot(detail, 'stat-stored')).toHaveTextContent('3,043 / 3,043');
    await expect(slot(detail, 'stat-weighted')).toHaveTextContent('3,652');
    await expect(slot(detail, 'stat-failed')).toHaveTextContent('Nothing failed');
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await userEvent.click(within(bar).getByRole('button', { name: /Run now/ }));
    const calls = args.calls as WeatherCalls;
    await waitFor(() =>
      expect(calls.sent).toEqual([
        { write: 'runNow', args: { job: 'append daily weather archive' } },
      ]),
    );
    await within(document.body).findByText('Started · Append daily weather archive');
  },
};

/**
 * *Repair gaps now* on an append starts the gap repair, not the append: its toast says where its run
 * shows, never "here".
 */
export const PressRepairOnAppend: Story = {
  args: { initialJob: 'append daily weather archive', calls: { sent: [] } },
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await userEvent.click(within(bar).getByRole('button', { name: /Repair gaps now/ }));
    const calls = args.calls as WeatherCalls;
    await waitFor(() => expect(calls.sent).toEqual([{ write: 'repairGapsNow', args: {} }]));
    await within(document.body).findByText('Started · Repair weather archive gaps');
    await within(document.body).findByText(
      'It runs in the background. Its run shows under Repair weather archive gaps.',
    );
  },
};

/**
 * An admin without expensive runs (D426): *Repair gaps now* drawn, disabled but focusable, its
 * tooltip and its description saying what it needs; *Run now* as ever.
 */
export const RepairLocked: Story = {
  args: { initialJob: 'append daily weather archive', calls: { sent: [] }, noExpensive: true },
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    const repair = within(bar).getByRole('button', { name: /Repair gaps now/ });
    await expect(repair).toHaveAttribute('aria-disabled', 'true');
    await expect(repair).toHaveAccessibleDescription(EXPENSIVE_RUN_REFUSAL);
    repair.focus();
    await expect(repair).toHaveFocus();
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="tooltip-body"]')).toHaveTextContent(
        EXPENSIVE_RUN_REFUSAL,
      ),
    );
    await userEvent.click(repair);
    await expect((args.calls as WeatherCalls).sent).toEqual([]);
    await expect(within(bar).getByRole('button', { name: /Run now/ })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  },
};
export const RepairLockedLight: Story = {
  ...RepairLocked,
  globals: { surface: 'admin', mode: 'light' },
};

/** The registry walk runs on schedule only: a plain line where *Run now* would be, no button. */
export const WalkScheduledOnly: Story = {
  args: { initialJob: 'reconcile weather cell registry' },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await expect(within(bar).queryAllByRole('button')).toHaveLength(0);
    await expect(bar).toHaveTextContent(
      'Runs on schedule only · It runs on Sundays and after each corpus load.',
    );
  },
};
export const WalkScheduledOnlyLight: Story = {
  args: { initialJob: 'reconcile weather cell registry' },
  globals: { surface: 'admin', mode: 'light' },
};

/** A refused press is a toast in the server's words, never inline. */
export const RefusedPress: Story = {
  args: { initialJob: 'refresh nws alerts', refuse: true },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await userEvent.click(within(bar).getByRole('button', { name: /Run now/ }));
    await waitFor(() =>
      expect(
        document.body.querySelector('[data-slot="toast-title"][data-type="bad"]'),
      ).toHaveTextContent('Didn’t start · Refresh NWS alerts'),
    );
    await expect(detailOf(canvasElement)).not.toHaveTextContent(BUSY);
  },
};

/** Out of season: the gate shut, the archive's presses refused with the reason as their tooltip. */
export const OutOfSeason: Story = {
  args: { view: SHUT_PAGE, initialJob: 'append daily weather archive' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'weather-shut')).toHaveTextContent(SHUT);
    const head = slot(canvasElement, 'weather-head');
    await expect(slot(head, 'stat-archive')).toHaveTextContent('Archive · last append');
    await expect(slot(head, 'stat-archive')).toHaveTextContent('Last appended');
    await expect(slot(detailOf(canvasElement), 'detail-assist')).toHaveTextContent(SHUT);
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await expect(within(bar).getByRole('button', { name: /Run now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(within(bar).getByRole('button', { name: /Repair gaps now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    await expect(within(nav).getByRole('button', { name: /^Weather/ })).toHaveTextContent(
      'off season',
    );
  },
};
export const OutOfSeasonFourUp: Story = {
  name: 'Out of season · four-up',
  args: { view: SHUT_PAGE },
  ...four,
};

/** A chain running: *Running · step 9*, its cells so far, Run now refused as busy. */
export const ChainRunning: Story = {
  args: { view: RUNNING_PAGE },
  play: async ({ canvasElement }) => {
    const names = rowNames(canvasElement);
    await expect(must(names[0])).toMatch(/^Append daily weather archive/);
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('Running · step 9');
    await expect(slot(detail, 'stat-run')).toHaveTextContent('Started 13:56 · Teagan');
    await expect(slot(detail, 'stat-stored')).toHaveTextContent('1,160 / 3,043');
    await expect(slot(detail, 'stat-weighted')).toHaveTextContent('This run so far');
    await expect(slot(detail, 'stat-failed')).toHaveTextContent('Timed out');
    await expect(slot(canvasElement, 'stat-archive')).toHaveTextContent('so far');
    // Never a retry the pipeline doesn't make (ruling 18).
    await expect(canvasElement).not.toHaveTextContent(/retr(y|ies|ying)|next try/i);
    await expect(slot(detail, 'detail-assist')).toHaveTextContent(
      '3 cells weren’t fetched (Open-Meteo didn’t answer in time). The gap repair at 05:00 asks',
    );
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    await expect(within(bar).getByRole('button', { name: /Run now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  },
};
export const ChainRunningFourUp: Story = {
  name: 'Chain running · four-up',
  args: { view: RUNNING_PAGE },
  ...four,
};

/** A chain quiet: *No word since 13:52*, amber, the lane late. */
export const ChainQuiet: Story = {
  args: { view: QUIET_PAGE },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('No word since 13:52');
    await expect(slot(detail, 'detail-assist')).toHaveTextContent('after step 9');
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    await expect(within(nav).getByRole('button', { name: /^Weather/ })).toHaveTextContent('late');
  },
};
export const ChainQuietFourUp: Story = {
  name: 'Chain quiet · four-up',
  args: { view: QUIET_PAGE },
  ...four,
};

/**
 * A chain past the action limit: a run cut off, amber — it tries again on its own at its next run
 * (Ma93) — and what that leaves for the gap repair.
 */
export const ChainStopped: Story = {
  args: { view: STOPPED_PAGE },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'detail-state')).toHaveTextContent('Cut off after step 31');
    await expect(slot(detail, 'detail-assist')).toHaveTextContent(
      'It was cut off after step 31 · 1,160 of 3,043 cells, and tries again on its own',
    );
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    await expect(within(nav).getByRole('button', { name: /^Weather/ })).toHaveTextContent(
      'retrying',
    );
  },
};

/**
 * The one state rule on the list: a first failure is *Retrying* (amber: it tries again on its own), a
 * third in a row *Failed* (red: a person has to step in) — and the red one leads the list.
 */
export const Retrying: Story = {
  args: { view: RETRYING_PAGE },
  play: async ({ canvasElement }) => {
    const names = rowNames(canvasElement);
    await expect(must(names[0])).toMatch(/^Refresh hazard weather/);
    await expect(must(names[1])).toMatch(/^Refresh NWS alerts/);
    const whens = slots(canvasElement, 'cron-row-when');
    await expect(must(whens[0])).toHaveTextContent('Failed');
    await expect(must(whens[0]).dataset.state).toBe('failed');
    await expect(must(whens[1])).toHaveTextContent('Retrying');
    await expect(must(whens[1]).dataset.state).toBe('retrying');
    await expect(canvasElement).toHaveTextContent('failed once · it’ll try again on its own');
    await expect(canvasElement).toHaveTextContent('failed 3 times in a row · needs a person');
    const squares = slots(canvasElement, 'cron-square');
    await expect(squares.slice(0, 2).map((q) => q.dataset.tone)).toEqual(['bad', 'warn']);
  },
};
export const RetryingLight: Story = {
  ...Retrying,
  globals: { surface: 'admin', mode: 'light' },
};

/** A key out of tries reads *Parked* on its cron's row, red: the page's failing work counted for it. */
export const Parked: Story = {
  args: { view: PARKED_PAGE },
  play: async ({ canvasElement }) => {
    const whens = slots(canvasElement, 'cron-row-when');
    const i = whens.findIndex((w) => w.dataset.state === 'parked');
    await expect(i).toBeGreaterThanOrEqual(0);
    await expect(must(rowNames(canvasElement)[i])).toMatch(/^Repair weather archive gaps/);
    await expect(must(whens[i])).toHaveTextContent('Parked');
  },
};
export const ParkedLight: Story = {
  ...Parked,
  globals: { surface: 'admin', mode: 'light' },
};

/** A run with failures of four causes: counted, caused, one sample each; still-failing keys. */
export const SeveralCauses: Story = {
  args: { view: FAILURES_PAGE, initialJob: 'append daily weather archive' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-failed')).toHaveTextContent('15');
    await expect(slot(detail, 'detail-assist')).toHaveTextContent(
      'for a few different reasons, listed below',
    );
    const causes = slots(detail, 'cron-cause');
    await expect(causes.map((c) => c.dataset.cause)).toEqual([
      'timeout',
      'rateLimit',
      'serverError',
      'emptyAnswer',
    ]);
  },
};
export const SeveralCausesFourUp: Story = {
  name: 'Several causes · four-up',
  args: { view: FAILURES_PAGE, initialJob: 'append daily weather archive' },
  ...four,
};

/** NWS with a state that didn't answer, and its still-failing key. */
export const StateFailing: Story = {
  args: { view: FAILURES_PAGE, initialJob: 'refresh nws alerts' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-states')).toHaveTextContent('4 / 5');
    await expect(slot(detail, 'detail-assist')).toHaveTextContent(
      '1 state didn’t answer (The NWS had a server error)',
    );
    await expect(slot(detail, 'detail-failing')).toHaveTextContent('ME');
  },
};

/** The gap repair with partial days put off to stay inside the day's budget. */
export const PartialDeferred: Story = {
  args: { view: DEFERRED_PAGE, initialJob: 'repair weather archive gaps' },
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-partial')).toHaveTextContent('96');
    await expect(slot(detail, 'stat-partial')).toHaveTextContent(
      '24 filled · 1 still partial · 23 deferred · 48 left as they are',
    );
    await expect(slot(detail, 'detail-assist')).toHaveTextContent('23 partial days were put off');
  },
};
export const PartialDeferredFourUp: Story = {
  name: 'Partial deferred · four-up',
  args: { view: DEFERRED_PAGE, initialJob: 'repair weather archive gaps' },
  ...four,
};

/** The meter near its trigger, the outlook drawn, and Repair gaps now refused (a run going). */
export const NearTrigger: Story = {
  args: { view: BUSY_REPAIR_PAGE, today: NEAR_TRIGGER_TODAY, initialJob: 'refresh nws alerts' },
  play: async ({ canvasElement }) => {
    const head = slot(canvasElement, 'weather-head');
    await expect(slot(head, 'meter-due')).toHaveTextContent(
      'About 3,806 more from the crons due today',
    );
    await expect(slot(head, 'stat-meter')).toHaveTextContent('6,913');
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    // NWS alerts offer no gap repair: it's the appends' (and the repair's own Run now).
    await expect(within(bar).queryByRole('button', { name: /Repair gaps now/ })).toBeNull();
    await expect(within(bar).getByRole('button', { name: /Run now/ })).toBeEnabled();
  },
};
export const NearTriggerFourUp: Story = {
  name: 'Near trigger · four-up',
  args: { view: BUSY_REPAIR_PAGE, today: NEAR_TRIGGER_TODAY },
  ...four,
};

/**
 * Within half an hour of a fixed time: *Run now* and *Repair gaps now* drawn disabled, the server's
 * sentence as the tooltip (a press would run the job twice beside its own tick).
 */
export const DueSoon: Story = {
  args: { view: DUE_SOON_PAGE, initialJob: 'append daily weather archive' },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This cron' });
    const run = within(bar).getByRole('button', { name: /Run now/ });
    await expect(run).toHaveAttribute('aria-disabled', 'true');
    await expect(within(bar).getByRole('button', { name: /Repair gaps now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    run.focus();
    await waitFor(() => expect(document.body).toHaveTextContent(DUE_SOON));
    await expect(DUE_SOON).not.toMatch(/\b(ice|frozen|safe|skat)/i);
  },
};
export const DueSoonFourUp: Story = {
  name: 'Due soon · four-up',
  args: { view: DUE_SOON_PAGE, initialJob: 'append daily weather archive' },
  ...four,
};

/** Past Open-Meteo's free day: red. */
export const PastFree: Story = {
  args: { today: PAST_FREE_TODAY },
  play: async ({ canvasElement }) => {
    const meter = slot(canvasElement, 'stat-meter');
    await expect(slot(meter, 'value')).toHaveAttribute('data-tone', 'bad');
    await expect(meter).toHaveTextContent('10,480');
  },
};

/**
 * No Open-Meteo limit typed in the ledger: the count alone — no bar, no tone, no *of N* — and a plain
 * *No free limit entered*, with *Enter one* to the ledger's Rates for someone who can type it.
 */
export const NoLimitTyped: Story = {
  args: { ledger: EMPTY_LEDGER.totals, today: PAST_FREE_TODAY },
  play: async ({ canvasElement }) => {
    const meter = slot(canvasElement, 'stat-meter');
    await expect(meter).toHaveTextContent('10,480');
    await expect(meter).toHaveTextContent('No free limit entered · Enter one');
    await expect(maybe(meter, 'weather-meter')).toBeNull();
    // Past what the old constant called the free day, and still no red: no limit, no tone.
    await expect(slot(meter, 'value')).not.toHaveAttribute('data-tone', 'bad');
    await expect(meter).not.toHaveTextContent(/of 10,000|7,000/);
    await expect(slot(meter, 'meter-enter-limit')).toHaveAttribute(
      'href',
      '#/admin/machinery/ledger?rates=1&rate=open-meteo.limit',
    );
  },
};
export const NoLimitTypedLight: Story = {
  args: { ledger: EMPTY_LEDGER.totals, today: PAST_FREE_TODAY },
  globals: { surface: 'admin', mode: 'light' },
};

/** No limit typed, and a viewer who can't type one: said, with no link. */
export const NoLimitReader: Story = {
  args: { ledger: EMPTY_LEDGER.totals, typesLimits: false },
  play: async ({ canvasElement }) => {
    const meter = slot(canvasElement, 'stat-meter');
    await expect(meter).toHaveTextContent('No free limit entered');
    await expect(maybe(meter, 'meter-enter-limit')).toBeNull();
  },
};

/** The ledger's totals not held (loading, failed, withheld): the count alone, nothing said of a limit. */
export const LimitUnread: Story = {
  args: { ledger: null },
  play: async ({ canvasElement }) => {
    const meter = slot(canvasElement, 'stat-meter');
    await expect(meter).toHaveTextContent('4,118');
    await expect(maybe(meter, 'meter-of')).toBeNull();
    await expect(maybe(meter, 'weather-meter')).toBeNull();
  },
};

/** A reader without `machinery.weather` nor the lows' capability: no bar, the lows not shown. */
export const Reader: Story = {
  args: { readOnly: true, noLows: true },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('toolbar', { name: 'This cron' })).toBeNull();
    await expect(slot(canvasElement, 'stat-sentinels')).toHaveTextContent('Not shown');
  },
};
export const ReaderFourUp: Story = {
  name: 'Reader · four-up',
  args: { readOnly: true, noLows: true },
  ...four,
};

/** Nothing recorded yet: every cron *Not recorded yet*, the archive stats a dash. */
export const NothingRecorded: Story = {
  args: { view: NOTHING_PAGE, today: NOTHING_TODAY, history: NOTHING_HISTORY, lows: null },
  play: async ({ canvasElement }) => {
    const whens = slots(canvasElement, 'cron-row-when');
    await expect(whens).toHaveLength(7);
    for (const w of whens) await expect(w).toHaveTextContent('Not recorded yet');
    const head = slot(canvasElement, 'weather-head');
    await expect(slot(head, 'stat-archive')).toHaveTextContent('—');
    await expect(slot(head, 'stat-registry')).toHaveTextContent('Not counted yet');
    await expect(slot(head, 'stat-alerts')).toHaveTextContent('Not fetched yet');
    await expect(slot(head, 'stat-meter')).toHaveTextContent('Yesterday not recorded');
  },
};
export const NothingRecordedFourUp: Story = {
  name: 'Nothing recorded · four-up',
  args: { view: NOTHING_PAGE, today: NOTHING_TODAY, history: NOTHING_HISTORY, lows: null },
  ...four,
};

/** The page's read on its way. */
export const Loading: Story = { args: { read: 'loading' } };
