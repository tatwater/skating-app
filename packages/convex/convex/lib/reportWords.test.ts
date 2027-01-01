import { describe, expect, test } from 'vitest';
import type { Id } from '../_generated/dataModel';
import { hasOwnWords, postWordsOf, reportLine } from './reportWords';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}` as Id<'reports'>);

describe('a report’s words (D185)', () => {
  test('a post’s words, and whether for several reports; none when it holds none', () => {
    expect(postWordsOf({ title: ' North end ', body: 'Gray ice', reportIds: ids(2) })).toEqual({
      title: 'North end',
      body: 'Gray ice',
      several: true,
    });
    expect(postWordsOf({ title: 'North end', reportIds: ids(1) })).toMatchObject({
      body: null,
      several: false,
    });
    expect(postWordsOf({ title: '  ', body: '\n', reportIds: ids(1) })).toBeNull();
    expect(postWordsOf(null)).toBeNull();
    expect(postWordsOf(undefined)).toBeNull();
  });

  test('a line is its own words first, then its post’s prose, then the title', () => {
    const post = { title: 'North end', body: 'Gray ice', reportIds: ids(1) };
    expect(reportLine({ notes: ' Thin at the inlet ' }, post)).toBe('Thin at the inlet');
    expect(reportLine({ notes: '  ' }, post)).toBe('Gray ice');
    expect(reportLine({}, { title: 'North end', reportIds: ids(1) })).toBe('North end');
    expect(reportLine({}, null)).toBe('');
    expect(reportLine({}, { reportIds: ids(3) })).toBe('');
    expect([hasOwnWords({}), hasOwnWords({ notes: ' ' }), hasOwnWords({ notes: 'x' })]).toEqual([
      false,
      false,
      true,
    ]);
  });

  test('of several reports, it says the words are the whole post’s', () => {
    expect(reportLine({}, { body: 'Two lakes today', reportIds: ids(2) })).toBe(
      'From its post: Two lakes today',
    );
  });
});
