import { describe, expect, test } from 'vitest';
import {
  GROUP_SHARE_SUBJECT_MAX,
  GROUP_SHARE_WINDOW_MS,
  GROUP_SHARES_PER_DAY,
  groupSenderFrom,
  groupSenderName,
  groupShareCalls,
  groupShareDayOf,
  groupShareFacts,
  groupShareSubject,
  holdsShareSlot,
  listWords,
  type ShareGroupCandidate,
  shareGroupsFor,
  sharerFirstName,
  shareStates,
  sharesLeftToday,
  stateWords,
  trackMiles,
} from './groupShare';
import { possessive } from './profile';
import type { ThicknessReadingInput } from './report';
import { MAY_HAVE_HAZARDS, MAY_HAVE_MORE_HAZARDS } from './reportHazards';
import { sightingKey } from './sightingHazards';
import type { Where } from './where';

describe('the window and the day', () => {
  test('a share waits ten minutes', () => {
    expect(GROUP_SHARE_WINDOW_MS).toBe(600_000);
  });

  test('the day is the Eastern calendar day, across midnight UTC and DST', () => {
    // 11:30 pm EST on Dec 16 is 04:30 UTC on Dec 17: still Eastern's Dec 16.
    const lateEvening = Date.UTC(2026, 11, 17, 4, 30);
    const nextMorning = Date.UTC(2026, 11, 17, 5, 30);
    expect(groupShareDayOf(lateEvening)).toBe(Date.UTC(2026, 11, 16));
    expect(groupShareDayOf(nextMorning)).toBe(Date.UTC(2026, 11, 17));
    // In summer (EDT, UTC−4) the day turns at 04:00 UTC.
    expect(groupShareDayOf(Date.UTC(2026, 6, 2, 3, 59))).toBe(Date.UTC(2026, 6, 1));
    expect(groupShareDayOf(Date.UTC(2026, 6, 2, 4, 0))).toBe(Date.UTC(2026, 6, 2));
  });

  test('waiting and sent hold a slot; canceled and failed give it back', () => {
    expect(holdsShareSlot('waiting')).toBe(true);
    expect(holdsShareSlot('sent')).toBe(true);
    expect(holdsShareSlot('canceled')).toBe(false);
    expect(holdsShareSlot('failed')).toBe(false);
  });

  test('three a day, never below zero', () => {
    expect(GROUP_SHARES_PER_DAY).toBe(3);
    expect(sharesLeftToday(0)).toBe(3);
    expect(sharesLeftToday(2)).toBe(1);
    expect(sharesLeftToday(3)).toBe(0);
    expect(sharesLeftToday(7)).toBe(0);
    expect(sharesLeftToday(-1)).toBe(3);
  });
});

