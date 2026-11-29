import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLASS_BOARD_ROWS } from '../corpusBoardFixtures';
import {
  CLASS_ROWS,
  DECIDED_BY_COLLEAGUE,
  NAME_DECIDED_ROW,
  NAME_ROWS,
  NOW,
  page,
} from '../corpusFixtures';
import { type CorpusListPage, itemRefOf } from '../corpusTypes';

const must = <T>(x: T | undefined): T => {
  if (x === undefined) throw new Error('expected the row');
  return x;
};

import { BAY_BOARD_ROWS, rowOf as bayRowOf, SNOWS_COVE } from '../handlers/Bays/baysFixtures';
import {
  CRYSTAL_TWICE,
  DUPLICATE_BOARD_ROWS,
  MOORE,
  MOORE_DECIDED,
  rowOf as pairRowOf,
  SOLO,
} from '../handlers/Duplicates/duplicatesFixtures';
import { decidedStateOf } from '../inspector/corpusLock';
import { acresText } from '../words/corpusWords';
import { joinPages } from './taskReads';
import {
  bayRowView,
  differsWords,
  distanceWords,
  pairRowView,
  partingLetter,
  taskRowView,
} from './taskRows';

const [basin, , , , crystal] = NAME_ROWS;
const [hatch, , ossipee] = CLASS_ROWS;

describe('a task row, as the list draws it', () => {
  it('a name conflict: the shown name over the other, where, its kind and its acres', () => {
    expect(taskRowView(basin as (typeof NAME_ROWS)[number], NOW)).toEqual({
      id: basin?.taskId,
      title: 'The Basin',
      names: [
        { text: 'The Basin', mark: null },
        { text: 'Lake Auburn', mark: null },
      ],
      place: 'Auburn, ME',
      consequence: null,
      middle: [{ tag: null, text: 'Different' }],
      acres: '2,263',
      decision: null,
      age: null,
    });
    // No acres recorded: none drawn, never a zero.
    expect(taskRowView(crystal as (typeof NAME_ROWS)[number], NOW).acres).toBeNull();
  });

  it('marks the letter where a one-letter conflict’s names part, and no other kind’s', () => {
    const winnisquam = NAME_ROWS[2] as (typeof NAME_ROWS)[number];
    expect(taskRowView(winnisquam, NOW).names).toEqual([
      { text: 'Lake Winnisquam', mark: 13 },
      { text: 'Lake Winnisquom', mark: 13 },
    ]);
    // A qualifier holds the other name whole: nothing to mark.
    expect(
      taskRowView(NAME_ROWS[1] as (typeof NAME_ROWS)[number], NOW).names.map((n) => n.mark),
    ).toEqual([null, null]);
  });

  it('a name conflict with no other catalog name draws the shown name alone', () => {
    const lone = { ...(basin as (typeof NAME_ROWS)[number]), other: '' };
    expect(taskRowView(lone, NOW).names).toEqual([{ text: 'The Basin', mark: null }]);
  });

  it('a class conflict: the body, then each catalog’s class — or that it isn’t recorded', () => {
    const row = taskRowView(hatch as (typeof CLASS_ROWS)[number], NOW);
    expect(row.names).toEqual([{ text: 'Hatch Pond', mark: null }]);
    expect(row.middle).toEqual([
      { tag: 'OSM', text: 'Lake or pond' },
      { tag: 'NHD', text: 'Wetland' },
    ]);
    expect(taskRowView(ossipee as (typeof CLASS_ROWS)[number], NOW).middle).toEqual([
      { tag: null, text: 'Not recorded' },
    ]);
    // An unnamed body says so, never a blank row.
    const hatchRow = hatch as (typeof CLASS_ROWS)[number];
    const unnamed = { ...hatchRow, body: { ...hatchRow.body, name: '' } };
    expect(taskRowView(unnamed, NOW).title).toBe('Unnamed water');
  });

  it('a class conflict says what a choice would do where one has a consequence, never invented', () => {
    const lines = Object.fromEntries(
      CLASS_BOARD_ROWS.map((r) => [r.body.name || r.body.place, taskRowView(r, NOW).consequence]),
    );
    // The board's rows: Groton's and Errol's unnamed water refused as a wetland, Rand Cove waiting.
    expect(lines['Groton, VT']).toBe('Refused if a wetland');
    expect(lines['Errol, NH']).toBe('Refused if a wetland');
    expect(lines['Rand Cove']).toBe('Waits for a parent if a bay');
    // A named 38 ac pond stays a wetland; a reach keeps the body: no line for either.
    expect(lines['Bog Pond']).toBeNull();
    expect(lines['Little Black Deadwater']).toBeNull();
    // The server's line, drawn as sent; none sent (a row from before it, or not recorded): none.
    const groton = must(CLASS_BOARD_ROWS.find((r) => r.body.place === 'Groton, VT'));
    expect(
      taskRowView(
        { ...groton, consequence: { kind: 'leaves', cls: 'wetland', words: 'Said by the server' } },
        NOW,
      ).consequence,
    ).toBe('Said by the server');
    const { consequence: _, ...before } = groton;
    expect(taskRowView(before, NOW).consequence).toBeNull();
    expect(taskRowView(ossipee as (typeof CLASS_ROWS)[number], NOW).consequence).toBeNull();
    // A name conflict has no such line.
    expect(taskRowView(basin as (typeof NAME_ROWS)[number], NOW).consequence).toBeNull();
  });

  it('a decided row says what was decided, by whom and when', () => {
    const row = taskRowView(NAME_DECIDED_ROW, NOW);
    expect(row.decision).toBe('renamed · by Avery Lindqvist · 2 hours ago');
    const gone = taskRowView(
      { ...NAME_DECIDED_ROW, decided: { ...DECIDED_BY_COLLEAGUE, by: null } },
      NOW,
    );
    expect(gone.decision).toBe('renamed · by someone no longer here · 2 hours ago');
  });
});

