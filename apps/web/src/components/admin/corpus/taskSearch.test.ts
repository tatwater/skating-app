import {
  CORPUS_PASS_LANE_TABS,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_LANES,
  isPassLane,
} from '@skating/core';
import { describe, expect, it } from 'vitest';

import { validateBodiesSearch } from '../bodies/bodiesSearch';
import { LANES, taskId } from './corpusFixtures';
import {
  anyTaskLaneById,
  firstOpenLane,
  openTotal,
  RETIRED_PASS_PAGES,
  TASK_LANE_LIST,
  TASK_LANES,
  taskLaneById,
} from './taskLanes';
import {
  isBodyRef,
  placeAfter,
  type TaskQuery,
  taskItemOf,
  taskListKey,
  taskQueryOf,
  taskSearchFor,
  taskTabOf,
} from './taskSearch';
import { onTheMapCount } from './words/corpusWords';

const ID = taskId('basin');
const BODY = 'k17bodybasin00000000000000000000';
const names = TASK_LANES.nameConflicts;
const classes = TASK_LANES.classConflicts;

describe('the task lanes, as data', () => {
  it('have an entry for every lane core builds, in core order, under Tasks or the pass', () => {
    expect(Object.keys(TASK_LANES).sort()).toEqual([...CORPUS_TASK_LANES].sort());
    expect(
      CORPUS_TASK_LANES.map((task) => {
        const l = TASK_LANES[task];
        return [l.task, l.id, l.group, l.label];
      }),
    ).toEqual([
      ['duplicates', 'duplicates', 'Tasks', 'Duplicates'],
      ['nameConflicts', 'name-conflicts', 'Tasks', 'Name conflicts'],
      ['classConflicts', 'class-conflicts', 'Tasks', 'Class conflicts'],
      ['orphanBays', 'orphan-bays', 'Tasks', 'Orphan bays'],
      ['chordRefits', 'chord-refits', 'Tasks', 'Chord re-fits'],
      ['placeNames', 'place-names', 'Tasks', 'Place names'],
      // B01-7d's, under the pass's own kicker (D301), the URL ids the design's (GR48).
      ['recurrence', 'recurrence', 'Pre-Season Pass', 'Recurrence'],
      ['promotion', 'promotion', 'Pre-Season Pass', 'Promotion candidates'],
      ['knownFeatures', 'known-features', 'Pre-Season Pass', 'Known features'],
    ]);
    // The sidebar holds the lanes whose handlers have landed (D300): B01-7b's joined with theirs,
    // B01-7c's with theirs, and B01-7d's three in the pass's group (shown as the season's pass is).
    expect(TASK_LANE_LIST.map((l) => l.task)).toEqual([
      'duplicates',
      'nameConflicts',
      'classConflicts',
      'orphanBays',
      'chordRefits',
      'placeNames',
      'recurrence',
      'promotion',
      'knownFeatures',
    ]);
  });

  it('give each lane its list width: the boards’ 420, Duplicates and Chord re-fits what their tabs need', () => {
    expect(Object.fromEntries(Object.values(TASK_LANES).map((l) => [l.task, l.listWidth]))).toEqual(
      {
        duplicates: '28rem',
        nameConflicts: '26.25rem',
        classConflicts: '26.25rem',
        orphanBays: '26.25rem',
        // The founder's (b), 2026-11-28: 432 for the three tabs and their slack; Place names 420.
        chordRefits: '27rem',
        placeNames: '26.25rem',
        // B01-7d's at the default; Recurrence's and Promotion's are their lists' least, in the library's layout.
        recurrence: '26.25rem',
        promotion: '26.25rem',
        knownFeatures: '26.25rem',
      },
    );
  });

  it('give Recurrence and Promotion candidates the library’s layout (the founder’s rulings, 2026-11-29), every other lane the task frame’s', () => {
    expect(Object.fromEntries(Object.values(TASK_LANES).map((l) => [l.task, l.layout]))).toEqual({
      duplicates: 'task',
      nameConflicts: 'task',
      classConflicts: 'task',
      orphanBays: 'task',
      chordRefits: 'task',
      placeNames: 'task',
      recurrence: 'library',
      promotion: 'library',
      knownFeatures: 'task',
    });
  });

  it('draw a tab for every facet but notRecorded, in core order, with the boards’ words', () => {
    expect(names.tabs).toEqual([
      { id: 'different', label: 'Different' },
      { id: 'oneLetter', label: 'One letter' },
      { id: 'qualifier', label: 'Qualifier' },
    ]);
    expect(classes.tabs).toEqual([
      { id: 'wetlandOrLake', label: 'Wetland or lake' },
      { id: 'otherPairs', label: 'Other pairs' },
    ]);
    expect(TASK_LANES.duplicates.tabs.map((t) => t.label)).toEqual([
      'Near certain',
      'Suspected',
      'Catalog twice',
    ]);
    expect(TASK_LANES.orphanBays.tabs.map((t) => t.label)).toEqual([
      'Partly inside',
      'Outside everything',
    ]);
    expect(TASK_LANES.chordRefits.tabs.map((t) => t.label)).toEqual([
      'Re-fit held back',
      'Re-fit applied unseen',
    ]);
    for (const lane of Object.values(TASK_LANES)) {
      if (lane.task === 'placeNames' || isPassLane(lane.task)) continue;
      expect(lane.tabs.map((t) => t.id)).toEqual(
        CORPUS_TASK_FACETS[lane.task].filter((f) => f !== 'notRecorded'),
      );
      expect([lane.allLabel, lane.decidedTail]).toEqual(['All', true]);
    }
  });

  it('give Place names its rows’ statuses as tabs, Open first, with no decided tail (B01-7c)', () => {
    const places = TASK_LANES.placeNames;
    expect(places.allLabel).toBe('Open');
    expect(places.tabs).toEqual([
      { id: 'placed', label: 'Placed' },
      { id: 'dismissed', label: 'Dismissed' },
    ]);
    expect(places.decidedTail).toBe(false);
    expect(taskTabOf(places, 'placed')).toBe('placed');
    expect(taskTabOf(places, 'dismissed')).toBe('dismissed');
    // No decided tab on a lane with no tail, and *Open* is the first tab (`null`).
    expect(taskTabOf(places, 'decided')).toBeNull();
    expect(taskTabOf(places, 'open')).toBeNull();
    expect(taskTabOf(TASK_LANES.chordRefits, 'heldBack')).toBe('heldBack');
  });

  it('give the pass lanes their own first tab and their tabs that are no facet, no decided tail (B01-7d)', () => {
    expect(
      (['recurrence', 'promotion', 'knownFeatures'] as const).map((task) => {
        const l = TASK_LANES[task];
        return [l.allLabel, l.tabs.map((t) => t.label), l.decidedTail, l.pass, l.queue];
      }),
    ).toEqual([
      ['2 or more winters', ['1 winter', 'Suppressed', 'Promoted', 'Stale'], false, true, true],
      ['To decide', ['Promoted', 'Left hidden'], false, true, true],
      // Known features is a record, not a queue: its count is added to no open total.
      ['On the map', ['Demoted'], false, true, false],
    ]);
    for (const task of ['recurrence', 'promotion', 'knownFeatures'] as const) {
      expect(TASK_LANES[task].tabs.map((t) => t.id)).toEqual([...CORPUS_PASS_LANE_TABS[task]]);
      expect(taskTabOf(TASK_LANES[task], 'decided')).toBeNull();
    }
    expect(taskTabOf(TASK_LANES.recurrence, 'oneWinter')).toBe('oneWinter');
    expect(taskTabOf(TASK_LANES.promotion, 'leftHidden')).toBe('leftHidden');
    expect(taskTabOf(TASK_LANES.knownFeatures, 'demoted')).toBe('demoted');
    // Another lane's tab, or the first tab's own facet, is the first tab.
    expect(taskTabOf(TASK_LANES.recurrence, 'leftHidden')).toBeNull();
    expect(taskTabOf(TASK_LANES.recurrence, 'twoOrMore')).toBeNull();
    for (const task of CORPUS_TASK_LANES) {
      expect(TASK_LANES[task].pass, task).toBe(isPassLane(task));
    }
  });

  it('resolve the pass lanes by URL, whatever the pass shows (GR48)', () => {
    for (const [id, task] of [
      ['recurrence', 'recurrence'],
      ['promotion', 'promotion'],
      ['known-features', 'knownFeatures'],
    ] as const) {
      expect(anyTaskLaneById(id)).toBe(TASK_LANES[task]);
      // In the sidebar's lanes (B01-7d): links reach them; the sidebar draws their group only as
      // the season's pass shows it (`useCorpusSidebar`).
      expect(taskLaneById(id)).toBe(TASK_LANES[task]);
    }
    expect(validateBodiesSearch({ lane: 'recurrence', tab: 'suppressed' })).toMatchObject({
      lane: 'recurrence',
      tab: 'suppressed',
    });
    expect(validateBodiesSearch({ lane: 'known-features', tab: 'demoted' })).toMatchObject({
      lane: 'known-features',
      tab: 'demoted',
    });
    // The retired pages' redirects land on the lanes' own ids.
    expect(RETIRED_PASS_PAGES).toEqual({
      '/admin/features': { lane: 'known-features' },
      '/admin/recurrence': { lane: 'recurrence' },
    });
    for (const { lane } of Object.values(RETIRED_PASS_PAGES)) {
      expect(anyTaskLaneById(lane)?.pass).toBe(true);
    }
  });

  it('resolve a URL id to its lane, and nothing else', () => {
    expect(taskLaneById('name-conflicts')).toBe(names);
    expect(taskLaneById('class-conflicts')).toBe(classes);
    expect(taskLaneById('duplicates')).toBe(TASK_LANES.duplicates);
    expect(taskLaneById('orphan-bays')).toBe(TASK_LANES.orphanBays);
    // Not built yet (D307), a library lane, the server's own name, junk: nothing links to any.
    for (const id of ['contested', 'active', 'nameConflicts', 'orphanBays', '']) {
      expect(taskLaneById(id)).toBeNull();
    }
    expect(taskLaneById(undefined)).toBeNull();
  });

  it('resolve B01-7c’s lanes in the search and the sidebar, their handlers landed', () => {
    expect(anyTaskLaneById('chord-refits')).toBe(TASK_LANES.chordRefits);
    expect(anyTaskLaneById('place-names')).toBe(TASK_LANES.placeNames);
    expect(taskLaneById('chord-refits')).toBe(TASK_LANES.chordRefits);
    expect(taskLaneById('place-names')).toBe(TASK_LANES.placeNames);
    expect(validateBodiesSearch({ lane: 'place-names' })).toMatchObject({ lane: 'place-names' });
    expect(validateBodiesSearch({ lane: 'chord-refits', tab: 'appliedUnseen' })).toMatchObject({
      lane: 'chord-refits',
      tab: 'appliedUnseen',
    });
  });

  it('resolve B01-7b’s lanes in the search, and nothing core lacks', () => {
    expect(anyTaskLaneById('duplicates')).toBe(TASK_LANES.duplicates);
    expect(anyTaskLaneById('orphan-bays')).toBe(TASK_LANES.orphanBays);
    expect(anyTaskLaneById('name-conflicts')).toBe(names);
    for (const id of ['contested', 'active', 'orphanBays', '', undefined]) {
      expect(anyTaskLaneById(id)).toBeNull();
    }
    expect(taskQueryOf({ lane: 'duplicates' })?.lane).toBe(TASK_LANES.duplicates);
    expect(taskQueryOf({ lane: 'orphan-bays', tab: 'partlyInside' })?.tab).toBe('partlyInside');
    expect(validateBodiesSearch({ lane: 'orphan-bays' })).toMatchObject({ lane: 'orphan-bays' });
  });
});

