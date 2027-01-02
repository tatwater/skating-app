import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCESS_ALERT_REASONS,
  ACCESS_AT_HIDDEN_SPOT,
  ACCESS_AT_HIDDEN_SPOT_STAFF,
  ACCESS_PROBLEM_CHOICE_LABELS,
  ACCESS_REASON_LABELS,
  type AccessAlertReason,
  type AccessAlertVerdict,
  type AccessReason,
  accessAlertAnswers,
  accessAlertVoteControls,
  accessReasonNeedsNote,
  chooseAccessTarget,
  describeApproach,
  groupFindings,
  isHikeIn,
  launchesHereWords,
  launchesToList,
  lotSaidAs,
  midSentence,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { useUnits } from '../lib/unitsStore';
import { useShownOrder } from '../lib/useShownOrder';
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
  subAreaId,
}: {
  waterBodyId: Id<'waterBodies'>;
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
  /** What they've answered since this was opened, so the button they pressed reads as pressed. */
  const [said, setSaid] = useState<Readonly<Record<string, AccessAlertVerdict>>>({});
  // What's been found stays where it is while this is open (D757).
  const alerts = useShownOrder(
    access?.alerts ?? [],
    (alert) => alert.id,
    `${waterBodyId}|${subAreaId ?? ''}`,
  );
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

  // A finding with no launch left to stand beside is still its author's and staff's to read (D770).
  if (!access || (access.putIns.length === 0 && access.parking.length === 0 && alerts.length === 0))
    return null;

  const target = chooseAccessTarget(
    launchesToList(access.putIns),
    access.parking,
    new Set(access.blockedIds),
  );
  const lot = access.parking.find((p) => p.id === target?.parking?.id);
  const lotName = lotSaidAs(lot?.called);
  const putInName = target?.putIn.name;
  const at = access.putIns.find((p) => p.id === target?.putIn.id);
  const together = at && launchesHereWords(at);
  const approach = target ? describeApproach(target, units) : null;
  const amenities = [
    ...new Set(access.parking.flatMap((p) => p.amenities.map((a) => AMENITY_LABELS[a] ?? a))),
  ];

  const nameFor = (alert: (typeof alerts)[number]) =>
    alert.putInId
      ? (access.putIns.find((p) => p.id === alert.putInId)?.name ?? 'a launch')
      : (access.parking.find((lot) => lot.id === alert.parkingAreaId)?.called ??
        'the parking area');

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

  const answer = async (id: (typeof alerts)[number]['id'], verdict: AccessAlertVerdict) => {
    setBusy(id);
    try {
      const after = await vote({ accessAlertId: id, verdict });
      setSaid((was) => ({ ...was, [id]: verdict }));
      // Enough people have said so, or its author has: the box goes, and this is why.
      if (after.status === 'resolved') toast('Thanks. That’s off the lake’s page now.');
    } catch (error) {
      if (!limitToast(error))
        toast(
          error instanceof ConvexError && typeof error.data === 'string'
            ? error.data
            : 'Couldn’t send that just now. Try again in a moment.',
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
        {alert.hidden && mine !== undefined ? (
          <Text color="foregroundMuted" fontSize={12}>
            {mine.includes(alert.id) ? ACCESS_AT_HIDDEN_SPOT : ACCESS_AT_HIDDEN_SPOT_STAFF}
          </Text>
        ) : null}
        {votes.stillBlocked || votes.open ? (
          <XStack gap="2">
            {(
              [
                ['still_blocked', votes.stillBlocked, answers.holds],
                ['open', votes.open, answers.over],
              ] as const
            ).map(([verdict, offered, words]) => {
              const pressed = said[alert.id] === verdict;
              return offered ? (
                <Button
                  key={verdict}
                  size="sm"
                  borderWidth={1}
                  borderColor={pressed ? 'foreground' : 'border'}
                  variant="quiet"
                  accessibilityState={{ selected: pressed }}
                  disabled={busy === alert.id}
                  onPress={() => void answer(alert.id, verdict)}
                >
                  <Text fontWeight={pressed ? '600' : '400'}>{words}</Text>
                </Button>
              ) : null;
            })}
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
              ? `Park at ${lotName ? midSentence(lotName) : 'the lot'}, then put in at ${putInName ? midSentence(putInName) : 'the shore'}.`
              : `Put in at ${putInName ? midSentence(putInName) : 'the shore'}.`}
          </Paragraph>
          {/* Derived from `approachKind`, never entered — the chip exists so nobody discovers the walk
              at the trailhead. */}
          {isHikeIn(target.approachKind) ? <Badge>Hike-in</Badge> : null}
        </XStack>
      ) : null}

      {together ? <Paragraph color="foregroundMuted">{together}</Paragraph> : null}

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
