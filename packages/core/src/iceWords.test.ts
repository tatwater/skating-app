import { describe, expect, it } from 'vitest';
import { wordChip } from './iceWords';
import { ICE_TYPES, SURFACE_TAGS } from './types';

const meaningOf = (type: string) => wordChip({ type }).meaning;
const ALL = [...ICE_TYPES, ...SURFACE_TAGS];

describe('what an ice or surface word means (D661)', () => {
  it('is, word for word, what the founder approved', () => {
    const said = ALL.flatMap((type) => {
      const { word, meaning } = wordChip({ type });
      return meaning === undefined ? [] : [`${word}: ${meaning}`];
    });
    expect(said).toEqual([
      'Black ice: Clear ice that looks dark because you can see into the water. It forms when calm water freezes with no snow on it.',
      'Snow ice: White ice full of tiny bubbles. It forms when snow gets soaked and freezes.',
      'White ice: Ice that looks white from the air trapped in it. It’s often snow ice.',
      'Gray ice: Dull ice, between black and white. It’s often slush that froze, or ice with water in it.',
      'Shell ice: A thin layer with air under it, left when the water below drained away.',
      'Sandwich ice: Layers of ice with water, slush or snow between them.',
      'Crust ice: A hard, frozen layer on top of snow, made by a thaw or rain and then cold.',
      'Pack ice: Broken pieces that wind pushed together and that then froze in place.',
      'Plate ice: Flat, broken sheets of ice that froze together.',
      'Candled ice: Ice that has come apart into upright crystals, like a bundle of candles. Sun and warm weather do it.',
      'Glass: Very smooth, clear ice with almost no texture.',
      'Orange peel: Small, shallow dimples all over, like the skin of an orange.',
      'Rubble: Loose or frozen-in chunks of broken ice.',
      'Drifted: Snow the wind has piled in some places and cleared from others.',
      'Overflow: Water that has come up onto the top of the ice.',
      'Frozen chop: Small waves or ripples that froze in place.',
      'Windswept: Ice the wind has cleared of snow.',
    ]);
  });

  it('isn’t given for a word that explains itself, or one this app doesn’t know', () => {
    expect(ALL.filter((type) => meaningOf(type) === undefined)).toEqual([
      'smooth',
      'rough',
      'bumpy',
      'cracked_surface',
      'snow_covered',
      'slushy',
      'wet',
    ]);
    expect(wordChip({ type: 'frazil_ice' })).toEqual({ word: 'Frazil ice', text: 'Frazil ice' });
    expect(meaningOf('toString')).toBeUndefined();
  });

  it('says what ice is, never how strong it is or whether to go on it (D3)', () => {
    for (const type of ALL) {
      expect(meaningOf(type) ?? '').not.toMatch(
        /\b(un)?safe(ly|ty)?\b|skat(e|ing|able|eable)\b|good to go|all[- ]clear|\bstrong|\bsolid\b|\bhold(s|ing)?\b|\bbest\b|\bideal\b|\bavoid\b|\bdanger|\bweak|\bthick\b|predict|\bwill\b/i,
      );
    }
  });

  it('keeps the word apart from where it was, which the chip says too', () => {
    expect(wordChip({ type: 'black_ice', where: { sector: 'N' } })).toMatchObject({
      word: 'Black ice',
      text: 'Black ice, north end',
    });
    for (const type of ALL)
      expect(
        wordChip({ type, where: { extent: 'patches' } }).text.startsWith(wordChip({ type }).word),
      ).toBe(true);
  });
});