describe('Known features, a record in the pass group (B01-7d, D309)', () => {
  it('sits third in the pass group, in the sidebar, and adds to no open total', () => {
    const pass = TASK_LANE_LIST.filter((l) => l.pass);
    expect(pass.map((l) => l.task)).toEqual(['recurrence', 'promotion', 'knownFeatures']);
    expect(TASK_LANES.knownFeatures).toMatchObject({ queue: false });
    const onlyFeatures = {
      ...LANES,
      lanes: Object.fromEntries(
        Object.entries(LANES.lanes).map(([lane, f]) => [
          lane,
          lane === 'knownFeatures' ? { ...f, open: 12, bodies: 11 } : { ...f, open: 0 },
        ]),
      ) as typeof LANES.lanes,
    };
    // Twelve features on the map are no tasks owed: Inbox Zero's total and first lane pass them by.
    expect(openTotal(onlyFeatures)).toBe(0);
    expect(firstOpenLane(onlyFeatures)).not.toBe(TASK_LANES.knownFeatures);
    expect(onTheMapCount(12, 11)).toBe('12 on 11 bodies');
    expect(onTheMapCount(1, 1)).toBe('1 on 1 body');
    expect(onTheMapCount(12)).toBe('12 on the map');
  });
});

describe('a task lane’s tab and item', () => {
  it('keeps a tab the lane has, or decided; drops notRecorded, another lane’s and junk', () => {
    expect(taskTabOf(names, 'oneLetter')).toBe('oneLetter');
    expect(taskTabOf(names, 'decided')).toBe('decided');
    expect(taskTabOf(classes, 'notRecorded')).toBeNull();
    expect(taskTabOf(classes, 'oneLetter')).toBeNull();
    expect(taskTabOf(names, 'All')).toBeNull();
    expect(taskTabOf(names, 3)).toBeNull();
  });

  it('keeps a task id or body:<id>, and drops anything else', () => {
    expect(taskItemOf(ID)).toBe(ID);
    expect(taskItemOf(` ${ID} `)).toBe(ID);
    expect(taskItemOf(`body:${BODY}`)).toBe(`body:${BODY}`);
    expect(isBodyRef(`body:${BODY}`)).toBe(true);
    expect(isBodyRef(ID)).toBe(false);
    for (const junk of [
      'pattern:abc',
      `hazard:${BODY.slice(0, 20)}`,
      'body:',
      'body:short',
      'x',
      12,
      null,
    ]) {
      expect(taskItemOf(junk)).toBeNull();
    }
  });

  it('keeps a pattern, a pin and a known feature by their refs (B01-7d)', () => {
    for (const ref of [`pattern:${BODY}`, `hazard:${BODY}`, `feature:${BODY}`]) {
      expect(taskItemOf(` ${ref} `)).toBe(ref);
      expect(isBodyRef(ref)).toBe(false);
    }
    for (const junk of ['pattern:', 'feature:short', `Pattern:${BODY}`, `features:${BODY}`]) {
      expect(taskItemOf(junk)).toBeNull();
    }
  });

  it('keeps a bay’s re-fit and a place name by their refs (B01-7c)', () => {
    expect(taskItemOf(`subArea:${BODY}`)).toBe(`subArea:${BODY}`);
    expect(taskItemOf(` placeName:${BODY} `)).toBe(`placeName:${BODY}`);
    for (const junk of ['subArea:', 'placeName:short', `placename:${BODY}`, `subarea:${BODY}`]) {
      expect(taskItemOf(junk)).toBeNull();
    }
    expect(isBodyRef(`placeName:${BODY}`)).toBe(false);
  });

  it('reads the place with every default filled in, and writes it back with none', () => {
    const query = taskQueryOf({ lane: 'name-conflicts', tab: 'qualifier', item: ID, q: 123 });
    expect(query).toEqual({ lane: names, tab: 'qualifier', item: ID, q: '123', order: 'desc' });
    expect(taskSearchFor(query as TaskQuery)).toEqual({
      lane: 'name-conflicts',
      tab: 'qualifier',
      item: ID,
      q: '123',
    });
    expect(taskSearchFor({ lane: names, tab: null, item: null, q: '  ', order: 'desc' })).toEqual({
      lane: 'name-conflicts',
    });
    expect(taskQueryOf({ lane: 'active' })).toBeNull();
    expect(taskQueryOf({})).toBeNull();
  });

  it('reads and writes the fewest-first order only on a lane whose server sorts both ways (B01-7c)', () => {
    const places = TASK_LANES.placeNames;
    const fewest = taskQueryOf({ lane: 'place-names', dir: 'asc' });
    expect(fewest).toMatchObject({ lane: places, order: 'asc' });
    expect(taskSearchFor(fewest as TaskQuery)).toEqual({ lane: 'place-names', dir: 'asc' });
    // Most first is the default, written as nothing; junk reads as the default.
    expect(taskQueryOf({ lane: 'place-names', dir: 'desc' })?.order).toBe('desc');
    expect(taskQueryOf({ lane: 'place-names', dir: 'sideways' })?.order).toBe('desc');
    expect(taskSearchFor({ lane: places, tab: null, item: null, q: '', order: 'desc' })).toEqual({
      lane: 'place-names',
    });
    // Every other lane's order is fixed: `dir` is dropped going in and never written coming out.
    expect(taskQueryOf({ lane: 'name-conflicts', dir: 'asc' })?.order).toBe('desc');
    expect(taskSearchFor({ lane: names, tab: null, item: null, q: '', order: 'asc' })).toEqual({
      lane: 'name-conflicts',
    });
    expect(validateBodiesSearch({ lane: 'place-names', dir: 'asc', sort: 'acres' })).toEqual({
      lane: 'place-names',
      dir: 'asc',
    });
    // Another order is another list: a task opened from the list closes.
    const at: TaskQuery = { lane: places, tab: null, item: null, q: '', order: 'desc' };
    expect(taskListKey(at)).not.toBe(taskListKey({ ...at, order: 'asc' }));
  });

  it('closes a task opened from the list when the list changes, and keeps one that came by a link', () => {
    const at: TaskQuery = { lane: names, tab: null, item: ID, q: '', order: 'desc' };
    const tabbed: TaskQuery = { ...at, tab: 'different' };
    expect(placeAfter(at, tabbed, true).item).toBeNull();
    expect(placeAfter(at, tabbed, false).item).toBe(ID);
    // The same list: nothing moves.
    expect(placeAfter(at, { ...at }, true).item).toBe(ID);
    expect(taskListKey(at)).not.toBe(taskListKey(tabbed));
    expect(taskListKey(at)).toBe(taskListKey({ ...at, item: null }));
  });
});

