import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCESS_ALERT_REASONS,
  ACCESS_PROBLEM_CHOICE_LABELS,
  ACCESS_REASON_LABELS,
  type AccessAlertReason,
  type AccessReason,
  accessAlertAnswers,
  accessAlertVoteControls,
  accessReasonNeedsNote,
  chooseAccessTarget,
  describeApproach,
  groupFindings,
  isHikeIn,
  type LatLng,
  pinNames,
  sectorFrame,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { useMemo, useState } from 'react';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { useUnits } from '../lib/unitsStore';
import { AccessPhotos } from './AccessPhotos';
import { Badge, Section } from './detailUi';
import { PostedAccessLine } from './PostedAccess';
import { Input } from './ThemedInputs';
import { useLimitToast, useToast } from './Toast';

const AMENITY_LABELS: Record<string, string> = {
  toilets: 'Toilets',
  trail: 'Trail',
  boat_ramp: 'Boat ramp',
  // Said as the lot's, so it never reads as plowed ice (D3).
  plowed_in_winter: 'Lot plowed in winter',
};

/**
 * How you get onto this lake — the mobile half of web's `AccessSection` (A06d / D72, D73, D87).
 *
 * Deliberately the same shape as the web one, down to the copy: the two surfaces answer the same
 * question and a skater who checks at home and again in the car should read the same sentence. What
 * differs is only the framing components.
 *
 * Renders nothing when there is no access data, which is most of the corpus — a section saying "we
 * don't know where to park" on 20,000 lakes is worse than no section.
 */
