import { RUN_SILENT_MS, START_WAIT_MS } from '@skating/core';
import { describe, expect, it } from 'vitest';

import {
  FAILED_CLEARING,
  FAILED_IMPORTING,
  NOT_STARTED,
  NOW,
  RUNNING,
  SUCCEEDED,
  SUCCEEDED_LOOK,
  SUCCEEDED_MOVED,
  status,
  TOKEN_REFUSED,
  ZONE,
} from './refreshFixtures';
import { refreshView, runView, when } from './refreshModel';
import * as W from './refreshWords';

describe('a run, as the page reads it', () => {
  it('done: who and when, the seed’s word, the library’s lag, a link to the run', () => {
    const v = runView(SUCCEEDED, NOW, ZONE);
    expect(v.tone).toBe('quiet');
    expect(v.by).toBe('Teagan Atwater');
    expect(v.started).toBe(when(SUCCEEDED.requestedAt, ZONE));
    expect(v.finished).toBe(when(SUCCEEDED.finishedAt as number, ZONE));
    expect(v.result).toBe(`${W.RESULT_WORDS.succeeded} ${W.SEED_WORDS.refiled} ${W.LIBRARY_LAG}`);
    expect(v.runUrl).toBe(SUCCEEDED.githubRunUrl);
    expect(v.showRunsLink).toBe(false);
  });

  it('done with the seed failing reads amber; with it not refiled, quiet', () => {
    expect(runView({ ...SUCCEEDED, seed: 'failed' }, NOW).tone).toBe('warn');
    const not = runView({ ...SUCCEEDED, seed: 'notRefiled' }, NOW);
    expect(not.tone).toBe('quiet');
    expect(not.result).toContain(W.SEED_WORDS.notRefiled);
  });

  it('going: the step it is on, and quiet', () => {
    const v = runView(RUNNING, NOW);
    expect(v).toMatchObject({ tone: 'quiet', result: W.RESULT_WORDS.running('importing') });
    expect(v.finished).toBeUndefined();
  });

  it('silent past its clock: lost, and where that leaves dev', () => {
    const v = runView(RUNNING, RUNNING.updatedAt + RUN_SILENT_MS);
    expect(v.tone).toBe('bad');
    expect(v.result).toBe(W.RESULT_WORDS.lost('importing'));
    expect(v.result).toContain(W.STOPPED_AT.importing);
  });

  it('stopped half way: the step, and what another refresh does', () => {
    expect(runView(FAILED_CLEARING, NOW)).toMatchObject({
      tone: 'bad',
      result: W.RESULT_WORDS.failed('clearing'),
    });
    const canceled = runView({ ...FAILED_CLEARING, state: 'canceled' }, NOW).result;
    expect(canceled).toBe(W.RESULT_WORDS.canceled('clearing'));
    // GitHub's one word may mean a person's cancel or a run out of time: the words fit both.
    expect(canceled).toMatch(/^Canceled or out of time while /);
    // A run closed with no step reads as stopped while starting.
    const { step: _, ...noStep } = FAILED_CLEARING;
    expect(runView(noStep, NOW).result).toBe(W.RESULT_WORDS.failed('starting'));
  });

  it('a stop while importing never says dev is as it was: the import may still be running', () => {
    // A failed, canceled or silent import step can leave the import going on dev; the row doesn't
    // keep which, so the words are the ones true of every case.
    expect(W.STOPPED_AT.importing).toMatch(/may still be running on dev/);
    expect(W.STOPPED_AT.importing).toMatch(/starts nothing while an import is still running/);
    expect(W.STOPPED_AT.importing).not.toMatch(/as (it|they) w(as|ere)|unchanged/i);
    // A refresh that found one running stopped at the count, and says so.
    expect(W.STOPPED_AT.counting).toMatch(/while an import is still running on dev/);
  });

  it('every step says where a stop leaves dev, and none says anything about the ice', () => {
    for (const words of Object.values(W.STOPPED_AT)) {
      expect(words.length).toBeGreaterThan(10);
      expect(words).not.toMatch(/safe|skateable|good to go/i);
    }
  });

  it('waiting, then never started: the workflow’s runs are linked, not a run', () => {
    expect(runView(NOT_STARTED, NOT_STARTED.requestedAt + 60_000)).toMatchObject({
      tone: 'hollow',
      result: W.RESULT_WORDS.requested,
      showRunsLink: false,
    });
    const v = runView(NOT_STARTED, NOT_STARTED.requestedAt + START_WAIT_MS);
    expect(v).toMatchObject({ tone: 'bad', result: W.RESULT_WORDS.notStarted, showRunsLink: true });
    expect(v.by).toBe('Sam Rivera');
    expect(runView({ ...NOT_STARTED, requestedBy: null }, NOW).by).toBe(W.SOMEONE);
  });

  it('counts: grouped, a dash where none was taken, and changed only when both differ', () => {
    const rows = runView(FAILED_IMPORTING, NOW).tables;
    const reached = rows.filter((r) => r.after !== W.NO_COUNT);
    expect(reached.length).toBe(9);
    expect(rows.filter((r) => r.after === W.NO_COUNT).every((r) => !r.changed)).toBe(true);
    expect(
      runView(
        { ...SUCCEEDED, tables: [{ table: 't', before: 1234, imported: 1234, after: 1234 }] },
        NOW,
      ).tables[0],
    ).toEqual({
      table: 't',
      before: '1,234',
      copied: '1,234',
      after: '1,234',
      changed: false,
      moved: false,
      look: false,
    });
    expect(
      runView({ ...SUCCEEDED, tables: [{ table: 't', before: 1, after: 2 }] }, NOW).tables[0]
        ?.changed,
    ).toBe(true);
  });
});

