import { ACCIDENT_WAIT, type SheetReport } from '@skating/core';
import { Modal, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, H4, Paragraph, XStack, YStack } from 'tamagui';
import { accidentPinState, accidentSpotOf } from '../../lib/accidentPin';
import { AccidentSpot, spotRow, useCanPin } from './AccidentSpot';

/** The three reminders (D503), and the spot's while it isn't on its way to the map. */
export function AccidentWaitWords({ report }: { report: SheetReport }) {
  const state = accidentPinState(accidentSpotOf(report.sheet), spotRow(report));
  const canPin = useCanPin();
  return (
    <YStack gap="2">
      <Paragraph color="foreground">{ACCIDENT_WAIT.sorry}</Paragraph>
      <Paragraph color="foreground" fontWeight="700">
        {ACCIDENT_WAIT.title}
      </Paragraph>
      {ACCIDENT_WAIT.reminders.map((reminder) => (
        <Paragraph key={reminder} color="foregroundMuted" fontSize={14}>
          {reminder}
        </Paragraph>
      ))}
      {!canPin || state === 'waiting' || state === 'onMap' ? null : (
        <Paragraph color="foreground" fontSize={14}>
          {ACCIDENT_WAIT.spot}
        </Paragraph>
      )}
    </YStack>
  );
}

/**
 * The same once more on *Post*. It asks and never makes them: *Post it now* is always there (D503).
 */
export function AccidentWaitModal({
  report,
  editing,
  onSave,
  onPost,
  onClose,
}: {
  /** The Report it is about, or `null` while it is closed. */
  report: SheetReport | null;
  editing: boolean;
  onSave: () => void;
  onPost: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const canPin = useCanPin();
  return (
    <Modal visible={report !== null} animationType="slide" onRequestClose={onClose}>
      <YStack flex={1} backgroundColor="background" paddingTop={insets.top}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}>
          {report ? (
            <YStack gap="4">
              <XStack alignItems="center" justifyContent="space-between" gap="2">
                <H4 color="foreground" flex={1}>
                  {report.bodyName ?? 'Before you post'}
                </H4>
                <Button size="sm" variant="quiet" onPress={onClose}>
                  Keep writing
                </Button>
              </XStack>
              <AccidentWaitWords report={report} />
              {canPin ? (
                <AccidentSpot report={report} editing={editing} offerNow onLeave={onClose} />
              ) : null}
              {/* A change to a report that is out already can't be held as a draft. */}
              {editing ? null : (
                <Button backgroundColor="primary" color="primaryForeground" onPress={onSave}>
                  {ACCIDENT_WAIT.save}
                </Button>
              )}
              <Button variant="outlined" onPress={onPost}>
                {ACCIDENT_WAIT.post}
              </Button>
            </YStack>
          ) : null}
        </ScrollView>
      </YStack>
    </Modal>
  );
}
