import {
  bundledIds,
  type ChipField,
  type DraftPhoto,
  type FieldValue,
  hazardAnswers,
  onlyPlaced,
  type PostSheet,
  placedUnsaid,
  type ReportSheetState,
  type SheetFieldKey,
  type SheetReport,
  seenMoment,
  seenOffIce,
  selectedChips,
  selectedValues,
  sheetAudience,
  sheetQuality,
  thicknessAnswerTyped,
  thicknessBoxesUnread,
  thicknessWaiting,
  unplacedByTheApp,
  type Where,
  withoutStart,
} from '@skating/core';
import { spotOf, withSpot } from '@/lib/accidentSpot';
import { authoredEndMs } from './endGuess';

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
    bayId: _bay,
    coord: _coord,
    savedHazardRefs: _refs,
    savedWithoutUnticks: _unticks,
    sentPins: _pins,
    sentPinIds: _pinIds,
    ...rest
  } = withSpot(report, undefined);
  const {
    waterBodyId: _id,
    lineFor: _for,
    spotLine: _spotLine,
    placeLine: _placeLine,
    typedThickness = {},
    ...sheet
  } = report.sheet;
  const {
    point: _point,
    putInId: _putIn,
    parkingAreaId: _lot,
    accessNote: _note,
    sameAs: _same,
    thicknessScope,
    ...scalars
  } = sheet.scalars;
  const keepsScope = thicknessScope !== undefined && placedReadings(sheet).length === 0;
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
  const typed = Object.entries(typedThickness).flatMap(([key, { where, ...t }]) =>
    // One that was only its place has nothing left to keep.
    where !== undefined && !thicknessBoxesUnread(t.mode, t, t.units) && !thicknessWaiting(t)
      ? []
      : [[key, t] as const],
  );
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
    // One that was only its place has nothing left to say.
    if (key === 'thickness' && onlyPlaced(chip.value as Reading)) return [];
    const { where: _where, ...value } = chip.value as { type?: string; where?: Where };
    if (chip.tier !== 'ghost' && value.type !== undefined) {
      if (seen.has(value.type)) return [];
      seen.add(value.type);
    }
    // What the whole of the last lake took the place of was on it too.
    const { setAside: _aside, ...said } = chip;
    return [{ ...said, value }];
  });
  return { ...field, chips };
}

type Reading = FieldValue<'thickness'>;

/** It says how thick, whoever's number it is. One of whether the ice held says nothing of that. */
const hasNumber = (r: Reading) =>
  r.valueCm !== undefined || r.minCm !== undefined || r.maxCm !== undefined;

/** The readings given for a spot, or a part of the lake, that they said. */
const placedReadings = (sheet: ReportSheetState): Reading[] =>
  selectedValues(sheet, 'thickness').filter((r) => r.where !== undefined && !onlyPlaced(r));

const list = new Intl.ListFormat('en-US');
/** The words whose thing is there. */
const only = (each: readonly (readonly [words: string, there: boolean])[]): string[] =>
  each.filter(([, there]) => there).map(([words]) => words);

/**
 * Each thing they've said that isn't about a place, in the sheet's order, as it's said back. Only what
 * they gave: a question nobody answered isn't named, nor one still standing on its default.
 */
export function answersGiven(report: SheetReport): string[] {
  // Nor what it was started with, from the lake before.
  const { sheet } = withoutStart(report);
  const { scalars } = sheet;
  const readings = selectedValues(sheet, 'thickness');
  const has = (...keys: SheetFieldKey[]) => keys.some((k) => selectedValues(sheet, k).length > 0);
  // How it was seen is still what the rest of it is told by.
  const [from] = selectedValues(report.sheet, 'observedFrom');
  return only([
    [
      'how it was',
      (has('quality') && sheetQuality(report.sheet) !== undefined) ||
        (has('suitability') && sheetAudience(report.sheet) !== undefined),
    ],
    ['how you saw it', selectedChips(sheet, 'observedFrom').length > 0],
    [from === 'on_ice' ? 'what you saw but didn’t skate' : 'what you saw', has('sightings')],
    [
      // Somebody who looked from shore wasn't out (`seenMoment`).
      seenOffIce(from) ? `when ${seenMoment(from)}` : 'when you were out',
      authoredEndMs(report) !== undefined ||
        scalars.skateStartTime !== undefined ||
        sheet.endDayMs !== undefined,
    ],
    ['the ice', has('iceTypes', 'surfaceTags')],
    [
      'the snow',
      has('snowCoverage', 'snowImpediment', 'snowDrifts') ||
        scalars.snowDepthCm !== undefined ||
        scalars.plowedPath !== undefined,
    ],
    [
      'how thick it was',
      readings.some(hasNumber) ||
        Object.values(sheet.typedThickness ?? {}).some(thicknessAnswerTyped),
    ],
    ['whether the ice held', readings.some((r) => r.supportable !== undefined)],
    ['your pole test', readings.some((r) => r.pokeCount !== undefined)],
    ['the weather you put right', scalars.conditions?.source === 'user'],
    ['what you said about someone going through', scalars.accident !== undefined],
    ['what you wrote about it', scalars.notes.trim() !== ''],
  ]);
}

