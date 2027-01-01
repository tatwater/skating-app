import { d3Banned } from '@skating/core';
import { describe, expect, it } from 'vitest';

import * as words from './machineryWords';
import {
  countName,
  errorClassLine,
  HEALTH_WORD_TAIL,
  healthWordCounted,
  laneTailWords,
  passesWords,
  retryHelps,
  scopeWords,
  zeroLine,
} from './machineryWords';

const NOW = Date.UTC(2026, 9, 12, 18, 12);

describe('the sidebar’s tail', () => {
  it.each([
    ['stalled', 'stalled', 'bad'],
    ['failed', 'failed', 'bad'],
    ['refused', 'refused', 'bad'],
    ['checksFailed', 'checks failed', 'bad'],
    ['late', 'late', 'warn'],
    ['waiting', 'waiting', 'warn'],
    ['notRecorded', 'no heartbeat', 'warn'],
    ['running', 'running', 'lit'],
    ['never', 'not run', 'default'],
  ] as const)('words %s', (state, word, tone) => {
    expect(laneTailWords(state, NOW, NOW)).toEqual({ word, tone });
  });

  it('says ok and how long ago, and ok alone with no time', () => {
    expect(laneTailWords('ok', NOW - 2 * 60_000, NOW)).toEqual({
      word: 'ok 2 min',
      tone: 'default',
    });
    expect(laneTailWords('finished', null, NOW)).toEqual({ word: 'ok', tone: 'default' });
  });

  it('says a state from a newer server as a dash, never ok and never a crash', () => {
    expect(laneTailWords('somethingNew' as never, NOW, NOW)).toEqual({
      word: '—',
      tone: 'default',
    });
  });
});

describe('Inbox Zero’s line', () => {
  it('speaks only when a run needs a person', () => {
    expect(zeroLine('stalled')).toBe('1 run stalled');
    expect(zeroLine('waiting')).toBe('1 run stalled, waited on');
    expect(zeroLine('late')).toBe('1 run late');
    expect(zeroLine('failed')).toBe('The last run failed');
    expect(zeroLine('refused')).toBe('The last run was refused');
    expect(zeroLine('checksFailed')).toBe('The last run failed its checks');
    expect(zeroLine('notRecorded')).toBe('1 run with no heartbeat');
    for (const quiet of ['running', 'ok', 'never', 'finished']) expect(zeroLine(quiet)).toBeNull();
  });
});

describe('the sub-line’s pieces', () => {
  it('writes passes against the plan, or alone when the plan wasn’t kept', () => {
    expect(passesWords(2, 10)).toBe('2 of 10 passes');
    expect(passesWords(1, null)).toBe('1 pass');
    expect(passesWords(1_200, null)).toBe('1,200 passes');
  });

  it('turns a stored count’s name into words', () => {
    expect(countName('placeNamesQueued')).toBe('place names queued');
    expect(countName('rows_folded')).toBe('rows folded');
    expect(countName('batches-applied')).toBe('batches applied');
  });

  it('writes the scope, its states only when it wasn’t the whole corpus', () => {
    expect(scopeWords({ pass: 'full-canonical', states: ['VT', 'NH'], complete: true })).toBe(
      'Full canonical',
    );
    expect(scopeWords({ pass: 'one-state', states: ['VT'], complete: false })).toBe(
      'One state · VT',
    );
    expect(scopeWords({ pass: 'one-state', states: [], complete: false })).toBe('One state');
    expect(scopeWords({ pass: '', states: null, complete: false })).toBe('Not recorded');
  });

  it('counts the list’s end honestly before the history is indexed', () => {
    expect(words.allRuns(41)).toBe('All 41');
    expect(words.listedSoFar(3)).toBe('3 listed so far');
    expect(words.bodiesLoaded(1)).toBe('1 body loaded');
    expect(words.stoppedAt('merge')).toBe('Stopped at merge');
    expect(words.headlineWords('rowsDemoted', 412)).toBe('412 rows demoted');
  });
});

describe('the words themselves', () => {
  it('say nothing about the ice, and carry no decision numbers or section marks', () => {
    const all = Object.values(words)
      .flatMap((w) => (typeof w === 'string' ? [w] : typeof w === 'object' ? Object.values(w) : []))
      .join(' ');
    expect(all).not.toMatch(/\bsafe\b|skateable|good to go|\bD\d+\b|§/i);
  });
});

describe('a count of readings in one state (Health’s callouts and cells)', () => {
  it('says the count, then the tail word', () => {
    expect(healthWordCounted(1, 'stalled')).toBe('1 stalled');
    expect(healthWordCounted(2, 'failed')).toBe('2 failed');
    expect(healthWordCounted(1, 'refused')).toBe('1 refused');
    expect(healthWordCounted(1_200, 'late')).toBe('1,200 late');
  });
  it('says checks failed as a phrase of its own, never “1 checks failed”', () => {
    expect(healthWordCounted(1, 'checksFailed')).toBe('1 failed its checks');
    expect(healthWordCounted(2, 'checksFailed')).toBe('2 failed their checks');
    expect(HEALTH_WORD_TAIL.checksFailed).toBe('checks failed');
  });
  it('says nothing about the ice (D3), in any form of checks failed', () => {
    for (const w of [
      HEALTH_WORD_TAIL.checksFailed,
      words.HEALTH_WORD_TITLE.checksFailed,
      healthWordCounted(1, 'checksFailed'),
      healthWordCounted(2, 'checksFailed'),
      zeroLine('checksFailed') ?? '',
      laneTailWords('checksFailed', NOW, NOW).word,
    ]) {
      expect(d3Banned(w), w).toBeNull();
    }
  });
});

describe('a recorded error class', () => {
  it('says what happened, a service’s status among it, and an unknown class as itself', () => {
    expect(errorClassLine('ArrayTooLong')).toBe(
      'A list or an outline has more points than we can save',
    );
    expect(errorClassLine('Http503')).toBe('The service answered with an error (503)');
    expect(errorClassLine('HttpTeapot')).toBe('HttpTeapot');
  });

  it.each([
    ['ArrayTooLong', 'no'],
    ['ValueTooLarge', 'no'],
    ['NoKey', 'setup'],
    ['TimedOut', 'maybe'],
    ['Unreachable', 'maybe'],
    ['Http403', 'limit'],
    ['QuotaSpent', 'limit'],
    ['DayLine', 'limit'],
    ['Http429', 'maybe'],
    ['Http503', 'maybe'],
    ['Http410', 'unsure'],
    ['Error', 'unsure'],
    ['TypeError', 'unsure'],
  ] as const)('%s: whether another try can help is %s', (cls, helps) => {
    expect(retryHelps(cls)).toBe(helps);
  });
});
