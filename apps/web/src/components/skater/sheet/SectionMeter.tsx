import { cn } from '@/lib/utils';
import { meterCells, meterLabel } from './sheetModel';

/** Ten cells: what is answered, then what a refused *Post* still needs. It never says "ready" (D3). */
export function SectionMeter({ answered, needed }: { answered: number; needed: number }) {
  return (
    <span role="img" aria-label={meterLabel(answered)} className="flex gap-0.5">
      {meterCells(answered, needed).map((cell, i) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the cells are positions, fixed at ten.
          key={i}
          data-cell={cell}
          className={cn(
            'block h-2.25 w-1.75',
            cell === 'on' && 'bg-fg1',
            cell === 'need' && 'bg-warn',
            cell === 'off' && 'bg-line2',
          )}
        />
      ))}
    </span>
  );
}
