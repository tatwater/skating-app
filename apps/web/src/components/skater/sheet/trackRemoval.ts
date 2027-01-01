import {
  type DraftPhoto,
  type FileTrack,
  type Mint,
  type PostSheet,
  type ReportSheetState,
  type SheetReport,
  type StartedWith,
  sheetStartedWith,
  updateReport,
  withoutTrackPlacement,
} from '@skating/core';
import { withoutLake } from './offItsLake';
import { lakeIsTracks } from './sheetModel';

/**
 * **Taking a file's track off its Report** (*Remove track*): the wrong file on a Post's only Report
 * used to mean starting over. The activity goes, with its line and the times and photo places it gave;
 * every answer the author made stays.
 *
 * The lake is the track's or theirs. One they picked before the file stays, and can be changed again.
 * One the track brought goes with it, back to *Which lake?*, and so does what was said of a place on
 * it: left on the Report, a sector or a put-in of the wrong lake would post on the right one.
 *
 * Only a file's (`fileTrack`). A watch's or a phone's activity is the skate itself.
 */
export function withoutTrack(post: PostSheet, reportId: string, mint: Mint): PostSheet {
  return updateReport(post, reportId, (r) => {
    const report = reportWithoutTrack(r);
    return report !== r && tookItsLake(r) ? withoutLake(report, mint()) : report;
  });
}

/** The Report with a file's track off it, and still on its lake. */
export function reportWithoutTrack(r: SheetReport): SheetReport {
  if (r.fileTrack === undefined) return r;
  const { activityId: _activity, trackBodyId: _body, fileTrack, ...rest } = r;
  return {
    ...rest,
    sheet: startedAgain(withoutTrackTimes(r.sheet, fileTrack), r.startedWith),
    photos: r.photos.map(offTheTrack),
  };
}

/** With what it was started with back on it (`reportForTrack` took that off), where nothing's been said since. */
function startedAgain(sheet: ReportSheetState, start: StartedWith | undefined): ReportSheetState {
  const { observedFrom, endTime } = sheet.fields;
  const unseen = !observedFrom.touched && observedFrom.chips.length === 0;
  const undated = endTime.chips.length === 0 && sheet.endDayMs === undefined;
  return sheetStartedWith(sheet, {
    ...(unseen && start?.observedFrom !== undefined ? { observedFrom: start.observedFrom } : {}),
    ...(undated && start?.endDayMs !== undefined ? { endDayMs: start.endDayMs } : {}),
  });
}

/** Does the Report's lake go with its track? */
export function tookItsLake(report: SheetReport): boolean {
  return report.fileTrack?.lake === true && lakeIsTracks(report);
}

const offTheTrack = (p: DraftPhoto): DraftPhoto =>
  p.placement === 'track' ? withoutTrackPlacement(p) : p;

/** The end the track set, and the start with it unless the author has moved that. */
function withoutTrackTimes(
  sheet: ReportSheetState,
  { startMs, dayMs }: FileTrack,
): ReportSheetState {
  const { endTime } = sheet.fields;
  const chips = endTime.chips.filter((c) => c.key !== 'gps');
  const { skateStartTime, ...scalars } = sheet.scalars;
  const { skateStartTime: _touched, ...touchedScalars } = sheet.touchedScalars;
  return {
    ...sheet,
    // Untouched again: nobody has said when, so a phone may guess and the question asks.
    ...(chips.length < endTime.chips.length
      ? {
          fields: { ...sheet.fields, endTime: { ...endTime, chips, touched: false } },
          ...(dayMs !== undefined ? { endDayMs: dayMs } : {}),
        }
      : {}),
    ...(startMs !== undefined && skateStartTime === startMs ? { scalars, touchedScalars } : {}),
  };
}
