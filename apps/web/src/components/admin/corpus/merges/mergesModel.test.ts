import { describe, expect, it } from 'vitest';

import { validateBodiesSearch } from '../../bodies/bodiesSearch';
import { BOARD_LANES } from '../corpusBoardFixtures';
import { sidebarLanes } from '../useCorpusSidebar';
import { mergeMapScene } from './mergeMapScene';
import {
  CRYSTAL_LEAD,
  GONE,
  MASCOMA_BY_SARAH,
  MASCOMA_DONE,
  MASCOMA_OUTLINE,
  MASCOMA_RIDGE,
  MASCOMA_THIN,
  SUNAPEE_CRACK,
  SUNAPEE_ERASED,
  THIN_SHAPES,
  ZONE,
} from './mergesFixtures';
import {
  canUnmerge,
  countLine,
  drawnBy,
  ifUnmerged,
  lakeName,
  type MergeView,
  overlapPct,
  pinFacts,
  pinNow,
  receiptOf,
  seasonChoices,
  seasonEndDay,
  shortName,
  stateCell,
  subAreaOf,
  townOf,
  typesLine,
  typeWord,
  unmergeWhat,
  whenCell,
} from './mergesModel';
import {
  HAZARD_MERGES_LANE,
  mergeSeasonOf,
  mergesListKey,
  mergesQueryOf,
  mergesSearchFor,
} from './mergesSearch';

const CURRENT = 2026;
const ID = 'k17a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';

describe('the lane’s place', () => {
  it('reads only its own lane, a past winter, a known tab and an id', () => {
    expect(mergesQueryOf({ lane: 'name-conflicts' }, CURRENT)).toBeNull();
    expect(mergesQueryOf({ lane: HAZARD_MERGES_LANE }, CURRENT)).toEqual({
      season: null,
      tab: null,
      item: null,
    });
    expect(
      mergesQueryOf(
        { lane: HAZARD_MERGES_LANE, season: '2025', tab: 'unmerged', item: ID },
        CURRENT,
      ),
    ).toEqual({ season: 2025, tab: 'unmerged', item: ID });
    expect(
      mergesQueryOf({ lane: HAZARD_MERGES_LANE, tab: 'decided', item: 'nope' }, CURRENT),
    ).toEqual({ season: null, tab: null, item: null });
  });
  it('takes no winter from this one on, nor one past browsing, nor junk', () => {
    expect(mergeSeasonOf(2026, CURRENT)).toBeNull();
    expect(mergeSeasonOf(2027, CURRENT)).toBeNull();
    expect(mergeSeasonOf(1899, CURRENT)).toBeNull();
    expect(mergeSeasonOf('', CURRENT)).toBeNull();
    expect(mergeSeasonOf({}, CURRENT)).toBeNull();
    expect(mergeSeasonOf(2024, CURRENT)).toBe(2024);
  });
  it('writes defaults as no param, and keys the list by winter and tab', () => {
    expect(mergesSearchFor({ season: null, tab: null, item: null })).toEqual({
      lane: HAZARD_MERGES_LANE,
    });
    expect(mergesSearchFor({ season: 2025, tab: 'merged', item: ID })).toEqual({
      lane: HAZARD_MERGES_LANE,
      season: 2025,
      tab: 'merged',
      item: ID,
    });
    expect(mergesListKey({ season: null, tab: null, item: ID }, CURRENT)).toBe(
      mergesListKey({ season: 2026, tab: null, item: null }, CURRENT),
    );
  });
  it('is kept whole by the route’s validation, and a season means nothing elsewhere', () => {
    expect(
      validateBodiesSearch({ lane: HAZARD_MERGES_LANE, season: '2025', q: 'x', body: 'y' }),
    ).toEqual({ lane: HAZARD_MERGES_LANE, season: 2025 });
    expect(validateBodiesSearch({ lane: 'inactive', season: 2025 })).toEqual({ lane: 'inactive' });
    expect(validateBodiesSearch({ lane: HAZARD_MERGES_LANE, season: 2.5 })).toEqual({
      lane: HAZARD_MERGES_LANE,
    });
  });
});

