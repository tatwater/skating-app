import { LISTS_GROUPS, type ListsJob } from '@skating/core';
import type { ReactNode } from 'react';

import type { FamilyCronContext, FamilyPageSpec } from '../family/familyModel';
import {
  DrainProgressBar,
  ListsHead,
  OutOfStepSection,
  ParkedSection,
  QueuesSection,
  SeasonNote,
} from './ListsSections';
import {
  BAR_COUNT,
  dailyRetryClock,
  drainProgressOf,
  headStatsOf,
  inJuly,
  type ListsReads,
  outOfStepOf,
  parkedRowsOf,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './listsModel';
import * as L from './listsWords';

/**
 * **Machinery › Lists, as it hands itself to the family scaffold** (B01-8i, board 6.12): its five
 * crons in the board's three groups (*Bodies library*, *Inbox*, *Corpus tasks*), each row's sub-line,
 * its bars on what it refreshed or fixed, the head's five numbers as the band (drawn from the family's
 * crons, for *Drift found*'s 30-day total), each detail's stats and sections, and *Runs on schedule
 * only* with a reason for every one (the founder's ruling: nothing on this page is pressed — parked
 * library bodies are retried daily with the other parked work). Built from the page's own reads, so
 * it is rebuilt when they answer.
 */
export type ListsSpecInputs = ListsReads & {
  /** The parked read failed: *Try again* where the table would be (its toast already said). */
  parkedFailure: { retry: () => void } | null;
  /** *Open in Body →*, the router's way to a body's console. */
  openBody: (id: string) => void;
  /** *Corpus →*, the router's link. */
  corpusLink: ReactNode;
  /** *The last 6 hours* of a cron's ticks: the wired strip (`LastSixHours`), or a story's. */
  strip: (job: ListsJob, at: FamilyCronContext) => ReactNode;
};

export function listsSpecOf(inputs: ListsSpecInputs): FamilyPageSpec<ListsJob> {
  const reads: ListsReads = {
    head: inputs.head,
    parked: inputs.parked,
    dailyRetry: inputs.dailyRetry,
  };
  return {
    family: 'lists',
    title: L.TITLE,
    kicker: L.kicker,
    listTitle: L.LIST_TITLE,
    barLabel: L.BAR_LABEL,
    groups: LISTS_GROUPS.map((g) => ({
      ...g,
      title: L.GROUP_TITLE[g.id as keyof typeof L.GROUP_TITLE] ?? g.id,
    })),
    subLineOf: (job, at) => subLineOf(job, at, reads),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => statsOf(job, at, reads),
    sectionsOf: (job, at) => {
      const tz = at.timeZone;
      switch (job) {
        case 'drain the bodies library queue': {
          const progress = drainProgressOf(reads.head);
          const parked = reads.parked;
          const showParked =
            inputs.parkedFailure !== null || (parked !== undefined && parked.rows.length > 0);
          return (
            <div className="flex flex-col gap-(--space-6)">
              {progress !== null && <DrainProgressBar progress={progress} />}
              {inputs.strip(job, at)}
              {showParked && (
                <ParkedSection
                  rows={parked === undefined ? undefined : parkedRowsOf(parked, at.now, tz)}
                  count={parked?.count}
                  failure={inputs.parkedFailure}
                  openBody={inputs.openBody}
                />
              )}
              <QueuesSection />
            </div>
          );
        }
        case 'repair corpus tasks drift': {
          const found = outOfStepOf(reads.head);
          return found === null ? null : (
            <OutOfStepSection
              found={found}
              corpusLink={inputs.corpusLink}
              now={at.now}
              {...(tz !== undefined && { timeZone: tz })}
            />
          );
        }
        case 'turn the bodies library season':
          return inJuly(at.now) ? null : <SeasonNote />;
        default:
          return null;
      }
    },
    runColumnsOf,
    actionOf: (job, at) => {
      const clock =
        at === undefined ? null : dailyRetryClock(reads.dailyRetry, at.now, at.timeZone);
      // The daily retry is named only while bodies are parked, as the board's two bars read.
      const parked = (reads.head?.queue.parked.count ?? 0) > 0 || (at?.cron.facts.parked ?? 0) > 0;
      // A drift repair this deployment doesn't run (B07 §2.3) runs nowhere here on its own.
      if (at?.verdict.word === 'notRunHere') {
        return { kind: 'scheduleOnly', reason: L.NOT_RUN_HERE_REASON };
      }
      return { kind: 'scheduleOnly', reason: L.scheduleOnlyReason(clock, parked)[job] };
    },
    band: (crons) => (
      <ListsHead
        stats={headStatsOf(
          reads.head,
          crons,
          crons[0]?.now ?? reads.head?.answeredAt ?? 0,
          crons[0]?.timeZone,
        )}
      />
    ),
  };
}
