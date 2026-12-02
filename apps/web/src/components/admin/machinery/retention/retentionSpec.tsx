import { RETENTION_GROUPS, type RetentionJob } from '@skating/core';
import type { ReactNode } from 'react';

import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import type { FamilyPageSpec } from '../family/familyModel';
import { AccountDeletions } from './AccountDeletions';
import { RetentionRuler } from './RetentionRuler';
import {
  BAR_COUNT,
  deletionsViewOf,
  type RetentionReads,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './retentionModel';
import * as R from './retentionWords';

/**
 * **Machinery › Retention, as it hands itself to the family scaffold** (B01-8g-1, D400–D405): its
 * thirteen sweeps in the board's three groups, each row's sub-line from its week and what it has
 * waiting, its bars on what it removed, the ruler as the band, *Waiting* and *Failing* beside the
 * scaffold's stats, *Account deletions* under finalize, and *Runs on schedule only* with a reason for
 * every one of them (R1, D402: none can be pressed). Built from the page's own two reads, so it is
 * rebuilt when they answer.
 */
export type RetentionSpecInputs = RetentionReads & {
  /** *Leaving →*, the router's link to People's lane (drawn only where the read `seesPeople`). */
  leaving?: ReactNode;
};

/** The ruler: one band for every spec, so a read's answer doesn't redraw it. */
const BAND = <RetentionRuler />;

export function retentionSpecOf(inputs: RetentionSpecInputs): FamilyPageSpec<RetentionJob> {
  const reads: RetentionReads = { waiting: inputs.waiting, deletions: inputs.deletions };
  return {
    family: 'retention',
    title: R.TITLE,
    kicker: R.kicker,
    listTitle: R.LIST_TITLE,
    barLabel: R.BAR_LABEL,
    barNoun: R.BAR_NOUN,
    groups: RETENTION_GROUPS.map((g) => ({
      ...g,
      title: R.GROUP_TITLE[g.id as keyof typeof R.GROUP_TITLE] ?? g.id,
    })),
    subLineOf: (job, at) => subLineOf(job, at, reads),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => {
      const stats = statsOf(job, at, reads);
      if (stats.length === 0) return null;
      return (
        <StatGrid
          columns={stats.length}
          style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 8.5rem), max-content))',
          }}
          className="max-w-full"
        >
          {stats.map((s) => (
            <StatTile
              key={s.key}
              data-slot={`stat-${s.key}`}
              label={s.label}
              value={s.value}
              {...(s.unit !== undefined && { unit: s.unit })}
              {...(s.sub !== undefined && { sub: s.sub })}
              {...(s.tone !== undefined && { tone: s.tone })}
            />
          ))}
        </StatGrid>
      );
    },
    sectionsOf: (job, at) =>
      job === 'finalize account deletions' ? (
        <AccountDeletions
          view={
            reads.deletions === undefined
              ? null
              : deletionsViewOf(reads.deletions, at.now, at.timeZone)
          }
          {...(inputs.leaving !== undefined && { leaving: inputs.leaving })}
        />
      ) : null,
    runColumnsOf,
    actionOf: (job) => ({ kind: 'scheduleOnly', reason: R.SCHEDULE_ONLY_REASON[job] }),
    band: BAND,
  };
}
