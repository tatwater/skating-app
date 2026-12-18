import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { Button } from '@/components/kit/button';
import { must } from '@/components/kit/storyKit';

import { ThemePair } from '../../../../../.storybook/theme';
import { CronCard } from './CronCard';
import { IMAGERY_JOBS, MORE_STATE_JOBS, NOW, STATE_JOBS, ZONE } from './cronFixtures';
import type { CronWork } from './cronModel';
import type { CronJobView } from './cronViews';

/**
 * The cron card in every word the one state rule gives it — not recorded yet, running, cut off,
 * failed (three in a row), late, stalled, retrying (once, twice, cut off once, failing work),
 * retried (turned down, or back since a failure today), parked (and capped), on time — plus a daily
 * cron (its fixed UTC time and its next run) and a sparse one (its quiet checks kept hourly), on the
 * pinned clock. Dark and light, at the board's card width (351) and a narrow one (273, the drawer's
 * tab); then the board's strip of three.
 */

const LABELS = ['Poll for new passes', 'Pump the queue', 'Rebuild the live index'];

/** Every state's card, with the work its page counted where it has some. */
const EVERY_JOB: { name: string; job: CronJobView; work?: CronWork }[] = [
  ...STATE_JOBS,
  ...MORE_STATE_JOBS,
];