describe('where two names part', () => {
  it('is the first letter that differs, in each; none in a name that is the other’s start', () => {
    expect(partingLetter('Turtle Pond', 'Tuttle Pond')).toEqual([2, 2]);
    expect(partingLetter('Little Elligo Pond', 'Little Eligo Pond')).toEqual([9, 9]);
    expect(partingLetter('Lake', 'Lakes')).toEqual([null, 4]);
    expect(partingLetter('Same', 'Same')).toEqual([null, null]);
  });

  it('always marks a letter both names share up to, and the letters marked differ', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        const [i, j] = partingLetter(a, b);
        const x = [...a];
        const y = [...b];
        const at = i ?? j ?? Math.min(x.length, y.length);
        // Everything before the mark is shared.
        expect(x.slice(0, at)).toEqual(y.slice(0, at));
        if (i !== null && j !== null) {
          expect(i).toBe(j);
          expect(x[i]).not.toBe(y[j]);
        }
        if (i === null) expect(x.length).toBe(at);
        if (j === null) expect(y.length).toBe(at);
      }),
    );
  });
});

describe('the lock’s words', () => {
  it('say the decision in the lane’s words, and a gone decider plainly', () => {
    const decided = NAME_DECIDED_ROW.decided as NonNullable<typeof NAME_DECIDED_ROW.decided>;
    expect(decidedStateOf('nameConflicts', decided)).toEqual({
      by: 'Avery Lindqvist',
      at: decided.at,
      decisionWord: 'renamed',
      byMe: false,
      actionId: decided.actionId,
    });
    expect(
      decidedStateOf('classConflicts', { ...decided, decision: 'kept', by: null }),
    ).toMatchObject({ by: 'someone no longer here', decisionWord: 'class kept' });
  });
});

describe('acres, as the boards write them', () => {
  it('a tenth under ten, whole and grouped above', () => {
    expect(acresText(0.44)).toBe('0.4 ac');
    expect(acresText(9.96)).toBe('10 ac');
    expect(acresText(2263.4)).toBe('2,263 ac');
  });
});

