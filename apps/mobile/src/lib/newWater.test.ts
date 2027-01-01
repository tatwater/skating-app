import { ConvexError } from 'convex/values';
import { describe, expect, test } from 'vitest';
import { knownWaterIn } from './newWater';

describe('knownWaterIn', () => {
  test.each(['known_water', 'removed_water'])('names the water body on %s', (code) => {
    const error = new ConvexError({ code, message: 'It’s on the map.', waterBodyId: 'w1' });
    expect(knownWaterIn(error)).toEqual({ waterBodyId: 'w1', message: 'It’s on the map.' });
  });

  test.each([
    ['another refusal', new ConvexError({ code: 'possible_duplicate', message: 'Is it this?' })],
    ['a refusal that names no water body', new ConvexError({ code: 'known_water', message: 'x' })],
    ['a refusal in words alone', new ConvexError('Activity not found')],
    ['a refusal with nothing in it', new ConvexError(null)],
    ['a lost connection', new Error('offline')],
  ])('leaves %s to the form', (_what, error) => {
    expect(knownWaterIn(error)).toBeNull();
  });
});
