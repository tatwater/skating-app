import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { ThemePair } from '../../../../../.storybook/theme';
import { ChainProgress, CronCauseList } from './CronCauseList';
import { CLOSED, QUIET, RUNNING, STOPPED } from './cronChainFixtures';
import { NOW, ZONE } from './cronFixtures';

/**
 * A run's failures by cause (five, the first open on its sample) and a chained run's progress in
 * each state it can read — running, quiet, stopped, done — on the pinned clock. Dark and light, at
 * the detail pane's content width (740) and a list's (300).
 */

const WIDTHS = [740, 300] as const;

function Pair() {
  return (
    <ThemePair surface="admin" columns="one" heading>
      {() => (
        <div className="flex flex-col gap-(--space-10)">
          {WIDTHS.map((w) => (
            <div
              key={w}
              data-slot="story-width"
              data-width={w}
              className="flex flex-col gap-(--space-5)"
              style={{ width: w }}
            >
              <div className="flex flex-col gap-(--space-2_5)">
                {[RUNNING, QUIET, STOPPED, CLOSED].map((run) => (
                  <ChainProgress key={run.id} run={run} now={NOW} timeZone={ZONE} />
                ))}
              </div>
              <CronCauseList
                causes={CLOSED.causes}
                defaultOpen={['timeout']}
                now={NOW}
                timeZone={ZONE}
              />
            </div>
          ))}
        </div>
      )}
    </ThemePair>
  );
}

const meta = {
  title: 'Admin/Machinery/Crons/Causes and progress',
  component: Pair,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Pair>;

export default meta;
type Story = StoryObj<typeof meta>;

const quad = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-mode="dark"] [data-width="740"]'));

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const q = quad(canvasElement);
    const progress = [...q.querySelectorAll<HTMLElement>('[data-slot="chain-progress"]')];
    await expect(progress.map((p) => p.dataset.state)).toEqual([
      'running',
      'quiet',
      'stopped',
      'closed',
    ]);
    await expect(progress.map((p) => p.textContent)).toEqual([
      'Running · step 9',
      'Step 12 · no word since 13:50',
      'Cut off after step 4',
      'Done in 77 steps',
    ]);
    // The first cause starts open on its sample; another opens on a press.
    await expect(within(q).getByText('Open-Meteo didn’t answer within 30 s')).toBeVisible();
    const trigger = within(q).getByRole('button', { name: 'Couldn’t connect, 3' });
    await userEvent.click(trigger);
    await waitFor(() => expect(within(q).getByText('fetch failed · ECONNRESET')).toBeVisible());
  },
};
