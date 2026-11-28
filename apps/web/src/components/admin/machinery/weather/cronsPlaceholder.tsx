/**
 * ⚠ **PLACEHOLDER — W4's cron pieces, stood in until integration.** The four names below are the
 * agreed seam with `machinery/crons/index.ts` (W4's); this file draws the least that lets the
 * Weather page build, run and be tested. At integration the executor deletes this file and points
 * `./crons.ts` at `../crons` — one import, nothing else changes.
 *
 * - `CronRunsPane` — a job's runs list and run detail shown in place (the drawer's body without the
 *   sheet), wired to its own reads by the cron's name.
 * - `CronCauseList` — a run's failures by cause, one row each with its count and sample.
 * - `causeWords` — a cause's words standing alone ("Timed out").
 * - `ChainProgress` / `chainProgressOf` — a chained run's progress.
 */

import type { CronCauseTally, CronFailureCause } from '@skating/core';
import type { ReactNode } from 'react';

import type { CronJobView, CronRunsColumn, CronRunView } from '../crons';

export type CronRunsPaneProps = {
  job: string;
  labelOf?: (job: string) => string;
  columnsOf?: (job: string) => readonly CronRunsColumn[];
  headlineOf?: (run: CronRunView) => string | null;
  jobHeadlineOf?: (job: CronJobView) => string | null;
  footOf?: (job: string) => ReactNode;
  countLabels?: Readonly<Record<string, string>>;
  timeZone?: string;
};

/** PLACEHOLDER: W4's wired runs pane. Draws a marked empty frame. */
export function CronRunsPane({ job }: CronRunsPaneProps) {
  return <div data-slot="cron-runs-pane" data-job={job} data-placeholder="" />;
}

/** PLACEHOLDER: W4's words for a cause standing alone. */
export const causeWords: Record<CronFailureCause, string> = {
  timeout: 'Timed out',
  rateLimit: 'Rate limited',
  serverError: 'Server error',
  refused: 'Turned down',
  unreachable: 'Couldn’t connect',
  badAnswer: 'Unreadable answer',
  emptyAnswer: 'Empty answer',
  writeFailed: 'Write failed',
  other: 'Other',
};

/** PLACEHOLDER: W4's cause list: one line per cause, its count, its sample. */
export function CronCauseList({ causes }: { causes: readonly CronCauseTally[] }) {
  return (
    <ul data-slot="cron-cause-list" className="m-0 flex list-none flex-col gap-(--space-1_5) p-0">
      {causes.map((c) => (
        <li
          key={c.cause}
          data-slot="cron-cause"
          data-cause={c.cause}
          className="flex min-w-0 gap-(--space-2) text-row"
        >
          <span className="w-[3ch] shrink-0 text-end font-(family-name:--family-mono) text-fg">
            {c.count.toLocaleString('en-US')}
          </span>
          <span className="shrink-0 text-fg1">{causeWords[c.cause]}</span>
          <span className="min-w-0 truncate font-(family-name:--family-mono) text-mono-sm text-fg3">
            {c.sampleKey === undefined ? c.sampleText : `${c.sampleKey} · ${c.sampleText}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

type ChainedRun = { chain: { open: number; steps: number; progressAt: number } | null };

/** PLACEHOLDER: W4's reading of a chained run's progress. */
export function chainProgressOf(run: ChainedRun): { steps: number; open: boolean } | null {
  return run.chain === null ? null : { steps: run.chain.steps, open: run.chain.open > 0 };
}

/** PLACEHOLDER: W4's progress mark for a chained run. */
export function ChainProgress({ run }: { run: ChainedRun }) {
  const p = chainProgressOf(run);
  return p === null ? null : <span data-slot="chain-progress">{p.steps}</span>;
}
