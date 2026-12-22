import { XStack, YStack } from 'tamagui';
import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetSection';

/**
 * *Did it hold you?* (D195, D500), on the quick band and on every reading: what happened to the
 * skater, never our word for the ice (D3). Tapping the answer again takes it back.
 */
export function HeldRow({
  held,
  onChange,
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
}) {
  return (
    <YStack gap="2">
      <SubLabel>Did it hold you?</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        <SheetChip
          label="Held me"
          tier={held === true ? 'solid' : undefined}
          onPress={() => onChange(held === true ? undefined : true)}
        />
        <SheetChip
          label="Didn't hold me"
          tier={held === false ? 'solid' : undefined}
          onPress={() => onChange(held === false ? undefined : false)}
        />
      </XStack>
    </YStack>
  );
}
