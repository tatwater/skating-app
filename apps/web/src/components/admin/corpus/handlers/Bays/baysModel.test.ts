import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  BESIDE_NOT_INSIDE,
  HEBRON,
  HEBRON_DECIDED,
  HEBRON_NOT_MEASURED,
  HEBRON_PARENTS,
  HEBRON_REFUSED,
  HEBRON_REFUSED_PARENTS,
  MELVIN,
  MELVIN_PARENTS,
  SNOWS_COVE,
  SNOWS_COVE_PARENTS,
} from './baysFixtures';
import {
  asABayRows,
  type Candidate,
  candidateNote,
  candidateRows,
  candidateSub,
  defaultParent,
  headLine,
  holderRows,
  leversOf,
  mapHolderIds,
  mapLabels,
  notABayClasses,
  notABayOffered,
  otherWaysRows,
  parentRefusalsSaid,
  pickable,
  receiptOf,
  refusalsSaid,
  shareWords,
} from './baysModel';

const [NEWFOUND, MARSH, SPECTACLE] = HEBRON_PARENTS.candidates as [Candidate, Candidate, Candidate];
const WINNI = MELVIN_PARENTS.candidates[0] as Candidate;

describe('who could hold an orphan bay', () => {
  it('picks the suggested candidate first, else the first a verb takes, else none', () => {
    expect(defaultParent(HEBRON, HEBRON_PARENTS.candidates)?.name).toBe('Newfound Lake');
    const unsuggested = HEBRON_PARENTS.candidates.map((c) => ({ ...c, suggested: false }));
    expect(defaultParent(HEBRON, unsuggested)?.name).toBe('Newfound Lake');
    // A suggestion the write refuses is never the default.
    const refused = [{ ...NEWFOUND, makeBay: 'No.', bayToLandmark: 'No.' }, MARSH, SPECTACLE];
    expect(defaultParent(HEBRON, refused)).toBeNull();
    expect(defaultParent(HEBRON_DECIDED, HEBRON_PARENTS.candidates)).toBeNull();
  });

  it('a candidate is pickable when a parent verb takes it: the lane’s, its own answer null', () => {
    expect(pickable(HEBRON, NEWFOUND)).toBe(true);
    expect(pickable(HEBRON, MARSH)).toBe(false);
    // The lane draws only the landmark: still a parent for it.
    expect(pickable({ ...HEBRON, can: { bayToLandmark: null } }, NEWFOUND)).toBe(true);
    // Neither verb is the lane's: no parent at all.
    expect(pickable({ ...HEBRON, can: { notABay: null } }, NEWFOUND)).toBe(false);
    // A lake holding the bay already offers the fold on its own answer.
    expect(pickable({ ...MELVIN, can: {} }, WINNI)).toBe(true);
  });

  it('says why a candidate is no choice: its size, its kind, else the write’s own words', () => {
    expect(candidateNote(HEBRON, MARSH)).toBe('Smaller than the bay, so it can’t hold it');
    expect(candidateNote(HEBRON, { ...SPECTACLE, isBay: true })).toBe(
      'A bay itself, so it can’t hold one',
    );
    expect(candidateNote(HEBRON, SPECTACLE)).toBe(
      'The clip would keep less than a quarter of the bay.',
    );
    expect(candidateNote(HEBRON, NEWFOUND)).toBeNull();
    expect(candidateNote(HEBRON_DECIDED, SPECTACLE)).toBeNull();
  });

  it('draws each candidate as a row: share, figure, kept of the bay, quiet when no choice', () => {
    const rows = candidateRows(HEBRON, HEBRON_PARENTS.candidates);
    expect(rows[0]).toMatchObject({
      name: 'Newfound Lake',
      sub: '4,468 ac · touching',
      suggested: true,
      disabled: false,
      share: 0.43,
      figure: '43 %',
      kept: '48 of 112 ac',
    });
    expect(rows[1]).toMatchObject({
      disabled: true,
      note: 'Smaller than the bay, so it can’t hold it',
    });
    expect(rows[2]).toMatchObject({ sub: '240 ac · not touching', disabled: true });
    expect(candidateSub({ ...NEWFOUND, acres: null })).toBe('touching');
  });

  it('once decided, the holders the measure found, read only', () => {
    expect(holderRows(HEBRON_DECIDED).map((r) => [r.name, r.figure])).toEqual([
      ['Newfound Lake', '43 %'],
      ['Hebron Marsh', '21 %'],
    ]);
    expect(holderRows(HEBRON_NOT_MEASURED)).toEqual([]);
    expect(
      holderRows({ holders: [{ ...NEWFOUND, share: 0, offMeters: 40 }] as never })[0]?.sub,
    ).toBe('40 m off');
  });

  it('floors a share, so a row never claims a half it doesn’t hold', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (share) => {
        const shown = Number(shareWords(share).replace(' %', ''));
        expect(shown).toBeLessThanOrEqual(share * 100 + 1e-6);
        expect(shown).toBeGreaterThan(share * 100 - 1 - 1e-6);
      }),
    );
    expect(shareWords(0.4999)).toBe('49 %');
  });
});

