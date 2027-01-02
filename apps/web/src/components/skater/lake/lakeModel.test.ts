import {
  HAZARD_TYPES,
  type HazardFreshness,
  NO_KNOWN_HAZARDS,
  NO_KNOWN_HAZARDS_IN_BAY,
  UNREPORTED_HAZARDS_POSSIBLE,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOARD_NOON, BOARD_NOW_NH } from '@/test/boardNow';
import { hazardSentence } from '../panels/panelTime';
import {
  areaFact,
  axisLine,
  depthFact,
  elevationFact,
  hazardListCopy,
  hazardRowModel,
  inViewSubLine,
  inViewTrailing,
  lakeFacts,
  lakeKicker,
  lakesCountLine,
  openBountiesLine,
  reportDay,
  reportWhen,
  shapeRows,
  tellRowsApart,
} from './lakeModel';

const FT = 0.3048;
const ACRE = 4046.8564224;
const TZ = 'America/New_York';
// Saturday 16 January 2027, 11:52 AM in Enfield — the boards' "today".
const NOW = BOARD_NOW_NH;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('the header facts', () => {
  it('reads depth as the pair, units with the values (Review 3)', () => {
    expect(
      depthFact({
        meanDepthM: 31 * FT,
        maxDepthM: 79 * FT,
        meanDepthSource: 'state_agency',
        maxDepthSource: 'state_agency',
      } as never),
    ).toEqual({ kicker: 'Depth avg / max', value: '31 / 79', unit: 'ft' });
  });

  it('says the half on file, and marks a modeled figure with ~', () => {
    expect(depthFact({ maxDepthM: 11 * FT, maxDepthSource: 'state_agency' } as never)).toEqual({
      kicker: 'Depth max',
      value: '11',
      unit: 'ft',
    });
    expect(depthFact({ meanDepthM: 20 * FT, meanDepthSource: 'globathy' } as never)?.value).toBe(
      '~20',
    );
    expect(depthFact({ meanDepthM: 20 * FT, meanDepthSource: 'globathy' } as never)?.kicker).toBe(
      'Depth avg',
    );
  });

  it('has no depth fact at all when nothing usable is on file', () => {
    expect(depthFact({})).toBeNull();
    expect(depthFact({ maxDepthM: 0, maxDepthSource: 'state_agency' } as never)).toBeNull();
    // A figure without a source isn't shown: an unattributed depth is a claim nobody made.
    expect(depthFact({ maxDepthM: 10 })).toBeNull();
  });

  it('reads area in whole acres and elevation in feet', () => {
    expect(areaFact(1143 * ACRE)).toEqual({ kicker: 'Area', value: '1,143', unit: 'ac' });
    expect(areaFact(0.2 * ACRE)?.value).toBe('1');
    expect(areaFact(undefined)).toBeNull();
    expect(elevationFact(748 * FT)).toEqual({ kicker: 'Elevation', value: '748', unit: 'ft' });
    expect(elevationFact(undefined)).toBeNull();
    expect(elevationFact(Number.NaN)).toBeNull();
  });

  it('reads them all in metric for somebody who does', () => {
    const lake = {
      surfaceAreaSqM: 1143 * ACRE,
      meanDepthM: 31 * FT,
      maxDepthM: 79 * FT,
      meanDepthSource: 'state_agency',
      maxDepthSource: 'state_agency',
      elevationM: 748 * FT,
    } as never;
    expect(lakeFacts(lake, 'metric').map((f) => `${f.value} ${f.unit}`)).toEqual([
      '463 ha',
      '9.4 / 24 m',
      '228 m',
    ]);
  });

  it('orders the row area, depth, elevation, skipping what is missing', () => {
    expect(
      lakeFacts({ surfaceAreaSqM: 47 * ACRE, elevationM: 300 * FT }).map((f) => f.kicker),
    ).toEqual(['Area', 'Elevation']);
  });

  it('names the kind and the states over the name', () => {
    expect(lakeKicker('reservoir', ['NH'])).toBe('Reservoir · NH');
    expect(lakeKicker('bay', ['NH', 'VT'])).toBe('Bay · NH, VT');
    expect(lakeKicker('lakePond', undefined)).toMatch(/^[A-Z]/);
  });
});

