import { describe, expect, it } from 'vitest';

import {
  bayPickId,
  buildRecentGroup,
  buildResultGroups,
  cardBodyIds,
  hrefForPick,
  MAX_SEARCH_ROWS,
  outlineAsks,
  parseBayPickId,
  pickKey,
  type RecentCard,
  type ResolvedPick,
  type RowOutline,
  rankOf,
  recentBodyIds,
  recentReportsLabel,
  rowFromSkater,
  rowFromWaterHit,
  splitMatch,
  type WaterHit,
  withOutlines,
} from './searchModel';

const NOW = new Date('2027-01-16T17:00:00Z').getTime(); // Saturday, noon in New York
const ZONE = 'America/New_York';
const HOUR = 3_600_000;

const lake = (id: string, name = 'Mascoma Lake'): WaterHit => ({
  kind: 'body',
  _id: id,
  waterBodyId: id,
  name,
  type: 'reservoir',
  states: ['NH'],
});
const bay = (id: string, parent: string, name = 'Mascoma North'): WaterHit => ({
  kind: 'subArea',
  _id: id,
  waterBodyId: parent,
  name,
  parentName: 'Mascoma Lake',
  type: 'reservoir',
  states: ['NH'],
});
const skater = (n: number) => ({
  userId: `u${n}`,
  username: `skater${n}`,
  displayName: `Skater ${n}`,
});

describe('labels', () => {
  it('counts today’s reports, or the latest day’s by weekday, and says nothing for none', () => {
    expect(recentReportsLabel([], NOW, ZONE)).toBeUndefined();
    const today = [
      { skateEndTime: NOW - HOUR },
      { skateEndTime: NOW - 2 * HOUR },
      { skateEndTime: NOW - 3 * HOUR },
    ];
    expect(recentReportsLabel(today, NOW, ZONE)).toBe('3 reports today');
    const tuesday = new Date('2027-01-12T15:00:00Z').getTime();
    expect(recentReportsLabel([{ skateEndTime: tuesday }], NOW, ZONE)).toBe('1 report Tue');
    // Without a zone, the runtime's.
    expect(recentReportsLabel([{ skateEndTime: NOW }], NOW)).toBe('1 report today');
  });

  /**
   * The viewer's zone decides the day, which is the whole reason `timeZone` is a parameter — and
   * the behavior nothing exercised before: every case above sits mid-afternoon, where UTC and
   * New York agree. Here one instant straddles midnight, so the same report reads two ways.
   */
  it('lets the viewer’s zone decide the day, not the server’s', () => {
    // 9 PM Saturday in New York is already Sunday in UTC.
    const sundayMorningNY = Date.UTC(2027, 0, 17, 14, 0); // Sun 17 Jan, 9 AM in New York
    const saturdayEveningNY = Date.UTC(2027, 0, 17, 2, 0); // Sat 16 Jan, 9 PM in New York
    const card = [{ skateEndTime: saturdayEveningNY }];

    expect(recentReportsLabel(card, sundayMorningNY, ZONE)).toBe('1 report Sat');
    expect(recentReportsLabel(card, sundayMorningNY, 'UTC')).toBe('1 report today');
  });

  /**
   * The day the clocks go back is 25 hours long, so two reports a full 24 hours apart can share a
   * local date. The label groups by date rather than by elapsed time, so it counts both — a
   * 24-hour window would have split them, and the zone changes the count, not just the word.
   */
  it('counts a 25-hour day as one day (the clocks go back)', () => {
    // Sunday 7 November 2027, when America/New_York leaves EDT for EST.
    const midnightEDT = Date.UTC(2027, 10, 7, 4, 0); // 00:00 Nov 7, EDT
    const lateEST = Date.UTC(2027, 10, 8, 4, 0); // 23:00 Nov 7, EST — 24 h later
    const evening = Date.UTC(2027, 10, 8, 2, 0); // 21:00 Nov 7 in New York
    const cards = [{ skateEndTime: midnightEDT }, { skateEndTime: lateEST }];

    expect((lateEST - midnightEDT) / HOUR).toBe(24);
    expect(recentReportsLabel(cards, evening, ZONE)).toBe('2 reports today');
    // In UTC those two instants are different dates, so only the later one counts.
    expect(recentReportsLabel(cards, evening, 'UTC')).toBe('1 report today');
  });
});

