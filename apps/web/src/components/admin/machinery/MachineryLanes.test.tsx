import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { at, cron, INDEX, POLL, PUMP } from './imagery/imageryFixtures';
import { MachineryLanes } from './MachineryLanes';

/**
 * **A held answer is judged as of when it arrived** (B01-8e-2): the frame paces `machineryRuns.lanes`
 * to ten minutes, so while the read rests the Imagery and Weather crons' ticks can't move. Judged on
 * the browser's clock meanwhile, a healthy pump (every three minutes) would read late for most of
 * every ten; `judgeAt` holds the judgment to the answer's arrival, while the ages keep `now`.
 */

const MIN = 60_000;
const ARRIVED = at(14, 14, 10);
const crons = [
  cron({ job: POLL, title: 'Poll', every: 6 * 60 * MIN, lastTickAt: ARRIVED, lastOutcome: 'ok' }),
  cron({ job: PUMP, title: 'Pump', every: 3 * MIN, lastTickAt: ARRIVED, lastOutcome: 'ok' }),
  cron({ job: INDEX, title: 'Index', every: 10 * MIN, lastTickAt: ARRIVED, lastOutcome: 'ok' }),
];
const imagery = { state: 'running' as const, crons, ready: false, health: null };

function imageryWord(judgeAt?: number): string | null | undefined {
  const { unmount } = render(
    <MachineryLanes
      tails={{ imagery: imagery as never }}
      selected="health"
      now={ARRIVED + 9 * MIN}
      {...(judgeAt !== undefined && { judgeAt: { imagery: judgeAt } })}
    />,
  );
  const lane = screen.getByText('Imagery').closest('[data-slot="lane"]') ?? document.body;
  const word = lane.querySelector('[data-slot="lane-count"]')?.textContent;
  unmount();
  return word;
}

describe('the sidebar’s Imagery lane while its read rests', () => {
  it('reads the pump late on the browser’s clock, but on time as of the answer it holds', () => {
    expect(imageryWord()).toBe('late');
    expect(imageryWord(ARRIVED)).not.toBe('late');
  });
});
