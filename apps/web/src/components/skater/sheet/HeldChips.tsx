import { HELD_ANSWERS, HELD_QUESTIONS } from '@skating/core';
import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetPanel';

/**
 * Whether the ice held them (D195, D502): what happened to the skater, never our word for the ice
 * (D3). One of the two or neither; a click on the one chosen takes it back.
 */
export function HeldChips({
  held,
  onChange,
  required = false,
  theirs = false,
  choices = [true, false],
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
  /** A spot with no figure is only this word, so the chosen one stays until the other is (core `heldStays`). */
  required?: boolean;
  /** The spot is somebody else's, who told them of it. */
  theirs?: boolean;
  /** The answers there are, from where they saw it (core `heldChoices`): with none it isn't asked. */
  choices?: readonly boolean[];
}) {
  const whose = theirs ? 'theirs' : 'mine';
  const question = HELD_QUESTIONS[whose];
  if (choices.length === 0) return null;
  const pick = (next: boolean) => onChange(held === next && !required ? undefined : next);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box and legend fight the chip row.
    <div role="group" aria-label={question} data-slot="held" className="flex flex-col gap-2">
      <SubLabel>{question}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        {choices.map((one) => (
          <SheetChip
            key={String(one)}
            compact
            label={HELD_ANSWERS[whose][one ? 'held' : 'didnt']}
            {...(held === one ? { tier: 'solid' as const } : {})}
            onClick={() => pick(one)}
          />
        ))}
      </div>
    </div>
  );
}
