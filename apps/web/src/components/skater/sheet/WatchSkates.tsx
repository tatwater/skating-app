import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { silhouetteRings } from '@skating/core';
import { useConvex, useConvexAuth, useQuery } from 'convex/react';
import { useMemo, useState } from 'react';
import { toast } from '@/components/kit/toast';
import { isGpxExpected } from '@/lib/gpxRuns';
import { useLastAnswer } from '@/lib/lastAnswer';
import { getSheet, updateSheet, useSheet } from '@/lib/sheetStore';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { useWatchRow } from '../settings/useWatchRow';
import { useSheetContainer, type WatchSkatesSlotProps } from './sheetSlots';
import { markSkateSheetOpened } from './skateSheetOpened';
import { ownReportWords, postFullWords, reportForTrack } from './trackReport';
import { WatchConnect, WatchSoon } from './WatchConnect';
import { SkateShape, type WatchSkateListing, WatchSkatesList } from './WatchSkatesList';
import { readSkate, skateRefusal, skateWindow, withWatchSkate } from './watchSkateDoor';

/**
 * The `watchSkates` slot, *From your devices*, following Settings' row for the same maker:
 *
 * - **Connected**: the skates their watch sent. A connection outlives a withdrawn invitation, so it's
 *   the connection that decides, never the invitation.
 * - **Not connected, and a connect would go through**: the prompt, opening Settings' own explainer and
 *   leaving for the same sign-in.
 * - **Anyone else** (not invited, refused, or this deployment can't start a connect yet): *coming
 *   soon*, as Settings' row says it.
 * - **Not known yet**: nothing in the card but the GPX import, so neither of the other two flashes at
 *   someone who is connected. A connection that drops later changes nothing: the last answer stands.
 *
 * Only skates that can still start a report are offered: the list also carries the ones already
 * posted, which an edited report reads its device from (`useSkateCredit`).
 *
 * *Start* reads the skate whole (`deliveries.skateForSheet`, as the skate door does): one that can't
 * start a report any more says why in a toast; one that can lands on this Report, its lake, times
 * and track, or on one of its own when it doesn't fit there (`reportForTrack`, every track's rule).
 */
export function WatchSkates({ reportId }: WatchSkatesSlotProps) {
  const convex = useConvex();
  // `leaving` is the profile's half of what Settings asks; here the server's refusal covers it, since
  // an account on its way out is refused and so never `ready`.
  const { view, row, loading } = useWatchRow('garmin', false);
  const container = useSheetContainer();
  const connected = view.kind === 'connected';
  const { isAuthenticated } = useConvexAuth();
  const listed = useLastAnswer(
    useQuery(api.deliveries.myWatchSkates, connected && isAuthenticated ? {} : 'skip'),
  );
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
  if (!connected && !loading) {
    return view.kind === 'ready' && view.available ? (
      <WatchConnect
        provider="garmin"
        busy={row.connecting}
        onContinue={row.onContinue}
        onCancel={row.onCancel}
        container={container}
      />
    ) : (
      <WatchSoon provider="garmin" />
    );
  }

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
      const lake =
        skate.waterBodyId !== undefined && listing.waterBodyName !== null
          ? { waterBodyId: skate.waterBodyId, name: listing.waterBodyName }
          : null;
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const plan = skateWindow(skate);
      const said: Parameters<typeof toast>[0][] = [];
      updateSheet((p) => {
        const on = reportForTrack(
          p,
          reportId,
          { activityId: skate.activityId, plan, lake },
          {
            timeZone,
            now: Date.now(),
            mint: () => crypto.randomUUID(),
            expected: isGpxExpected,
          },
        );
        if (typeof on === 'string') {
          if (on === 'full') said.push({ title: postFullWords('this skate'), tone: 'bad' });
          return p;
        }
        if (on.misfit !== null)
          said.push({ title: ownReportWords({ misfit: on.misfit, plan, lake }, timeZone) });
        return withWatchSkate(on.post, on.reportId, skate, listing.waterBodyName);
      });
      for (const what of said) toast(what);
      // Stamped only once a Report holds it: a sheet that took no change (a Post on its way out
      // refuses every edit) opened nothing.
      if (getSheet()?.reports.some((r) => r.activityId === skate.activityId))
        markSkateSheetOpened(convex, skate.activityId);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <WatchSkatesList
      skates={skates}
      now={Date.now()}
      busyId={busyId}
      onStart={(skate) => void start(skate)}
      shapeOf={(skate) => <WiredShape skate={skate} />}
      inThisPost={inThisPost}
    />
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
