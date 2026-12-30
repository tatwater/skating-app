import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type MapRow, type OutlineLookup, silhouetteRings, type Units } from '@skating/core';
import { useRouter } from '@tanstack/react-router';
import { useQuery } from 'convex/react';
import { type MouseEvent as ReactMouseEvent, useMemo } from 'react';

import { Skeleton, SkeletonText } from '@/components/kit/skeleton';
import { useUnits } from '@/lib/units';
import { orderViewportLakes } from '@/lib/viewportLakes';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { isPlainLeftClick } from '../chrome';
import { LakeRow, type LakeRowModel } from './LakeRow';
import { LakeSidebar, SidebarBody } from './LakeSidebar';
import { inViewSubLine, inViewTrailing, lakesCountLine } from './lakeModel';
import { markWaterBodyOpenSource } from './openSource';

/**
 * Nothing chosen (board 1.1): the lakes in the map's view, in the sidebar. The rows are the ones
 * the map is already drawing (`viewportLakes` in the map store) — no second viewport read — and
 * `null` means the map hasn't answered yet, which is the loading frame.
 */
export interface InViewModel {
  /** `null` while the map is still reading. */
  rows: LakeRowModel[] | null;
  /** Named bodies past the list's cap — said, never silently dropped. */
  hiddenCount: number;
}

export function InViewListView({
  model,
  onOpen,
  onHover,
}: {
  model: InViewModel;
  onOpen: (row: LakeRowModel, event: ReactMouseEvent<HTMLAnchorElement>) => void;
  onHover?: (id: string | null) => void;
}) {
  const { rows, hiddenCount } = model;
  const loading = rows === null;
  return (
    <LakeSidebar
      label="Lakes in view"
      busy={loading}
      header={
        <div
          data-slot="in-view-head"
          className="flex flex-col gap-(--space-1_5) border-0 border-b border-solid border-line px-gutter pt-(--space-5_5) pb-(--space-4_5)"
        >
          <span className="text-kick font-medium tracking-kick text-fg3 uppercase">In view</span>
          {loading ? (
            <Skeleton className="mt-(--space-1) h-[1.625rem] w-32" />
          ) : (
            <h1 className="m-0 mt-(--space-1) text-disp-lg leading-none font-semibold tracking-disp text-fg uppercase">
              {lakesCountLine(rows.length + hiddenCount)}
            </h1>
          )}
          <p className="m-0 text-assist text-fg2">
            Pick one to read its reports, or explore to see more.
          </p>
        </div>
      }
      body={
        <SidebarBody className="pt-(--space-2_5)">
          {loading ? (
            <div aria-hidden="true" className="flex flex-col">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-center gap-(--space-3_5) border-0 border-b border-dotted border-line2 py-(--space-3_5) last:border-b-0"
                >
                  <Skeleton className="h-8 w-11" />
                  <SkeletonText className="flex-1 text-row" lines={2} />
                </div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <p className="m-0 text-row text-fg2 [text-wrap:pretty]">
              No listed lakes in view. Zoom out or pan to find one, or click unlisted water on the
              map to ask for it.
            </p>
          ) : (
            <nav aria-label="Lakes in view" className="ph-no-capture flex flex-col">
              {rows.map((row) => (
                <LakeRow
                  key={row.id}
                  row={row}
                  onOpen={(event) => onOpen(row, event)}
                  {...(onHover ? { onHover } : {})}
                />
              ))}
              {hiddenCount > 0 && (
                <p className="m-0 pt-(--space-3) text-assist text-fg3">
                  {hiddenCount.toLocaleString('en-US')} more in view — zoom in to list them.
                </p>
              )}
            </nav>
          )}
        </SidebarBody>
      }
    />
  );
}

/** Outlines are simplified once per outline, not on every render of the list. */
const silhouetteCache = new WeakMap<object, LakeRowModel['silhouette']>();

