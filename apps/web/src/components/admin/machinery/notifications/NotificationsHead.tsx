import type { NotificationsJob } from '@skating/core';
import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import type { CronTone } from '../crons/cronModel';
import * as F from '../family/familyWords';
import type { CronCardView, HeadTileView } from './notificationsModel';
import * as N from './notificationsWords';

/**
 * **Machinery › Notifications' head** (board 6.6's band): the page's word and its kicker, the
 * family's needs-a-hand and retrying counts, and once, plainly, that *today* is the UTC day; the five
 * tiles (N3 (a): the queue read and the day counter only); then the cron strip — Flush · Retry ·
 * Prompt, each its lamp, its name, its schedule and why, its last run's time or its state's word, and
 * *Runs* opening the drawer on its tab. The retry's card carries Health's press (`retryPress`);
 * the other two can't be pressed (their drawer tab says why).
 */
export type NotificationsHeadProps = {
  tiles: readonly HeadTileView[];
  /** The three cards; `null` while the console's summary isn't in (a skeleton). */
  cards: readonly CronCardView[] | null;
  counts: { needsHand: number; retrying: number };
  onOpenRuns: (job: NotificationsJob) => void;
  /** *Retry parked now* on the retry's card, for a viewer with `machinery.crons`; else `null`. */
  retryPress: ReactNode | null;
  /** The router's link to Health, for the parked tile's words. */
  healthLink: ReactNode;
  className?: string;
};

const LED: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

const CARD_TITLE: Record<CronTone, string> = {
  bad: 'text-bad',
  warn: 'text-warn',
  live: 'text-fg',
  quiet: 'text-fg',
  hollow: 'text-fg1',
};

const WHEN: Record<CronTone, string> = {
  bad: 'text-bad font-medium tracking-micro uppercase text-kick',
  warn: 'text-warn font-medium tracking-micro uppercase text-kick',
  live: 'text-fg font-medium tracking-micro uppercase text-kick',
  quiet: 'text-fg3 text-mono-sm',
  hollow: 'text-fg3 font-medium tracking-micro uppercase text-kick',
};

export function NotificationsHead({
  tiles,
  cards,
  counts,
  onOpenRuns,
  retryPress,
  healthLink,
  className,
}: NotificationsHeadProps) {
  return (
    <header
      data-slot="notifications-head"
      className={cn(
        '@container flex min-w-0 shrink-0 flex-col border-0 border-b border-solid border-line',
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) px-gutter pt-(--space-4)">
        <h1
          data-slot="page-word"
          className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
        >
          {N.TITLE}
        </h1>
        <span
          data-slot="notifications-kicker"
          className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          {N.KICKER}
        </span>
        <span className="flex flex-wrap gap-(--space-3) pb-(--space-0_5) text-kick leading-none font-medium tracking-kick uppercase @[40rem]:ms-auto">
          {counts.needsHand > 0 && (
            <span data-slot="family-needs-hand" className="text-bad">
              {F.needsHand(counts.needsHand)}
            </span>
          )}
          {counts.retrying > 0 && (
            <span data-slot="family-retrying" className="text-warn">
              {F.retrying(counts.retrying)}
            </span>
          )}
          <span data-slot="utc-note" className="text-fg3">
            {N.UTC_NOTE}
          </span>
        </span>
      </div>

      {/* Each tile its content's width and a dotted rule before it, the first rule in a row clipped
          away, so a tile wrapped to the next row sits flush (a phone stacks them). */}
      <div
        data-slot="head-tiles"
        className="overflow-hidden px-gutter pt-(--space-3_5) pb-(--space-3_5)"
      >
        <div className="-ms-(--space-4) flex flex-wrap gap-y-(--space-3_5)">
          {tiles.map((t) => (
            <div
              key={t.key}
              className="min-w-0 max-w-full border-0 border-s-(length:--stroke-hair) border-dotted border-line px-(--space-4) py-(--space-0_5) [&_[data-slot=value]]:whitespace-normal"
            >
              <StatTile
                data-slot={`tile-${t.key}`}
                label={t.label}
                value={t.value}
                {...(t.unit !== undefined && { unit: t.unit })}
                {...(t.tone !== undefined && t.tone !== 'default' && { tone: t.tone })}
                sub={<TileSub tile={t} healthLink={healthLink} />}
              />
            </div>
          ))}
        </div>
      </div>

      <ul
        data-slot="cron-strip"
        aria-label={N.STRIP_LABEL}
        className="m-0 grid list-none grid-cols-1 border-0 border-t border-dotted border-line p-0 px-gutter @[48rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]"
      >
        {cards === null
          ? [0, 1, 2].map((i) => (
              <li key={i} className="py-(--space-3)">
                <SkeletonText className="text-row" width="70%" />
              </li>
            ))
          : cards.map((card, i) => (
              <li
                key={card.job}
                data-slot="cron-card"
                data-job={card.job}
                data-state={card.state}
                data-tone={card.tone}
                className={cn(
                  'flex min-w-0 items-center gap-(--space-2_5) py-(--space-2_5)',
                  i > 0 &&
                    'border-0 border-t border-dotted border-line @[48rem]:border-t-0 @[48rem]:border-s @[48rem]:ps-(--space-4)',
                  i < cards.length - 1 && '@[48rem]:pe-(--space-4)',
                )}
              >
                <span
                  aria-hidden="true"
                  data-slot="cron-led"
                  className={cn('size-(--stroke-tick) shrink-0', LED[card.tone])}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
                  <span
                    data-slot="cron-title"
                    title={card.label}
                    className={cn(
                      'truncate text-row leading-snug font-medium',
                      CARD_TITLE[card.tone],
                    )}
                  >
                    {card.label}
                  </span>
                  <span
                    data-slot="cron-sub"
                    title={card.sub}
                    className="truncate text-assist leading-snug text-fg3"
                  >
                    {card.sub}
                  </span>
                </div>
                <span
                  data-slot="cron-when"
                  className={cn(
                    'shrink-0 font-(family-name:--family-mono) leading-none whitespace-nowrap',
                    WHEN[card.tone],
                  )}
                >
                  {card.when.text}
                  {card.when.hidden !== null && (
                    <span className="sr-only"> · {card.when.hidden}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center">
                  <Button
                    size="xs"
                    data-slot="cron-runs"
                    aria-label={`${F.RUNS} · ${card.label}`}
                    onClick={() => onOpenRuns(card.job)}
                  >
                    {F.RUNS}
                  </Button>
                  {card.job === 'retry parked notifications' && retryPress}
                </span>
              </li>
            ))}
      </ul>
    </header>
  );
}

/** A tile's sub-line: its parts (an amber one in its tone), then the last 30 days, then Health. */
function TileSub({ tile, healthLink }: { tile: HeadTileView; healthLink: ReactNode }) {
  return (
    <span className="flex flex-col gap-(--space-1)">
      {tile.sub.length > 0 && (
        <span data-slot="tile-sub">
          {tile.sub.map((part, i) => (
            <span key={part.text}>
              {i > 0 && ' · '}
              <span className={part.tone === 'warn' ? 'text-warn' : undefined}>{part.text}</span>
            </span>
          ))}
        </span>
      )}
      {tile.month != null && <span data-slot="tile-month">{tile.month}</span>}
      {tile.healthLink === true && (
        <span data-slot="tile-health">
          {N.PROMPTS_RETRIED_ON} {healthLink}
        </span>
      )}
    </span>
  );
}