describe('the In view list', () => {
  it('says what, how big, how deep', () => {
    expect(
      inViewSubLine({ type: 'lakePond', surfaceAreaSqM: 9 * ACRE, maxDepthM: 16 * FT }),
    ).toMatch(/ · 9 acres · 16 ft max$/);
    expect(inViewSubLine({ type: 'lakePond', surfaceAreaSqM: 0.4 * ACRE })).toMatch(/ · 1 acre$/);
    expect(inViewSubLine({ type: 'reservoir' })).toBe('Reservoir');
  });

  it('counts the latest day’s reports over its day', () => {
    expect(
      inViewTrailing([NOW - HOUR, NOW - 2 * HOUR, NOW - 3 * DAY], {
        now: NOW,
        inactive: false,
        timeZone: TZ,
      }),
    ).toEqual({
      kind: 'reports',
      count: '2 reports',
      when: 'Today',
    });
    expect(inViewTrailing([NOW - 4 * DAY], { now: NOW, inactive: false, timeZone: TZ })).toEqual({
      kind: 'reports',
      count: '1 report',
      when: 'Tuesday',
    });
  });

  it('never reads silence as anything but silence', () => {
    expect(inViewTrailing([], { now: NOW, inactive: false })).toEqual({
      kind: 'note',
      text: 'No recent reports',
    });
    expect(inViewTrailing([NOW], { now: NOW, inactive: true })).toEqual({
      kind: 'note',
      text: 'Inactive',
    });
  });

  it('says nothing about reports it doesn’t know yet: unknown is never "none" (B07-2)', () => {
    expect(inViewTrailing(undefined, { now: NOW, inactive: false })).toEqual({ kind: 'none' });
    expect(inViewTrailing(undefined, { now: NOW, inactive: true })).toEqual({
      kind: 'note',
      text: 'Inactive',
    });
  });

  it('counts bounties as bounties and lakes as lakes', () => {
    expect(openBountiesLine(1)).toBe('1 open bounty');
    expect(openBountiesLine(3)).toBe('3 open bounties');
    expect(lakesCountLine(1)).toBe('1 lake');
    expect(lakesCountLine(1200)).toBe('1,200 lakes');
  });
});

describe('the hazard list copy rule (D237)', () => {
  it('hazard list copy: populated → tooltip only, empty → full sentence', () => {
    fc.assert(
      fc.property(fc.nat(10_000), fc.boolean(), (hazards, bay) => {
        const copy = hazardListCopy({ hazards, features: 0, wentThrough: false }, bay);
        // Exactly one of the two is ever shown: never silent, never said twice.
        expect((copy.tooltip === null) !== (copy.empty === null)).toBe(true);
        if (hazards > 0) {
          expect(copy).toEqual({ tooltip: UNREPORTED_HAZARDS_POSSIBLE, empty: null });
        } else {
          expect(copy).toEqual({
            tooltip: null,
            empty: bay ? NO_KNOWN_HAZARDS_IN_BAY : NO_KNOWN_HAZARDS,
          });
        }
      }),
    );
  });

  it('uses the shared strings, word for word', () => {
    expect(hazardListCopy({ hazards: 1, features: 0, wentThrough: false }).tooltip).toBe(
      "It's possible there are unreported hazards on this ice.",
    );
    expect(hazardListCopy({ hazards: 0, features: 0, wentThrough: false }).empty).toMatch(
      /^No known hazards\. That does not mean the ice is safe/,
    );
  });

  it('never says none is known under the notice that someone went through, and points up to it', () => {
    const gone = { hazards: 0, features: 0, wentThrough: true };
    expect(hazardListCopy(gone)).toEqual({
      tooltip: null,
      empty: 'No hazards are marked on this lake now, but someone went through the ice. See above.',
    });
    expect(hazardListCopy(gone, true).empty).toBe(
      'No hazards are marked in this bay now, but someone went through the ice on this lake. See above.',
    );
    // Something marked is a list, whatever happened.
    for (const marked of [
      { ...gone, hazards: 1 },
      { ...gone, features: 1 },
    ])
      expect(hazardListCopy(marked)).toEqual({ tooltip: UNREPORTED_HAZARDS_POSSIBLE, empty: null });
  });
});

