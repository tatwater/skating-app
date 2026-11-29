import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ReactNode, RefObject } from 'react';

import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { useTheme } from '@/components/theme-provider';

import type { BodyDoc } from '../../bodies/bodiesReads';
import { InboxMap } from '../../inbox/map/InboxMap';
import type { EmbedBody, InboxMapView } from '../../inbox/map/inboxMapScene';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { embedBodyOf, HEAD_MAP_MAX_ZOOM } from './CorpusHeadMap';
import { OutlinePair, type OutlinePairState } from './OutlinePair';
import { bayMapScene, type PairSide } from './pairMapScene';
import { PAIR_MAP_WORDS as W } from './pairMapWords';

/**
 * **B01-7b's head maps, bound to the reads** — a Duplicates pair's two outlines (`OutlinePair`) and
 * an orphan bay with the bodies that could hold it, each over the summer aerial (D312, as Class
 * conflicts' band: the map's own light-on-dark inks while it is on).
 *
 * **What they read.** As the head map does: the item carries no geometry, so each body's stored
 * record (`waterBodies.get`, the read every Body tab makes) — both bodies of a pair; the bay and at
 * most three holders. A holder that fails or is gone is simply not drawn; the pair's either side,
 * or the bay, failing says so with *Try again*. A one-purpose bounded read of the outlines is a
 * server ask (a holder can be Lake Champlain), as it is for 7a's head map.
 */

/** `waterBodies.get`'s answer, as the stored record it holds (gone or unlisted: none). */
type GetAnswer = { available: false } | { available: true; body: BodyDoc } | null;
const docOf = (answer: GetAnswer): BodyDoc | null => (answer?.available ? answer.body : null);

/** A read's answer as an embed body: loading, failed, or the body (`null`: nothing drawable). */
function embedOf(answer: Loadable<GetAnswer>): Loadable<EmbedBody | null> {
  if (answer === undefined || isFailed(answer)) return answer;
  const doc = docOf(answer);
  return doc === null ? null : embedBodyOf(doc);
}

/** The pair's state from its two reads: either side loading or failing decides it. */
export function pairMapState(
  a: Loadable<GetAnswer>,
  b: Loadable<GetAnswer>,
  labels?: { a: string; b: string },
  caption?: string,
): OutlinePairState {
  const ea = embedOf(a);
  const eb = embedOf(b);
  if (isFailed(ea)) return ea;
  if (isFailed(eb)) return eb;
  if (ea === undefined || eb === undefined) return undefined;
  if (ea === null || eb === null) return null;
  return {
    a: ea,
    b: eb,
    ...(labels !== undefined ? { labels } : {}),
    ...(caption !== undefined ? { caption } : {}),
  };
}

export function CorpusPairMap({
  aId,
  bId,
  top,
  onTopChange,
  height,
  labels,
  caption,
  pane,
}: {
  aId: Id<'waterBodies'>;
  bId: Id<'waterBodies'>;
  top: PairSide;
  onTopChange: (top: PairSide) => void;
  height: number;
  labels: { a: string; b: string };
  caption?: string;
  pane?: RefObject<HTMLElement | null>;
}): ReactNode {
  const { reads, retry, pending } = useConsoleReadSet({
    a: read(api.waterBodies.get, { waterBodyId: aId }),
    b: read(api.waterBodies.get, { waterBodyId: bId }),
  });
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const mode = resolvedTheme === 'light' ? 'light' : 'dark';
  return (
    <OutlinePair
      state={pairMapState(reads.a, reads.b, labels, caption)}
      top={top}
      onTopChange={onTopChange}
      height={height}
      onRetry={retry}
      retrying={pending}
      {...(pane !== undefined ? { pane } : {})}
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

/** At most this many holders are drawn (the item names at most three). */
const MAX_HOLDERS = 3;

export type BayMapLabels = { bay: string; picked?: string };

/** The bay's map state from its reads: the bay decides it; each holder only adds. */
export function bayMapView(
  bay: Loadable<GetAnswer>,
  holders: readonly Loadable<GetAnswer>[],
  picked: string | null,
  labels?: BayMapLabels,
): Loadable<InboxMapView | null> {
  const own = embedOf(bay);
  if (own === undefined || isFailed(own) || own === null) return own;
  const drawn = holders.flatMap((h) => {
    const e = embedOf(h);
    return e === undefined || isFailed(e) || e === null ? [] : [e];
  });
  return bayMapScene({
    bay: own,
    holders: drawn,
    picked,
    ...(labels !== undefined ? { labels } : {}),
  });
}

export function CorpusBayMap({
  bayId,
  holderIds,
  picked,
  height,
  labels,
}: {
  bayId: Id<'waterBodies'>;
  holderIds: readonly Id<'waterBodies'>[];
  /** The holder picked (the bar's parent), drawn as the shore. */
  picked: string | null;
  height: number;
  labels: BayMapLabels;
}): ReactNode {
  const near = holderIds.slice(0, MAX_HOLDERS);
  const { reads, retry, pending } = useConsoleReadSet({
    bay: read(api.waterBodies.get, { waterBodyId: bayId }),
    h0: near[0] ? read(api.waterBodies.get, { waterBodyId: near[0] }) : null,
    h1: near[1] ? read(api.waterBodies.get, { waterBodyId: near[1] }) : null,
    h2: near[2] ? read(api.waterBodies.get, { waterBodyId: near[2] }) : null,
  });
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const mode = resolvedTheme === 'light' ? 'light' : 'dark';
  const view = bayMapView(
    reads.bay,
    [reads.h0, reads.h1, reads.h2].slice(0, near.length),
    picked,
    labels,
  );
  return (
    <BayMapView
      view={view}
      height={height}
      onRetry={retry}
      retrying={pending}
      renderMap={(v) => (
        <InboxMap
          view={v}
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

/** The bay's map from a built view: loading, failed, nothing to draw, or the embed (a band). */
export function BayMapView({
  view,
  height,
  onRetry,
  retrying = false,
  renderMap,
}: {
  view: Loadable<InboxMapView | null>;
  height: number;
  onRetry?: () => void;
  retrying?: boolean;
  renderMap: (view: InboxMapView) => ReactNode;
}): ReactNode {
  const size = { height };
  if (view === undefined) {
    return (
      <SkeletonBlock
        data-slot="bay-map-loading"
        aria-label={W.loading}
        className="w-full min-w-0"
        style={size}
      />
    );
  }
  if (isFailed(view)) {
    return (
      <div
        data-slot="bay-map-failed"
        className="flex w-full min-w-0 items-center px-gutter"
        style={size}
      >
        <RetryNote onRetry={onRetry} pending={retrying}>
          {W.failed}
        </RetryNote>
      </div>
    );
  }
  if (view === null) return null;
  return (
    <div data-slot="bay-map" className="w-full min-w-0" style={size}>
      {renderMap(view)}
    </div>
  );
}
