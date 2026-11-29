import { HEALTH_WORD_TONE, HEALTH_WORDS, healthVerdict } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { countsTone, foldLaneHealth, healthLaneWords, laneHealthOf } from './laneHealth';
import { TAIL_TONE_OF } from './words/machineryWords';

describe('a lane folded with the server’s verdict', () => {
  const worst = { state: 'ok' as const, at: 5 };
  it('lets the server’s red or amber stand where it is worse, keeping the re-read’s time', () => {
    expect(foldLaneHealth(worst, healthVerdict('parked'))).toEqual({ state: 'parked', at: 5 });
    expect(foldLaneHealth(worst, healthVerdict('retrying'))).toEqual({ state: 'retrying', at: 5 });
    expect(foldLaneHealth({ state: 'late', at: 1 }, healthVerdict('retried'))).toEqual({
      state: 'late',
      at: 1,
    });
  });
  it('never takes a calmer word (an older clock’s) or no verdict', () => {
    expect(foldLaneHealth(worst, healthVerdict('running'))).toBe(worst);
    expect(foldLaneHealth({ state: 'notRecorded', at: null }, healthVerdict('ok'))).toEqual({
      state: 'notRecorded',
      at: null,
    });
    expect(foldLaneHealth(worst, null)).toBe(worst);
  });
  it('never reads calmer than either side', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...HEALTH_WORDS),
        fc.constantFrom(...HEALTH_WORDS),
        (mine, theirs) => {
          const folded = foldLaneHealth({ state: mine, at: 1 }, healthVerdict(theirs));
          expect(HEALTH_WORDS.indexOf(folded.state)).toBeLessThanOrEqual(
            HEALTH_WORDS.indexOf(mine),
          );
          const tone = HEALTH_WORD_TONE[theirs];
          if (tone === 'red' || tone === 'amber') {
            expect(HEALTH_WORDS.indexOf(folded.state)).toBeLessThanOrEqual(
              HEALTH_WORDS.indexOf(theirs),
            );
          }
        },
      ),
    );
  });
  it('reads only a verdict whose word this build knows', () => {
    expect(laneHealthOf({ word: 'parked', tone: 'amber' })).toEqual(healthVerdict('parked'));
    expect(laneHealthOf({ word: 'odd' })).toBeNull();
    expect(laneHealthOf('parked')).toBeNull();
    expect(laneHealthOf(null)).toBeNull();
    expect(laneHealthOf(undefined)).toBeNull();
  });
});

describe('the Health lane’s tail', () => {
  it('is the needs-a-hand count in red, else the retrying count in amber, else a quiet ok', () => {
    expect(healthLaneWords({ needsHand: 3, retrying: 2 })).toEqual({ word: '3', tone: 'bad' });
    expect(healthLaneWords({ needsHand: 0, retrying: 2 })).toEqual({ word: '2', tone: 'warn' });
    expect(healthLaneWords({ needsHand: 0, retrying: 0 })).toEqual({ word: 'ok', tone: 'default' });
    expect(healthLaneWords({ needsHand: 1_204, retrying: 0 }).word).toBe('1,204');
  });
  it('takes its ink from the one tone table, and never draws a 0', () => {
    fc.assert(
      fc.property(fc.nat(500), fc.nat(500), (needsHand, retrying) => {
        const counts = { needsHand, retrying };
        const words = healthLaneWords(counts);
        expect(words.tone).toBe(TAIL_TONE_OF[countsTone(counts)]);
        expect(words.word).not.toBe('0');
      }),
    );
  });
});
