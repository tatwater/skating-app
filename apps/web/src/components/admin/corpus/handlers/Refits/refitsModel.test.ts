import { refitWords } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ALTON,
  ALTON_DECIDED,
  ALTON_NO_TAKE,
  ALTON_REFUSED,
  HERRICK_UNRECORDED,
  MALLETTS,
  REFIT_BOARD_ROWS,
  REFIT_DECIDED_ROWS,
  REFITS_NOW,
  ST_ALBANS,
} from './refitsFixtures';
import {
  campaignProse,
  defaultPick,
  endSide,
  holdsRows,
  leverOf,
  offered,
  outlineChoices,
  pastBound,
  ratioFigure,
  receiptOf,
  refitAge,
  refitBodyPath,
  refitRowView,
  refusalsSaid,
  reviewVerbs,
  statsOf,
  wayOf,
} from './refitsModel';

const ZONE = 'America/New_York';

describe('what each review offers (GR22)', () => {
  it('a kept review weighs both outlines, the re-fit suggested and picked first', () => {
    expect(reviewVerbs(ALTON)).toEqual(['takeRefit', 'keepAsDrawn']);
    expect(defaultPick(ALTON)).toBe('refit');
    expect(leverOf(ALTON, 'refit')).toMatchObject({ verb: 'takeRefit', take: 'refit' });
    expect(leverOf(ALTON, 'drawn')).toMatchObject({ verb: 'keepAsDrawn', take: 'drawn' });
    expect(leverOf(ALTON, 'refit')?.label).toBe('Take the re-fit');
    expect(leverOf(ALTON, 'drawn')?.label).toBe('Keep as drawn');
  });

  it('opens on the drawing where the re-fit can’t be taken, and says why once', () => {
    expect(defaultPick(ALTON_NO_TAKE)).toBe('drawn');
    expect(leverOf(ALTON_NO_TAKE, 'refit')).toBeNull();
    expect(refusalsSaid(ALTON_NO_TAKE)).toEqual(['The re-fit isn’t on file to take.']);
  });

  it('a refitted review confirms the re-fit, a stale mouth the re-clip, an unrecorded one as it is', () => {
    expect(leverOf(MALLETTS, null)).toMatchObject({ verb: 'keepRefit', take: 'refit' });
    expect(defaultPick(MALLETTS)).toBeNull();
    expect(leverOf(ST_ALBANS, null)).toMatchObject({ verb: 'keepReclip', take: 'reclip' });
    expect(leverOf(HERRICK_UNRECORDED, null)).toMatchObject({ verb: 'keepAsIs', take: 'asIs' });
  });

  it('never draws a verb another review owns, even where `can` would allow it', () => {
    const odd = { ...MALLETTS, can: { keepRefit: null, takeRefit: null, keepAsDrawn: null } };
    expect(leverOf(odd, 'drawn')).toMatchObject({ verb: 'keepRefit' });
    expect(defaultPick(odd)).toBeNull();
    expect(offered(odd, 'takeRefit')).toBe(false);
    expect(offered(odd, 'keepAsDrawn')).toBe(false);
    expect(offered(odd, 'keepRefit')).toBe(true);
  });

  it('a decided or refused review draws no lever; a refusal shared by both is said once', () => {
    expect(leverOf(ALTON_DECIDED, 'refit')).toBeNull();
    expect(refusalsSaid(ALTON_DECIDED)).toEqual([]);
    expect(defaultPick(ALTON_REFUSED)).toBeNull();
    expect(refusalsSaid(ALTON_REFUSED)).toEqual(['Alton Bay was redrawn since this was asked.']);
    const two = {
      ...ALTON,
      can: { takeRefit: 'Not on file.', keepAsDrawn: 'Redrawn since.' },
    };
    expect(refusalsSaid(two)).toEqual([
      'Take the re-fit: Not on file.',
      'Keep as drawn: Redrawn since.',
    ]);
  });
});

