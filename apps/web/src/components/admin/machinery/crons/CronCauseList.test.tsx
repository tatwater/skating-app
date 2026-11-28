import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { ChainProgress, CronCauseList } from './CronCauseList';
import { CronRunLog, cronLogLines } from './CronRunLog';
import { BUSY, CLOSED, chainLines, LONG, QUIET, RUNNING } from './cronChainFixtures';
import { NOW, ZONE } from './cronFixtures';
import type { CronLogLineView } from './cronViews';

beforeAll(stubJsdomAnimations);

describe('CronCauseList', () => {
  it('draws nothing for a run with no failures', () => {
    const { container } = render(<CronCauseList causes={[]} now={NOW} />);
    expect(container.innerHTML).toBe('');
  });

  it('lists each cause in words with its count, closed, and opens one for its sample', () => {
    render(<CronCauseList causes={CLOSED.causes} now={NOW} timeZone={ZONE} />);
    expect(screen.getByRole('list', { name: 'Failures by cause' })).toBeTruthy();
    const trigger = screen.getByRole('button', { name: 'Asked too often, 4' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(
      screen.getByText('429 Too Many Requests · daily API request limit exceeded'),
    ).toBeTruthy();
    // The sample's day: yesterday, so with its day.
    expect(document.body.textContent).toContain('First seen Tue 13 03:21');
  });

  it('takes the page’s words and which start open; a sample with no key says none', () => {
    render(
      <CronCauseList
        causes={[{ ...(CLOSED.causes[0] as (typeof CLOSED.causes)[number]), sampleKey: '' }]}
        wordsOf={(c) => (c === 'timeout' ? 'Open-Meteo was slow' : c)}
        defaultOpen={['timeout']}
        now={NOW}
        timeZone={ZONE}
      />,
    );
    expect(screen.getByRole('button', { name: 'Open-Meteo was slow, 6' })).toBeTruthy();
    expect(document.querySelector('[data-slot="cron-cause-key"]')).toBeNull();
    expect(document.querySelector('[data-slot="cron-cause-text"]')?.textContent).toContain(
      'within 30 s',
    );
  });
});

describe('ChainProgress', () => {
  it('words an open chain on the pinned clock, its state and tone for the page', () => {
    const { rerender } = render(<ChainProgress run={RUNNING} now={NOW} timeZone={ZONE} />);
    const el = () => document.querySelector<HTMLElement>('[data-slot="chain-progress"]');
    expect(el()?.textContent).toBe('Running · step 9');
    expect(el()?.dataset.tone).toBe('live');
    rerender(<ChainProgress run={QUIET} now={NOW} timeZone={ZONE} />);
    expect(el()?.textContent).toBe('Step 12 · no word since 13:50');
    expect(el()?.dataset.state).toBe('quiet');
  });

  it('draws nothing for a run that isn’t chained', () => {
    const { container } = render(<ChainProgress run={BUSY} now={NOW} />);
    expect(container.innerHTML).toBe('');
  });

  it('ticks on the viewer’s clock without a pinned one', () => {
    render(<ChainProgress run={RUNNING} />);
    expect(document.querySelector('[data-slot="chain-progress"]')).toBeTruthy();
  });
});

describe('a chained run’s log', () => {
  it('names the lines left out where the middle was dropped, and nowhere else', () => {
    const lines = cronLogLines(chainLines(LONG), 40, ZONE);
    const gaps = lines.filter((l) => String(l.id).startsWith('gap-'));
    expect(gaps.map((g) => g.text)).toEqual(['40 lines left out']);
    expect(lines.indexOf(gaps[0] as (typeof lines)[number])).toBe(200);
    // A run that dropped nothing has no note, even across a jump in its numbers.
    expect(cronLogLines([...chainLines(LONG)], 0).some((l) => String(l.id).startsWith('gap'))).toBe(
      false,
    );
    expect(cronLogLines(chainLines(LONG).slice(0, 2), 1)[1]?.text).not.toContain('left out');
  });

  it('writes one line left out in the singular', () => {
    const [a, b] = chainLines(LONG).slice(198, 200) as [CronLogLineView, CronLogLineView];
    const lines = cronLogLines([a, { ...b, seq: a.seq + 2 }], 1);
    expect(lines[1]?.text).toBe('1 line left out');
  });

  it('is live while its chain is open', () => {
    render(<CronRunLog lines={chainLines(RUNNING)} more={false} failed={false} live label="Log" />);
    expect(screen.getByRole('switch')).toBeTruthy();
  });
});
