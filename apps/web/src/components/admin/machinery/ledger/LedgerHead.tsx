import { currentSeason } from '@skating/core';

import { Button } from '@/components/kit/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';

import * as L from './ledgerWords';

/**
 * The page's head (board 6.1): *Cost ledger*, its kicker with *Last changed hh:mm* (when the rollup
 * last changed a month, never "checked", Ma140), then the entry points — *Add invoice* only for a
 * holder of ledger editing, *Rates* for every admin who reads (the sheet draws read-only without
 * editing) — and the season picker.
 */

/** How many past seasons the picker offers besides the current one. */
const PAST_SEASONS = 2;

export function LedgerHead({
  updatedText,
  season,
  now,
  canWrite,
  onRates,
  onAdd,
  onSeason,
}: {
  updatedText: string | null;
  /** The season shown. */
  season: number;
  now: number;
  canWrite: boolean;
  onRates?: (() => void) | undefined;
  onAdd?: (() => void) | undefined;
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
      className="flex min-w-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-3) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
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
      <span className="ms-auto flex items-center gap-(--space-3)">
        {canWrite && (
          <Button size="sm" data-slot="ledger-add" onClick={onAdd}>
            {L.ADD_INVOICE}
          </Button>
        )}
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
