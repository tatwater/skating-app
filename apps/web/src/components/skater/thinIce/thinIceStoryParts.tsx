/** What the thin-ice stories and tests share (nothing in the app imports it). Lakes are invented. */
import { emptySheet, type SheetAction, type SheetReport, sheetReducer } from '@skating/core';
import { useState } from 'react';

import { ConsoleModeProvider } from '../sheet/ConsoleMode';
import { HowWasIt, Note } from '../sheet/ReportPanels';
import { ThicknessPanel } from '../sheet/ThicknessPanel';
import type { SheetBody } from '../sheet/useSheetBody';

const NOW = Date.UTC(2027, 0, 16, 16, 52);

export const SHEET_BODY: SheetBody = {
  waterBodyId: 'wb1',
  name: 'Crystal Lake',
  polygon: null,
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

/** The sheet's *How was it?*, *Thickness* and *Anything else*, on the real reducer. */
export function ThinIceSheet({
  id,
  start = [],
  onReport,
}: {
  /** The Report's id: the nudges turned down are kept by it. */
  id: string;
  start?: readonly SheetAction[];
  onReport?: (report: SheetReport) => void;
}) {
  const [report, setReport] = useState<SheetReport>(() => ({
    id,
    idempotencyKey: `key-${id}`,
    sheet: start.reduce(sheetReducer, emptySheet(NOW, 'wb1')),
    photos: [],
    keptPhotoIds: [],
    bundleCandidateIds: [],
    unbundledHazardIds: [],
  }));
  onReport?.(report);
  const props = {
    report,
    body: SHEET_BODY,
    dispatch: (action: SheetAction) =>
      setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
    setReport: (update: (r: SheetReport) => SheetReport) => setReport(update),
    gaps: new Set<never>(),
    editing: false,
    timeZone: 'America/New_York',
  };
  return (
    <ConsoleModeProvider instrument={false}>
      <HowWasIt {...props} />
      <ThicknessPanel {...props} />
      <Note {...props} />
    </ConsoleModeProvider>
  );
}
