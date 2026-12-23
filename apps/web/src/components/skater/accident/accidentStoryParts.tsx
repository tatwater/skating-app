/** The report sheet's accident section on the real reducer, for the stories and the tests. */
import { type SheetAction, type SheetReport, sheetReducer } from '@skating/core';
import { useState } from 'react';
import { placeSpot, spotOf, withSpot } from '@/lib/accidentSpot';
import { AccidentPanel } from '../sheet/AccidentPanel';
import { ConsoleModeProvider } from '../sheet/ConsoleMode';
import { HowWasIt } from '../sheet/ReportPanels';
import type { AccidentSpotActions } from '../sheet/useAccidentSpot';
import { SPOT, ZONE } from './accidentFixtures';

/** *How was it?* and the section under it, holding their own Report; the spot lands where the fixtures say. */
export function AccidentSheetPart({
  start,
  needsWho = false,
  canPin = true,
  lead = false,
  onReport,
}: {
  start: SheetReport;
  needsWho?: boolean;
  canPin?: boolean;
  lead?: boolean;
  onReport?: (report: SheetReport) => void;
}) {
  // The accident's own door folds every section but its own; here *How was it?* is open over it.
  const [report, setReport] = useState(() => ({
    ...start,
    sheet: sheetReducer(start.sheet, {
      type: 'setCollapsed',
      section: 'howWasIt',
      collapsed: lead,
    }),
  }));
  onReport?.(report);
  const dispatch = (action: SheetAction) =>
    setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));
  const spot: AccidentSpotActions = {
    pickingFor: null,
    pick: () => setReport((r) => placeSpot(r, SPOT, () => `pin-${r.id}`)),
    place: () => {},
    pinning: false,
    checking: false,
    pinNow: async () =>
      setReport((r) => {
        const placed = spotOf(r);
        return placed === undefined ? r : withSpot(r, { ...placed, hazardId: 'h-accident' });
      }),
  };
  return (
    <ConsoleModeProvider instrument={false}>
      <HowWasIt
        report={report}
        body={null}
        dispatch={dispatch}
        setReport={setReport}
        gaps={new Set<never>()}
        editing={false}
        timeZone={ZONE}
      />
      <AccidentPanel
        report={report}
        setReport={setReport}
        dispatch={dispatch}
        timeZone={ZONE}
        spot={spot}
        needsWho={needsWho}
        lead={lead}
        canPin={canPin}
      />
    </ConsoleModeProvider>
  );
}