describe('a hazard row', () => {
  // Its days are the reader's own.
  const NOW = BOARD_NOON;
  const base = {
    _id: 'h1',
    type: 'open_water' as const,
    freshness: 'fresh' as HazardFreshness,
    provisional: false,
    firstReportedAt: NOW - 2 * DAY,
    createdAt: NOW - 2 * DAY,
    lastConfirmedAt: NOW - 2 * DAY,
    confirmCount: 2,
  };

  it('says where, when and who confirmed it', () => {
    const lead = (_id: string, lat: number, radiusMeters: number) => ({
      ...base,
      _id,
      bbox: { minLat: lat, maxLat: lat, minLng: -72, maxLng: -72 },
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [-72, lat] },
      radiusMeters,
    });
    // Two of a kind by one bridge: which is which, and how big each was drawn.
    const two = [lead('n', 43.6002, 6), lead('s', 43.6, 30)];
    const told = tellRowsApart(two, {
      landmarks: [{ name: 'Shaker Bridge', point: { lat: 43.6, lng: -72 } }],
    });
    expect(two.map((h) => hazardRowModel(h, NOW, told.get(h._id)).line)).toEqual([
      expect.stringMatching(/^By Shaker Bridge, the north one · .* · A spot about 40 ft across$/),
      expect.stringMatching(/^By Shaker Bridge, the south one · .* · A spot about 195 ft across$/),
    ]);
    const row = hazardRowModel({ ...base, subAreaName: 'Mascoma North' }, NOW);
    expect(row.title).toBe('Open water / lead');
    expect(row.line).toBe('Mascoma North · Reported Thursday · confirmed by 2 skaters');
    expect(row.caveat).toBeNull();
    expect(row.older).toBe(false);
  });

  it('one posted on a later day than it was seen says when it was seen', () => {
    expect(hazardRowModel({ ...base, createdAt: NOW }, NOW).line).toBe(
      'Seen Thursday, posted today · confirmed by 2 skaters',
    );
  });

  it('marks crossings, healing, disputes and unconfirmed pins', () => {
    expect(
      hazardRowModel(
        { ...base, type: 'ridge_crossing', healingState: 'disputed', provisional: true },
        NOW,
      ).tags,
    ).toEqual(['Crossing', 'Disputed', 'Unconfirmed']);
    expect(hazardRowModel({ ...base, healingState: 'healing_unsafe' }, NOW).tags).toEqual([
      'Healing',
    ]);
    // The same stored answer about a crossing says it's gotten worse.
    expect(
      hazardRowModel({ ...base, type: 'ridge_crossing', healingState: 'healing_unsafe' }, NOW).tags,
    ).toEqual(['Crossing', 'Dicey']);
  });

  it('counts who marked it and who confirmed it apart, as the hazard’s page does', () => {
    const pooled = { ...base, confirmCount: 0, clusterReporterCount: 2, clusterConfirmCount: 1 };
    // The other person drew their own: they marked it, and never said they'd seen this one.
    expect(hazardRowModel(pooled, NOW).line).toBe('Reported Thursday · marked by 2 skaters');
    expect(hazardRowModel({ ...pooled, clusterConfirmCount: 5 }, NOW).line).toBe(
      'Reported Thursday · marked by 2 skaters · confirmed by 4 skaters',
    );
    expect(hazardRowModel({ ...base, confirmCount: 0 }, NOW).line).toBe(
      'Reported Thursday · nobody else has confirmed it yet',
    );
  });

  it('counts days by the calendar, as its page does: Monday evening isn’t yesterday on Wednesday', () => {
    const at = new Date(2027, 0, 13, 1, 0).getTime();
    const seen = new Date(2027, 0, 11, 15, 0).getTime();
    const h = { ...base, confirmCount: 0, firstReportedAt: seen, createdAt: seen };
    expect(hazardRowModel({ ...h, lastConfirmedAt: seen }, at).line).toBe(
      'Reported Monday · nobody else has confirmed it yet',
    );
    expect(hazardRowModel({ ...h, lastConfirmedAt: at }, at).line).toMatch(
      /^Reported Monday · last seen today/,
    );
  });

  it('says when it was last seen, once that’s a later day than it was first', () => {
    const again = { ...base, confirmCount: 0, lastConfirmedAt: NOW - 3 * HOUR };
    expect(hazardRowModel(again, NOW).line).toBe(
      'Reported Thursday · last seen today · nobody else has confirmed it yet',
    );
    // Theirs again, and said so: or it would read as somebody else having looked.
    const theirs = { ...again, seenAgainByReporter: true };
    expect(hazardRowModel({ ...theirs, subAreaName: 'North Cove' }, NOW).line).toBe(
      'North Cove · Reported Thursday · last seen today by the same skater · nobody else has confirmed it yet',
    );
    // The page's own, to the letter, but for the name only it has.
    expect(hazardRowModel(theirs, NOW).line).toBe(hazardSentence(theirs, NOW));
    expect(hazardSentence(theirs, NOW, { reporter: 'Sam K.' })).toBe(
      'Reported Thursday by Sam K. · last seen today by the same skater · nobody else has confirmed it yet',
    );
    expect(
      hazardRowModel({ ...base, confirmCount: 0, clusterLastConfirmedAt: NOW - DAY }, NOW).line,
    ).toBe('Reported Thursday · last seen yesterday · nobody else has confirmed it yet');
  });

  it('never says nobody else has confirmed one that somebody else has seen', () => {
    const line = (over: object) => hazardRowModel({ ...base, confirmCount: 0, ...over }, NOW).line;
    const last = { seenByAnother: 'last' as const };
    expect(line({ ...last, lastConfirmedAt: NOW - DAY })).toBe(
      'Reported Thursday · last seen yesterday by another skater',
    );
    // The day it was posted, too: its date alone would say nobody had looked since.
    const today = { firstReportedAt: NOW - HOUR, createdAt: NOW - HOUR, lastConfirmedAt: NOW };
    expect(line({ ...last, ...today })).toBe('Reported today · last seen today by another skater');
    // Theirs was before the reporter's own.
    const own = { seenByAnother: 'before', seenAgainByReporter: true, lastConfirmedAt: NOW };
    expect(line(own)).toBe('Reported Thursday · last seen today by the same skater');
    expect(line({ ...own, ...today })).toBe('Reported today · last seen today by the same skater');
    // Somebody standing behind it is said as ever.
    expect(line({ ...last, confirmCount: 1, lastConfirmedAt: NOW })).toBe(
      'Reported Thursday · last seen today · confirmed by 1 skater',
    );
  });

  it('reads age as confidence, never as an all-clear (D3)', () => {
    const freshness = fc.constantFrom<HazardFreshness>('fresh', 'aging', 'stale');
    fc.assert(
      fc.property(fc.constantFrom(...HAZARD_TYPES), freshness, (type, f) => {
        const row = hazardRowModel({ ...base, type, freshness: f }, NOW);
        // An aged report keeps its row and gains its type's caveat — never loses its warning.
        if (f === 'fresh') expect(row.caveat).toBeNull();
        else expect(row.caveat).toEqual(expect.any(String));
        expect(row.older).toBe(f === 'stale');
        for (const text of [row.title, row.line, row.confidence, row.caveat ?? '']) {
          expect(text).not.toMatch(/\b(all clear|good to go|skateable)\b/i);
          expect(text).not.toMatch(/\bis safe\b/i);
        }
      }),
    );
  });
});