function Cards({ onOpenRuns }: { onOpenRuns: (job: string) => void }) {
  return (
    <ThemePair surface="admin" columns="one" heading>
      {() => (
        <div className="flex flex-col gap-(--space-6)">
          <div
            data-slot="story-strip"
            className="flex w-[69rem] max-w-full border-b border-solid border-line"
          >
            {IMAGERY_JOBS.map((job, i) => (
              <CronCard
                key={job.job}
                job={job}
                label={LABELS[i] as string}
                headline={['6 new', '1 starting', 'nothing new'][i] as string}
                now={NOW}
                timeZone={ZONE}
                onOpenRuns={() => onOpenRuns(job.job)}
                className="min-w-0 flex-1 border-r border-dotted border-line pl-(--space-5)"
                {...(i === 0 && {
                  action: (
                    <Button size="xs" className="-ml-px">
                      Run now
                    </Button>
                  ),
                })}
              />
            ))}
          </div>
          {[351, 273].map((w) => (
            <div
              key={w}
              data-slot="story-width"
              data-width={w}
              className="grid grid-cols-2 gap-x-(--space-6) gap-y-(--space-1)"
              style={{ width: 2 * w + 24 }}
            >
              {EVERY_JOB.map(({ name, job, work }) => (
                <CronCard
                  key={name}
                  data-story={name}
                  job={job}
                  {...(work !== undefined && { work })}
                  now={NOW}
                  timeZone={ZONE}
                  onOpenRuns={() => onOpenRuns(job.job)}
                  style={{ width: w }}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </ThemePair>
  );
}

const meta = {
  title: 'Admin/Machinery/Crons/Card',
  component: Cards,
  globals: { surface: 'admin', mode: 'dark' },
  args: { onOpenRuns: fn() },
} satisfies Meta<typeof Cards>;

export default meta;
type Story = StoryObj<typeof meta>;

const card = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-story="${name}"]`));
const slot = (el: HTMLElement, name: string) =>
  must(el.querySelector<HTMLElement>(`[data-slot="${name}"]`));

export const EveryState: Story = {
  play: async ({ canvasElement, args }) => {
    for (const mode of ['dark', 'light']) {
      const q = must(canvasElement.querySelector<HTMLElement>(`[data-mode="${mode}"]`));
      // The word the rule returns, read on the pinned clock.
      for (const name of [
        'notRecorded',
        'running',
        'cutOff',
        'failed',
        'late',
        'stalled',
        'retrying',
        'retried',
        'ok',
      ]) {
        await expect(card(q, name).dataset.state).toBe(name);
      }
      for (const { name, word } of MORE_STATE_JOBS) {
        await expect(card(q, name).dataset.state).toBe(word);
      }
      await expect(card(q, 'daily').dataset.state).toBe('ok');
      await expect(card(q, 'sparse').dataset.state).toBe('ok');
      // Red needs a person; amber is late or trying again on its own.
      for (const name of ['cutOff', 'failed', 'stalled', 'parked', 'parked-capped']) {
        await expect(card(q, name).dataset.tone).toBe('bad');
      }
      for (const name of ['late', 'retrying', 'retrying-2', 'retrying-cut', 'retried']) {
        await expect(card(q, name).dataset.tone).toBe('warn');
      }
    }
    const q = must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]'));
    // The words a reader who doesn't see the color reads.
    await expect(slot(card(q, 'notRecorded'), 'cron-when')).toHaveTextContent('Not recorded yet');
    // A job this deployment doesn't run (B07 §2.3): never late, failed or stalled, and says why.
    await expect(card(q, 'notRunHere').dataset.tone).toBe('hollow');
    await expect(slot(card(q, 'notRunHere'), 'cron-when')).toHaveTextContent('Not run here');
    await expect(slot(card(q, 'notRunHere'), 'cron-sub')).toHaveTextContent(
      'runs only on the deployment that writes shared data',
    );
    await expect(slot(card(q, 'cutOff'), 'cron-when')).toHaveTextContent('Cut off');
    await expect(slot(card(q, 'retrying'), 'cron-when')).toHaveTextContent('Retrying');
    await expect(slot(card(q, 'parked'), 'cron-when')).toHaveTextContent('Parked');
    await expect(slot(card(q, 'late'), 'cron-when')).toHaveTextContent('Late');
    await expect(slot(card(q, 'late'), 'cron-sub')).toHaveTextContent('Every 6 hours · last 00:40');
    // Why: a failure the job tries again on its own, or one a person has to step in for.
    await expect(slot(card(q, 'retrying'), 'cron-sub')).toHaveTextContent(
      'Every 3 minutes · failed once · it’ll try again on its own',
    );
    await expect(slot(card(q, 'retrying-2'), 'cron-sub')).toHaveTextContent(
      'Every 10 minutes · failed twice in a row · it’ll try again on its own',
    );
    await expect(slot(card(q, 'retrying-cut'), 'cron-sub')).toHaveTextContent(
      'Every 10 minutes · cut off once · it’ll try again on its own',
    );
    await expect(slot(card(q, 'failed'), 'cron-sub')).toHaveTextContent(
      'Every 3 minutes · failed 3 times in a row · needs a person',
    );
    await expect(slot(card(q, 'cutOff'), 'cron-sub')).toHaveTextContent(
      'failed 3 times in a row, the last cut off · needs a person',
    );
    await expect(slot(card(q, 'stalled'), 'cron-sub')).toHaveTextContent(
      'Every 3 minutes · no tick since 13:10 · needs a person',
    );
    await expect(slot(card(q, 'retried'), 'cron-sub')).toHaveTextContent(
      'turned down at 14:09 · it’ll try again next run',
    );
    await expect(slot(card(q, 'retried-today'), 'cron-sub')).toHaveTextContent(
      'failed at 09:17, fine since',
    );
    await expect(slot(card(q, 'failing-work'), 'cron-sub')).toHaveTextContent(
      '3 still failing · it’ll try them again on its own',
    );
    await expect(slot(card(q, 'parked'), 'cron-sub')).toHaveTextContent(
      '2 parked · out of tries, needs a person',
    );
    await expect(slot(card(q, 'parked-capped'), 'cron-sub')).toHaveTextContent('20+ parked');
    // An interval cron: its interval and its last run, never a next run.
    await expect(slot(card(q, 'ok'), 'cron-when')).toHaveTextContent('12:40');
    await expect(slot(card(q, 'ok'), 'cron-sub').textContent).not.toContain('next');
    // A daily cron: its fixed time in the viewer's clock (11:30 UTC is 07:30 EDT), said once, and
    // its next run by its day.
    await expect(slot(card(q, 'daily'), 'cron-sub')).toHaveTextContent(
      'Daily at 07:30 EDT · next tomorrow',
    );
    // A sparse cron says its quiet checks are kept hourly.
    await expect(slot(card(q, 'sparse'), 'cron-sub')).toHaveTextContent(
      'Every minute · quiet checks kept hourly',
    );
    // Runs opens the drawer on its cron.
    await userEvent.click(slot(card(q, 'ok'), 'cron-runs'));
    await expect(args.onOpenRuns).toHaveBeenCalledWith('poll for new satellite imagery');
  },
};

export const BoardStrip: Story = {
  play: async ({ canvasElement }) => {
    const strip = must(canvasElement.querySelector<HTMLElement>('[data-slot="story-strip"]'));
    const cards = [...strip.querySelectorAll<HTMLElement>('[data-slot="cron-card"]')];
    await expect(cards.map((c) => c.dataset.state)).toEqual(['ok', 'running', 'ok']);
    await expect(slot(must(cards[0]), 'cron-sub')).toHaveTextContent('Every 6 hours · 6 new');
    await expect(slot(must(cards[1]), 'cron-when')).toHaveTextContent('Running');
    // No card overflows its slot at either width.
    for (const el of canvasElement.querySelectorAll<HTMLElement>('[data-slot="cron-card"]')) {
      await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    }
  },
};
