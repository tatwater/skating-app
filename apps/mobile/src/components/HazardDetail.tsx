import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ALSO_A_KNOWN_FEATURE,
  CONFIRMATION_OFFLINE_WORDS,
  CONFIRMATION_RETRYING_WORDS,
  classifyFlushError,
  consensusSummary,
  createQueuedConfirmation,
  crossingOffMapBadge,
  crossingOffMapNote,
  disputedNote,
  evidenceClause,
  FOOTPRINT_IS_APPROXIMATE,
  flushErrorMessage,
  formatSeason,
  freshnessLabel,
  type HazardVerdict,
  hazardTypeLabel,
  hazardWordsNow,
  healingBadge,
  healingNote,
  isLeaving,
  isPassageMarker,
  seasonOf,
  stalenessCaveat,
  UNNAMED_REPORTER,
  verdictHelp,
  verdictLabel,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { randomUUID } from 'expo-crypto';
import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { Button, H4, Paragraph, Text, XStack, YStack } from 'tamagui';
import { saveHazardItem } from '../lib/draftStore';
import { queueAfterServerFailure } from '../lib/flushService';
import { hazardSeenLine } from '../lib/hazardSeenLine';
import { useSignedInArgs } from '../lib/signedInArgs';
import { AccidentPinNote } from './AccidentStory';
import { useDrawerScroll } from './DrawerScrollContext';
import { Badge, DetailLoading, Section, Unavailable } from './detailUi';
import { useMapSelection } from './MapSelectionContext';
import { FlagControl } from './SafetyControls';
import { ThumbControl } from './ThumbControl';
import { TrustAvatar } from './TrustDisplay';
import { WeatherStrip } from './WeatherStrip';

/**
 * The hazard drawer (Phase 09a) — reached by tapping a pin, from an on-ice banner, or via the
 * `skating://hazard/<id>` deep link. `action=confirm` (the on-ice notification tap, D54 Layer 2)
 * scrolls the confirm control into view so the drawer opens pre-focused on it — but never expands the
 * destructive "fully healed" step, which stays gated behind its own second tap even then (D3).
 *
 * Its job is the **three-tier confirmation**, and the asymmetry between the three is the whole
 * design. "Still here" and "Healing — still unsafe" both keep the pin up; only "Fully healed"
 * retires it for everyone, so that one is de-emphasized and gated behind a second tap. A false
 * all-clear is the worst outcome this app can produce (D3), and the UI is shaped to make it the
 * hardest thing to do by accident.
 *
 * Every word describing hazard *state* comes from `@skating/core`'s copy helpers rather than being
 * written here, so the "never assert ice is safe" rule is enforced by one tested module — including
 * the per-type relabeling that turns the three verdicts into *I got across here / dicey now / ridge
 * closed* for a `ridge_crossing`.
 */

/**
 * The verdicts, in the order they're offered — destructive last, and `never_existed` last of all: it
 * is the only one that is a claim about the *report* rather than the ice (D65), and the only one that
 * puts the pin in front of a moderator.
 */
const VERDICTS: HazardVerdict[] = [
  'still_there',
  'healing_unsafe',
  'fully_healed',
  'never_existed',
];

