import {
  type ChipField,
  type DraftPhoto,
  hazardAnswers,
  type ReportSheetState,
  type SheetFieldKey,
  type SheetReport,
  selectedValues,
  unplacedByTheApp,
  type Where,
} from '@skating/core';
import { spotOf, withSpot } from '@/lib/accidentSpot';

/**
 * **A Report off its lake** (D540): what stays with the author when the lake was the wrong one, what
 * goes, and the words for both. *Change lake* and *Remove track* share the one rule.
 */

const LOCATED: ReadonlySet<SheetFieldKey> = new Set(['sightings', 'iceTypes', 'surfaceTags']);

/**
 * A Report's photos with no placement: a pin is only ever vouched for by the lake it was made on
 * (D42), so when the lake goes or changes the pins go with it and the author places again. Each is
 * marked as the app's doing (`unplacedByTheApp`), so a return to the lake it was on can place it
 * again; one the author had taken off stays off.
 */
export function unplaced(photos: readonly DraftPhoto[]): DraftPhoto[] {
  return photos.map(unplacedByTheApp);
}

/**
 * The Report with no lake, and nothing on it that was a place or an answer of the last one's. Its key
 * is new: a hazard drawn from it is on the last lake's map under the old one, and stays there.
 *
 * What was said of the day stays: when, how it was, the ice, the weather they gave, the photos. A
 * reading taken at a spot keeps its figure without the spot, and then nothing says it was *everywhere
 * they tested*, which was said of the last lake.
 */
export function withoutLake(report: SheetReport, idempotencyKey: string): SheetReport {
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
    thicknessScope,
    ...scalars
  } = sheet.scalars;
  const keepsScope = thicknessScope !== undefined && placedReadings(sheet) === 0;
  const {
    point: _p,
    putInId: _i,
    parkingAreaId: _l,
    accessNote: _a,
    hazardIds: _h,
    thicknessScope: scopeTouched,
    ...touchedScalars
  } = sheet.touchedScalars;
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
      scalars: {
        ...scalars,
        ...(keepsScope ? { thicknessScope } : {}),
        hazardIds: [],
        passedVerdicts: {},
      },
      touchedScalars: {
        ...touchedScalars,
        ...(keepsScope && scopeTouched ? { thicknessScope: scopeTouched } : {}),
      },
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

/** How many of the readings were taken at a spot, or a part of the lake, they said. */
function placedReadings(sheet: ReportSheetState): number {
  return selectedValues(sheet, 'thickness').filter((r) => r.where !== undefined).length;
}

const list = new Intl.ListFormat('en-US');

/**
 * Exactly what is about places on this Report's lake, and so goes with it, readings that keep their
 * number included; `null` when nothing is. Only what's there is named.
 */
export function placesThatGo(report: SheetReport): string | null {
  const { sheet } = report;
  const { scalars } = sheet;
  const conditions = selectedValues(sheet, 'accessConditions').length > 0;
  const parts = [...LOCATED].some((key) =>
    selectedValues(sheet, key as 'sightings').some((v) => v.where !== undefined),
  );
  const goes = [
    ...(scalars.putInId !== undefined || scalars.point !== undefined ? ['where you got on'] : []),
    ...(scalars.parkingAreaId !== undefined ? ['where you parked'] : []),
    ...(conditions || scalars.accessNote ? ['what you said about getting on'] : []),
    ...(parts ? ['which part of the lake you saw things on'] : []),
    ...(spotOf(report) !== undefined ? ['the spot where someone went through'] : []),
    ...(scalars.hazardIds.length > 0 || Object.keys(hazardAnswers(sheet)).length > 0
      ? ['your answers about its hazards']
      : []),
    ...(report.photos.some((p) => p.placeOnMap) ? ['where your photos are on its map'] : []),
  ];
  const readings = placedReadings(sheet);
  const words = [
    ...(goes.length > 0
      ? [`What was about ${report.bodyName ?? 'that lake'} goes: ${list.format(goes)}.`]
      : []),
    ...(readings === 1
      ? ['The thickness you measured at a spot there keeps its number and loses the spot.']
      : readings > 1
        ? [
            `The ${readings} thicknesses you measured at spots there keep their numbers and lose their spots.`,
          ]
        : []),
  ];
  return words.length > 0 ? words.join(' ') : null;
}

/** What *Change lake* does to this Report, before it's done: what comes along, then what doesn't. */
export function lakeChangeWords(report: SheetReport): string {
  const nothing = `Nothing you’ve said is about a place on ${report.bodyName ?? 'that lake'}, so nothing goes.`;
  return `Your answers come with you: when you were out, how it was, the ice, your words, and your photos. ${placesThatGo(report) ?? nothing}`;
}
