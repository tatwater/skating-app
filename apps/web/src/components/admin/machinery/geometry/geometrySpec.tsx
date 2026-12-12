import { GEOMETRY_GROUPS, type GeometryJob } from '@skating/core';
import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import type { FamilyPageSpec } from '../family/familyModel';
import {
  FactsHold,
  GeometryHeadStats,
  ParkedSection,
  WhatItsFor,
  WhyBehind,
} from './GeometrySections';
import {
  actionOf,
  BAR_COUNT,
  driftReasonsOf,
  type GeometryParkedBodyRead,
  type GeometryReads,
  headStatsOf,
  parkedCountOf,
  parkedLockupOf,
  parkedRowsOf,
  runColumnsOf,
  showsParked,
  statsOf,
  subLineOf,
} from './geometryModel';
import * as G from './geometryWords';

/**
 * **Machinery › Geometry, as it hands itself to the family scaffold** (B01-8i, board 6.14): its four
 * crons in one untitled section, each row's sub-line from today's work or the page's reads, its bars
 * on what each run did, the head's five counts as the band, its own tiles, its sections (*What a
 * body's facts hold*, *Parked* with the lockup, *Why they were behind*, *What it's for*), and its bars
 * — *Retry parked now* where there is parked work, else *Runs on schedule only* with a reason. Built
 * from the page's two reads, so it is rebuilt when they answer.
 */
export type GeometrySpecInputs = GeometryReads & {
  /** The parked read failed (its toast the route's): *Try again* where the section would be. */
  parkedFailed?: boolean;
  /** Asks the parked read again. */
  onRetryParked?: () => void;
  /** Opens a body's console (the router's; a story's no-op). */
  openBody?: (b: GeometryParkedBodyRead) => void;
  /**
   * Whether a run of the retry is under way (its press is off while it is): {@link retryRunningOf},
   * the server's own busy rule, which a parked verdict would hide.
   */
  retryRunning?: boolean;
};

export function geometrySpecOf(inputs: GeometrySpecInputs): FamilyPageSpec<GeometryJob> {
  const reads: GeometryReads = { overview: inputs.overview, parked: inputs.parked };
  const openBody = inputs.openBody;
  const onRetry = inputs.onRetryParked ?? (() => {});
  const parkedSection = (at: { now: number; timeZone?: string }) => {
    const count = parkedCountOf(reads) ?? { n: 0, capped: false };
    const parked = reads.parked;
    const state =
      inputs.parkedFailed === true ? 'failed' : parked === undefined ? 'loading' : 'view';
    return (
      <ParkedSection
        state={state}
        count={{ count: count.n, capped: count.capped }}
        lockup={parkedLockupOf(parked, at.timeZone)}
        rows={
          parked === undefined
            ? []
            : parkedRowsOf(parked, at.now, at.timeZone, (b) => (
                <Button
                  variant="link"
                  size="xs"
                  data-slot="open-in-body"
                  onClick={() => openBody?.(b)}
                >
                  {G.OPEN_IN_BODY}
                </Button>
              ))
        }
        more={parked?.more ?? false}
        onRetry={onRetry}
      />
    );
  };
  return {
    family: 'geometry',
    title: G.TITLE,
    kicker: G.kicker,
    barLabel: G.BAR_LABEL,
    barNoun: G.BAR_NOUN,
    groups: GEOMETRY_GROUPS.map((g) => ({ ...g, title: G.GROUP_TITLE })),
    subLineOf: (job, at) => subLineOf(job, at, reads),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => statsOf(job, at, reads),
    sectionsOf: (job, at): ReactNode => {
      switch (job) {
        case 'compute body geometry facts':
          return showsParked(job, reads) ? parkedSection(at) : <FactsHold />;
        case 'retry parked body geometry':
          return showsParked(job, reads) ? parkedSection(at) : null;
        case 'repair body geometry drift':
          return <WhyBehind rows={driftReasonsOf(at, reads)} />;
        default:
          return <WhatItsFor pageSize={reads.overview?.walk?.pageSize ?? 500} />;
      }
    },
    runColumnsOf,
    actionOf: (job, at) => actionOf(job, at, reads, inputs.retryRunning === true),
    band: (crons) => {
      const now = crons[0]?.now ?? Date.now();
      return <GeometryHeadStats stats={headStatsOf(reads.overview, now, crons[0]?.timeZone)} />;
    },
  };
}
