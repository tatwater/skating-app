import type { ComponentProps } from 'react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/kit/collapsible';
import { cn } from '@/lib/utils';

import { useTickingNow } from '../../body/tabs/tabParts';
import { useMinuteNow } from '../../shell/presence';
import { type ChainProgress as ChainProgressValue, chainProgressOf } from './cronChain';
import { shortWhen } from './cronFormat';
import type { CronCauseName, CronCauseTallyView, CronRunRow } from './cronViews';
import { CHAIN_WORDS, causeWords } from './cronWords';

/**
 * **A run's failures, grouped by cause** — *Timed out · 3*, *Asked too often · 1* — in the
 * server's order (the vocabulary's: at most one entry a cause). Each is a group an admin opens for
 * the one sample the run kept: the item's key (a cell, a state, a hazard), what came back (redacted
 * on the server), and when it was first seen. The cause is in words, the count in figures — never
 * color alone. A kit candidate, kit-shaped here until the governor promotes it.
 */

export type CronCauseListProps = Omit<ComponentProps<'ul'>, 'children'> & {
  /** The run's causes, as the read sends them; none draws nothing. */
  causes: readonly CronCauseTallyView[];
  /** The page's own words for a cause; `causeWords` otherwise. */
  wordsOf?: (cause: CronCauseName) => string;
  /** Which causes start open (none by default). */
  defaultOpen?: readonly CronCauseName[];
  /** A pinned clock (a story's); the viewer's otherwise, for the sample's day. */
  now?: number;
  timeZone?: string;
};

export function CronCauseList({
  causes,
  wordsOf,
  defaultOpen,
  now: pinned,
  timeZone,
  className,
  ...props
}: CronCauseListProps) {
  const minute = useMinuteNow();
  if (causes.length === 0) return null;
  const now = pinned ?? minute;
  return (
    <ul
      data-slot="cron-causes"
      aria-label={CHAIN_WORDS.causesLabel}
      className={cn('m-0 flex list-none flex-col p-0', className)}
      {...props}
    >
      {causes.map((c) => {
        const words = wordsOf?.(c.cause) ?? causeWords[c.cause] ?? c.cause;
        return (
          <li key={c.cause} data-slot="cron-cause" data-cause={c.cause} data-count={c.count}>
            <Collapsible defaultOpen={defaultOpen?.includes(c.cause) ?? false}>
              <CollapsibleTrigger
                count={c.count.toLocaleString('en-US')}
                aria-label={CHAIN_WORDS.causeRow(words, c.count)}
              >
                {words}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div
                  data-slot="cron-cause-sample"
                  className="flex flex-col gap-(--space-1) pb-(--space-2_5) pl-[calc(var(--type-kick)+var(--space-2))]"
                >
                  <p className="m-0 text-assist leading-snug text-fg3">
                    {CHAIN_WORDS.sample}
                    {c.sampleKey !== undefined && c.sampleKey !== '' && (
                      <>
                        {' · '}
                        <span
                          data-slot="cron-cause-key"
                          className="font-(family-name:--family-mono) text-mono-sm text-fg2"
                        >
                          {c.sampleKey}
                        </span>
                      </>
                    )}
                    {' · '}
                    {CHAIN_WORDS.firstSeen(shortWhen(c.sampleAt, now, timeZone))}
                  </p>
                  <p
                    data-slot="cron-cause-text"
                    className="m-0 font-(family-name:--family-mono) text-mono-sm leading-snug wrap-anywhere whitespace-pre-wrap text-fg1"
                  >
                    {c.sampleText}
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </li>
        );
      })}
    </ul>
  );
}

const PROGRESS_TONE: Record<ChainProgressValue['tone'], string> = {
  live: 'text-fg',
  warn: 'text-warn',
  bad: 'text-bad',
  quiet: 'text-fg2',
};

const PROGRESS_LED: Record<ChainProgressValue['tone'], string> = {
  live: 'bg-fg shadow-glow-w',
  warn: 'bg-warn',
  bad: 'bg-bad',
  quiet: 'bg-fg2',
};

export type ChainProgressProps = Omit<ComponentProps<'span'>, 'children'> & {
  /** The run (its chain); a run that isn't chained draws nothing. */
  run: Pick<CronRunRow, 'chain'>;
  /** A pinned clock (a story's); else it re-reads every second, so it turns quiet on the second. */
  now?: number;
  timeZone?: string;
};

/**
 * **A chained run's progress, in words**: *Running · step 12*, *Step 12 · no word since 14:02*,
 * *Stopped after step 12*, *Done in 77 steps* — core's `chainLiveness` on the viewer's clock, with
 * a square in its tone and the state in `data-state` for the page.
 */
export function ChainProgress({
  run,
  now: pinned,
  timeZone,
  className,
  ...props
}: ChainProgressProps) {
  const ticking = useTickingNow(1_000);
  const progress = chainProgressOf(run, pinned ?? ticking, timeZone);
  if (progress === null) return null;
  return (
    <span
      data-slot="chain-progress"
      data-state={progress.state}
      data-tone={progress.tone}
      className={cn(
        'inline-flex min-w-0 items-center gap-(--space-2) font-(family-name:--family-mono) text-mono-sm leading-none font-medium',
        PROGRESS_TONE[progress.tone],
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn('size-(--stroke-tick) shrink-0', PROGRESS_LED[progress.tone])}
      />
      <span className="truncate">{progress.text}</span>
    </span>
  );
}
