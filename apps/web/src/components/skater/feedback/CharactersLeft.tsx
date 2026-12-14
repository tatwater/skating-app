import { cn } from '@/lib/utils';

/**
 * **How much room a capped field has left** — a quiet line that stays away until the end is near
 * (`within` characters or fewer left), then counts down: "200 characters left", "1 character left",
 * "0 characters left". Props only, tokens only, nothing of the skater app's: a kit candidate.
 *
 * - **Quiet:** the assist step in `fg3`, figures that don't jitter (`tabular-nums`). It never turns
 *   red; the field's own `maxLength` is what stops the typing, so running out is not an error.
 * - **Polite:** announced as it changes (`aria-live`), never interrupting.
 */
export function CharactersLeft({
  length,
  max,
  within = 200,
  className,
}: {
  /** How many characters the field holds now. */
  length: number;
  /** The field's cap (its `maxLength`). */
  max: number;
  /** How near the end the line appears. */
  within?: number;
  className?: string;
}) {
  const left = Math.max(0, max - length);
  if (left > within) return null;
  return (
    <span
      data-slot="characters-left"
      aria-live="polite"
      className={cn('text-assist leading-none text-fg3 tabular-nums', className)}
    >
      {charactersLeftWords(left)}
    </span>
  );
}

/** "1 character left", "1,200 characters left". */
export function charactersLeftWords(left: number): string {
  return left === 1 ? '1 character left' : `${left.toLocaleString('en-US')} characters left`;
}
