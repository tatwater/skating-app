import { SheetChip } from './SheetChip';
import { SubLabel } from './SheetPanel';

/** One question and its chips, named for a reader as a group. */
export function AnswerRow<T extends string>({
  question,
  options,
  labels,
  chosen,
  onPick,
  describedBy,
}: {
  question: string;
  options: readonly T[];
  labels: Record<T, string>;
  chosen: (option: T) => boolean;
  onPick: (option: T) => void;
  /** The id of words on the page that belong to the question. */
  describedBy?: string;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box and legend fight the chip row.
    <div
      role="group"
      aria-label={question}
      {...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {})}
      className="flex flex-col gap-2"
    >
      <SubLabel>{question}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <SheetChip
            key={option}
            compact
            label={labels[option]}
            {...(chosen(option) ? { tier: 'solid' as const } : {})}
            onClick={() => onPick(option)}
          />
        ))}
      </div>
    </div>
  );
}
