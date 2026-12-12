import { PRIVACY_GROUPS, type PrivacyJob } from '@skating/core';
import type { ReactNode } from 'react';

import type { FamilyCronContext, FamilyPageSpec } from '../family/familyModel';
import { ReadFailedSection } from '../family/ParkedTable';
import {
  ByKindSection,
  ConsentNote,
  FlowSection,
  Lockup,
  OwedSection,
  ParkedSection,
  PrivacyHead,
  WhatStaysSection,
} from './PrivacySections';
import {
  actionOf,
  BAR_COUNT,
  failedLockupOf,
  flowOf,
  headStatsOf,
  kindRowsOf,
  owedRowsOf,
  type PrivacyReads,
  parkedItemRowsOf,
  parkedLockupOf,
  parkedSettlementRowsOf,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './privacyModel';
import * as P from './privacyWords';

/**
 * **Machinery › Privacy, as it hands itself to the family scaffold** (B01-8i, board 6.11): its five
 * crons in the board's two groups (*Takes back what people withdrew*, *The consent record*), each
 * row's sub-line, its bars on what it erased, deleted or freed, the head's numbers as the band (drawn
 * from the family's crons, for the 30-day totals), each detail's stats and sections, and each bar:
 * *Retry parked now* on the daily retry (and on the erasure and the settlement while they have
 * parked work), *Runs on schedule only* with a reason on the rest. Built from the page's own reads,
 * so it is rebuilt when they answer. Counts, kinds and short ids only: no person is named.
 */
export type PrivacySpecInputs = PrivacyReads & {
  /** A read failed: *Try again* where its section would be (its toast already said). */
  failures: {
    head: { retry: () => void } | null;
    settlements: { retry: () => void } | null;
    parked: { retry: () => void } | null;
  };
  /** *Retention →*, the router's link. */
  retentionLink?: ReactNode;
};

export function privacySpecOf(inputs: PrivacySpecInputs): FamilyPageSpec<PrivacyJob> {
  const reads: PrivacyReads = {
    head: inputs.head,
    settlements: inputs.settlements,
    parked: inputs.parked,
    dailyRetry: inputs.dailyRetry,
  };
  const { failures } = inputs;

  const failedLockup = (job: PrivacyJob, at: FamilyCronContext) => {
    const view = failedLockupOf(job, at);
    return view === null ? null : <Lockup key="failed" slot="privacy-failed" view={view} />;
  };

  const sections = (job: PrivacyJob, at: FamilyCronContext): ReactNode[] => {
    const { now, timeZone: tz } = at;
    const { head, settlements, parked } = reads;
    const out: ReactNode[] = [failedLockup(job, at)];
    switch (job) {
      case 'erase withdrawn content': {
        const hasParked = at.cron.facts.parked > 0;
        const lockup = hasParked && parked !== undefined ? parkedLockupOf(parked, tz) : null;
        if (lockup !== null)
          out.push(<Lockup key="parked-lockup" slot="privacy-parked-lockup" view={lockup} steps />);
        if (failures.head !== null) {
          out.push(
            <ReadFailedSection key="by-kind" title={P.BY_KIND} onRetry={failures.head.retry} />,
          );
        } else if (head !== undefined) {
          out.push(<ByKindSection key="by-kind" rows={kindRowsOf(head, tz)} />);
        }
        if (hasParked || (parked?.items.length ?? 0) > 0) {
          out.push(
            <ParkedSection
              key="parked"
              rows={parked === undefined ? undefined : parkedItemRowsOf(parked, now, tz)}
              capped={parked?.itemsCapped ?? false}
              itemHead={P.ITEM_HEAD}
              failure={failures.parked}
            />,
          );
        }
        out.push(<WhatStaysSection key="stays" />);
        break;
      }
      case 'settle photos erasure let go of': {
        if (failures.settlements !== null) {
          out.push(
            <ReadFailedSection key="owed" title={P.OWED} onRetry={failures.settlements.retry} />,
          );
        } else if (settlements !== undefined) {
          const flow = flowOf(settlements);
          if (flow !== null)
            out.push(<FlowSection key="flow" uploader={flow.uploader} steps={flow.steps} />);
          const owed = owedRowsOf(settlements, now, tz);
          if (owed.length > 0) {
            out.push(
              <OwedSection
                key="owed"
                rows={owed}
                capped={settlements.moving.capped || settlements.parked.capped}
              />,
            );
          }
        }
        if (at.cron.facts.parked > 0 || (parked?.settlements.length ?? 0) > 0) {
          out.push(
            <ParkedSection
              key="parked"
              rows={
                parked === undefined
                  ? undefined
                  : parkedSettlementRowsOf(parked, settlements, now, tz, 'uploader')
              }
              capped={parked?.settlementsCapped ?? false}
              itemHead={P.UPLOADER_HEAD}
              failure={failures.parked}
            />,
          );
        }
        break;
      }
      case 'retry parked erasure work':
        out.push(
          <ParkedSection
            key="parked"
            rows={
              parked === undefined
                ? undefined
                : [
                    ...parkedItemRowsOf(parked, now, tz),
                    ...parkedSettlementRowsOf(parked, settlements, now, tz, 'piece'),
                  ]
            }
            capped={parked?.capped ?? false}
            itemHead={P.ITEM_HEAD}
            failure={failures.parked}
          />,
        );
        break;
      case 'purge due consent records':
        out.push(<ConsentNote key="consent" />);
        break;
      case 'prune terms readings':
        break;
    }
    return out.filter((s) => s !== null);
  };

  return {
    family: 'privacy',
    title: P.TITLE,
    kicker: P.kicker,
    barLabel: P.BAR_LABEL,
    groups: PRIVACY_GROUPS.map((g) => ({
      ...g,
      title: P.GROUP_TITLE[g.id as keyof typeof P.GROUP_TITLE] ?? g.id,
    })),
    subLineOf: (job, at) => subLineOf(job, at, reads),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => statsOf(job, at, reads),
    sectionsOf: (job, at) => {
      const shown = sections(job, at);
      if (shown.length === 0) return null;
      return <div className="@container flex flex-col gap-(--space-6)">{shown}</div>;
    },
    runColumnsOf,
    actionOf: (job, at) => actionOf(job, at, reads.dailyRetry),
    band: (crons) => (
      <PrivacyHead
        stats={headStatsOf(reads.head, crons, crons[0]?.timeZone)}
        {...(inputs.retentionLink !== undefined && { retentionLink: inputs.retentionLink })}
      />
    ),
  };
}
