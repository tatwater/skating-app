import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { faAngleLeft, faAngleRight, faCheck, faList } from '@fortawesome/sharp-regular-svg-icons';
import {
  type ReportRefusal,
  reportEndMs,
  type SheetReport,
  sectionsFilled,
  sheetSkateStart,
  skateWindowTrouble,
} from '@skating/core';
import { type RefObject, useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuCaret,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { Tabs, TabsList, TabsTab } from '@/components/kit/tabs';
import { cn } from '@/lib/utils';
import { cornerDay, skateWhen } from '../panels/panelTime';
import type { limitNote } from './postLimit';
import { SectionMeter } from './SectionMeter';
import { answersNeeded, gapsFor, lakeIsTracks } from './sheetModel';

/**
 * The lakes in one post: their tabs, and the list of them all. A row holds five or so on a desk and
 * one on a phone, so what's past its ends is always shown to be there: how many there are, an edge
 * that fades under an arrow, and *All lakes*.
 */

/**
 * The kit's focus ring turned inward: what fills the bar's whole height has no room for one outside it, and
 * the row that scrolls cuts off all but a line.
 */
export const FOCUS_INSIDE =
  'focus-visible:shadow-[inset_0_0_0_3px_var(--bg),inset_0_0_0_4px_var(--fg)]';

/** From this many lakes there's a list of them all: two are both in sight, or a swipe apart. */
export const LAKES_LISTED_FROM = 3;

/** The words at the head of a phone's sheet, and of one report's: how many there are, once it's more than one. */
export function topWords({ editing, of }: { editing: boolean; of: number }): string {
  if (of < 2) return editing ? 'Editing a post' : 'New report';
  // A phone says which one is open in the strip under the tabs.
  return editing ? `Editing ${of} reports` : `${of} reports`;
}

/** Which of them is open, at the head of a desk's: two short lines, so the tabs have the width. */
export const openOf = (editing: boolean, at: number, of: number): [string, string] => [
  editing ? 'Editing' : 'Report',
  `${at} of ${of}`,
];

interface LakesProps {
  phone: boolean;
  /** As the tabs stand. */
  ordered: SheetReport[];
  activeId: string;
  /** What a *Post* was refused for. */
  refusals: readonly ReportRefusal[];
  /** What one would be refused for now. */
  standing: readonly ReportRefusal[];
  inert: boolean;
  onSelect: (id: string) => void;
}

export function LakeTabs({
  phone,
  ordered,
  activeId,
  refusals,
  standing,
  editing,
  inert,
  brought,
  onSelect,
  onRemove,
}: LakesProps & {
  editing: boolean;
  /** Changes each time a lake is chosen from the list. */
  brought: number;
  onRemove: (report: SheetReport) => void;
}) {
  const many = ordered.length > 1;
  const listed = ordered.length >= LAKES_LISTED_FROM;
  const row = useRef<HTMLDivElement>(null);
  // More lakes than the row holds: the open one is brought into it, and again as a tab grows (a time
  // set, its lake picked), but not as the rest of the sheet is answered.
  const drawn = ordered
    .map((r) => [r.id, r.bodyName, reportEndMs(r), sheetSkateStart(r.sheet)].join())
    .join(';');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `drawn` is what the tabs say.
  useEffect(() => {
    const tab = row.current?.querySelector(`[data-report="${CSS.escape(activeId)}"]`);
    const bringIn = () => tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    bringIn();
    // Turned on its side and back, the row is as wide as before and scrolled somewhere else.
    window.addEventListener('resize', bringIn);
    // What stands beside the row takes some of its width, and the open tab grows as it's told more.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(bringIn);
    for (const box of [row.current, tab]) if (box) sizes?.observe(box);
    return () => {
      window.removeEventListener('resize', bringIn);
      sizes?.disconnect();
    };
  }, [activeId, drawn, brought]);
  const hidden = useHiddenPast(row, ordered.length);
  // Two reports on two days say which: the hours alone read as one day's.
  const now = Date.now();
  const days = onDays(ordered, now);
  return (
    <Tabs
      value={activeId}
      onValueChange={(id) => onSelect(String(id))}
      data-more-before={hidden.before ? '' : undefined}
      data-more-after={hidden.after ? '' : undefined}
      // The tabs give way before Close does.
      className="relative min-w-0 flex-row items-stretch gap-0 in-data-phone:flex-1"
    >
      <TabsList
        ref={row}
        variant="plain"
        aria-label="The lakes in this post"
        // An arrow opens the lake it lands on, and stops at each end: a wrap would read as one more lake.
        activateOnFocus
        loopFocus={false}
        inert={inert}
        className={cn(
          // The open tab stops short of a faded edge, with the next one's number showing past it. On
          // a small laptop, a tablet or a phone it's as wide as the row nearly is, so the edges are only the arrow's.
          'min-w-0 flex-1 items-stretch overflow-x-auto scroll-px-(--space-14) max-xl:scroll-px-(--space-6) in-data-phone:scroll-px-(--space-6)',
          inert && 'opacity-50',
        )}
      >
        {ordered.map((report, i) => (
          <ReportTab
            key={report.id}
            report={report}
            n={many ? i + 1 : null}
            full={report.id === activeId || !listed}
            dayAt={days ? now : null}
            // A phone's foot draws the open lake's cells, and the strip under the row its hours.
            phone={phone}
            hours={!(phone && listed)}
            crowded={many}
            selected={report.id === activeId}
            needed={gapsFor(refusals, report.id).size}
            short={many ? answersNeeded(standing, report.id) : 0}
            refused={refusals.some((r) => r.reportId === report.id)}
            alone={!many}
            // The only Report's lake is all there is to take off, and a track's lake stays.
            removable={
              !editing &&
              (many || (report.sheet.waterBodyId !== undefined && !lakeIsTracks(report)))
            }
            onRemove={() => onRemove(report)}
          />
        ))}
      </TabsList>
      <RowEdge side="before" shown={hidden.before} row={row} />
      <RowEdge side="after" shown={hidden.after} row={row} />
    </Tabs>
  );
}

const onDays = (ordered: readonly SheetReport[], now: number): boolean =>
  new Set(ordered.flatMap((r) => reportEndMs(r) ?? []).map((end) => cornerDay(end, now))).size > 1;

/** Whether the row has tabs scrolled past each of its ends. */
function useHiddenPast(
  row: RefObject<HTMLDivElement | null>,
  count: number,
): { before: boolean; after: boolean } {
  const [hidden, setHidden] = useState({ before: false, after: false });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `count` is the tabs there are to watch.
  useEffect(() => {
    const el = row.current;
    if (el === null) return;
    const look = () => {
      // Half a pixel of rounding is not a tab.
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setHidden((was) => (was.before === before && was.after === after ? was : { before, after }));
    };
    look();
    el.addEventListener('scroll', look, { passive: true });
    // The row gives way to its neighbors, and a tab grows as it's told more.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    for (const box of [el, ...el.children]) sizes?.observe(box);
    return () => {
      el.removeEventListener('scroll', look);
      sizes?.disconnect();
    };
  }, [row, count]);
  return hidden;
}

/**
 * An end of the row with tabs past it: they fade out under an arrow, which shows even where the row
 * happens to stop between two of them. On a desk the arrow moves the row along, for a mouse with no
 * sideways wheel; the keys and a screen reader have the tabs themselves. It lies over the row, so
 * nothing moves when it comes or goes.
 */
function RowEdge({
  side,
  shown,
  row,
}: {
  side: 'before' | 'after';
  shown: boolean;
  row: RefObject<HTMLDivElement | null>;
}) {
  if (!shown) return null;
  const before = side === 'before';
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      data-slot="sheet-tabs-edge"
      data-side={side}
      onClick={() =>
        row.current?.scrollBy({ left: (before ? -0.8 : 0.8) * row.current.clientWidth })
      }
      className={cn(
        'absolute inset-y-0 z-1 flex w-10 cursor-pointer items-center border-0 from-bg from-40% to-transparent p-0 text-fg2 outline-none hover:text-fg max-xl:w-6 in-data-phone:pointer-events-none in-data-phone:w-6',
        before ? 'left-0 justify-start bg-linear-to-r' : 'right-0 justify-end bg-linear-to-l',
      )}
    >
      <FontAwesomeIcon icon={before ? faAngleLeft : faAngleRight} className="mx-(--space-1)" />
    </button>
  );
}