describe('picks', () => {
  it('round-trips a bay’s pair id and refuses a malformed one', () => {
    expect(parseBayPickId(bayPickId('w1', 's1'))).toEqual({ waterBodyId: 'w1', subAreaId: 's1' });
    expect(parseBayPickId('w1')).toBeNull();
    expect(parseBayPickId('a/b/c')).toBeNull();
  });

  it('sends each kind to its page, a bay framed on its lake', () => {
    expect(hrefForPick({ kind: 'water_body', id: 'w1' })).toBe('/water/w1');
    expect(hrefForPick({ kind: 'sub_area', id: 'w1/s1' })).toBe('/water/w1?sub=s1');
    expect(hrefForPick({ kind: 'sub_area', id: 'broken' })).toBeNull();
    expect(hrefForPick({ kind: 'skater', id: 'kd onovan' })).toBe('/u/kd%20onovan');
  });
});

describe('rows', () => {
  const cards: RecentCard[] = [
    {
      waterBodyId: 'w1',
      skateEndTime: NOW - HOUR,
      subAreaName: 'Mascoma North',
      silhouette: {
        rings: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        origin: { lat: 0.5, lng: 0.5 },
        path: [[0, 0]],
      },
    },
    {
      waterBodyId: 'w1',
      skateEndTime: NOW - 2 * HOUR,
      subAreaNames: ['Mascoma South', 'Mascoma North'],
    },
    { waterBodyId: 'w2', skateEndTime: NOW - HOUR },
  ];

  it('builds a lake row with its report line and only the outline of its silhouette', () => {
    const row = rowFromWaterHit(lake('w1'), cards, NOW, ZONE);
    expect(row).toMatchObject({
      kind: 'water_body',
      // Asked for no places: its state, kept whole, and what it is for the plate with room.
      sub: '',
      subKeep: 'NH',
      subWide: 'Reservoir',
      meta: '2 reports today',
      href: '/water/w1',
    });
    expect(row.silhouette).toEqual({
      rings: cards[0]?.silhouette?.rings,
      bbox: cards[0]?.silhouette?.bbox,
    });
    expect(row.silhouette).not.toHaveProperty('path');
    const quiet = rowFromWaterHit(lake('w9', '  '), [], NOW, ZONE);
    expect(quiet.name).toBe('Unnamed water');
    expect(quiet).not.toHaveProperty('meta');
    expect(quiet).not.toHaveProperty('silhouette');
  });

  it('builds a bay row that names its lake and counts the reports stamped with it', () => {
    const row = rowFromWaterHit(bay('s1', 'w1'), cards, NOW, ZONE);
    expect(row).toMatchObject({
      kind: 'sub_area',
      sub: 'In Mascoma Lake',
      meta: '2 reports today',
      href: '/water/w1?sub=s1',
      pick: { kind: 'sub_area', id: 'w1/s1' },
    });
    const orphan = rowFromWaterHit(
      { ...bay('s2', 'w3', 'Inland Sea'), parentName: undefined } as WaterHit,
      [],
      NOW,
    );
    expect(orphan.sub).toBe('A bay');
    expect(orphan).not.toHaveProperty('meta');
  });

  it('builds a skater row with the handle and the photo when there is one', () => {
    expect(rowFromSkater(skater(1))).toMatchObject({
      kind: 'skater',
      sub: '@skater1',
      href: '/u/skater1',
    });
    expect(rowFromSkater({ ...skater(2), profileImageUrl: 'https://x/y.png' }).imageUrl).toBe(
      'https://x/y.png',
    );
  });

  it('says how much a skater has reported, when the counter is there', () => {
    expect(rowFromSkater({ ...skater(3), reportCount: 14 }).sub).toBe('@skater3 · 14 reports');
    expect(rowFromSkater({ ...skater(4), reportCount: 1 }).sub).toBe('@skater4 · 1 report');
    expect(rowFromSkater({ ...skater(5), reportCount: 1212 }).sub).toBe('@skater5 · 1,212 reports');
  });

  it('says where a lake is and how big, in the units picked, and what it is apart', () => {
    const hit = {
      ...lake('w2'),
      towns: ['Enfield', 'Lebanon'],
      counties: ['Grafton County'],
      surfaceAreaSqM: 1143 * 4046.8564224,
    };
    // The towns are what a narrow row cuts short; the state and the size are kept whole.
    expect(rowFromWaterHit(hit, [], NOW)).toMatchObject({
      sub: 'Enfield and Lebanon',
      subKeep: ', NH · 1,143 acres',
      subWide: 'Reservoir',
    });
    expect(rowFromWaterHit(hit, [], NOW, ZONE, 'metric').subKeep).toBe(', NH · 463 hectares');
    expect(rowFromWaterHit({ ...hit, inactive: true }, [], NOW)).toMatchObject({
      sub: 'Inactive · Enfield and Lebanon',
      subKeep: ', NH · 1,143 acres',
    });
  });

  it('keeps whole the line of a lake with no town on file, and says what it is when nothing else is known', () => {
    const stateOnly = rowFromWaterHit({ ...lake('w3'), surfaceAreaSqM: 40_468.564224 }, [], NOW);
    expect(stateOnly).toMatchObject({ sub: '', subKeep: 'NH · 10 acres' });
    const row = rowFromWaterHit({ ...lake('w3'), states: [] }, [], NOW);
    expect(row.sub).toBe('Reservoir');
    expect(row).not.toHaveProperty('subKeep');
    expect(row).not.toHaveProperty('subWide');
  });
});