function formatWhen(at: number): string {
  const hours = (Date.now() - at) / 3_600_000;
  if (hours < 1) return 'less than an hour ago';
  if (hours < 24) return `${Math.round(hours)} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export function HazardDetail({ hazardId, action }: { hazardId: string; action?: 'confirm' }) {
  const hazard = useQuery(api.hazards.get, { hazardId: hazardId as Id<'hazards'> });
  const photos = useQuery(api.photos.getHazardUrls, { hazardId: hazardId as Id<'hazards'> });
  const confirm = useMutation(api.hazardConfirmations.confirm);
  // The reporter's public attribution (ringed by trust, D50) + the viewer, to gate rating own content.
  const reporters = useQuery(
    api.profiles.publicByIds,
    useSignedInArgs(hazard?.createdByUserId ? { profileIds: [hazard.createdByUserId] } : 'skip'),
  );
  const me = useQuery(api.profiles.current, {});
  // The other pins drawn as one outline with this one (D80) — empty unless this is a real duplicate.
  const clusterMembers = useQuery(api.hazards.listClusterMembers, {
    hazardId: hazardId as Id<'hazards'>,
  });
  // Who has confirmed it (D65) — named where the profile is public, counted where it isn't, so the
  // list can be shorter than the count without the count ever being wrong.
  const confirmations = useQuery(api.hazardConfirmations.listForHazard, {
    hazardId: hazardId as Id<'hazards'>,
  });
  // The author's own vote is excluded: `confirmCount` never counts it (D54), so naming them here
  // would print more names than the count they sit under, and print the reporter as their own
  // corroborator.
  const confirmerNames = (confirmations ?? [])
    .filter((c) => c.verdict === 'still_there' && !c.isAuthor && c.displayName !== undefined)
    .map((c) => c.displayName as string);
  const evidence = hazard
    ? evidenceClause(
        confirmerNames,
        hazard,
        clusterMembers?.map((member) => member.reporterName),
      )
    : null;
  const { setHighlightWaterBodyId, setFocus } = useMapSelection();
  const { scrollToY } = useDrawerScroll();

  // For the `?action=confirm` deep link: scroll the confirm control into view once it lays out. The
  // section sits below the fold in the drawer's scroll view; `onLayout` gives us its offset and the
  // drawer does the scroll. The ref holds the hazard id we last scrolled for (not a bare boolean): a
  // vote patches the hazard and re-lays-out the drawer, and we must not yank a reading skater back down
  // each time — but a *different* hazard deep-linked into the already-open drawer (a second on-ice
  // notification; `router.navigate` reuses the route without remounting) must scroll afresh.
  const confirmScrolledForRef = useRef<string | null>(null);

  const [pendingHealed, setPendingHealed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<HazardVerdict | null>(null);
  /** A vote that didn't land and waits on the phone says so in place of the thanks (D3). */
  const [queuedWords, setQueuedWords] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Highlight the hazard's lake so the map paints its hazard layer — this is also what makes the
  // deep link land somewhere legible when the app was opened cold onto this route.
  useEffect(() => {
    if (hazard) setHighlightWaterBodyId(hazard.waterBodyId);
  }, [hazard, setHighlightWaterBodyId]);

  // Frame the hazard, but depend on the bbox *numbers*, not the whole `hazard` object. Casting a vote
  // patches `lastConfirmedAt`, so the reactive query hands back a new object identity every confirm —
  // depending on `hazard` re-fired this and re-`fitBounds`, throwing a skater who'd zoomed in to
  // inspect right back out at the very moment they confirmed. The bbox itself doesn't change on a vote.
  const bboxMinLat = hazard?.bbox?.minLat;
  const bboxMaxLat = hazard?.bbox?.maxLat;
  const bboxMinLng = hazard?.bbox?.minLng;
  const bboxMaxLng = hazard?.bbox?.maxLng;
  useEffect(() => {
    if (
      bboxMinLat !== undefined &&
      bboxMaxLat !== undefined &&
      bboxMinLng !== undefined &&
      bboxMaxLng !== undefined
    ) {
      setFocus({
        lat: (bboxMinLat + bboxMaxLat) / 2,
        lng: (bboxMinLng + bboxMaxLng) / 2,
        bounds: { minLat: bboxMinLat, maxLat: bboxMaxLat, minLng: bboxMinLng, maxLng: bboxMaxLng },
      });
    }
  }, [bboxMinLat, bboxMaxLat, bboxMinLng, bboxMaxLng, setFocus]);

  if (hazard === undefined) return <DetailLoading />;
  if (hazard === null) {
    return (
      <Unavailable
        title="Hazard unavailable"
        message="This hazard has been removed, or the link is out of date."
      />
    );
  }

  const passage = isPassageMarker(hazard.type);
  const archived = hazard.status !== 'active';
  // Nobody named for this reader, and never anyone's own: signed out (B07-2), or D730's reasons, which the page
  // doesn't tell apart. Nothing is said until it's known, so no name takes the place of "a skater".
  const authorId = hazard.createdByUserId;
  const reporter = authorId !== undefined ? reporters?.[authorId] : undefined;
  const reporterKnown = authorId === undefined ? me !== undefined : reporters !== undefined;
  const isOwn = authorId !== undefined && me?._id === authorId;

  async function cast(verdict: HazardVerdict) {
    setConfirming(true);
    setError(null);
    // Stamped before anything can await — this is the moment the skater is looking at the hazard.
    const observedAt = Date.now();

    // Stamp where the skater stood, when we can get it — a confirmation made *at* the hazard is
    // worth more than one made from the couch, and `via` records which this was. Resolved outside the
    // send so the queued fallback carries the same coord the online path would have sent.
    let atCoord: { lat: number; lng: number } | undefined;
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({});
        atCoord = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch {
      // No fix ⇒ confirm without one. Never block a confirmation on location.
    }

    try {
      await confirm({
        hazardId: hazardId as Id<'hazards'>,
        verdict,
        via: 'app_open_nearby',
        ...(atCoord ? { atCoord } : {}),
        observedAt,
      });
      setDone(verdict);
    } catch (e) {
      const kind = classifyFlushError(e);
      if (kind === 'permanent') {
        setError(flushErrorMessage(e));
        setConfirming(false);
        setPendingHealed(false);
        return;
      }
      // No signal, or a failure inside the server (B07) — queue it. `observedAt` is *now*, when
      // they're standing here looking at it, not whenever the phone sends it: a verdict that lands
      // hours later must not reset the hazard's freshness clock to the moment it sent.
      const item = createQueuedConfirmation({
        id: randomUUID(),
        now: Date.now(),
        hazardId,
        verdict,
        // Same trigger as the online path above — a drawer confirmation, not a proximity alert.
        via: 'app_open_nearby',
        observedAt,
        ...(atCoord ? { atCoord } : {}),
      });
      // A server failure is counted and tried again shortly, as a captured hazard is.
      if (kind === 'server') queueAfterServerFailure(item);
      else saveHazardItem(item);
      setQueuedWords(kind === 'server' ? CONFIRMATION_RETRYING_WORDS : CONFIRMATION_OFFLINE_WORDS);
      setDone(verdict);
    } finally {
      setConfirming(false);
      setPendingHealed(false);
    }
  }

  return (
    <YStack gap="3">
      <H4 color="foreground">{hazardTypeLabel(hazard.type)}</H4>

      <XStack gap="1-5" flexWrap="wrap">
        <Badge tone={hazard.freshness === 'fresh' ? 'solid' : 'outline'}>
          {freshnessLabel(hazard.freshness)}
        </Badge>
        {hazard.provisional ? <Badge>Unconfirmed</Badge> : null}
        {hazard.healingState === 'disputed' ? <Badge>Disputed</Badge> : null}
        {hazard.healingState === 'healing_unsafe' ? (
          <Badge>{healingBadge(hazard.type)}</Badge>
        ) : null}
        {passage ? <Badge>Crossing point</Badge> : null}
        {hazard.expired ? <Badge>{crossingOffMapBadge(hazard)}</Badge> : null}
        {archived ? <Badge>Retired</Badge> : null}
      </XStack>

      {hazard.wentThroughAt !== undefined ? (
        <AccidentPinNote
          waterBodyId={hazard.waterBodyId}
          wentThroughAt={hazard.wentThroughAt}
          reportId={hazard.wentThroughReportId}
        />
      ) : null}

      {reporter ? (
        <XStack gap="1-5" alignItems="center" flexWrap="wrap">
          <TrustAvatar
            displayName={reporter.displayName}
            imageUrl={reporter.profileImageUrl}
            trustClass={reporter.trustClass}
            size={20}
          />
          <Text color="foreground" fontSize={13}>
            by {reporter.displayName}
          </Text>
        </XStack>
      ) : reporterKnown ? (
        <Text color="foreground" fontSize={13}>
          by {UNNAMED_REPORTER}
        </Text>
      ) : null}

      <Paragraph color="foregroundMuted" fontSize={13}>
        {/* Attribution (name + TrustAvatar) is the row above — Phase 06's richer treatment supersedes
            Phase 09b's plain `hazard.reporterName` here, so this line only carries when + confirms. */}
        {hazardSeenLine(hazard, evidence, formatWhen)}
      </Paragraph>

      {/* Which season this pin belongs to, said out loud. A hazard's season is its `firstReportedAt`
          (A05a) and a past-season pin is off the map entirely, so a deep link is the only way anyone
          reaches this — the same courtesy a past-season report gets. */}
      {seasonOf(hazard.firstReportedAt) === seasonOf(Date.now()) ? null : (
        <Paragraph color="foregroundMuted" fontSize={13}>
          From the {formatSeason(seasonOf(hazard.firstReportedAt))} season — it is not on the map
          this winter. Open the lake and pick that season to see it in place.
        </Paragraph>
      )}

      {/* An expired suggested crossing (D64) — read before the staleness caveat, because it is the
          stronger statement: this pin is not merely faded, it has left the map. */}
      {hazard.expired ? (
        <Paragraph color="foregroundMuted" fontSize={13}>
          {crossingOffMapNote(hazard)}
        </Paragraph>
      ) : null}

      {/* Several pins, one outline (D80). Each sighting keeps its own reporter and date, because that
          separateness is what makes a cluster more convincing than any one report. */}
      {clusterMembers && clusterMembers.length > 1 ? (
        <YStack gap="1">
          <Paragraph color="foregroundMuted" fontSize={13}>
            {consensusSummary(
              hazard.clusterReporterCount ?? clusterMembers.length,
              clusterMembers.length,
            )}
          </Paragraph>
          {clusterMembers.map((m) => (
            <Paragraph key={m.hazardId} color="foregroundMuted" fontSize={12}>
              · {m.reporterName ?? 'A skater'} — {formatWhen(m.firstReportedAt)}
              {m.isOpen ? ' (this pin)' : ''}
            </Paragraph>
          ))}
        </YStack>
      ) : null}

      {/* Promotion stopped hiding the pin (D53 amendment), so for the season in which it happened both
          the sighting and the standing feature are on the map. This line is what makes them one story
          rather than two independent warnings about the same ice. */}
      {hazard.promotedFeatureType !== undefined ? (
        <Paragraph color="foregroundMuted" fontSize={13}>
          {ALSO_A_KNOWN_FEATURE}
        </Paragraph>
      ) : null}

      {/* Freshness is confidence, never safety — a stale pin still says "unverified", not "clear". */}
      <Paragraph color="foregroundMuted" fontSize={13}>
        {stalenessCaveat(hazard.type, hazard.healingState)}
      </Paragraph>

      {/* A disputed crossing outranks a healing note — "the ridge is closed here" is the stronger
          claim, and the one to read first (D64). */}
      {hazard.healingState === 'disputed' ? (
        <Paragraph color="foregroundMuted" fontSize={13}>
          {disputedNote()}
        </Paragraph>
      ) : hazard.healingState === 'healing_unsafe' ? (
        <Paragraph color="foregroundMuted" fontSize={13}>
          {healingNote(hazard.type)}
        </Paragraph>
      ) : null}

      {/* The photo is often the thing that makes a hazard recognizable from a distance — which is
          the whole point of the pin. Shown before the notes for that reason. */}
      {photos && photos.length > 0 ? (
        <Section label="Photos">
          <XStack gap="2" flexWrap="wrap">
            {photos.map((photo) =>
              photo.thumbUrl ? (
                <Image
                  key={photo.photoId}
                  source={{ uri: photo.thumbUrl }}
                  accessibilityLabel={`${hazardTypeLabel(hazard.type)} photo`}
                  style={{ width: 96, height: 96, borderRadius: 8 }}
                />
              ) : null,
            )}
          </XStack>
        </Section>
      ) : null}

      {hazard.description ? (
        <Section label="Notes">
          <Paragraph color="foreground">{hazardWordsNow(hazard.description)}</Paragraph>
        </Section>
      ) : null}

      {/* Only active hazards show recent weather — a retired/archived pin needn't hit Open-Meteo (§3). */}
      {archived ? null : (
        <WeatherStrip
          hazardId={hazard._id}
          label="Recent weather here"
          caveat={hazard.snowHidden ? 'Possibly snow-hidden.' : undefined}
        />
      )}

      <Paragraph color="foregroundMuted" fontSize={12}>
        {FOOTPRINT_IS_APPROXIMATE}
      </Paragraph>

      {done ? (
        <Paragraph color="foreground">
          {queuedWords ?? `Thanks — recorded as “${verdictLabel(done, hazard.type)}”.`}
        </Paragraph>
      ) : archived || hazard.ridgeGone || isLeaving(me) ? null : (
        <View
          onLayout={(e) => {
            if (action === 'confirm' && confirmScrolledForRef.current !== hazardId) {
              confirmScrolledForRef.current = hazardId;
              // `layout.y` is relative to the root stack, itself ~16 px (container padding) into the
              // scroll content — so scrolling to `y` lands the section just below the top edge.
              scrollToY(Math.max(0, e.nativeEvent.layout.y));
            }
          }}
        >
          <Section label={passage ? 'Been through here?' : 'Is it still there?'}>
            <YStack gap="2">
              {VERDICTS.map((verdict) => {
                const destructive = verdict === 'fully_healed';
                // The destructive verdict is the only one that retires the pin for everyone, so it
                // asks twice. The asymmetry is the point.
                if (destructive && pendingHealed) {
                  return (
                    <YStack
                      key={verdict}
                      gap="2"
                      borderWidth={1}
                      borderColor="border"
                      borderRadius="4"
                      padding="3"
                    >
                      <Text color="foreground">
                        This retires the pin for everyone once another skater agrees. Only if you
                        can actually see it’s gone.
                      </Text>
                      <XStack gap="2">
                        <Button
                          size="lg"
                          flex={1}
                          disabled={confirming}
                          onPress={() => cast(verdict)}
                        >
                          {confirming ? 'Saving…' : 'Yes, I can see it’s gone'}
                        </Button>
                        <Button size="lg" variant="quiet" onPress={() => setPendingHealed(false)}>
                          Cancel
                        </Button>
                      </XStack>
                    </YStack>
                  );
                }
                return (
                  <Button
                    key={verdict}
                    size="xl"
                    variant={destructive ? 'quiet' : undefined}
                    disabled={confirming}
                    onPress={() => (destructive ? setPendingHealed(true) : cast(verdict))}
                  >
                    <YStack>
                      <Text color="foreground" fontWeight={destructive ? '400' : '700'}>
                        {verdictLabel(verdict, hazard.type)}
                      </Text>
                      <Text color="foregroundMuted" fontSize={12}>
                        {verdictHelp(verdict, hazard.type)}
                      </Text>
                    </YStack>
                  </Button>
                );
              })}
            </YStack>
          </Section>
        </View>
      )}

      {error ? (
        <Text
          color="danger"
          fontSize={13}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {error}
        </Text>
      ) : null}

      {/* Thumbs (D50): counts visible to all; rating enabled for a signed-in non-reporter. */}
      <ThumbControl
        targetType="hazard"
        targetId={hazardId}
        canRate={!!me && !isOwn && !isLeaving(me)}
      />

      {/* Flagging a hazard (D3/D32) — a dangerously false pin is a safety problem, so the same
          `unsafe_false_report` reason that leads the report/comment picker is reachable here too.
          Mirrors web's `HazardView` flag affordance and how mobile flags reports/comments. */}
      <XStack>
        <FlagControl targetType="hazard" targetId={hazardId} label="Flag this hazard" />
      </XStack>
    </YStack>
  );
}
