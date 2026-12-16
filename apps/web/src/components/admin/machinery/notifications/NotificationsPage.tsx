import type { NotificationsJob } from '@skating/core';
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { Separator } from '@/components/kit/separator';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatusText } from '@/components/kit/status-bar';
import { Tabs, TabsList, TabsTab } from '@/components/kit/tabs';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { ConsoleStatus } from '../../shell/ConsoleShell';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import type { CronRunsStatus } from '../crons/CronRunsView';
import { NotificationsHead, type NotificationsHeadProps } from './NotificationsHead';
import { type NotificationRunView, selectedTickOf, tickDaysOf } from './notificationsModel';
import type { NotificationsSearch, NotificationsTab } from './notificationsSearch';
import * as N from './notificationsWords';
import { TickDetail } from './TickDetail';
import { TickList } from './TickList';

/**
 * **The Notifications page, drawn** (B01-8g-2, D386–D391): what the route (`NotificationsRoute`) hands
 * it, and the two slots W-B fills from `staff/` — the *To staff* pane and the action bar's *Send a
 * test to me*. Machinery's sidebar the page's height; beside it the head (`NotificationsHead`: the
 * tiles from the day counter and the queue read, its *today* the UTC day and said so on each, the
 * viewer's zone named once, the cron strip),
 * the tabs with the REF box at their end (`ref/RefLookup`: one email by its REF, either log), then
 * *To skaters* — the flush's ticks (`TickList`) and the selected tick's detail
 * (`TickDetail`) — or W-B's `staffPane` when `tab` is `staff`. `sendTest` floats at the foot of
 * either (nothing there for a viewer without `machinery.notifications`).
 *
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the columns' summed widths a tick
 *   chosen from the list takes the page, with *Back to the ticks*. Nothing scrolls sideways.
 * - **Keys**: Tab moves between the columns; ↑↓ within the list; ⏎ opens a tick and moves focus into
 *   its detail; ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **The status bar** says when digests go out (each person's own 8 pm), beside Machinery's lamp.
 *
 * Counts and kinds only (N2): no name, message, read time or device anywhere on the page.
 */
export type NotificationsPageProps = {
  search: NotificationsSearch;
  tab: NotificationsTab;
  /** Switch tabs (the URL's `tab`); the selection of the other tab is kept in the URL. */
  onTab: (tab: NotificationsTab) => void;
  /** *To staff*: W-B's `staff/StaffMailPane`, drawn when `tab` is `staff`. */
  staffPane: ReactNode;
  /** *Groups* (B08-3a): `groups/GroupsPane`, drawn when `tab` is `groups`. */
  groupsPane?: ReactNode;
  /** The action bar's press: W-B's `staff/SendTestAction`; `null` without the capability. */
  sendTest: ReactNode | null;
  /** The REF box at the tabs' end (`ref/RefLookup`): find one email by the code on its meta line. */
  refBox?: ReactNode;

  /** Machinery's sidebar, its lane lit. */
  sidebar: ReactNode;
  /** The head's tiles, cards and counts; the cards `null` while the summary isn't in. */
  head: Omit<NotificationsHeadProps, 'onOpenRuns' | 'className' | 'zone'>;
  onOpenRuns: (job: NotificationsJob) => void;
  /** The flush's runs read so far, newest first; `undefined` while the first page loads. */
  ticks: readonly NotificationRunView[] | undefined;
  ticksStatus: CronRunsStatus;
  onLoadMore: () => void;
  /** A tick chosen from the list (the URL's `run`). */
  onSelectTick: (id: string) => void;
  /** Back to the list on a narrow page (the route drops `run`). */
  onBack: () => void;
  /** The selected tick's log, drawn (the wired `runLog`). */
  logFor: (run: NotificationRunView, label: string) => ReactNode;
  /** The runs drawer (open on the URL's `job`). */
  drawer?: ReactNode;
  now: number;
  timeZone?: string;
  className?: string;
};

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

