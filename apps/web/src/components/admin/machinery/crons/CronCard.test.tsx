import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { CronCard } from './CronCard';
import { CronRunLog, cronLogLine } from './CronRunLog';
import { headRight } from './CronRunsView';
import {
  at,
  cronJob,
  MORE_STATE_JOBS,
  NOW,
  PUMP_JOB,
  runId,
  STATE_JOBS,
  ZONE,
} from './cronFixtures';
import { CRON_WORD_TONE, type CronWork, cronReading } from './cronModel';

/**
 * The card's own clock (the verdict re-read every second from the read's inputs, with no new read)
 * and the run log's lines, its older pages and its empty state.
 */

beforeAll(stubJsdomAnimations);
afterEach(() => {
  vi.useRealTimers();
});

const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);

describe('the card’s clock', () => {
  it('turns late, then stalled, as the viewer’s clock passes, with no new read', () => {
    vi.useFakeTimers();
    vi.setSystemTime(at(14, 10));
    const job = { ...PUMP_JOB, inputs: { lastTickAt: at(14, 9), lastOutcome: 'ok' as const } };
    render(<CronCard job={job} onOpenRuns={() => {}} timeZone={ZONE} />);
    expect(slot('cron-card')?.dataset.state).toBe('ok');
    expect(slot('cron-when')).toHaveProperty('textContent', '14:09 · On time');
    act(() => {
      vi.advanceTimersByTime(6 * 60_000);
    });
    expect(slot('cron-card')?.dataset.state).toBe('late');
    expect(slot('cron-when')?.textContent).toBe('Late');
    act(() => {
      vi.advanceTimersByTime(25 * 60_000);
    });
    expect(slot('cron-card')?.dataset.state).toBe('stalled');
  });

  it('opens its runs', () => {
    const onOpenRuns = vi.fn();
    render(<CronCard job={PUMP_JOB} onOpenRuns={onOpenRuns} now={at(14, 12, 30)} />);
    fireEvent.click(slot('cron-runs') as HTMLElement);
    expect(onOpenRuns).toHaveBeenCalledOnce();
  });

  it('says a press started the run under way', () => {
    const job = { ...PUMP_JOB, inputs: { ...PUMP_JOB.inputs, runningTrigger: 'manual' as const } };
    render(<CronCard job={job} onOpenRuns={() => {}} now={at(14, 12, 30)} timeZone={ZONE} />);
    expect(slot('cron-sub')?.textContent).toBe('Every 3 minutes · Run now');
  });
});

describe('the one state rule, on the card', () => {
  const draw = (name: string) => {
    const entry = [...STATE_JOBS, ...MORE_STATE_JOBS].find((s) => s.name === name);
    if (entry === undefined) throw new Error(`No fixture ${name}`);
    const work = 'work' in entry ? (entry.work as CronWork | undefined) : undefined;
    const { unmount } = render(
      <CronCard
        job={entry.job}
        {...(work !== undefined && { work })}
        onOpenRuns={() => {}}
        now={NOW}
        timeZone={ZONE}
      />,
    );
    const card = slot('cron-card') as HTMLElement;
    const out = {
      state: card.dataset.state,
      tone: card.dataset.tone,
      when: slot('cron-when')?.textContent,
      sub: slot('cron-sub')?.textContent,
    };
    unmount();
    return out;
  };

  it.each([
    [
      'retrying',
      'retrying',
      'warn',
      'Retrying',
      'Every 3 minutes · failed once · it’ll try again on its own',
    ],
    [
      'retrying-2',
      'retrying',
      'warn',
      'Retrying',
      'Every 10 minutes · failed twice in a row · it’ll try again on its own',
    ],
    [
      'retrying-cut',
      'retrying',
      'warn',
      'Retrying',
      'Every 10 minutes · cut off once · it’ll try again on its own',
    ],
    [
      'failed',
      'failed',
      'bad',
      'Failed',
      'Every 3 minutes · failed 3 times in a row · needs a person',
    ],
    [
      'cutOff',
      'cutOff',
      'bad',
      'Cut off',
      'Every 10 minutes · failed 3 times in a row, the last cut off · needs a person',
    ],
    [
      'parked',
      'parked',
      'bad',
      'Parked',
      'Daily at 05:50 EDT · next tomorrow · 2 parked · out of tries, needs a person',
    ],
    [
      'parked-capped',
      'parked',
      'bad',
      'Parked',
      'Every hour · 20+ parked · out of tries, needs a person',
    ],
    [
      'failing-work',
      'retrying',
      'warn',
      'Retrying',
      'Every 15 minutes · 3 still failing · it’ll try them again on its own',
    ],
    [
      'stalled',
      'stalled',
      'bad',
      'Stalled',
      'Every 3 minutes · no tick since 13:10 · needs a person',
    ],
    [
      'retried',
      'retried',
      'warn',
      'Retried',
      'Every 3 minutes · turned down at 14:09 · it’ll try again next run',
    ],
    [
      'retried-today',
      'retried',
      'warn',
      'Retried',
      'Every 10 minutes · failed at 09:17, fine since',
    ],
    ['late', 'late', 'warn', 'Late', 'Every 6 hours · last 00:40'],
    ['notRecorded', 'notRecorded', 'hollow', 'Not recorded yet', 'Every 6 hours'],
    [
      'notRunHere',
      'notRunHere',
      'hollow',
      'Not run here',
      'Saturdays at 01:00 EDT · runs only on the deployment that writes shared data, and this one doesn’t',
    ],
  ])('%s reads %s, %s', (name, state, tone, when, sub) => {
    expect(draw(name)).toEqual({ state, tone, when, sub });
  });

  it('reads a tick dead past the limit as one failure more than the heartbeat has: cut off once', () => {
    const job = cronJob('dead tick', {
      schedule: { every: 10 * 60_000 },
      inputs: { lastTickAt: at(13, 0), lastOutcome: 'worked', runningSince: at(13, 10) },
    });
    render(<CronCard job={job} onOpenRuns={() => {}} now={NOW} timeZone={ZONE} />);
    expect(slot('cron-card')?.dataset.tone).toBe('warn');
    expect(slot('cron-sub')?.textContent).toBe(
      'Every 10 minutes · cut off once · it’ll try again on its own',
    );
  });

  it('reads a chain that closed failed after its tick worked as retrying, dated by the run', () => {
    const job = cronJob('chain failed', {
      schedule: { every: 6 * 3_600_000 },
      inputs: { lastTickAt: at(13, 0), lastOutcome: 'worked' },
      facts: { failStreak: 0, lastFailedAt: null },
      lastRun: {
        id: runId('chain-1300'),
        startedAt: at(13, 0),
        outcome: 'failed',
        counts: null,
        detail: null,
      },
    });
    const r = cronReading(job, NOW);
    expect([r.state, r.tone, r.at]).toEqual(['retrying', 'warn', at(13, 0)]);
    render(<CronCard job={job} onOpenRuns={() => {}} now={NOW} timeZone={ZONE} />);
    expect(slot('cron-sub')?.textContent).toBe(
      'Every 6 hours · failed once · it’ll try again on its own',
    );
  });

  it('hands the rule the streak the read carried and the work the page counted', () => {
    const job = cronJob('x', {
      inputs: { lastTickAt: NOW - 60_000, lastOutcome: 'failed' },
      facts: { failStreak: 2, lastFailedAt: NOW - 60_000 },
    });
    const r = cronReading(job, NOW, undefined, { parked: 1, failing: 4 });
    expect(r.facts).toEqual({ failStreak: 2, lastFailedAt: NOW - 60_000, parked: 1, failing: 4 });
    // Parked work outranks a streak of two: red, *parked*.
    expect([r.state, r.tone]).toEqual(['parked', 'bad']);
    expect(r.tone).toBe(CRON_WORD_TONE[r.state]);
    // A read with no streak (an older server's lane) derives one from the last outcome.
    const derived = cronReading({ ...job, facts: undefined }, NOW);
    expect(derived.facts).toEqual({ failStreak: 1, lastFailedAt: null, parked: 0, failing: 0 });
    expect(derived.state).toBe('retrying');
  });
});