describe('the figures', () => {
  it('writes the board’s stats, each only where the campaign recorded it', () => {
    expect(statsOf(ALTON)).toEqual([
      { key: 'area', label: 'Area', value: '×1.7', tone: 'warn', sub: 'Waits past ×1.5' },
      {
        key: 'overlap',
        label: 'Overlap',
        value: '58',
        unit: '%',
        tone: 'default',
        sub: 'Of the two outlines',
      },
      {
        key: 'mouth',
        label: 'Mouth moved',
        value: '130',
        unit: 'm',
        tone: 'default',
        sub: 'West end, north',
      },
    ]);
    expect(statsOf(HERRICK_UNRECORDED)).toEqual([]);
    expect(statsOf(ST_ALBANS)).toEqual([]);
  });

  it('a smaller re-fit waits under the bound; a re-fit applied unseen reads against the drawing', () => {
    expect(statsOf({ ...ALTON, areaRatio: 0.64, overlap: null, mouthMoved: null })).toEqual([
      { key: 'area', label: 'Area', value: '×0.64', tone: 'warn', sub: 'Waits under ×0.67' },
    ]);
    const [area] = statsOf(MALLETTS);
    expect(area).toMatchObject({ value: '×0.89', tone: 'default', sub: 'Of the drawing' });
    expect(statsOf(MALLETTS)[2]).toMatchObject({ value: '410', sub: 'North end, east' });
    expect(
      statsOf({ ...ALTON, mouthMoved: { meters: 1240, end: 'a', bearingDeg: 0 } })[2],
    ).toMatchObject({ value: '1.2', unit: 'km' });
    expect(statsOf({ ...ALTON, chords: { drawn: null, refit: null } })[2]?.sub).toBe('North');
  });

  it('passes the bound exactly where core’s rule stops and asks, either way', () => {
    expect(pastBound(1.5)).toBe(true);
    expect(pastBound(1.49)).toBe(false);
    expect(pastBound(1 / 1.5)).toBe(true);
    expect(pastBound(0.7)).toBe(false);
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 100, noNaN: true }), (r) => {
        // Never both a change too small and past the bound.
        if (r > 1 / 1.5 && r < 1.5) expect(pastBound(r)).toBe(false);
        else expect(pastBound(r)).toBe(true);
      }),
    );
  });

  it('writes a ratio to a tenth past 1 and two places under it', () => {
    expect(ratioFigure(1.72)).toBe('1.7');
    expect(ratioFigure(2)).toBe('2');
    expect(ratioFigure(0.644)).toBe('0.64');
  });

  it('names eight ways round, and which end of the drawn mouth moved', () => {
    expect([0, 44, 46, 90, 180, 270, 315, 359, -45, 720].map(wayOf)).toEqual([
      'north',
      'northeast',
      'northeast',
      'east',
      'south',
      'west',
      'northwest',
      'north',
      'northwest',
      'north',
    ]);
    expect(endSide(ALTON.chords.drawn, 'a')).toBe('West');
    expect(endSide(ALTON.chords.drawn, 'b')).toBe('East');
    const ns = [
      { lng: -71, lat: 43.6 },
      { lng: -71.001, lat: 43.5 },
    ] as const;
    expect(endSide(ns as never, 'a')).toBe('North');
    expect(endSide(ns as never, 'b')).toBe('South');
    expect(endSide(null, 'a')).toBeNull();
  });
});

describe('the words', () => {
  it('the row says what the campaign did, never a decision', () => {
    expect(refitWords(ALTON, ZONE)).toBe(
      'The re-fit would be 1.7× the bay · after the 12 Oct campaign',
    );
    expect(refitWords({ ...ALTON, areaRatio: 0.64 }, ZONE)).toBe(
      'The re-fit would be 36 % smaller · after the 12 Oct campaign',
    );
    expect(refitWords({ ...ALTON, areaRatio: null }, ZONE)).toBe(
      'The re-fit would change the bay a lot · after the 12 Oct campaign',
    );
    expect(refitWords(MALLETTS, ZONE)).toBe(
      'The drawn outline no longer fit · after a merge 9 Oct',
    );
    expect(refitWords(ST_ALBANS, ZONE)).toBe(
      'The mouth no longer meets the shore · after the 12 Oct campaign',
    );
    expect(
      refitWords(
        { ...MALLETTS, cause: { kind: 'restore', at: REFITS_NOW, campaignId: null } },
        ZONE,
      ),
    ).toBe('The drawn outline no longer fit · after a restore 14 Oct');
    expect(refitWords(HERRICK_UNRECORDED, ZONE)).toBe('Not recorded');
  });

  it('the prose names the campaign’s act and that it waits', () => {
    expect(campaignProse(ALTON)).toBe(
      'The campaign held the re-fit back and kept the outline as drawn: re-snapped to the shore, the re-fit would be 1.7× the bay. It waits for a moderator.',
    );
    expect(campaignProse(MALLETTS)).toMatch(/^A merge into the lake found the outline as drawn/);
    expect(campaignProse(ST_ALBANS)).toMatch(/^The campaign left the mouth/);
    expect(campaignProse(HERRICK_UNRECORDED)).toMatch(/^Not recorded/);
    expect(campaignProse({ ...ALTON, areaRatio: 0.5 })).toContain(
      'the re-fit would be 50 % smaller',
    );
  });

  it('a receipt says what the decision does, in the present tense', () => {
    expect(receiptOf('Alton Bay', 'takeRefit').title).toBe('Alton Bay takes the re-fit');
    expect(receiptOf('Alton Bay', 'keepAsDrawn').title).toBe(
      'Alton Bay keeps its outline as drawn',
    );
    expect(receiptOf('Alton Bay', 'keepRefit').title).toBe('Alton Bay keeps the re-fit');
    expect(receiptOf('Alton Bay', 'keepReclip').title).toBe(
      'Alton Bay keeps the re-clipped outline',
    );
    expect(receiptOf('Alton Bay', 'keepAsIs').title).toBe('Alton Bay stays as it is');
  });
});

