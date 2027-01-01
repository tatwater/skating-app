import { type HazardDraft, spotSizeWords } from '@skating/core';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { useUnits } from '../lib/unitsStore';
import { resizeMark, type WhereAsk, whereAskWords, whereFromDraft } from '../lib/whereDraw';

/**
 * The map's bar while the report sheet has asked it where something was (`whereDraw`): the question, what to
 * tap, how much water for what goes on the map as a hazard, and *Done*. *Cancel* leaves the report as it was.
 */
export function WhereMarkBar({
  ask,
  draft,
  onResize,
  onCancel,
  onDone,
}: {
  ask: WhereAsk;
  draft: HazardDraft;
  onResize: (draft: HazardDraft) => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const units = useUnits();
  const marked = whereFromDraft(ask, draft) !== null;
  const radius = draft.geometryKind === 'point_radius' ? draft.radiusMeters : 0;
  const smaller = resizeMark(draft, -1);
  const bigger = resizeMark(draft, 1);
  const step = (label: string, sign: string, next: HazardDraft) => {
    const end = next.geometryKind === 'point_radius' && next.radiusMeters === radius;
    return (
      <Button
        size="xl"
        accessibilityLabel={label}
        disabled={end}
        opacity={end ? 0.5 : 1}
        onPress={() => onResize(next)}
      >
        {sign}
      </Button>
    );
  };
  return (
    <YStack
      position="absolute"
      bottom={0}
      left={0}
      right={0}
      zIndex={35}
      backgroundColor="surface"
      borderTopWidth={1}
      borderTopColor="border"
      padding="3"
      gap="2"
    >
      <XStack justifyContent="space-between" alignItems="center" gap="2">
        <Text color="foreground" fontWeight="700" flex={1}>
          {ask.question}
        </Text>
        <Button size="sm" variant="quiet" onPress={onCancel}>
          Cancel
        </Button>
      </XStack>
      <Paragraph color="foregroundMuted" fontSize={13} accessibilityLiveRegion="polite">
        {whereAskWords(ask, draft)}
      </Paragraph>
      {marked && ask.type !== undefined ? (
        <XStack gap="2" alignItems="center">
          {step('Smaller', '−', smaller)}
          <Text
            color="foreground"
            fontSize={13}
            flex={1}
            textAlign="center"
            accessibilityLiveRegion="polite"
          >
            {spotSizeWords(radius, units)}
          </Text>
          {step('Bigger', '+', bigger)}
        </XStack>
      ) : null}
      <Button
        size="hazard"
        backgroundColor={marked ? 'primary' : undefined}
        color={marked ? 'primaryForeground' : undefined}
        opacity={marked ? 1 : 0.5}
        disabled={!marked}
        onPress={onDone}
      >
        Done
      </Button>
    </YStack>
  );
}
