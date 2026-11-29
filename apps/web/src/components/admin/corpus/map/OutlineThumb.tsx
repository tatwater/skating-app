import { SkeletonBlock } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';

import { isFailed, type Loadable } from '../../reads/consoleReads';
import { outlinePath } from './outlinePath';

/**
 * **A lake's outline, square** (board 4.7's card thumbnail): its shore in the quiet ink, the bright
 * one when its card is picked, its water faintly lifted. Loading is the box's skeleton; a lake whose
 * outline failed or isn't on file draws the empty box (the card's name still says which lake).
 */
export function OutlineThumb({
  outline,
  size,
  lit = false,
  label,
  className,
}: {
  outline: Loadable<GeoJSON.Polygon | GeoJSON.MultiPolygon | null>;
  size: number;
  lit?: boolean;
  label: string;
  className?: string;
}) {
  if (outline === undefined) {
    return (
      <SkeletonBlock className={cn('shrink-0', className)} style={{ width: size, height: size }} />
    );
  }
  const d = isFailed(outline) || outline === null ? '' : outlinePath(outline, size);
  return (
    <span
      data-slot="outline-thumb"
      className={cn('block shrink-0 overflow-hidden', className)}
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
          <path
            d={d}
            className={cn('fill-lift-03', lit ? 'stroke-fg' : 'stroke-fg3')}
            strokeWidth={1}
            fillRule="evenodd"
          />
        </svg>
      )}
    </span>
  );
}
