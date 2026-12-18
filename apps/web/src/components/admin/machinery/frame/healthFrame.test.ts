import { HEALTH_FAMILY_OF, HEALTH_WORDS, healthCounts, healthVerdict } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { machineryFromSummary } from '../../overview/overviewData';
import { HEALTH_NOW, healthCron, healthSummaryFixture } from '../health/healthFixtures';
import { healthPageOf } from '../health/healthModel';
import { healthLaneWords } from '../laneHealth';
import type { HealthSummaryView } from '../machineryTypes';
import { healthLaneTail, machineryCounts, machineryRailCount } from './healthFrame';

/**
 * **One number for one thing** (board 6.0 drew 1 on the rail and 3 on the Health lane): the rail's
 * Machinery badge, the Health lane's figure and the Overview card's *needs a hand* all count from the
 * one summary the console reads, the same way — and the lane's ink and the card's agree with it.
 */

const JOBS = Object.keys(HEALTH_FAMILY_OF);

/** A summary as the server answers it: each cron's verdict, the callouts its `healthCounts`. */
function summaryOf(
  words: readonly (typeof HEALTH_WORDS)[number][],
  corpus: (typeof HEALTH_WORDS)[number] | null,
  enrichment: (typeof HEALTH_WORDS)[number] | null = null,
): HealthSummaryView {
  const crons = JOBS.map((job, i) =>
    healthCron(job, { verdict: healthVerdict(words[i % words.length] ?? 'ok') }),
  );
  return healthSummaryFixture({
    crons,
    counts: healthCounts(crons.map((c) => c.verdict)),
    corpus:
      corpus === null
        ? null
        : { runId: 'k1' as never, label: 'a07a', verdict: healthVerdict(corpus), at: 1 },
    enrichment:
      enrichment === null
        ? null
        : { runId: 'e1' as never, label: 'Depth', verdict: healthVerdict(enrichment), at: 1 },
  });
}

const word = fc.constantFrom(...HEALTH_WORDS);

describe('the rail badge, the Health lane, Health’s callouts and the Overview card', () => {
  it('count one number, whatever the crons and the laptop runs say', () => {
    fc.assert(
      fc.property(
        fc.array(word, { minLength: 1, maxLength: 60 }),
        fc.option(word, { nil: null }),
        fc.option(word, { nil: null }),
        fc.integer({ min: 0, max: 180 }),
        (ws, c, e, laterMin) => {
          const summary = summaryOf(ws, c, e);
          const counts = machineryCounts(summary);
          const lane = healthLaneTail(summary);
          const rail = machineryRailCount(summary);
          const card = machineryFromSummary(summary);
          // The page, on a clock running ahead of the answer: its callouts still say the frame's count.
          const page = healthPageOf({
            summary,
            week: undefined,
            meters: undefined,
            openMeteoToday: undefined,
            now: HEALTH_NOW + laterMin * 60_000,
          });
          expect(lane).toEqual(counts);
          expect(card?.counts).toEqual(counts);
          expect(page.counts).toEqual(counts);
          expect({
            needsHand: page.callouts.red.reduce((n, p) => n + p.count, 0),
            retrying: page.callouts.amber.reduce((n, p) => n + p.count, 0),
          }).toEqual(counts);
          // The badge is the needs-a-hand figure, red, and nothing at zero.
          if (counts === undefined) throw new Error('read');
          if (counts.needsHand === 0) expect(rail).toEqual({});
          else expect(rail).toEqual({ count: counts.needsHand, countTone: 'bad' });
          // The lane's figure is the badge's whenever the badge shows.
          const words = healthLaneWords(counts);
          if (rail.count !== undefined)
            expect(words).toEqual({ word: String(rail.count), tone: 'bad' });
        },
      ),
    );
  });

  it('count every red cron and a red laptop run as needing a hand, every amber as retrying', () => {
    const summary = summaryOf(['failed', 'parked', 'late', 'retrying', 'ok', 'running'], 'stalled');
    const reds = summary.crons.filter((c) => c.verdict.tone === 'red').length;
    const ambers = summary.crons.filter((c) => c.verdict.tone === 'amber').length;
    expect(machineryCounts(summary)).toEqual({ needsHand: reds + 1, retrying: ambers });
    const late = summaryOf(['ok'], 'late');
    expect(machineryCounts(late)).toEqual({ needsHand: 0, retrying: 1 });
    // A failed or stalled enrichment run needs a hand too; a late one retries.
    expect(machineryCounts(summaryOf(['ok'], null, 'failed'))).toEqual({
      needsHand: 1,
      retrying: 0,
    });
    expect(machineryCounts(summaryOf(['ok'], 'stalled', 'stalled'))).toEqual({
      needsHand: 2,
      retrying: 0,
    });
    expect(machineryRailCount(summaryOf(['ok'], null, 'stalled'))).toEqual({
      count: 1,
      countTone: 'bad',
    });
    expect(machineryRailCount(late)).toEqual({});
    // No tier (B07 §2.3): one item needing a hand, as the server counts it — badge and card alike.
    const noTier = { ...summaryOf(['ok'], null), sharedData: 'noTier' as const };
    expect(machineryCounts(noTier)).toEqual({ needsHand: 1, retrying: 0 });
    expect(machineryRailCount(noTier)).toEqual({ count: 1, countTone: 'bad' });
    expect(machineryCounts({ ...noTier, sharedData: 'devUntilCutover' })).toEqual({
      needsHand: 0,
      retrying: 0,
    });
    expect(healthLaneWords(machineryCounts(late) ?? { needsHand: 9, retrying: 9 })).toEqual({
      word: '1',
      tone: 'warn',
    });
  });

  it('count a summer aerial build’s stalled or failed stage as a stalled campaign: the rail rises', () => {
    const aerial = (w: (typeof HEALTH_WORDS)[number]) => ({
      ...summaryOf(['ok'], null),
      aerial: {
        runId: 'a1' as never,
        label: 'tiles naip-20261201',
        verdict: healthVerdict(w),
        at: 1,
      },
    });
    expect(machineryRailCount(aerial('stalled'))).toEqual({ count: 1, countTone: 'bad' });
    expect(machineryRailCount(aerial('failed'))).toEqual({ count: 1, countTone: 'bad' });
    expect(machineryCounts(aerial('late'))).toEqual({ needsHand: 0, retrying: 1 });
    expect(machineryRailCount(aerial('running'))).toEqual({});
    // With the corpus and enrichment runs stalled too: three.
    expect(
      machineryCounts({
        ...summaryOf(['ok'], 'stalled', 'failed'),
        aerial: aerial('stalled').aerial,
      }),
    ).toEqual({ needsHand: 3, retrying: 0 });
    // An older answer with no aerial field, or none listed, counts nothing for it.
    expect(machineryCounts({ ...summaryOf(['ok'], null), aerial: null })).toEqual({
      needsHand: 0,
      retrying: 0,
    });
  });

  it('draw nothing while the summary isn’t read — loading, failed, or not the viewer’s', () => {
    expect(machineryCounts(undefined)).toBeUndefined();
    expect(healthLaneTail(undefined)).toBeUndefined();
    expect(machineryRailCount(undefined)).toEqual({});
  });

  it('say nothing on the rail when all is quiet, never a 0', () => {
    const quiet = summaryOf(['ok', 'running', 'notRecorded'], 'running');
    expect(machineryRailCount(quiet)).toEqual({});
    expect(healthLaneWords(machineryCounts(quiet) ?? { needsHand: 1, retrying: 0 })).toEqual({
      word: 'ok',
      tone: 'default',
    });
  });
});
