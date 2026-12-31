import { api } from '@skating/convex/api';
import { type SheetReport, sheetReducer } from '@skating/core';
import { useQuery } from 'convex/react';
import { type ReactNode, useEffect } from 'react';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { type ReportHazard, reportHazardLine } from '../panels/reportHazards';
import { type InSheet, TakeBackHazard } from '../panels/TakeBackHazard';
import { SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { useSheetContainer } from './sheetSlots';

/**
 * The hazards this report has put on the map: each went up when it was posted from the form, so each is
 * listed here with the way to take it back, before the report is posted and while it's being edited.
 */
export function SheetHazards({
  report,
  editing,
  setReport,
}: {
  report: SheetReport;
  editing: boolean;
  setReport: SectionProps['setReport'];
}) {
  const mode = useSheet()?.mode;
  const drawn = report.sheet.scalars.hazardIds;
  const filed = useQuery(
    api.hazards.listForReport,
    useSignedInArgs(editing && mode?.kind === 'edit' ? { reportId: mode.reportId } : 'skip'),
  );
  const own = useQuery(
    api.hazards.listOwn,
    editing || drawn.length === 0 ? 'skip' : { hazardIds: drawn },
  );
  // One taken back from its own page, or another device: the draft let go of nothing then.
  const takenBack = own?.takenBack;
  useEffect(() => {
    if (takenBack !== undefined && takenBack.length > 0)
      setReport((r) => letGoOf(r, takenBack), { quiet: true });
  }, [takenBack, setReport]);
  return (
    <SheetHazardsView
      hazards={(editing ? filed : own?.hazards) ?? []}
      editing={editing}
      now={Date.now()}
      takeBack={({ id, type }, inSheet) => (
        <TakeBackHazard
          hazardId={id}
          type={type}
          inSheet={inSheet}
          onTakenBack={() => setReport((r) => ({ ...letGoOf(r, [id]), hazardsChanged: true }))}
        />
      )}
    />
  );
}

/**
 * The report without hazards that are off the map: or posting would offer to take them, and leaving would
 * say they're still up.
 */
function letGoOf(report: SheetReport, gone: readonly string[]): SheetReport {
  const { hazardIds } = report.sheet.scalars;
  const kept = hazardIds.filter((id) => !gone.includes(id));
  if (kept.length === hazardIds.length) return report;
  return {
    ...report,
    sheet: sheetReducer(report.sheet, { type: 'setScalar', key: 'hazardIds', value: kept }),
  };
}

export const SHEET_HAZARD_WORDS = {
  writing: 'Everyone can see these on the map now, ahead of your report.',
  editing:
    'Everyone can see these on the map now. Adding one or taking one back happens right away, not when you save.',
};

export function SheetHazardsView({
  hazards,
  editing,
  now,
  takeBack,
}: {
  hazards: readonly ReportHazard[];
  editing: boolean;
  now: number;
  /** The way to take one back, or why it stays up. */
  takeBack: (hazard: ReportHazard, inSheet: InSheet) => ReactNode;
}) {
  const container = useSheetContainer();
  if (hazards.length === 0) return null;
  return (
    <div data-slot="sheet-hazards" className="flex flex-col gap-(--space-1)">
      <SubLabel>{editing ? 'In this report' : 'On the map already'}</SubLabel>
      {/* On the page, not in a tip: who can see them isn't something to have to find out. */}
      <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">
        {editing ? SHEET_HAZARD_WORDS.editing : SHEET_HAZARD_WORDS.writing}
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {hazards.map((hazard) => {
          const line = reportHazardLine(hazard, now);
          return (
            <li
              key={line.id}
              className="flex items-center justify-between gap-(--space-3) border-0 border-line border-b border-dotted py-(--space-2) last:border-b-0"
            >
              <span className="flex min-w-0 flex-col gap-(--space-1)">
                <span className="font-medium text-fg text-row">{line.label}</span>
                <span className="text-assist text-fg2 [text-wrap:pretty]">{line.detail}</span>
              </span>
              {hazard.mayTakeBack ? takeBack(hazard, { label: line.label, container }) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
