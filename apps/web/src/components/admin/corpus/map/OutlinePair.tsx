import { type ReactNode, type RefObject, useRef } from 'react';

import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { usePaneKeys } from '@/lib/keys';
import { cn } from '@/lib/utils';

import type { InboxMapView } from '../../inbox/map/inboxMapScene';
import { isFailed, type Loadable } from '../../reads/consoleReads';
import { type PairMapInput, type PairSide, pairMapScene } from './pairMapScene';
import { PAIR_MAP_WORDS as W } from './pairMapWords';

/**
 * **Outline pair** — a kit candidate (B01-7b; board 4.1's map): two drawings of what may be one
 * body over each other, with the switch that says which is on top.
 *
 * - **The map** is the console's embed (the caller's `renderMap`: `InboxMap` in the app, a still in
 *   a story), from `pairMapScene` — the side on top as the shore, the other dashed over it, a legend
 *   naming each side and its catalog, the overlap under it.
 * - **The switch** (*A on top · B on top*, the kit `ToggleGroup`'s well) sits over the map's top
 *   right, where the board draws it; its key (`T`, the pane's) swaps the two, its cap on the option
 *   it switches to. The board's backquote isn't a key a pane may bind (`lib/keys`).
 * - **States**: loading is the map's skeleton; a failed read says so with *Try again*; a side with
 *   no outline on file draws no map at all (`null`), never one side alone posing as the pair.
 *
 * Nothing here reads Convex; `CorpusPairMap` turns the reads into its input.
 */

export type OutlinePairState = Loadable<Omit<PairMapInput, 'top'> | null>;

export type OutlinePairProps = {
  state: OutlinePairState;
  top: PairSide;
  onTopChange: (top: PairSide) => void;
  /** The band's height, px. */
  height: number;
  renderMap: (view: InboxMapView) => ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  /** The inspector pane: `T` swaps the two while focus is inside it. */
  pane?: RefObject<HTMLElement | null>;
  className?: string;
};

const other = (side: PairSide): PairSide => (side === 'a' ? 'b' : 'a');

export function OutlinePair({
  state,
  top,
  onTopChange,
  height,
  renderMap,
  onRetry,
  retrying = false,
  pane,
  className,
}: OutlinePairProps) {
  const drawn = state !== undefined && !isFailed(state) && state !== null;
  const unbound = useRef<HTMLElement | null>(null);
  usePaneKeys(pane ?? unbound, [
    {
      key: 'T',
      run: () => onTopChange(other(top)),
      enabled: pane !== undefined && drawn,
      label: W.swap,
    },
  ]);
  const box = cn('relative w-full min-w-0', className);
  if (state === undefined) {
    return (
      <SkeletonBlock
        data-slot="pair-map-loading"
        aria-label={W.loading}
        className={box}
        style={{ height }}
      />
    );
  }
  if (isFailed(state)) {
    return (
      <div
        data-slot="pair-map-failed"
        className={cn(box, 'flex items-center px-gutter')}
        style={{ height }}
      >
        <RetryNote onRetry={onRetry} pending={retrying}>
          {W.failed}
        </RetryNote>
      </div>
    );
  }
  if (state === null) return null;
  return (
    <div data-slot="outline-pair" data-top={top} className={box} style={{ height }}>
      {renderMap(pairMapScene({ ...state, top }))}
      <div className="absolute top-(--space-3) right-(--space-3_5)">
        <ToggleGroup
          variant="well"
          aria-label={W.onTop}
          value={top}
          onValueChange={(v) => onTopChange(v as PairSide)}
          data-slot="pair-map-switch"
        >
          {/* The cap shows on the option it switches to; the chosen one keeps its room. */}
          <ToggleGroupItem value="a" hint="T">
            {W.aOnTop}
          </ToggleGroupItem>
          <ToggleGroupItem value="b" hint="T">
            {W.bOnTop}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}
