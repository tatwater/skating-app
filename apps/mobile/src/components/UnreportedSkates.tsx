import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formatSkateTime } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { doorHref } from '../lib/sheetDoors';
import { offersExpireAt, skatesToReport } from '../lib/watchSkates';
import { AccidentRow } from './AccidentRow';
import { Section } from './detailUi';
import { NewWaterPrompt } from './NewWaterPrompt';
import { useToast } from './Toast';

/**
 * Skates you recorded and never turned into a report (A06f) — the other half of the recorder's loop.
 *
 * ## Why this exists
 *
 * The prompt on stop has always been **component state on a map control**: it lives on a card that
 * unmounts the moment you navigate, it is never persisted, and it never touched the server — so
 * `promptState` never left `pending` for any activity ever recorded, and `listMine` and
 * `setPromptState` sat with zero callers since Phase 08. Background the app during a skate, or tap
 * "Not now" and change your mind, and the recording was unreachable from anywhere in the product.
 * The path was on disk and on the server; nothing offered it to you again.
 *
 * ## Why it is server-backed, unlike `TrackHistory` above it
 *
 * `TrackHistory` is the device's offline queue: what *this phone* recorded and whether Strava took
 * it. This is the account's, so it shows a skate recorded on a phone you no longer carry — and it is
 * the only one of the two that knows whether a report was ever written, because `linkedReportId` is
 * the server's fact. The two answer different questions and are deliberately not merged.
 *
 * ## Dismissing never deletes
 *
 * `dismissed` takes a skate off this list and touches nothing else: the activity, its path and its
 * aggregate-track contribution all stay. It is a statement about this prompt, not about the skate —
 * which is why the copy says "not reporting this one" rather than anything about removal.
 *
 * ## Skates a watch delivered (B09 §11)
 *
 * Listed with the device that recorded them (*Garmin fēnix 8*), from the server's own list of the
 * person's watch skates. One is offered while it can still be posted, and dismissing it only
 * quiets it: it stays, below every skate that wasn't dismissed, until it can't be posted. Its
 * *Report this skate* opens the sheet from the skate itself, with its track's times for placing
 * photos. Nothing here deletes one.
 */
