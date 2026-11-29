/** `nameDropWord` (B01-7b, D330): the word our name rule refused a catalog's copy for. */

import { describe, expect, it } from 'vitest';
import { classifyName, nameDropWord } from './waterClass';

describe('nameDropWord', () => {
  it.each([
    ['Big Parker Pit', 'pit'],
    ['Morey Hole', 'hole'],
    ['Naukeag Pool', 'pool'],
    ['Little River', 'river'],
    ['Wastewater Treatment Basin', 'wastewater'],
    ['Canal Basin Park', 'canal'],
    ['Bear Hole Resevoir', 'hole'],
    ['Rivière du Loup', 'riviere'],
  ])('%s → %s, exactly when classifyName drops it', (name, word) => {
    expect(classifyName(name)?.outcome).toBe('drop');
    expect(nameDropWord(name)).toBe(word);
  });

  it.each(['Basin Pond', 'Clay Pit Pond', 'Bearhole Reservoir', 'Big Pond', 'Unnamed', ''])(
    '%s → undefined (a keep-word wins, or nothing matched)',
    (name) => {
      expect(classifyName(name)?.outcome).not.toBe('drop');
      expect(nameDropWord(name)).toBeUndefined();
    },
  );
});
