import {
  type DraftPhoto,
  emptySheet,
  openPostSheet,
  POST_MAX_REPORTS,
  type PostSheet,
  placeAlongTracks,
  type ReportRefusal,
  reportCandidate,
  SHEET_SECTIONS,
  type SheetReport,
  sheetReducer,
  toPostDraft,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { spotOf, withSpot } from '@/lib/accidentSpot';
import { lakeChangeWords } from './offItsLake';
import {
  ago,
  answersNeeded,
  defaultFold,
  gapsFor,
  inTabOrder,
  lakeRemovalWords,
  lakesOf,
  meterCells,
  meterLabel,
  missingCount,
  needsAccidentWho,
  OPEN_BY_DEFAULT,
  openGaps,
  refusalMessage,
  removeLake,
  reportOnLake,
  savedState,
  sectionsToOpen,
  setReportBody,
  standingRefusals,
  stillRefused,
  topGapsFor,
  withLake,
  withoutNoLake,
} from './sheetModel';

let seq = 0;
const mint = () => `m-${++seq}`;
const NOW = Date.UTC(2027, 0, 16, 16, 52);

const refusals: ReportRefusal[] = [
  {
    reportId: 'a',
    bodyName: 'Mascoma Lake',
    gaps: ['howWasIt', 'observation'],
    message: 'Add how it was.',
  },
  { reportId: 'a', gaps: ['body'], message: 'Pick the lake.' },
  { reportId: '', gaps: [], message: 'Say where 2 photos are from.' },
];

describe('what goes with a lake (`lakeRemovalWords`)', () => {
  const lake = { waterBodyId: 'b1', name: 'Mascoma Lake' };
  const post = withLake(openPostSheet('page', {}, NOW, mint), lake, NOW, mint);
  const only = post.reports[0] as PostSheet['reports'][number];
  const good = { type: 'select', field: 'quality', key: 'good', value: 'good' } as const;
  const told = { ...only, sheet: sheetReducer(only.sheet, good) };
  const photo = { id: 'p1' } as DraftPhoto;
  const two = { ...post, reports: [only, { ...only, id: 'second' }] };

  it('lists the answers only where there are some', () => {
    expect(lakeRemovalWords(two, only)).toBe(
      'You haven’t added anything for this lake yet. The rest of your post stays.',
    );
    expect(lakeRemovalWords(two, told)).toBe(
      'Its answers go with it: how it was. The rest of your post stays.',
    );
    const accident = {
      ...only,
      sheet: { ...only.sheet, scalars: { ...only.sheet.scalars, accident: {} } },
    };
    expect(lakeRemovalWords(two, accident as typeof only)).toMatch(/^Its answers go/);
  });

  it('says the GPS track goes', () => {
    const tracked = { ...only, activityId: 'a1' };
    expect(lakeRemovalWords({ ...two, body: 'Cold.' }, tracked)).toBe(
      'Its GPS track leaves this post too. Your words stay, and so does the rest of your post.',
    );
  });

  it('is a change of lake for the only one, which keeps its answers', () => {
    expect(lakeRemovalWords(post, told)).toBe(lakeChangeWords(post, told));
  });

  it('says the photos stay', () => {
    expect(lakeRemovalWords(two, { ...only, photos: [photo] })).toMatch(
      /^Its photos stay in this post: one taken/,
    );
  });
});

describe('refusals', () => {
  it('mark the sections a Report needs, and nothing for the lake or the pool', () => {
    expect([...gapsFor(refusals, 'a')].sort()).toEqual(['howWasIt', 'iceAndSurface']);
    expect(gapsFor(refusals, 'b').size).toBe(0);
    // Who went in is asked in its own section, which isn't one of the counted ones.
    expect(needsAccidentWho(refusals, 'a')).toBe(false);
    const who = [{ reportId: 'a', gaps: ['accidentWho'] }] as ReportRefusal[];
    expect(needsAccidentWho(who, 'a')).toBe(true);
    expect(needsAccidentWho(who, 'b')).toBe(false);
    expect(gapsFor(who, 'a').size).toBe(0);
    // One with something to put right is opened, and never marked *Needed*.
    const long = [{ reportId: 'a', gaps: [], sections: ['access' as const], message: '' }];
    expect(gapsFor(long, 'a').size).toBe(0);
    expect([...sectionsToOpen(long, 'a')]).toEqual(['access']);
    expect(sectionsToOpen(long, 'b').size).toBe(0);
  });

  it('still say what still holds, in today’s words, and nothing new', () => {
    const now = (reportId: string, gaps: ReportRefusal['gaps'], message = 'Now.') => ({
      reportId,
      gaps,
      message,
    });
    expect(
      stillRefused(refusals, [
        now('', [], 'Say where a photo is from.'),
        now('a', ['howWasIt']),
        now('b', ['howWasIt']),
      ]).map((r) => r.message),
    ).toEqual(['Say where a photo is from.', 'Now.']);
    expect(stillRefused(refusals, [now('a', ['endTime']), now('a', [])])).toEqual([]);
    expect(stillRefused(refusals, [])).toEqual([]);
    // Two with nothing missing are the same only when they're about the same place.
    const line = { ...now('a', []), sections: ['access' as const] };
    expect(stillRefused([line], [line])).toEqual([line]);
    expect(stillRefused([line], [now('a', [])])).toEqual([]);
  });

  it('count every gap, and one for a refusal with none', () => {
    expect(missingCount(refusals)).toBe(4);
    expect(missingCount([])).toBe(0);
  });

  it('name the lake only when the Post has several', () => {
    expect(refusalMessage(refusals, 1)).toBe('Add how it was.');
    // More than one thing to say of one lake, and its photos, is still one lake.
    expect(refusalMessage(refusals, 2)).toBe('Mascoma Lake: Add how it was.');
    expect(refusalMessage([refusals[1] as ReportRefusal], 2)).toBe('Pick the lake.');
    expect(refusalMessage([], 1)).toBe('');
  });
});

describe('several lakes short of an answer', () => {
  const second: ReportRefusal = {
    reportId: 'b',
    bodyName: 'Goose Pond',
    gaps: ['endTime'],
    message: 'Add when you looked.',
  };

  it('are counted beside Post, before the first of them', () => {
    expect(refusalMessage([...refusals, second], 3)).toBe(
      '2 reports still need something. Mascoma Lake: Add how it was.',
    );
  });

  it('are said in the tabs’ order, whatever order they were added in, the photos’ first', () => {
    const tabs = [{ id: 'b' }, { id: 'a' }];
    expect(inTabOrder([...refusals, second], tabs).map((r) => r.reportId)).toEqual([
      '',
      'b',
      'a',
      'a',
    ]);
  });

  it('are each counted on their own tab, and one that’s only to put right is one', () => {
    expect(answersNeeded(refusals, 'a')).toBe(3);
    expect(answersNeeded([{ reportId: 'a', gaps: [], message: '' }], 'a')).toBe(1);
    expect(answersNeeded(refusals, 'c')).toBe(0);
  });

  it('counts all a report with no lake yet needs, so the number never goes up as it’s answered', () => {
    const post = openPostSheet('page', {}, NOW, () => 'r1');
    const needed = (p: PostSheet) => answersNeeded(standingRefusals(p, NOW), 'r1');
    expect(needed(post)).toBe(6);
    const onLake = {
      ...post,
      reports: post.reports.map((r) => ({ ...r, sheet: { ...r.sheet, waterBodyId: 'b1' } })),
    };
    expect(needed(onLake)).toBe(5);
  });
});

const withLakeOn = (post: PostSheet): PostSheet => ({
  ...post,
  reports: post.reports.map((r) => ({ ...r, sheet: { ...r.sheet, waterBodyId: 'b1' } })),
});

describe('which of the three at the top a refusal marks (D783)', () => {
  it('tells two of them apart, though they’re one section', () => {
    const post = withLakeOn(openPostSheet('page', {}, NOW, () => 'r1'));
    const refusals = standingRefusals(post, NOW);
    expect([...topGapsFor(refusals, 'r1')]).toEqual(['howSeen', 'quality', 'audience']);
    expect(gapsFor(refusals, 'r1')).toEqual(
      new Set(['observedFrom', 'howWasIt', 'endTime', 'iceAndSurface']),
    );
    expect(topGapsFor(refusals, 'another')).toEqual(new Set());
  });
});

describe('the meter', () => {
  it('lights what is answered, then what a refusal needs, within ten', () => {
    expect(meterCells(3, 2)).toEqual([
      'on',
      'on',
      'on',
      'need',
      'need',
      'off',
      'off',
      'off',
      'off',
      'off',
    ]);
    expect(meterCells(12, 3).every((c) => c === 'on')).toBe(true);
    expect(meterCells(-1, -1).every((c) => c === 'off')).toBe(true);
    expect(meterCells(9, 5).filter((c) => c === 'need')).toHaveLength(1);
  });

  it('counts, and never says ready (D3)', () => {
    for (let n = 0; n <= 10; n++) {
      expect(meterLabel(n)).toBe(`${n} of 10 questions answered`);
      expect(meterLabel(n)).not.toMatch(/ready|safe|good to go/i);
    }
  });
});

describe('the fold', () => {
  it('keeps the minimum-set questions open and folds the rest, once', () => {
    const sheet = emptySheet(NOW, 'b1');
    const folded = defaultFold(sheet);
    for (const s of SHEET_SECTIONS) expect(folded?.collapsed[s]).toBe(!OPEN_BY_DEFAULT.has(s));
    expect(defaultFold(folded ?? sheet)).toBeNull();
  });

  it('opens what a refusal needs, and leaves an open sheet as it is', () => {
    const folded = defaultFold(emptySheet(NOW, 'b1')) ?? emptySheet(NOW);
    const opened = openGaps(folded, new Set(['endTime']));
    expect(opened.collapsed.endTime).toBe(false);
    expect(opened.collapsed.snow).toBe(true);
    expect(openGaps(opened, new Set(['endTime']))).toBe(opened);
  });
});

describe('lakes', () => {
  it('sets a Report’s lake through the reducer', () => {
    const post = openPostSheet('page', {}, NOW, mint);
    const id = post.reports[0]?.id ?? '';
    const next = setReportBody(post, id, { waterBodyId: 'b1', name: 'Mascoma Lake' });
    expect(next.reports[0]?.bodyName).toBe('Mascoma Lake');
    expect(next.reports[0]?.sheet.waterBodyId).toBe('b1');
    expect(next.dirty).toBe(true);
  });

  it('keeps the bay a lake was found by, until it’s picked another way or comes off', () => {
    const post = openPostSheet('page', {}, NOW, mint);
    const id = post.reports[0]?.id ?? '';
    const lake = { waterBodyId: 'b1', name: 'Mascoma Lake' };
    const found = setReportBody(post, id, { ...lake, bayId: 's1' });
    const bay = (p: PostSheet) => p.reports[0]?.bayId;
    expect(bay(found)).toBe('s1');
    // It's where the map opens, and no answer: nothing on the report says it.
    expect(JSON.stringify(found.reports[0]?.sheet)).not.toContain('s1');
    expect(JSON.stringify(toPostDraft(found, 'draft', NOW))).not.toContain('s1');
    for (const off of [
      setReportBody(found, id, lake),
      setReportBody(found, id, { waterBodyId: 'b2', name: 'Morey Pond' }),
      removeLake(found, id, mint),
      withoutNoLake(found, 'b1'),
    ])
      expect('bayId' in (off.reports[0] ?? {})).toBe(false);
  });

  it('removes one of several lakes; off the only one, the answers and photos stay for the next lake', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    const photo = { id: 'ph1', fullUri: 'f', thumbUri: 't', placeOnMap: false };
    const answered = {
      ...post,
      reports: [
        {
          ...first,
          photos: [photo],
          sheet: sheetReducer(first.sheet, {
            type: 'select',
            field: 'quality',
            key: 'good',
            value: 'good',
          }),
        },
      ],
    };
    const restarted = removeLake(answered, first.id, mint);
    expect(restarted.reports).toHaveLength(1);
    expect(restarted.reports[0]?.sheet.waterBodyId).toBeUndefined();
    expect(restarted.reports[0]?.photos).toEqual([photo]);
    expect(restarted.reports[0]?.sheet.fields.quality.chips).toHaveLength(1);
    expect(restarted.reports[0]?.bodyName).toBeUndefined();
    expect(restarted.reports[0]?.id).not.toBe(first.id);
    expect(restarted.reports[0]?.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(restarted.dirty).toBe(true);

    const two = {
      ...answered,
      reports: [...answered.reports, { ...first, id: 'second', photos: [] }],
    };
    const one = removeLake(two, 'second', mint);
    expect(one.reports.map((r) => r.id)).toEqual([first.id]);
    expect(one.photos).toBe(two.photos);
    expect(removeLake(answered, 'missing', mint)).toBe(answered);
    expect(removeLake(two, 'missing', mint)).toBe(two);
  });

  it('keeps a removed lake’s photos in the pool when other lakes stay, un-placed', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    const pinned = {
      id: 'ph1',
      fullUri: 'f1',
      thumbUri: 't1',
      coord: { lat: 43.6, lng: -72.1 },
      placeOnMap: true,
    };
    const loose = { id: 'ph2', fullUri: 'f2', thumbUri: 't2', placeOnMap: false };
    const pooled = { id: 'ph0', fullUri: 'f0', thumbUri: 't0', placeOnMap: false };
    const two: PostSheet = {
      ...post,
      photos: [pooled],
      reports: [first, { ...first, id: 'second', photos: [pinned, loose] }],
    };
    const one = removeLake(two, 'second', mint);
    expect(one.reports.map((r) => r.id)).toEqual([first.id]);
    expect(one.photos).toEqual([
      pooled,
      { ...pinned, placeOnMap: false, unplacedByApp: true },
      loose,
    ]);
    expect(one.dirty).toBe(true);
    // A sheet from before the pool gets one.
    const { photos: _none, ...prePool } = two;
    expect(removeLake(prePool, 'second', mint).photos).toEqual([
      { ...pinned, placeOnMap: false, unplacedByApp: true },
      loose,
    ]);
  });

  it('un-places the only lake’s photos when it goes, so a re-pick never posts the old pins', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    const pinned = {
      id: 'ph1',
      fullUri: 'f',
      thumbUri: 't',
      coord: { lat: 43.6, lng: -72.1 },
      placeOnMap: true,
    };
    const placed = { ...post, reports: [{ ...first, photos: [pinned] }] };
    const restarted = removeLake(placed, first.id, mint);
    const id = restarted.reports[0]?.id ?? '';
    expect(restarted.reports[0]?.photos).toEqual([
      { ...pinned, placeOnMap: false, unplacedByApp: true },
    ]);
    const repicked = setReportBody(restarted, id, { waterBodyId: 'b2', name: 'Morey Pond' });
    expect(repicked.reports[0]?.photos.every((ph) => !ph.placeOnMap)).toBe(true);
  });

  it('un-places a Report’s photos when its lake changes, and keeps them on a re-pick of the same', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    const pinned = { id: 'ph1', fullUri: 'f', thumbUri: 't', placeOnMap: true };
    const placed = { ...post, reports: [{ ...first, photos: [pinned] }] };
    const same = setReportBody(placed, first.id, { waterBodyId: 'b1', name: 'Mascoma Lake' });
    expect(same.reports[0]?.photos).toEqual([pinned]);
    const other = setReportBody(placed, first.id, { waterBodyId: 'b2', name: 'Morey Pond' });
    expect(other.reports[0]?.photos).toEqual([
      { ...pinned, placeOnMap: false, unplacedByApp: true },
    ]);
  });
});