describe('the sidebar', () => {
  it('puts *All season* after the task lanes for a reader of the corpus, uncounted', () => {
    const lanes = sidebarLanes(BOARD_LANES, {}, true);
    const at = lanes.findIndex((l) => l.id === HAZARD_MERGES_LANE);
    expect(lanes[at]).toEqual({
      id: HAZARD_MERGES_LANE,
      group: 'All season',
      label: 'Hazard merges',
      count: null,
    });
    expect(lanes[at - 1]?.group).toBe('Tasks');
    expect(sidebarLanes(BOARD_LANES, {}).some((l) => l.id === HAZARD_MERGES_LANE)).toBe(false);
  });
});

describe('a merge’s words', () => {
  it('names types, people, the lake and the overlap', () => {
    expect(typeWord('thin_ice')).toBe('Thin ice');
    expect(typeWord('made_up_kind')).toBe('made up kind');
    expect(shortName(null)).toBe('Not on record');
    expect(shortName(GONE)).toBe('Deleted Skater');
    expect(shortName(MASCOMA_THIN.kept?.by ?? null)).toBe('Rob');
    expect(overlapPct(0.736)).toBe(74);
    expect(overlapPct(null)).toBeNull();
    expect(lakeName(MASCOMA_THIN)).toBe('Mascoma Lake');
    expect(lakeName({ ...MASCOMA_THIN, lake: null })).toBe('A lake not on record');
    expect(subAreaOf(MASCOMA_THIN)).toBe('North basin');
    expect(subAreaOf(CRYSTAL_LEAD)).toBeNull();
  });
  it('names the town the hazard is in as *Enfield, NH*, or none (Co43)', () => {
    expect(townOf(MASCOMA_THIN)).toBe('Enfield, NH');
    // A list row carries no town; the item says none when no town holds the point.
    expect(townOf(CRYSTAL_LEAD)).toBeNull();
    expect(townOf({ ...MASCOMA_THIN, town: null })).toBeNull();
    expect(townOf({ ...MASCOMA_THIN, town: { name: 'Enfield', state: '' } })).toBe('Enfield');
    expect(townOf({ ...MASCOMA_THIN, town: { name: ' ', state: 'NH' } })).toBeNull();
  });
  it('says both types when the pins differ', () => {
    expect(typesLine(MASCOMA_THIN)).toBe('Thin ice');
    const mixed: MergeView = {
      ...MASCOMA_THIN,
      folded: { ...(MASCOMA_THIN.folded as NonNullable<MergeView['folded']>), type: 'open_water' },
    };
    expect(typesLine(mixed)).toBe('Thin ice + Open water / lead');
    expect(typesLine(SUNAPEE_ERASED)).toBe('Wet / working crack');
    expect(typesLine({ ...SUNAPEE_ERASED, kept: null, folded: SUNAPEE_CRACK.folded })).toBe(
      'Wet / working crack',
    );
    expect(typesLine({ ...SUNAPEE_ERASED, kept: null })).toBe('');
  });
  it('draws each state’s cell', () => {
    expect(stateCell(MASCOMA_THIN)).toEqual({ word: 'Merged', line: '3 confirms', by: null });
    expect(stateCell(SUNAPEE_ERASED).line).toBe('Pin erased');
    expect(stateCell(MASCOMA_BY_SARAH)).toMatchObject({ word: 'Unmerged', line: 'Sarah' });
    expect(
      stateCell({ ...MASCOMA_THIN, state: { kind: 'unmerged', by: null, at: null, reason: null } })
        .line,
    ).toBe('Not on record');
    expect(stateCell({ ...MASCOMA_THIN, kept: null }).line).toBe('0 confirms');
  });
  it('says times in the viewer’s zone, and the season’s end as a named day', () => {
    expect(whenCell(MASCOMA_THIN.mergedAt, ZONE)).toEqual({ day: 'Tue 13 Oct', time: '08:52' });
    expect(seasonEndDay(2025)).toBe('1 Jul');
  });
  it('says the count line, capped and empty', () => {
    expect(countLine(null)).toBe('Folded automatically when two pins overlap');
    expect(countLine({ count: 0, capped: false })).toBe(
      'No merges yet · folded automatically when two pins overlap',
    );
    expect(countLine({ count: 1, capped: false })).toMatch(/^1 merge · /);
    expect(countLine({ count: 1000, capped: true })).toMatch(/^1,000\+ merges · /);
  });
  it('offers Unmerge only on a pair still merged, both on record, to one who may', () => {
    expect(canUnmerge(MASCOMA_THIN, true)).toBe(true);
    expect(canUnmerge(MASCOMA_THIN, false)).toBe(false);
    expect(canUnmerge(MASCOMA_DONE, true)).toBe(false);
    expect(canUnmerge(SUNAPEE_ERASED, true)).toBe(false);
    // The kept pin erased: the folded one is inside a pin nobody sees, and can still come out.
    expect(canUnmerge({ ...MASCOMA_THIN, kept: null }, true)).toBe(true);
    expect(canUnmerge({ ...MASCOMA_THIN, kept: null, keptId: null }, true)).toBe(false);
  });
  it('names a lake no longer listed as such', () => {
    expect(
      lakeName({
        ...MASCOMA_THIN,
        lake: { ...(MASCOMA_THIN.lake as NonNullable<MergeView['lake']>), name: null },
      }),
    ).toBe('A lake no longer listed');
  });
});

