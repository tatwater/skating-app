import { healthTitleOf } from '@skating/core';
import { type ReactNode, useRef } from 'react';

import { Badge } from '@/components/kit/badge';
import { Note } from '@/components/kit/note';
import { SkeletonText } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';
import { useColumnsFit } from '../../shell/columnsFit';
import { ZoneNote } from '../../shell/ZoneNote';
import type { HealthRunnableJob } from '../machineryTypes';
import { EveryJob } from './EveryJob';
import { FailureBars } from './FailureBars';
import { Heartbeats } from './Heartbeats';
import type { CalloutPart, HealthPageView, RunNowGate } from './healthModel';
import type { LinkTo } from './healthParts';
import * as H from './healthWords';
import { NeedsALook } from './NeedsALook';
import { Quotas } from './Quotas';

/**
 * **Machinery › Health, drawn** (board 6.0) — the sidebar the frame hands it, then the page: the head
 * with its two callouts, and the five sections in the board's order (*Needs a look* beside *Failures
 * · last 7 days*, then *Heartbeats*, *Quotas*, *Every job*). Pure: every fact arrives in `page`.
 *
 * **The narrow rule** (`useColumnsFit`, the console's one): below the lanes and the page's own width
 * the sidebar stacks over the page, the first row's two sections stack, the heartbeats run three to
 * a row and the job table one column. Nothing scrolls sideways.
 */

export type HealthPageState =
  | { kind: 'loading' }
  /**
   * The summary failed with nothing held (one it held stays drawn as `view`): its toast is said, and
   * the page's place stays empty — never a loading shimmer.
   */
  | { kind: 'failed' }
  | { kind: 'view'; view: HealthPageView };

export type HealthViewProps = {
  sidebar: ReactNode;
  page: HealthPageState;
  /** The runs drawer, mounted by the route (open on a cron whose family has no built page). */
  drawer?: ReactNode;
  /** How a link renders (the router's `Link`; an anchor in a story). */
  linkTo: LinkTo;
  /** *Run now*'s gate for one of the six (`null`: not drawn). */
  gateOf?: (job: HealthRunnableJob) => RunNowGate;
  onRunNow?: (job: HealthRunnableJob) => Promise<boolean>;
  now: number;
  timeZone?: string;
  className?: string;
};

/** The columns: the lanes and the page's own width; below their sum, one column. */
const COLUMNS = ['--size-lanes', '--size-health'] as const;

const NO_GATE = () => null;
const NO_PRESS = async () => false;

export function HealthView({
  sidebar,
  page,
  drawer,
  linkTo,
  gateOf = NO_GATE,
  onRunNow = NO_PRESS,
  now,
  timeZone,
  className,
}: HealthViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  return (
    <div
      ref={root}
      data-slot="health-page"
      data-narrow={narrow ? '' : undefined}
      className={cn(
        'h-full min-h-0 [--size-health:60rem]',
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
          narrow ? 'shrink-0 border-b' : 'border-r',
        )}
      >
        {sidebar}
      </section>
      <main
        className={cn('flex min-h-0 min-w-0 flex-col', !narrow && 'overflow-y-auto')}
        aria-label={H.HEALTH}
      >
        {page.kind === 'view' ? (
          <>
            <HealthHead view={page.view} narrow={narrow} />
            <div className="flex min-w-0 flex-col gap-(--space-8) px-gutter pt-(--space-5) pb-(--space-8)">
              {page.view.sharedData !== null && (
                <Note data-slot="health-shared-data" tone={page.view.sharedData.tone}>
                  {page.view.sharedData.text}
                </Note>
              )}
              <div
                className={cn(
                  'grid items-start gap-x-(--space-7) gap-y-(--space-8)',
                  narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]',
                )}
              >
                <NeedsALook
                  rows={page.view.needsALook}
                  linkTo={linkTo}
                  gateOf={gateOf}
                  titleOf={healthTitleOf}
                  onRunNow={onRunNow}
                />
                <FailureBars bars={page.view.bars} failed={page.view.barsFailed} />
              </div>
              <Heartbeats cells={page.view.heartbeats} narrow={narrow} />
              <Quotas
                cells={page.view.quotas}
                ledger={page.view.quotasLedger}
                linkTo={linkTo}
                narrow={narrow}
                now={now}
                {...(timeZone !== undefined && { timeZone })}
              />
              <EveryJob
                families={page.view.families}
                linkTo={linkTo}
                now={now}
                narrow={narrow}
                {...(timeZone !== undefined && { timeZone })}
              />
            </div>
          </>
        ) : page.kind === 'failed' ? (
          <div data-slot="health-failed" className="px-gutter pt-(--space-4)">
            <h1 className="sr-only">{H.HEALTH}</h1>
          </div>
        ) : (
          <div
            data-slot="health-loading"
            aria-busy="true"
            className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
          >
            <h1 className="sr-only">{H.HEALTH}</h1>
            <SkeletonText className="text-disp" width="20%" />
            <SkeletonText className="text-body" width="60%" />
          </div>
        )}
      </main>
      {drawer}
    </div>
  );
}

/** The head: the page word, its kicker, and the two callouts. */
function HealthHead({ view, narrow }: { view: HealthPageView; narrow: boolean }) {
  return (
    <header
      data-slot="health-head"
      className="flex min-w-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-3) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
    >
      <h1
        data-slot="page-word"
        className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
      >
        {H.HEALTH}
      </h1>
      <span
        data-slot="health-kicker"
        className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
      >
        {H.headKicker(view.cronCount, view.byHand)}
      </span>
      <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">{view.zone}</ZoneNote>
      <span
        className={cn(
          'flex items-end gap-x-(--space-6) gap-y-(--space-3)',
          narrow ? 'flex-wrap' : 'ms-auto',
        )}
      >
        <Callout
          slot="health-needs-hand"
          kicker={H.NEEDS_A_HAND}
          tone="bad"
          parts={view.callouts.red}
        />
        <Callout
          slot="health-retrying"
          kicker={H.RETRYING_ON_ITS_OWN}
          tone="warn"
          parts={view.callouts.amber}
        />
      </span>
    </header>
  );
}

function Callout({
  slot,
  kicker,
  tone,
  parts,
}: {
  slot: string;
  kicker: string;
  tone: 'bad' | 'warn';
  parts: readonly CalloutPart[];
}) {
  const total = parts.reduce((n, p) => n + p.count, 0);
  return (
    <span data-slot={slot} data-count={total} className="flex flex-col gap-(--space-1_5)">
      <span
        className={cn(
          'text-kick leading-none font-medium tracking-kick uppercase',
          total === 0 ? 'text-fg3' : tone === 'bad' ? 'text-bad' : 'text-warn',
        )}
      >
        {kicker}
      </span>
      {total === 0 ? (
        <Badge variant="outline" tone="dim">
          {H.NONE}
        </Badge>
      ) : (
        <Badge variant="solid" tone={tone}>
          {parts.map((p) => H.calloutPart(p.count, p.word)).join(' · ')}
        </Badge>
      )}
    </span>
  );
}