describe('the route’s search, with task lanes', () => {
  it('keeps a task lane with its tab and item, and drops the library’s fields on it', () => {
    expect(
      validateBodiesSearch({
        lane: 'name-conflicts',
        tab: 'oneLetter',
        item: ID,
        q: 'basin',
        body: BODY,
        state: 'nh',
        sort: 'acres',
        dir: 'asc',
        size: '1000-up',
      }),
    ).toEqual({ lane: 'name-conflicts', tab: 'oneLetter', item: ID, q: 'basin' });
  });

  it('drops a tab the lane hasn’t, an item that names nothing, and a lane not built', () => {
    expect(
      validateBodiesSearch({ lane: 'class-conflicts', tab: 'notRecorded', item: 'hazard:x' }),
    ).toEqual({ lane: 'class-conflicts' });
    expect(validateBodiesSearch({ lane: 'class-conflicts', tab: 'different' })).toEqual({
      lane: 'class-conflicts',
    });
    // The Overview's old `?task=`, and a lane 7a doesn't build: the library's default.
    expect(validateBodiesSearch({ task: 'nameConflicts' })).toEqual({});
    expect(validateBodiesSearch({ lane: 'contested', tab: 'decided' })).toEqual({});
  });

  it('drops a task lane’s tab and item on a library lane', () => {
    expect(validateBodiesSearch({ lane: 'removed', tab: 'decided', item: ID, q: 'x' })).toEqual({
      lane: 'removed',
      q: 'x',
    });
  });
});