describe('a count dev’s own jobs moved after the import', () => {
  it('is marked, counted, and the run still reads done, saying why the counts differ', () => {
    const v = runView(SUCCEEDED_MOVED, NOW);
    expect(v.moved).toBe(2);
    expect(v.tables.filter((r) => r.moved).map((r) => r.table)).toEqual([
      'bodyGeoLinks',
      'weatherHours',
    ]);
    expect(v.tone).toBe('quiet');
    expect(v.result).toContain(W.RESULT_WORDS.succeeded);
    expect(v.result).toContain(W.MOVED_RESULT(2));
    expect(W.MOVED_NOTE(2)).toContain('not a lost import');
    expect(W.MOVED_NOTE(1)).toMatch(/^One table/);
    expect(runView(SUCCEEDED, NOW)).toMatchObject({ moved: 0 });
    expect(runView(SUCCEEDED, NOW).result).not.toContain('changed right after');
  });

  it('a count not taken is neither moved nor copied', () => {
    const rows = runView(RUNNING, NOW).tables;
    expect(rows.every((r) => !r.moved && !r.look && r.copied === W.NO_COUNT)).toBe(true);
  });
});

describe('a difference dev’s own jobs don’t explain', () => {
  it('reads finished but needing a look, in amber, naming the tables; only dev’s jobs’ tables are explained', () => {
    const v = runView(SUCCEEDED_LOOK, NOW);
    expect(v.tone).toBe('warn');
    expect(v.look).toEqual(['putIns', 'regionStats']);
    expect(v.moved).toBe(1);
    expect(v.result).not.toContain(W.RESULT_WORDS.succeeded);
    expect(v.result).toContain(W.LOOK_RESULT(['putIns', 'regionStats']));
    expect(v.result).toContain('putIns and regionStats');
    expect(v.result).toContain(W.MOVED_RESULT(1));
    expect(v.tables.filter((r) => r.look).map((r) => r.table)).toEqual(['putIns', 'regionStats']);
    expect(v.tables.filter((r) => r.moved).map((r) => r.table)).toEqual(['bodyGeoLinks']);
    expect(W.LOOK_RESULT(['a', 'b', 'c'])).toContain('a, b and c');
    expect(W.LOOK_NOTE(1)).toMatch(/^One table .* writes it, or it kept rows/);
  });

  it('a run with no reading kept explains nothing: a moved count needs a look', () => {
    const { devJobs: _d, unexplained: _u, ...unread } = SUCCEEDED_MOVED;
    const v = runView(unread, NOW);
    expect(v.moved).toBe(0);
    expect(v.look).toEqual(['bodyGeoLinks', 'weatherHours']);
    expect(v.tone).toBe('warn');
  });

  it('a stopped run keeps its words; its marks still show', () => {
    const v = runView({ ...SUCCEEDED_LOOK, state: 'failed', step: 'rebuilding' }, NOW);
    expect(v.result).toBe(W.RESULT_WORDS.failed('rebuilding'));
    expect(v.look).toEqual(['putIns', 'regionStats']);
  });
});

