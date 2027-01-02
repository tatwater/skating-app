import { describe, expect, it } from 'vitest';
import { NO_KNOWN_HAZARDS } from './hazardCopy';
import { emptyHazardList, knownHere } from './knownHere';

/** Every combination of hazards up, spots weak every season, and someone having gone through. */
const ALL = [0, 1, 3].flatMap((hazards) =>
  [0, 1, 2].flatMap((features) =>
    [false, true].map((wentThrough) => ({ hazards, features, wentThrough })),
  ),
);

describe('what’s known of a lake', () => {
  it.each(ALL)(
    '$hazards up, $features every season, someone went through: $wentThrough',
    (known) => {
      const { hazards, features, wentThrough } = known;
      const marked = hazards + features > 0;
      expect(knownHere(known)).toBe(marked ? 'marked' : wentThrough ? 'went_through' : 'none');
      for (const bay of [false, true])
        for (const noticeAbove of [false, true]) {
          const said = emptyHazardList(known, { bay, noticeAbove });
          // A list with something on it has no words for an empty one, and an empty one is never silent.
          expect(said === null).toBe(marked);
          // None known is said only where nothing is.
          expect(said === NO_KNOWN_HAZARDS).toBe(!marked && !wentThrough);
          if (wentThrough && said !== null) {
            expect(said).not.toMatch(/no known|safe|clear/i);
            expect(said).toContain('someone went through the ice');
          }
          // It points up only where there's something there to read.
          expect(said?.includes('See above') ?? false).toBe(!marked && wentThrough && noticeAbove);
        }
    },
  );

  it('says it of the lake, or of a bay without speaking for the rest of the lake', () => {
    const known = { hazards: 0, features: 0, wentThrough: true };
    expect(emptyHazardList(known)).toBe(
      'No hazards are marked on this lake now, but someone went through the ice.',
    );
    expect(emptyHazardList(known, { noticeAbove: true })).toBe(
      'No hazards are marked on this lake now, but someone went through the ice. See above.',
    );
    expect(emptyHazardList(known, { bay: true, noticeAbove: true })).toBe(
      'No hazards are marked in this bay now, but someone went through the ice on this lake. See above.',
    );
  });
});