describe('the groups', () => {
  const g = (name: string, states: string[], over: Partial<ShareGroupCandidate> = {}) => ({
    name,
    states,
    test: false,
    active: true,
    ...over,
  });
  const groups = [
    g('VT Skaters', ['VT']),
    g('NHNordicSkating', ['NH']),
    g('Twin States', ['NH', 'VT']),
    g('Old list', ['NH'], { active: false }),
    g('Dev test', ['NH', 'VT'], { test: true }),
    g('Maine', ['ME']),
  ];

  test('the union of groups for the lakes, active, real, by name', () => {
    expect(shareGroupsFor(groups, ['NH'], false).map((x) => x.name)).toEqual([
      'NHNordicSkating',
      'Twin States',
    ]);
    expect(shareGroupsFor(groups, ['NH', 'VT', 'NH'], false).map((x) => x.name)).toEqual([
      'NHNordicSkating',
      'Twin States',
      'VT Skaters',
    ]);
  });

  test('dev sends only to test groups, and prod never does', () => {
    expect(shareGroupsFor(groups, ['VT'], true).map((x) => x.name)).toEqual(['Dev test']);
    expect(shareGroupsFor(groups, ['VT'], false).some((x) => x.test)).toBe(false);
  });

  test('a lake in no group’s state contributes nothing', () => {
    expect(shareGroupsFor(groups, ['NY'], false)).toEqual([]);
    expect(shareGroupsFor(groups, [], false)).toEqual([]);
    expect(shareGroupsFor(groups, ['', 'NY'], false)).toEqual([]);
  });

  test('the states the lists cover, in words', () => {
    const chosen = shareGroupsFor(groups, ['NH', 'NY'], false);
    expect(shareStates(chosen, ['NH', 'NY'])).toEqual(['NH']);
    expect(stateWords(['NH', 'VT'])).toBe('NH and VT');
    expect(listWords([])).toBe('');
    expect(listWords(['A'])).toBe('A');
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

describe('the subject', () => {
  test('one lake, with its sub-area only when the report has one', () => {
    expect(groupShareSubject([{ name: 'Mascoma Lake', subArea: 'North Bay' }], 'Glass')).toBe(
      'Mascoma Lake, North Bay · Glass',
    );
    expect(groupShareSubject([{ name: 'Mascoma Lake' }], 'Glass')).toBe('Mascoma Lake · Glass');
  });

  test('two lakes, three or more, and no title', () => {
    expect(
      groupShareSubject(
        [{ name: 'Crystal Lake' }, { name: 'Mascoma Lake', subArea: 'South' }],
        'Day',
      ),
    ).toBe('Crystal Lake and Mascoma Lake · Day');
    expect(
      groupShareSubject([
        { name: 'A Pond' },
        { name: 'B Pond' },
        { name: 'C Pond' },
        { name: 'D Pond' },
      ]),
    ).toBe('A Pond, B Pond and 2 more');
    expect(groupShareSubject([{ name: 'A Pond' }, { name: 'B Pond' }, { name: 'C Pond' }])).toBe(
      'A Pond, B Pond and 1 more',
    );
  });

  test('a lake skated twice is named once, and a sub-area needs a single report', () => {
    expect(
      groupShareSubject([
        { name: 'Mascoma Lake', subArea: 'North' },
        { name: 'Mascoma Lake', subArea: 'South' },
      ]),
    ).toBe('Mascoma Lake');
  });

  test('never a date, never a line break, never past the cap', () => {
    const subject = groupShareSubject([{ name: 'Lake\r\nBcc: x@y.z' }], 'T'.repeat(500));
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject.length).toBeLessThanOrEqual(GROUP_SHARE_SUBJECT_MAX);
    expect(groupShareSubject([], 'Only words')).toBe('Only words');
    expect(groupShareSubject([], '')).toBe('');
  });
});

describe('the sender', () => {
  test('"Name via Gli", stripped of what a header would have to quote', () => {
    expect(groupSenderName('Pat Lacasse')).toBe('Pat Lacasse via Gli');
    expect(groupSenderName('Pat "The Blade" <evil>, Lacasse;')).toBe(
      'Pat The Blade evil Lacasse via Gli',
    );
    expect(groupSenderName('  ')).toBe('A skater via Gli');
    expect(groupSenderName(undefined)).toBe('A skater via Gli');
    expect(groupSenderName('x'.repeat(200)).length).toBeLessThanOrEqual(60 + ' via Gli'.length);
    expect(groupSenderFrom('Pat Lacasse', 'gli@post.skate.report')).toBe(
      '"Pat Lacasse via Gli" <gli@post.skate.report>',
    );
  });

  test('a first name and its possessive', () => {
    expect(sharerFirstName({ displayName: 'Pat Lacasse' })).toBe('Pat');
    // The stored given name, whole: a two-word given name signs as both words.
    expect(sharerFirstName({ displayName: 'Mary Ann Smith', givenName: 'Mary Ann' })).toBe(
      'Mary Ann',
    );
    expect(sharerFirstName({ displayName: 'Pat\r\nBcc: x Lacasse', givenName: 'Pat\r\n' })).toBe(
      'Pat',
    );
    expect(sharerFirstName({ displayName: '' })).toBe('the skater');
    expect(sharerFirstName(undefined)).toBe('the skater');
    expect(possessive('Pat')).toBe('Pat’s');
    expect(possessive('James')).toBe('James’');
  });
});

describe('a report’s words', () => {
  test('an empty report has no facts and no calls', () => {
    expect(groupShareFacts({})).toEqual([]);
    expect(groupShareCalls({})).toEqual({});
  });

  test('the calls', () => {
    expect(groupShareCalls({ suitability: 'not_for_beginners', skateQuality: 'fair' })).toEqual({
      who: 'Not for beginners',
      rating: 'Fair',
    });
  });

  test('every field, in the board’s order', () => {
    const facts = groupShareFacts({
      observedFrom: 'shore',
      sightings: ['open'],
      iceTypes: [{ type: 'black_ice' }, { type: 'snow_ice', note: 'near the inlet' }],
      surfaceTags: [{ type: 'wind_roughened', note: 'after noon' }],
      iceThickness: {
        readings: [
          { valueCm: 12.7, method: 'measured' },
          { minCm: 10, maxCm: 12, method: 'estimated' },
          { method: 'measured' },
        ],
      },
      snow: { depthCm: 1 },
      conditions: {
        airTempC: -8,
        windSpeedKph: 13,
        windDir: 'NW',
        sky: 'overcast',
        source: 'user',
      },
      putIn: 'Shaker Bridge launch, Enfield, NH',
      hazardTypes: ['pressure_ridge', 'pressure_ridge'],
    });
    expect(facts.map((f) => f.label)).toEqual([
      'Seen',
      'Saw',
      'Ice types',
      'Surface',
      'Thickness',
      'Snow',
      'Weather',
      'Hazards',
      'Put-in',
    ]);
    expect(facts.find((f) => f.label === 'Ice types')?.value).toBe(
      'Black ice, Snow ice near the inlet',
    );
    expect(facts.find((f) => f.label === 'Surface')).toEqual({
      label: 'Surface',
      value: 'Wind roughened',
      note: ' after noon',
    });
    expect(facts.find((f) => f.label === 'Thickness')?.value.split('\n')).toHaveLength(2);
    expect(facts.find((f) => f.label === 'Weather')?.value).toMatch(/°F, wind .* NW, overcast$/);
    expect(facts.find((f) => f.label === 'Hazards')?.value).not.toContain(',');
  });

  test('says there may be hazards where not all could be read, after any it names', () => {
    const hazards = (words: Partial<Parameters<typeof groupShareFacts>[0]>) =>
      groupShareFacts({ iceTypes: [], surfaceTags: [], ...words }).find(
        (f) => f.label === 'Hazards',
      )?.value;
    expect(hazards({})).toBeUndefined();
    expect(hazards({ hazardsUnread: MAY_HAVE_HAZARDS })).toBe('May have hazards');
    expect(hazards({ hazardTypes: ['pressure_ridge'], hazardsUnread: MAY_HAVE_MORE_HAZARDS })).toBe(
      'Pressure ridge, May have more hazards',
    );
  });

  test('from the ice is said by leaving it out; empty chips and blank snow leave nothing', () => {
    expect(
      groupShareFacts({ observedFrom: 'on_ice', iceTypes: [], surfaceTags: [], snow: {} }),
    ).toEqual([]);
    expect(groupShareFacts({ iceTypes: ['black_ice'] })).toEqual([
      { label: 'Ice types', value: 'Black ice' },
    ]);
  });
});

describe('a report on thin ice', () => {
  const thickness = (facts: ReturnType<typeof groupShareFacts>) =>
    facts.find((f) => f.label === 'Thickness');

  test('says held or didn’t hold, how much was tested and where, and how they went about it', () => {
    const facts = groupShareFacts(
      {
        iceThickness: {
          readings: [
            { valueCm: 3.81, method: 'measured', supportable: true, where: { sector: 'N' } },
            { method: 'estimated', supportable: false, where: { subAreaId: 'bay1' } },
          ],
        },
        held: { held: 'Noreen on Dec 23', didnt: 'Noreen on Dec 23' },
        thinIceContext: { reach: 'near_shore', company: 'with_others', gear: ['ice_claws'] },
        snow: { depthCm: 1 },
      },
      { bay1: 'Loon Cove' },
    );
    expect(facts.map((f) => f.label)).toEqual(['Thickness', 'Approach', 'Snow']);
    expect(thickness(facts)).toEqual({
      label: 'Thickness',
      value:
        '1.5″ (measured), held Noreen on Dec 23, north end\nDidn’t hold Noreen on Dec 23, Loon Cove',
      sub: '1 measurement, 1 spot',
    });
    expect(facts[1]?.value).toBe('Stayed near shore · with others · had ice claws');
  });

  test('open water over the whole lake says so, and with no place says no more than it was told', () => {
    const saw = (where?: Where) =>
      groupShareFacts({ sightings: [{ type: 'open', ...(where ? { where } : {}) }] });
    expect(saw({ extent: 'whole' })).toEqual([
      { label: 'Saw', value: 'Open water, the whole lake' },
    ]);
    expect(saw()).toEqual([{ label: 'Saw', value: 'Open water' }]);
  });

  test('a poke reading keeps its count, and leaves the approach out when nothing was said', () => {
    const facts = groupShareFacts({
      iceThickness: { readings: [{ method: 'poke', pokeCount: 2 }], scope: 'at_spot' },
      thinIceContext: {},
    });
    expect(facts).toEqual([
      { label: 'Thickness', value: '2 pokes (poke test)', sub: 'One poke test' },
    ]);
  });

  test('with no thin ice, how little it rests on is said as well, and the approach isn’t', () => {
    expect(
      groupShareFacts({
        iceThickness: {
          readings: [{ valueCm: 12.7, method: 'measured' }],
          scope: 'everywhere_tested',
        },
        // Kept without a thin reading only when someone went through (D542), and the email still says nothing.
        thinIceContext: { gear: ['ice_claws'] },
      }),
    ).toEqual([
      {
        label: 'Thickness',
        value: '5″ (measured)',
        sub: '1 measurement, everywhere they tested',
      },
    ]);
  });

  test('a reading marked in a bay is at one spot of it, said once', () => {
    const where = {
      subAreaId: 'bay1',
      point: { coord: { lat: 44, lng: -72 }, radiusMeters: 75 },
    };
    const fact = (reading: ThicknessReadingInput) =>
      groupShareFacts({ iceThickness: { readings: [reading] } }, { bay1: 'Mill Cove' });
    expect(fact({ valueCm: 7.62, method: 'measured', where })).toEqual([
      { label: 'Thickness', value: '3″ (measured), Mill Cove, at one spot', sub: 'Measured once' },
    ]);
    expect(fact({ method: 'estimated', supportable: false, where })).toEqual([
      { label: 'Thickness', value: 'Didn’t hold, Mill Cove, at one spot' },
    ]);
  });

  test('a range at one end of the lake says which end, thin or not', () => {
    expect(
      groupShareFacts(
        {
          iceThickness: {
            readings: [
              { minCm: 7.62, maxCm: 10.16, method: 'measured', where: { sector: 'S' } },
              { minCm: 10.16, method: 'estimated', where: { subAreaId: 'bay1' } },
            ],
          },
        },
        { bay1: 'Loon Cove' },
      ),
    ).toEqual([
      {
        label: 'Thickness',
        value: '3–4″ (measured), south end\nabout 4″+ (estimated), Loon Cove',
        sub: '1 measurement, 1 estimate',
      },
    ]);
  });
});

describe('where each chip was seen', () => {
  test('a chip keeps its place, as the app says it', () => {
    expect(
      groupShareFacts({
        sightings: [{ type: 'frozen', where: { sector: 'N' } }],
        iceTypes: [{ type: 'black_ice', where: { sector: 'N' }, note: 'by the dam' }],
        surfaceTags: [],
      }),
    ).toEqual([
      { label: 'Saw', value: 'Frozen over, north end' },
      { label: 'Ice types', value: 'Black ice, north end', note: ' by the dam' },
    ]);
  });

  test('a bay is named when its name is known; several placed chips split on semicolons', () => {
    const facts = groupShareFacts(
      {
        iceTypes: [
          { type: 'black_ice', where: { subAreaId: 'bay1', sector: 'N' } },
          { type: 'snow_ice' },
        ],
        surfaceTags: [],
      },
      { bay1: 'Malletts Bay' },
    );
    expect(facts).toEqual([
      { label: 'Ice types', value: 'Black ice, north end of Malletts Bay; Snow ice' },
    ]);
  });

  test('one whose hazard its author has moved doesn’t say where it was first', () => {
    const south = { type: 'open' as const, where: { sector: 'S' as const } };
    const north = { type: 'skim' as const, where: { sector: 'N' as const } };
    const facts = (movedSightings?: string[]) =>
      groupShareFacts({
        sightings: [south, north],
        ...(movedSightings !== undefined ? { movedSightings } : {}),
      });
    expect(facts()).toEqual([
      { label: 'Saw', value: 'Open water, south end; Skim ice, north end' },
    ]);
    expect(facts([sightingKey(south)])).toEqual([
      { label: 'Saw', value: 'Open water, part of the lake; Skim ice, north end' },
    ]);
  });

  test('a sighting whose place can’t be put in words never reads as the whole lake', () => {
    expect(
      groupShareFacts({
        sightings: [{ type: 'frozen', where: { subAreaId: 'unknown' } }],
        iceTypes: [{ type: 'black_ice', where: { subAreaId: 'unknown' } }],
        surfaceTags: [],
      }),
    ).toEqual([
      { label: 'Saw', value: 'Frozen over, part of the lake' },
      { label: 'Ice types', value: 'Black ice' },
    ]);
  });
});

describe('the track’s length', () => {
  test('to a tenth of a mile, nothing under one', () => {
    expect(trackMiles([])).toBeNull();
    expect(trackMiles([[-72.1, 43.6]])).toBeNull();
    expect(
      trackMiles([
        [-72.1, 43.6],
        [-72.1, 43.6001],
      ]),
    ).toBeNull();
    // One degree of latitude is about 69 miles.
    expect(
      trackMiles([
        [-72.1, 43],
        [-72.1, 44],
      ]),
    ).toBeCloseTo(69.1, 0);
  });
});
