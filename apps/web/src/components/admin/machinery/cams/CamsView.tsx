import { DEFAULT_CHECK_EVERY_MS, YOUTUBE_SEARCHES_A_DAY } from '@skating/core';
import { type ReactElement, type ReactNode, type RefObject, useMemo, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { MiddleList, type MiddleListItem } from '@/components/kit/middle-list';
import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { StatusDot } from '@/components/kit/status-dot';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { type CamsList, camLine, figuresOf } from './camsPageModel';

export type CamsPageState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void; retrying: boolean }
  | { kind: 'view'; list: CamsList };

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

/**
 * **Machinery › Lake cams** (board 7.1): the lanes, the head's figures, every camera with those that
 * need somebody first, and the chosen one. Keys and the narrow rule are Weather's: ⏎ opens a camera,
 * Esc or ⇧⏎ goes back to the list, and below the columns' widths one pane shows at a time.
 */
export function CamsView({
  sidebar,
  page,
  selected,
  chosen,
  onOpen,
  onBack,
  detail,
  runsLink,
  at,
  timeZone,
  detailRef,
}: {
  sidebar: ReactNode;
  page: CamsPageState;
  selected: string | null;
  /** A camera was chosen from the list, not the default: on a narrow page it takes the page. */
  chosen: boolean;
  onOpen: (cameraId: string) => void;
  onBack: () => void;
  detail: (narrow: boolean) => ReactNode;
  /** The way to the page's two jobs' runs. */
  runsLink: ReactElement;
  /** `useCameraClock`'s. */
  at: number;
  timeZone?: string | undefined;
  detailRef: RefObject<HTMLElement | null>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  const open = chosen && selected !== null;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  const backToList = () => {
    if (!narrow) return focusList();
    panes.askBack();
    onBack();
  };
  return (
    <div
      ref={root}
      data-slot="machinery-cams-page"
      data-narrow={narrow ? '' : undefined}
      {...panes.pageProps}
      className={cn(
        'h-full min-h-0 [--size-list:22.5rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden overflow-y-auto'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)]',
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
      {/* A phone scrolls the lanes, the head and every camera as one page; an open camera takes it. */}
      <div className={cn('flex min-w-0 flex-col', narrow && !open ? 'shrink-0' : 'min-h-0 flex-1')}>
        {page.kind !== 'view' ? (
          <PageFrame page={page} />
        ) : (
          <>
            <CamsHead
              list={page.list}
              at={at}
              narrow={narrow}
              runsLink={runsLink}
              className={cn(narrow && open && 'hidden')}
            />
            <div
              className={cn(
                'min-w-0',
                narrow && !open ? 'shrink-0' : 'min-h-0 flex-1',
                narrow ? 'flex flex-col' : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
              )}
            >
              <section
                ref={listBox}
                data-pane="middle"
                aria-label="Cameras"
                className={cn(
                  'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
                  narrow ? open && 'hidden' : 'border-r',
                )}
              >
                <CameraList
                  list={page.list}
                  selected={selected}
                  at={at}
                  timeZone={timeZone}
                  grows={narrow}
                  onOpen={(id) => {
                    onOpen(id);
                    detailRef.current?.focus();
                  }}
                />
              </section>
              <section
                ref={detailRef}
                data-pane="detail"
                aria-label="This camera"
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
                      Back to the cameras
                    </Button>
                  </div>
                )}
                {/* Hidden, it would still play its video. */}
                {selected !== null && shown !== 'list' && detail(narrow)}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function CamsHead({
  list,
  at,
  narrow,
  runsLink,
  className,
}: {
  list: CamsList;
  at: number;
  narrow: boolean;
  runsLink: ReactElement;
  className: string;
}) {
  const f = figuresOf(list, YOUTUBE_SEARCHES_A_DAY, at);
  const total = list.cams.length;
  return (
    <header
      data-slot="cams-head"
      className={cn('flex min-w-0 flex-col border-0 border-b border-solid border-line', className)}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) px-gutter pt-(--space-4)">
        <h1 className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase">
          Lake cams
        </h1>
        <span className="min-w-0 pb-(--space-0_5) text-kick leading-list font-medium tracking-kick text-fg3 uppercase">
          {`${total} ${total === 1 ? 'camera' : 'cameras'} · checked about every ${DEFAULT_CHECK_EVERY_MS / 60_000} min · on Convex`}
        </span>
        <Button
          variant="link"
          size="xs"
          role="link"
          nativeButton={false}
          render={runsLink}
          className="ms-auto"
        >
          Runs
        </Button>
      </div>
      <StatGrid
        columns={narrow ? 2 : 5}
        style={
          narrow ? undefined : { gridTemplateColumns: 'repeat(4, max-content) minmax(0, 1fr)' }
        }
        className="px-gutter pt-(--space-3_5) pb-(--space-3)"
      >
        <StatTile key="showing" label="Showing now" {...f.showing} />
        <StatTile key="live" label="Live video" {...f.live} />
        <StatTile key="pictures" label="Pictures" {...f.pictures} />
        <StatTile key="off" label="Off" {...f.off} />
        <StatTile key="searches" label="YouTube · today" {...f.searches} />
      </StatGrid>
    </header>
  );
}

function CameraList({
  list,
  selected,
  at,
  timeZone,
  grows,
  onOpen,
}: {
  list: CamsList;
  selected: string | null;
  at: number;
  timeZone: string | undefined;
  /** As tall as its cameras, for a page that scrolls around it. */
  grows: boolean;
  onOpen: (id: string) => void;
}) {
  const items = useMemo(
    () =>
      list.cams.map((cam): MiddleListItem => {
        const { tone, sub, when } = camLine(cam, at, timeZone);
        return {
          id: cam._id,
          title: cam.name,
          leading: <StatusDot tone={tone} />,
          sub: cam.needsALook ? (
            <>
              <span className="sr-only">Needs a look. </span>
              {sub}
            </>
          ) : (
            sub
          ),
          meta: (
            <span
              className={cn(
                'font-(family-name:--family-mono) text-mono-sm whitespace-nowrap',
                cam.needsALook ? 'text-warn' : 'text-fg3',
              )}
            >
              {when}
            </span>
          ),
        };
      }),
    [list, at, timeZone],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
        <span className="text-row leading-none font-medium text-fg">Cameras</span>
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          Needs a look first
        </span>
      </div>
      <MiddleList
        label="Cameras"
        items={items}
        emptyLabel="No cameras yet"
        selectedId={selected}
        onOpen={onOpen}
        className={grows ? 'flex-none' : 'min-h-0 flex-1'}
      />
    </div>
  );
}

/** The page before its read lands, or when it failed. */
function PageFrame({ page }: { page: Exclude<CamsPageState, { kind: 'view' }> }) {
  if (page.kind === 'loading') {
    return (
      <div aria-busy="true" className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)">
        <SkeletonText className="text-disp" width="20%" />
        <SkeletonText className="text-body" width="60%" />
      </div>
    );
  }
  return (
    <RetryNote className="px-gutter pt-(--space-4)" onRetry={page.retry} pending={page.retrying}>
      The cameras couldn’t be read.
    </RetryNote>
  );
}
