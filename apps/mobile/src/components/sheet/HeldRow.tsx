import { XStack, YStack } from 'tamagui';
import { tapHeld } from '../../lib/thinIceSheet';
import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetSection';

/**
 * *Did it hold you?* (D195, D502), on the quick band and on every reading: what happened to the
 * skater, never our word for the ice (D3). Tapping the answer again takes it back, except on a spot
 * with no number, which is only this word: there the chosen one stays until the other is chosen.
 */
export function HeldRow({
  held,
  onChange,
  required = false,
  theirs = false,
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
  required?: boolean;
  /** The spot is somebody else's, who told them of it. */
  theirs?: boolean;
}) {
  const pick = (next: boolean) => onChange(tapHeld(held, next, required));
  return (
    <YStack gap="2">
      <SubLabel>{theirs ? 'Did it hold them?' : 'Did it hold you?'}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        <SheetChip
          label={theirs ? 'Held them' : 'Held me'}
          tier={held === true ? 'solid' : undefined}
          onPress={() => pick(true)}
        />
        <SheetChip
          label={theirs ? "Didn't hold them" : "Didn't hold me"}
          tier={held === false ? 'solid' : undefined}
          onPress={() => pick(false)}
        />
      </XStack>
    </YStack>
  );
}
