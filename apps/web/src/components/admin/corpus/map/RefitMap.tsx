import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExpand } from '@fortawesome/sharp-regular-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

import type { BodyDoc } from '../../bodies/bodiesReads';
import { InboxMap } from '../../inbox/map/InboxMap';
import type { InboxMapView } from '../../inbox/map/inboxMapScene';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { HEAD_MAP_MAX_ZOOM } from './CorpusHeadMap';
import { embedOutline } from './headMapScene';
import { REFIT_SHOWS, type RefitSceneInput, type RefitShow, refitMapScene } from './refitScene';

/**
 * **A re-fit's map** (board 4.6's, and its viewer's): the bay's two outlines and their mouths over the
 * lake's shore and the summer aerial (D312, as every Corpus head map: the map's light-on-dark inks
 * while it is on, the flight's date one haloed line in the dock), with the board's bar over it —
 * *As drawn | Re-fit | Both* and *Expand*.
 *
 * - **What it reads**: the lake once (`waterBodies.get`, the read every Body tab makes — as 7a's head
 *   map reads its body, GR25); the outlines, the mouths and the shore before the move are the item's.
 *   A lake that fails to read still draws the bay (its shore left out); the bay with no outline on
 *   file draws no map, and says so.
 * - **States**: loading is the band's skeleton; a failed read says so with *Try again*.
 *
 * `RefitMapBand` draws from a built view (a story's still, the viewer's larger band); `CorpusRefitMap`
 * binds the read.
 */

export type RefitMapWords = {
  asDrawn: string;
  refit: string;
  both: string;
  whichOutline: string;
  expand: string;
  loading: string;
  failed: string;
  noOutline: string;
};

/** The bar over the map: the switch, and *Expand* where the caller offers it. */
export function RefitMapBar({
  show,
  onShowChange,
  onExpand,
  hasRefit,
  words,
}: {
  show: RefitShow;
  onShowChange: (show: RefitShow) => void;
  onExpand?: () => void;
  /** A review with no re-fit on file (a stale mouth) has nothing to switch between. */
  hasRefit: boolean;
  words: RefitMapWords;
}) {
  const label: Record<RefitShow, string> = {
    drawn: words.asDrawn,
    refit: words.refit,
    both: words.both,
  };
  return (
    <div
      data-slot="refit-map-bar"
      className="flex h-(--size-row) shrink-0 items-center gap-(--space-2_5) border-0 border-b border-solid border-line ps-(--space-3_5) pe-(--space-2_5)"
    >
      {hasRefit && (
        <ToggleGroup
          variant="well"
          aria-label={words.whichOutline}
          value={show}
          onValueChange={(v) => {
            if ((REFIT_SHOWS as readonly string[]).includes(v)) onShowChange(v as RefitShow);
          }}
          data-slot="refit-map-switch"
        >
          {REFIT_SHOWS.map((s) => (
            <ToggleGroupItem key={s} value={s}>
              {label[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {onExpand !== undefined && (
        <Button
          size="icon-xs"
          variant="outline"
          className="ms-auto"
          aria-label={words.expand}
          data-slot="refit-map-expand"
          onClick={onExpand}
        >
          <FontAwesomeIcon icon={faExpand} />
        </Button>
      )}
    </div>
  );
}

/** The map band from a built view: loading, failed, nothing to draw, or the embed. */
export function RefitMapBand({
  view,
  height,
  onRetry,
  retrying = false,
  renderMap,
  words,
  className,
}: {
  view: Loadable<InboxMapView | null>;
  /** The band's height, px (the viewer measures its stage). */
  height: number;
  onRetry?: () => void;
  retrying?: boolean;
  renderMap: (view: InboxMapView) => ReactNode;
  words: Pick<RefitMapWords, 'loading' | 'failed' | 'noOutline'>;
  className?: string;
}) {
  const size = { height };
  const box = cn('w-full min-w-0', className);
  if (view === undefined) {
    return (
      <SkeletonBlock
        data-slot="refit-map-loading"
        aria-label={words.loading}
        className={box}
        style={size}
      />
    );
  }
  if (isFailed(view)) {
    return (
      <div
        data-slot="refit-map-failed"
        className={cn(box, 'flex items-center px-gutter')}
        style={size}
      >
        <RetryNote onRetry={onRetry} pending={retrying}>
          {words.failed}
        </RetryNote>
      </div>
    );
  }
  if (view === null) {
    return (
      <p
        data-slot="refit-map-none"
        className="m-0 px-(--space-5) py-(--space-4) text-row leading-body text-fg2"
      >
        {words.noOutline}
      </p>
    );
  }
  return (
    <div data-slot="refit-map" className={box} style={size}>
      {renderMap(view)}
    </div>
  );
}

/** `waterBodies.get`'s answer, as the stored record it holds (gone or unlisted: none). */
type GetAnswer = { available: false } | { available: true; body: BodyDoc } | null;

/**
 * The view from the lake's read and the item's facts: the lake loading holds the band; a lake that
 * failed or is gone draws the bay alone (its shore can't be had, the bay still can).
 */
export function refitMapView(
  lake: Loadable<GetAnswer>,
  input: Omit<RefitSceneInput, 'lake'>,
): Loadable<InboxMapView | null> {
  if (lake === undefined) return undefined;
  const outline =
    isFailed(lake) || lake === null || !lake.available ? null : embedOutline(lake.body.polygon);
  return refitMapScene({ ...input, lake: outline });
}

/** The re-fit's map, bound to the lake's read. */
export function CorpusRefitMap({
  lakeId,
  input,
  height,
  words,
}: {
  lakeId: Id<'waterBodies'>;
  input: Omit<RefitSceneInput, 'lake'>;
  /** The band's height, px (the viewer measures its stage). */
  height: number;
  words: RefitMapWords;
}): ReactNode {
  const { reads, retry, pending } = useConsoleReadSet({
    lake: read(api.waterBodies.get, { waterBodyId: lakeId }),
  });
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const mode = resolvedTheme === 'light' ? 'light' : 'dark';
  return (
    <RefitMapBand
      view={refitMapView(reads.lake as Loadable<GetAnswer>, input)}
      height={height}
      onRetry={retry}
      retrying={pending}
      words={words}
      renderMap={(view) => (
        <InboxMap
          view={view}
          mode={mode}
          height={height}
          viewOnly={narrow}
          aerial
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}