describe('outlines fetched for the hits (D576)', () => {
  const shape = (side: number): RowOutline => ({
    rings: [
      [
        [0, 0],
        [side, 0],
        [side, side],
        [0, 0],
      ],
    ],
    bbox: { minLat: 0, minLng: 0, maxLat: side, maxLng: side },
  });

  it('asks for every lake and bay shown, a bay by its own id, in one order whatever the hits’', () => {
    const asks = outlineAsks([lake('w2'), bay('s1', 'w1'), lake('w1')]);
    expect(asks).toEqual([
      { kind: 'sub_area', id: 's1' },
      { kind: 'water_body', id: 'w1' },
      { kind: 'water_body', id: 'w2' },
    ]);
    expect(outlineAsks([lake('w1'), lake('w2'), bay('s1', 'w1')])).toEqual(asks);
    expect(outlineAsks([])).toEqual([]);
    const many = Array.from({ length: MAX_SEARCH_ROWS + 3 }, (_, i) => lake(`w${i}`));
    expect(outlineAsks(many)).toHaveLength(MAX_SEARCH_ROWS);
  });

  it('keeps what was answered before, and takes a missing answer for none', () => {
    const first = withOutlines(new Map(), [{ kind: 'water_body', id: 'w1' }], [shape(1)]);
    const next = withOutlines(
      first,
      [
        { kind: 'sub_area', id: 's1' },
        { kind: 'water_body', id: 'w2' },
        { kind: 'water_body', id: 'w3' },
      ],
      [shape(2), null],
    );
    expect([...next.entries()]).toEqual([
      ['water_body:w1', shape(1)],
      ['sub_area:s1', shape(2)],
      ['water_body:w2', null],
      ['water_body:w3', null],
    ]);
    // The map handed in is left as it was.
    expect(first.size).toBe(1);
  });

  it('draws a lake’s and a bay’s fetched shape, waits for one asked, and pins one with none', () => {
    const known = new Map<string, RowOutline | null>([
      ['water_body:w1', shape(1)],
      ['sub_area:s1', shape(2)],
      ['water_body:w3', null],
    ]);
    const row = (hit: WaterHit) => rowFromWaterHit(hit, [], NOW, ZONE, 'us', {}, known);
    expect(row(lake('w1'))).toMatchObject({ silhouette: shape(1) });
    expect(row(lake('w1'))).not.toHaveProperty('outlineAsked');
    expect(row(bay('s1', 'w1'))).toMatchObject({ silhouette: shape(2) });
    // Not answered yet: the slot waits.
    expect(row(lake('w2'))).toMatchObject({ outlineAsked: true });
    expect(row(lake('w2'))).not.toHaveProperty('silhouette');
    expect(row(bay('s2', 'w1'))).toMatchObject({ outlineAsked: true });
    // Answered with none: a pin, and nothing waited for.
    expect(row(lake('w3'))).not.toHaveProperty('silhouette');
    expect(row(lake('w3'))).not.toHaveProperty('outlineAsked');
  });

  it('draws the shape a report brought without waiting for the one asked', () => {
    const card: RecentCard = {
      waterBodyId: 'w1',
      skateEndTime: NOW - HOUR,
      silhouette: { ...shape(3), origin: { lat: 0.5, lng: 0.5 } },
    };
    const row = rowFromWaterHit(lake('w1'), [card], NOW, ZONE, 'us', {}, new Map());
    expect(row.silhouette).toEqual(shape(3));
    expect(row).not.toHaveProperty('outlineAsked');
  });

  it('hands the outlines to every group’s rows', () => {
    const known = new Map<string, RowOutline | null>([['water_body:w2', shape(1)]]);
    const groups = buildResultGroups(
      'mas',
      [lake('w1'), { ...lake('w2'), inactive: true }, bay('s1', 'w1')],
      [],
      [],
      NOW,
      ZONE,
      'us',
      known,
    );
    const rows = groups.flatMap((g) => g.items);
    expect(rows.map((r) => [r.key, r.silhouette !== undefined, r.outlineAsked === true])).toEqual([
      ['water_body:w1', false, true],
      ['water_body:w2', true, false],
      ['sub_area:s1', false, true],
    ]);
    // With none handed over, a row draws only what a report brought and waits for nothing.
    const plain = buildResultGroups('mas', [lake('w1')], [], [], NOW, ZONE);
    expect(plain[0]?.items[0]).not.toHaveProperty('outlineAsked');
  });
});

