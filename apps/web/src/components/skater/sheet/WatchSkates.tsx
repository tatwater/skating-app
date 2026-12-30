import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faRoute } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type PostSheet, silhouetteRings, type WatchMakerId } from '@skating/core';
import { useConvex, useConvexAuth, useQuery } from 'convex/react';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/kit/popover';
import { toast } from '@/components/kit/toast';
import { isGpxExpected } from '@/lib/gpxRuns';
import { useLastAnswer } from '@/lib/lastAnswer';
import {
  disarmDraft,
  getSheet,
  getSheetOwner,
  isWanted,
  updateDraft,
  useSheet,
} from '@/lib/sheetStore';
import { useSheetTracks } from '@/lib/sheetTracks';
import { useWatchConnection } from '@/lib/watchConnection';
import { SKATE_DOOR_WORDS, WATCH_CARD_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { useWatchRow } from '../settings/useWatchRow';
import { sayTracksMoved } from './movedAside';
import { hearOfSkates, isOnPost, learnSkatesOn } from './sameSkate';
import { useSheetContainer, type WatchSkatesSlotProps } from './sheetSlots';
import { markSkateSheetOpened } from './skateSheetOpened';
import {
  ALREADY_WORDS,
  ownReportWords,
  postFullWords,
  reportForTrack,
  type TrackElsewhere,
} from './trackReport';
import { WatchConnect, WatchMakerName, WatchSoon } from './WatchConnect';
import { SkateShape, type WatchSkateListing, WatchSkatesList } from './WatchSkatesList';
import { readSkate, skateRefusal, skateWindow, withWatchSkate } from './watchSkateDoor';

/**
 * The `watchSkates` slot: a connected watch's skates, offered to a Report. As a `card`, *From your
 * devices* on *Quick start*; as a `link`, beside *Add your GPS track* once the Report has its lake.
 */
export function WatchSkates({ variant = 'card', ...props }: WatchSkatesSlotProps) {
  return variant === 'link' ? <WatchSkatesLink {...props} /> : <WatchSkatesCard {...props} />;
}

const SKATE_LATE = "That skate came in too late to go on its report. It's still waiting for one.";
/** The draft waits under an edit, and the browser wouldn't write the change to it. */
const SKATE_UNSAVED =
  "This browser couldn't save that skate to your draft. Go back to the draft and start it again.";

type Offer = Omit<WatchSkatesSlotProps, 'variant'>;

/**
 * The skates a connected watch sent, and *Start* on one.
 *
 * Only skates that can still start a report are offered: the list also carries the ones already
 * posted, which an edited report reads its device from (`useSkateCredit`).
 *
 * *Start* reads the skate whole (`deliveries.skateForSheet`, as the skate door does): one that can't
 * start a report any more says why in a toast; one that can lands on this Report, its lake, times
 * and track, or on one of its own when it doesn't fit there (`reportForTrack`, every track's rule).
 */
function useWatchSkates(
  { reportId, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone }: Offer,
  connected: boolean,
) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const listed = useLastAnswer(
    useQuery(api.deliveries.myWatchSkates, connected && isAuthenticated ? {} : 'skip'),
  );
  const skates = useMemo(() => listed?.filter((s) => s.state === 'postable'), [listed]);
  const [busyId, setBusyId] = useState<string | null>(null);
  // One skate, one Report: a skate already on this Post, from its file or another watch as well,
  // isn't offered again. The tracks' times are what a restored draft knows its files' skates by.
  const post = useSheet();
  const tracks = useSheetTracks();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `isOnPost` reads the tracks itself; one coming back asks it again.
  const inThisPost = useMemo(
    () =>
      new Set(
        post === null
          ? []
          : skates?.filter((s) => isOnPost(post, s, listed)).map((s) => s.activityId),
      ),
    [post, skates, listed, tracks],
  );

  /** `true` once a Report has the skate: this one, or its own. */
  const start = async (listing: WatchSkateListing): Promise<boolean> => {
    setBusyId(listing.activityId);
    const owner = getSheetOwner();
    const draftId = getSheet()?.draftId;
    try {
      const [skate] = await Promise.all([
        readSkate(convex, listing.activityId),
        learnSkatesOn(convex, post),
      ]);
      // Thrown away meanwhile, or signed out: there's nobody to say anything to.
      if (draftId === undefined || !isWanted(draftId, owner)) return false;
      if (skate.state === 'failed') {
        void disarmDraft(draftId);
        toast({ title: SKATE_DOOR_WORDS.failed, tone: 'bad' });
        return false;
      }
      if (skate.state !== 'postable') {
        toast({ title: skateRefusal(skate).words, tone: 'warn' });
        return false;
      }
      const lake =
        skate.waterBodyId !== undefined && listing.waterBodyName !== null
          ? { waterBodyId: skate.waterBodyId, name: listing.waterBodyName }
          : null;
      const plan = skateWindow(skate);
      const said: Parameters<typeof toast>[0][] = [];
      hearOfSkates([listing]);
      let landed = false;
      let elsewhere: TrackElsewhere | null = null;
      // Whatever is on screen by now, as a file's track lands.
      const took = await updateDraft(draftId, (p) => {
        const on = reportForTrack(
          p,
          reportId,
          { activityId: skate.activityId, plan, lake },
          {
            timeZone,
            now: Date.now(),
            mint: () => crypto.randomUUID(),
            expected: isGpxExpected,
            onPost: (held) => isOnPost(held, listing, listed),
          },
        );
        if (on === 'full') said.push({ title: postFullWords('this skate'), tone: 'bad' });
        if (on === 'already') said.push({ title: ALREADY_WORDS, tone: 'warn' });
        if (typeof on === 'string') return p;
        landed = true;
        const seed = (to: PostSheet, id: string) =>
          withWatchSkate(to, id, skate, listing.waterBodyName);
        const next = seed(on.post, on.reportId);
        const after = next.reports.find((r) => r.id === on.reportId);
        if (on.misfit !== null)
          elsewhere = {
            misfit: on.misfit,
            plan,
            lake,
            ...(after !== undefined
              ? {
                  aside: {
                    activityId: skate.activityId,
                    plan,
                    lake,
                    went: { before: on.before, after },
                    seed,
                  },
                }
              : {}),
          };
        return next;
      });
      if (took !== 'changed') landed = false;
      if (!isWanted(draftId, owner)) return false;
      if (took === 'unsaved') {
        void disarmDraft(draftId);
        said.splice(0, said.length, { title: SKATE_UNSAVED, tone: 'bad' });
      }
      // The Report was taken off, or the Post has gone: nowhere to put it, and nothing said why.
      if (!landed && said.length === 0) said.push({ title: SKATE_LATE, tone: 'bad' });
      // Assigned in the update, which TypeScript can't see.
      const moved = elsewhere as TrackElsewhere | null;
      if (landed && moved !== null) {
        said.push({ title: ownReportWords(moved, timeZone) });
        sayTracksMoved(draftId, reportId, [moved], timeZone);
      }
      for (const what of said) toast(what);
      // Stamped only once a Report holds it: a draft that took no change opened nothing.
      if (landed) markSkateSheetOpened(convex, skate.activityId);
      return landed;
    } finally {
      setBusyId(null);
    }
  };

  return { skates, busyId, inThisPost, start };
}

