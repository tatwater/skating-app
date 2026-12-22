import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetPanel';

export const HELD_QUESTION = 'Did it hold you?';
export const HELD_ME = 'Held me';
export const DIDNT_HOLD_ME = "Didn't hold me";

/**
 * Whether the ice held them (D195, D500): what happened to the skater, never our word for the ice
 * (D3). One of the two or neither; a click on the one chosen takes it back.
 */
export function HeldChips({
  held,
  onChange,
  required = false,
}: {
  held: boolean | undefined;
  onChange: (held: boolean | undefined) => void;
  /** A spot with no figure is only this word, so the chosen one stays until the other is chosen. */
  required?: boolean;
}) {
  const pick = (next: boolean) => onChange(held === next && !required ? undefined : next);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box and legend fight the chip row.
    <div role="group" aria-label={HELD_QUESTION} className="flex flex-col gap-2">
      <SubLabel>{HELD_QUESTION}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        <SheetChip
          compact
          label={HELD_ME}
          {...(held === true ? { tier: 'solid' as const } : {})}
          onClick={() => pick(true)}
        />
        <SheetChip
          compact
          label={DIDNT_HOLD_ME}
          {...(held === false ? { tier: 'solid' as const } : {})}
          onClick={() => pick(false)}
        />
      </div>
    </div>
  );
}
