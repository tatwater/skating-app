import { photosOnHazard, reportEndMs, sheetReducer, updateReport } from '@skating/core';
import { useRef, useState } from 'react';
import { sheetPhotoBlob } from '@/lib/sheetPhotos';
import { getSheet, updateSheet, useSheet } from '@/lib/sheetStore';
import { useHazardDraftStore } from '@/stores/hazardDraftStore';
import { HazardSheetFrame } from './HazardSheetFrame';
import { useSheetLayer } from './sheetLayers';
import type { StackedHazardSlotProps } from './sheetSlots';

/**
 * A hazard filed from inside a Report rides on it (`hazardIds`: "drawn from the sheet"). On one that's
 * already up it's done by then, so it's no change of theirs still to save, or to lose by leaving.
 */
export function carryHazard(reportId: string, hazardId: string): void {
  updateSheet((p) =>
    updateReport(
      p,
      reportId,
      (r) =>
        r.sheet.scalars.hazardIds.includes(hazardId)
          ? r
          : {
              ...r,
              hazardsChanged: true,
              sheet: sheetReducer(r.sheet, {
                type: 'setScalar',
                key: 'hazardIds',
                value: [...r.sheet.scalars.hazardIds, hazardId],
              }),
            },
      { quiet: p.mode.kind === 'edit' },
    ),
  );
}

/**
 * The sheet's photos that went up with a hazard stay on the Report, as the same photos: one row each, on
 * both. The hazard took its copy of the file the sheet holds, and that is how each is known here.
 */
export function carryPhotos(
  hazardId: string,
  photos: readonly { file: File; photoId: string }[],
): void {
  const sheet = getSheet();
  if (sheet === null) return;
  const rows = new Map<string, string>();
  for (const photo of [...sheet.reports.flatMap((r) => r.photos), ...(sheet.photos ?? [])]) {
    const file = sheetPhotoBlob(photo.fullUri);
    const filed = photos.find((p) => p.file === file);
    if (filed !== undefined) rows.set(photo.id, filed.photoId);
  }
  if (rows.size > 0) updateSheet((p) => photosOnHazard(p, hazardId, rows));
}

/**
 * *Confirm that one*, said while drawing in a report: the answer *Did you see any of these?* takes, so it
 * is shown there, can be changed there, and is dated by the report when it goes.
 */
export function answerStillThere(reportId: string, hazardId: string): void {
  updateSheet((p) =>
    updateReport(p, reportId, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, { type: 'answerPassed', hazardId, verdict: 'still_there' }),
    })),
  );
}

/**
 * The `stackedHazard` slot (5.10.1): Report a hazard stacked inside the report — its own sheet
 * frame, over the report's header, the report unchanged behind it. The opener already recorded
 * `hazard_flow_started`; the flow does not again. A hazard filed here is offered back to the
 * Report that opened it; a nearby one confirmed instead is the existing hazard's, and only the answer is
 * this Report's (`answerStillThere`).
 *
 * Back closes it as its own Close does: the hazard's draft is the store's, and stays for next time.
 */
export function StackedHazard({
  waterBodyId,
  reportId,
  container,
  onClose,
  seedPhotos,
}: StackedHazardSlotProps & {
  /** Photos the hazard starts with (a report photo's *This is a hazard…*). */
  seedPhotos?: readonly File[];
}) {
  // A hazard left half told keeps its photos: the one it is opened with again is already on it.
  const [seeds] = useState(() => {
    const { draft, photoFiles } = useHazardDraftStore.getState();
    return draft?.waterBodyId === waterBodyId
      ? seedPhotos?.filter((file) => !photoFiles.includes(file))
      : seedPhotos;
  });
  // What was seen that day was seen that day, however long after the report is written.
  const post = useSheet();
  const report = post?.reports.find((r) => r.id === reportId);
  const seenAt = report === undefined ? undefined : reportEndMs(report);
  // And if they change that day, the hazard goes with it: by the key the report will post under, or the
  // id of one that's up already.
  const drawnInReport = post?.mode.kind === 'edit' ? post.mode.reportId : report?.idempotencyKey;
  // Back shuts the sheet from outside the flow, which then can't know it was left: a Post still on its
  // way would come back saying the sheet is open.
  const goneBack = useRef(false);
  useSheetLayer(() => {
    goneBack.current = true;
    onClose();
  });
  return (
    <HazardSheetFrame
      waterBodyId={waterBodyId}
      {...(report?.bayId !== undefined ? { subAreaId: report.bayId } : {})}
      stacked
      container={container}
      onClose={onClose}
      onDone={(result, { open }) => {
        if (result.outcome === 'filed') {
          carryHazard(reportId, result.hazardId);
          if (result.photos !== undefined) carryPhotos(result.hazardId, result.photos);
        }
        // A Post that lands after the skater left has nothing of its own to close; closing here
        // would shut whatever hazard sheet the opener has shown since.
        if (open && !goneBack.current) onClose();
      }}
      {...(seeds !== undefined ? { seedPhotos: seeds } : {})}
      {...(seenAt !== undefined ? { seenAt } : {})}
      {...(drawnInReport !== undefined ? { drawnInReport } : {})}
      onStillThere={(hazardId) => answerStillThere(reportId, hazardId)}
    />
  );
}
