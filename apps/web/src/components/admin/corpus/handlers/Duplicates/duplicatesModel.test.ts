import { PAIR_FIELDS } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  CRYSTAL_NOT_RECORDED,
  CRYSTAL_TWICE,
  MOORE,
  MOORE_DECIDED,
  MOORE_KEEP_B_REFUSED,
  MOORE_NOT_MEASURED,
  MOORE_REFUSED,
  SOLO,
} from './duplicatesFixtures';
import {
  alsoRows,
  bodyLine,
  compareRows,
  DUPLICATE_VERBS,
  differWords,
  foldedRows,
  keptLine,
  landingBody,
  legendLabels,
  leversOf,
  offered,
  overlapCaption,
  overlapWords,
  receiptOf,
  refusalsSaid,
  sideLine,
  sourceTag,
  whyWords,
} from './duplicatesModel';
import { DUPLICATE_WORDS, PAIR_FIELD_WORDS } from './duplicateWords';

const ZONE = 'America/New_York';

describe('a duplicate’s levers, from can alone', () => {
  it('a pair draws Keep A, Keep B and Not duplicates, each with its key, never Looks right', () => {
    expect(leversOf(MOORE).map((l) => [l.verb, l.label, l.hotkey])).toEqual([
      ['keepA', 'Keep A', 'A'],
      ['keepB', 'Keep B', 'B'],
      ['notDuplicates', 'Not duplicates', 'N'],
    ]);
    // Each side named by its letter and catalog: the two often share a name.
    expect(leversOf(MOORE)[0]?.what).toBe(
      'Keeps A (OSM); B (NHD) is merged into it, its reports and places with it.',
    );
  });

  it('a lone body draws Looks right alone, whatever can says of the pair verbs', () => {
    expect(leversOf(CRYSTAL_TWICE).map((l) => l.verb)).toEqual(['looksRight']);
    expect(leversOf(SOLO).map((l) => l.verb)).toEqual(['looksRight']);
    // A server that offered a pair verb on a lone body still draws none: there is no B to keep.
    expect(
      leversOf({ ...SOLO, can: { keepA: null, looksRight: null } }).map((l) => l.verb),
    ).toEqual(['looksRight']);
  });

  it('draws nothing refused, nothing absent, nothing once decided', () => {
    expect(leversOf(MOORE_KEEP_B_REFUSED).map((l) => l.verb)).toEqual(['keepA', 'notDuplicates']);
    expect(leversOf(MOORE_REFUSED)).toEqual([]);
    expect(leversOf(MOORE_DECIDED)).toEqual([]);
    expect(leversOf({ ...MOORE, can: {} })).toEqual([]);
  });

  it('a verb is offered exactly when it is the lane’s, allowed, open, and (a pair’s) has a B', () => {
    const verb = fc.constantFrom(...DUPLICATE_VERBS);
    const answer = fc.constantFrom<null | string | undefined>(null, 'No.', undefined);
    fc.assert(
      fc.property(verb, answer, fc.boolean(), fc.boolean(), (v, a, hasB, open) => {
        const can = a === undefined ? {} : { [v]: a };
        const item = {
          can,
          decided: open ? null : MOORE_DECIDED.decided,
          b: hasB ? MOORE.b : null,
        };
        const expected = open && a === null && (v === 'looksRight' || hasB);
        expect(offered(item, v)).toBe(expected);
      }),
    );
  });
});

describe('what a duplicate refuses, said once', () => {
  it('one sentence for every verb is said alone', () => {
    expect(refusalsSaid(MOORE_REFUSED)).toEqual([
      'A skater’s drawing of this water is still in review in the Inbox.',
    ]);
  });

  it('different sentences are said with their verbs', () => {
    const item = {
      ...MOORE,
      can: { keepA: 'A is gone.', keepB: 'B is gone.', notDuplicates: 'A is gone.' },
    };
    expect(refusalsSaid(item)).toEqual([
      'Keep A, Not duplicates: A is gone.',
      'Keep B: B is gone.',
    ]);
  });

  it('says nothing once decided, nothing for a pair verb on a lone body, nothing allowed', () => {
    expect(refusalsSaid(MOORE_DECIDED)).toEqual([]);
    expect(refusalsSaid({ ...SOLO, can: { keepA: 'No B.', looksRight: null } })).toEqual([]);
    expect(refusalsSaid(MOORE)).toEqual([]);
  });
});