/**
 * A row's silhouette, from the outline the map holds: the **coarse** one (B01-3x) — a 44 px drawing
 * needs nothing finer — or, where the map is zoomed in far enough to hold only the full outline
 * (z11 up), that one rather than none: the same shore at more detail, never another shape.
 * `null` until either is held: the row keeps its silhouette's slot, empty, so nothing shifts when the
 * shape lands. Keyed by the row's stamp, so an edited shoreline never draws as the old one.
 */
export function rowSilhouette(
  row: Pick<MapRow, 'id' | 'stamp'>,
  outlineOf: OutlineLookup,
): LakeRowModel['silhouette'] {
  const outline = outlineOf(row.id, row.stamp, 'coarse') ?? outlineOf(row.id, row.stamp, 'full');
  if (!outline) return null;
  const hit = silhouetteCache.get(outline);
  if (hit !== undefined) return hit;
  const drawn = silhouetteRings(outline);
  const value = drawn.rings.length > 0 ? drawn : null;
  silhouetteCache.set(outline, value);
  return value;
}

/** The rows, in the list's order, from the map's rows, the favorites, the recent cards and the outlines. */
export function buildInViewModel(
  rows: readonly MapRow[] | null,
  favoriteIds: ReadonlySet<string>,
  /** `undefined` until the read answers: the rows then say nothing about reports. */
  cards: readonly { waterBodyId: string; skateEndTime: number }[] | undefined,
  now: number,
  outlineOf: OutlineLookup,
  units: Units = 'us',
): InViewModel {
  if (rows === null) return { rows: null, hiddenCount: 0 };
  const ordered = orderViewportLakes(rows, favoriteIds);
  return {
    rows: ordered.rows.map((row): LakeRowModel => {
      const inactive = row.standing !== 'active';
      return {
        id: row.id,
        name: row.name,
        sub: inViewSubLine(row, units),
        href: `/water/${row.id}`,
        favorite: row.isFavorite,
        inactive,
        trailing: inViewTrailing(
          cards?.filter((c) => c.waterBodyId === row.id).map((c) => c.skateEndTime),
          { now, inactive },
        ),
        silhouette: rowSilhouette(row, outlineOf),
      };
    }),
    hiddenCount: ordered.hiddenCount,
  };
}

/** The In view list, connected: the map store's rows, the favorites, the recent cards. */
export function InViewList() {
  const router = useRouter();
  const bodies = useSkaterMapStore((s) => s.viewportLakes);
  const outlineOf = useSkaterMapStore((s) => s.viewportOutlineOf);
  const setHovered = useSkaterMapStore((s) => s.setHoveredBodyId);
  // The same subscription the map holds for its stars (its favorites' map rows), so the client
  // shares it.
  const favorites = useQuery(api.waterBodyFavorites.mapRowsForUser, {});
  const favoriteKey = (favorites ?? []).map((f) => f.id).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content, not identity.
  const favoriteIds = useMemo(
    () => new Set<string>((favorites ?? []).map((f) => f.id)),
    [favoriteKey],
  );
  const ids = useMemo(
    () => (bodies === null ? [] : orderViewportLakes(bodies, favoriteIds).rows.map((r) => r.id)),
    [bodies, favoriteIds],
  );
  const units = useUnits();
  const cards = useQuery(
    api.reports.recentCardsForBodies,
    useSignedInArgs(ids.length > 0 ? { waterBodyIds: ids as Id<'waterBodies'>[] } : 'skip'),
  );
  const model = useMemo(
    // Unknown is never "none" (B07-2): no "No recent reports" until the read answers.
    () => buildInViewModel(bodies, favoriteIds, cards, Date.now(), outlineOf, units),
    [bodies, favoriteIds, cards, outlineOf, units],
  );
  return (
    <InViewListView
      model={model}
      onHover={setHovered}
      onOpen={(row, event) => {
        if (!isPlainLeftClick(event)) return;
        event.preventDefault();
        markWaterBodyOpenSource('list', row.href);
        setHovered(null);
        router.history.push(row.href);
      }}
    />
  );
}
