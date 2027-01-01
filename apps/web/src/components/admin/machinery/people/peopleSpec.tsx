import { PEOPLE_GROUPS, type PeopleJob } from '@skating/core';
import type { ReactNode } from 'react';

import type { FamilyPageSpec } from '../family/familyModel';
import {
  ClerkTally,
  ClerkTrouble,
  DriftKinds,
  ParkedLockup,
  ParkedNote,
  ParkedSection,
  PeopleHead,
  ResetThisWeek,
} from './PeopleSections';
import {
  actionOf,
  BAR_COUNT,
  CLERK_JOB,
  clerkTallyOf,
  clerkTroubleOf,
  DRIFT_JOB,
  driftKindsOf,
  headStatsOf,
  METHODS_JOB,
  type PeopleReads,
  parkedLockupOf,
  parkedNoteNameOf,
  parkedRowsOf,
  RESET_JOB,
  resetRowsOf,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './peopleModel';
import * as P from './peopleWords';

/**
 * **Machinery › People, as it hands itself to the family scaffold** (B01-8i, board 6.13): its five
 * crons in the board's two groups (*Suspensions*, *Keeping in step*), each row's sub-line, its bars on
 * the people reset, the rows drifted, the locks repaired or the sign-in methods updated, the head's
 * five numbers with *People →* as the band, each detail's stats and sections, and each bar: Health's
 * *Retry parked now* on the daily retry and on the sweep while it holds parked work, *Runs on schedule
 * only* with a reason on the rest.
 * Built from the page's own reads, so it is rebuilt when they answer.
 */
export type PeopleSpecInputs = PeopleReads & {
  /** The parked read failed: *Try again* where the table would be (its toast already said). */
  parkedFailure: { retry: () => void } | null;
  /** *Open in People →* for one person, the router's way to their page. */
  openPerson: (userId: string) => ReactNode;
  /** *People →*, the router's link to the People mode. */
  peopleLink: ReactNode;
};

export function peopleSpecOf(inputs: PeopleSpecInputs): FamilyPageSpec<PeopleJob> {
  const reads: PeopleReads = {
    facts: inputs.facts,
    resets: inputs.resets,
    parked: inputs.parked,
    retry: inputs.retry,
    sweep: inputs.sweep,
  };
  const parkedSection = (now: number, tz: string | undefined) => {
    const parked = reads.parked;
    return (
      <ParkedSection
        rows={parked === undefined ? undefined : parkedRowsOf(parked, now, tz)}
        count={parked?.count}
        failure={inputs.parkedFailure}
        openPerson={inputs.openPerson}
      />
    );
  };
  return {
    family: 'people',
    title: P.TITLE,
    kicker: P.kicker,
    listTitle: P.LIST_TITLE,
    barLabel: P.BAR_LABEL,
    barNoun: P.BAR_NOUN,
    groups: PEOPLE_GROUPS.map((g) => ({
      ...g,
      title: P.GROUP_TITLE[g.id as keyof typeof P.GROUP_TITLE] ?? g.id,
    })),
    subLineOf: (job, at) => subLineOf(job, at, reads),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => statsOf(job, at, reads),
    sectionsOf: (job, at) => {
      const tz = at.timeZone;
      const tzProp = tz !== undefined ? { timeZone: tz } : {};
      switch (job) {
        case RESET_JOB: {
          const parked = reads.parked;
          const lockup = parked === undefined ? null : parkedLockupOf(parked, at.now, tz);
          const resets = reads.resets;
          return (
            <div className="flex flex-col gap-(--space-6)">
              {parked !== undefined && lockup !== null && (
                <>
                  <ParkedNote name={parkedNoteNameOf(parked)} />
                  <ParkedLockup lockup={lockup} />
                </>
              )}
              {parkedSection(at.now, tz)}
              {/* While a reset is parked, the parked person is the detail (the board's *Parked*). */}
              {resets !== undefined && lockup === null && (
                <ResetThisWeek
                  rows={resetRowsOf(resets, at.now, tz)}
                  count={resets.count}
                  scanCapped={resets.scanCapped}
                  openPerson={inputs.openPerson}
                />
              )}
            </div>
          );
        }
        case DRIFT_JOB: {
          const kinds = driftKindsOf(at);
          return kinds === null ? null : <DriftKinds kinds={kinds} />;
        }
        case CLERK_JOB: {
          const facts = reads.facts;
          if (facts === undefined) return null;
          const trouble = clerkTroubleOf(facts.clerk.unfinished, at.now, tz);
          // While a read waits on its retry, the tally so far isn't kept: the last run's would mislead.
          const tally = trouble?.ladder != null ? null : clerkTallyOf(facts.clerk.lastRun);
          if (trouble === null && tally === null) return null;
          return (
            <div className="flex flex-col gap-(--space-6)">
              {trouble !== null && <ClerkTrouble trouble={trouble} />}
              {tally !== null && <ClerkTally tally={tally} now={at.now} {...tzProp} />}
            </div>
          );
        }
        case METHODS_JOB:
          return null;
        default:
          return parkedSection(at.now, tz);
      }
    },
    runColumnsOf,
    actionOf: (job, at) => actionOf(job, at, reads),
    band: (crons) => (
      <PeopleHead
        stats={headStatsOf(
          reads,
          crons,
          crons[0]?.now ?? reads.facts?.answeredAt ?? 0,
          crons[0]?.timeZone,
        )}
        peopleLink={inputs.peopleLink}
      />
    ),
  };
}
