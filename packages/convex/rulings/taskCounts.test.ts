import { describe, expect, test } from 'vitest';
import { taskCountKeysOf } from './taskCounts';

describe('the Corpus queue’s count keys', () => {
  test('an open task stands in its lane and its tab; a lane without tabs, its lane alone', () => {
    expect(
      taskCountKeysOf('corpusTasks', { status: 'open', lane: 'duplicates', facet: 'suspected' }),
    ).toEqual(['open:duplicates', 'open:duplicates:suspected']);
    expect(
      taskCountKeysOf('corpusTasks', { status: 'open', lane: 'promotion', facet: '' }),
    ).toEqual(['open:promotion']);
    expect(
      taskCountKeysOf('corpusTasks', { status: 'decided', lane: 'duplicates', facet: 'suspected' }),
    ).toEqual([]);
  });

  test('an open place name stands in its lane; a decided one in none', () => {
    expect(taskCountKeysOf('corpusPlaceNames', { status: 'open' })).toEqual(['open:placeNames']);
    expect(taskCountKeysOf('corpusPlaceNames', { status: 'placed' })).toEqual([]);
  });
});