describe('what unmerging does, from each pin’s state', () => {
  const thin = MASCOMA_THIN;
  const kept = thin.kept as NonNullable<typeof thin.kept>;
  const folded = thin.folded as NonNullable<typeof thin.folded>;
  const LEFT = Date.UTC(2026, 10, 2, 17);
  /** The states a pin can be in that keep it off the map on its own, and how each is said. */
  const OFF = [
    ['hidden', { hidden: true }, 'hidden by a moderator'],
    ['withdrawn', { withdrawn: true }, 'withdrawn by its author'],
    ['archived', { status: 'archived', leftLakeAt: LEFT }, 'off the map since 2 Nov'],
    ['archived, no date', { status: 'archived', leftLakeAt: null }, 'archived'],
  ] as const;
  const values = (v: MergeView) => ifUnmerged(v, CURRENT, ZONE).map((f) => f.value);

  it.each(OFF)(
    'a folded pin %s: its outline comes off the map, and the words say so',
    (_, off, why) => {
      const view = { ...thin, folded: { ...folded, ...off } } as MergeView;
      expect(values(view)).toEqual([
        'Only Rob’s pin',
        `Pat’s outline comes off the map (their pin is ${why}): where only it reached is no longer marked`,
        'Stay on Rob’s pin',
        'Won’t be folded together again',
      ]);
      expect(receiptOf(view, CURRENT).description).toBe(
        'Only Rob’s pin is on the map; Pat’s outline came off',
      );
      expect(unmergeWhat(view, CURRENT)).toBe(
        'Only Rob’s pin stays on the map; Pat’s outline comes off. They won’t be folded again.',
      );
    },
  );

  it.each(OFF)('a kept pin %s: the folded pin goes on the map on its own', (_, off) => {
    const view = { ...thin, kept: { ...kept, ...off } } as MergeView;
    expect(values(view)).toEqual([
      'Only Pat’s pin',
      'Nothing comes off: Pat’s outline goes on the map as Pat’s pin',
      'Stay on Rob’s pin',
      'Won’t be folded together again',
    ]);
    expect(receiptOf(view, CURRENT).description).toBe('Pat’s pin is back on the map');
    expect(unmergeWhat(view, CURRENT)).toBe(
      'Pat’s pin goes back on the map on its own, and they won’t be folded again.',
    );
    expect(pinNow(view, 'folded', CURRENT, ZONE)).toBe('Inside Rob’s pin, which isn’t on the map');
  });

  it('a kept pin erased: the folded pin is inside nothing on the map, and comes back alone', () => {
    const view = { ...thin, kept: null } as MergeView;
    expect(pinNow(view, 'folded', CURRENT, ZONE)).toBe('Inside an erased pin, so not on the map');
    expect(values(view)).toEqual([
      'Only Pat’s pin',
      'Nothing comes off: Pat’s outline goes on the map as Pat’s pin',
      'Went with the erased pin',
      'Won’t be folded together again',
    ]);
    expect(receiptOf(view, CURRENT).description).toBe('Pat’s pin is back on the map');
  });

  it('neither drawn: nothing on the map changes', () => {
    const view = {
      ...thin,
      kept: { ...kept, hidden: true },
      folded: { ...folded, withdrawn: true },
    } as MergeView;
    expect(values(view).slice(0, 2)).toEqual([
      'Neither pin is drawn',
      'Nothing on the map changes',
    ]);
    expect(receiptOf(view, CURRENT).description).toBe('Both pins stand apart on the record');
    expect(unmergeWhat(view, CURRENT)).toBe(
      'Neither pin is drawn after; they stand apart on the record and won’t be folded again.',
    );
  });

  it('both drawn, and a past winter', () => {
    expect(unmergeWhat(thin, CURRENT)).toBe(
      'Both pins go back on the map apart, and won’t be folded again.',
    );
    expect(unmergeWhat(MASCOMA_RIDGE, CURRENT)).toBe(
      'They stand apart on the record, and won’t be folded again.',
    );
  });
});

