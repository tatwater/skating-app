import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  FLATS,
  FLATS_DISMISSED,
  HEROS,
  HEROS_PLACED,
  HEROS_REFUSED,
  NARROWS,
  PLACE_BOARD_ROWS,
  rowOf,
  TOWN_LINE,
} from './placeNamesFixtures';
import {
  DISMISS_REASONS,
  defaultLake,
  emailsStat,
  lakeCell,
  lakeChoices,
  lakeName,
  mentionsShares,
  nameSub,
  offered,
  placeItPath,
  refusalsSaid,
  seenInStat,
  setLakeLever,
  spellingChips,
  spellingsAfter,
} from './placeNamesModel';
import { answerOf, receiptOf } from './usePlaceNameWrites';

describe('a row', () => {
  it('says what each name is on, or what it waits for', () => {
    const cell = (seed: string) =>
      lakeCell(PLACE_BOARD_ROWS.find((r) => r.name === seed) ?? rowOf(HEROS));
    expect(cell('the Narrows')).toEqual({
      label: 'Mascoma Lake',
      sub: 'From the emails',
      tone: 'default',
    });
    expect(cell('Hero’s Welcome')).toEqual({
      label: 'Pick a lake',
      sub: 'Met 3 lakes',
      tone: 'warn',
    });
    expect(cell('Treasure Island')).toEqual({
      label: 'Already named',
      sub: 'On 2 lakes',
      tone: 'quiet',
    });
    expect(cell('Kevin’s shack').sub).toBe('Met 1 lake');
    expect(cell('the town line')).toEqual({
      label: 'Pick a lake',
      sub: 'No lake met',
      tone: 'warn',
    });
    // Already named with no candidates stored: the board's words alone (GR28).
    expect(lakeCell({ ...rowOf(TOWN_LINE), alreadyNamed: true })).toEqual({
      label: 'Already named',
      sub: null,
      tone: 'quiet',
    });
  });

  it('says who set a lake, who placed a name, and why one was dismissed', () => {
    const setBy = {
      ...rowOf(NARROWS),
      lake: { ...NARROWS.lake, setBy: { userId: 'p' as never, displayName: 'Sarah' } },
    };
    expect(lakeCell(setBy as never).sub).toBe('Set by Sarah');
    expect(lakeCell(rowOf(HEROS_PLACED))).toEqual({
      label: 'Lake Champlain',
      sub: 'Placed by Kate Donovan',
      tone: 'default',
    });
    // The row serves the reason now (B01-7c integration): the Dismissed tab's rows say why.
    expect(lakeCell(rowOf(FLATS_DISMISSED)).sub).toBe('Too vague');
    expect(lakeCell(FLATS_DISMISSED).sub).toBe('Too vague');
    // Who dismissed it, only where no reason is on file.
    expect(lakeCell({ ...rowOf(FLATS_DISMISSED), dismissed: null }).sub).toBe('Dismissed by Sarah');
  });

  it('writes the states and the other spellings under the name', () => {
    expect(nameSub(NARROWS)).toBe('NH · 2 other spellings');
    expect(nameSub({ states: ['VT', 'NY'], aliases: [] })).toBe('VT · NY');
    expect(nameSub({ states: [], aliases: ['x'] })).toBe('No state on file · 1 other spelling');
    expect(lakeName('Mascoma Lake · NH')).toBe('Mascoma Lake');
  });

  it('scales the mentions bar the same on every page, the skated part never past the whole', () => {
    expect(mentionsShares(0, 0)).toEqual({ all: 0, skated: 0 });
    expect(mentionsShares(64, 64)).toEqual({ all: 1, skated: 1 });
    expect(mentionsShares(1, 0).all).toBeGreaterThan(0.1);
    fc.assert(
      fc.property(fc.nat(500), fc.nat(500), (m, s) => {
        const r = mentionsShares(m, s);
        expect(r.all).toBeLessThanOrEqual(1);
        expect(r.skated).toBeLessThanOrEqual(r.all);
        expect(mentionsShares(m + 1, 0).all).toBeGreaterThanOrEqual(r.all);
      }),
    );
  });
});

