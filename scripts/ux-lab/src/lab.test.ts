import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { redact, shownPath, shownRequest } from './redact';
import * as runs from './runs';
import type { StepRecord, StepTiming } from './summary';
import { spread, summarize, userInputsOf } from './summary';

describe('redact', () => {
  it('blanks whatever signs someone in', () => {
    const url = 'http://localhost:4310/sign-in?a=1&__clerk_ticket=abc.def&__clerk_db_jwt=xyz#x';
    expect(shownPath(url)).toBe('/sign-in?a=1&__clerk_ticket=…&__clerk_db_jwt=…#x');
    expect(redact('key sk_test_abcdefghijk and eyJhbGciOiJ9.eyJzdWIiOiJ9.c2ln')).toBe(
      'key … and …',
    );
    expect(shownRequest('https://x.convex.cloud/api/storage/upload?token=secret')).toBe(
      'x.convex.cloud/api/storage/upload',
    );
    expect(shownRequest('nonsense')).toBe('an unreadable address');
    expect(shownPath('about blank?token=x')).toBe('about blank?token=…');
  });
});

describe('summarize', () => {
  const timing = (more: Partial<StepTiming>): StepTiming => ({
    inputToPaintMs: null,
    inputToScreenMs: null,
    longTasks: 0,
    longestTaskMs: 0,
    ...more,
  });
  const step = (n: number, more: Partial<StepRecord>): StepRecord => ({
    step: n,
    at: '',
    kind: 'tap',
    args: [],
    shot: null,
    path: '/',
    settled: true,
    settleMs: 1,
    timing: null,
    consoleErrors: [],
    failedRequests: [],
    ...more,
  });
  const run = { run: 'r', account: 1, viewport: 'phone', startedAt: 0, endedAt: 9_400 };

  it('counts what was done, what broke and how it felt', () => {
    const s = summarize(
      [
        step(0, { kind: 'start' }),
        step(1, { timing: timing({ inputToPaintMs: 40, longTasks: 2, longestTaskMs: 90 }) }),
        step(2, { timing: timing({ inputToPaintMs: 200 }), consoleErrors: ['boom'] }),
        step(3, {
          kind: 'drag',
          error: 'no',
          failedRequests: ['500 GET x'],
          timing: timing({ frames: 30, gestureMs: 600, worstFrameGapMs: 70 }),
        }),
      ],
      run,
      'finished',
    );
    expect(s.inputs).toEqual({ start: 1, tap: 2, drag: 1 });
    expect(s).toMatchObject({ steps: 4, wallSeconds: 9, commandsRefused: 1 });
    expect(s.consoleErrors).toEqual([{ step: 2, text: 'boom' }]);
    expect(s.failedRequests).toEqual([{ step: 3, text: '500 GET x' }]);
    expect(s.timing.inputToPaintMs).toEqual({ count: 2, median: 40, p75: 200, max: 200 });
    expect(s.timing.longTasks).toEqual({ count: 2, longestMs: 90 });
    expect(s.timing.gestures).toEqual({
      count: 1,
      frames: 30,
      framesPerSecond: 50,
      worstFrameGapMs: 70,
    });
    expect(s.timing.slowestToPaint[0]).toEqual({ step: 2, kind: 'tap', ms: 200 });
  });

  it('has nothing to say of a run that did nothing', () => {
    expect(spread([])).toBeNull();
    expect(summarize([], run, 'finished').timing.gestures.framesPerSecond).toBeNull();
  });
});

describe('what counts as the person’s doing', () => {
  it('is every step that touched the page, and none that looked, waited or was refused', () => {
    const steps = [
      { kind: 'start' },
      { kind: 'look' },
      { kind: 'tap' },
      { kind: 'wait' },
      { kind: 'tap' },
      { kind: 'tap', error: 'tap needs a point: x y.' },
      { kind: 'dialogs' },
      { kind: 'drop' },
    ];
    expect(userInputsOf(steps)).toEqual({ total: 3, byKind: { tap: 2, drop: 1 } });
  });

  it('leaves out a step the lab refused for leaving the app, and counts closing a tab', () => {
    const steps = [
      { kind: 'tap' },
      { kind: 'tap', error: 'This step tried to leave the app, for accounts.google.com/.' },
      { kind: 'type', error: 'The page in front isn’t the app’s (blank), so nothing was done.' },
      { kind: 'close-tab' },
    ];
    expect(userInputsOf(steps)).toEqual({ total: 2, byKind: { tap: 1, 'close-tab': 1 } });
  });

  it('leaves the first runs’ two figures as they were, beside the new ones', () => {
    const base = { at: '', args: [], shot: null, path: '/', settled: true, settleMs: 0 };
    const steps = ['start', 'look', 'tap', 'wait'].map((kind, step) => ({
      ...base,
      step,
      kind,
      timing: null,
      consoleErrors: [],
      failedRequests: [],
    }));
    const run = { run: 'a', account: 1, viewport: 'phone', startedAt: 0, endedAt: 1000 };
    expect(summarize(steps, run, 'finished', { snapshot: 2, targets: 1 })).toMatchObject({
      steps: 4,
      inputs: { start: 1, look: 1, tap: 1, wait: 1 },
      userInputs: { total: 1, byKind: { tap: 1 } },
      watching: { look: 1, wait: 1, snapshot: 2, targets: 1 },
    });
  });
});

