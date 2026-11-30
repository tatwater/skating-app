import { CONVEX_ACTION_LIMIT_MS } from '@skating/core';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ConsoleShell } from '../../shell/ConsoleShell';
import { HEALTH_NOW, healthCron, healthSummaryFixture } from '../health/healthFixtures';
import { HealthSummaryFixture } from '../healthSummary';
import type { MachineryLanesView } from '../machineryTypes';
import { lampOf } from './lampModel';
import { MachineryLamp, MachineryStatus } from './MachineryStatus';

/**
 * The status bar's lamp (board 6.0): what was running at the console's last look, oldest first, or
 * *Nothing running*; *Updated* the look's time; a tooltip that says *as of* and lists the runs. It
 * reads the console's one summary and the frame's lanes — never a read of its own.
 */

const MIN = 60_000;
const NOW = HEALTH_NOW;
/** "14:10"-style, in the runner's zone, as the lamp writes it. */
const hhmm = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    at,
  );

const PUMP = 'pump live satellite imagery';
const GEOMETRY = 'retry parked body geometry';
const ARCHIVE = 'append daily weather archive';

/** A summary with these crons running since these times. */
const running = (...runs: { job: string; since: number }[]) =>
  healthSummaryFixture({ answeredAt: NOW - 2 * MIN, running: runs });

const lanes = (
  corpus: 'running' | 'ok',
  enrichment?: 'running' | 'ok',
  aerial?: 'running' | 'stalled' | 'ok',
) =>
  ({
    corpus: { state: corpus, at: NOW - MIN },
    ...(enrichment !== undefined && { enrichment: { state: enrichment, at: NOW - MIN } }),
    ...(aerial !== undefined && { aerial: { state: aerial, at: NOW - MIN } }),
  }) as unknown as MachineryLanesView;

describe('what the lamp says is running', () => {
  it('is nothing until the summary is read — never a guess of *Nothing running*', () => {
    expect(lampOf(undefined, lanes('running'), NOW)).toBeNull();
  });

  it('lists the summary’s running crons by title, oldest first, then the laptop runs', () => {
    const lamp = lampOf(
      running({ job: PUMP, since: NOW - MIN }, { job: GEOMETRY, since: NOW - 9 * MIN }),
      lanes('running', 'running'),
      NOW,
    );
    expect(lamp?.running.map((r) => [r.title, r.since])).toEqual([
      ['Retry parked body geometry', NOW - 9 * MIN],
      ['Pump live satellite imagery', NOW - MIN],
      ['Corpus run', null],
      ['Enrichment run', null],
    ]);
    expect(lamp?.answeredAt).toBe(NOW - 2 * MIN);
  });

  it('lists a summer aerial build’s stage at work on the laptop, and only while it reads running', () => {
    const at = (state: 'running' | 'stalled' | 'ok') =>
      lampOf(running(), lanes('ok', 'ok', state), NOW)?.running.map((r) => r.title);
    expect(at('running')).toEqual(['Summer aerial build']);
    expect(at('stalled')).toEqual([]);
    expect(at('ok')).toEqual([]);
  });

  it('drops an action once its start passes the action limit on the browser’s clock', () => {
    const summary = running({ job: GEOMETRY, since: NOW });
    expect(lampOf(summary, undefined, NOW + CONVEX_ACTION_LIMIT_MS - 1)?.running).toHaveLength(1);
    expect(lampOf(summary, undefined, NOW + CONVEX_ACTION_LIMIT_MS)?.running).toEqual([]);
  });

  it('keeps an open chain while it reads running, past the action limit, and drops it once quiet', () => {
    const chain = { open: 1, steps: 3, progressAt: NOW, lines: 4, linesDropped: 0 };
    const summary = healthSummaryFixture({
      crons: [healthCron(ARCHIVE, { openRun: { startedAt: NOW - 40 * MIN, chain } })],
      running: [{ job: ARCHIVE, since: NOW - 40 * MIN }],
    });
    const at = (now: number) => lampOf(summary, undefined, now)?.running.length;
    // Its open run reads by the chain's own rule (`cronOpenRunAt`), not the action limit.
    const still = at(NOW + MIN);
    // Quiet past the chain's own threshold: no longer running.
    const later = at(NOW + 16 * MIN);
    expect(still).toBe(1);
    expect(later).toBe(0);
  });

  it('names a cron the summary has no row for by core’s title', () => {
    const summary = healthSummaryFixture({ crons: [], running: [{ job: PUMP, since: NOW }] });
    expect(lampOf(summary, undefined, NOW)?.running[0]?.title).toBe('Pump live satellite imagery');
  });

  it('leaves out laptop runs that aren’t running', () => {
    expect(lampOf(running(), lanes('ok', 'ok'), NOW)?.running).toEqual([]);
    expect(lampOf(running(), lanes('ok'), NOW)?.running).toEqual([]);
  });
});

