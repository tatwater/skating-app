import { describe, expect, it } from 'vitest';

import {
  NO_ALERT_IS_NOT_ALL_CLEAR,
  NO_KNOWN_HAZARDS,
  NO_KNOWN_HAZARDS_IN_BAY,
  NO_KNOWN_HAZARDS_SHORT,
} from './hazardCopy';
import { KNOW_BEFORE_YOU_GO } from './knowBeforeYouGo';
import { unbroken } from './unbroken';

/** Where a line may end. */
const pieces = (text: string) => text.split(/[ \n]/);

describe('words that say something isn’t safe', () => {
  const whys = KNOW_BEFORE_YOU_GO.questions.map(({ why }) => why).filter((why) => /safe/.test(why));
  it.each<readonly [text: string, whole: string]>([
    [NO_KNOWN_HAZARDS, 'not mean the ice is safe'],
    [NO_KNOWN_HAZARDS_IN_BAY, 'not mean the ice is safe'],
    [NO_KNOWN_HAZARDS_SHORT, 'not mean the ice is safe.'],
    [NO_ALERT_IS_NOT_ALL_CLEAR, 'not mean the ice is safe'],
    ...whys.map((why) => [why, 'never 100% safe.'] as const),
    [
      'Peers’ observations — never a guarantee that ice is safe. You decide.',
      'never a guarantee that ice is safe.',
    ],
    ['It’s not a promise it’s safe, and ridges change.', 'not a promise it’s safe,'],
  ])('never leaves the “safe” without its “not”: %s', (text, whole) => {
    const kept = unbroken(text);
    expect(pieces(kept)).toContain(whole.replaceAll(' ', '\u00A0'));
    // The same words, and the rest of them breaks as it did.
    expect(kept.replaceAll('\u00A0', ' ')).toBe(text);
    expect(pieces(kept)).toHaveLength(pieces(text).length - whole.split(' ').length + 1);
  });

  it('leaves alone what has none, or has the two in different sentences or far apart', () => {
    for (const text of [
      'This report has hazards that aren’t on the map.',
      'I did not go. Everyone is safe.',
      'It’s safe to close the app.',
      `not ${'very '.repeat(12)}safe`,
    ])
      expect(unbroken(text)).toBe(text);
  });
});
