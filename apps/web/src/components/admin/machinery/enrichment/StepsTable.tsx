import { CopyIconButton } from '@/components/kit/command-block';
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

import { copyCommand } from '../runs/diagnosisPrompt';
import type { StepRowModel } from './enrichmentModel';
import * as W from './enrichmentWords';

/**
 * **A run's pipeline, step by step** (board 6.3's *Steps*): each step of the run's pipeline in the
 * order it runs, what it does, its newest run's state at the page's clock (*done*, *running*,
 * *late*, *stalled*, *failed*; *no run yet*; *no row recorded* for a step that writes none), in /
 * out, failures, when it ran, and its command to copy where one runs it. The row that is this run
 * is selected. A step's runs are matched by step and time, not by a recorded link (the design's
 * call), so the table says what ran last, not what fed this run.
 */
export function StepsTable({
  rows,
  onCopy,
}: {
  rows: readonly StepRowModel[];
  /** Where a command's copy goes (a story's own); the clipboard otherwise. */
  onCopy?: (text: string) => Promise<boolean> | boolean | undefined;
}) {
  return (
    // Its columns never squeeze to a phone: below its width the table scrolls in its own box.
    <Table data-slot="steps-table" className="min-w-[40rem]">
      <TableHeader>
        <TableRow>
          <TableHead className="w-(--space-4) pe-0">
            <span className="sr-only">{W.STATE}</span>
          </TableHead>
          <TableHead>{W.STEP}</TableHead>
          <TableHead>{W.WHAT_IT_DOES}</TableHead>
          <TableHead>{W.STATE}</TableHead>
          <TableHead align="end">{W.IN_OUT}</TableHead>
          <TableHead align="end">{W.FAILED}</TableHead>
          <TableHead>{W.RAN}</TableHead>
          <TableHead className="w-(--space-6) ps-0">
            <span className="sr-only">Copy</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const dot: StatusDotTone =
            r.state.tone === 'bad'
              ? 'bad'
              : r.state.tone === 'warn'
                ? 'warn'
                : r.dim
                  ? 'hollow'
                  : 'quiet';
          return (
            <TableRow
              key={r.step}
              data-slot="step-row"
              data-step={r.step}
              data-tone={r.state.tone}
              data-current={r.current ? '' : undefined}
              dim={r.dim}
              selected={r.current}
            >
              <TableCell className="w-(--space-4) pe-0">
                <StatusDot tone={dot} />
              </TableCell>
              <TableCell lead={!r.dim} className="whitespace-nowrap">
                {r.step}
              </TableCell>
              <TableCell>{r.does}</TableCell>
              <TableCell
                data-slot="step-state"
                className={cn(
                  'font-(family-name:--family-mono) text-mono-sm whitespace-nowrap',
                  r.state.tone === 'bad' && 'text-bad',
                  r.state.tone === 'warn' && 'text-warn',
                  (r.state.tone === 'fg' || r.state.tone === 'live') && 'text-fg',
                )}
              >
                {r.state.words}
              </TableCell>
              <TableCell align="end" mono className="whitespace-nowrap">
                {r.inOut}
              </TableCell>
              <TableCell align="end" mono className="whitespace-nowrap">
                {r.failed}
              </TableCell>
              <TableCell mono className="whitespace-nowrap">
                {r.ran}
              </TableCell>
              <TableCell className="w-(--space-6) ps-0">
                {r.command !== null && (
                  <CopyIconButton
                    text={r.command}
                    label={W.COPY_STEP(r.step)}
                    onCopy={onCopy ?? copyCommand}
                  />
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
