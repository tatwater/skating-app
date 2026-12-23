import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { silhouetteRings } from '@skating/core';
import { useConvex, useQuery } from 'convex/react';
import { useMemo, useState } from 'react';
import { toast } from '@/components/kit/toast';
import { getSheet, updateSheet, useSheet } from '@/lib/sheetStore';
import { useWatchConnection } from '@/lib/watchConnection';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { trackRefusal } from './GpxImport';
import type { WatchSkatesSlotProps } from './sheetSlots';
import { markSkateSheetOpened } from './skateSheetOpened';
import { SkateShape, type WatchSkateListing, WatchSkatesCard } from './WatchSkatesCard';
import { readSkate, skateRefusal, skateWindow, withWatchSkate } from './watchSkateDoor';

/**
 * The `watchSkates` slot: *From your devices* for someone whose watch is connected, the GPX card for
 * anyone else. A connection outlives a withdrawn invitation, so it's the connection that decides,
 * never the invitation. Only skates that can still start a report are offered: the list also carries
 * the ones already posted, which an edited report reads its device from (`useSkateCredit`).
 *
 * *Start* reads the skate whole (`deliveries.skateForSheet`, as the skate door does): one that can't
 * start a report any more says why in a toast; one that can lands on this Report, its lake, times
 * and track, unless the Report's own lake or day disagrees (`trackRefusal`, the GPX import's rule).
 */
export function WatchSkates({ reportId, gpxCard, gpxFoot, page }: WatchSkatesSlotProps) {
  const convex = useConvex();
  const { view } = useWatchConnection('garmin');
  const connected = view.kind === 'connected';
  const listed = useQuery(api.deliveries.myWatchSkates, connected ? {} : 'skip');
  const skates = useMemo(() => listed?.filter((s) => s.state === 'postable'), [listed]);
  const [busyId, setBusyId] = useState<string | null>(null);
  // One skate, one Report: a skate already on another lake of this Post isn't offered again.
  const post = useSheet();
  const inThisPost = useMemo(
    () =>
      new Set(
        (post?.reports ?? []).flatMap((r) =>
          r.id !== reportId && r.activityId !== undefined ? [r.activityId] : [],
        ),
      ),
    [post, reportId],
  );
  if (!connected) return page(gpxCard, false);

  const start = async (listing: WatchSkateListing) => {
    setBusyId(listing.activityId);
    try {
      const skate = await readSkate(convex, listing.activityId);
      if (skate.state === 'failed') {
        toast({ title: SKATE_DOOR_WORDS.failed, tone: 'bad' });
        return;
      }
      if (skate.state !== 'postable') {
        toast({ title: skateRefusal(skate).words, tone: 'warn' });
        return;
      }
      const report = getSheet()?.reports.find((r) => r.id === reportId);
      if (report === undefined) return;
      const lake =
        skate.waterBodyId !== undefined && listing.waterBodyName !== null
          ? { waterBodyId: skate.waterBodyId, name: listing.waterBodyName }
          : null;
      const refused = trackRefusal(
        report,
        skateWindow(skate),
        lake,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      );
      if (refused !== null) {
        toast({ title: refused, tone: 'warn' });
        return;
      }
      updateSheet((p) => withWatchSkate(p, reportId, skate, listing.waterBodyName));
      // Stamped only once the Report holds it: a sheet that took no change (a Post on its way out
      // refuses every edit) opened nothing.
      const held = getSheet()?.reports.find((r) => r.id === reportId)?.activityId;
      if (held === skate.activityId) markSkateSheetOpened(convex, skate.activityId);
    } finally {
      setBusyId(null);
    }
  };

  return page(
    <WatchSkatesCard
      skates={skates}
      now={Date.now()}
      busyId={busyId}
      onStart={(skate) => void start(skate)}
      shapeOf={(skate) => <WiredShape skate={skate} />}
      foot={gpxFoot}
      inThisPost={inThisPost}
    />,
    true,
  );
}

/** The row's little map, from the lake's outline (the same read the sheet makes once it's picked). */
function WiredShape({ skate }: { skate: WatchSkateListing }) {
  const body = useQuery(
    api.waterBodies.get,
    skate.waterBodyId !== undefined
      ? { waterBodyId: skate.waterBodyId as Id<'waterBodies'> }
      : 'skip',
  );
  const polygon = body?.available ? body.body.polygon : undefined;
  const outline = useMemo(() => {
    if (polygon === undefined) return null;
    const drawn = silhouetteRings(polygon as Parameters<typeof silhouetteRings>[0]);
    return drawn.rings.length > 0 ? drawn : null;
  }, [polygon]);
  return <SkateShape outline={outline} path={skate.path} />;
}
