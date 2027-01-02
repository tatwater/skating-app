import { describe, expect, it } from 'vitest';

import { validateBodiesSearch } from '../../bodies/bodiesSearch';
import { camId } from '../camFixtures';
import { placingQueryOf, placingSearchFor } from './placingSearch';

const item = camId(1);
const from = '/admin/body/k17a2b3c4d5e6f7g8h9j0k1m2n3p4q5r?tab=cams';

describe('the camera places lane in the URL', () => {
  it('reads back what it writes, through the Corpus route’s own check', () => {
    for (const query of [
      { item: null, from: null },
      { item, from: null },
      { item, from },
    ]) {
      expect(placingQueryOf(validateBodiesSearch({ ...placingSearchFor(query) }))).toEqual(query);
    }
  });

  it('is no other lane', () => {
    expect(placingQueryOf({ lane: 'hazard-merges' })).toBeNull();
    expect(validateBodiesSearch({ lane: 'active', from })).not.toHaveProperty('from');
  });

  it('drops a camera that isn’t one, and a way back to anywhere but a lake’s page', () => {
    const lane = 'camera-places';
    expect(placingQueryOf({ lane, item: 'x/y', from })).toEqual({ item: null, from: null });
    for (const bad of ['https://example.com/admin/body/x', '//example.com', '/admin/inbox', 7]) {
      expect(placingQueryOf({ lane, item, from: bad })).toEqual({ item, from: null });
    }
  });
});
