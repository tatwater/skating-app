import { HELD_ANSWERS, HELD_QUESTIONS } from '@skating/core';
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
  choices = [true, false],
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
  required?: boolean;
  /** The spot is somebody else's, who told them of it. */
  theirs?: boolean;
  /** The answers there are, from where they saw it (core `heldChoices`): with none it isn't asked. */
  choices?: readonly boolean[];
}) {
  const whose = theirs ? 'theirs' : 'mine';
  if (choices.length === 0) return null;
  const pick = (next: boolean) => onChange(tapHeld(held, next, required));
  return (
    <YStack gap="2">
      <SubLabel>{HELD_QUESTIONS[whose]}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {choices.map((one) => (
          <SheetChip
            key={String(one)}
            label={HELD_ANSWERS[whose][one ? 'held' : 'didnt']}
            tier={held === one ? 'solid' : undefined}
            onPress={() => pick(one)}
          />
        ))}
      </XStack>
    </YStack>
  );
}