describe('buildResultGroups', () => {
  const QUERY = 'mascoma';
  it('groups lakes, bays and skaters in that order and drops the empty ones', () => {
    const groups = buildResultGroups(QUERY, [lake('w1'), bay('s1', 'w1')], [skater(1)], [], NOW);
    expect(groups.map((g) => g.label)).toEqual(['Lakes', 'Bays', 'Skaters']);
    expect(buildResultGroups(QUERY, [lake('w1')], [], [], NOW).map((g) => g.id)).toEqual(['lakes']);
    expect(buildResultGroups(QUERY, [], [], [], NOW)).toEqual([]);
  });

  it('lists the inactive lakes in a group of their own, right under the active ones', () => {
    const dormant = (id: string, name?: string): WaterHit => ({
      ...lake(id, name),
      towns: ['Enfield'],
      inactive: true,
    });
    const water = [dormant('w1'), lake('w2'), bay('s1', 'w2'), dormant('w3'), lake('w4')];
    const groups = buildResultGroups(QUERY, water, [skater(1)], [], NOW);
    expect(groups.map((g) => g.label)).toEqual(['Lakes', 'Inactive lakes', 'Bays', 'Skaters']);
    expect(groups.map((g) => g.items.map((r) => r.key))).toEqual([
      ['water_body:w2', 'water_body:w4'],
      ['water_body:w1', 'water_body:w3'],
      ['sub_area:s1'],
      ['skater:u1'],
    ]);
    // The label says it, so the rows don't, and the place has the room.
    expect(groups[1]?.items[0]).toMatchObject({ sub: 'Enfield', subKeep: ', NH' });
    // With no active lake of the name, they lead as lakes do.
    const only = buildResultGroups(QUERY, [dormant('w1'), bay('s1', 'w1')], [skater(1)], [], NOW);
    expect(only.map((g) => g.id)).toEqual(['inactive', 'bays', 'skaters']);
    // The two go together when a bay is the better match: neither is parted from the other.
    const malletts = bay('s2', 'w9', 'Malletts Bay');
    expect(
      buildResultGroups('malletts bay', [lake('w2'), dormant('w1'), malletts], [], [], NOW).map(
        (g) => g.id,
      ),
    ).toEqual(['bays', 'lakes', 'inactive']);
    // An inactive pond of just that name comes over a bay that only starts so, and over the active
    // lakes that aren't called that.
    expect(
      buildResultGroups(
        'malletts',
        [lake('w2', 'Malletts Creek Pond'), dormant('w1', 'Malletts'), malletts],
        [],
        [],
        NOW,
      ).map((g) => [g.id, g.label]),
    ).toEqual([
      ['inactive', 'Inactive lakes'],
      ['other_lakes', 'Other lakes'],
      ['bays', 'Bays'],
    ]);
    // However the name is written, and its own inactive namesakes last.
    expect(
      buildResultGroups(
        'Upper St. Regis Lake',
        [
          lake('w1', 'Lower Saint Regis Lake'),
          dormant('w2', 'Saint Regis Pond'),
          dormant('w3', 'Upper Saint Regis Lake'),
          malletts,
        ],
        [],
        [],
        NOW,
      ).map((g) => [g.label, g.items.map((r) => r.key)]),
    ).toEqual([
      ['Inactive lakes', ['water_body:w3']],
      ['Other lakes', ['water_body:w1']],
      ['Other inactive lakes', ['water_body:w2']],
      ['Bays', ['sub_area:s2']],
    ]);
  });

  it('leads with the group whose name is what was typed', () => {
    const front = lake('w1', 'Front Bay');
    const malletts = { ...bay('s1', 'w2', 'Malletts Bay'), aliases: ['Mallett Bay'] };
    const ids = (query: string, water: WaterHit[], people = [skater(1)]) =>
      buildResultGroups(query, water, people, [], NOW).map((g) => g.id);
    for (const query of [
      'malletts bay',
      "Mallett's Bay",
      'Mallett Bay',
      'malletts b',
      ' malletts ',
    ]) {
      expect(ids(query, [malletts, front]), query).toEqual(['bays', 'lakes', 'skaters']);
    }
    // As good a match either way, or neither one: lakes first, as ever.
    expect(ids('bay', [front, malletts])).toEqual(['lakes', 'bays', 'skaters']);
    expect(ids('inland', [front, malletts])).toEqual(['lakes', 'bays', 'skaters']);
    // A lake is found by any word of its name: "Champlain" is Lake Champlain before a bay of it.
    expect(
      ids('champlain', [lake('w3', 'Lake Champlain'), bay('s2', 'w3', 'Champlain Bridge')]),
    ).toEqual(['lakes', 'bays', 'skaters']);
    // A person goes over water only where no water has the name.
    expect(ids('skater', [front, malletts])).toEqual(['skaters', 'lakes', 'bays']);
    expect(ids('skater', [lake('w4', 'Skaters Pond')])).toEqual(['lakes', 'skaters']);
    expect(ids('skater 1', [lake('w4', 'Skater 1 Pond')])).toEqual(['lakes', 'skaters']);
  });

  it('caps the plate at six rows and keeps two for skaters', () => {
    const water = Array.from({ length: 10 }, (_, i) => lake(`w${i}`));
    const people = Array.from({ length: 5 }, (_, i) => skater(i));
    const groups = buildResultGroups(QUERY, water, people, [], NOW);
    const flat = groups.flatMap((g) => g.items);
    expect(flat).toHaveLength(MAX_SEARCH_ROWS);
    expect(flat.filter((r) => r.kind === 'skater')).toHaveLength(2);
    // With little water, skaters take the room.
    const few = buildResultGroups(QUERY, [lake('w1')], people, [], NOW).flatMap((g) => g.items);
    expect(few.filter((r) => r.kind === 'skater')).toHaveLength(5);
  });

  it('ranks across groups from one', () => {
    const groups = buildResultGroups(QUERY, [lake('w1'), bay('s1', 'w1')], [skater(1)], [], NOW);
    expect(rankOf(groups, 'water_body:w1')).toBe(1);
    expect(rankOf(groups, 'skater:u1')).toBe(3);
  });

  it('asks for a bounded, stable list of lakes', () => {
    const ids = cardBodyIds([
      lake('b'),
      bay('s', 'a'),
      lake('a'),
      ...Array.from({ length: 9 }, (_, i) => lake(`z${i}`)),
    ]);
    expect(ids.length).toBeLessThanOrEqual(MAX_SEARCH_ROWS);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('buildRecentGroup', () => {
  const picks = [
    { kind: 'water_body', id: 'w1' },
    { kind: 'sub_area', id: 'w1/s1' },
    { kind: 'skater', id: 'pl' },
    { kind: 'water_body', id: 'gone' },
    { kind: 'sub_area', id: 'malformed' },
  ] as const;
  const resolved = new Map<string, ResolvedPick>([
    [
      pickKey(picks[0]),
      { kind: 'water_body', name: 'Mascoma Lake', type: 'reservoir', states: ['NH'] },
    ],
    [pickKey(picks[1]), { kind: 'sub_area', name: 'Mascoma North', parentName: 'Mascoma Lake' }],
    [
      pickKey(picks[2]),
      { kind: 'skater', displayName: 'Pat Lacasse', username: 'pl', imageUrl: 'https://x/p.png' },
    ],
    [pickKey(picks[4]), { kind: 'sub_area', name: 'x', parentName: 'y' }],
  ]);

  it('draws the resolved picks in order and leaves out the rest', () => {
    const cards: RecentCard[] = [
      { waterBodyId: 'w1', skateEndTime: NOW - HOUR, subAreaName: 'Mascoma North' },
    ];
    const [group] = buildRecentGroup(picks, resolved, cards, NOW, ZONE);
    expect(group?.label).toBe('Recent');
    expect(group?.items.map((r) => r.name)).toEqual([
      'Mascoma Lake',
      'Mascoma North',
      'Pat Lacasse',
    ]);
    expect(group?.items[0]).toMatchObject({ sub: '', subKeep: 'NH', subWide: 'Reservoir' });
    expect(group?.items[0]?.meta).toBe('1 report today');
    expect(group?.items[1]).toMatchObject({ sub: 'In Mascoma Lake', meta: '1 report today' });
    expect(group?.items[2]).toMatchObject({ sub: '@pl', imageUrl: 'https://x/p.png' });
  });

  it('says where a recent lake is and how big, as its search hit did', () => {
    const placed = new Map<string, ResolvedPick>([
      [
        'water_body:w1',
        {
          kind: 'water_body',
          name: 'Long Pond',
          type: 'lakePond',
          states: ['ME'],
          towns: ['Belgrade', 'Rome', 'Mount Vernon'],
          counties: ['Kennebec County'],
          surfaceAreaSqM: 2552 * 4046.8564224,
        },
      ],
    ]);
    const pick = [{ kind: 'water_body', id: 'w1' }] as const;
    expect(buildRecentGroup(pick, placed, [], NOW)[0]?.items[0]).toMatchObject({
      sub: 'Kennebec County',
      subKeep: ', ME · 2,552 acres',
      subWide: 'Lake or pond',
    });
    expect(buildRecentGroup(pick, placed, [], NOW, ZONE, 'metric')[0]?.items[0]?.subKeep).toBe(
      ', ME · 1,033 hectares',
    );
  });

  it('draws a recent lake with the outline its read brought, when no report did', () => {
    const outline = { rings: [[[0, 0]]], bbox: [0, 0, 1, 1] } as never;
    const withOutline = new Map<string, ResolvedPick>([
      [
        'water_body:w1',
        { kind: 'water_body', name: 'Mascoma Lake', type: 'lake', states: [], outline },
      ],
    ]);
    const [group] = buildRecentGroup([{ kind: 'water_body', id: 'w1' }], withOutline, [], NOW);
    expect(group?.items[0]?.silhouette).toBe(outline);
  });

  it('draws a recent bay with the outline its read brought, and a pin without one', () => {
    const outline = { rings: [[[0, 0]]], bbox: [0, 0, 1, 1] } as never;
    const bayPick = [{ kind: 'sub_area', id: 'w1/s1' }] as const;
    const withOutline = new Map<string, ResolvedPick>([
      [
        'sub_area:w1/s1',
        { kind: 'sub_area', name: 'Mascoma North', parentName: 'Mascoma Lake', outline },
      ],
    ]);
    expect(buildRecentGroup(bayPick, withOutline, [], NOW)[0]?.items[0]?.silhouette).toBe(outline);
    // None sent (a bay whose shape is no area): the row has no shape, and waits for none.
    const [plain] = buildRecentGroup(picks, resolved, [], NOW);
    expect(plain?.items[1]).not.toHaveProperty('silhouette');
    expect(plain?.items[1]).not.toHaveProperty('outlineAsked');
  });

  it('is no group at all with nothing to show', () => {
    expect(buildRecentGroup([], resolved, [], NOW)).toEqual([]);
    // A resolution of the wrong kind is ignored.
    const wrong = new Map<string, ResolvedPick>([
      ['water_body:w1', { kind: 'skater', displayName: 'x', username: 'x' }],
    ]);
    expect(buildRecentGroup([{ kind: 'water_body', id: 'w1' }], wrong, [], NOW)).toEqual([]);
  });

  it('lists the lakes the recents touch, bays through their lake', () => {
    expect(recentBodyIds(picks)).toEqual(['gone', 'w1']);
  });
});

describe('splitMatch', () => {
  it('splits around the first case-insensitive match', () => {
    expect(splitMatch('Mascoma Lake', 'ma')).toEqual({
      before: '',
      match: 'Ma',
      after: 'scoma Lake',
    });
    expect(splitMatch('Crystal Lake', 'LAKE')).toEqual({
      before: 'Crystal ',
      match: 'Lake',
      after: '',
    });
  });
  it('lights nothing for an empty query or a fuzzy hit', () => {
    expect(splitMatch('Mascoma Lake', '  ')).toBeNull();
    expect(splitMatch('Inland Sea', 'malletts')).toBeNull();
  });
});
