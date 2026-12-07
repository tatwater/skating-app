import { currentSeason } from '@skating/core';

import { Button } from '@/components/kit/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';

import { zoneName } from '../../shell/timeWords';
import { ZoneNote } from '../../shell/ZoneNote';
import * as L from './ledgerWords';

/**
 * The page's head (board 6.1): *Cost ledger*, its kicker with *Last changed hh:mm* (when the rollup
 * last changed a month, never "checked", Ma140), then *Rates* for every admin who reads (the sheet
 * draws read-only without editing) and the season picker. *Add invoice* sits at the head of the
 * *Invoices* pane, beside the list it adds to: three controls beside the kicker would wrap the head
 * at the board's width.
 */

/** How many past seasons the picker offers besides the current one. */
const PAST_SEASONS = 2;

export function LedgerHead({
  updatedText,
  season,
  now,
  timeZone,
  onRates,
  onSeason,
}: {
  updatedText: string | null;
  /** The season shown. */
  season: number;
  now: number;
  timeZone?: string;
  onRates?: (() => void) | undefined;
  onSeason?: ((season: number | undefined) => void) | undefined;
}) {
  const current = currentSeason(now);
  const seasons = [current, ...Array.from({ length: PAST_SEASONS }, (_, i) => current - 1 - i)];
  if (!seasons.includes(season)) seasons.push(season);
  const items = Object.fromEntries(
    seasons.map((s) => [String(s), s === current ? L.CURRENT_SEASON : L.seasonName(s)]),
  );
  return (
    <header
      data-slot="ledger-head"
      className="flex min-w-0 items-end gap-x-(--space-3) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
    >
      <h1
        data-slot="page-word"
        className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
      >
        {L.LEDGER_TITLE}
      </h1>
      <span
        data-slot="ledger-kicker"
        className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
      >
        {[L.LEDGER_KICKER, updatedText].filter(Boolean).join(' · ')}
      </span>
      <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">
        {L.zoneNote(zoneName(now, timeZone))}
      </ZoneNote>
      <span className="ms-auto flex shrink-0 items-center gap-(--space-2_5)">
        <Button size="sm" data-slot="ledger-rates" onClick={onRates}>
          {L.RATES}
        </Button>
        <Select
          items={items}
          value={String(season)}
          onValueChange={(v) => {
            const next = Number(v);
            onSeason?.(next === current ? undefined : next);
          }}
        >
          <SelectTrigger
            variant="boxed"
            aria-label={L.SEASON_PICKER}
            data-slot="ledger-season"
            className="h-btn-sm w-auto"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {seasons.map((s) => (
              <SelectItem key={s} value={String(s)}>
                {items[String(s)]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </span>
    </header>
  );
}