describe('an id that is no lake’s', () => {
  it('comes off the reports on it, leaving what was said and the other lakes as they were', () => {
    const one = openPostSheet('body', { waterBodyId: 'nonsense', bodyName: 'Nowhere' }, NOW, mint);
    const bad = one.reports[0] as PostSheet['reports'][number];
    const answered = {
      ...bad,
      coord: { lat: 43.6, lng: -72.1 },
      sheet: sheetReducer(bad.sheet, {
        type: 'setScalar',
        key: 'conditions',
        value: { skyCondition: 'clear' },
      }),
      photos: [
        { id: 'p', coord: { lat: 43.6, lng: -72.1 }, placedOnMap: true } as unknown as DraftPhoto,
      ],
    };
    const good = { ...bad, id: 'good', sheet: { ...bad.sheet, waterBodyId: 'b1' } };
    const post = { ...one, title: 'Kept', dirty: true, reports: [answered, good] };
    const next = withoutNoLake(post, 'nonsense');
    expect(next).toMatchObject({ title: 'Kept', dirty: true, draftId: one.draftId });
    const [off, other] = next.reports;
    expect(off?.sheet.waterBodyId).toBeUndefined();
    expect(off).not.toHaveProperty('bodyName');
    expect(off).not.toHaveProperty('coord');
    expect(off?.sheet.scalars).toEqual(answered.sheet.scalars);
    expect(off?.photos.map((p) => p.id)).toEqual(['p']);
    expect(other).toBe(good);
    expect(withoutNoLake(next, 'nonsense')).toBe(next);
  });
});

