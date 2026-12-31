import { api } from '@skating/convex/api';
import { type HazardTold, hazardTypeLabel, type SheetReport, sheetReducer } from '@skating/core';
import { useQuery } from 'convex/react';
import { type ReactNode, useEffect, useMemo } from 'react';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { useUnits } from '@/lib/units';
import { useHeldRead } from '@/lib/useHeldRead';
import {
  onTheMap,
  type ReportHazard,
  type ReportHazardLine,
  reportHazardLines,
} from '../panels/reportHazards';
import { type InSheet, TakeBackHazard } from '../panels/TakeBackHazard';
import { useConsoleMode } from './ConsoleMode';
import { MapButton } from './MapButton';
import { SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { useSheetContainer } from './sheetSlots';
import { tellSheetHazards } from './tellSheetHazards';
import type { SheetBody } from './useSheetBody';

/**
 * The hazards this report has put on the map, and whether that's known yet: they're listed over the rows that
 * answer in one press, so those wait for them. Kept while one more is asked about with them.
 */
export function useReportHazards(report: SheetReport, editing: boolean) {
  const mode = useSheet()?.mode;
  const drawn = report.sheet.scalars.hazardIds;
  const filing = editing && mode?.kind === 'edit';
  const filed = useQuery(
    api.hazards.listForReport,
    useSignedInArgs(filing ? { reportId: mode.reportId } : 'skip'),
  );
  const none = editing || drawn.length === 0;
  const own = useHeldRead(
    useQuery(api.hazards.listOwn, none ? 'skip' : { hazardIds: drawn }),
    none,
  );
  return {
    hazards: (editing ? filed : own?.hazards) ?? [],
    takenBack: own?.takenBack,
    loading: editing ? filing && filed === undefined : !none && own === undefined,
  };
}

/**
 * The hazards this report has put on the map: each went up when it was posted from the form, so each is
 * listed here with the way to take it back, before the report is posted and while it's being edited.
 */
export function SheetHazards({
  own: { hazards, takenBack },
  body,
  editing,
  setReport,
}: {
  own: ReturnType<typeof useReportHazards>;
  body: SheetBody | null;
  editing: boolean;
  setReport: SectionProps['setReport'];
}) {
  const { look } = useConsoleMode();
  const units = useUnits();
  const lake = useMemo(() => tellSheetHazards(body, units), [body, units]);
  // One taken back from its own page, or another device: the draft let go of nothing then.
  useEffect(() => {
    if (takenBack !== undefined && takenBack.length > 0)
      setReport((r) => letGoOf(r, takenBack), { quiet: true });
  }, [takenBack, setReport]);
  return (
    <SheetHazardsView
      hazards={hazards}
      editing={editing}
      now={Date.now()}
      place={body}
      lake={lake}
      onLook={({ id, type }) => look(id, hazardTypeLabel(type))}
      takeBack={({ id, type }, which, inSheet) => (
        <TakeBackHazard
          hazardId={id}
          type={type}
          which={which}
          inSheet={inSheet}
          // Done, and so nothing an edit has left to save.
          onTakenBack={() =>
            setReport((r) => ({ ...letGoOf(r, [id]), hazardsChanged: true }), { quiet: editing })
          }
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
  place,
  lake,
  onLook,
  takeBack,
}: {
  hazards: readonly ReportHazard[];
  editing: boolean;
  now: number;
  /** The lake's named places, for one that isn't by any of them. */
  place?: Pick<SheetBody, 'landmarks' | 'frame'> | null;
  /** What each is called among all of the lake's, as the rest of the sheet calls it. */
  lake?: ReadonlyMap<string, HazardTold>;
  /** Show which one it is, on the map. */
  onLook: (hazard: ReportHazard) => void;
  /** The way to take one back, or why it stays up. */
  takeBack: (hazard: ReportHazard, which: ReportHazardLine, inSheet: InSheet) => ReactNode;
}) {
  const container = useSheetContainer();
  const units = useUnits();
  if (hazards.length === 0) return null;
  const lines = reportHazardLines(hazards, now, {
    own: true,
    place: place ?? undefined,
    units,
    ...(lake !== undefined ? { lake } : {}),
  });
  return (
    <div data-slot="sheet-hazards" className="flex flex-col gap-(--space-1)">
      <SubLabel>{editing ? 'In this report' : 'On the map already'}</SubLabel>
      {/* On the page, not in a tip: who can see them isn't something to have to find out. */}
      <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">
        {editing ? SHEET_HAZARD_WORDS.editing : SHEET_HAZARD_WORDS.writing}
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {hazards.map((hazard, i) => {
          const line = lines[i] as ReportHazardLine;
          return (
            <li
              key={line.id}
              data-hazard={line.id}
              className="flex flex-col gap-(--space-2) border-0 border-line border-b border-dotted py-(--space-2) last:border-b-0"
            >
              <span className="flex min-w-0 flex-col gap-(--space-1)">
                <span className="font-medium text-fg text-row">{line.label}</span>
                <span className="text-assist text-fg2 [text-wrap:pretty]">{line.detail}</span>
                {line.moved !== undefined ? (
                  <span className="text-assist text-fg2 [text-wrap:pretty]">{line.moved}</span>
                ) : null}
              </span>
              <span className="flex flex-wrap items-center gap-(--space-2) empty:hidden">
                {onTheMap(hazard, now) ? (
                  <MapButton
                    size="xs"
                    className="shrink-0 self-auto"
                    data-attr="sheet-hazard-on-map"
                    aria-label={`See on map: ${line.called}`}
                    onClick={() => onLook(hazard)}
                  >
                    See on map
                  </MapButton>
                ) : null}
                {hazard.mayTakeBack ? takeBack(hazard, line, { container }) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