describe('an orphan that only touches its lake (D329)', () => {
  const WEQUAQUET = SNOWS_COVE_PARENTS.candidates[0] as Candidate;
  it('picks the lake it touches, draws Demote alone, and says once why it can’t be a bay', () => {
    expect(defaultParent(SNOWS_COVE, SNOWS_COVE_PARENTS.candidates)?.id).toBe(WEQUAQUET.id);
    expect(leversOf(SNOWS_COVE, WEQUAQUET).map((l) => l.verb)).toEqual(['bayToLandmark']);
    // The lever drawn, so `can`'s own sentences stay quiet and the pick's refusal is said.
    expect(refusalsSaid(SNOWS_COVE, 1)).toEqual([]);
    expect(parentRefusalsSaid(SNOWS_COVE, WEQUAQUET, 1)).toEqual([
      `Make a bay: ${BESIDE_NOT_INSIDE}`,
    ]);
  });

  it('says nothing for a pick that refuses nothing, once decided, or with no lever drawn', () => {
    expect(parentRefusalsSaid(HEBRON, NEWFOUND, 2)).toEqual([]);
    expect(parentRefusalsSaid(HEBRON_DECIDED, NEWFOUND, 2)).toEqual([]);
    expect(parentRefusalsSaid(SNOWS_COVE, WEQUAQUET, 0)).toEqual([]);
    expect(parentRefusalsSaid(SNOWS_COVE, null, 1)).toEqual([]);
  });
});

describe('the bar, from the answers alone', () => {
  it('names the pick in Make a bay; Demote too; no fold where the lake holds no bay', () => {
    expect(leversOf(HEBRON, NEWFOUND).map((l) => [l.verb, l.label, l.hotkey])).toEqual([
      ['makeBay', 'Make a bay of Newfound Lake', 'M'],
      ['bayToLandmark', 'Demote to landmark', 'D'],
    ]);
    expect(notABayOffered(HEBRON)).toBe(true);
    // Its classes: never a bay, never the one it has (the write refuses both).
    expect(notABayClasses(HEBRON)).toEqual(['lakePond', 'reservoir', 'wetland', 'river']);
    expect(notABayClasses({ body: { ...HEBRON.body, cls: 'wetland' } })).toEqual([
      'lakePond',
      'reservoir',
      'river',
    ]);
  });

  it('draws the fold into a bay the lake already holds, with its bay (D323)', () => {
    const levers = leversOf(MELVIN, WINNI);
    // The fold leads: making a bay there would draw it twice.
    expect(levers.map((l) => l.label)).toEqual([
      'Fold into Lake Winnipesaukee’s Melvin Bay',
      'Make a bay of Lake Winnipesaukee',
      'Demote to landmark',
    ]);
    const fold = levers[0];
    expect(fold?.verb === 'foldIntoBay' && fold.subAreaId).toBe(WINNI.existingBay?.id);
    // Refused for this lake: not drawn.
    expect(
      leversOf(MELVIN, { ...WINNI, foldIntoBay: 'Melvin Bay was removed.' }).map((l) => l.verb),
    ).toEqual(['makeBay', 'bayToLandmark']);
  });

  it('draws nothing for a parent its answers refuse, none without a pick, none once decided', () => {
    expect(leversOf(HEBRON, SPECTACLE)).toEqual([]);
    expect(leversOf(HEBRON, null)).toEqual([]);
    expect(leversOf(HEBRON_DECIDED, NEWFOUND)).toEqual([]);
    expect(notABayOffered(HEBRON_DECIDED)).toBe(false);
    // A verb the lane doesn't draw (absent from can) is never a button, whatever the candidate says.
    expect(leversOf({ ...HEBRON, can: { notABay: null } }, NEWFOUND)).toEqual([]);
  });

  it('says the refusals once, when no parent lever is drawn', () => {
    expect(refusalsSaid(HEBRON_REFUSED, 0)).toEqual([
      'Hebron Bay was merged into another body since this was asked.',
    ]);
    expect(refusalsSaid(HEBRON, 2)).toEqual([]);
    expect(refusalsSaid(HEBRON_DECIDED, 0)).toEqual([]);
    expect(
      refusalsSaid({ ...HEBRON, can: { makeBay: 'Too small.', notABay: 'Gone.' } }, 0),
    ).toEqual(['Make a bay: Too small.', 'Not a bay: Gone.']);
    expect(
      leversOf(HEBRON_REFUSED, defaultParent(HEBRON_REFUSED, HEBRON_REFUSED_PARENTS.candidates)),
    ).toEqual([]);
  });
});

