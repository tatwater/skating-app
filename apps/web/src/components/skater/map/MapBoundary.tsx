import type { ReactNode } from 'react';
import { Button } from '@/components/kit/button';
import { ReadBoundary } from '@/components/kit/read-boundary';
import { isNoGraphics, MapStopped } from '@/lib/noGraphics';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';

/**
 * What can still be done without the map. Apart, where a map that was up a moment ago leaves something else
 * to say than one that never came: trying again usually brings it back.
 */
export type WithoutMap = string | { never: string; stopped: string };

/** The map reports its own stop, with how it came about and once a page (`useMapCanvas`). */
const reportedAlready = (error: unknown) => error instanceof MapStopped;

/**
 * Around every map a skater sees: one that can't start, or stops, costs the page its map, never the page.
 * `without` says what can still be done there without it, since that differs from map to map.
 */
export function MapBoundary({
  without,
  onRetry,
  className,
  children,
}: {
  without: WithoutMap;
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
      reportedAlready={reportedAlready}
      fallback={(retry, error) => (
        <NoMap
          without={without}
          error={error}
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
  error,
  onRetry,
  className,
}: {
  without: WithoutMap;
  /** What was thrown: it says whether the map ever came up, and what may bring it back. */
  error: unknown;
  onRetry: () => void;
  className?: string;
}) {
  const phone = useCoarsePointer();
  const stopped = error instanceof MapStopped;
  const words = typeof without === 'string' ? without : without[stopped ? 'stopped' : 'never'];
  const advice = stopped
    ? 'If trying again doesn’t bring it back, closing the browser all the way and opening it again often does.'
    : isNoGraphics(error)
      ? // With no graphics to draw with, trying again seldom changes anything.
        `Closing the browser all the way and opening it again often brings the map back.${phone ? '' : ' If it doesn’t, look for “graphics acceleration” or “hardware acceleration” in the browser’s settings and turn it on.'}`
      : null;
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
        {stopped ? 'The map stopped.' : 'The map couldn’t start in this browser.'} {words}
      </p>
      {advice !== null ? (
        <p className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">{advice}</p>
      ) : null}
      <Button size="sm" data-attr="no-map-retry" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
