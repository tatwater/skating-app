import type { ReactNode } from 'react';
import { Button } from '@/components/kit/button';
import { ReadBoundary } from '@/components/kit/read-boundary';
import { isNoGraphics } from '@/lib/noGraphics';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';

/**
 * Around every map a skater sees: one that can't start costs the page its map, never the page.
 * `without` says what can still be done there without it, since that differs from map to map.
 */
export function MapBoundary({
  without,
  onRetry,
  className,
  children,
}: {
  without: string;
  /** Runs before the map is tried again: it may be the map's code that never arrived (`lazyAgain`). */
  onRetry: () => void;
  /** Where the note sits in the map's place. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <ReadBoundary
      resetKey="map"
      onRetry={onRetry}
      fallback={(retry, error) => (
        <NoMap
          without={without}
          noGraphics={isNoGraphics(error)}
          onRetry={retry}
          {...(className !== undefined ? { className } : {})}
        />
      )}
    >
      {children}
    </ReadBoundary>
  );
}

/** What stands in the map's place, and what usually brings the map back. */
export function NoMap({
  without,
  noGraphics,
  onRetry,
  className,
}: {
  without: string;
  /** The browser gave no graphics to draw with, which trying again seldom changes. */
  noGraphics: boolean;
  onRetry: () => void;
  className?: string;
}) {
  const phone = useCoarsePointer();
  return (
    <div
      role="status"
      data-slot="no-map"
      className={cn(
        'flex cursor-default flex-col items-center gap-(--space-3) px-(--space-5) text-center *:max-w-[26rem] *:shrink-0',
        className,
      )}
    >
      <p className="m-0 text-row leading-snug text-fg1 [text-wrap:pretty]">
        The map couldn’t start in this browser. {without}
      </p>
      {noGraphics ? (
        <p className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
          {phone
            ? 'Closing the browser all the way and opening it again often brings the map back.'
            : 'Closing the browser all the way and opening it again often brings the map back. If it doesn’t, look for “graphics acceleration” or “hardware acceleration” in the browser’s settings and turn it on.'}
        </p>
      ) : null}
      <Button size="sm" data-attr="no-map-retry" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
