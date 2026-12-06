import { Badge } from '@/components/kit/badge';
import {
  MiddleList,
  type MiddleListItem,
  type MiddleListSection,
} from '@/components/kit/middle-list';
import { cn } from '@/lib/utils';

import type { ChipView, ListRowView } from './rolloversPageModel';
import * as R from './rolloversWords';

/**
 * **By season** (board 6.7's list), one listbox in sections on the kit's `MiddleList`: *This July*
 * (the season under way, in July), *Next* (the coming July's preview), *Past*, *By hand* (the dry
 * runs and the standing seeds). One Tab stop; ↑↓ and type-ahead run across the sections; ⏎ or a press
 * selects a row (the URL's `season` or `walk`).
 *
 * `rows` is `undefined` while `seasons` loads (skeleton rows) and `null` when it failed — its toast
 * said so, and the list claims nothing: no row, and no *empty* either.
 */
export type RolloversListProps = {
  rows: readonly ListRowView[] | null | undefined;
  selected: string;
  onOpen: (id: string) => void;
  className?: string;
};

/** A chip, by tone: running lit with its LED, a preview bright, amber trouble, a dashed *not run*. */
export function Chip({ chip, slot }: { chip: ChipView; slot: string }) {
  if (chip.tone === 'live') {
    return (
      <Badge data-slot={slot} data-tone="live" variant="live">
        {chip.text}
      </Badge>
    );
  }
  return (
    <Badge
      data-slot={slot}
      data-tone={chip.tone}
      variant="outline"
      tone={chip.tone === 'lit' ? 'lit' : chip.tone}
    >
      {chip.text}
    </Badge>
  );
}

function itemOf(row: ListRowView): MiddleListItem {
  return {
    id: row.id,
    title: row.title,
    chips: (
      <span data-slot="row-chips" className="flex gap-(--space-1)">
        {row.chips.map((chip) => (
          <Chip key={chip.text} chip={chip} slot="row-chip" />
        ))}
      </span>
    ),
    sub: (
      <span data-slot="row-sub">
        {row.sub.map((part, i) => (
          <span key={part.text}>
            {i > 0 && ' · '}
            <span
              {...(part.tone === 'warn' && { 'data-tone': 'warn' })}
              className={cn(part.tone === 'warn' && 'text-warn')}
            >
              {part.text}
            </span>
          </span>
        ))}
      </span>
    ),
    meta: (
      <span
        data-slot="row-meta"
        className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3"
      >
        {row.meta}
      </span>
    ),
  };
}

const ORDER = ['now', 'next', 'past', 'byHand'] as const;

export function RolloversList({ rows, selected, onOpen, className }: RolloversListProps) {
  const sections: MiddleListSection[] =
    rows == null
      ? []
      : ORDER.map((id) => ({
          id,
          label: R.SECTION[id],
          items: rows.filter((r) => r.section === id).map(itemOf),
        }));
  return (
    <div data-slot="rollovers-list" className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
        <span className="text-row leading-none font-medium text-fg">{R.LIST_TITLE}</span>
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {R.LIST_KICKER}
        </span>
      </div>
      {rows === null ? (
        <div data-slot="rollovers-list-failed" className="flex-1" />
      ) : (
        <MiddleList
          label={R.LIST_LABEL}
          sections={sections}
          emptyLabel={R.EMPTY_LIST}
          selectedId={selected}
          onOpen={onOpen}
          loading={rows === undefined}
          loadingRows={4}
          className="flex-1"
        />
      )}
    </div>
  );
}