export function UnreportedSkates() {
  const activities = useQuery(api.gpsActivities.listMine, { limit: 20 });
  const watchSkates = useQuery(api.deliveries.myWatchSkates, {});
  const setPromptState = useMutation(api.gpsActivities.setPromptState);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  /** The row whose "add it from your track" prompt is open (A07b PR 2 / D108). */
  const [adding, setAdding] = useState<string | null>(null);
  // The server's lists stand still while nothing changes, so the list redraws itself when its first
  // skate passes the seven days, and as the app comes back, rather than offer a refusal.
  const [, redraw] = useState(0);
  const expiresAt =
    activities !== undefined && watchSkates !== undefined
      ? offersExpireAt(skatesToReport(activities, watchSkates, Date.now()))
      : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') redraw((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  /** Wave a skate off. A watch skate is only quieted: it stays, at the bottom, while it can be posted. */
  const dismiss = async (activityId: string) => {
    setBusy(activityId);
    try {
      await setPromptState({
        activityId: activityId as Id<'gpsActivities'>,
        promptState: 'dismissed',
      });
    } catch (error) {
      // A refusal reaches a toast, in the server's words (D268).
      toast(
        error instanceof ConvexError && typeof error.data === 'string'
          ? error.data
          : 'Couldn’t do that just now. Try again in a moment.',
      );
    } finally {
      setBusy(null);
    }
  };

  // A skate is unreported when nothing links it to a report and the owner hasn't waved it off.
  // `linkedReportId` leads because it is the fact — `promptState` can lag a conversion that happened
  // on another device, and a row offering to report an already-reported skate is the worse error.
  // And inside the freshness window (D199, A10 §9.4): a skate older than a week can no longer be
  // reported, so offering it would be offering a refusal. The track stays; only the prompt goes.
  // A watch skate is in both lists; it waits for the watch list, so it is never offered twice.
  if (activities === undefined || watchSkates === undefined) return null;
  const entries = skatesToReport(activities, watchSkates, Date.now());

  if (entries.length === 0) return null;

  return (
    <Section label="Skates you haven't reported">
      <YStack gap="2">
        {entries.map((entry) => {
          if (entry.kind === 'watch') {
            const skate = entry.skate;
            const open = (accident: boolean) => {
              // A dismissed skate stays dismissed until it's posted: opening it to look
              // isn't taking the invitation back.
              if (!skate.dismissed) {
                void setPromptState({
                  activityId: skate.activityId as Id<'gpsActivities'>,
                  promptState: 'prompted',
                }).catch(() => {});
              }
              router.navigate(
                doorHref({ skate: skate.activityId, ...(accident ? { accident: '1' } : {}) }),
              );
            };
            return (
              <YStack key={skate.activityId} gap="1-5">
                <Text color="foreground">
                  {skate.waterBodyName ?? 'A lake'} · {formatSkateTime(skate.startTime)}
                </Text>
                {/* The device, in the maker's own spelling: never uppercased by a style. */}
                <Text color="foregroundMuted" fontSize={12}>
                  {skate.credit}
                </Text>
                <XStack gap="2" flexWrap="wrap">
                  <Button
                    size="sm"
                    disabled={busy === skate.activityId}
                    onPress={() => open(false)}
                  >
                    Report this skate
                  </Button>
                  {skate.dismissed ? null : (
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={busy === skate.activityId}
                      onPress={() => void dismiss(skate.activityId)}
                    >
                      Not reporting this one
                    </Button>
                  )}
                </XStack>
                <AccidentRow onAdd={() => open(true)} />
              </YStack>
            );
          }
          const row = entry.skate;
          const open = (accident: boolean) => {
            // Mark `prompted` as we hand off — the transition the stop-card could never make,
            // because at stop time the track usually hasn't flushed and has no server id yet.
            void setPromptState({
              activityId: row.activityId as Id<'gpsActivities'>,
              promptState: 'prompted',
            }).catch(() => {});
            router.navigate(
              doorHref({
                body: row.waterBodyId as string,
                ...(row.waterBodyName ? { name: row.waterBodyName } : {}),
                activity: row.activityId,
                ...(accident ? { accident: '1' } : {}),
              }),
            );
          };
          return (
            <YStack key={row.activityId} gap="1-5">
              <Text color="foreground">
                {row.waterBodyName ?? 'An unmatched lake'} · {formatSkateTime(row.startTime)}
              </Text>
              <XStack gap="2" flexWrap="wrap">
                <Button
                  size="sm"
                  disabled={busy === row.activityId || !row.waterBodyId}
                  onPress={() => open(false)}
                >
                  Report this skate
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={busy === row.activityId}
                  onPress={() => void dismiss(row.activityId)}
                >
                  Not reporting this one
                </Button>
              </XStack>
              {row.waterBodyId ? (
                <AccidentRow onAdd={() => open(true)} />
              ) : adding === row.activityId ? (
                // The D14 / D108 case: a skate on water the corpus doesn't have. This is the surface
                // the plan said to wire rather than write — the prompt takes exactly this server
                // activity id, offers the ranked matches first (a dormant or removed lake included),
                // and only then a track-derived body.
                <NewWaterPrompt
                  activityId={row.activityId}
                  onResolved={(waterBodyId) => {
                    setAdding(null);
                    router.navigate(doorHref({ body: waterBodyId, activity: row.activityId }));
                  }}
                  onDismiss={() => setAdding(null)}
                />
              ) : (
                <YStack gap="2">
                  <Paragraph color="foregroundMuted" fontSize={12}>
                    We couldn't match this to a lake we know.
                  </Paragraph>
                  <Button size="sm" variant="outlined" onPress={() => setAdding(row.activityId)}>
                    Add it from your track
                  </Button>
                </YStack>
              )}
            </YStack>
          );
        })}
      </YStack>
    </Section>
  );
}
