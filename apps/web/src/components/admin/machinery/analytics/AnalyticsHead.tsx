import { StatRow, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import * as F from '../family/familyWords';
import type { HeadTile } from './analyticsModel';
import * as A from './analyticsWords';

/**
 * **Machinery › Analytics' head** (board 6.8's band): the page's word and its kicker (*5 crons · on
 * Convex*), the family's needs-a-hand and retrying counts (red and amber are Health's verdicts, the
 * only red on the page), once the viewer's zone (*Times in EST*; a stored metric day says *UTC* where
 * it's drawn), then the four tiles on the
 * kit's ruled row — each its content's width, a phone stacks them; a tile whose read isn't in holds
 * its box as a skeleton.
 */
export type AnalyticsHeadProps = {
  crons: number;
  counts: { needsHand: number; retrying: number };
  tiles: readonly HeadTile[];
  /** The page's one zone note: *Times in EST*. */
  zone: string;
  className?: string;
};

export function AnalyticsHead({ crons, counts, tiles, zone, className }: AnalyticsHeadProps) {
  return (
    <header
      data-slot="analytics-head"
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
          {A.TITLE}
        </h1>
        <span
          data-slot="analytics-kicker"
          className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          {A.kicker(crons)}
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
          <span data-slot="zone-note" className="text-fg3">
            {zone}
          </span>
        </span>
      </div>

      <StatRow data-slot="head-tiles" className="px-gutter pt-(--space-3_5) pb-(--space-3_5)">
        {tiles.map((t) => (
          <StatTile
            key={t.key}
            data-slot={`tile-${t.key}`}
            label={t.label}
            value={t.value}
            wrap
            {...(t.unit !== undefined && { unit: t.unit })}
            {...(t.tone !== undefined && t.tone !== 'default' && { tone: t.tone })}
            {...(t.sub !== undefined && { sub: t.sub })}
            {...(t.loading === true && { loading: true })}
            {...(t.chars !== undefined && { chars: t.chars })}
          />
        ))}
      </StatRow>
    </header>
  );
}
