import type { ReportSheetState, SheetAction } from '@skating/core';
import { Button, Text, XStack, YStack } from 'tamagui';
import { dismissNudge, useDismissedNudges } from '../../lib/dismissedNudges';
import { addNotedFigure, noteNudges } from '../../lib/thinIceSheet';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { useToast } from '../Toast';

/** A pause in the typing, so nothing pops up half way through a sentence. */
const TYPING_PAUSE_MS = 800;

/**
 * The quiet suggestions under what the author wrote (D502): a phrase that reads as a promise about
 * the ice, and a thin figure that no reading carries. They can be waved off for the report, and
 * *Post* never looks at them.
 */
export function NoteNudges({
  text,
  scope,
  figureFor,
  onAddFigure,
}: {
  text: string;
  /** Whose nudges these are, for *No thanks* to be remembered by: the report, or its Post. */
  scope: string;
  /** The report a figure in this text is about; `null` when the text is over several lakes. */
  figureFor: ReportSheetState | null;
  onAddFigure: (action: SheetAction) => void;
}) {
  const settled = useDebouncedValue(text, TYPING_PAUSE_MS);
  const dismissed = useDismissedNudges(scope);
  const toast = useToast();
  const nudges = noteNudges({ text: settled, figureFor, dismissed });
  if (nudges.length === 0) return null;
  return (
    <YStack gap="2">
      {nudges.map((nudge) => (
        <YStack
          key={nudge.kind}
          gap="2"
          padding="2-5"
          borderRadius="xs"
          backgroundColor="surfaceMuted"
          accessibilityLiveRegion="polite"
        >
          <Text color="foreground" fontSize={13} lineHeight="18px">
            {nudge.message}
          </Text>
          <XStack gap="2" flexWrap="wrap">
            {nudge.kind === 'figure' ? (
              <Button
                size="md"
                variant="outlined"
                onPress={() => {
                  onAddFigure(addNotedFigure(nudge.inches));
                  toast('Added under Thickness, as an estimate.');
                }}
              >
                Add it as an estimate
              </Button>
            ) : null}
            <Button size="md" variant="quiet" onPress={() => dismissNudge(scope, nudge.kind)}>
              {nudge.kind === 'figure' ? 'No thanks' : 'Got it'}
            </Button>
          </XStack>
        </YStack>
      ))}
    </YStack>
  );
}
