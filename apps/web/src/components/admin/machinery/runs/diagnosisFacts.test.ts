import fc from 'fast-check';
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
    expect(line('stop', 'Told the run to stop, as asked in the console')).toBe(
      'The console told the run to stop, as an admin asked',
    );
  });

  it('any kind but the loader’s own is left out whole — a line added later can’t carry a name', () => {
    const line = (word: string | undefined, text: string) =>
      corpusPromptLine({ ...(word !== undefined && { word }), text }).text;
    for (const word of ['note', 'comment', 'by', 'marked-by', 'mark', undefined]) {
      expect(line(word, 'Ann Lee left a note: call me at 802-555-0100')).not.toMatch(/Ann|802/);
    }
    for (const word of [
      'start',
      'stage',
      'flush',
      'beat',
      'warn',
      'fail',
      'close',
      'cap',
      'line',
    ]) {
      expect(line(word, 'inserted=0')).toBe('inserted=0');
    }
    // The page's own quiet line passes.
    expect(corpusPromptLine({ id: 'quiet', word: 'late', text: 'No word for 9 min' }).text).toBe(
      'No word for 9 min',
    );
  });

  it('a name from any byUserId the console wrote into a line never reaches the prompt', () => {
    // The server's own sentences (`machineryWrites`), each with the actor's display name and, for a
    // mark, the typed reason; plus a kind the server might add one day.
    const SERVER: readonly { kind: string; text: (name: string, reason: string) => string }[] = [
      { kind: 'mark', text: (n, r) => `Marked failed by ${n}: ${r}` },
      { kind: 'mark', text: (n, r) => `Marked failed by ${n} after its load pass: ${r}` },
      { kind: 'mark', text: (n) => `Reopened by ${n}: running again` },
      { kind: 'mark', text: (n) => `Reopened by ${n}: the loader's own close stands (failed)` },
      { kind: 'wait', text: (n) => `${n} is waiting 30 minutes before calling it stalled` },
      { kind: 'wait', text: (n) => `${n} stopped waiting` },
      { kind: 'stop', text: (n) => `${n} asked the run to stop at its next flush` },
      { kind: 'stop', text: (n) => `${n} withdrew the request to stop` },
      { kind: 'note', text: (n, r) => `${n}: ${r}` },
    ];
    const view = markedLoadView();
    const facts = corpusRunFacts(view, runLivenessAt(view, NOW_MARKED), ZONE);
    fc.assert(
      fc.property(
        // Marked (`Qz…`) so the prompt's own words can never match one by chance.
        fc.stringMatching(/^[A-Z][a-z]{3,9} [A-Z][a-z]{3,9}$/).map((n) => `Qz${n}`),
        fc.stringMatching(/^[A-Za-z]{6,12}$/).map((r) => `Qz${r}`),
        fc.constantFrom(...SERVER),
        (name, reason, said) => {
          const lines = [
            ...loadEvents(),
            {
              seq: 99,
              loggedAt: NOW_MARKED,
              kind: said.kind,
              text: said.text(name, reason),
              dropped: null,
            },
          ].map((e) => corpusPromptLine(logLineOf(e, ZONE)));
          const text = diagnosisPrompt(facts, lines);
          return !text.includes(name) && !text.includes(reason);
        },
      ),
    );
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

  it('an earlier pass picked while the load is stalled reads as itself, not as the stalled load', () => {
    const view = boardCampaign(NOW_STALLED);
    const liveness = campaignLivenessAt(view, NOW_STALLED);
    const merge = view.passes.find((p) => p.pass === 'merge');
    const facts = corpusCampaignFacts(view, liveness, { pass: merge }, ZONE);
    expect(facts.what).toBe('the merge pass of the corpus campaign a07a-20261012');
    // Its own state first, then the campaign's as context: never "stalled" as the merge's state.
    expect(facts.state).toMatch(/^this pass: done · started .+ · ended .+ · the campaign: stalled/);
    // The load's counts and failure keys are not the merge's.
    expect(facts.failures).toEqual([]);
    expect(facts.failuresTotal).toBe(0);
    expect(facts.counts).toEqual([]);
    expect(facts.check).toEqual([]);
    // A picked pass with in / up figures carries its own.
    const load = view.passes.find((p) => p.pass === 'load');
    const l = corpusCampaignFacts({ ...view, current: null }, liveness, { pass: load }, ZONE);
    expect(l.counts).toEqual([
      { name: 'load: in', value: 0 },
      { name: 'load: up', value: 9_412 },
    ]);
    // The current pass still reads at the campaign's state with *Outcome so far*'s figures.
    const cur = corpusCampaignFacts(view, liveness, { pass: load }, ZONE);
    expect(cur.state.startsWith('stalled')).toBe(true);
    expect(cur.failures.length).toBeGreaterThan(0);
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
