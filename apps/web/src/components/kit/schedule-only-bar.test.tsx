import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';

import { stubJsdomAnimations } from '@/components/admin/body/tabs/jsdomStubs';
import { ScheduleOnlyBar } from './schedule-only-bar';

beforeAll(stubJsdomAnimations);

describe('ScheduleOnlyBar', () => {
  it('is the action bar, named for its kicker, holding one line and nothing to press', () => {
    render(
      <ScheduleOnlyBar label="This cron" text="Runs on schedule only · It runs on Sundays." />,
    );
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    const lines = bar.querySelectorAll('[data-slot="schedule-only"]');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]).toHaveTextContent('Runs on schedule only · It runs on Sundays.');
    expect(within(bar).queryByRole('button')).toBeNull();
  });

  it('takes no Tab stop: Tab passes it by', async () => {
    render(
      <>
        <button type="button">Before</button>
        <ScheduleOnlyBar label="This cron" text="Runs on schedule only" lineSlot="mine" />
        <button type="button">After</button>
      </>,
    );
    screen.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    expect(document.querySelector('[data-slot="mine"]')).toHaveTextContent('Runs on schedule only');
  });
});