export function NotificationsPage({
  search,
  tab,
  onTab,
  staffPane,
  groupsPane,
  sendTest,
  refBox,
  sidebar,
  head,
  onOpenRuns,
  ticks,
  ticksStatus,
  onLoadMore,
  onSelectTick,
  onBack,
  logFor,
  drawer,
  now,
  timeZone,
  className,
}: NotificationsPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement | null>(null);
  const listBox = useRef<HTMLElement | null>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  const staff = tab === 'staff';
  const groups = tab === 'groups';
  // A tick the URL names that isn't loaded (older than the pages read so far) is not swapped for
  // the newest: the detail says so, and the list keeps its place.
  const missing =
    !staff &&
    !groups &&
    ticks !== undefined &&
    search.run !== undefined &&
    !ticks.some((r) => r.id === search.run);
  const selectedId = ticks === undefined || missing ? null : selectedTickOf(ticks, search.run);
  const selected = ticks?.find((r) => r.id === selectedId) ?? null;
  const open = !staff && !groups && search.run !== undefined && selected !== null;
  const shown = staff || groups || !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  // A tick opened from the list takes focus into its detail; on a narrow page it waits for it.
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (!focusDetail.current || shown === 'list') return;
    focusDetail.current = false;
    pane.current?.focus({ preventScroll: true });
  }, [shown]);
  const backToList = () => {
    if (narrow) {
      panes.askBack();
      onBack();
      return;
    }
    focusList();
  };
  const days = ticks === undefined ? undefined : tickDaysOf(ticks, now, timeZone);
  const hideForDetail = narrow && open;

  return (
    <div
      ref={root}
      data-slot="notifications-page"
      data-tab={tab}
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
      <ConsoleStatus
        groups={[
          <span key="digest" className="flex items-center gap-(--space-5_5)">
            <Separator orientation="vertical" strong data-slot="status-sep" />
            <StatusText data-slot="digest-hour">{N.DIGEST_HOUR}</StatusText>
          </span>,
        ]}
      />
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('shrink-0 border-b', hideForDetail && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>

      <div className={cn('flex min-h-0 min-w-0 flex-col', narrow && 'flex-1')}>
        <NotificationsHead
          {...head}
          zone={zoneNote(now, timeZone)}
          onOpenRuns={onOpenRuns}
          className={cn(hideForDetail && 'hidden')}
        />
        {/* The tabs, and the REF box at the row's end (it wraps under them on a narrow page). Its
            card floats over what's below, so the row never grows. */}
        <div
          data-slot="tabs-row"
          className={cn(
            'flex shrink-0 flex-wrap items-center gap-x-(--space-4) gap-y-(--space-2_5) border-0 border-b border-solid border-line px-gutter py-(--space-2_5)',
            hideForDetail && 'hidden',
          )}
        >
          <Tabs
            value={tab}
            onValueChange={(v) => onTab(v as NotificationsTab)}
            className="min-w-0 flex-1"
          >
            <TabsList aria-label={N.TABS_LABEL} className="w-full max-w-[30rem]">
              <TabsTab value="skaters" className="flex-1" data-slot="tab-skaters">
                {N.TAB_SKATERS}
              </TabsTab>
              <TabsTab value="staff" className="flex-1" data-slot="tab-staff">
                {N.TAB_STAFF}
              </TabsTab>
              {groupsPane !== undefined && (
                <TabsTab value="groups" className="flex-1" data-slot="tab-groups">
                  {N.TAB_GROUPS}
                </TabsTab>
              )}
            </TabsList>
          </Tabs>
          {refBox}
        </div>

        {groups ? (
          <div
            data-slot="groups-area"
            className={cn(
              'relative flex min-h-0 min-w-0 flex-1 flex-col',
              narrow && 'min-h-[36rem] shrink-0',
            )}
          >
            {groupsPane}
          </div>
        ) : staff ? (
          <div
            data-slot="staff-area"
            className={cn(
              'relative flex min-h-0 min-w-0 flex-1 flex-col',
              narrow && 'min-h-[36rem] shrink-0',
            )}
          >
            {staffPane}
            {sendTest}
          </div>
        ) : (
          <div
            className={cn(
              'min-h-0 min-w-0 flex-1',
              // On a narrow page the head scrolls away above the ticks: they keep a phone's height.
              narrow
                ? cn('flex flex-col', !open && 'min-h-[36rem] shrink-0')
                : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
            )}
          >
            <section
              ref={listBox as RefObject<HTMLElement>}
              data-pane="middle"
              aria-label={N.LIST_LABEL}
              className={cn(
                'relative flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
                narrow ? cn('flex-1', open && 'hidden') : 'border-r',
              )}
            >
              <TickList
                days={days}
                status={ticksStatus}
                selected={selectedId}
                onLoadMore={onLoadMore}
                onOpen={(id) => {
                  focusDetail.current = true;
                  onSelectTick(id);
                  if (shown !== 'list') {
                    focusDetail.current = false;
                    pane.current?.focus();
                  }
                }}
              />
              {/* A phone's list alone: the press floats over it, as it does over a tick. */}
              {shown === 'list' && sendTest}
            </section>
            <section
              ref={pane as RefObject<HTMLElement>}
              data-pane="detail"
              aria-label={N.DETAIL_LABEL}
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
              {narrow && open && (
                <div className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)">
                  <Button size="xs" onClick={backToList}>
                    {N.BACK_TO_LIST}
                  </Button>
                </div>
              )}
              {ticks === undefined ? (
                <div
                  aria-busy="true"
                  className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
                >
                  <SkeletonText className="text-row" width="40%" />
                  <SkeletonText className="text-body" width="70%" />
                </div>
              ) : selected === null ? (
                <div className="flex min-h-0 flex-1 flex-col">
                  {/* A read that failed (its toast said so) claims nothing; a link to a tick not
                      loaded yet says so; else there were none. */}
                  {ticksStatus !== 'error' && (
                    <p
                      data-slot="no-tick"
                      className="m-0 px-gutter pt-(--space-7) text-body leading-body text-fg2"
                    >
                      {missing ? N.TICK_NOT_LOADED : N.NO_TICKS}
                    </p>
                  )}
                  {sendTest}
                </div>
              ) : shown === 'list' ? null : (
                <TickDetail
                  key={selected.id}
                  run={selected}
                  now={now}
                  {...(timeZone !== undefined && { timeZone })}
                  log={logFor(selected, N.SECTION_LOG)}
                  {...(sendTest !== null && { actions: sendTest })}
                />
              )}
            </section>
          </div>
        )}
      </div>
      {drawer}
    </div>
  );
}
