import { api } from '@skating/convex/api';
import {
  ACCIDENT_QUESTIONS,
  accidentPinType,
  CAPTURE_OFFLINE_WORDS,
  type HazardQueueItem,
  retryingAfterServerFailures,
  type SheetReport,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Button, Text, XStack, YStack } from 'tamagui';
import { askForSpot } from '../../lib/accidentDraw';
import { accidentPinState, accidentSpotOf } from '../../lib/accidentPin';
import { putSpotOnMap } from '../../lib/accidentPinActions';
import { getHazardItem } from '../../lib/draftStore';
import { useOfflineDrafts } from '../OfflineDraftsContext';
import { useToast } from '../Toast';
import { SheetHint } from './SheetSection';

/** The queue's row for this Report's spot, read as the sheet draws; the queue's refresh redraws it. */
export function spotRow(report: SheetReport): HazardQueueItem | null {
  const spot = accidentSpotOf(report.sheet);
  return spot !== undefined && 'pinId' in spot ? getHazardItem(spot.pinId) : null;
}

/** Someone whose hazard posting is off (D57) isn't asked for a spot the server would refuse. */
export function useCanPin(): boolean {
  return useQuery(api.profiles.current, {})?.canPostHazards !== false;
}

/**
 * The spot (D503): the map to tap it on, and where it has got to. *Put it on the map now* joins it when
 * someone was badly hurt or died, in the section and again on *Post*.
 */
export function AccidentSpot({
  report,
  editing,
  offerNow,
  onLeave,
}: {
  report: SheetReport;
  editing: boolean;
  /** Offer to put it up before the report goes: only where the author is asked to think about waiting. */
  offerNow: boolean;
  /** Before the map opens, for a modal that has to close first. */
  onLeave?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const { refresh } = useOfflineDrafts();
  const [placing, setPlacing] = useState(false);
  const { sheet } = report;
  const spot = accidentSpotOf(sheet);
  const row = spotRow(report);
  const state = accidentPinState(spot, row);

  const openMap = () => {
    onLeave?.();
    askForSpot({
      reportId: report.id,
      ...(sheet.waterBodyId !== undefined ? { waterBodyId: sheet.waterBodyId } : {}),
      type: accidentPinType(sheet.scalars.accident),
      ...(spot !== undefined && 'pinId' in spot ? { shape: spot.shape } : {}),
    });
    router.navigate(
      sheet.waterBodyId !== undefined
        ? { pathname: '/water/[id]', params: { id: sheet.waterBodyId } }
        : '/',
    );
  };
  const place = async () => {
    setPlacing(true);
    try {
      const sending = putSpotOnMap(report.id);
      // It is on the phone already, and the on-ice banner warns from there (D3) while it sends.
      refresh();
      const outcome = await sending;
      if (outcome?.kind === 'refused') toast(outcome.message);
      if (outcome?.kind === 'posted' && outcome.notice !== undefined) toast(outcome.notice);
    } finally {
      refresh();
      setPlacing(false);
    }
  };

  if (state === 'onMap')
    return (
      <Text color="foreground" fontSize={14}>
        {editing ? 'It’s on the map.' : ACCIDENT_QUESTIONS.pinned}
      </Text>
    );
  if (state === 'waiting' && !placing)
    return (
      <SheetHint>
        {row !== null && retryingAfterServerFailures(row) && row.errorMessage
          ? row.errorMessage
          : CAPTURE_OFFLINE_WORDS}
      </SheetHint>
    );
  if (state === 'none')
    return (
      <XStack>
        <Button size="sm" variant="outlined" onPress={openMap}>
          Open the map
        </Button>
      </XStack>
    );
  return (
    <YStack gap="2">
      <SheetHint>
        {offerNow ? ACCIDENT_QUESTIONS.spotPickedNow : ACCIDENT_QUESTIONS.spotPicked}
      </SheetHint>
      <XStack gap="2" flexWrap="wrap">
        {offerNow ? (
          <Button
            size="sm"
            backgroundColor="primary"
            color="primaryForeground"
            disabled={placing}
            onPress={() => void place()}
          >
            {placing ? 'Sending…' : ACCIDENT_QUESTIONS.pinNow}
          </Button>
        ) : null}
        <Button size="sm" variant="outlined" disabled={placing} onPress={openMap}>
          Move it
        </Button>
      </XStack>
    </YStack>
  );
}