describe('a pin’s facts', () => {
  it('while merged this winter', () => {
    expect(pinFacts(MASCOMA_THIN, 'kept', CURRENT, ZONE)).toEqual([
      { label: 'First seen', value: 'Sun 11 Oct · 07:40' },
      { label: 'Confirms', value: '3, all on this pin' },
      { label: 'Now', value: 'On the map, both outlines as one' },
    ]);
    expect(pinFacts(MASCOMA_THIN, 'folded', CURRENT, ZONE)).toEqual([
      { label: 'Seen', value: 'Tue 13 Oct · 08:52' },
      { label: 'Confirms', value: 'None of its own' },
      { label: 'Now', value: 'Inside Rob’s pin' },
    ]);
  });
  it('once apart', () => {
    expect(pinFacts(MASCOMA_DONE, 'kept', CURRENT, ZONE).map((f) => f.value)).toEqual([
      'Sun 11 Oct · 07:40',
      '3',
      'On the map, its own outline',
    ]);
    expect(pinNow(MASCOMA_DONE, 'folded', CURRENT, ZONE)).toBe('Back on the map as its own pin');
  });
  it('on a past winter: the kept pin off the map since 1 July, the folded inside it', () => {
    expect(pinFacts(MASCOMA_RIDGE, 'kept', CURRENT, ZONE).map((f) => f.value)).toEqual([
      'Mon 9 Feb · 08:15',
      '5',
      'Off the map since 1 Jul',
    ]);
    expect(pinNow(MASCOMA_RIDGE, 'folded', CURRENT, ZONE)).toBe('Inside Rob’s pin');
  });
  it('healed, hidden, withdrawn and erased', () => {
    const kept = MASCOMA_THIN.kept as NonNullable<MergeView['kept']>;
    const healed = {
      ...MASCOMA_THIN,
      kept: { ...kept, status: 'archived' as const, leftLakeAt: MASCOMA_THIN.mergedAt },
    };
    expect(pinNow(healed, 'kept', CURRENT, ZONE)).toBe('Off the map since 13 Oct');
    expect(pinNow({ ...MASCOMA_THIN, kept: { ...kept, hidden: true } }, 'kept', CURRENT)).toBe(
      'Hidden from skaters by a moderator',
    );
    expect(pinNow({ ...MASCOMA_THIN, kept: { ...kept, withdrawn: true } }, 'kept', CURRENT)).toBe(
      'Withdrawn by its author',
    );
    expect(pinFacts(SUNAPEE_ERASED, 'folded', CURRENT, ZONE)).toEqual([
      { label: 'Seen', value: 'Sun 25 Jan · 09:18' },
      { label: 'Now', value: 'Nothing left to unmerge' },
    ]);
    expect(pinFacts({ ...SUNAPEE_ERASED, kept: null }, 'kept', CURRENT)).toEqual([
      { label: 'Now', value: 'Erased after its author withdrew it' },
    ]);
    expect(pinNow(SUNAPEE_ERASED, 'folded', CURRENT)).toBe('Nothing left to unmerge');
  });
});