describe('the chain’s pages, joined', () => {
  const more = (rows: CorpusListPage['rows'], extra: Partial<CorpusListPage> = {}) =>
    page(rows, { isDone: false, continueCursor: 'c1', ...extra });

  it('draws each task once, in order, and says whether more can come', () => {
    const first = more(NAME_ROWS.slice(0, 2));
    const second = page(NAME_ROWS.slice(1));
    const joined = joinPages([first, second]);
    expect(joined.rows.map(itemRefOf)).toEqual(NAME_ROWS.map((r) => r.taskId));
    expect(joined.status).toBe('done');
    expect(joinPages([first]).status).toBe('more');
    expect(joinPages([first, undefined]).status).toBe('fetching');
    expect(joinPages(null).status).toBe('unread');
  });

  it('stops at the scan’s budget only when the last page says the scan ended it', () => {
    expect(joinPages([more(NAME_ROWS, { scanBudgetSpent: true })]).status).toBe('budget');
    expect(joinPages([more(NAME_ROWS)]).status).toBe('more');
    // An earlier page's scan ending says nothing of the list's end.
    expect(joinPages([more(NAME_ROWS, { scanBudgetSpent: true }), page([])]).status).toBe('done');
  });

  it('a search done in one read that left matches unread is capped, never all in', () => {
    // The server's search: no next page (`isDone`), and `scanBudgetSpent` when it stopped at its bound.
    expect(joinPages([page(NAME_ROWS, { scanBudgetSpent: true })]).status).toBe('capped');
    expect(joinPages([page([], { scanBudgetSpent: true })]).status).toBe('capped');
    expect(joinPages([page(NAME_ROWS)]).status).toBe('done');
  });

  it('says pending when any page read says the server is still filing', () => {
    expect(joinPages([more(NAME_ROWS), page([], { pending: true })]).pending).toBe(true);
    expect(joinPages([page(NAME_ROWS)]).pending).toBe(false);
  });
});

describe('a Duplicates row (4.1)', () => {
  it('draws A over B with where and A’s catalog, the pill, what differs, the reports and acres', () => {
    // B is read from its library row (GR5): its states for its place, and no catalog — so its tag is
    // drawn blank, never a guessed one; and only what both library rows carry can differ.
    expect(pairRowView(pairRowOf(MOORE))).toEqual({
      a: { name: 'Moore Reservoir', place: 'Littleton, NH', tag: 'OSM' },
      b: { name: 'Moore Reservoir', place: 'VT', tag: null },
      lone: null,
      pill: { word: 'Near', lit: true },
      differs: 'States',
      reports: 'Reports 4 on A',
      overlap: '91 %',
      acres: ['3,052', '3,071'],
    });
    // The frame's view names both, A first: type-ahead finds A's name.
    const view = taskRowView(pairRowOf(MOORE), NOW);
    expect(view.names.map((n) => n.text)).toEqual(['Moore Reservoir', 'Moore Reservoir']);
    expect(view.title).toBe('Moore Reservoir');
    expect(view.middle).toEqual([]);
  });

  it('a lone row says why there is no B, its overlap unmeasured', () => {
    expect(pairRowView(pairRowOf(CRYSTAL_TWICE))).toMatchObject({
      b: null,
      lone: 'One catalog, twice',
      pill: { word: 'Twice', lit: false },
      overlap: null,
      acres: ['390', null],
    });
    expect(pairRowView(pairRowOf(SOLO))).toMatchObject({ lone: 'No partner on file' });
    // The overlap floored, as the inspector's legend writes it: 90.5 % never reads 91.
    expect(pairRowView({ ...pairRowOf(MOORE), overlap: 0.905 }).overlap).toBe('90 %');
    expect(taskRowView(pairRowOf(SOLO), NOW).names).toEqual([{ text: 'Long Pond', mark: null }]);
  });

  it('says each side’s reports, a floor where a read stopped, nothing where none hang', () => {
    const row = pairRowOf(MOORE);
    const b = must(row.b ?? undefined);
    const both = { ...row, b: { ...b, reports: { count: 2, capped: true } } };
    expect(pairRowView(both).reports).toBe('Reports 4 on A, 2 on B+');
    const none = { ...row, a: { ...row.a, reports: { count: 0, capped: false } } };
    expect(pairRowView(none).reports).toBeNull();
  });

  it('writes what differs in field order, every field but the name as the board does', () => {
    expect(differsWords([])).toBe('');
    expect(differsWords(['states', 'name'])).toBe('Name, states');
    expect(
      differsWords(['source', 'externalId', 'place', 'states', 'cls', 'acres', 'outline']),
    ).toBe('Everything but the name');
    // A row compares only what both library rows carry: those three differing is *everything*.
    expect(differsWords(['states', 'cls', 'acres'])).toBe('Everything but the name');
    expect(differsWords(['states', 'cls'])).toBe('States, class');
    expect(differsWords(['name', 'states', 'cls', 'acres'])).not.toBe('Everything but the name');
  });

  it('a decided pair says what was decided, by whom', () => {
    expect(taskRowView(pairRowOf(MOORE_DECIDED), NOW).decision).toBe(
      'merged · by Kate Donovan · 10 minutes ago',
    );
  });

  it('every board row draws', () => {
    for (const row of DUPLICATE_BOARD_ROWS) expect(pairRowView(row).a.name).not.toBe('');
  });
});

