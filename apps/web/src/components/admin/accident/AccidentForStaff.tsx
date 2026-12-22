import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_STORY_TITLE,
  type Accident,
  accidentRows,
  accidentWhen,
  rescueAddedLine,
} from '@skating/core';
import type { ReactNode } from 'react';

import { LabelRows } from '@/components/kit/label-rows';
import { Section } from '@/components/kit/section-slug';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { isFailed, read, useConsoleReads } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { useUndo } from '../shell/undo';
import { AccidentStaffActions } from './AccidentStaffActions';
import { ACCIDENT_ADMIN_WORDS as W } from './accidentAdminWords';

/**
 * *What happened*, as staff read it (D501): every answer, how everyone is among them, which no reader
 * is ever shown. An answer the author skipped says so, since here its absence is worth knowing.
 */
export function AccidentForStaffView({
  accident,
  skateEndTime,
  timeZone,
  now,
  children,
}: {
  accident: Accident;
  skateEndTime: number;
  timeZone: string;
  now: number;
  /** The two actions. */
  children?: ReactNode;
}) {
  const when = accidentWhen(
    { ...(accident.at !== undefined ? { at: accident.at } : {}), skateEndTime },
    timeZone,
    now,
  );
  return (
    <Section title={ACCIDENT_STORY_TITLE} level={3} data-slot="accident-for-staff">
      <LabelRows
        className="ph-no-capture"
        labelColumn="wide"
        rows={[
          { label: W.who, value: whoWords(accident) },
          { label: W.when, value: when.charAt(0).toUpperCase() + when.slice(1) },
          {
            label: W.outcome,
            value: (
              <span className="flex flex-col gap-(--space-0_5)">
                <span className={accident.outcome === undefined ? undefined : 'text-fg'}>
                  {accident.outcome === undefined
                    ? W.notSaid
                    : ACCIDENT_OUTCOME_LABELS[accident.outcome]}
                </span>
                <span className="text-assist text-fg3">{W.outcomeStaffOnly}</span>
              </span>
            ),
          },
          ...accidentRows(accident).map((row) => ({
            label: row.label,
            value: (
              <span className="flex flex-col gap-(--space-0_5)">
                {row.value !== undefined && <span>{row.value}</span>}
                {row.note !== undefined && (
                  <span className="whitespace-pre-wrap text-fg1">{row.note}</span>
                )}
              </span>
            ),
          })),
        ]}
      />
      {accident.rescue !== undefined && (
        <span className="text-assist text-fg3">
          {rescueAddedLine(accident.rescue.updatedAt, timeZone)}
        </span>
      )}
      {children}
    </Section>
  );
}

function whoWords({ who }: Pick<Accident, 'who'>): string {
  if (!who.includes('companion')) return W.author;
  return who.includes('me') ? W.both : W.companion;
}

/** The same, read for one report. It draws nothing when the report has no accident on it. */
export function AccidentForStaff({ reportId, now }: { reportId: string; now: number }) {
  const { announce } = useUndo();
  // Empty until Convex knows who's asking, so it draws as loading, never as no accident.
  const { report } = useConsoleReads(
    useSignedInQueries({
      report: read(api.reports.get, { reportId: reportId as Id<'reports'> }),
    }),
  );
  const told = isFailed(report) || report?.accident === undefined ? null : report;
  const { zone } = useConsoleReads({
    zone: told === null ? null : read(api.waterBodies.timeZone, { waterBodyId: told.waterBodyId }),
  });
  if (isFailed(report)) return <ReadNote reads={[report]}>{W.failed}</ReadNote>;
  if (told?.accident === undefined || zone === undefined) return null;
  return (
    <AccidentForStaffView
      accident={told.accident}
      skateEndTime={told.skateEndTime}
      // Without the lake's clock, the reader's own: an answer is worth more here than its exact hour.
      timeZone={
        isFailed(zone) || zone === null ? Intl.DateTimeFormat().resolvedOptions().timeZone : zone
      }
      now={now}
    >
      <AccidentStaffActions
        reportId={reportId}
        accident={told.accident}
        skateEndTime={told.skateEndTime}
        postedAt={told.createdAt}
        now={now}
        announce={(receipt) => void announce(receipt)}
      />
    </AccidentForStaffView>
  );
}