export function AccessSection({
  waterBodyId,
  outline,
  subAreaId,
}: {
  waterBodyId: Id<'waterBodies'>;
  /** The lake's shape, which says which of two launches or lots of one name is which. */
  outline?: { polygon?: unknown; interiorPoint?: LatLng | undefined };
  /** The bay view (A09): the bay's own launches, the lots they serve, and lots within reach of its shore. */
  subAreaId?: Id<'waterBodySubAreas'>;
}) {
  const access = useQuery(api.accessPoints.accessForBody, {
    waterBodyId,
    ...(subAreaId !== undefined ? { subAreaId } : {}),
  });
  // Which of these alerts are the viewer's own: asked apart, so the shared read stays one copy, and
  // only once there is an alert to ask about — most lakes have none, and this section draws nothing.
  const mine = useQuery(
    api.accessAlerts.myAlertIdsForBody,
    (access?.alerts ?? []).length > 0 ? { waterBodyId } : 'skip',
  );
  const vote = useMutation(api.accessAlerts.vote);
  const createAlert = useMutation(api.accessAlerts.create);
  const [busy, setBusy] = useState<string | null>(null);
  /**
   * The launch they're reporting a problem at, held from when they start: somebody else's alert can change
   * which launch `target` is while they write, and what they wrote is about this one.
   */
  const [reportingAt, setReportingAt] = useState<string | null>(null);
  /** *Something else* is picked, and this is what they've said it is. `null` until then. */
  const [saying, setSaying] = useState<string | null>(null);
  const units = useUnits();
  const toast = useToast();
  const limitToast = useLimitToast();

  // As web's Access tab names them (`useNames`). The places are asked for only where two are alike.
  const [launches, lots] = useMemo(
    () => [
      (access?.putIns ?? []).map((p) => ({ id: p.id, coord: p.coord, name: p.name ?? 'a launch' })),
      (access?.parking ?? []).map((p) => ({
        id: p.id,
        coord: p.coord,
        name: p.name ?? 'the parking area',
      })),
    ],
    [access],
  );
  const alike = [launches, lots].some(
    (pins) => new Set(pins.map((p) => p.name)).size < pins.length,
  );
  const landmarks = useQuery(api.landmarks.listForBody, alike ? { waterBodyId } : 'skip');
  const names = useMemo(() => {
    const place =
      landmarks === undefined
        ? null
        : {
            landmarks,
            frame: outline?.polygon
              ? sectorFrame(outline.polygon as Polygon | MultiPolygon, outline.interiorPoint)
              : null,
          };
    return new Map<string, string>([...pinNames(launches, place), ...pinNames(lots, place)]);
  }, [launches, lots, landmarks, outline?.polygon, outline?.interiorPoint]);

  if (!access || (access.putIns.length === 0 && access.parking.length === 0)) return null;

  const target = chooseAccessTarget(access.putIns, access.parking, new Set(access.blockedIds));
  const approach = target ? describeApproach(target, units) : null;
  const alerts = access.alerts ?? [];
  const amenities = [
    ...new Set(access.parking.flatMap((p) => p.amenities.map((a) => AMENITY_LABELS[a] ?? a))),
  ];

  const nameFor = (alert: (typeof alerts)[number]) =>
    alert.putInId
      ? (names.get(alert.putInId) ?? 'a launch')
      : (names.get(alert.parkingAreaId ?? '') ?? 'the parking area');

  // Off this page, in another bay's launches say, it isn't one to report on from here.
  const reporting = access.putIns.find((p) => p.id === reportingAt);
  const stopReporting = () => {
    setReportingAt(null);
    setSaying(null);
  };
  const report = async (putInId: string, reason: AccessAlertReason, note?: string) => {
    setBusy('new');
    try {
      await createAlert({
        targetType: 'put_in',
        putInId: putInId as Id<'putIns'>,
        reason,
        ...(note !== undefined ? { note } : {}),
      });
      stopReporting();
    } catch (error) {
      // A refusal reaches a toast, in the server's words (D268), and what they wrote stays.
      if (!limitToast(error))
        toast(
          error instanceof ConvexError && typeof error.data === 'string'
            ? error.data
            : 'Couldn’t post that just now. Try again in a moment.',
        );
    } finally {
      setBusy(null);
    }
  };

  const box = (alert: (typeof alerts)[number], noteBelow: boolean) => {
    // A pin takes no votes — except its author's own "it's open" (D248).
    const votes = accessAlertVoteControls({
      official: alert.official,
      isOwn: (mine ?? []).includes(alert.id),
    });
    const answers = accessAlertAnswers(alert.reason);
    return (
      <YStack
        key={alert.id}
        gap="1"
        padding="2"
        borderWidth={1}
        borderColor="border"
        borderRadius="2"
      >
        <Text fontWeight="600">
          {ACCESS_REASON_LABELS[alert.reason as AccessReason] ?? 'Access problem'} —{' '}
          {nameFor(alert)}
          {alert.official ? ' (confirmed by a moderator)' : ''}
        </Text>
        {alert.note && !noteBelow ? (
          <Paragraph color="foregroundMuted">{alert.note}</Paragraph>
        ) : null}
        {votes.stillBlocked || votes.open ? (
          <XStack gap="2">
            {votes.stillBlocked ? (
              <Button
                size="sm"
                borderWidth={1}
                borderColor="border"
                variant="quiet"
                disabled={busy === alert.id}
                onPress={async () => {
                  setBusy(alert.id);
                  try {
                    await vote({ accessAlertId: alert.id, verdict: 'still_blocked' });
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                <Text>{answers.holds}</Text>
              </Button>
            ) : null}
            {votes.open ? (
              <Button
                size="sm"
                borderWidth={1}
                borderColor="border"
                variant="quiet"
                disabled={busy === alert.id}
                onPress={async () => {
                  setBusy(alert.id);
                  try {
                    await vote({ accessAlertId: alert.id, verdict: 'open' });
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                <Text>{answers.over}</Text>
              </Button>
            ) : null}
          </XStack>
        ) : null}
      </YStack>
    );
  };

  return (
    <Section label="Getting there">
      {target ? (
        <XStack gap="2" alignItems="center" flexWrap="wrap">
          <Paragraph flexShrink={1}>
            {target.via === 'parking'
              ? `Park at ${target.parking?.name ? names.get(target.parking.id) : 'the lot'}, then put in at ${target.putIn.name ? names.get(target.putIn.id) : 'the shore'}.`
              : `Put in at ${target.putIn.name ? names.get(target.putIn.id) : 'the shore'}.`}
          </Paragraph>
          {/* Derived from `approachKind`, never entered — the chip exists so nobody discovers the walk
              at the trailhead. */}
          {isHikeIn(target.approachKind) ? <Badge>Hike-in</Badge> : null}
        </XStack>
      ) : null}

      {/* The hedge ("about" vs "at least") is decided in core: a straight-line fallback under-reports,
          so it is a floor rather than an estimate (D87). */}
      {approach ? <Paragraph color="foregroundMuted">{approach}</Paragraph> : null}

      {/* Rules posted on *these* access points (A06e), against the point each governs. The body's own
          rule is a separate section above and is never folded in here: a lot shut during a shop's
          business hours says nothing about the launch beside it, or about the ice. */}
      {target ? (
        <>
          <PostedAccessLine rule={target.putIn.postedAccess} coord={target.putIn.coord} />
          {target.parking ? (
            <PostedAccessLine rule={target.parking.postedAccess} coord={target.parking.coord} />
          ) : null}
        </>
      ) : null}

      {amenities.length > 0 ? (
        <Text color="foregroundMuted" fontSize={12}>
          {amenities.join(' · ')}
        </Text>
      ) : null}

      {/* Drive time and the walk are never summed (D72 amendment) — two lines, deliberately. */}

      {/* "Is this the right dirt road?" — and the phone is where that gets asked, in the car, at a
          junction, in the dark. Infrastructure rather than conditions, so exempt from D66's purge. */}
      {target ? (
        <AccessPhotos
          putInId={target.putIn.id as Id<'putIns'>}
          label={`Photos — ${target.putIn.name ?? 'the launch'}`}
        />
      ) : null}

      {/* D73's entry point, the mobile half. One tap per reason rather than a picker: this is a
          thing you report standing at a locked gate with gloves on, so the interaction has to survive
          being cold and one-handed. A note is web's — one typed at a trailhead is one nobody types —
          but for *Something else*, which says nothing without it (D620). */}
      {reporting ? (
        <YStack gap="1-5">
          {ACCESS_ALERT_REASONS.map((value) => (
            <Button
              key={value}
              size="sm"
              borderWidth={1}
              borderColor="border"
              variant="quiet"
              disabled={busy === 'new'}
              onPress={() =>
                accessReasonNeedsNote(value)
                  ? setSaying((was) => was ?? '')
                  : void report(reporting.id, value, saying?.trim() || undefined)
              }
            >
              <Text>{ACCESS_PROBLEM_CHOICE_LABELS[value]}</Text>
            </Button>
          ))}
          {saying !== null ? (
            <>
              <Input
                autoFocus
                placeholder="Say what it is"
                accessibilityLabel="What the access problem is"
                value={saying}
                onChangeText={setSaying}
              />
              <Button
                size="sm"
                borderWidth={1}
                borderColor="border"
                variant="quiet"
                disabled={busy === 'new' || saying.trim() === ''}
                onPress={() => void report(reporting.id, 'other', saying.trim())}
              >
                <Text>Post</Text>
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="quiet" onPress={stopReporting}>
            <Text color="foregroundMuted">Cancel</Text>
          </Button>
        </YStack>
      ) : target ? (
        <Button
          size="sm"
          borderWidth={1}
          borderColor="border"
          variant="quiet"
          onPress={() => {
            setReportingAt(target.putIn.id);
            setSaying(null);
          }}
        >
          <Text>Report an access problem</Text>
        </Button>
      ) : null}

      {/* What one report found stands together, each with its own answers, and its line is said once, under
          the last of them (D742). */}
      {groupFindings(alerts).map(({ note, findings }) =>
        findings.length === 1 ? (
          findings.map((alert) => box(alert, false))
        ) : (
          <YStack key={findings[0]?.id} gap="1">
            {findings.map((alert) => box(alert, true))}
            <Paragraph color="foregroundMuted" paddingHorizontal="2" paddingBottom="1">
              {note}
            </Paragraph>
          </YStack>
        ),
      )}
    </Section>
  );
}
