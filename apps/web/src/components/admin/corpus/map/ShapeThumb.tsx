import { cn } from '@/lib/utils';

import { outlinePath } from './outlinePath';
import { type RefitRing, ringsPolygon } from './refitScene';

/**
 * **A pin's shape, square** (board 4.9's card thumbnail; B01-7d, GR44): the shape alone, north up,
 * framed on itself — never the lake's shore, which would read each lake whole per card (7c's GR25
 * rule). Drawn in the hazard's ink: it is a pin someone reported. A shape not on file draws the empty
 * box (the card's words still say which pin).
 */
export function ShapeThumb({
  rings,
  size,
  label,
  className,
}: {
  rings: readonly RefitRing[] | null;
  size: number;
  label: string;
  className?: string;
}) {
  const poly = ringsPolygon(rings);
  // A third of the box round the shape: a lone circle reads as a mark, not a filled box.
  const d = poly === null ? '' : outlinePath(poly, size, 0.3);
  return (
    <span
      data-slot="shape-thumb"
      className={cn(
        'box-content block shrink-0 overflow-hidden border border-solid border-line bg-lift-03',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {d !== '' && (
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          className="block"
        >
          <path d={d} className="fill-bad/25 stroke-bad" strokeWidth={1.4} fillRule="evenodd" />
        </svg>
      )}
    </span>
  );
}
