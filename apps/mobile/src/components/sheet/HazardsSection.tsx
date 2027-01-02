import { api } from '@skating/convex/api';
import {
  bundledIds,
  emptyHazardList,
  givenAnswerNote,
  hazardTypeLabel,
  type LatLng,
  NOTHING_OFFERED,
  type OfferedList,
  offeredHazards,
  optOutsAsSent,
  PASSED_VERDICTS,
  type PassedHazard,
  type PassedTrackPoint,
  passedHazards,
  passedVerdictLabel,
  sectionSummary,
  selectedValues,
  toggleBundleOptOut,
  unbroken,
  withBundleCandidates,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { Button, Text, XStack, YStack } from 'tamagui';
import { accidentCandidateIds, accidentSpotOf } from '../../lib/accidentPin';
import { getTrack, listHazardItems } from '../../lib/draftStore';
import { HazardBundlePrompt } from '../HazardBundlePrompt';
import { spotRow } from './AccidentSpot';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';

/**
 * *Hazards* (A10 §6). Three things, top to bottom: *mark one here* (the map's `HazardCapture`,
 * reached by a hand-off — the sheet keeps its state, D187); the author's own hazards to bundle
 * (D55, pre-checked); and the tick-through — **you skated past these** when a track is known
 * (§6.2, the track ∩ each active hazard's footprint), else **did you see any of these?** over the
 * body's active hazards nearest the chosen put-in (§6 (d)). Each answer is one of D52's three
 * verdicts or *didn't look*, and silence is never a vote: only an answer files a confirmation
 * (`via: 'report_flow'`), at Post, through the hazard queue. One press gives one, and the same press takes
 * it back; its rows never change places under a finger (D612, core's `offeredHazards`).
 */
export function HazardsSection({
  report,
  body,
  dispatch,
  setReport,
  gaps,
  editing,
  timeZone,
}: SectionProps) {
  const router = useRouter();
  const sheet = report.sheet;
  const [end] = selectedValues(sheet, 'endTime');
  const me = useQuery(api.profiles.current, {});

  // The track's points: a local recording's, or a server activity's from the author's own list.
  const mine = useQuery(api.gpsActivities.listMine, report.activityId !== undefined ? {} : 'skip');
  const track = useMemo<PassedTrackPoint[]>(() => {
    if (report.trackDraftId !== undefined) {
      const queued = getTrack(report.trackDraftId);
      return (queued?.points ?? []).map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t }));
    }
    if (report.activityId !== undefined) {
      const activity = mine?.find((a) => a.activityId === report.activityId);
      const path = activity?.path;
      if (path?.type === 'LineString') {
        const start = activity?.startTime ?? 0;
        return (path.coordinates as [number, number][]).map(([lng, lat]) => ({
          lat,
          lng,
          timestamp: start,
        }));
      }
    }
    return [];
  }, [report.trackDraftId, report.activityId, mine]);

  // Never ask about the author's own pins — bundling is their door (D55).
  const others = useMemo(
    () => (body?.hazards ?? []).filter((h) => me === undefined || h.createdByUserId !== me?._id),
    [body?.hazards, me],
  );
  const passed = useMemo<PassedHazard[]>(
    () => (track.length > 0 ? passedHazards(track, others) : []),
    [track, others],
  );
  const anchor: LatLng | undefined =
    sheet.scalars.point ??
    body?.putIns.find((p) => p.id === sheet.scalars.putInId)?.coord ??
    body?.frame?.origin;
  // Settled once and kept, for this report on this lake: a launch chosen below never moves a row.
  const listFor = `${report.id}:${body?.waterBodyId}`;
  const kept = useRef<{ for: string; list: OfferedList }>({ for: listFor, list: NOTHING_OFFERED });
  const waiting = report.activityId !== undefined && mine === undefined;
  const { rows, list } = offeredHazards(
    kept.current.for === listFor ? kept.current.list : NOTHING_OFFERED,
    {
      open: !sheet.collapsed.hazards,
      // One of their own goes again once it's known whose it is, which it isn't offline.
      up: others.map((h) => h.id),
      // Their track says which of these they went past, so the list waits for one that's on its way.
      hazards: waiting ? [] : others,
      passed: passed.map((p) => p.hazardId),
      answered: Object.keys(sheet.scalars.passedVerdicts),
      near: anchor,
    },
  );
  useLayoutEffect(() => {
    kept.current = { for: listFor, list };
  });
  const offered = rows.flatMap((id) => {
    const hazard = body?.hazards.find((h) => h.id === id);
    return hazard ? [{ hazard, passed: passed.find((p) => p.hazardId === id) }] : [];
  });

  const bundle = bundledIds(report);
  // The accident's pin is the section's (D503), so it isn't asked about here. Keyed on the ids: its
  // server one arrives with a flush, not with the sheet.
  const spotKey = accidentCandidateIds(accidentSpotOf(sheet), spotRow(report)).join(',');
  const exclude = useMemo(() => (spotKey === '' ? [] : spotKey.split(',')), [spotKey]);
  const onCandidates = useCallback(
    (ids: string[]) =>
      setReport(
        (r) => {
          const next = withBundleCandidates(r, ids);
          return {
            ...next,
            unbundledHazardIds: optOutsAsSent(next.unbundledHazardIds, listHazardItems()),
          };
        },
        // The candidates arriving is the prompt's doing, not an edit.
        { quiet: true },
      ),
    [setReport],
  );

  const summaryBase = sectionSummary(sheet, 'hazards', timeZone);
  const summary = [summaryBase, bundle.length > 0 ? `${bundle.length} of yours` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <SheetSection
      label="Hazards"
      summary={summary}
      collapsed={sheet.collapsed.hazards}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'hazards', collapsed: !sheet.collapsed.hazards })
      }
      gap={gaps.has('hazards')}
    >
      {body ? (
        <Button
          size="md"
          alignSelf="flex-start"
          onPress={() =>
            router.navigate({
              pathname: '/water/[id]',
              // A fresh stamp per tap: the drawer stays mounted, and only a new value reopens the picker.
              params: { id: body.waterBodyId, hazard: String(Date.now()) },
            })
          }
        >
          Mark one here
        </Button>
      ) : null}
      {body && !editing && end !== undefined ? (
        <HazardBundlePrompt
          waterBodyId={body.waterBodyId}
          skateEndTime={end.ms}
          skateStartTime={sheet.scalars.skateStartTime}
          selectedIds={bundle}
          exclude={exclude}
          onToggle={(hazardId, checked) =>
            setReport((r) => ({
              ...r,
              unbundledHazardIds: toggleBundleOptOut(r.unbundledHazardIds, hazardId, checked),
            }))
          }
          onCandidates={onCandidates}
        />
      ) : null}
      {offered.length > 0 ? (
        <YStack gap="2-5">
          <SubLabel>
            {offered.every((o) => o.passed) ? 'You skated past these' : 'Did you see any of these?'}
          </SubLabel>
          {offered.map(({ hazard, passed: p }) => {
            const verdict = sheet.scalars.passedVerdicts[hazard.id];
            return (
              <YStack key={hazard.id} gap="1-5">
                <Text color="foreground" fontSize={13} fontWeight="600">
                  {hazardTypeLabel(hazard.type)}
                  {p ? (
                    <Text color="foregroundMuted" fontSize={12} fontWeight="400">
                      {'  '}
                      {p.how === 'entered'
                        ? 'you were in it'
                        : p.how === 'crossed'
                          ? 'you crossed it'
                          : `${Math.round(p.nearestMeters)} m off`}
                    </Text>
                  ) : null}
                </Text>
                <XStack gap={6} flexWrap="wrap">
                  {PASSED_VERDICTS.map((v) => (
                    <SheetChip
                      key={v}
                      compact
                      label={passedVerdictLabel(v, hazard.type)}
                      tier={verdict === v ? 'solid' : undefined}
                      onPress={() =>
                        dispatch(
                          verdict === v
                            ? { type: 'unanswerPassed', hazardId: hazard.id }
                            : { type: 'answerPassed', hazardId: hazard.id, verdict: v },
                        )
                      }
                    />
                  ))}
                </XStack>
                {verdict !== undefined ? (
                  <Text color="foregroundMuted" fontSize={12}>
                    {givenAnswerNote(verdict, { editing, posted: false })}
                  </Text>
                ) : null}
              </YStack>
            );
          })}
          <SheetHint>Only what you answer is sent. Not answering is not a vote.</SheetHint>
        </YStack>
      ) : body && body.hazards.length === 0 ? (
        // Of an accident, a sheet knows only what its own report says.
        <SheetHint>
          {unbroken(
            emptyHazardList({
              hazards: 0,
              features: 0,
              wentThrough: sheet.scalars.accident !== undefined,
            }) ?? '',
          )}
        </SheetHint>
      ) : null}
    </SheetSection>
  );
}
