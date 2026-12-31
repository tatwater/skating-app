import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOME_ROW,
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
import { type SpotMove, SpotMoves } from './SpotMoves';

/**
 * *What happened*, as staff read it (D503): every answer, how everyone is among them, with whether readers
 * see that one. An answer the author skipped says so, since here its absence is worth knowing.
 */
export function AccidentForStaffView({
  accident,
  skateEndTime,
  timeZone,
  now,
  spotMoves = [],
  children,
}: {
  accident: Accident;
  skateEndTime: number;
  timeZone: string;
  now: number;
  /** Each time the author moved the spot on the map (D563). */
  spotMoves?: readonly SpotMove[];
  /** What staff can do about it. */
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
          ...(spotMoves.length > 0
            ? [{ label: W.spotMoved, value: <SpotMoves moves={spotMoves} /> }]
            : []),
          {
            label: ACCIDENT_OUTCOME_ROW,
            value: (
              <span className="flex flex-col gap-(--space-0_5)">
                <span className={accident.outcome === undefined ? undefined : 'text-fg'}>
                  {accident.outcome === undefined
                    ? W.notSaid
                    : ACCIDENT_OUTCOME_LABELS[accident.outcome]}
                </span>
                {accident.outcome !== undefined && (
                  <span className="text-assist text-fg3">
                    {accident.outcomeShown === true ? W.outcomeShown : W.outcomeStaffOnly}
                  </span>
                )}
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
          {rescueAddedLine(accident.rescue.updatedAt, timeZone, Date.now())}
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

/** The same, read for one report, hidden or not. It draws nothing when there's no accident on it. */
export function AccidentForStaff({ reportId, now }: { reportId: string; now: number }) {
  const { announce } = useUndo();
  // Empty until Convex knows who's asking, so it draws as loading, never as no accident.
  const { told } = useConsoleReads(
    useSignedInQueries({
      told: read(api.accidents.forStaff, { reportId: reportId as Id<'reports'> }),
    }),
  );
  if (isFailed(told)) return <ReadNote reads={[told]}>{W.failed}</ReadNote>;
  if (!told) return null;
  return (
    <AccidentForStaffView
      accident={told.accident}
      skateEndTime={told.skateEndTime}
      // Without the lake's clock, the reader's own: an answer is worth more here than its exact hour.
      timeZone={told.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
      now={now}
      spotMoves={told.spotMoves}
    >
      <AccidentStaffActions
        reportId={reportId}
        accident={told.accident}
        canStrip={told.inStrip}
        announce={(receipt) => void announce(receipt)}
      />
    </AccidentForStaffView>
  );
}