describe('an Orphan bays row (4.5)', () => {
  const [lily, halfMoon, north] = BAY_BOARD_ROWS;
  it('the body holding the most of it, its share as a floored figure', () => {
    expect(bayRowView(must(lily))).toEqual({
      kind: 'held',
      name: 'Moosehead Lake',
      share: 0.48,
      words: '48 %',
    });
    expect(bayRowView(must(halfMoon))).toMatchObject({ words: '0 % · 40 m off' });
    // Floored: a bay a hair short of the half never reads as held by half.
    const lilyRow = must(lily);
    const held = lilyRow.heldMostBy as NonNullable<typeof lilyRow.heldMostBy>;
    const short = { ...lilyRow, heldMostBy: { ...held, share: 0.4999 } };
    expect(bayRowView(short)).toMatchObject({ words: '49 %' });
  });

  it('a lake it only touches by name and “touching”, with no share bar (D329)', () => {
    expect(bayRowView(bayRowOf(SNOWS_COVE))).toEqual({
      kind: 'touching',
      name: 'Wequaquet Lake',
      words: 'touching',
    });
  });

  it('Nothing we carry where none holds any, Being measured before the job has run', () => {
    expect(bayRowView(must(north))).toEqual({ kind: 'none', words: 'Nothing we carry' });
    expect(bayRowView(must(BAY_BOARD_ROWS.find((r) => r.body.name === 'Mill Cove')))).toEqual({
      kind: 'none',
      words: 'Being measured',
    });
    expect(taskRowView(must(north), NOW).names).toEqual([{ text: 'North Bay', mark: null }]);
  });

  it('writes a distance in meters under a kilometer, else a tenth of one', () => {
    expect(distanceWords(40)).toBe('40 m');
    expect(distanceWords(999.4)).toBe('999 m');
    expect(distanceWords(1234)).toBe('1.2 km');
    expect(distanceWords(12_000)).toBe('12 km');
  });

  it('a bay with no name reads as unnamed water', () => {
    const row = bayRowOf({
      ...BAY_BOARD_ROWS[3],
      body: { ...must(BAY_BOARD_ROWS[3]).body, name: '' },
    } as never);
    expect(taskRowView(row, NOW).title).toBe('Unnamed water');
  });
});

describe('B01-7c’s rows, as the frame holds them', () => {
  it('a re-fit: its bay over its lake, the review’s age, its ref the task', async () => {
    const {
      ALTON,
      REFIT_DECIDED_ROWS,
      REFITS_NOW,
      rowOf: refitRowOf,
    } = await import('../handlers/Refits/refitsFixtures');
    const view = taskRowView(refitRowOf(ALTON), REFITS_NOW);
    expect(view).toMatchObject({
      id: ALTON.taskId,
      title: 'Alton Bay',
      names: [
        { text: 'Alton Bay', mark: null },
        { text: 'Lake Winnipesaukee', mark: null },
      ],
      age: '2 d',
      decision: null,
    });
    // Decided: the age is the decision's, and the line names who made it.
    const decided = taskRowView(must(REFIT_DECIDED_ROWS[0]), REFITS_NOW);
    expect(decided.age).toBe('3 d');
    expect(decided.decision).toMatch(/^re-fit taken · by Teagan · /);
  });

  it('a place name: its name, its states for where, no acres and no age, its ref `placeName:`', async () => {
    const { HEROS, rowOf: placeRowOf } = await import('../handlers/PlaceNames/placeNamesFixtures');
    expect(taskRowView(placeRowOf(HEROS), NOW)).toMatchObject({
      id: `placeName:${HEROS.id}`,
      title: 'Hero’s Welcome',
      place: 'VT',
      acres: null,
      age: null,
      decision: null,
    });
  });
});
