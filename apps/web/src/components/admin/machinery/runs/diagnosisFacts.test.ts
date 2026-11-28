import { describe, expect, it } from 'vitest';
import { logLineOf } from '../corpus/RunTail';
import {
  assembledCampaign,
  boardCampaign,
  loadEvents,
  loadView,
  MARKED,
  markedLoadView,
  NOW_MARKED,
  NOW_STALLED,
  SARAH,
  TEAGAN,
  WAITING,
  ZONE,
} from '../corpus/runFixtures';
import { campaignLivenessAt, runLivenessAt } from '../corpus/runModel';
import { cronLogLines } from '../crons/CronRunLog';
import { CLOSED, chainLines, FAILED_HEAD } from '../crons/cronChainFixtures';
import { pumpRuns } from '../crons/cronFixtures';
import { attemptLineOf } from '../imagery/AttemptLog';
import { OOM_LOG, OOM_VIEW } from '../imagery/imageryFixtures';
import {
  corpusCampaignFacts,
  corpusPromptLine,
  corpusRunFacts,
  cronRunFacts,
  imageryAttemptFacts,
} from './diagnosisFacts';
import { DIAGNOSIS_FAILURES, diagnosisPrompt } from './diagnosisPrompt';

/**
 * **Each page's prompt, as text** (B01-8d-1): the facts each page builds and the prompt they make,
 * snapshotted so the founder can read them in review — and the people a page shows left out of it.
 */

const PEOPLE = /Teagan|Atwater|Sarah|Lyme|Laptop slept/;

describe('a corpus run’s prompt', () => {
  it('the board’s stalled load', () => {
    const view = loadView(NOW_STALLED);
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_STALLED), ZONE);
    expect(facts.check).toHaveLength(3);
    expect(
      diagnosisPrompt(
        facts,
        loadEvents().map((e) => logLineOf(e, ZONE)),
      ),
    ).toMatchSnapshot();
  });

  it('marked failed by an admin: the role, never the name, and not their reason', () => {
    const view = markedLoadView();
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_MARKED), ZONE);
    expect(facts.state).toContain('marked failed by an admin at 14:20');
    const lines = [
      ...loadEvents(),
      {
        seq: 9,
        loggedAt: NOW_MARKED,
        kind: 'mark',
        text: `Marked failed by ${TEAGAN.name}: ${MARKED.reason}`,
        dropped: null,
      },
    ].map((e) => corpusPromptLine(logLineOf(e, ZONE)));
    const text = diagnosisPrompt(facts, lines);
    expect(text).not.toMatch(PEOPLE);
    expect(text).toMatchSnapshot();
  });

  it('held by a wait: by role', () => {
    const view = loadView(NOW_STALLED, {
      doc: {
        ...markedLoadView().doc,
        status: 'running',
        markedFailed: undefined,
        finishedAt: undefined,
        stallWait: {
          byUserId: SARAH.id,
          at: WAITING.at,
          until: WAITING.until,
          actionId: 'a' as never,
        },
      },
      waiting: WAITING,
    });
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_STALLED), ZONE);
    expect(facts.state).toContain('an admin asked to wait until 14:42');
    expect(JSON.stringify(facts)).not.toMatch(PEOPLE);
  });

  it('keeps the first twenty failures, each with its stage', () => {
    const failures = Array.from({ length: 30 }, (_, i) => ({
      stage: 'load',
      key: `nhd/${i}`,
      reason: 'ring under 3 points',
    }));
    const view = loadView(NOW_STALLED, {
      doc: { ...loadView(NOW_STALLED).doc, failures, failuresTotal: 412 },
    });
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_STALLED), ZONE);
    expect(facts.failures).toHaveLength(DIAGNOSIS_FAILURES);
    expect(facts.failures[0]).toEqual({ key: 'nhd/0', reason: 'load: ring under 3 points' });
    expect(facts.failuresTotal).toBe(412);
  });

  it('a run listed on its own names its label; a dry run says so', () => {
    const view = { ...loadView(NOW_STALLED), parent: null, dryRun: true };
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_STALLED), ZONE);
    expect(facts.what).toBe('the corpus run "load", a dry run');
  });

  it('rewrites each line a person’s action wrote, and leaves the rest', () => {
    const line = (word: string, text: string) => corpusPromptLine({ word, text }).text;
    expect(line('marked', 'Marked failed by Ann Lee: gone')).toBe(
      'An admin marked the run failed (their reason is left out here)',
    );
    expect(line('marked', 'Reopened by Ann Lee: running again')).toBe('An admin reopened the run');
    expect(line('wait', 'Ann Lee is waiting 30 minutes before calling it stalled')).toMatch(
      /^An admin asked to wait/,
    );
    expect(line('wait', 'Ann Lee stopped waiting')).toBe('An admin stopped waiting');
    expect(line('stop', 'Ann Lee asked the run to stop at its next flush')).toMatch(
      /^An admin asked the run to stop/,
    );
    expect(line('stop', 'Ann Lee withdrew the request to stop')).toBe(
      'An admin withdrew the request to stop',
    );
    expect(line('flush', 'inserted=0')).toBe('inserted=0');
  });
});

