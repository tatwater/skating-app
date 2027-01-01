import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';
import {
  Fragment,
  type ReactNode,
  type UIEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Button } from '@/components/kit/button';
import { ListEnd } from '@/components/kit/list-end';
import { CellLoader } from '@/components/kit/meter';
import { Section } from '@/components/kit/section-slug';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/kit/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { cn } from '@/lib/utils';

import { clock } from '../runs/runFormat';
import { cronSubLine, stateWord } from './CronCard';
import { CronCauseList } from './CronCauseList';
import { CronTickStrip } from './CronTickStrip';
import { CronWorkList } from './CronWorkList';
import {
  type ChainTone,
  isOpenChain,
  runCauses,
  runChain,
  runOutcomeWordsAt,
  runRowTone,
} from './cronChain';
import {
  dayClock,
  dayWords,
  isFixedTime,
  nextRunWords,
  scheduleWords,
  shortWhen,
  tookWords,
} from './cronFormat';
import {
  type CronReading,
  type CronTone,
  type CronWork,
  cronReading,
  foldQuiet,
  MAX_OPEN_BY_ITSELF,
  opensByItself,
  type RunsListRow,
} from './cronModel';
import type { CronJobView, CronRunRow, CronRunView, CronTickView, CronWorkView } from './cronViews';
import {
  CHAIN_WORDS,
  CRON_WORDS,
  countLabel,
  countsLine,
  countValueWords,
  RUN_OUTCOME_WORDS,
  runPressedWords,
} from './cronWords';

/**
 * **A pipeline's runs drawer** (boards 6.4 *Runs* and *Runs · Pump*; 6.6 and 6.7 draw the same for
 * Notifications and Rollovers) — the view, fed by props; `CronRunsDrawer` wires it to the reads.
 *
 * - **One tab per cron of the pipeline**, each mirroring its card: its square, its name, its state
 *   or last time, its schedule — so switching histories is one press.
 * - **What's stuck** (`CronWorkList`), when the cron has work failing or parked: what it is, why, and
 *   whether another try can help. A cron that runs fine can still hold some, so its runs don't say.
 * - **The strip** of the cron's ticks over the range (`CronTickStrip`).
 * - **The runs**: *All* (the runs, with the quiet ticks between them folded into one line each —
 *   *12 quiet checks · 13:54–14:00*), *Did something* (the runs alone) and *Failed*. The *Failed*
 *   read lists failed runs only, so a killed run is under *All* — the list says so (Ma29).
 * - **A run's log opens in place**: a failed or killed run's opens by itself (the first few, each one
 *   a read), a successful one's stays collapsed until asked. A press of *Run now* says who pressed.
 *   A duration is drawn only where one was measured: a mutation job's is never "0 ms".
 * - **Older runs load as you scroll**, 25 at a time.
 * - **The foot** is the page's (the poll's *Run now*); no foot, no bar.
 *
 * **The same list in place** (`CronRunsPaneView`, board 6.5's *Runs*): no sheet, no tabs and no
 * strip — a section in the page's detail pane, the run's day and its start in columns of their own,
 * older runs loading as the list's end comes into view. One list, two containers. **Narrow**
 * (`narrow`, a phone's pane): one column for the run — its day and time, its outcome wrapping under
 * them — beside its log button, no count or duration columns (the open row's detail says them), so
 * nothing scrolls sideways. A long outcome wraps wherever the table doesn't truncate it.
 *
 * **Chained runs** (D349) draw in both: an open chain says how it is going (*Running · step 12*,
 * *Step 12 · no word since 14:02*, *Cut off after step 12*) with no end and no duration; a closed one
 * its steps and how many pieces failed; its open row shows what it did (its counts, in the page's
 * words), its failures by cause, and its log.
 */

export type CronRunsFilterView = 'all' | 'worked' | 'failed';

/** What an empty list says, by filter, over the defaults (*No runs yet*, *No failed runs*). */
export type CronRunsEmptyLabels = Readonly<Partial<Record<CronRunsFilterView, string>>>;

/** A count column of a job's runs table: the run's `counts[key]` under `label`. */
export type CronRunsColumn = { key: string; label: string };

/** Where the runs list stands. */
export type CronRunsStatus = 'loading' | 'more' | 'fetching' | 'done' | 'error';

