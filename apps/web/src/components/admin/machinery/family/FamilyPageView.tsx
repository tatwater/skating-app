import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { SkeletonText } from '@/components/kit/skeleton';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import { ZoneNote } from '../../shell/ZoneNote';
import { FamilyCronList } from './FamilyCronList';
import type { FamilyCronState, FamilyPageSpec } from './familyModel';
import * as F from './familyWords';
import type { FamilyPageData } from './useFamilyPage';

/**
 * **A cron family's page, drawn** (D375) from what the wired page hands it: Machinery's sidebar the
 * page's height, and beside it the head (the family's word, its kicker, its needs-a-hand and
 * retrying counts), the family's band (Retention's ruler), then the list pane and the selected
 * cron's detail, the bar at the detail's foot.
 *
 * - **Keys** (Weather's): Tab moves between the columns; ↑↓ within a list; ⏎ or Space opens a cron
 *   and moves focus into the detail; ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the columns' summed widths a cron
 *   chosen from the list takes the page, with *Back to the crons*. Nothing scrolls sideways.
 * - **The summary not in yet**: a skeleton head. **Failed with nothing held** (its toast already
 *   said, by the layout's read): the head alone, never a list that claims the family is empty.
 */
export type FamilyPageViewProps<Job extends string = string> = {
  spec: FamilyPageSpec<Job>;
  sidebar: ReactNode;
  data: Pick<FamilyPageData<Job>, 'status' | 'crons' | 'groups' | 'counts'> &
    Partial<Pick<FamilyPageData<Job>, 'now' | 'timeZone'>>;
  /** The cron shown (the URL's, else the most urgent). */
  selected: FamilyCronState<Job> | null;
  /** A cron was chosen from the list (not the default): on a narrow page, the detail takes it. */
  chosen: boolean;
  onOpen: (job: Job) => void;
  onBack?: () => void;
  /**
   * The selected cron's detail (with its runs and bar). `narrow`: the page is one pane at a time, or
   * the detail is narrower than {@link RUNS_WIDE_PX}, so the runs drop their count columns (their
   * outcome words still say the counts).
   */
  detail: (cron: FamilyCronState<Job>, layout: { narrow: boolean }) => ReactNode;
  detailRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** The detail's width below which the runs drop their count columns (a table of five counts fits above). */
export const RUNS_WIDE_PX = 720;

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

export function FamilyPageView<Job extends string>({
  spec,
  sidebar,
  data,
  selected,
  chosen,
  onOpen,
  onBack,
  detail,
  detailRef,
  className,
}: FamilyPageViewProps<Job>) {
  const root = useRef<HTMLDivElement>(null);
  const ownDetail = useRef<HTMLElement | null>(null);
  const pane = detailRef ?? ownDetail;
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  // The runs take their narrow layout from the detail's own width, not the page's: three columns
  // side by side on a mid-width window leave the detail too little room for a table of counts.
  const [detailWidth, setDetailWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = pane.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const measure = () => setDetailWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pane]);
  const narrowRuns =
    narrow || (detailWidth !== null && detailWidth > 0 && detailWidth < RUNS_WIDE_PX);
  const open = chosen && selected !== null;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  // A cron opened from the list takes focus into its detail. On a narrow page the detail is still
  // hidden at the press (the URL's `?job=` hasn't drawn it yet), so the focus waits for it.
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (!focusDetail.current || shown === 'list') return;
    focusDetail.current = false;
    pane.current?.focus({ preventScroll: true });
  }, [shown, pane]);
  const backToList = () => {
    if (narrow && onBack !== undefined) {
      panes.askBack();
      onBack();
      return;
    }
    focusList();
  };

  return (
    <div
      ref={root}
      data-slot="machinery-family-page"
      data-family={spec.family}
      data-narrow={narrow ? '' : undefined}
      {...panes.pageProps}
      className={cn(
        'h-full min-h-0 [--size-list:22.5rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden overflow-y-auto'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)]',
        className,
      )}
    >
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('shrink-0 border-b', open && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>

      <div className={cn('flex min-h-0 min-w-0 flex-col', narrow && 'flex-1')}>
        {data.status === 'loading' ? (
          <div
            data-slot="family-loading"
            aria-busy="true"
            className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
          >
            <SkeletonText className="text-disp" width="20%" />
            <SkeletonText className="text-body" width="60%" />
          </div>
        ) : (
          <>
            <FamilyHead
              spec={spec}
              // The family's own count, never the summary's: a failed read isn't an empty family.
              crons={spec.groups.reduce((n, g) => n + g.jobs.length, 0)}
              counts={data.counts}
              {...(data.now !== undefined && { zone: zoneNote(data.now, data.timeZone) })}
              className={cn(narrow && open && 'hidden')}
            />
            {data.status === 'view' && (
              <>
                {spec.band !== undefined && (
                  <div
                    data-slot="family-band"
                    className={cn(
                      'shrink-0 border-0 border-b border-solid border-line',
                      narrow && open && 'hidden',
                    )}
                  >
                    {typeof spec.band === 'function' ? spec.band(data.crons) : spec.band}
                  </div>
                )}
                <div
                  className={cn(
                    'min-h-0 min-w-0 flex-1',
                    narrow ? 'flex flex-col' : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
                  )}
                >
                  <section
                    ref={listBox}
                    data-pane="middle"
                    aria-label={F.listLabel(spec.title)}
                    className={cn(
                      'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
                      narrow ? cn('flex-1', open && 'hidden') : 'border-r',
                    )}
                  >
                    <FamilyCronList
                      {...(spec.listTitle !== undefined && { title: spec.listTitle })}
                      {...(spec.barLabel !== undefined && { barLabel: spec.barLabel })}
                      groups={data.groups}
                      selected={selected?.job ?? null}
                      onOpen={(job) => {
                        focusDetail.current = true;
                        onOpen(job as Job);
                        if (shown !== 'list') {
                          focusDetail.current = false;
                          pane.current?.focus();
                        }
                      }}
                    />
                  </section>
                  <section
                    ref={pane as RefObject<HTMLElement>}
                    data-pane="detail"
                    aria-label={F.DETAIL_LABEL}
                    tabIndex={-1}
                    onKeyDown={(event) => {
                      const back =
                        !event.repeat &&
                        (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey));
                      if (
                        !back ||
                        event.defaultPrevented ||
                        event.ctrlKey ||
                        event.metaKey ||
                        event.altKey ||
                        !event.currentTarget.contains(event.target as Node) ||
                        isTextEntry(event.target as Element)
                      ) {
                        return;
                      }
                      event.preventDefault();
                      backToList();
                    }}
                    className={cn(
                      'relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
                      shown === 'detail' ? 'flex-1' : shown === 'list' && 'hidden',
                    )}
                  >
                    {narrow && open && onBack !== undefined && (
                      <div className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)">
                        <Button size="xs" onClick={backToList}>
                          {F.BACK_TO_LIST}
                        </Button>
                      </div>
                    )}
                    {selected === null ? (
                      <p
                        data-slot="family-none"
                        className="m-0 px-gutter pt-(--space-7) text-body leading-body text-fg2"
                      >
                        {F.NOTHING_YET}
                      </p>
                    ) : shown === 'list' ? null : (
                      // The list alone on a narrow page: no detail drawn behind it, so its runs
                      // aren't read for a pane nobody sees.
                      detail(selected, { narrow: narrowRuns })
                    )}
                  </section>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The head: the family's word, its kicker, and its counts in their tones (none, nothing drawn). */
export function FamilyHead({
  spec,
  crons,
  counts,
  zone,
  className,
}: {
  spec: Pick<FamilyPageSpec, 'title' | 'kicker'>;
  crons: number;
  counts: { needsHand: number; retrying: number };
  /** The page's one zone note (*Times in EST*). */
  zone?: string;
  className?: string;
}) {
  return (
    <header
      data-slot="family-head"
      className={cn(
        'flex min-w-0 shrink-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3_5)',
        className,
      )}
    >
      <h1
        data-slot="page-word"
        className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
      >
        {spec.title}
      </h1>
      <span
        data-slot="family-kicker"
        className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
      >
        {spec.kicker(crons)}
      </span>
      {zone !== undefined && (
        <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">{zone}</ZoneNote>
      )}
      {(counts.needsHand > 0 || counts.retrying > 0) && (
        <span
          data-slot="family-counts"
          className="flex gap-(--space-3) pb-(--space-0_5) text-kick leading-none font-medium tracking-kick uppercase sm:ms-auto"
        >
          {counts.needsHand > 0 && (
            <span data-slot="family-needs-hand" className="text-bad">
              {F.needsHand(counts.needsHand)}
            </span>
          )}
          {counts.retrying > 0 && (
            <span data-slot="family-retrying" className="text-warn">
              {F.retrying(counts.retrying)}
            </span>
          )}
        </span>
      )}
    </header>
  );
}
