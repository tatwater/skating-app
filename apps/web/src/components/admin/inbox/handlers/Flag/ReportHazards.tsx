import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { HAZARD_TYPE_LABELS } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { Section } from '@/components/kit/section-slug';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { isFailed, read, useConsoleReads } from '../../../reads/consoleReads';
import { ReadNote } from '../../../reads/ReadNote';
import { FLAG_WORDS as W } from './flagWords';

/** One of them, as far as staff are told of it here. */
export type MarkedHazard = Pick<
  FunctionReturnType<typeof api.hazards.listForReportAsStaff>[number],
  'id' | 'type' | 'placeLine' | 'words' | 'retired' | 'expired' | 'ridgeGone'
>;

/**
 * **The hazards a report marked**, under the report a complaint is about: what each is, where, and what
 * its author wrote on it. One the map no longer shows says so, and nothing about why (D3).
 */
export function ReportHazardsView({ hazards }: { hazards: readonly MarkedHazard[] }) {
  return (
    <Section title={W.hazards} level={3} data-slot="report-hazards">
      {hazards.length === 0 ? (
        <p className="m-0 text-row leading-body text-fg3">{W.hazardsNone}</p>
      ) : (
        <ul className="ph-no-capture m-0 flex list-none flex-col gap-(--space-2) p-0">
          {hazards.map((h) => (
            <li key={h.id} data-slot="report-hazard" className="flex flex-col gap-(--space-0_5)">
              <span className="text-row leading-snug text-fg1">
                {[
                  HAZARD_TYPE_LABELS[h.type],
                  h.placeLine,
                  h.retired || h.expired || h.ridgeGone ? W.hazardOff : undefined,
                ]
                  .filter((part) => part !== undefined)
                  .join(' · ')}
              </span>
              {h.words !== undefined && (
                <span className="text-row leading-body break-words whitespace-pre-wrap text-fg2">
                  {h.words}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The same, read for one report, hidden or not. Nothing until it's known, so never a false "none". */
export function ReportHazards({ reportId }: { reportId: string }) {
  const { hazards } = useConsoleReads(
    useSignedInQueries({
      hazards: read(api.hazards.listForReportAsStaff, { reportId: reportId as Id<'reports'> }),
    }),
  );
  if (isFailed(hazards)) return <ReadNote reads={[hazards]}>{W.hazardsFailed}</ReadNote>;
  return hazards ? <ReportHazardsView hazards={hazards} /> : null;
}
