import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetPanel';

export const HELD_QUESTION = 'Did it hold you?';
export const HELD_ME = 'Held me';
export const DIDNT_HOLD_ME = "Didn't hold me";
/** The same, of someone else's spot. */
export const HELD_THEM = 'Held them';
export const DIDNT_HOLD_THEM = "Didn't hold them";

/**
 * Whether the ice held them (D195, D502): what happened to the skater, never our word for the ice
 * (D3). One of the two or neither; a click on the one chosen takes it back.
 */
export function HeldChips({
  held,
  onChange,
  required = false,
  theirs = false,
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
  /** A spot with no figure is only this word, so the chosen one stays until the other is chosen. */
  required?: boolean;
  /** The spot is somebody else's, who told them of it. */
  theirs?: boolean;
}) {
  const question = theirs ? 'Did it hold them?' : HELD_QUESTION;
  const pick = (next: boolean) => onChange(held === next && !required ? undefined : next);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box and legend fight the chip row.
    <div role="group" aria-label={question} className="flex flex-col gap-2">
      <SubLabel>{question}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        <SheetChip
          compact
          label={theirs ? HELD_THEM : HELD_ME}
          {...(held === true ? { tier: 'solid' as const } : {})}
          onClick={() => pick(true)}
        />
        <SheetChip
          compact
          label={theirs ? DIDNT_HOLD_THEM : DIDNT_HOLD_ME}
          {...(held === false ? { tier: 'solid' as const } : {})}
          onClick={() => pick(false)}
        />
      </div>
    </div>
  );
}