describe('whose browser a command is for', () => {
  const nobody = { run: '', account: '' };
  const mine = { run: 's01', account: '4' };

  it('is the run named, or the shell’s own when none is', () => {
    expect(runs.addressed(['s01', 'tap', '1', '2'], nobody)).toEqual({
      run: 's01',
      args: ['tap', '1', '2'],
    });
    expect(runs.addressed(['s01'], nobody)).toEqual({ run: 's01', args: ['look'] });
    expect(runs.addressed(['tap', '1', '2'], mine)).toEqual({
      run: 's01',
      args: ['tap', '1', '2'],
    });
    expect(runs.addressed(['s01', 'finish'], mine)).toEqual({ run: 's01', args: ['finish'] });
  });

  it('is refused when it can’t be told, or isn’t the shell’s', () => {
    expect(() => runs.addressed(['tap', '1', '2'], nobody)).toThrow(/Which run/);
    expect(() => runs.addressed(['s02', 'tap', '1', '2'], mine)).toThrow(/s01.*s02/);
  });

  it('is refused on a run signed in as someone else', () => {
    const info = { run: 's01', account: 5, viewport: 'phone', pid: 1, startedAt: '' } as const;
    expect(() => runs.sameAccount(info, mine)).toThrow(/account 5/);
    expect(() => runs.sameAccount({ ...info, account: 4 }, mine)).not.toThrow();
    expect(() => runs.sameAccount(info, nobody)).not.toThrow();
    // The lab's own page, where nobody is signed in.
    expect(() => runs.sameAccount({ ...info, account: 0 }, mine)).not.toThrow();
  });

  it('can’t be confused by a run named for a command', () => {
    for (const word of ['tap', 'finish', 'start', 'summary', 'close-tab']) {
      expect(() => runs.runDir(word)).toThrow(/A run id/);
    }
  });
});

describe('the mailbox', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'uxlab-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('carries a command over and its answer back', async () => {
    const dir = runs.runDir('one', home);
    expect(runs.collect(dir)).toEqual([]);
    const asked = runs.ask(dir, ['tap', '1', '2'], '/', process.pid);
    const [letter, ...rest] = runs.collect(dir);
    expect(rest).toEqual([]);
    expect(letter?.args).toEqual(['tap', '1', '2']);
    if (letter) runs.answer(dir, letter, { step: 1 });
    await expect(asked).resolves.toEqual({ step: 1 });
    expect(runs.collect(dir)).toEqual([]);
  });

  it('gives up on a browser that has gone', async () => {
    await expect(runs.ask(runs.runDir('one', home), ['look'], '/', 2 ** 30)).rejects.toThrow(
      /is gone/,
    );
  });

  it('gives up on a process that is there and never answers', async () => {
    await expect(
      runs.ask(runs.runDir('one', home), ['look'], '/', process.pid, 30),
    ).rejects.toThrow(/is gone/);
  });

  it('knows which runs are open, and refuses a bad name', () => {
    expect(runs.liveRuns(home)).toEqual([]);
    const info = { account: 1, viewport: 'phone' } as const;
    const put = (run: string, pid: number, ago = 0) =>
      runs.writeJson(join(runs.runDir(run, home), 'run.json'), {
        ...info,
        run,
        pid,
        startedAt: new Date(Date.now() - ago).toISOString(),
      });
    put('going', process.pid);
    // Its number is another program's by now.
    put('stale', process.pid, runs.LIFETIME_MS + 3_600_000);
    put('dead', 2 ** 30);
    put('done', process.pid);
    runs.writeJson(join(runs.runDir('done', home), 'summary.json'), {});
    expect(runs.liveRuns(home).map((r) => r.run)).toEqual(['going']);
    expect(() => runs.runDir('../x')).toThrow(/A run id/);
    expect(() => runs.runDir('gpx')).toThrow(/A run id/);
  });

  it('gives an id to one caller, and an account to one run', () => {
    const asked = (run: string, account: number): runs.RunInfo => ({
      run,
      account,
      viewport: 'phone',
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
    const dir = runs.claim(asked('first', 1), false, home);
    // The same id with another account: refused, and the first one's record is untouched.
    expect(() => runs.claim(asked('first', 2), false, home)).toThrow(/a run called first already/);
    expect(runs.readJson<runs.RunInfo>(join(dir, 'run.json'))?.account).toBe(1);
    // The same account under another id: refused, and the id is free again.
    expect(() => runs.claim(asked('second', 1), false, home)).toThrow(/in use by the run first/);
    expect(runs.liveRuns(home).map((r) => r.run)).toEqual(['first']);
    runs.claim(asked('second', 1), true, home);
    // The lab's own page has nobody signed in, so it is never in use.
    runs.claim(asked('page-a', 0), false, home);
    runs.claim(asked('page-b', 0), false, home);
    expect(runs.liveRuns(home)).toHaveLength(4);
  });
});
