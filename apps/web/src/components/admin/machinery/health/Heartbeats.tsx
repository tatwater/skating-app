import type { HealthTone } from '@skating/core';

import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile, type StatTone } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import type { HeartbeatCellView } from './healthModel';
import { TONE_TEXT } from './healthParts';
import * as H from './healthWords';

/**
 * ***Heartbeats*** (board 6.0; the founder's ruling 9): thirteen cells, two rows, seven to a row (two to a row on a phone) — *On your
 * machine*, then each cron family — each the time since its newest tick, red or amber by the
 * family's worst, its trouble and its fastest cron's schedule under it (*Within the hour* for a
 * family recorded hourly). The kit's stat on its ruled grid; the cell with a tone and a sub-line is
 * a promotion candidate (`HeartbeatCell`).
 */

/** A tone as the kit's stat draws its value. */
export const STAT_TONE: Readonly<Record<HealthTone, StatTone>> = {
  red: 'bad',
  amber: 'warn',
  live: 'default',
  ok: 'default',
  quiet: 'dim',
};

export function Heartbeats({
  cells,
  narrow = false,
}: {
  cells: readonly HeartbeatCellView[];
  narrow?: boolean;
}) {
  return (
    <Section
      data-slot="health-heartbeats"
      title={H.HEALTH_SECTIONS.heartbeats}
      {...(!narrow && {
        end: (
          <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
            {H.HEARTBEATS_SUB}
          </span>
        ),
      })}
    >
      {narrow && (
        <p className="m-0 pb-(--space-3) text-assist leading-snug text-fg2">{H.HEARTBEATS_SUB}</p>
      )}
      <StatGrid columns={narrow ? 2 : 7} data-slot="health-cells">
        {cells.map((cell) => (
          <HeartbeatCell key={cell.cell} cell={cell} />
        ))}
      </StatGrid>
    </Section>
  );
}

/** One cell: its title, the age of its newest tick, its trouble and schedule. */
export function HeartbeatCell({ cell }: { cell: HeartbeatCellView }) {
  const detail = cell.detail;
  return (
    <StatTile
      data-slot="health-cell"
      data-cell={cell.cell}
      data-tone={cell.tone}
      label={cell.title}
      value={cell.age === null ? '—' : cell.age.value}
      {...(cell.age !== null && { unit: cell.age.unit })}
      tone={cell.age === null ? 'dim' : STAT_TONE[cell.tone]}
      sub={
        <span>
          {cell.trouble !== null && (
            <span className={cn(TONE_TEXT[cell.tone])}>{`${cell.trouble} · `}</span>
          )}
          {detail}
        </span>
      }
    />
  );
}
