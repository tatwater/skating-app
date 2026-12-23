import { ACCIDENT_QUESTIONS } from '@skating/core';
import { Text, XStack } from 'tamagui';
import { SheetChip } from './sheet/SheetChip';

/**
 * *Someone went through the ice* · *Add* (D503): one quiet row, on the report sheet under *How was it?*
 * and nowhere else. An accident is part of a report, never a way to start one.
 */
export function AccidentRow({ onAdd }: { onAdd: () => void }) {
  return (
    <XStack
      alignItems="center"
      gap="2"
      minHeight={44}
      paddingHorizontal={12}
      paddingVertical={4}
      opacity="press:0.7"
      onPress={onAdd}
      accessibilityRole="button"
      accessibilityLabel={`${ACCIDENT_QUESTIONS.row}: ${ACCIDENT_QUESTIONS.add}`}
    >
      <Text color="foregroundMuted" fontSize={13.5} flex={1}>
        {ACCIDENT_QUESTIONS.row}
      </Text>
      <SheetChip compact label={ACCIDENT_QUESTIONS.add} onPress={onAdd} />
    </XStack>
  );
}