describe('the lakes on a post', () => {
  const on = () =>
    openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, mint);
  const morey = { waterBodyId: 'b2', name: 'Lake Morey' };

  it('names each once, in the order of the day', () => {
    const post = withLake(on(), morey, NOW + 60_000, mint);
    const again = { ...post, reports: [...post.reports, { ...on().reports[0], id: 'again' }] };
    expect(lakesOf(again as PostSheet)).toEqual(['Mascoma Lake', 'Lake Morey']);
    expect(lakesOf(openPostSheet('page', {}, NOW, mint))).toEqual([]);
  });

  it('leaves a post with no room as it is, and still answers one waiting for its lake', () => {
    let full = on();
    while (full.reports.length < POST_MAX_REPORTS) full = withLake(full, morey, NOW, mint);
    expect(withLake(full, morey, NOW, mint)).toBe(full);
    const { waterBodyId: _id, ...sheet } = (full.reports[3] as SheetReport).sheet;
    const reports = full.reports.map((r, i) => (i === 3 ? { ...r, sheet } : r));
    const answered = withLake({ ...full, reports }, morey, NOW, mint);
    expect(answered.reports).toHaveLength(POST_MAX_REPORTS);
    expect(answered.reports[3]?.sheet.waterBodyId).toBe('b2');
  });

  it('puts another lake beside the ones there', () => {
    const post = on();
    const next = withLake(post, morey, NOW, mint);
    expect(next.reports[0]).toBe(post.reports[0]);
    expect(reportOnLake(next, 'b2')).toBe(next.reports[1]);
    expect(reportOnLake(next, 'b2')?.bodyName).toBe('Lake Morey');
    expect(reportOnLake(post, 'b2')).toBeUndefined();
    expect(next.dirty).toBe(true);
  });

  it('gives it to a stop still waiting for its lake, with what that says already', () => {
    const blank = openPostSheet('page', {}, NOW, mint);
    const next = withLake({ ...blank, title: 'Typed' }, morey, NOW, mint);
    expect(next.reports).toHaveLength(1);
    expect(next.title).toBe('Typed');
    expect(next.reports[0]?.id).toBe(blank.reports[0]?.id);
    expect(lakesOf(next)).toEqual(['Lake Morey']);
  });
});

