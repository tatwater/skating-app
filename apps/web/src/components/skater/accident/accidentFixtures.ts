/**
 * What the accident stories and tests share (nothing in the app imports it). Every person, lake and
 * accident here is invented.
 */
import {
  type Accident,
  type AccidentInput,
  emptySheet,
  type FeedCardData,
  type SheetReport,
} from '@skating/core';

import { withSpot } from '@/lib/accidentSpot';
import { addAccident } from '@/lib/sheetDoors';
import type { HazardPanelData } from '../panels/HazardPanelView';
import { BOARD_NOW, CARD_PAT, HAZARD_THIN, REPORT_PAT } from '../panels/panelFixtures';
import type { ReportPanelData } from '../panels/ReportPanelView';
import type { SheetBody } from '../sheet/useSheetBody';
import { accidentStory } from './accidentStoryModel';

export const ZONE = 'America/New_York';
const HOUR = 3_600_000;
/**
 * Off the ice at 2 PM at the lake, the day before the boards' noon. An exact instant, since the boards'
 * noon is the machine's own and the clock somebody types is the lake's.
 */
export const OFF_ICE = Date.UTC(2027, 0, 15, 19);
/** In the water about an hour before that. */
export const WENT_IN = OFF_ICE - HOUR;

export const SPOT = { lat: 43.65, lng: -72.32 };

export const POND: SheetBody = {
  waterBodyId: 'wb-example',
  name: 'Example Pond',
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
  timeZone: ZONE,
};

/** Everything answered, everybody fine. */
export const ACCIDENT: Accident = {
  who: ['companion'],
  at: WENT_IN,
  outcome: 'okay',
  whyWeak: ['snow_cover', 'current'],
  whyNote: 'The snow made the whole bay look the same. The brook comes in right there.',
  gotOut: ['self', 'group'],
  gotOutNote: 'Ice claws got them half out, then we threw a rope from about 20 feet back.',
};

/** What they had with them, and where it was. */
export const ACCIDENT_GEAR = ['ice_claws', 'throw_rope'] as const;
export const ACCIDENT_SPOT = { hazardId: 'h-accident', place: 'Off the landing, by Example Brook' };

export const RESCUE = {
  text: 'Example Fire Department came out and warmed everyone up. Thank you.',
  updatedAt: BOARD_NOW - 3 * HOUR,
};

/** A Report on the sheet with the section on, as *Add* leaves it. */
export function accidentReport(
  id: string,
  accident: AccidentInput = { who: [] },
  spot?: { hazardId?: string },
): SheetReport {
  const sheet = addAccident(emptySheet(BOARD_NOW, POND.waterBodyId));
  const report: SheetReport = {
    id,
    idempotencyKey: `key-${id}`,
    bodyName: POND.name,
    sheet: { ...sheet, scalars: { ...sheet.scalars, accident } },
    photos: [],
    keptPhotoIds: [],
    bundleCandidateIds: [],
    unbundledHazardIds: [],
  };
  return spot === undefined ? report : withSpot(report, { coord: SPOT, key: `pin-${id}`, ...spot });
}

export const CARD_ACCIDENT: FeedCardData = {
  ...CARD_PAT,
  reportId: 'r-accident',
  waterBodyId: 'wb-example',
  bodyName: 'Example Pond',
  subAreaName: undefined,
  skateEndTime: OFF_ICE,
  skateStartTime: OFF_ICE - 2 * HOUR,
  skateQuality: undefined,
  suitability: 'dont_go',
  thinIce: { underTwo: true, throughout: true, found: '1.5″' },
  wentThrough: true,
  author: { displayName: 'Pat Example', username: 'pexample' },
} as FeedCardData;

export const REPORT_ACCIDENT: ReportPanelData = {
  ...REPORT_PAT,
  reportId: 'r-accident',
  title: 'Example Pond',
  when: 'Yesterday · off the ice 2:00 PM · on the ice 2h',
  author: { displayName: 'Pat Example', username: 'pexample' },
  claims: {
    accidentLabel: 'Went through the ice',
    suitabilityLabel: 'Don’t go',
    isDontGo: true,
    qualityLabel: null,
    vantageLabel: null,
    sightingLabels: [],
  },
  accident: accidentStory(ACCIDENT, {
    skateEndTime: OFF_ICE,
    authorName: 'Pat Example',
    timeZone: ZONE,
    now: BOARD_NOW,
    gear: ACCIDENT_GEAR,
    spot: ACCIDENT_SPOT,
  }),
  // Everything else is the report it always was: its words, readings, weather and photos (REPORT_PAT).
  postBody:
    'Black ice from the landing to the islands, a skim of new snow past them. Drilled 5″ off the beach and 4″ near the islands.',
  conditions: REPORT_PAT.conditions.map((row) =>
    row.label === 'Put in at' ? { ...row, value: 'Example Pond landing' } : row,
  ),
  access: null,
  siblings: [],
} as ReportPanelData;

export const HAZARD_ACCIDENT: HazardPanelData = {
  ...HAZARD_THIN,
  hazardId: 'h-accident',
  bodyName: 'Example Pond',
  subAreaName: undefined,
  freshnessLabel: 'Recently seen',
  fresh: true,
  badges: [],
  reporter: { displayName: 'Pat Example', username: 'pexample' },
  byline: 'Reported yesterday by Pat Example · nobody else has confirmed it yet',
  notes: [],
  description: undefined,
  accident: {
    line: 'Someone went through the ice here on Fri, Jan 15.',
    reportId: 'r-accident',
  },
} as HazardPanelData;