function ReportTab({
  report,
  n,
  full,
  dayAt,
  phone,
  hours,
  crowded,
  selected,
  needed,
  short,
  refused,
  alone,
  removable,
  onRemove,
}: {
  report: SheetReport;
  n: number | null;
  full: boolean;
  /** Now, where the tab says its day; `null` where they're all the one day's. */
  dayAt: number | null;
  phone: boolean;
  /** Whether a full tab has room for its hours. */
  hours: boolean;
  /** Beside another lake's: a long name is cut short, and a laptop's row has no room for the cells. */
  crowded: boolean;
  selected: boolean;
  needed: number;
  /** How many answers it still needs: counted from the start, beside other lakes. */
  short: number;
  /** A *Post* has been refused for it, so what it needs is in amber. */
  refused: boolean;
  /** The only Report: taking its lake off is changing it. */
  alone: boolean;
  removable: boolean;
  onRemove: () => void;
}) {
  const name = report.bodyName ?? 'Which lake?';
  const said = report.sheet.waterBodyId === undefined ? null : tabWhen(report, dayAt);
  const when = [said?.day, full && hours ? said?.hours : null].filter(Boolean).join(' ');
  return (
    <div
      data-report={report.id}
      className={cn(
        'relative flex shrink-0 items-center border-0 border-r border-solid border-line',
        // Never wider than a small screen's row is between its arrows: the name gives way, not the ×.
        crowded && 'max-xl:not-in-data-phone:max-w-[calc(100%-3rem)]',
        selected &&
          'bg-panel after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:bg-fg',
      )}
    >
      <TabsTab
        value={report.id}
        data-attr="sheet-tab"
        {...(removable && !alone ? { 'aria-keyshortcuts': 'Delete' } : {})}
        onKeyDown={(e) => {
          // The × isn't a stop of its own beside other tabs, so the key does what it does.
          if (alone || !removable || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
          e.preventDefault();
          onRemove();
        }}
        className={cn(
          'flex h-full min-w-0 items-center gap-(--space-3) border-0 bg-transparent px-(--space-4_5) text-left whitespace-nowrap in-data-phone:px-(--space-4)',
          FOCUS_INSIDE,
        )}
      >
        {n !== null ? <LakeNumber n={n} /> : null}
        <span
          title={crowded ? name : undefined}
          className={cn(
            'text-row',
            crowded &&
              'not-in-data-phone:max-w-48 not-in-data-phone:min-w-0 not-in-data-phone:truncate',
            selected ? 'font-semibold text-fg' : 'text-fg1',
          )}
        >
          {name}
        </span>
        {when !== '' ? (
          <span className="shrink-0 font-(family-name:--family-mono) text-mono-sm text-fg2">
            {when}
          </span>
        ) : null}
        {full && !phone ? (
          // A tablet's row holds the times or the cells, and the cells are the questions' own squares.
          <span className={cn('max-lg:hidden', crowded && 'max-xl:hidden')}>
            <SectionMeter answered={sectionsFilled(report.sheet)} needed={needed} />
          </span>
        ) : null}
        {short > 0 ? <AnswersNeeded count={short} refused={refused} /> : null}
        {short === 0 && needed > 0 ? <span className="sr-only">, needs answers</span> : null}
      </TabsTab>
      {removable && selected ? (
        <button
          type="button"
          // Tab leaves the row in one press.
          tabIndex={alone ? undefined : -1}
          aria-label={alone ? 'Change lake' : `Remove ${name} from the report`}
          title={alone ? undefined : 'Remove (Delete)'}
          data-attr="sheet-tab-remove"
          onClick={onRemove}
          className="mr-(--space-3) flex size-5 shrink-0 in-data-phone:mr-(--space-1) in-data-phone:size-10 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-fg3 outline-none hover:text-fg focus-visible:shadow-focus"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      ) : null}
    </div>
  );
}

/**
 * What a tab says of its time. The hours carry the day where the tabs are on several, or where the skate
 * itself ran past midnight.
 */
function tabWhen(
  report: SheetReport,
  dayAt: number | null,
): { day: string | null; hours: string } | null {
  const end = reportEndMs(report);
  if (end === undefined) return null;
  const start = sheetSkateStart(report.sheet);
  // A start that can't stand beside the end is no span, and is said under *When*.
  const from = start !== undefined && skateWindowTrouble(start, end) === null ? start : undefined;
  const now = dayAt ?? Date.now();
  const { day, hours } = skateWhen({ start: from, end }, now);
  return { day: dayAt !== null || day !== cornerDay(end, now) ? day : null, hours };
}

function LakeNumber({ n }: { n: number }) {
  return (
    <span className="flex size-4.5 shrink-0 items-center justify-center bg-fg1 font-(family-name:--family-mono) text-[0.625rem] leading-none text-bg">
      {n}
    </span>
  );
}

/**
 * How many answers a lake still needs before the post can go. It counts what's missing, plainly until a
 * *Post* has been refused and in amber after, and says nothing where nothing is: never "ready" (D3).
 */
function AnswersNeeded({ count, refused }: { count: number; refused: boolean }) {
  const words = `${count} ${count === 1 ? 'answer' : 'answers'} still needed`;
  return (
    <span
      data-slot="answers-needed"
      title={words}
      className={cn(
        'flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full border border-solid px-(--space-1) font-(family-name:--family-mono) text-[0.625rem] leading-none',
        refused ? 'border-warn bg-warn text-bg' : 'border-line2 text-fg2',
      )}
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">, {words}</span>
    </span>
  );
}

/** Two short lines in the bar, one over the other: which report is open, or how many of those a post holds. */
export function TwoLines({
  slot,
  lines: [first, second],
  className,
}: {
  slot: string;
  lines: readonly [string, string];
  className?: string;
}) {
  return (
    <span
      data-slot={slot}
      className={cn(
        'flex flex-col gap-(--space-1) text-left text-assist leading-none font-regular tracking-normal whitespace-nowrap text-fg2 normal-case',
        className,
      )}
    >
      <span className="font-semibold text-fg1">{first}</span> <span>{second}</span>
    </span>
  );
}

/** How many reports a post has of those it can (`limitNote`). */
export const LimitNote = ({ note }: { note: NonNullable<ReturnType<typeof limitNote>> }) => (
  <TwoLines slot="limit-note" lines={note} />
);

/**
 * The list opens with the open lake in view, in its middle where there's more above and below. The menu has
 * its height once it's been placed, so this waits for it to have more than it shows, and does it the once:
 * after that the list is theirs to scroll.
 */
function opensInView(row: HTMLElement | null) {
  const list = row?.closest<HTMLElement>('[data-slot="dropdown-menu-content"]');
  if (row == null || list == null) return;
  const placed = new ResizeObserver(() => {
    if (list.scrollHeight <= list.clientHeight) return;
    placed.disconnect();
    const [box, at] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
    list.scrollTop += at.top + at.height / 2 - (box.top + box.height / 2);
    // Opened by a key, the menu is on its first row: the next key goes on from the open lake.
    if (list.querySelector('[role="menuitem"]:focus')) row.focus({ preventScroll: true });
  });
  placed.observe(list);
  return () => placed.disconnect();
}

/** What *All lakes* says where there's no time yet: the day all the same, when they've given one. */
const noTimeYet = ({ sheet: { endDayMs } }: SheetReport, now: number): string =>
  endDayMs === undefined ? 'No time yet' : `${cornerDay(endDayMs, now)} · no time yet`;

/**
 * *All lakes*: every lake in the post, in the tabs' order, with when it's about and what it still needs.
 * On a desk it's at the end of the row. On a phone it's the count at the head of the sheet that opens
 * it: beside the plus it would take the width the open lake's × needs.
 */
export function AllLakes({
  phone,
  words,
  limit,
  ordered,
  activeId,
  refusals,
  standing,
  inert,
  onSelect,
}: LakesProps & {
  /** The head's words, which a phone presses. */
  words: string;
  /** What a phone's head says instead as the post fills: the same count, and of how many (`limitNote`). */
  limit: ReturnType<typeof limitNote>;
}) {
  const now = Date.now();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-attr="sheet-all-lakes"
        inert={inert}
        {...(phone ? { 'aria-label': `${limit?.join(' ') ?? words}, all lakes` } : {})}
        className={cn(
          'flex shrink-0 cursor-pointer items-center gap-(--space-2) border-0 border-solid border-line bg-transparent text-kick leading-none font-semibold tracking-head whitespace-nowrap text-fg2 uppercase outline-none hover:text-fg data-popup-open:text-fg',
          FOCUS_INSIDE,
          phone
            ? cn(
                '-ml-(--space-4) h-full px-(--space-4) font-medium',
                // The narrowest phone keeps *Saved* whole beside the note.
                limit !== null && 'pr-(--space-1_5)',
              )
            : 'border-r px-(--space-4_5) data-popup-open:bg-panel',
          inert && 'opacity-50',
        )}
      >
        {phone ? (
          limit === null ? (
            words
          ) : (
            <LimitNote note={limit} />
          )
        ) : (
          // A tablet's row needs the width more than the words.
          <>
            <FontAwesomeIcon icon={faList} aria-hidden="true" className="lg:hidden" />
            <span className="max-lg:sr-only">All lakes</span>
          </>
        )}
        <DropdownMenuCaret />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={phone ? 'start' : 'end'}
        className="w-96 max-w-(--available-width)"
      >
        {ordered.map((report, i) => {
          const name = report.bodyName ?? 'Which lake?';
          const end = reportEndMs(report);
          const said = end === undefined ? null : tabWhen(report, now);
          const short = answersNeeded(standing, report.id);
          return (
            <DropdownMenuItem
              key={report.id}
              data-attr="sheet-all-lakes-one"
              label={name}
              aria-current={report.id === activeId ? 'true' : undefined}
              ref={report.id === activeId ? opensInView : undefined}
              icon={<LakeNumber n={i + 1} />}
              className="h-auto min-h-td py-(--space-2) in-data-phone:min-h-11 pointer-coarse:min-h-11"
              onClick={() => onSelect(report.id)}
            >
              <span className="flex items-center gap-(--space-3)">
                <span className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
                  <span
                    className={cn(
                      'truncate text-row leading-snug',
                      report.id === activeId && 'font-semibold text-fg',
                    )}
                  >
                    {name}
                  </span>
                  <span className="font-(family-name:--family-mono) text-mono-sm leading-snug font-regular text-fg2">
                    {said !== null ? `${said.day} · ${said.hours}` : noTimeYet(report, now)}
                  </span>
                </span>
                {short > 0 ? (
                  <AnswersNeeded
                    count={short}
                    refused={refusals.some((r) => r.reportId === report.id)}
                  />
                ) : null}
                <span className="flex w-[1.1em] shrink-0 justify-center text-fg">
                  {report.id === activeId ? (
                    <>
                      <FontAwesomeIcon icon={faCheck} aria-hidden="true" />
                      <span className="sr-only">, the one you’re on</span>
                    </>
                  ) : null}
                </span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