describe('what each way out does', () => {
  it('as a bay of the pick: what it keeps and drops, how it reads, the reports that move', () => {
    expect(asABayRows(HEBRON, NEWFOUND)).toEqual([
      { label: 'Keeps', value: '48 ac: the water inside the shore' },
      { label: 'Drops', value: '64 ac beyond the shore' },
      { label: 'Reads', value: 'Newfound Lake › Hebron Bay' },
      { label: 'Reports', value: '2, both move with it' },
    ]);
    const reports = (count: number, capped = false) =>
      asABayRows(HEBRON, { ...NEWFOUND, reportsMoving: { count, capped } })[3]?.value;
    expect(reports(0)).toBe('None to move');
    expect(reports(1)).toBe('1, which moves with it');
    expect(reports(1200)).toBe('1,200, all move with it');
    expect(reports(50, true)).toBe('At least 50, all move with it');
  });

  it('the other ways out, and the fold where the pick offers it', () => {
    expect(otherWaysRows(NEWFOUND).map((r) => r.label)).toEqual(['Landmark', 'Not a bay']);
    expect(otherWaysRows(WINNI)[0]).toEqual({
      label: 'Fold',
      value: 'Melvin Bay is already there: no second bay, the reports re-filed under it',
    });
    expect(otherWaysRows(null).map((r) => r.label)).toEqual(['Landmark', 'Not a bay']);
  });

  it('the head, the map’s legend and the bodies it draws', () => {
    expect(headLine(HEBRON)).toBe('Hebron Bay · Hebron, NH · 112 ac');
    expect(mapLabels(HEBRON, NEWFOUND)).toEqual({
      bay: 'Hebron Bay · 112 ac',
      picked: 'Newfound Lake · the shore',
    });
    expect(mapLabels(HEBRON, null)).toEqual({ bay: 'Hebron Bay · 112 ac' });
    // The pick first, then the holders, each once, at most three.
    expect(mapHolderIds(HEBRON, SPECTACLE)).toEqual([SPECTACLE.id, NEWFOUND.id, MARSH.id]);
    expect(mapHolderIds(HEBRON, NEWFOUND)).toEqual([NEWFOUND.id, MARSH.id]);
    expect(mapHolderIds(HEBRON_NOT_MEASURED, null)).toEqual([]);
  });

  it('says what each decision does, present tense; a fold’s Undo reads the unmerge', () => {
    const [make, demote] = leversOf(HEBRON, NEWFOUND);
    expect(receiptOf(must(make))).toEqual({
      title: 'Is a bay of Newfound Lake now',
      description: 'Undo puts the bay back as it was.',
      action: 'merge_waterbody',
    });
    expect(receiptOf(must(demote)).title).toBe('Is a landmark on Newfound Lake now');
    expect(receiptOf(must(leversOf(MELVIN, WINNI)[0])).title).toBe(
      'Folded into Lake Winnipesaukee’s Melvin Bay',
    );
    expect(receiptOf({ verb: 'notABay', bodyClass: 'wetland' })).toEqual({
      title: 'Stays its own body, as Wetland',
      description: 'Settled until its outline changes',
    });
  });
});

function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error('missing');
  return x;
}

describe('the holder bars’ tick (founder, 2026-11-28)', () => {
  it('sits at the Make-a-bay floor, its words that floor as every share figure writes one', async () => {
    const { BAY_FLOOR_SHARE } = await import('@skating/core');
    const { BAR_TICK, shareWords } = await import('./baysModel');
    const { BAY_WORDS } = await import('./bayWords');
    expect(BAR_TICK).toBe(BAY_FLOOR_SHARE);
    expect(BAY_WORDS.floor).toBe(shareWords(BAY_FLOOR_SHARE));
    expect(BAY_WORDS.floor).toBe('25 %');
    expect(BAY_WORDS.floorOverlap).toBe('25 % overlap');
  });
});