describe('the merge and what unmerging does', () => {
  it('names whose drawing set it off, unless the account is gone', () => {
    expect(drawnBy(MASCOMA_THIN)).toBe('as Pat drew it');
    expect(drawnBy(SUNAPEE_CRACK)).toBe('as it was drawn');
    // An older report arriving late is kept, and its own drawing set the merge off.
    expect(drawnBy({ ...MASCOMA_THIN, triggeredBy: 'kept' })).toBe('as Rob drew it');
    // A row from before the trigger was recorded: never a guess.
    expect(drawnBy({ ...MASCOMA_THIN, triggeredBy: null })).toBe('as it was drawn');
  });
  it('this winter, and a past one', () => {
    expect(ifUnmerged(MASCOMA_THIN, CURRENT).map((f) => f.value)).toEqual([
      'Both pins, apart',
      'Nothing comes off: Pat’s outline comes back as Pat’s pin',
      'Stay on Rob’s pin',
      'Won’t be folded together again',
    ]);
    expect(ifUnmerged(MASCOMA_RIDGE, CURRENT).map((f) => f.value)).toEqual([
      'Neither comes back: last season’s pins left it on 1 Jul',
      'Counts Pat’s pin on its own when it’s next computed',
      'Stay on Rob’s pin',
    ]);
    expect(ifUnmerged({ ...MASCOMA_RIDGE, folded: null }, CURRENT)[1]?.value).toBe(
      'Counts the second’s pin on its own when it’s next computed',
    );
  });
  it('the receipt', () => {
    expect(receiptOf(MASCOMA_THIN, CURRENT)).toEqual({
      title: 'Unmerged · Thin ice on Mascoma Lake',
      description: 'Both pins are back on the map',
    });
    expect(receiptOf(MASCOMA_RIDGE, CURRENT).description).toBe(
      'Both pins stand apart on the record',
    );
    expect(
      receiptOf({ ...SUNAPEE_ERASED, kept: null, folded: SUNAPEE_CRACK.folded }, CURRENT).title,
    ).toBe('Unmerged · Wet / working crack on Lake Sunapee');
  });
  it('offers this winter and the four before it', () => {
    expect(seasonChoices(CURRENT)).toEqual([2026, 2025, 2024, 2023, 2022]);
  });
});

