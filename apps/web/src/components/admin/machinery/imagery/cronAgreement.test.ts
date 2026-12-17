import { HEALTH_WORD_TONE, HEALTH_WORDS, type HealthWord, healthState } from '@skating/core';
import { describe, expect, test } from 'vitest';

import { jobWord } from '../../overview/OverviewCards';
import { type HealthSummaryCron, machineryFromSummary } from '../../overview/overviewData';
import { IMAGERY_JOBS, MORE_STATE_JOBS, NOW, STATE_JOBS } from '../crons/cronFixtures';
import { CRON_TONE_OF, CRON_WORD_TONE, type CronWork, cronReading } from '../crons/cronModel';
import { CRON_STATE_WORDS } from '../crons/cronWords';
import { type WeatherTailCron, weatherReading } from '../weather/weatherModel';
import { STATE_WORDS as WEATHER_STATE_WORDS } from '../weather/weatherWords';
import { HEALTH_WORD_TAIL, HEALTH_WORD_TITLE, TAIL_TONE_OF } from '../words/machineryWords';
import { cronStateAt, worstCron } from './imageryModel';
import { imageryRunHeadline, imageryTailWords } from './imageryWords';

/**
 * **One rule, every place a cron is drawn** (D356): at the same `now`, Machinery's cron card
 * (`cronReading`), the Imagery lane and head (`cronStateAt`, `worstCron`), Weather's rows
 * (`weatherReading`) and the Overview's row (`machineryFromSummary` over the server's verdict) give a
 * cron one word and one tone — and every surface spells a word the same way, from one table.
 */
describe('the card, the lane, Weather and the Overview read one rule', () => {
  const plain = [...STATE_JOBS, ...IMAGERY_JOBS.map((job) => ({ name: job.job, job }))];
  const moments = [NOW, NOW + 4 * 60_000, NOW + 40 * 60_000, NOW + 8 * 3_600_000];

  test.each(moments)('each cron at %i', (now) => {
    for (const { job } of plain) {
      const card = cronReading(job, now);
      const lane = cronStateAt(job, now);
      const weather = weatherReading({ ...job, openRun: null } as WeatherTailCron, now);
      expect([job.job, lane.state, lane.at]).toEqual([job.job, card.state, card.at]);
      expect([job.job, weather.state, weather.tone]).toEqual([job.job, card.state, card.tone]);
    }
  });

  test.each(moments)('the Overview’s row is the card’s word and time at %i', (now) => {
    const all: { job: (typeof plain)[number]['job']; work?: CronWork }[] = [
      ...plain,
      ...MORE_STATE_JOBS,
    ];
    for (const { job, work } of all) {
      const card = cronReading(job, now, undefined, work);
      // What the summary sends for the cron: the rule's verdict at its `answeredAt`, and its inputs.
      const cron = {
        job: job.job,
        title: job.title,
        family: 'imagery',
        pipeline: job.pipeline,
        schedule: job.schedule,
        record: job.record,
        inputs: job.inputs,
        facts: card.facts,
        capped: work?.capped === true,
        lastRun: job.lastRun,
        lastOkAt: null,
        lastError: null,
        openRun: null,
        verdict: healthState(
          { liveness: card.liveness, lastRun: job.lastRun, open: null, facts: card.facts },
          now,
        ),
      } as HealthSummaryCron;
      const counts = { needsHand: 0, retrying: 0 };
      const row = machineryFromSummary({
        answeredAt: now,
        crons: [cron],
        running: [],
        counts,
        corpus: null,
        enrichment: null,
      })?.jobs[0];
      expect([job.job, row?.state, row?.at]).toEqual([job.job, card.state, card.at]);
    }
  });

  test('the lane’s worst ranks by the rule’s words, the newest among equals', () => {
    for (const now of moments) {
      const states = IMAGERY_JOBS.map((j) => cronReading(j, now));
      const best = Math.min(...states.map((r) => HEALTH_WORDS.indexOf(r.state)));
      expect(HEALTH_WORDS.indexOf(worstCron(IMAGERY_JOBS, now).state)).toBe(best);
    }
    expect(worstCron([], NOW)).toEqual({ state: 'notRecorded', at: null });
  });

  test('red only when a person must step in; amber while it retries on its own', () => {
    const word = (name: string) =>
      cronReading(
        [...STATE_JOBS, ...MORE_STATE_JOBS].find((s) => s.name === name)?.job ?? IMAGERY_JOBS[0],
        NOW,
        undefined,
        MORE_STATE_JOBS.find((s) => s.name === name)?.work,
      );
    for (const name of ['retrying', 'retrying-2', 'retrying-cut', 'retried', 'retried-today']) {
      expect([name, word(name).tone]).toEqual([name, 'warn']);
    }
    for (const name of ['failed', 'cutOff', 'parked', 'parked-capped', 'stalled']) {
      expect([name, word(name).tone]).toEqual([name, 'bad']);
    }
  });
});