describe('a pair’s facts', () => {
  it('writes the overlap floored, never claiming more than measured', () => {
    expect(overlapWords(0.91)).toBe('91 %');
    expect(overlapWords(0.999)).toBe('99 %');
    expect(overlapWords(null)).toBeNull();
    expect(overlapCaption(MOORE)).toBe('Overlap 91 %');
    expect(overlapCaption(MOORE_NOT_MEASURED)).toBe('Overlap not measured');
  });

  it('names each side’s catalog and acres in the legend, a skater’s drawing as Drawn', () => {
    expect(legendLabels(MOORE)).toEqual({ a: 'A · OSM · 3,052 ac', b: 'B · NHD · 3,071 ac' });
    expect(sourceTag('user')).toBe('DRAWN');
    expect(sourceTag('3dhp')).toBe('3DHP');
    const noAcres = { ...MOORE, a: { ...MOORE.a, acres: null } };
    expect(legendLabels(noAcres).a).toBe('A · OSM');
    expect(legendLabels(SOLO).b).toBe('');
    // A side that doesn't carry its catalog (a row's B, read from its library row) wears no tag:
    // blank, never a guessed one — and the bar names it by its letter alone.
    expect(sourceTag(null)).toBeNull();
    const untagged = {
      ...MOORE,
      b: { ...MOORE.b, source: null, externalId: null },
    } as typeof MOORE;
    expect(legendLabels(untagged).b).toBe('B · 3,071 ac');
    expect(leversOf(untagged)[0]?.what).toBe(DUPLICATE_WORDS.whatKeep('A (OSM)', 'B'));
  });

  it('compares the server’s fields in its order, then what hangs on each side', () => {
    const rows = compareRows(MOORE);
    expect(rows.map((r) => r.label)).toEqual([
      ...MOORE.sideBySide.map((r) => PAIR_FIELD_WORDS[r.field]),
      'Attached',
    ]);
    // A field that agrees is lit; one that differs isn't; figures are mono.
    expect(rows[0]?.cells[0]).toEqual({ value: 'Moore Reservoir', same: true, mono: false });
    expect(rows[2]?.cells[1]).toEqual({ value: 'nhd/3290011', same: false, mono: true });
    expect(rows.at(-1)?.cells.map((c) => c.value)).toEqual([
      '4 reports · 1 landmark · 1 ask',
      'No reports, landmarks or asks',
    ]);
    expect(compareRows({ ...MOORE, attachedB: null }).at(-1)?.cells[1].value).toBe('Nothing');
    expect(differWords(MOORE)).toBe('3 of 8 fields differ');
  });

  it('has words for every field core compares (PAIR_FIELDS)', () => {
    for (const field of PAIR_FIELDS) expect(PAIR_FIELD_WORDS[field]).toMatch(/\S/);
  });

  it('says what is kept either way in one line, and nothing when the server names nothing', () => {
    expect(keptLine(MOORE)).toBe(
      'Kept either way: both states, NH and VT; A’s 4 reports and its landmark.',
    );
    expect(keptLine(MOORE_NOT_MEASURED)).toBeNull();
  });

  it('says why from the stored reason, or that it isn’t recorded — never a guess', () => {
    expect(whyWords(MOORE)).toEqual({
      kicker: 'The merge found the outlines overlap',
      words: MOORE.why.words,
    });
    expect(whyWords(MOORE_NOT_MEASURED)).toEqual({
      kicker: null,
      words: DUPLICATE_WORDS.whyNotRecorded,
    });
    // Words without a stored reason: the words, no kicker.
    expect(whyWords({ why: { reason: null, words: 'Same name.' } })).toEqual({
      kicker: null,
      words: 'Same name.',
    });
  });

  it('a side’s line: its name (Unnamed water for none), where, its tag', () => {
    expect(sideLine(MOORE.a)).toEqual({
      name: 'Moore Reservoir',
      place: 'Littleton, NH',
      tag: 'OSM',
    });
    expect(sideLine({ ...MOORE.a, name: '' }).name).toBe('Unnamed water');
  });
});

