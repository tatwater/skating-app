import { describe, expect, it } from 'vitest';
import { NO_KNOWN_HAZARDS, NO_KNOWN_HAZARDS_IN_BAY } from './hazardCopy';
import {
  emptyHazardList,
  featuresLine,
  formHazardLine,
  HAZARDS_NOT_READ,
  knownHere,
  LOOKING_UP_HAZARDS,
} from './knownHere';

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
          // None known is said only where nothing is, and a bay's words are never the whole lake's.
          const none = !marked && !wentThrough;
          expect(said === NO_KNOWN_HAZARDS).toBe(none && !bay);
          expect(said === NO_KNOWN_HAZARDS_IN_BAY).toBe(none && bay);
          if (wentThrough && said !== null) {
            expect(said).not.toMatch(/no known|safe|clear/i);
            expect(said).toContain('someone went through the ice');
          }
          // It points up only where there's something there to read.
          expect(said?.includes('See above') ?? false).toBe(!marked && wentThrough && noticeAbove);
        }
    },
  );

  it('says none is known in a bay, and nothing of the rest of its lake', () => {
    expect(emptyHazardList({ hazards: 0, features: 0, wentThrough: false }, { bay: true })).toBe(
      'No known hazards in this bay. That does not mean the ice is safe — only that nobody has reported one here.',
    );
  });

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

describe('what a lake is known for', () => {
  it('names one kind or two, and counts more', () => {
    expect(featuresLine([])).toBeNull();
    expect(featuresLine(['gas_hole', 'gas_hole'])).toBe('Weak every season: gas hole');
    expect(featuresLine(['other'])).toBe('Weak every season: 1 spot on this lake');
    expect(featuresLine(['gas_hole', 'other'])).toBe('Weak every season: 2 spots on this lake');
    expect(featuresLine(['gas_hole', 'delta', 'reef_hole'])).toBe(
      'Weak every season: 3 spots on this lake',
    );
  });
});

describe('what a report’s form says with no hazard to ask about', () => {
  const NONE = { hazards: 0, features: [], wentThrough: false };

  it('has the lake’s page’s words, and its accident and its weak spots in them', () => {
    expect(formHazardLine(NONE, false)).toBe(NO_KNOWN_HAZARDS);
    expect(formHazardLine({ ...NONE, wentThrough: true }, false)).toBe(
      'No hazards are marked on this lake now, but someone went through the ice.',
    );
    expect(formHazardLine({ ...NONE, features: ['spring_current'] }, false)).toBe(
      'No hazards are marked on this lake now. Weak every season: spring / current.',
    );
    expect(
      formHazardLine({ hazards: 0, features: ['spring_current'], wentThrough: true }, false),
    ).toBe(
      'No hazards are marked on this lake now, but someone went through the ice. Weak every season: spring / current.',
    );
  });

  it.each(
    [undefined, 0, 2].flatMap((hazards) =>
      [undefined, [], ['delta']].flatMap((features) =>
        [undefined, false, true].map((wentThrough) => ({ hazards, features, wentThrough })),
      ),
    ),
  )(
    'says none is known only when all of it is read: $hazards up, $features, someone went through: $wentThrough',
    (known) => {
      for (const reading of [true, false]) {
        const said = formHazardLine(known, reading);
        // The list says it where there's one, and is never silent where there isn't.
        expect(said === null).toBe((known.hazards ?? 0) > 0);
        const { hazards, features, wentThrough } = known;
        expect(said === NO_KNOWN_HAZARDS).toBe(
          hazards === 0 && features?.length === 0 && wentThrough === false,
        );
        if (hazards === undefined)
          expect(said).toBe(reading ? LOOKING_UP_HAZARDS : HAZARDS_NOT_READ);
        if (said !== NO_KNOWN_HAZARDS) expect(said ?? '').not.toMatch(/no known|safe|clear/i);
      }
    },
  );
});