export type CronRunsViewProps = {
  open: boolean;
  onClose: () => void;
  /** The sheet's title ("Imagery runs"). */
  title: string;
  /**
   * The pipeline's crons, as the tabs read them (each with its short name, what its last run did in
   * the page's words — its counts otherwise — and the failing and parked work the page counted for
   * it, where it has any, so a tab reads *parked* as its card does); `undefined` while they load.
   */
  tabs:
    | readonly { job: CronJobView; label: string; headline?: string | null; work?: CronWork }[]
    | undefined;
  /** The open cron's registered name. */
  job: string;
  onJobChange: (job: string) => void;
  /** What the open cron has failing or parked, and why; nothing is drawn without any. */
  stuck?: CronWorkView | undefined;
  strip: {
    ticks: readonly CronTickView[] | undefined;
    truncated: boolean;
    from: number;
    to: number;
    label: string;
  };
  filter: CronRunsFilterView;
  onFilterChange: (filter: CronRunsFilterView) => void;
  /** The runs read so far, newest first; `undefined` while the first page loads. */
  runs: readonly CronRunRow[] | undefined;
  status: CronRunsStatus;
  onLoadMore: () => void;
  /** The open cron's count columns (none by default: the outcome line carries its counts). */
  columns?: readonly CronRunsColumn[];
  /** What a run did, in the page's words ("6 new"); its detail or counts otherwise. */
  headlineOf?: (run: CronRunRow) => string | null;
  /** A run's log, drawn when its row is open. */
  logFor: (run: CronRunRow, label: string) => ReactNode;
  /** A chained run's count keys in the page's words, over the defaults (`DEFAULT_COUNT_LABELS`). */
  countLabels?: Readonly<Record<string, string>>;
  /** The foot's action (the poll's *Run now*); none, no foot. */
  foot?: ReactNode;
  /**
   * A run the page names (a `?run=` link): its log starts open when the run is among those read
   * (the newest page first, then as older pages load).
   */
  openRun?: string;
  now: number;
  timeZone?: string;
  /** Where the sheet portals (a story's frame). */
  container?: HTMLElement | null;
  /** Whether the page behind is inert while it is open (a story's pair keeps both quads live). */
  modal?: boolean;
};

/** Within this of the list's end, the reader has scrolled down for more. */
const BOTTOM_SLACK_PX = 240;

