import {
  OPEN_METEO_FREE_PER_DAY,
  OPEN_METEO_FREE_PER_HOUR,
  OPEN_METEO_FREE_PER_MINUTE,
  OPEN_METEO_PAID_TRIGGER_PER_DAY,
} from '@skating/core';

import { Meter } from '@/components/kit/meter';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';

import * as W from '../weather/weatherWords';
import type { QuotaCellView } from './healthModel';
import * as H from './healthWords';

/**
 * ***Quotas*** (board 6.0's *Quotas & spend*, without the spend until the Cost ledger): Open-Meteo's
 * weighted calls today on Weather's meter (its published 10,000 a day, the paid plan's 7,000 marked),
 * OpenRouteService's in-app drive-time requests today (no limit drawn: its endpoint's quota isn't
 * verified), and Fly's machine-minutes this season. No dollars anywhere.
 */
export function Quotas({
  cells,
  narrow = false,
}: {
  cells: readonly QuotaCellView[];
  narrow?: boolean;
}) {
  return (
    <Section data-slot="health-quotas" title={H.HEALTH_SECTIONS.quotas}>
      <StatGrid
        columns={narrow ? 1 : 3}
        data-slot="health-quota-cells"
        style={
          narrow
            ? undefined
            : { gridTemplateColumns: 'minmax(0, 1.7fr) minmax(0, 1fr) minmax(0, 1fr)' }
        }
      >
        {cells.map((cell) => (
          <QuotaCell key={cell.id} cell={cell} />
        ))}
      </StatGrid>
    </Section>
  );
}

const count = (n: number) => n.toLocaleString('en-US');

export function QuotaCell({ cell }: { cell: QuotaCellView }) {
  switch (cell.id) {
    case 'openMeteo': {
      const limits = W.meterLimits(
        OPEN_METEO_FREE_PER_DAY,
        OPEN_METEO_FREE_PER_HOUR,
        OPEN_METEO_FREE_PER_MINUTE,
      );
      return (
        <StatTile
          data-slot="health-quota-open-meteo"
          label={W.METER}
          value={cell.today === null ? '—' : count(cell.today)}
          unit={W.WEIGHTED_CALLS}
          {...(cell.meter.tone !== 'default' && { tone: cell.meter.tone })}
          sub={
            <span className="flex flex-col gap-(--space-1_5)">
              <span
                title={limits}
                className="block max-w-[22.5rem] pt-(--space-1) pb-(--space-0_5)"
              >
                <Meter
                  data-slot="health-meter"
                  aria-label={limits}
                  value={cell.today}
                  min={0}
                  max={OPEN_METEO_FREE_PER_DAY}
                  mark={OPEN_METEO_PAID_TRIGGER_PER_DAY}
                  warnAt={OPEN_METEO_PAID_TRIGGER_PER_DAY}
                  badAt={OPEN_METEO_FREE_PER_DAY}
                />
              </span>
              <span>{W.meterOf(OPEN_METEO_FREE_PER_DAY, OPEN_METEO_PAID_TRIGGER_PER_DAY)}</span>
              {cell.meter.history && (
                <span data-slot="health-meter-history">
                  {W.meterHistoryLine(cell.meter.yesterday, cell.meter.peak)}
                </span>
              )}
            </span>
          }
        />
      );
    }
    case 'ors':
      return (
        <StatTile
          data-slot="health-quota-ors"
          label={H.ORS}
          value={cell.today === null ? '—' : count(cell.today)}
          unit={H.REQUESTS}
          sub={
            cell.busiest === null
              ? H.ORS_SUB
              : `${H.ORS_SUB} · ${H.orsBusiest(cell.busiest).toLowerCase()}`
          }
        />
      );
    case 'fly':
      return (
        <StatTile
          data-slot="health-quota-fly"
          label={H.FLY}
          value={cell.machineMinutes === null ? '—' : count(cell.machineMinutes)}
          {...(cell.machineMinutes === null ? { tone: 'dim' as const } : { unit: H.MACHINE_MIN })}
          sub={
            cell.season !== null ? H.flySub(cell.season) : cell.read ? H.FLY_NONE_SUB : H.FLY_SUB
          }
        />
      );
  }
}