describe('the press', () => {
  it('on when set up and nothing holds it', () => {
    expect(refreshView(status(), NOW).press).toEqual({ enabled: true });
  });

  it('off while one holds the button, and on again past its clock', () => {
    expect(refreshView(status({ run: RUNNING }), NOW).press).toEqual({
      enabled: false,
      why: W.BUSY,
    });
    expect(
      refreshView(status({ run: RUNNING }), RUNNING.updatedAt + RUN_SILENT_MS).press.enabled,
    ).toBe(true);
  });

  it('off without the token, whatever the run', () => {
    expect(refreshView(status({ configured: false, run: null }), NOW).press).toEqual({
      enabled: false,
      why: W.NOT_CONFIGURED,
    });
  });

  it('a moderator is told their refresh won’t file the sample work again', () => {
    expect(refreshView(status({ refilesSeed: false }), NOW).moderatorNote).toBe(true);
    expect(refreshView(status(), NOW).moderatorNote).toBe(false);
    expect(refreshView(status({ run: null }), NOW).run).toBeNull();
  });
});

describe('the token’s steps', () => {
  it('show while dev holds no token, whatever the run', () => {
    expect(refreshView(status({ configured: false, run: null }), NOW).tokenSteps).toBe('unset');
    expect(refreshView(status({ configured: false, run: TOKEN_REFUSED }), NOW).tokenSteps).toBe(
      'unset',
    );
  });

  it('show while the newest press was turned down for its token, and the press stays on', () => {
    const v = refreshView(status({ run: TOKEN_REFUSED }), NOW);
    expect(v.tokenSteps).toBe('refused');
    expect(v.press).toEqual({ enabled: true });
    expect(v.run?.result).toBe(W.RESULT_WORDS.tokenRefused);
    expect(v.run?.tone).toBe('bad');
  });

  it('don’t show otherwise: set up, and the newest run not turned down for its token', () => {
    for (const run of [null, SUCCEEDED, RUNNING, FAILED_CLEARING, NOT_STARTED]) {
      expect(refreshView(status({ run }), NOW).tokenSteps).toBeNull();
    }
    // A reason on a run that isn't a failed one is not read as a refusal.
    expect(
      refreshView(status({ run: { ...RUNNING, refusal: 'token' } }), NOW).tokenSteps,
    ).toBeNull();
  });

  it('are the checklist’s steps in plain words: no section marks, no decision numbers, no token', () => {
    const all = [...Object.values(W.TOKEN_STEPS_LEAD), ...W.TOKEN_STEPS, W.TOKEN_STEPS_LINK];
    for (const text of all) {
      expect(text).not.toMatch(/§|\bD[0-9]+\b|github_pat_|ghp_/);
    }
    const steps = W.TOKEN_STEPS.join(' ');
    for (const part of [
      'Fine-grained tokens',
      'this repository only',
      'Actions to Read and write',
      'everything else off',
      '30 days',
      'REFRESH_DISPATCH_TOKEN',
    ]) {
      expect(steps).toContain(part);
    }
  });
});

describe('the warning', () => {
  it('says the pass loses its tasks and the calls made on them, and how it comes back', () => {
    expect(W.WARNING).toContain("dev's Pre-Season Pass with no tasks");
    expect(W.WARNING).toContain('any call made on them is gone');
    expect(W.WARNING).toContain('delete its row and start it again');
  });
});