describe('the lamp, drawn', () => {
  it('says *Running · title* lit, *+N* for the rest, and *Updated* the look’s time', async () => {
    const lamp = lampOf(
      running({ job: PUMP, since: NOW - 3 * MIN }, { job: GEOMETRY, since: NOW - MIN }),
      lanes('running'),
      NOW,
    );
    if (lamp === null) throw new Error('read');
    render(<MachineryLamp lamp={lamp} />);
    const led = screen.getByRole('status');
    expect(led).toHaveTextContent('Running · Pump live satellite imagery');
    expect(led).toHaveAttribute('data-state', 'live');
    expect(document.querySelector('[data-slot="machinery-lamp-more"]')).toHaveTextContent('+2');
    expect(screen.getByText(`Updated ${hhmm(NOW - 2 * MIN)}`)).toBeInTheDocument();
    // The tooltip: as of the look, every run and since when, and that a short run can slip by.
    await userEvent.hover(led);
    const tip = await screen.findByText(`As of ${hhmm(NOW - 2 * MIN)}`);
    const plate = tip.closest('[data-slot="tooltip-content"]') as HTMLElement;
    const list = within(plate);
    expect(
      list.getByText(`Pump live satellite imagery, since ${hhmm(NOW - 3 * MIN)}`),
    ).toBeVisible();
    expect(list.getByText(`Retry parked body geometry, since ${hhmm(NOW - MIN)}`)).toBeVisible();
    expect(list.getByText('Corpus run')).toBeVisible();
    expect(plate).toHaveTextContent(/start and finish in between/);
  });

  it('says *Nothing running*, still and dim, with no *+N*, and an honest tooltip', async () => {
    const lamp = lampOf(running(), undefined, NOW);
    if (lamp === null) throw new Error('read');
    render(<MachineryLamp lamp={lamp} />);
    const led = screen.getByRole('status');
    expect(led).toHaveTextContent(/^Nothing running$/);
    expect(led).toHaveAttribute('data-state', 'idle');
    expect(document.querySelector('[data-slot="machinery-lamp-more"]')).toBeNull();
    await userEvent.hover(led);
    expect(await screen.findByText(/Nothing was running at the last look/)).toBeVisible();
  });

  it('draws one running job with no *+N*', () => {
    const lamp = lampOf(running({ job: PUMP, since: NOW - MIN }), undefined, NOW);
    if (lamp === null) throw new Error('read');
    render(<MachineryLamp lamp={lamp} />);
    expect(screen.getByRole('status')).toHaveTextContent('Running · Pump live satellite imagery');
    expect(document.querySelector('[data-slot="machinery-lamp-more"]')).toBeNull();
  });
});

describe('the lamp, stated in the status bar', () => {
  const shell = (summary: Parameters<typeof HealthSummaryFixture>[0]['summary']) => (
    <HealthSummaryFixture summary={summary}>
      <ConsoleShell modes={[]} legacy={[]} onLegacy={() => {}} onSearch={() => {}}>
        <MachineryStatus />
      </ConsoleShell>
    </HealthSummaryFixture>
  );
  const bar = () => document.querySelector('[data-slot="console-status"]') as HTMLElement;

  it('portals into the bar from the console’s summary, and re-reads on the browser’s clock', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      render(shell(running({ job: GEOMETRY, since: NOW - CONVEX_ACTION_LIMIT_MS + 10_000 })));
      expect(within(bar()).getByRole('status')).toHaveTextContent(
        'Running · Retry parked body geometry',
      );
      // Past the action limit, with no new look: dropped on the browser's clock.
      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(within(bar()).getByRole('status')).toHaveTextContent('Nothing running');
    } finally {
      vi.useRealTimers();
    }
  });

  it('states nothing while the summary isn’t read', () => {
    render(shell(undefined));
    expect(bar().querySelector('[data-slot="machinery-lamp"]')).toBeNull();
  });
});
