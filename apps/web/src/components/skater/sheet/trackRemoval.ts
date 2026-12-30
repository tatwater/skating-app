import {
  type ChipField,
  type DraftPhoto,
  type FileTrack,
  type Mint,
  type PostSheet,
  type ReportSheetState,
  type SheetFieldKey,
  type SheetReport,
  updateReport,
  type Where,
  withoutTrackPlacement,
} from '@skating/core';
import { withSpot } from '@/lib/accidentSpot';
import { lakeIsTracks, unplaced } from './sheetModel';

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
    if (r.fileTrack === undefined) return r;
    const { activityId: _activity, trackBodyId: _body, fileTrack, ...rest } = r;
    const report = {
      ...rest,
      sheet: withoutTrackTimes(r.sheet, fileTrack),
      photos: r.photos.map(offTheTrack),
    };
    return tookItsLake(r) ? withoutLake(report, mint()) : report;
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

const LOCATED: ReadonlySet<SheetFieldKey> = new Set(['sightings', 'iceTypes', 'surfaceTags']);

/**
 * The Report with no lake, and nothing on it that was a place or an answer of the last one's. Its key
 * is new: a hazard drawn from it is on the last lake's map under the old one, and stays there.
 */
function withoutLake(report: SheetReport, idempotencyKey: string): SheetReport {
  const {
    bodyName: _name,
    coord: _coord,
    savedHazardRefs: _refs,
    sentPins: _pins,
    sentPinIds: _pinIds,
    ...rest
  } = withSpot(report, undefined);
  const { waterBodyId: _id, ...sheet } = report.sheet;
  const {
    point: _point,
    putInId: _putIn,
    parkingAreaId: _lot,
    accessNote: _note,
    sameAs: _same,
    ...scalars
  } = sheet.scalars;
  const fields = Object.fromEntries(
    Object.entries(sheet.fields).map(([key, field]) => [
      key,
      key === 'accessConditions'
        ? { ...field, chips: [], touched: false }
        : withoutPlaces(key as SheetFieldKey, field as ChipField<unknown>),
    ]),
  ) as unknown as ReportSheetState['fields'];
  const typed = Object.entries(sheet.typedThickness ?? {}).map(([key, { where: _, ...t }]) => [
    key,
    t,
  ]);
  return {
    ...rest,
    idempotencyKey,
    bundleCandidateIds: [],
    unbundledHazardIds: [],
    photos: unplaced(report.photos),
    sheet: {
      ...sheet,
      fields,
      scalars: { ...scalars, hazardIds: [], passedVerdicts: {} },
      ...(typed.length > 0 ? { typedThickness: Object.fromEntries(typed) } : {}),
    },
  };
}

/**
 * The field's answers without where they were, one chip to a type: *black ice*, said of two places, is
 * one answer once neither is a place here. Other skaters' suggestions were about the lake too.
 */
function withoutPlaces(key: SheetFieldKey, field: ChipField<unknown>): ChipField<unknown> {
  const seen = new Set<string>();
  const chips = field.chips.flatMap((chip) => {
    if (chip.tier === 'ghost' && chip.source === 'peer') return [];
    if (key !== 'thickness' && !LOCATED.has(key)) return [chip];
    const { where: _where, ...value } = chip.value as { type?: string; where?: Where };
    if (chip.tier !== 'ghost' && value.type !== undefined) {
      if (seen.has(value.type)) return [];
      seen.add(value.type);
    }
    return [{ ...chip, value }];
  });
  return { ...field, chips };
}