describe('About', () => {
  it('reads a long axis north-first', () => {
    expect(axisLine(135)).toBe('northwest to southeast');
    expect(axisLine(315)).toBe('northwest to southeast');
    expect(axisLine(0)).toBe('north to south');
    expect(axisLine(45)).toBe('northeast to southwest');
    expect(axisLine(90)).toBe('east to west');
  });

  it('lists the shape in kilometers', () => {
    expect(shapeRows({ shorelineM: 18_346, shortAxisM: 1287 }, 'metric')).toEqual([
      { term: 'Shoreline', value: '18.3 km' },
      { term: 'Width', value: '1.3 km at its widest' },
    ]);
  });

  it('lists the shape in miles', () => {
    expect(
      shapeRows({
        shorelineM: 11.4 * 1609.344,
        longAxisM: 4.1 * 1609.344,
        longAxisBearingDeg: 135,
        shortAxisM: 0.8 * 1609.344,
      }),
    ).toEqual([
      { term: 'Shoreline', value: '11.4 mi' },
      { term: 'Length', value: '4.1 mi, northwest to southeast' },
      { term: 'Width', value: '0.8 mi at its widest' },
    ]);
    expect(shapeRows({ shorelineM: 25 * 1609.344, longAxisM: 1609.344 })).toEqual([
      { term: 'Shoreline', value: '25 mi' },
      { term: 'Length', value: '1 mi' },
    ]);
    expect(shapeRows({})).toEqual([]);
  });
});

describe('reportWhen', () => {
  it('reads today with the time, the week by weekday, and older by date', () => {
    expect(reportWhen(NOW - 12 * 60_000, NOW, TZ)).toBe('Today · 11:40 AM');
    expect(reportWhen(NOW - 2 * 86_400_000, NOW, TZ)).toMatch(/^Thu · /);
    expect(reportWhen(NOW - 10 * 86_400_000, NOW, TZ)).toBe('Jan 6');
    expect(reportWhen(NOW - 365 * 86_400_000, NOW, TZ)).toBe('Jan 16, 2026');
  });

  it('reads the day alone where only the day may be told', () => {
    expect(reportDay(NOW - 12 * 60_000, NOW, TZ)).toBe('today');
    expect(reportDay(NOW - 2 * 86_400_000, NOW, TZ)).toBe('Thu');
    expect(reportDay(NOW - 10 * 86_400_000, NOW, TZ)).toBe('Jan 6');
  });
});
