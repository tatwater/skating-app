import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NOW as FAMILY_NOW, FAMILY_SUMMARY } from './family/familyFixtures';
import { familyLaneTailOf } from './family/familyModel';
import { at, cron, INDEX, POLL, PUMP } from './imagery/imageryFixtures';
import { laneOfFamily, MachineryLanes } from './MachineryLanes';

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

describe('the sidebar’s Summer aerial lane', () => {
  const word = (aerial: Parameters<typeof MachineryLanes>[0]['tails']['aerial']) => {
    const { unmount } = render(
      <MachineryLanes
        tails={{ ...(aerial !== undefined && { aerial }) }}
        selected="aerial"
        now={ARRIVED}
      />,
    );
    const lane = screen.getByText('Summer aerial').closest('[data-slot="lane"]') ?? document.body;
    const w = lane.querySelector('[data-slot="lane-count"]')?.textContent ?? null;
    unmount();
    return w;
  };

  it('says its newest stage row’s word, as Enrichment’s lane does, and nothing before its read', () => {
    expect(word({ state: 'stalled', at: ARRIVED })).toBe('stalled');
    expect(word({ state: 'late', at: ARRIVED })).toBe('late');
    expect(word({ state: 'running', at: ARRIVED })).toBe('running');
    expect(word({ state: 'failed', at: ARRIVED })).toBe('failed');
    expect(word({ state: 'never', at: null })).toBe('not run');
    expect(word(undefined)).toBeNull();
  });
});

describe('the sidebar’s Retention lane', () => {
  const word = (retention: ReturnType<typeof familyLaneTailOf>) => {
    const { unmount } = render(
      <MachineryLanes
        tails={{ ...(retention !== undefined && { retention }) }}
        selected="retention"
        now={FAMILY_NOW}
      />,
    );
    const lane = screen.getByText('Retention').closest('[data-slot="lane"]') ?? document.body;
    const w = lane.querySelector('[data-slot="lane-count"]')?.textContent ?? null;
    unmount();
    return w;
  };

  it('says its thirteen crons’ worst verdict from the summary, and nothing before it is held', () => {
    expect(word(familyLaneTailOf(FAMILY_SUMMARY.crons, 'retention', FAMILY_NOW))).toBe('failed');
    expect(word({ state: 'ok', at: FAMILY_NOW - 2 * 3_600_000 })).toBe('ok 2 h');
    expect(word(undefined)).toBeNull();
    expect(familyLaneTailOf(undefined, 'retention', FAMILY_NOW)).toBeUndefined();
    expect(familyLaneTailOf(FAMILY_SUMMARY.crons, 'weather', FAMILY_NOW)).toBeUndefined();
  });

  it('the Notifications lane says its three crons’ worst verdict, as Retention’s does', () => {
    const { unmount } = render(
      <MachineryLanes
        tails={{ notifications: { state: 'late', at: FAMILY_NOW - 3_600_000 } }}
        selected="notifications"
        now={FAMILY_NOW}
      />,
    );
    const lane = screen.getByText('Notifications').closest('[data-slot="lane"]') ?? document.body;
    expect(lane.querySelector('[data-slot="lane-count"]')?.textContent).toBe('late');
    expect(lane).toHaveTextContent('Convex');
    unmount();
  });

  it('the Rollovers lane says its two crons’ worst verdict, as Retention’s does', () => {
    const { unmount } = render(
      <MachineryLanes
        tails={{ rollovers: { state: 'retrying', at: FAMILY_NOW - 3_600_000 } }}
        selected="rollovers"
        now={FAMILY_NOW}
      />,
    );
    const lane = screen.getByText('Rollovers').closest('[data-slot="lane"]') ?? document.body;
    expect(lane.querySelector('[data-slot="lane-count"]')?.textContent).toBe('retrying');
    expect(lane).toHaveTextContent('Convex');
    unmount();
  });

  it('the Analytics lane says its five crons’ worst verdict, as Retention’s does', () => {
    const { unmount } = render(
      <MachineryLanes
        tails={{ analytics: { state: 'retrying', at: FAMILY_NOW - 3_600_000 } }}
        selected="analytics"
        now={FAMILY_NOW}
      />,
    );
    const lane = screen.getByText('Analytics').closest('[data-slot="lane"]') ?? document.body;
    expect(lane.querySelector('[data-slot="lane-count"]')?.textContent).toBe('retrying');
    expect(lane).toHaveTextContent('Convex');
    unmount();
  });

  it('a family page’s lane is its own where it has one, Health’s otherwise', () => {
    expect(laneOfFamily('retention')).toBe('retention');
    expect(laneOfFamily('notifications')).toBe('notifications');
    expect(laneOfFamily('analytics')).toBe('analytics');
    expect(laneOfFamily('rollovers')).toBe('rollovers');
    for (const family of ['privacy', 'lists', 'people', 'geometry', 'lakeCams']) {
      expect(laneOfFamily(family)).toBe(family);
    }
    expect(laneOfFamily('health')).toBe('health');
    expect(laneOfFamily('not a family')).toBe('health');
  });

  it('draws the four last families’ lanes after Retention, in the boards’ order, each named', () => {
    const { container, unmount } = render(
      <MachineryLanes tails={{}} selected="privacy" now={ARRIVED} />,
    );
    const names = [...container.querySelectorAll('[data-slot="lane"]')].map(
      (l) => l.textContent ?? '',
    );
    const at = (name: string) => names.findIndex((n) => n.startsWith(name));
    expect(at('Retention')).toBeGreaterThanOrEqual(0);
    expect([at('Privacy'), at('Lists'), at('People'), at('Geometry')]).toEqual(
      [1, 2, 3, 4].map((i) => at('Retention') + i),
    );
    unmount();
  });
});
