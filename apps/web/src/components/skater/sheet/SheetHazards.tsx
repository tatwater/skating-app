import { api } from '@skating/convex/api';
import { type SheetReport, sheetReducer } from '@skating/core';
import { useQuery } from 'convex/react';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { type ReportHazard, reportHazardLine } from '../panels/reportHazards';
import { TakeBackHazard } from '../panels/TakeBackHazard';
import { SubLabel } from './SheetPanel';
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
  setReport: (update: (report: SheetReport) => SheetReport) => void;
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
  return (
    <SheetHazardsView
      hazards={(editing ? filed : own) ?? []}
      editing={editing}
      now={Date.now()}
      // The report lets go of it too, or posting would offer to take a hazard that's gone.
      onTakenBack={(id) =>
        setReport((r) => ({
          ...r,
          sheet: sheetReducer(r.sheet, {
            type: 'setScalar',
            key: 'hazardIds',
            value: r.sheet.scalars.hazardIds.filter((each) => each !== id),
          }),
        }))
      }
    />
  );
}

export function SheetHazardsView({
  hazards,
  editing,
  now,
  onTakenBack,
}: {
  hazards: readonly ReportHazard[];
  editing: boolean;
  now: number;
  onTakenBack: (id: string) => void;
}) {
  const container = useSheetContainer();
  if (hazards.length === 0) return null;
  return (
    <div data-slot="sheet-hazards" className="flex flex-col gap-(--space-1)">
      <SubLabel tip="Hazards go on the map as soon as you post them, ahead of the report. Everyone can see these now.">
        {editing ? 'In this report' : 'On the map already'}
      </SubLabel>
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
              {hazard.mayTakeBack ? (
                <TakeBackHazard
                  hazardId={hazard.id}
                  inSheet={{ label: line.label, container }}
                  onTakenBack={() => onTakenBack(line.id)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