describe('the run log', () => {
  const line = (seq: number, kind: string, text: string, dropped: number | null = null) => ({
    seq,
    loggedAt: at(14, 0, seq),
    kind,
    text,
    dropped,
  });

  it('tones lines by kind and writes a capped log honestly', () => {
    expect(cronLogLine(line(1, 'fail', 'boom'), ZONE)).toEqual({
      id: 1,
      time: '14:00:01',
      word: 'fail',
      tone: 'bad',
      text: 'boom',
    });
    expect(cronLogLine(line(2, 'line', 'plain'), ZONE)).toEqual({
      id: 2,
      time: '14:00:02',
      text: 'plain',
    });
    expect(cronLogLine(line(3, 'cap', 'x', 1_200), ZONE).text).toBe(
      '1,200 lines past the log’s limit weren’t kept',
    );
  });

  it('says when a run kept no lines, and when it is loading', () => {
    const { rerender } = render(
      <CronRunLog lines={undefined} more={false} failed={false} label="Log" />,
    );
    expect(slot('cron-run-log')?.dataset.loading).toBe('');
    rerender(<CronRunLog lines={[]} more={false} failed={false} label="Log" />);
    expect(slot('cron-run-log-empty')?.textContent).toBe('This run didn’t keep any lines.');
  });

  it('asks for older lines when scrolled to the top', () => {
    const onLoadOlder = vi.fn();
    render(
      <CronRunLog
        lines={[line(1, 'line', 'a'), line(2, 'line', 'b')]}
        more
        onLoadOlder={onLoadOlder}
        failed
        label="Log"
      />,
    );
    expect(slot('cron-run-log-more')?.textContent).toBe('Scroll up for older lines');
    const viewport = slot('scroll-area-viewport') as HTMLElement;
    viewport.scrollTop = 0;
    fireEvent.scroll(viewport);
    expect(onLoadOlder).toHaveBeenCalled();
  });
});

describe('the runs head', () => {
  const lastRun = (startedAt: number) => ({
    id: runId('weekly-1'),
    startedAt,
    outcome: 'ok' as const,
    counts: {},
    detail: null,
  });

  it('says a fixed cron’s clock once, and its next run by day', () => {
    const job = cronJob('daily', {
      schedule: { daily: { hourUTC: 9, minuteUTC: 50 } },
      inputs: { lastTickAt: at(9, 50), lastOutcome: 'worked' },
    });
    expect(headRight(job, NOW, ZONE)).toBe('Daily at 05:50 EDT · next tomorrow');
  });

  it('a weekly cron with no real weekday names no next run, and says its last instead', () => {
    const job = cronJob('weekly', {
      schedule: { weekly: { dayOfWeek: 9, hourUTC: 3, minuteUTC: 12 } },
      inputs: { lastTickAt: at(3, 12), lastOutcome: 'worked' },
      lastRun: lastRun(at(3, 12)),
    });
    const words = headRight(job, NOW, ZONE);
    expect(words).not.toMatch(/next|undefined/);
    expect(words).toMatch(/ · last /);
  });
});