export function CronRunsView(props: CronRunsViewProps) {
  const { open, onClose, title, container, modal = true } = props;
  return (
    <Sheet
      open={open}
      modal={modal}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent size="drawer" {...(container !== undefined && { container })}>
        <div data-slot="cron-runs" className="flex min-h-0 flex-1 flex-col">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          <CronRunsBody {...props} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CronRunsBody({
  tabs,
  job,
  onJobChange,
  stuck,
  strip,
  filter,
  onFilterChange,
  runs,
  status,
  onLoadMore,
  columns = [],
  headlineOf,
  logFor,
  countLabels,
  foot,
  openRun,
  now,
  timeZone,
}: CronRunsViewProps) {
  const currentTab = tabs?.find((t) => t.job.job === job);
  const current = currentTab?.job ?? null;
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (status === 'more' && el.scrollTop + el.clientHeight >= el.scrollHeight - BOTTOM_SLACK_PX) {
      onLoadMore();
    }
  };
  const describe = useMemo(
    () => describeTick(runs, headlineOf, now, timeZone),
    [runs, headlineOf, now, timeZone],
  );
  return (
    <>
      <CronTabs tabs={tabs} job={job} onJobChange={onJobChange} now={now} timeZone={timeZone} />
      <SheetBody className="gap-(--space-6) bg-panel pt-(--space-5_5)" onScroll={onScroll}>
        {stuck !== undefined && stuck.parked + stuck.failing > 0 && (
          <CronWorkList work={stuck} now={now} {...(timeZone !== undefined && { timeZone })} />
        )}
        <CronTickStrip
          ticks={strip.ticks}
          from={strip.from}
          to={strip.to}
          truncated={strip.truncated}
          sparse={current?.record === 'sparse'}
          label={strip.label}
          now={now}
          {...(timeZone !== undefined && { timeZone })}
          describe={describe}
        />
        <RunsSection
          key={`${job}:${filter}`}
          current={current}
          {...(currentTab?.work !== undefined && { work: currentTab.work })}
          ticks={strip.ticks}
          filter={filter}
          onFilterChange={onFilterChange}
          runs={runs}
          status={status}
          columns={columns}
          headlineOf={headlineOf}
          logFor={logFor}
          countLabels={countLabels}
          layout="drawer"
          filters
          openRun={openRun}
          now={now}
          timeZone={timeZone}
        />
      </SheetBody>
      {foot !== undefined && foot !== null && (
        <SheetFooter full data-slot="cron-runs-foot">
          {foot}
        </SheetFooter>
      )}
    </>
  );
}

// ── The tabs ─────────────────────────────────────────────────────────────────────────────────

const LED: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

function CronTabs({
  tabs,
  job,
  onJobChange,
  now,
  timeZone,
}: Pick<CronRunsViewProps, 'tabs' | 'job' | 'onJobChange' | 'now' | 'timeZone'>) {
  if (tabs === undefined) {
    return (
      <div className="flex h-[3.95rem] shrink-0 items-center border-b border-solid border-line px-gutter">
        <CellLoader label={CRON_WORDS.runs} />
      </div>
    );
  }
  return (
    <TabsPrimitive.Root
      value={job}
      onValueChange={(v) => {
        if (typeof v === 'string') onJobChange(v);
      }}
    >
      <TabsPrimitive.List
        data-slot="cron-tabs"
        className="flex shrink-0 border-b border-solid border-line"
      >
        {tabs.map(({ job: j, label, headline, work }) => (
          <CronTab
            key={j.job}
            job={j}
            {...(work !== undefined && { work })}
            label={label}
            headline={headline === undefined ? countsLine(j.lastRun?.counts ?? null) : headline}
            now={now}
            timeZone={timeZone}
          />
        ))}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}

function CronTab({
  job,
  work,
  label,
  headline,
  now,
  timeZone,
}: {
  job: CronJobView;
  work?: CronWork;
  label: string;
  headline: string | null;
  now: number;
  timeZone: string | undefined;
}) {
  const reading = cronReading(job, now, undefined, work);
  const when = tabWhen(reading, now, timeZone);
  const sub = cronSubLine(job, reading, headline, now, timeZone, work);
  return (
    <TabsPrimitive.Tab
      value={job.job}
      data-slot="cron-tab"
      data-state={reading.state}
      data-tone={reading.tone}
      className={cn(
        'group/tab relative grid min-w-0 flex-1 basis-0 cursor-pointer grid-cols-[var(--stroke-tick)_minmax(0,1fr)_auto] items-baseline gap-x-(--space-2_5) gap-y-(--space-1_5)',
        'border-0 border-l border-solid border-line bg-transparent px-gutter pt-[0.8rem] pb-(--space-3) text-left first:border-l-0',
        'text-fg3 outline-none transition-[background-color] duration-(--duration-fast) ease-standard',
        'lit:not-data-active:bg-lift-03 focus-visible:shadow-focus',
        'data-active:bg-panel',
        // The open tab: a 2 px rule along its top, and its foot opens into the body below.
        'data-active:before:absolute data-active:before:inset-x-0 data-active:before:top-0 data-active:before:h-(--space-0_5) data-active:before:bg-fg data-active:before:content-[""]',
        'data-active:after:absolute data-active:after:inset-x-0 data-active:after:-bottom-px data-active:after:h-px data-active:after:bg-panel data-active:after:content-[""]',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-(--stroke-tick) self-center', LED[reading.tone])}
      />
      <b
        className={cn(
          'truncate text-body leading-snug font-medium text-fg2 group-data-active/tab:text-fg',
          reading.tone === 'bad' && 'text-bad group-data-active/tab:text-bad',
          reading.tone === 'warn' && 'text-warn group-data-active/tab:text-warn',
        )}
      >
        {label}
      </b>
      <span
        data-slot="cron-tab-when"
        className={cn(
          'text-right font-(family-name:--family-mono) leading-none whitespace-nowrap',
          reading.state === 'ok'
            ? 'text-mono-sm text-fg3'
            : 'text-kick font-medium tracking-micro uppercase',
          reading.tone === 'live' && 'text-fg',
          reading.tone === 'bad' && 'text-bad',
          reading.tone === 'warn' && 'text-warn',
          reading.tone === 'hollow' && 'text-fg3',
        )}
      >
        {when}
      </span>
      <small className="col-start-2 col-end-4 truncate text-assist leading-snug text-fg3 group-data-active/tab:text-fg2">
        {sub}
      </small>
    </TabsPrimitive.Tab>
  );
}

function tabWhen(reading: CronReading, now: number, timeZone: string | undefined): string {
  if (reading.state === 'ok' && reading.at !== null) return shortWhen(reading.at, now, timeZone);
  return stateWord(reading.state);
}

// ── The runs ─────────────────────────────────────────────────────────────────────────────────

/** Where the list is drawn: the drawer's sheet, or in place in a page's pane. */
type RunsLayout = 'drawer' | 'pane';

type RunsSectionProps = {
  current: CronJobView | null;
  /** The work the page counted for `current`, where it has any. */
  work?: CronWork | undefined;
  ticks: readonly CronTickView[] | undefined;
  filter: CronRunsFilterView;
  onFilterChange: (f: CronRunsFilterView) => void;
  runs: readonly CronRunRow[] | undefined;
  status: CronRunsStatus;
  onLoadMore?: () => void;
  columns: readonly CronRunsColumn[];
  headlineOf: CronRunsViewProps['headlineOf'];
  logFor: CronRunsViewProps['logFor'];
  countLabels: CronRunsViewProps['countLabels'];
  layout: RunsLayout;
  /** Draw the filter's toggle (the drawer's; a pane's when the page asks). */
  filters: boolean;
  /** A run the page names (a `?run=` link): its log starts open, beside the rule's. */
  openRun?: string | undefined;
  /** In place on a phone's pane: one column for the run, its outcome wrapping under its time. */
  narrow?: boolean;
  emptyLabel?: CronRunsEmptyLabels | undefined;
  now: number;
  timeZone: string | undefined;
};

function RunsSection({
  current,
  work,
  ticks,
  filter,
  onFilterChange,
  runs,
  status,
  onLoadMore,
  columns,
  headlineOf,
  logFor,
  countLabels,
  layout,
  filters,
  openRun,
  narrow = false,
  emptyLabel,
  now,
  timeZone,
}: RunsSectionProps) {
  // Which logs the reader opened or closed; the rest follow the rule (failed open, the first few).
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const rows: RunsListRow[] = useMemo(() => {
    if (runs === undefined) return [];
    if (filter === 'all') return foldQuiet(runs, ticks ?? [], status === 'done');
    return runs.map((run) => ({ kind: 'run' as const, run }));
  }, [runs, ticks, filter, status]);
  const openByRule = useMemo(() => {
    const ids = new Set<string>();
    // The run a link names opens whatever the rule says (and doesn't use up the rule's few).
    if (openRun !== undefined && (runs ?? []).some((r) => r.id === openRun)) ids.add(openRun);
    for (const run of runs ?? []) {
      if (ids.size >= MAX_OPEN_BY_ITSELF + (ids.has(openRun ?? '') ? 1 : 0)) break;
      if (opensByItself(run)) ids.add(run.id);
    }
    return ids;
  }, [runs, openRun]);
  const isOpen = (id: string) => toggled.get(id) ?? openByRule.has(id);
  const toggle = (id: string) =>
    setToggled((m) => new Map(m).set(id, !(m.get(id) ?? openByRule.has(id))));
  // Narrow: no column but the run's and its log button's (the open row's detail says the rest).
  const slim = narrow && layout === 'pane';
  const shown = slim ? [] : columns;
  const timed = !slim && (runs ?? []).some((r) => r.durationMs !== null);
  // A chained job's runs say their steps (board 6.5's *Batches*, which reads *Steps*).
  const chained = !slim && (runs ?? []).some((r) => runChain(r) !== null);
  const split = layout === 'pane' && !slim;
  const span =
    (slim ? 3 : 4) + shown.length + (timed ? 1 : 0) + (chained ? 1 : 0) + (split ? 1 : 0);
  const right = !filters || current === null ? null : headRight(current, now, timeZone, work);

  return (
    <section
      data-slot="cron-runs-list"
      aria-label={layout === 'drawer' ? CRON_WORDS.runs : undefined}
      className="flex flex-col"
    >
      {filters && (
        <div className="mb-(--space-1) flex items-center gap-(--space-3)">
          <ToggleGroup
            aria-label={CRON_WORDS.filterLabel}
            value={filter}
            onValueChange={(v) => onFilterChange(v as CronRunsFilterView)}
          >
            <ToggleGroupItem value="all">{CRON_WORDS.filters.all}</ToggleGroupItem>
            <ToggleGroupItem value="worked">{CRON_WORDS.filters.worked}</ToggleGroupItem>
            <ToggleGroupItem value="failed">{CRON_WORDS.filters.failed}</ToggleGroupItem>
          </ToggleGroup>
          {right !== null && (
            <span
              data-slot="cron-runs-right"
              className="ml-auto truncate font-(family-name:--family-mono) text-mono-sm leading-none tracking-micro text-fg3 uppercase"
            >
              {right}
            </span>
          )}
        </div>
      )}
      {filter === 'failed' && (
        <p data-slot="cron-runs-killed-note" className="m-0 mt-(--space-2) text-assist text-fg3">
          {CRON_WORDS.failedOmitsKilled}
        </p>
      )}
      <div className="-mx-gutter">
        {/* The drawer's sheet is a panel; in place, the table keeps the kit's own ground (the page's). */}
        {/* In place the columns keep the board's widths and the outcome takes the rest (fixed). */}
        <Table
          className={cn(
            split || slim ? 'table-fixed' : '[--table-ground:var(--panel)]',
            slim && 'w-full',
          )}
        >
          <TableHeader>
            <tr>
              <TableHead className="w-[2.125rem] pr-0" />
              {slim ? (
                <TableHead>{CRON_WORDS.columns.run}</TableHead>
              ) : split ? (
                <>
                  <TableHead className="w-[4.25rem]">{CRON_WORDS.columns.day}</TableHead>
                  <TableHead className="w-[5rem] pl-(--space-5_5)">
                    {CRON_WORDS.columns.started}
                  </TableHead>
                </>
              ) : (
                <TableHead>{CRON_WORDS.columns.run}</TableHead>
              )}
              {timed && (
                <TableHead align="end" className="w-[4.5rem]">
                  {CRON_WORDS.columns.took}
                </TableHead>
              )}
              {chained && (
                <TableHead align="end" className="w-[4.75rem]">
                  {countLabels?.steps ?? CHAIN_WORDS.steps}
                </TableHead>
              )}
              {shown.map((c) => (
                <TableHead key={c.key} align="end" className="w-[4.75rem]">
                  {c.label}
                </TableHead>
              ))}
              {!slim && (
                <TableHead className="pl-(--space-5_5)">{CRON_WORDS.columns.outcome}</TableHead>
              )}
              <TableHead className={slim ? 'w-[5.5rem]' : 'w-[6.3rem]'} />
            </tr>
          </TableHeader>
          <TableBody>
            {rows.map((row) =>
              row.kind === 'quiet' ? (
                <QuietRow
                  key={`q${row.to}`}
                  row={row}
                  sparse={current?.record === 'sparse'}
                  span={span}
                  now={now}
                  timeZone={timeZone}
                />
              ) : (
                <Fragment key={row.run.id}>
                  <RunRow
                    run={row.run}
                    timed={timed}
                    chained={chained}
                    split={split}
                    slim={slim}
                    columns={shown}
                    headlineOf={headlineOf}
                    open={isOpen(row.run.id)}
                    onToggle={() => toggle(row.run.id)}
                    now={now}
                    timeZone={timeZone}
                  />
                  {isOpen(row.run.id) && (
                    <tr data-slot="cron-run-logrow">
                      <td
                        colSpan={span}
                        className="bg-lift-05 px-gutter pt-(--space-1_5) pb-(--space-4)"
                      >
                        <RunDetail
                          run={row.run}
                          countLabels={countLabels}
                          now={now}
                          timeZone={timeZone}
                        >
                          {logFor(
                            row.run,
                            CRON_WORDS.logLabel(dayClock(row.run.startedAt, now, timeZone)),
                          )}
                        </RunDetail>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ),
            )}
          </TableBody>
        </Table>
        <ListFoot
          status={status}
          empty={rows.length === 0}
          filter={filter}
          emptyLabel={emptyLabel}
          {...(layout === 'pane' && onLoadMore !== undefined && { onReachEnd: onLoadMore })}
        />
      </div>
    </section>
  );
}

/**
 * The table head's right: a schedule and its last run (an interval), or its next (a fixed time) —
 * its last when the next can't be named.
 */
export function headRight(
  job: CronJobView,
  now: number,
  timeZone: string | undefined,
  work?: CronWork,
): string {
  const reading = cronReading(job, now, undefined, work);
  const parts = [scheduleWords(job.schedule, now, timeZone)];
  // The schedule already says its clock (*Daily at 05:50 EDT*): the next run says its day alone.
  // A next run that can't be named (a weekly cron with no real weekday) gives way to the last.
  const next =
    isFixedTime(job.schedule) && reading.nextAt !== null
      ? nextRunWords(job.schedule, reading.nextAt, now, timeZone)
      : null;
  if (next !== null) parts.push(CRON_WORDS.next(next));
  else if (reading.at !== null) parts.push(CRON_WORDS.last(shortWhen(reading.at, now, timeZone)));
  return parts.join(' · ');
}

const ROW_TONE: Record<ChainTone, string> = {
  bad: 'text-bad',
  warn: 'text-warn',
  live: 'text-fg',
  quiet: 'text-fg2',
};
const DOT_TONE: Record<ChainTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
};

/** What a run's outcome cell says: the page's words, the run's own, its counts, or its outcome. */
export function runOutcomeWords(
  run: CronRunView,
  headlineOf?: (run: CronRunView) => string | null,
): string {
  const own = headlineOf?.(run) ?? null;
  if (own !== null) return own;
  if (run.outcome === 'failed' || run.outcome === 'killed') {
    return run.error ?? run.detail ?? RUN_OUTCOME_WORDS[run.outcome];
  }
  return run.detail ?? countsLine(run.counts) ?? RUN_OUTCOME_WORDS[run.outcome];
}

/** A run's outcome at `now`: a chained run's progress or its close, else {@link runOutcomeWords}. */
function outcomeAt(
  run: CronRunRow,
  now: number,
  timeZone: string | undefined,
  headlineOf: CronRunsViewProps['headlineOf'],
): string {
  return runOutcomeWordsAt(run, now, timeZone, headlineOf, (r) => runOutcomeWords(r, headlineOf));
}

function RunRow({
  run,
  timed,
  chained,
  split,
  slim = false,
  columns,
  headlineOf,
  open,
  onToggle,
  now,
  timeZone,
}: {
  run: CronRunRow;
  timed: boolean;
  chained: boolean;
  split: boolean;
  /** Narrow: the run's time and its outcome, wrapping, in one cell. */
  slim?: boolean;
  columns: readonly CronRunsColumn[];
  headlineOf: CronRunsViewProps['headlineOf'];
  open: boolean;
  onToggle: () => void;
  now: number;
  timeZone: string | undefined;
}) {
  const tone = runRowTone(run, now);
  const when = dayClock(run.startedAt, now, timeZone);
  const outcome = outcomeAt(run, now, timeZone, headlineOf);
  const pressed = runPressedWords(run);
  const chain = runChain(run);
  const ink = tone === 'quiet' ? 'text-fg' : ROW_TONE[tone];
  return (
    <TableRow
      data-slot="cron-run"
      data-run={run.id}
      data-outcome={run.outcome}
      data-tone={tone}
      data-chain={chain === null ? undefined : isOpenChain(run) ? 'open' : 'closed'}
      data-open={open ? '' : undefined}
      className={cn(open && 'bg-lift-05 [&>td:first-child]:shadow-select-rule')}
    >
      <TableCell className="pr-0">
        <span
          aria-hidden="true"
          className={cn('inline-block size-(--stroke-tick)', DOT_TONE[tone])}
        />
      </TableCell>
      {slim ? (
        <TableCell data-slot="cron-run-slim" className="whitespace-normal">
          <span className={cn('block whitespace-nowrap', ink)}>{when}</span>
          <span
            data-slot="cron-run-outcome"
            className={cn(
              'mt-(--space-1) block font-(family-name:--family-mono) text-mono-sm font-medium [overflow-wrap:anywhere]',
              ROW_TONE[tone],
            )}
          >
            {outcome}
          </span>
          {pressed !== null && (
            <span data-slot="cron-run-pressed" className="block text-assist text-fg3">
              {pressed}
            </span>
          )}
        </TableCell>
      ) : split ? (
        <>
          <TableCell data-slot="cron-run-day" className={cn('truncate', ink)}>
            {dayWords(run.startedAt, now, timeZone)}
          </TableCell>
          <TableCell
            data-slot="cron-run-started"
            mono
            className="pl-(--space-5_5) whitespace-nowrap text-fg3"
          >
            {clock(run.startedAt, timeZone)}
          </TableCell>
        </>
      ) : (
        <TableCell className={cn('whitespace-nowrap', ink)}>{when}</TableCell>
      )}
      {timed && (
        <TableCell
          align="end"
          mono
          data-slot="cron-run-took"
          className="whitespace-nowrap text-fg3"
        >
          {isOpenChain(run)
            ? CHAIN_WORDS.noDuration
            : run.durationMs === null
              ? ''
              : tookWords(run.durationMs)}
        </TableCell>
      )}
      {chained && (
        <TableCell
          align="end"
          mono
          data-slot="cron-run-steps"
          className="whitespace-nowrap text-fg3"
        >
          {chain === null ? '' : chain.steps.toLocaleString('en-US')}
        </TableCell>
      )}
      {columns.map((c) => (
        <TableCell key={c.key} align="end" mono className="whitespace-nowrap text-fg3">
          {countValueWords(c.key, run.counts?.[c.key] ?? 0)}
        </TableCell>
      ))}
      {!slim && (
        <TableCell
          className={cn(
            'pl-(--space-5_5)',
            // In place the row keeps the board's one line: the outcome truncates (its whole text is
            // its title, and an open row's detail says the error in full). In the drawer a long one
            // wraps, never widening the table.
            split ? 'truncate' : '[overflow-wrap:anywhere]',
          )}
          {...(split && { title: pressed === null ? outcome : `${outcome} · ${pressed}` })}
        >
          <span
            data-slot="cron-run-outcome"
            className={cn(
              'font-(family-name:--family-mono) text-mono-sm font-medium',
              ROW_TONE[tone],
            )}
          >
            {outcome}
          </span>
          {pressed !== null && (
            <span data-slot="cron-run-pressed" className="ml-(--space-2) text-assist text-fg3">
              {pressed}
            </span>
          )}
        </TableCell>
      )}
      <TableCell align="end">
        <Button
          size="xs"
          data-slot="cron-run-log-toggle"
          aria-expanded={open}
          aria-label={`${open ? CRON_WORDS.hideLog : CRON_WORDS.log} · ${when}`}
          onClick={onToggle}
          className={cn(open && 'bg-lift-12 inset-ring-fg2 text-fg')}
        >
          {open ? CRON_WORDS.hideLog : CRON_WORDS.log}
        </Button>
      </TableCell>
    </TableRow>
  );
}

/**
 * An open run's detail: a chained run (or one that kept failures by cause) says what it did — its
 * counts in the page's words, its error, its failures by cause — over its log. Any other run is its
 * log alone, as before.
 */
function RunDetail({
  run,
  countLabels,
  now,
  timeZone,
  children,
}: {
  run: CronRunRow;
  countLabels: CronRunsViewProps['countLabels'];
  now: number;
  timeZone: string | undefined;
  children: ReactNode;
}) {
  const causes = runCauses(run);
  if (runChain(run) === null && causes.length === 0) return <>{children}</>;
  const counts = Object.entries(run.counts ?? {}).filter(([, n]) => Number.isFinite(n));
  return (
    <div data-slot="cron-run-detail" className="flex flex-col gap-(--space-3_5)">
      {run.error !== null && run.outcome !== 'ok' && (
        <p
          data-slot="cron-run-error"
          className="m-0 font-(family-name:--family-mono) text-mono-sm leading-snug text-bad"
        >
          {run.error}
        </p>
      )}
      {counts.length > 0 && (
        <dl
          data-slot="cron-run-counts"
          aria-label={CHAIN_WORDS.countsLabel}
          className="m-0 grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-(--space-5) gap-y-(--space-2_5)"
        >
          {counts.map(([key, n]) => (
            <div
              key={key}
              data-slot="cron-run-count"
              data-key={key}
              className="flex flex-col gap-(--space-1)"
            >
              <dt className="truncate text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
                {countLabel(key, countLabels)}
              </dt>
              <dd className="m-0 font-(family-name:--family-mono) text-mono-sm leading-none text-fg1 tabular-nums">
                {countValueWords(key, n)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <CronCauseList causes={causes} now={now} {...(timeZone !== undefined && { timeZone })} />
      {children}
    </div>
  );
}

/** The quiet ticks between two runs, folded into one line. */
function QuietRow({
  row,
  sparse,
  span,
  now,
  timeZone,
}: {
  row: Extract<RunsListRow, { kind: 'quiet' }>;
  sparse: boolean;
  span: number;
  now: number;
  timeZone: string | undefined;
}) {
  const count = sparse ? CRON_WORDS.quietHours(row.count) : CRON_WORDS.quietChecks(row.count);
  // Over more than one day each end says its day: a daily cron's checks are all at one clock time.
  const oneDay = dayWords(row.from, now, timeZone) === dayWords(row.to, now, timeZone);
  const range =
    row.from === row.to
      ? shortWhen(row.to, now, timeZone)
      : oneDay
        ? `${shortWhen(row.from, now, timeZone)}–${clock(row.to, timeZone)}`
        : `${dayClock(row.from, now, timeZone)} – ${dayClock(row.to, now, timeZone)}`;
  return (
    <tr data-slot="cron-quiet" data-count={row.count}>
      <td
        colSpan={span}
        className="border-0 border-b border-dotted border-line py-(--space-2) pl-[2.125rem] font-(family-name:--family-mono) text-mono-sm leading-none text-fg3"
      >
        {count} · {range}
      </td>
    </tr>
  );
}

function ListFoot({
  status,
  empty,
  filter,
  emptyLabel,
  onReachEnd,
}: {
  status: CronRunsStatus;
  empty: boolean;
  filter: CronRunsFilterView;
  emptyLabel?: CronRunsEmptyLabels | undefined;
  /** In place, the list's end coming into view asks for older runs (there's no sheet to scroll). */
  onReachEnd?: () => void;
}) {
  if (status === 'loading') {
    return (
      <div data-slot="cron-runs-loading" className="px-gutter py-(--space-3)">
        <CellLoader label={CRON_WORDS.runs} />
      </div>
    );
  }
  if (status === 'error') return null;
  if (empty && status === 'done') {
    return (
      <ListEnd data-slot="cron-runs-empty">
        {emptyLabel?.[filter] ??
          (filter === 'failed' ? CRON_WORDS.noFailedRuns : CRON_WORDS.noRunsYet)}
      </ListEnd>
    );
  }
  if (status === 'done') return <ListEnd data-slot="cron-runs-end">{CRON_WORDS.allLoaded}</ListEnd>;
  return (
    <MoreLine
      fetching={status === 'fetching'}
      {...(status === 'more' && onReachEnd !== undefined && { onReachEnd })}
    />
  );
}

function MoreLine({ fetching, onReachEnd }: { fetching: boolean; onReachEnd?: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const reach = useRef(onReachEnd);
  reach.current = onReachEnd;
  const watching = onReachEnd !== undefined;
  useEffect(() => {
    const el = ref.current;
    if (!watching || el === null || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) reach.current?.();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [watching]);
  return (
    <p
      ref={ref}
      data-slot="cron-runs-more"
      className="m-0 px-gutter py-(--space-3) font-(family-name:--family-mono) text-mono-sm leading-none tracking-micro text-fg3 uppercase"
    >
      {fetching ? CRON_WORDS.loadingOlder : CRON_WORDS.olderOnScroll}
    </p>
  );
}

/** A tick's plate lines from the runs loaded: the run that started in its second, in its words. */
function describeTick(
  runs: readonly CronRunRow[] | undefined,
  headlineOf: CronRunsViewProps['headlineOf'],
  now: number,
  timeZone: string | undefined,
): ((tick: CronTickView) => readonly string[]) | undefined {
  if (runs === undefined || runs.length === 0) return undefined;
  return (tick) => {
    const run = runs.find((r) => Math.abs(r.startedAt - tick.at) < 1_000);
    return run === undefined ? [] : [outcomeAt(run, now, timeZone, headlineOf)];
  };
}

// ── In place ─────────────────────────────────────────────────────────────────────────────────

export type CronRunsPaneViewProps = {
  /** The section's title; *Runs* otherwise. */
  title?: string;
  /** The cron, as its card reads it, when the page has it (a sparse cron's quiet hours). */
  job?: CronJobView | null;
  /** Which runs: every run, or the failed ones (the read's filter). *All* otherwise. */
  filter?: CronRunsFilterView;
  onFilterChange?: (filter: CronRunsFilterView) => void;
  /** Draw the filter's toggle (the board's pane has none). */
  filters?: boolean;
  /** The runs read so far, newest first; `undefined` while the first page loads. */
  runs: readonly CronRunRow[] | undefined;
  status: CronRunsStatus;
  onLoadMore: () => void;
  columns?: readonly CronRunsColumn[];
  headlineOf?: (run: CronRunRow) => string | null;
  logFor: (run: CronRunRow, label: string) => ReactNode;
  countLabels?: Readonly<Record<string, string>>;
  /** Under the list: the page's action, if it wants one there. */
  foot?: ReactNode;
  /**
   * A run the page names (the Weather page's `?run=`): its log starts open when the run is among
   * those read (the newest page first, then as older pages load).
   */
  openRun?: string;
  /** A phone's pane: one column for the run, its outcome wrapping under its time. */
  narrow?: boolean;
  /** What an empty list says, by filter (a family whose runs are only the ticks that did something). */
  emptyLabel?: CronRunsEmptyLabels;
  now: number;
  timeZone?: string;
  className?: string;
};

/**
 * **A cron's runs in place** (board 6.5's *Runs*): the drawer's list — its rows, its chained runs,
 * its open logs, its foot — in a titled section of the page's pane, *Newest first* at the rule's end.
 */
export function CronRunsPaneView({
  title = CRON_WORDS.runs,
  job = null,
  filter = 'all',
  onFilterChange = () => {},
  filters = false,
  runs,
  status,
  onLoadMore,
  columns = [],
  headlineOf,
  logFor,
  countLabels,
  foot,
  openRun,
  narrow = false,
  emptyLabel,
  now,
  timeZone,
  className,
}: CronRunsPaneViewProps) {
  return (
    <Section
      data-slot="cron-runs-pane"
      title={title}
      end={
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {CHAIN_WORDS.newestFirst}
        </span>
      }
      {...(className !== undefined && { className })}
    >
      <RunsSection
        key={`${job?.job ?? ''}:${filter}`}
        current={job}
        ticks={undefined}
        filter={filter}
        onFilterChange={onFilterChange}
        runs={runs}
        status={status}
        onLoadMore={onLoadMore}
        columns={columns}
        headlineOf={headlineOf}
        logFor={logFor}
        countLabels={countLabels}
        layout="pane"
        filters={filters}
        openRun={openRun}
        narrow={narrow}
        emptyLabel={emptyLabel}
        now={now}
        timeZone={timeZone}
      />
      {foot !== undefined && foot !== null && <div data-slot="cron-runs-pane-foot">{foot}</div>}
    </Section>
  );
}
