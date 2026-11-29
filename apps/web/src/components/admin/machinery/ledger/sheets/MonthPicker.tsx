import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faAngleDown,
  faAngleLeft,
  faAngleRight,
  faCalendar,
} from '@fortawesome/sharp-regular-svg-icons';
import type { LedgerMonth } from '@skating/core';
import { ledgerMonthOf } from '@skating/core';
import { useState } from 'react';

import { Button } from '@/components/kit/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/kit/popover';
import { cn } from '@/lib/utils';

import {
  EARLIEST_MONTH,
  monthAbbr,
  monthLong,
  monthOpen,
  seasonMonths,
  seasonOfMonth,
} from './sheetModel';

/**
 * **The month grid** (board *6.1 | Edit Invoice*'s open picker): an underline trigger naming the
 * month ("September 2026", a calendar and the caret), opening a plate with the season (‹ 2026–27 ›)
 * and its twelve months, July first, four to a row. A month after this one is dimmed and can't be
 * chosen (a bill can't start after this month); the season arrows stop at the ledger's first season
 * and at this one. The chosen month is the filled cell.
 *
 * Kit candidate (Ma148): the kit has no month picker; this is built on the kit's Popover.
 */

export type MonthPickerProps = {
  value: LedgerMonth | null;
  onValueChange: (month: LedgerMonth) => void;
  now: number;
  disabled?: boolean;
  placeholder: string;
  'aria-label': string;
};

const seasonWords = (season: number) => `${season}–${String((season + 1) % 100).padStart(2, '0')}`;

export function MonthPicker({
  value,
  onValueChange,
  now,
  disabled = false,
  placeholder,
  'aria-label': label,
}: MonthPickerProps) {
  const [open, setOpen] = useState(false);
  const latest = seasonOfMonth(ledgerMonthOf(now));
  const earliest = seasonOfMonth(EARLIEST_MONTH);
  const [season, setSeason] = useState(() => seasonOfMonth(value ?? ledgerMonthOf(now)));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSeason(seasonOfMonth(value ?? ledgerMonthOf(now)));
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        data-slot="month-picker"
        className={cn(
          'group/month flex h-btn w-full min-w-0 cursor-pointer items-center gap-(--space-2) bg-transparent px-0 text-left outline-none',
          'border-0 border-b border-solid border-line2 rounded-none',
          'text-body leading-none text-fg',
          'transition-[border-color,box-shadow] duration-(--duration-fast) ease-standard',
          '[@media(hover:hover)]:hover:not-data-disabled:not-data-popup-open:border-fg3',
          'data-popup-open:border-fg focus-visible:border-fg focus-visible:shadow-[0_1px_0_0_var(--fg)]',
          'data-disabled:cursor-default data-disabled:border-line data-disabled:text-fg-disabled',
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', value === null && 'text-fg3')}>
          {value === null ? placeholder : monthLong(value)}
        </span>
        <FontAwesomeIcon icon={faCalendar} className="h-[0.85em] text-fg2" aria-hidden="true" />
        <FontAwesomeIcon icon={faAngleDown} className="h-[0.85em] text-fg2" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="w-[10.5rem]" data-slot="month-grid">
        <div className="flex items-center justify-between gap-(--space-2) px-(--space-2_5) pt-(--space-2_5)">
          <Button
            size="icon-xs"
            aria-label="Season before"
            disabled={season <= earliest}
            onClick={() => setSeason((s) => s - 1)}
          >
            <FontAwesomeIcon icon={faAngleLeft} />
          </Button>
          <span
            data-slot="month-grid-season"
            className="font-(family-name:--family-mono) text-kick leading-none tracking-kick text-fg1"
          >
            {seasonWords(season)}
          </span>
          <Button
            size="icon-xs"
            aria-label="Season after"
            disabled={season >= latest}
            onClick={() => setSeason((s) => s + 1)}
          >
            <FontAwesomeIcon icon={faAngleRight} />
          </Button>
        </div>
        <div className="grid grid-cols-4 gap-(--space-1) p-(--space-2_5)">
          {seasonMonths(season).map((month) => {
            const open = monthOpen(month, now);
            const chosen = month === value;
            return (
              <button
                key={month}
                type="button"
                data-slot="month-cell"
                data-month={month}
                data-ahead={open ? undefined : ''}
                aria-pressed={chosen}
                aria-label={monthLong(month)}
                disabled={!open}
                onClick={() => {
                  onValueChange(month);
                  setOpen(false);
                }}
                className={cn(
                  'h-btn-sm cursor-pointer rounded-control border-0 inset-ring inset-ring-line2 bg-transparent',
                  'text-kick leading-none font-medium tracking-label text-fg1 uppercase outline-none',
                  'transition-[background-color,color] duration-(--duration-fast) ease-standard',
                  '[@media(hover:hover)]:hover:not-disabled:bg-lift-08 focus-visible:shadow-focus',
                  chosen && 'bg-fg1 text-bg inset-ring-fg1 [@media(hover:hover)]:hover:bg-fg',
                  'disabled:cursor-default disabled:text-fg-disabled disabled:inset-ring-line',
                )}
              >
                {monthAbbr(month)}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