describe('a lone body’s facts', () => {
  it('a catalog’s feature twice: what the merge folded in, or not recorded', () => {
    expect(foldedRows(CRYSTAL_TWICE)).toEqual([
      { label: 'NHD', value: 'nhd/2071882 · 390 ac' },
      { label: 'NHD', value: 'nhd/2071890 · 389 ac' },
    ]);
    expect(foldedRows(CRYSTAL_NOT_RECORDED)).toBeNull();
    expect(
      foldedRows({ absorbed: [{ source: 'osm', externalId: 'osm/way/9', acres: null }] }),
    ).toEqual([{ label: 'OSM', value: 'osm/way/9' }]);
  });

  it('also on this body: what hangs on a lone body, its asks and its campaign', () => {
    expect(alsoRows(CRYSTAL_TWICE, ZONE)).toEqual([
      { label: 'Attached', value: '6 reports' },
      { label: 'Open asks', value: 'None on file' },
      { label: 'Queued', value: 'By the 12 Oct campaign' },
    ]);
    // A pair's attachments are its Side by side's (no key twice).
    expect(alsoRows(MOORE, ZONE).map((r) => r.label)).toEqual(['Open asks', 'Queued']);
    expect(alsoRows(MOORE, ZONE)[0]?.value).toBe('1');
    expect(
      alsoRows({ ...MOORE, attached: { ...MOORE.attached, capped: true } }, ZONE)[0]?.value,
    ).toBe('1+');
    expect(alsoRows(CRYSTAL_NOT_RECORDED, ZONE).at(-1)?.value).toBe(
      'Not recorded until the next campaign',
    );
  });

  it('the body’s line: where, its class, its acres', () => {
    expect(bodyLine(CRYSTAL_TWICE.body)).toBe('Enfield, NH · Lake or pond · 390 ac');
    expect(bodyLine({ ...CRYSTAL_TWICE.body, place: '', acres: null })).toBe('Lake or pond');
  });
});

describe('a decision’s landing and receipt', () => {
  it('lands a merge on the side merged away (the row it writes), anything else on A', () => {
    expect(landingBody(MOORE, 'keepA')).toBe(MOORE.b?.id);
    expect(landingBody(MOORE, 'keepB')).toBe(MOORE.a.id);
    expect(landingBody(MOORE, 'notDuplicates')).toBe(MOORE.a.id);
    expect(landingBody(SOLO, 'looksRight')).toBe(SOLO.a.id);
    expect(landingBody(SOLO, 'keepA')).toBe(SOLO.a.id);
  });

  it('says what each decision does, in the present tense; a merge’s Undo reads the unmerge', () => {
    expect(receiptOf(MOORE, 'keepA')).toEqual({
      title: 'Keeps A; B is merged into it',
      description: 'Undo puts both back as they were.',
      action: 'merge_waterbody',
    });
    expect(receiptOf(MOORE, 'keepB').title).toBe('Keeps B; A is merged into it');
    expect(receiptOf(MOORE, 'notDuplicates')).toEqual({
      title: 'A and B stay two bodies',
      description: 'Settled until a catalog pairs them again.',
    });
    expect(receiptOf(CRYSTAL_TWICE, 'looksRight')).toEqual({
      title: 'Crystal Lake stays as it is',
      description: 'Settled until a campaign flags it again',
    });
  });
});
