import { StatusDot, type StatusDotTone } from '@/components/kit/status-dot';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { clock, tookWords } from '../runs/runFormat';
import type { StageRowTone } from './aerialModel';
import * as W from './aerialWords';

/**
 * **A build's stages** (kit candidate, built kit-shaped beside `PassesTable`, on the kit's `Table`):
 * one row a stage, in order — its dot and name, what it does, its state toned by meaning (red won't
 * recover without a person, amber is late or held, dim never started or ran from an older build),
 * when it started, how long it took, and *2 runs* where it ran more than once — and under a stage
 * that ran more than once, each earlier run (`attempt`), indented, with its own state and a line
 * saying why where it needs one (*Left open when a later run finished*). A row with a run is pressed
 * (or ⏎) to show that run in the tail and *Outcome*; the one shown is selected.
 *
 * Generic over its rows: a later pipeline with stages (an Imagery mode, the July check) draws the
 * same table from its own rows.
 */

export type StagesTableRow = {
  key: string;
  /** An earlier run of the stage above it: indented, its name quiet, `does` the line under it. */
  attempt?: boolean;
  name: string;
  does: string;
  state: string;
  tone: StageRowTone;
  /** The row a press shows; `null` for a stage with none (not pressable). */
  runId: string | null;
  startedAt: number | null;
  /** `null` while open, or never started. */
  tookMs: number | null;
  runs: string | null;
};

const DOT: Record<StageRowTone, StatusDotTone> = {
  bad: 'bad',
  warn: 'warn',
  dim: 'hollow',
  fg: 'quiet',
  quiet: 'quiet',
};

export function StagesTable({
  rows,
  selected,
  onSelect,
  timeZone,
  className,
}: {
  rows: readonly StagesTableRow[];
  /** The row the tail shows. */
  selected: string | null;
  onSelect: (runId: string) => void;
  timeZone?: string;
  className?: string;
}) {
  return (
    // Its columns never squeeze to a phone: below its width the table scrolls in its own box.
    <Table data-slot="stages-table" className={cn('min-w-[42rem]', className)}>
      <TableHeader>
        <TableRow>
          <TableHead className="w-(--space-4) pe-0">
            <span className="sr-only">{W.STATE_HEAD}</span>
          </TableHead>
          <TableHead>{W.STAGE_HEAD}</TableHead>
          <TableHead>{W.WHAT_IT_DOES}</TableHead>
          <TableHead>{W.STATE_HEAD}</TableHead>
          <TableHead>{W.STARTED_HEAD}</TableHead>
          <TableHead align="end">{W.TOOK_HEAD}</TableHead>
          <TableHead align="end">{W.RUNS_HEAD}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const dim = r.tone === 'dim';
          const run = r.runId;
          const attempt = r.attempt === true;
          return (
            <TableRow
              key={r.key}
              data-slot={attempt ? 'stage-attempt' : 'stage-row'}
              {...(attempt ? { 'data-run': r.key } : { 'data-stage': r.key })}
              data-tone={r.tone}
              dim={dim}
              clickable={run !== null}
              selected={run !== null && run === selected}
              {...(run !== null && { onClick: () => onSelect(run) })}
            >
              <TableCell className="w-(--space-4) pe-0">
                <StatusDot tone={DOT[r.tone]} />
              </TableCell>
              {attempt ? (
                <TableCell className="ps-(--space-4) whitespace-nowrap text-fg3">
                  {r.name}
                </TableCell>
              ) : (
                <TableCell lead={!dim}>{r.name}</TableCell>
              )}
              <TableCell {...(attempt && { 'data-slot': 'stage-attempt-note' })}>
                {r.does}
              </TableCell>
              <TableCell
                data-slot="stage-state"
                className={cn(
                  'font-(family-name:--family-mono) text-mono-sm whitespace-nowrap',
                  r.tone === 'bad' && 'text-bad',
                  r.tone === 'warn' && 'text-warn',
                  r.tone === 'fg' && 'text-fg',
                )}
              >
                {r.state}
              </TableCell>
              <TableCell mono className="whitespace-nowrap">
                {r.startedAt === null ? '' : clock(r.startedAt, timeZone)}
              </TableCell>
              <TableCell align="end" mono className="whitespace-nowrap">
                {r.startedAt === null ? '' : r.tookMs === null ? '—' : tookWords(r.tookMs)}
              </TableCell>
              <TableCell align="end" mono className="whitespace-nowrap" data-slot="stage-runs">
                {r.runs ?? ''}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
