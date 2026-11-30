import { describe, expect, it } from 'vitest';

import { validateAerialSearch } from './aerialSearch';

const RUN = 'k00000000000000000000000000000001';

describe('Machinery › Summer aerial’s search', () => {
  it('keeps a build’s campaign id and a run id, trimmed, and drops everything else', () => {
    expect(validateAerialSearch({ build: ' naip-20261201 ', run: ` ${RUN} `, lane: 'x' })).toEqual({
      build: 'naip-20261201',
      run: RUN,
    });
    expect(validateAerialSearch({ build: 'naip-pilot-20261127' })).toEqual({
      build: 'naip-pilot-20261127',
    });
    expect(validateAerialSearch({})).toEqual({});
  });

  it.each([
    ['not a string', 20261201],
    ['empty', ''],
    ['a corpus campaign', 'a07a-20261012'],
    ['short a digit', 'naip-2026120'],
    ['a path', 'naip-20261201/../x'],
  ])('drops a build that is %s', (_why, raw) => {
    expect(validateAerialSearch({ build: raw })).toEqual({});
  });

  it('drops a run that isn’t an id', () => {
    expect(validateAerialSearch({ run: 'k0000/../x' })).toEqual({});
  });
});