describe('a corpus campaign’s prompt', () => {
  it('the board’s stalled campaign, its tail on the load', () => {
    const view = boardCampaign(NOW_STALLED);
    const facts = corpusCampaignFacts(
      view,
      campaignLivenessAt(view, NOW_STALLED),
      { pass: view.passes.find((p) => p.pass === 'load') },
      ZONE,
    );
    expect(facts.failures.map((f) => f.key)).toEqual([
      'nhd/3290011',
      'nhd/3290444',
      'osm/way/52215',
    ]);
    expect(
      diagnosisPrompt(
        facts,
        loadEvents().map((e) => logLineOf(e, ZONE)),
      ),
    ).toMatchSnapshot();
  });

  it('marked by an admin, and rebuilt from its runs: no names, and where says what it can', () => {
    const marked = boardCampaign(NOW_MARKED, { marked: MARKED });
    const facts = corpusCampaignFacts(
      marked,
      campaignLivenessAt(marked, NOW_MARKED),
      { pass: undefined },
      ZONE,
    );
    expect(facts.what).toBe('the corpus campaign a07a-20261012 (full canonical)');
    expect(JSON.stringify(facts)).not.toMatch(PEOPLE);
    expect(facts.check).toEqual([]);

    const rebuilt = assembledCampaign();
    const r = corpusCampaignFacts(rebuilt, rebuilt.liveness, { pass: undefined }, ZONE);
    expect(r.where).toBe('my laptop (scripts/etl)');
    expect(r.what).toContain('scope not recorded');
    expect(r.counts).toEqual([]);
  });
});

describe('an imagery attempt’s prompt', () => {
  it('the board’s out-of-memory cut', () => {
    const attempt = OOM_VIEW.attempts[1];
    if (attempt === undefined) throw new Error('fixture');
    const facts = imageryAttemptFacts(OOM_VIEW, attempt, ZONE);
    expect(facts.where).toContain(attempt.machineName);
    expect(
      diagnosisPrompt(
        facts,
        OOM_LOG.map((l) => attemptLineOf(l, ZONE)),
      ),
    ).toMatchSnapshot();
  });
});

describe('a cron run’s prompt', () => {
  it('Weather’s append, failed at its first batch', () => {
    expect(
      diagnosisPrompt(
        cronRunFacts(FAILED_HEAD, ZONE),
        cronLogLines(chainLines(FAILED_HEAD), 0, ZONE),
      ),
    ).toMatchSnapshot();
  });

  it('a chain still open, and a run pressed by hand: by role', () => {
    const open = cronRunFacts(
      { ...CLOSED, chain: CLOSED.chain && { ...CLOSED.chain, open: 2 } },
      ZONE,
    );
    expect(open.state).toMatch(/^still running \(2 open\)/);
    const pressed = pumpRuns()[0];
    if (pressed === undefined) throw new Error('fixture');
    const facts = cronRunFacts({ ...pressed, trigger: 'manual', by: TEAGAN }, ZONE);
    expect(facts.state).toContain('pressed by an admin');
    expect(JSON.stringify(facts)).not.toMatch(PEOPLE);
  });

  it('one failure line a cause, its count inside, so the list is never short', () => {
    const facts = cronRunFacts(
      {
        ...FAILED_HEAD,
        causes: [
          { cause: 'timeout', count: 40, sampleText: 'timed out', sampleAt: 0 },
          {
            cause: 'rateLimit',
            count: 2,
            sampleKey: 'cell/1',
            sampleText: 'HTTP 429',
            sampleAt: 0,
          },
        ],
      },
      ZONE,
    );
    expect(facts.failuresTotal).toBe(2);
    expect(facts.failures[1]?.key).toBe('cell/1');
    expect(facts.failures[0]?.reason).toContain('(40)');
  });
});