describe('one word for each state, on every page', () => {
  const words = HEALTH_WORDS as readonly HealthWord[];

  test('the card, Weather, the Overview and the lanes spell each word from one table', () => {
    for (const w of words) {
      expect(CRON_STATE_WORDS[w]).toBe(HEALTH_WORD_TITLE[w]);
      expect(WEATHER_STATE_WORDS[w]).toBe(HEALTH_WORD_TITLE[w]);
      expect(jobWord({ state: w })).toBe(HEALTH_WORD_TAIL[w]);
      if (w !== 'ok')
        expect(imageryTailWords({ state: w, at: null }, NOW).word).toBe(HEALTH_WORD_TAIL[w]);
      // The two forms are one word: on time is plain *ok* in a tail.
      expect(HEALTH_WORD_TAIL[w]).toBe(w === 'ok' ? 'ok' : HEALTH_WORD_TITLE[w].toLowerCase());
    }
  });

  test('a word has one tone on every page', () => {
    for (const w of words) {
      const tone = HEALTH_WORD_TONE[w];
      expect(CRON_WORD_TONE[w]).toBe(CRON_TONE_OF[tone]);
      if (w !== 'ok')
        expect(imageryTailWords({ state: w, at: null }, NOW).tone).toBe(TAIL_TONE_OF[tone]);
    }
    expect(CRON_TONE_OF).toEqual({
      red: 'bad',
      amber: 'warn',
      live: 'live',
      ok: 'quiet',
      quiet: 'hollow',
    });
    expect(TAIL_TONE_OF).toEqual({
      red: 'bad',
      amber: 'warn',
      live: 'lit',
      ok: 'default',
      quiet: 'default',
    });
  });

  test('the words say what each state means, never a word about the ice', () => {
    expect(HEALTH_WORD_TITLE).toEqual({
      // The deployment's own word (B07 §2.3: no tier set), never a cron's.
      noTier: 'No tier set',
      stalled: 'Stalled',
      cutOff: 'Cut off',
      failed: 'Failed',
      // A laptop run's word only (a summer aerial build that refused), never a cron's.
      refused: 'Refused',
      // A summer aerial build's word only (its verify's checks found problems), never a cron's.
      checksFailed: 'Checks failed',
      parked: 'Parked',
      late: 'Late',
      retrying: 'Retrying',
      retried: 'Retried',
      running: 'Running',
      ok: 'On time',
      waitingOnYou: 'Waiting on you',
      notRecorded: 'Not recorded yet',
      // A production-only job on a deployment that doesn't write shared data (B07 §2.3).
      notRunHere: 'Not run here',
    });
    for (const w of words) {
      expect(HEALTH_WORD_TITLE[w]).not.toMatch(/\b(ice|safe|skate|frozen|clear)/i);
    }
  });
});

describe('what a run did, in the page’s words', () => {
  const run = (
    outcome: string,
    counts: Record<string, number> | null,
    detail: string | null = null,
  ) => ({
    outcome,
    counts,
    detail,
  });
  test('the poll, the pump and the index', () => {
    expect(imageryRunHeadline('poll', run('ok', { selected: 10, queued: 6 }))).toBe('6 new');
    expect(imageryRunHeadline('poll', run('ok', { selected: 3, queued: 0 }))).toBe('nothing new');
    expect(imageryRunHeadline('poll', run('capped', { queued: 200 }))).toBe(
      '200 new · stopped at its limit',
    );
    expect(imageryRunHeadline('pump', run('ok', { spawned: 1, landed: 2, empty: 1 }))).toBe(
      '1 starting · 2 landed · 1 nothing to cut',
    );
    expect(imageryRunHeadline('index', run('ok', { added: 1, frames: 9 }))).toBe('1 new frame');
    expect(imageryRunHeadline('index', run('ok', null))).toBe('nothing new');
  });
  test('a failed or cut-off run leaves its own error to speak; a turned-down one its sentence', () => {
    expect(imageryRunHeadline('pump', run('failed', { spawned: 1 }))).toBeNull();
    expect(imageryRunHeadline('pump', run('killed', null))).toBeNull();
    expect(imageryRunHeadline('pump', run('refused', null, 'Fly said no'))).toBe('Fly said no');
  });
});
