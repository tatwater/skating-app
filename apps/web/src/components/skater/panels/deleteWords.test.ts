import { describe, expect, it } from 'vitest';

import { staysUpWords } from './deleteWords';

const none = { count: 0, kept: 0 };

describe('what stays when a report is deleted', () => {
  it('says nothing of a report that leaves nothing', () => {
    expect(staysUpWords({ access: none, hazards: [], answers: [] })).toEqual([]);
  });

  it.each([
    [{ count: 2, kept: 0 }, 'You can take it back there.'],
    [{ count: 2, kept: 2 }, 'A moderator has confirmed it, so you can’t take it back.'],
    [{ count: 2, kept: 1 }, 'You can take back what a moderator hasn’t confirmed there.'],
  ])(
    'says what they said of the launch stays, unnamed, and how to take it down: %o',
    (access, how) => {
      expect(staysUpWords({ access, hazards: [], answers: [] })).toEqual([
        `What you said about getting on stays on the lake’s page, under Getting there: your words and when you saw it, not your name. ${how}`,
      ]);
    },
  );

  it('says its hazards stay on the map, and where to take one back', () => {
    const mine = { mayTakeBack: true };
    // Folded into someone else's, or where someone went through: not theirs to take back, and the name on
    // it may be another's.
    const not = { mayTakeBack: false };
    const words = (...hazards: { mayTakeBack: boolean }[]) =>
      staysUpWords({ access: none, hazards, answers: [] });
    expect(words(mine)).toEqual([
      'The hazard from this report stays on the map, with your name. If it was a mistake, its own page is where to take it back.',
    ]);
    expect(words(mine, mine)).toEqual([
      'The 2 hazards from this report stay on the map, with your name. If one was a mistake, its own page is where to take it back.',
    ]);
    expect(words(mine, not)[0]).toMatch(/^The 2 hazards from this report stay on the map\. If one/);
    expect(words(not)).toEqual(['The hazard from this report stays on the map.']);
  });

  it('says their answers about other hazards stay, and where to change one', () => {
    const lead = { type: 'open_water', verdict: 'still_there' } as const;
    const way = { type: 'ridge_crossing', verdict: 'healing_unsafe' } as const;
    const words = (...answers: (typeof lead | typeof way)[]) =>
      staysUpWords({ access: none, hazards: [], answers });
    expect(words(lead)).toEqual([
      'You answered “Still here” about another hazard, and that answer stays. Change it on that hazard’s own page.',
    ]);
    expect(words(lead, lead, way)).toEqual([
      'You answered about 3 other hazards (“Still here”, “Crossing looks dicey now”), and those answers stay. Change one on that hazard’s own page.',
    ]);
  });
});