describe('the hand-off (D326)', () => {
  it('opens the lake’s Shape tab with the bay lit and its mouth tool armed', () => {
    expect(refitBodyPath(ALTON)).toBe(
      `/admin/body/${ALTON.body.id}?lit=bay%3A${ALTON.bay.id}&mouth=${ALTON.bay.id}`,
    );
  });
});

describe('the two outlines', () => {
  it('a kept review: the drawing Now, the re-fit Suggested, both pickable', () => {
    expect(
      outlineChoices(ALTON).map(({ value, now, suggested, disabled }) => ({
        value,
        now,
        suggested,
        disabled,
      })),
    ).toEqual([
      { value: 'drawn', now: true, suggested: false, disabled: false },
      { value: 'refit', now: false, suggested: true, disabled: false },
    ]);
    expect(outlineChoices(ALTON_NO_TAKE).map((c) => c.disabled)).toEqual([false, true]);
  });

  it('a refitted review: the re-fit Now, the drawing for comparison only (D10)', () => {
    expect(outlineChoices(MALLETTS).map((c) => [c.value, c.now, c.suggested, c.disabled])).toEqual([
      ['drawn', false, false, true],
      ['refit', true, false, true],
    ]);
  });

  it('a stale mouth or an unrecorded review: one card, the bay as it is now', () => {
    expect(outlineChoices(ST_ALBANS).map((c) => [c.label, c.now])).toEqual([['Re-clipped', true]]);
    expect(outlineChoices(HERRICK_UNRECORDED).map((c) => [c.label, c.now])).toEqual([
      ['As it is', true],
    ]);
    // A refitted review with no record: the bay as it is is the re-fit, its drawing never on file.
    const refitted = {
      ...HERRICK_UNRECORDED,
      outcome: 'refitted' as const,
      holds: { drawn: null, refit: MALLETTS.holds.refit },
    };
    expect(outlineChoices(refitted)[0]?.holds).toBe(MALLETTS.holds.refit);
  });

  it('an outline not on file says so, never 0 ac', () => {
    expect(holdsRows(null)).toEqual([{ key: 'area', label: 'Area', value: 'Not recorded' }]);
    const neither = { ...HERRICK_UNRECORDED, holds: { drawn: null, refit: null } };
    expect(holdsRows(outlineChoices(neither)[0]?.holds ?? null)[0]?.value).toBe('Not recorded');
  });

  it('what each outline holds, a floor where a count stopped at its cap', () => {
    expect(holdsRows(ALTON.holds.drawn).map((r) => r.value)).toEqual(['653 ac', '23', '2', '4']);
    const capped = {
      ...(ALTON.holds.drawn as NonNullable<typeof ALTON.holds.drawn>),
      reports: { count: 50, capped: true },
    };
    expect(holdsRows(capped)[1]?.value).toBe('50+');
  });
});

describe('a row', () => {
  it('an open row: what the campaign did, its line and its age', () => {
    expect(refitRowView(REFIT_BOARD_ROWS[0] as never, ZONE)).toEqual({
      chip: { word: 'Re-fit held back', tone: 'warn' },
      bay: 'Alton Bay',
      lake: 'Lake Winnipesaukee',
      line: 'The re-fit would be 1.7× the bay · after the 12 Oct campaign',
      by: null,
    });
    expect(refitAge(REFIT_BOARD_ROWS[0] as never, REFITS_NOW)).toBe('2 d');
    expect(refitRowView(REFIT_BOARD_ROWS[4] as never, ZONE).chip).toEqual({
      word: 'Re-fit applied unseen',
      tone: 'default',
    });
  });

  it('a decided row: the decision’s words, who made it, when', () => {
    expect(refitRowView(REFIT_DECIDED_ROWS[0] as never, ZONE)).toMatchObject({
      chip: { word: 'Re-fit taken', tone: 'default' },
      line: null,
      by: 'Teagan',
    });
    expect(refitAge(REFIT_DECIDED_ROWS[0] as never, REFITS_NOW)).toBe('3 d');
    const gone = {
      ...(REFIT_DECIDED_ROWS[1] as never as typeof ALTON),
      decided: { ...ALTON_DECIDED.decided, by: null },
    };
    expect(refitRowView(gone as never, ZONE).by).toBe('someone no longer here');
    expect(refitRowView(gone as never, ZONE).bySrc).toBeUndefined();
    const pictured = {
      ...gone,
      decided: {
        ...ALTON_DECIDED.decided,
        by: { displayName: 'Teagan', profileImageUrl: 'https://img.test/teagan' },
      },
    };
    expect(refitRowView(pictured as never, ZONE).bySrc).toBe('https://img.test/teagan');
  });
});