/** What they said of places on its lake, each named as it's said back. */
function placeAnswers(report: SheetReport): string[] {
  const { sheet } = report;
  const { scalars } = sheet;
  const conditions = selectedValues(sheet, 'accessConditions').length > 0;
  const parts = [...LOCATED].some((key) =>
    selectedValues(sheet, key as 'sightings').some((v) => v.where !== undefined),
  );
  return only([
    ['where you got on', scalars.putInId !== undefined || scalars.point !== undefined],
    ['where you parked', scalars.parkingAreaId !== undefined],
    ['what you said about getting on', conditions || Boolean(scalars.accessNote || sheet.spotLine)],
    ['which part of the lake you saw things on', parts],
    ['the place of a spot you hadn’t finished', placedUnsaid(sheet) !== null],
    ['the spot where someone went through', spotOf(report) !== undefined],
    ['your answers about its hazards', Object.keys(hazardAnswers(sheet)).length > 0],
    ['where your photos are on its map', report.photos.some((p) => p.placeOnMap)],
  ]);
}

/** Hazards leave the Report and stay on their lake's map: said as leaving, never as gone. */
function hazardsLeave(report: SheetReport): string[] {
  const hazards = new Set([...report.sheet.scalars.hazardIds, ...bundledIds(report)]).size;
  if (hazards === 0) return [];
  return [
    hazards === 1
      ? 'The hazard you added there comes off this report, and stays on the map.'
      : `The ${hazards} hazards you added there come off this report, and stay on the map.`,
  ];
}

/**
 * Exactly what is about places on this Report's lake, and so goes with it, readings that keep their
 * number included; `null` when nothing is. Only what's there is named.
 */
export function placesThatGo(report: SheetReport): string | null {
  const goes = placeAnswers(report);
  const placed = placedReadings(report.sheet);
  const numbers = placed.filter(hasNumber).length;
  const others = placed.length - numbers;
  const words = [
    ...(goes.length > 0
      ? [`What was about ${report.bodyName ?? 'that lake'} goes: ${list.format(goes)}.`]
      : []),
    ...hazardsLeave(report),
    ...(numbers === 1
      ? ['The thickness you gave for a place there keeps its number and loses the place.']
      : numbers > 1
        ? [
            `The ${numbers} thicknesses you gave for places there keep their numbers and lose their places.`,
          ]
        : []),
    ...(others === 1
      ? ['What you said of the ice at one place there stays, without the place.']
      : others > 1
        ? [`What you said of the ice at ${others} places there stays, without the places.`]
        : []),
  ];
  return words.length > 0 ? words.join(' ') : null;
}

const wrote = (post: PostSheet) => post.title.trim() !== '' || post.body.trim() !== '';

/** Everything on this Report that comes along to another lake, as it's said back. */
const comesAlong = (post: PostSheet, report: SheetReport): string[] => [
  ...answersGiven(report),
  ...only([
    ['your GPS track', report.activityId !== undefined],
    ['your words', wrote(post)],
    ['your photos', [report.photos, report.keptPhotoIds, post.photos ?? []].flat().length > 0],
  ]),
];

/** Is there anything here for *Change lake* to ask about? A lake picked and nothing else is not. */
export const changeHasWords = (post: PostSheet, report: SheetReport): boolean =>
  comesAlong(post, report).length > 0 || placesThatGo(report) !== null;

/** What *Change lake* does to this Report, before it's done: what comes along, then what doesn't. */
export function lakeChangeWords(post: PostSheet, report: SheetReport): string {
  const comes = comesAlong(post, report);
  const goes = placesThatGo(report);
  const lake = report.bodyName ?? 'that lake';
  if (comes.length === 0) return goes ?? 'There’s nothing on this report yet, so nothing goes.';
  return `This comes with you: ${list.format(comes)}. ${goes ?? `Nothing you’ve said is about a place on ${lake}, so nothing goes.`}`;
}

/** What goes with a lake taken off a Post that has others, and what stays: only what there is of each. */
export function reportRemovalWords(post: PostSheet, report: SheetReport): string {
  const goes = [
    ...answersGiven(report),
    // Its photos go to the pool, off its map, which their own sentence says.
    ...placeAnswers({ ...report, photos: [] }),
  ];
  const words = [
    ...(goes.length > 0 ? [`Its answers go with it: ${list.format(goes)}.`] : []),
    ...hazardsLeave(report),
    ...(report.activityId !== undefined ? ['Its GPS track leaves this post too.'] : []),
    ...(report.photos.length > 0
      ? [
          'Its photos stay in this post: one taken during another lake’s visit moves there, and the rest wait for you to put them on a lake or leave them out before you post.',
        ]
      : []),
  ];
  const stays = wrote(post)
    ? 'Your words stay, and so does the rest of your post.'
    : 'The rest of your post stays.';
  return [
    ...(words.length > 0 ? words : ['You haven’t added anything for this lake yet.']),
    stays,
  ].join(' ');
}