describe('where someone went through, when the lake changes', () => {
  it('goes with the other lake, and stays on a re-pick of the same', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Example Pond' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    const spot = { coord: { lat: 43.65, lng: -72.32 }, key: 'pin-1' };
    const picked = { ...post, reports: [withSpot(first, spot)] };
    const at = (p: PostSheet) => spotOf(p.reports[0] as PostSheet['reports'][number]);
    expect(
      at(setReportBody(picked, first.id, { waterBodyId: 'b1', name: 'Example Pond' })),
    ).toEqual(spot);
    expect(
      at(setReportBody(picked, first.id, { waterBodyId: 'b2', name: 'Sample Lake' })),
    ).toBeUndefined();
  });
});

describe('a lake change and back, with the photos re-placed after each (D478)', () => {
  const crystal = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-72.16, 43.63],
        [-72.11, 43.63],
        [-72.11, 43.65],
        [-72.16, 43.65],
        [-72.16, 43.63],
      ],
    ],
  };
  const elsewhere = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-71.0, 44.0],
        [-70.9, 44.0],
        [-70.9, 44.1],
        [-71.0, 44.1],
        [-71.0, 44.0],
      ],
    ],
  };
  const T = NOW - 3_600_000;
  const track = Array.from({ length: 81 }, (_, i) => ({
    lat: 43.64,
    lng: -72.145 + i * 0.00025,
    timestamp: T + i * 10_000,
  }));
  const at = (ms: number) => ({ lat: 43.64, lng: -72.145 + ((ms - T) / 10_000) * 0.00025 });
  const outlines: Record<string, typeof crystal> = { b1: crystal, b2: elsewhere };
  const base = (id: string, over: Partial<DraftPhoto>): DraftPhoto => ({
    id,
    fullUri: `${id}:f`,
    thumbUri: `${id}:t`,
    placeOnMap: true,
    ...over,
  });
  // Placed on Crystal by the track, by hand, by its own location; and one taken off the map.
  const photos: DraftPhoto[] = [
    base('track', {
      takenAtMs: T + 400_000,
      takenAtExact: true,
      coord: at(T + 400_000),
      placement: 'track',
    }),
    base('hand', { coord: { lat: 43.635, lng: -72.12 }, placement: 'hand' }),
    base('own', { coord: { lat: 43.645, lng: -72.13 } }),
    base('off', { coord: at(T + 200_000), placeOnMap: false, placement: 'off' }),
    // Taken off on an earlier build, whose chip wrote no `off`: its own location kept, on the water.
    base('earlier', { coord: { lat: 43.642, lng: -72.125 }, placeOnMap: false }),
  ];
  /** What the sheet does after a lake change: run the placer against what the tab holds. */
  const settle = (post: PostSheet): PostSheet => {
    const r = post.reports[0];
    if (!r) throw new Error('no report');
    const lake = r.sheet.waterBodyId ?? '';
    return placeAlongTracks(post, [reportCandidate(r, { polygon: outlines[lake], track })]);
  };

  it('comes back on the lake it was placed on: the track’s, the hand’s point, its own; off stays off, an earlier build’s too', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Crystal Lake' }, NOW, mint);
    const first = post.reports[0];
    if (!first) throw new Error('no report');
    const start: PostSheet = { ...post, reports: [{ ...first, photos }] };
    const away = settle(setReportBody(start, first.id, { waterBodyId: 'b2', name: 'Elsewhere' }));
    // On the other lake nothing is placed: none of their points is on its water.
    expect(away.reports[0]?.photos.map((p) => p.placeOnMap)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    // The change marks what it unplaced as the app's; the author's take-offs stay unmarked.
    expect(away.reports[0]?.photos.map((p) => p.unplacedByApp === true)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    const back = settle(setReportBody(away, first.id, { waterBodyId: 'b1', name: 'Crystal Lake' }));
    const [t, h, o, off, earlier] = back.reports[0]?.photos ?? [];
    expect(t).toMatchObject({ placeOnMap: true, placement: 'track', coord: at(T + 400_000) });
    // The hand pin at the author's own point, never the track's.
    expect(h).toEqual(photos[1]);
    expect(o).toEqual(photos[2]);
    // Taken off the map by the author: stays off, whatever the track says.
    expect(off).toEqual(photos[3]);
    // An earlier build's take-off: nothing shows the app unplaced it, so it is never placed again.
    expect(earlier).toEqual(photos[4]);
    expect(settle(start).reports[0]?.photos[4]).toEqual(photos[4]);
  });
});

