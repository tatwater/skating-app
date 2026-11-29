import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';

import { isFailed, type Loadable, loaded, read, useConsoleReads } from '../reads/consoleReads';
import { useFailureToast } from './crons/CronRunsDrawer';
import { CRON_WORDS } from './crons/cronWords';
import type { HealthSummaryView } from './machineryTypes';
import { useMachineryReadClock, usePacedRead } from './readClock';

/**
 * **Health's summary, read once for the whole console** (B01-8e-2, D358): every cron by the one state
 * rule, the running list and the callouts (`machineryHealth.summary`). The rail's Machinery badge,
 * Machinery's frame (the Health lane, the lamp), the Health page and the Overview's card all draw from
 * this one read, so a console tab holds one subscription to it, never one per surface.
 *
 * - **On Machinery's ten-minute read clock, paced to ten minutes** (`usePacedRead`): an answer that
 *   moved lets the read go for ten minutes, so a heartbeat patched every few minutes runs no
 *   execution for this tab meanwhile.
 * - **The Overview's arguments** (`corpus: true`, the newest listed laptop run, for its card — the
 *   founder's ruling that a running campaign stays on the Overview card): the Overview asks the same
 *   read with the same arguments, so the two are one subscription while it still mounts its own.
 * - **Only for a viewer holding `machinery.read`**; nothing is asked otherwise.
 * - **A failure is a toast** with *Try again*, and what was drawn stays drawn.
 *
 * `ConsoleLayout` mounts the read ({@link useHealthSummaryRead}) and hands it down
 * ({@link HealthSummaryContext}); every surface reads it with {@link useHealthSummary}.
 */

/** How long the read rests after each answer that moved: the read clock's ten minutes. */
export const HEALTH_SUMMARY_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** Two summaries are the same answer when nothing in them moved. */
export const sameHealthSummary = (a: HealthSummaryView, b: HealthSummaryView) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** The summary as the console holds it: `undefined` while it loads, failed, or isn't the viewer's. */
export type HealthSummaryRead = {
  summary: HealthSummaryView | undefined;
  /**
   * The read failed with no answer held (its toast is said): a page draws its place empty rather than
   * as loading. Absent while it loads, once an answer is held, or for a viewer it isn't asked for.
   */
  failed?: true;
};

const NOT_READ: HealthSummaryRead = { summary: undefined };

export const HealthSummaryContext = createContext<HealthSummaryRead>(NOT_READ);

/** The console's one summary read: mounted once, by the console's layout. */
export function useHealthSummaryRead(canRead: boolean): HealthSummaryRead {
  const now = useMachineryReadClock();
  const [ask, setAsk] = useState(true);
  const { summary: asked } = useConsoleReads({
    summary: canRead && ask ? read(api.machineryHealth.summary, { now, corpus: true }) : null,
  });
  const paced = usePacedRead(
    loaded(asked as Loadable<HealthSummaryView>),
    HEALTH_SUMMARY_PACE_MS,
    sameHealthSummary,
  );
  if (paced.ask !== ask) setAsk(paced.ask);
  useFailureToast(isFailed(asked) ? asked : null, CRON_WORDS.readFailed.jobs, 'machinery-health');
  const summary = canRead ? paced.value : undefined;
  const failed = canRead && summary === undefined && isFailed(asked);
  // One value per answer, not per render: the layout re-renders each minute, and a fresh object
  // would re-render every surface below that reads the context.
  return useMemo(
    () =>
      summary === undefined && !failed
        ? NOT_READ
        : { summary, ...(failed && { failed: true as const }) },
    [summary, failed],
  );
}

/** The console's summary, as its layout read it. */
export function useHealthSummary(): HealthSummaryRead {
  return useContext(HealthSummaryContext);
}

/** A tree given a summary of its own (a story, a test): no read. `failed`: the read failed, none held. */
export function HealthSummaryFixture({
  summary,
  failed = false,
  children,
}: {
  summary: HealthSummaryView | undefined;
  failed?: boolean;
  children: ReactNode;
}) {
  return (
    <HealthSummaryContext.Provider
      value={{ summary, ...(failed && summary === undefined && { failed: true as const }) }}
    >
      {children}
    </HealthSummaryContext.Provider>
  );
}