/**
 * *From your devices*, following Settings' row for the same maker:
 *
 * - **Connected**: the skates their watch sent. A connection outlives a withdrawn invitation, so it's
 *   the connection that decides, never the invitation.
 * - **Not connected, and a connect would go through**: the prompt, opening Settings' own explainer and
 *   leaving for the same sign-in.
 * - **Anyone else** (not invited, refused, or this deployment can't start a connect yet): *coming
 *   soon*, as Settings' row says it.
 * - **Not known yet**: nothing in the card but the GPX import, so neither of the other two flashes at
 *   someone who is connected. A connection that drops later changes nothing: the last answer stands.
 */
function WatchSkatesCard(offer: Offer) {
  // `leaving` is the profile's half of what Settings asks; here the server's refusal covers it, since
  // an account on its way out is refused and so never `ready`.
  const { view, row, loading } = useWatchRow('garmin', false);
  const container = useSheetContainer();
  const connected = view.kind === 'connected';
  const { skates, busyId, inThisPost, start } = useWatchSkates(offer, connected);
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

/**
 * *Add from Garmin Connect™*, opening the card's own list. Only for someone connected with a skate
 * there to add: anyone else, and anyone not known yet, sees nothing. Connecting, and *coming soon*,
 * are *Quick start*'s and Settings'.
 */
function WatchSkatesLink(offer: Offer) {
  const connected = useWatchConnection('garmin').view.kind === 'connected';
  const container = useSheetContainer();
  const { skates, busyId, inThisPost, start } = useWatchSkates(offer, connected);
  if (!connected || skates === undefined) return null;
  if (skates.every((s) => inThisPost.has(s.activityId))) return null;
  return (
    <WatchSkatesLinkView
      provider="garmin"
      container={container}
      list={(close) => (
        <WatchSkatesList
          skates={skates}
          now={Date.now()}
          busyId={busyId}
          onStart={(skate) => void start(skate).then((landed) => landed && close())}
          shapeOf={(skate) => <WiredShape skate={skate} />}
          inThisPost={inThisPost}
        />
      )}
    />
  );
}

/** The link and the list it opens, Convex-free. */
export function WatchSkatesLinkView({
  provider,
  container,
  list,
}: {
  provider: WatchMakerId;
  /** The sheet, for the list to open over. */
  container: HTMLElement | null;
  list: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { appName } = WATCH_SCREEN_COPY[provider];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="xs" data-attr="watch-add-track" />}>
        <FontAwesomeIcon icon={faRoute} />
        <span>
          {`${WATCH_CARD_WORDS.addFrom} `}
          {/* The maker's name keeps its own case under the kit's caps. */}
          <span className="tracking-normal normal-case">{appName}</span>
        </span>
      </PopoverTrigger>
      <PopoverContent
        aria-label={appName}
        side="top"
        align="end"
        className="w-[26rem] max-h-[min(var(--available-height),26rem)]"
        {...(container !== null ? { container } : {})}
      >
        <div className="shrink-0 px-(--space-3_5) py-(--space-3)">
          <WatchMakerName provider={provider} />
        </div>
        {list(() => setOpen(false))}
      </PopoverContent>
    </Popover>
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
