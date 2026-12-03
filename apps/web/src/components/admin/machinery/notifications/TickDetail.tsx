import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { Plate } from '@/components/kit/plate';
import { Section } from '@/components/kit/section-slug';
import { StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import {
  type FlowColumn,
  type FlowPlate,
  kindsOf,
  type NotificationRunView,
  tickFlowOf,
  tickHeadOf,
  tickStatsOf,
} from './notificationsModel';
import * as N from './notificationsWords';

/**
 * **A tick's detail** (board 6.6's right pane): its kinds as its title, its day and time, its badge
 * (*Written* · *Waiting on receipts* while it owes · *1 never reported back* in amber once it stopped
 * waiting — never red: the run's outcome stays OK, D387); its stats; *This tick, end to end* (Due →
 * Re-check → Inboxes → Sent on → After 15 min, from the run's own counts, N4 (b)); *What this tick
 * sent*, by kind (no person, no message, no read time: N2); its log (the wired `runLog`, *Copy log*);
 * and the action bar floating at its foot.
 */
export type TickDetailProps = {
  run: NotificationRunView;
  now: number;
  timeZone?: string;
  /** The log, drawn (the wired log, or a story's). */
  log: ReactNode;
  /** The floating bar (*Send a test to me*); none for a viewer who can't press it. */
  actions?: ReactNode;
};

export function TickDetail({ run, now, timeZone, log, actions }: TickDetailProps) {
  const head = tickHeadOf(run, now, timeZone);
  const stats = tickStatsOf(run);
  const flow = tickFlowOf(run, timeZone);
  const kinds = kindsOf(run.counts);
  return (
    <div data-slot="tick-detail" data-run={run.id} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
        <h2
          data-slot="detail-title"
          className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-row leading-none font-semibold tracking-head text-fg uppercase"
        >
          {head.title}
        </h2>
        <span
          data-slot="detail-when"
          className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
        >
          {head.when}
        </span>
        <Badge
          data-slot="detail-badge"
          data-tone={head.badge.tone}
          variant="solid"
          tone={head.badge.tone}
        >
          {head.badge.text}
        </Badge>
      </div>
      <div
        data-slot="detail-scroll"
        className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pb-[calc(var(--space-20)_+_var(--space-8))]"
      >
        <div
          data-slot="detail-stats"
          className="shrink-0 overflow-hidden pt-(--space-3_5) pb-(--space-1)"
        >
          <div className="-ms-(--space-4) flex flex-wrap gap-y-(--space-3_5)">
            {stats.map((s) => (
              <div
                key={s.key}
                className="min-w-0 max-w-full border-0 border-s-(length:--stroke-hair) border-dotted border-line px-(--space-4) py-(--space-0_5)"
              >
                <StatTile
                  data-slot={`stat-${s.key}`}
                  label={s.label}
                  value={s.value}
                  {...(s.unit !== undefined && { unit: s.unit })}
                  {...(s.sub !== undefined && { sub: s.sub })}
                />
              </div>
            ))}
          </div>
        </div>

        <Section data-slot="tick-flow" title={N.SECTION_FLOW}>
          <Flow columns={flow} />
        </Section>

        <Section data-slot="tick-kinds" title={N.SECTION_TYPES} count={kinds.length}>
          {kinds.length === 0 ? (
            <p className="m-0 text-trim text-assist leading-list text-fg3">{N.NO_TYPES}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{N.COL_TYPE}</TableHead>
                  <TableHead align="end">{N.COL_WRITTEN}</TableHead>
                  <TableHead align="end">{N.COL_DROPPED}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {kinds.map((k) => (
                  <TableRow key={k.type} data-slot="kind-row" data-type={k.type}>
                    <TableCell lead>{k.title}</TableCell>
                    <TableCell align="end" mono>
                      {k.written.toLocaleString('en-US')}
                    </TableCell>
                    <TableCell align="end" mono className={cn(k.dropped === 0 && 'text-fg3')}>
                      {k.dropped.toLocaleString('en-US')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section data-slot="tick-log" title={N.SECTION_LOG}>
          {log}
        </Section>
      </div>
      {actions}
    </div>
  );
}

/**
 * The five steps as columns of plates, left to right; a narrow pane wraps them (a phone stacks
 * them), each column still in its order.
 */
function Flow({ columns }: { columns: readonly FlowColumn[] }) {
  return (
    <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-x-(--space-5) gap-y-(--space-4) p-0">
      {columns.map((col, i) => (
        <li
          key={col.key}
          data-slot={`flow-${col.key}`}
          className="flex min-w-0 flex-col gap-(--space-2_5)"
        >
          <span className="flex items-center gap-(--space-1_5) text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
            {i > 0 && (
              <span aria-hidden="true" className="font-(family-name:--family-mono) text-fg3">
                →
              </span>
            )}
            {col.label}
          </span>
          {col.plates.map((p) => (
            <FlowPlateView key={p.key} plate={p} />
          ))}
        </li>
      ))}
    </ol>
  );
}

function FlowPlateView({ plate }: { plate: FlowPlate }) {
  if (plate.lines !== undefined) {
    return (
      <Plate variant="plate" data-slot={`plate-${plate.key}`} className="gap-0 py-(--space-1_5)">
        {plate.lines.map((l) => (
          <span
            key={l.label + (l.total === true ? ':total' : '')}
            className={cn(
              'flex items-center justify-between gap-(--space-2) border-0 border-b border-dotted border-line py-(--space-1) text-assist leading-snug last:border-b-0',
              l.total === true ? 'text-fg1' : 'text-fg2',
            )}
          >
            <span className="min-w-0 truncate">{l.label}</span>
            <span className="font-(family-name:--family-mono) text-mono-sm text-fg">{l.value}</span>
          </span>
        ))}
      </Plate>
    );
  }
  const off = plate.tone === 'off';
  return (
    <Plate
      variant={plate.tone === 'lit' || off ? 'card' : 'plate'}
      chosen={plate.tone === 'lit'}
      {...(plate.tone === 'warn' && { tone: 'warn' as const })}
      data-slot={`plate-${plate.key}`}
      data-tone={plate.tone}
      className={cn('gap-(--space-1) px-(--space-3) py-(--space-2_5)', off && 'border-dashed')}
    >
      <span
        className={cn(
          'text-kick leading-none font-semibold tracking-kick uppercase',
          plate.tone === 'lit' ? 'text-fg' : plate.tone === 'warn' ? 'text-warn' : 'text-fg3',
        )}
      >
        {plate.label}
      </span>
      <span className="flex flex-wrap items-baseline gap-x-(--space-1)">
        <span
          data-slot="plate-value"
          className={cn(
            'font-(family-name:--family-mono) text-row leading-none font-medium',
            off ? 'text-fg2' : plate.tone === 'warn' ? 'text-warn' : 'text-fg',
          )}
        >
          {plate.value}
        </span>
        {plate.unit !== undefined && (
          <span className="font-(family-name:--family-mono) text-mono-sm text-fg3">
            {plate.unit}
          </span>
        )}
      </span>
      {plate.sub !== undefined && (
        <span data-slot="plate-sub" className="text-assist leading-snug text-fg3">
          {plate.sub}
        </span>
      )}
    </Plate>
  );
}
