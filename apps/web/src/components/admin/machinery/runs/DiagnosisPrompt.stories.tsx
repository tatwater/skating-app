import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import type { LogCopy } from '@/components/kit/log';
import { must } from '@/components/kit/storyKit';
import { cn } from '@/lib/utils';

import { logLineOf, RunTail } from '../corpus/RunTail';
import { loadEvents, markedLoadView, NOW_MARKED, ZONE } from '../corpus/runFixtures';
import type { RunEventView } from '../corpus/runViews';
import { CronRunLog, cronLogLines } from '../crons/CronRunLog';
import { chainLines, FAILED_HEAD } from '../crons/cronChainFixtures';
import { AttemptLog, attemptLineOf } from '../imagery/AttemptLog';
import { OOM_LOG, OOM_VIEW } from '../imagery/imageryFixtures';
import {
  corpusPromptLine,
  corpusRunFacts,
  cronRunFacts,
  imageryAttemptFacts,
} from './diagnosisFacts';
import { diagnosisPrompt } from './diagnosisPrompt';

/**
 * **Copy a diagnosis prompt** on the three logs that offer it (B01-8d-1): a Corpus run's tail (the
 * load, marked failed by an admin — the mark's line names them, and the prompt says *an admin*),
 * an Imagery attempt's machine log (the board's out-of-memory cut), and a cron run's log (Weather's
 * append, failed at its first batch). The copy's ▾ menu offers the prompt; it lands on the story's
 * own clipboard (`copied`), exactly the text the page's facts and the log's lines make.
 */

type Which = 'corpus' | 'imagery' | 'cron';
type Args = { which: Which; narrow: boolean };

const copied: { text: string; what: LogCopy }[] = [];
const onCopy = (text: string, what: LogCopy) => {
  copied.push({ text, what });
};

/** The load's log, with the line the mark wrote (naming the admin) and its close. */
function corpusEvents(): RunEventView[] {
  const events = loadEvents();
  return [
    ...events,
    {
      seq: events.length,
      loggedAt: NOW_MARKED,
      kind: 'mark',
      text: 'Marked failed by Teagan Atwater: Laptop slept; no process.',
      dropped: null,
    },
  ];
}

const CORPUS_VIEW = markedLoadView();
const ATTEMPT = must(OOM_VIEW.attempts[1]);

/** What each log's prompt is, from the same facts and lines the page uses. */
function expectedPrompt(which: Which): string {
  switch (which) {
    case 'corpus':
      return diagnosisPrompt(
        corpusRunFacts(CORPUS_VIEW, { state: 'finished' }, ZONE),
        corpusEvents()
          .map((e) => logLineOf(e, ZONE))
          .map(corpusPromptLine),
      );
    case 'imagery':
      return diagnosisPrompt(
        imageryAttemptFacts(OOM_VIEW, ATTEMPT, ZONE),
        OOM_LOG.map((l) => attemptLineOf(l, ZONE)),
      );
    case 'cron':
      return diagnosisPrompt(
        cronRunFacts(FAILED_HEAD, ZONE),
        cronLogLines(chainLines(FAILED_HEAD), 0, ZONE),
      );
  }
}

function Logs({ which, narrow }: Args) {
  return (
    <div
      data-slot="story-log"
      className={cn(
        'bg-bg p-gutter font-(family-name:--family-sans) text-fg',
        narrow ? 'w-[22.5rem]' : 'w-[calc(49.375rem+2*var(--spacing-gutter))]',
      )}
    >
      {which === 'corpus' && (
        <RunTail
          events={corpusEvents()}
          more={false}
          state="failed"
          liveness={{ state: 'finished' }}
          lastHeardAt={null}
          now={NOW_MARKED}
          timeZone={ZONE}
          onCopy={onCopy}
          diagnosis={(lines) =>
            diagnosisPrompt(
              corpusRunFacts(CORPUS_VIEW, { state: 'finished' }, ZONE),
              lines.map(corpusPromptLine),
            )
          }
        />
      )}
      {which === 'imagery' && (
        <AttemptLog
          lines={OOM_LOG}
          more={false}
          failed
          timeZone={ZONE}
          onCopy={onCopy}
          diagnosis={(lines) =>
            diagnosisPrompt(imageryAttemptFacts(OOM_VIEW, ATTEMPT, ZONE), lines)
          }
        />
      )}
      {which === 'cron' && (
        <CronRunLog
          lines={chainLines(FAILED_HEAD)}
          more={false}
          failed
          label="Log of the run at 03:00"
          timeZone={ZONE}
          onCopy={onCopy}
          diagnosis={(lines) => diagnosisPrompt(cronRunFacts(FAILED_HEAD, ZONE), lines)}
        />
      )}
    </div>
  );
}

const meta = {
  title: 'Admin/Machinery/Diagnosis prompt',
  component: Logs,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { which: 'corpus', narrow: false },
} satisfies Meta<typeof Logs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opens the copy menu and copies the prompt; returns what landed. */
async function copyPrompt(canvasElement: HTMLElement): Promise<string> {
  copied.length = 0;
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'More ways to copy' }));
  const item = await within(document.body).findByRole('menuitem', {
    name: 'Copy a diagnosis prompt',
  });
  await userEvent.click(item);
  return waitFor(() => {
    const got = copied.find((c) => c.what === 'prompt');
    expect(got).toBeDefined();
    return got?.text ?? '';
  });
}

/** The corpus load, marked failed: the admin by role, never by name; their reason left out. */
export const CorpusRun: Story = {
  play: async ({ canvasElement }) => {
    const text = await copyPrompt(canvasElement);
    await expect(text).toBe(expectedPrompt('corpus'));
    await expect(text).toContain('What ran: the load pass of the corpus campaign a07a-20261012');
    await expect(text).toContain('An admin marked the run failed');
    await expect(text).not.toContain('Teagan');
    await expect(text).not.toContain('Laptop slept');
    await expect(text.endsWith('What most likely went wrong, and what should I run next?')).toBe(
      true,
    );
  },
};

/** The out-of-memory cut: its verdict, exit code, the page's *What to check*, the machine's lines. */
export const ImageryAttempt: Story = {
  args: { which: 'imagery' },
  play: async ({ canvasElement }) => {
    const text = await copyPrompt(canvasElement);
    await expect(text).toBe(expectedPrompt('imagery'));
    await expect(text).toContain('exit code 137 · out of memory');
    await expect(text).toContain('What the console suggests checking:');
  },
};

/** The weather append that failed at its first batch: its cause with its sample, its counts. */
export const CronRun: Story = {
  args: { which: 'cron' },
  play: async ({ canvasElement }) => {
    const text = await copyPrompt(canvasElement);
    await expect(text).toBe(expectedPrompt('cron'));
    await expect(text).toContain('Where: a scheduled job on Convex');
    await expect(text).toContain('503 Service Unavailable');
  },
};

/** A phone's width: the copy split stays inside the column. */
export const Narrow: Story = {
  args: { narrow: true, which: 'imagery' },
  play: async ({ canvasElement }) => {
    const box = must(canvasElement.querySelector<HTMLElement>('[data-slot="story-log"]'));
    await expect(box.scrollWidth).toBe(box.clientWidth);
  },
};

/** Both surfaces, both modes: the corpus run's log. */
export const FourUp: Story = {
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll('[data-theme-scope] [data-slot="log"]'),
    ).toHaveLength(4);
  },
};