describe('the status line', () => {
  it('says what is kept where, and never claims more', () => {
    expect(savedState({ editing: true, persistedAt: 1, online: true, now: NOW })).toEqual({
      tone: 'hollow',
      text: 'Editing the published report',
      // A phone's title already says it is an edit.
      short: null,
    });
    expect(savedState({ editing: false, persistedAt: null, online: true, now: NOW }).text).toBe(
      'Not saved yet',
    );
    expect(savedState({ editing: false, persistedAt: NOW, online: false, now: NOW })).toEqual({
      tone: 'warn',
      text: 'Offline · saved on this device',
      short: 'Offline',
    });
    expect(savedState({ editing: false, persistedAt: NOW, online: true, now: NOW }).text).toBe(
      'Saved on this device · just now',
    );
  });

  it('ages in words', () => {
    expect(ago(NOW, NOW)).toBe('just now');
    expect(ago(NOW - 60_000, NOW)).toBe('1 min ago');
    expect(ago(NOW - 5 * 60_000, NOW)).toBe('5 min ago');
    expect(ago(NOW - 60 * 60_000, NOW)).toBe('1 hr ago');
    expect(ago(NOW - 3 * 3600_000, NOW)).toBe('3 hr ago');
    expect(ago(NOW + 5000, NOW)).toBe('just now');
  });
});