describe('the map', () => {
  const names = { kept: 'Rob', folded: 'Pat' };
  it('draws the lake, what the map draws now, and each pin’s drawing, framed on the pins', () => {
    const scene = mergeMapScene({
      lake: MASCOMA_OUTLINE,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'merged',
      names,
    });
    // Told apart by line: the kept pin solid, the folded one dashed, the area as one in red.
    expect(scene?.scene.items.map((i) => [i.id, 'style' in i ? i.style : null])).toEqual([
      ['lake', 'body'],
      ['now:0', 'hazardArea'],
      ['folded', 'pinFolded'],
      ['kept', 'pin'],
    ]);
    expect(scene?.legend).toEqual([
      { label: 'Kept · Rob’s pin', stroke: { kind: 'outline', style: 'pin' } },
      { label: 'Folded in · Pat’s pin', stroke: { kind: 'outline', style: 'pinFolded' } },
      { label: 'On the map now · as one pin', stroke: { kind: 'plate', style: 'hazardArea' } },
    ]);
    // The reach takes in the lake; the frame is the pins'.
    const { frame, reach } = scene as NonNullable<typeof scene>;
    expect(reach !== null && reach.minLat <= frame.minLat && reach.maxLat >= frame.maxLat).toBe(
      true,
    );
    expect(frame.maxLng - frame.minLng).toBeLessThan(0.01);
  });
  it('apart: each pin’s own outline; a past winter: as it was shown', () => {
    const apart = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'apart',
      names,
    });
    // Both outlines solid, two shaded areas.
    expect(apart?.scene.items.map((i) => [i.id, 'style' in i ? i.style : null])).toEqual([
      ['now:0', 'hazardArea'],
      ['now:1', 'hazardArea'],
      ['folded', 'pin'],
      ['kept', 'pin'],
    ]);
    expect(apart?.legend).toEqual([
      { label: 'Rob’s pin · its own outline', stroke: { kind: 'outline', style: 'pin' } },
      { label: 'Pat’s pin · its own outline again', stroke: { kind: 'outline', style: 'pin' } },
      { label: 'On the map now · two pins', stroke: { kind: 'plate', style: 'hazardArea' } },
    ]);
    expect(apart?.reach).toBeNull();
    const then = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'then',
      names,
    });
    expect(then?.legend.map((l) => l.label)).toEqual([
      'Kept · Rob’s pin',
      'Folded in · Pat’s pin',
      'As it was shown · one pin',
    ]);
  });
  it('shades only what skaters see now: a hidden kept pin, or one pin of a pair apart', () => {
    const hidden = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'merged',
      names,
      shows: { kept: false, folded: true },
    });
    // The drawings stay as lines, for comparison; no area claims to be on the map.
    expect(hidden?.scene.items.map((i) => i.id)).toEqual(['folded', 'kept']);
    expect(hidden?.legend.map((l) => l.label)).toEqual([
      'Kept · Rob’s pin',
      'Folded in · Pat’s pin',
    ]);
    const oneApart = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'apart',
      names,
      shows: { kept: true, folded: false },
    });
    expect(oneApart?.scene.items.filter((i) => i.id.startsWith('now:'))).toHaveLength(1);
    expect(oneApart?.legend.at(-1)?.label).toBe('On the map now · one pin');
    // A past winter is as it was shown, whatever the pins are now.
    const then = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: THIN_SHAPES.folded,
      mode: 'then',
      names,
      shows: { kept: false, folded: false },
    });
    expect(then?.legend.at(-1)?.label).toBe('As it was shown · one pin');
  });
  it('an erased pin: its row dimmed with no layer, nothing of it drawn', () => {
    const erased = mergeMapScene({
      lake: null,
      kept: THIN_SHAPES.kept,
      folded: null,
      mode: 'merged',
      names,
    });
    expect(erased?.scene.items.map((i) => i.id)).toEqual(['now:0', 'kept']);
    expect(erased?.legend).toEqual([
      { label: 'Kept · Rob’s pin', stroke: { kind: 'outline', style: 'pin' } },
      { label: 'Folded in · erased, not drawn', stroke: { kind: 'none' } },
    ]);
  });
  it('draws nothing with no drawing to frame', () => {
    expect(
      mergeMapScene({ lake: MASCOMA_OUTLINE, kept: null, folded: null, mode: 'merged', names }),
    ).toBeNull();
    expect(
      mergeMapScene({
        lake: null,
        kept: { drawn: null, shown: null },
        folded: { drawn: null, shown: null },
        mode: 'apart',
        names,
      }),
    ).toBeNull();
  });
});