describe('the item', () => {
  it('says the emails and the states as the board does', () => {
    expect(emailsStat(HEROS)).toEqual({ value: '7', sub: 'All on skating days' });
    expect(emailsStat(FLATS)).toEqual({ value: '3', sub: '2 on skating days' });
    expect(emailsStat(TOWN_LINE)).toEqual({ value: '1', sub: 'None on skating days' });
    expect(seenInStat(HEROS)).toEqual({ value: 'VT', sub: '1 state' });
    expect(seenInStat({ states: [] })).toEqual({ value: '—', sub: 'No state on file' });
  });

  it('draws every spelling as a chip, the name first, its count and Suggested from the emails', () => {
    expect(spellingChips(HEROS)).toEqual([
      { value: 'Hero’s Welcome', emails: 4, name: true, suggested: true },
      { value: 'Heros Welcome', emails: 2, name: false, suggested: false },
      { value: 'the Hero’s Welcome store', emails: 1, name: false, suggested: false },
    ]);
    // A spelling the counts don't hold keeps its chip, with no count drawn.
    expect(spellingChips({ ...HEROS, spellings: [] }).map((c) => c.emails)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('works out each spelling change, and sends nothing for one that changes nothing', () => {
    expect(spellingsAfter(HEROS, { kind: 'name', spelling: 'Heros Welcome' })).toEqual({
      name: 'Heros Welcome',
      aliases: ['Hero’s Welcome', 'the Hero’s Welcome store'],
    });
    expect(spellingsAfter(HEROS, { kind: 'remove', spelling: 'Heros Welcome' })).toEqual({
      name: 'Hero’s Welcome',
      aliases: ['the Hero’s Welcome store'],
    });
    expect(spellingsAfter(HEROS, { kind: 'add', spelling: '  Heroes Welcome ' })).toEqual({
      name: 'Hero’s Welcome',
      aliases: ['Heros Welcome', 'the Hero’s Welcome store', 'Heroes Welcome'],
    });
    for (const change of [
      { kind: 'add', spelling: '   ' },
      { kind: 'add', spelling: 'heros welcome' },
      { kind: 'remove', spelling: 'Hero’s Welcome' },
      { kind: 'remove', spelling: 'nowhere' },
      { kind: 'name', spelling: 'Hero’s Welcome' },
      { kind: 'name', spelling: 'nowhere' },
    ] as const) {
      expect(spellingsAfter(HEROS, change)).toBeNull();
    }
  });

  it('a spelling change never loses one, never doubles one, and always keeps a name', () => {
    const spelling = fc.constantFrom('A', 'b', 'C c', 'A ', 'd');
    fc.assert(
      fc.property(
        spelling,
        fc.uniqueArray(spelling, { maxLength: 4, selector: (s) => s.trim().toLowerCase() }),
        fc.constantFrom('name', 'remove', 'add'),
        spelling,
        (name, aliases, kind, s) => {
          const others = aliases.filter(
            (a) => a.trim().toLowerCase() !== name.trim().toLowerCase(),
          );
          const out = spellingsAfter({ name, aliases: others }, { kind, spelling: s });
          if (out === null) return;
          expect(out.name.trim()).not.toBe('');
          const all = [out.name, ...out.aliases].map((x) => x.trim().toLowerCase());
          expect(new Set(all).size).toBe(all.length);
          if (kind !== 'remove')
            expect(all.length).toBe(others.length + 1 + (kind === 'add' ? 1 : 0));
        },
      ),
    );
  });

  it('offers the lakes it met, the suggestion picked first; the lake it is on wears Now', () => {
    const choices = lakeChoices(HEROS);
    expect(choices.map((c) => [c.name, c.now, c.suggested])).toEqual([
      ['Lake Champlain', false, true],
      ['Lake Carmi', false, false],
      ['Lake Memphremagog', false, false],
    ]);
    expect(defaultLake(choices)).toBe(HEROS.lakes[0]?.id);
    expect(setLakeLever(HEROS, choices[0] ?? null)).toMatchObject({ label: 'Set Lake Champlain' });
    // None suggested, none set: no pick until the moderator makes one.
    expect(defaultLake(lakeChoices(FLATS))).toBeNull();
    // The lake it is on, not among those it met, leads with Now; Set is never drawn for it.
    const narrows = lakeChoices(NARROWS);
    expect(narrows.map((c) => [c.name, c.now])).toEqual([['Mascoma Lake', true]]);
    expect(setLakeLever(NARROWS, narrows[0] ?? null)).toBeNull();
    // A lake found by search joins last.
    const found = lakeChoices(TOWN_LINE, { id: 'wbx', name: 'Pleasant Lake', states: ['NH'] });
    expect(found.map((c) => c.name)).toEqual(['Pleasant Lake']);
  });

  it('draws each verb where its state and `can` allow it, and says a refusal once', () => {
    expect(offered(HEROS, 'setLake')).toBe(true);
    expect(offered(HEROS, 'reopenPlaceName')).toBe(false);
    expect(offered(FLATS_DISMISSED, 'reopenPlaceName')).toBe(true);
    expect(offered(FLATS_DISMISSED, 'dismissPlaceName')).toBe(false);
    expect(offered(HEROS_PLACED, 'setLake')).toBe(false);
    expect(refusalsSaid(HEROS)).toEqual([]);
    expect(refusalsSaid(HEROS_REFUSED)).toEqual(['You need the place names permission.']);
    expect(refusalsSaid(HEROS_PLACED)).toEqual([]);
    expect(
      refusalsSaid({
        ...HEROS,
        can: {
          ...HEROS.can,
          setLake: 'That lake is not on the map.',
          dismissPlaceName: 'Not yours.',
        },
      }),
    ).toEqual(['Pick a lake: That lake is not on the map.', 'Dismiss: Not yours.']);
  });

  it('lists the five reasons in the board’s words', () => {
    expect(DISMISS_REASONS.map((r) => r.label)).toEqual([
      'Not a place',
      'A water body',
      'Outside the region',
      'Too vague',
      'Other',
    ]);
  });
});

describe('the hand-off (D326)', () => {
  it('opens the lake’s Places tab with the name lit, only for an open name with a lake', () => {
    expect(placeItPath(NARROWS)).toBe(
      `/admin/body/${NARROWS.lake?.id}?tab=places&lit=placeName%3A${NARROWS.id}`,
    );
    expect(placeItPath(HEROS)).toBeNull();
    expect(placeItPath(HEROS_PLACED)).toBeNull();
  });
});

describe('the writes', () => {
  it('reads a write’s audit row for the receipt’s Undo, and none where it answered nothing', () => {
    expect(
      answerOf({ placeNameId: 'pn', actionId: 'ma', undoable: true, undoNeedsReason: false }),
    ).toEqual({
      actionId: 'ma',
      undoable: true,
      undoNeedsReason: false,
    });
    expect(answerOf({ actionId: 'ma', undoable: false })).toEqual({
      actionId: 'ma',
      undoable: false,
    });
    expect(answerOf(null)).toBeNull();
    expect(answerOf(undefined)).toBeNull();
    expect(answerOf({ taskId: 't' })).toBeNull();
  });

  it('says what each decision does, in the present tense', () => {
    expect(receiptOf(HEROS, { verb: 'setLake', lakeId: 'x', lake: 'Lake Champlain' }).title).toBe(
      '“Hero’s Welcome” is on Lake Champlain',
    );
    expect(receiptOf(HEROS, { verb: 'dismissPlaceName', reason: 'too_vague' })).toEqual({
      title: '“Hero’s Welcome” is dismissed',
      description: 'Too vague',
    });
    expect(receiptOf(HEROS, { verb: 'reopenPlaceName' }).title).toBe(
      '“Hero’s Welcome” is open again',
    );
    expect(
      receiptOf(HEROS, {
        verb: 'setSpellings',
        change: { kind: 'name', spelling: 'Heros Welcome' },
      }).title,
    ).toBe('“Heros Welcome” is the name now');
    expect(
      receiptOf(HEROS, { verb: 'setSpellings', change: { kind: 'remove', spelling: 'x' } }).title,
    ).toBe('“x” is no longer a spelling');
    expect(
      receiptOf(HEROS, { verb: 'setSpellings', change: { kind: 'add', spelling: 'y' } }).title,
    ).toBe('“y” is a spelling now');
  });
});
