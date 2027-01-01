import {
  type ChipField,
  type ChipTier,
  chipOfOption,
  type ReportSheetState,
  type SheetFieldKey,
} from '@skating/core';
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';

/**
 * The sheet's chip on web (A10-5, re-skinned A10-6 / D206), in the three tiers mobile draws
 * (A10-3 / D188). The tier is whose words the value came from, and the drawing says so without a
 * legend — and without a color, because color on this sheet is rationed by meaning (D206):
 *
 * - **solid** — the author clicked it: **inverted ink**, the foreground as fill, the background as
 *   text. Black and white carry the form.
 * - **extracted** — read from the author's own writing (A10-4): the *same inversion, weaker* — the
 *   muted foreground as fill — with a ✎. Pre-selected, so it draws as a selection, but visibly
 *   less than a click (founder call 2026-09-23: a less-strong selected, never a different style).
 * - **ghost** — someone else implied it: a dashed outline and a leading `+`, muted. Reads as an
 *   offer, never as a fill; a click makes it solid.
 * - *Don't go* (D190) is one more chip here: only the feed colors it (Review 4).
 *
 * Two pixels of radius, one hairline: blocky, as the rest of the sheet. Deliberately not the shadcn
 * `Toggle`: three tiers and an offerable state are more than `pressed` can say.
 */
export function SheetChip({
  label,
  tier,
  onClick,
  compact = false,
  title,
  tip,
  trailing,
  spoken,
  emphasis = false,
  onPoint,
  unavailable = false,
  assumed = false,
  describedBy,
}: {
  label: string;
  /** `undefined` = an unselected, plain option (the row's own vocabulary, nobody suggested it). */
  tier?: ChipTier;
  onClick: () => void;
  compact?: boolean;
  title?: string;
  /** What the chip would need a helper line to explain, as the one tooltip style (Review 3). */
  tip?: string;
  /** A small mark after the label — the `where` a chip carries, drawn by the caller. */
  trailing?: ReactNode;
  /** What that mark says, for somebody who hears the chip: the mark itself is only drawn. */
  spoken?: string | undefined;
  /** The chip a where question is open for: ice corner brackets, so the question and its chip read as one. */
  emphasis?: boolean;
  /**
   * Pointing at the chip begins (`true`) and ends (`false`) — a hover, or the keyboard's focus, so a
   * keyboard sees what a mouse sees. A chip that names a pin on the map lights it with this.
   */
  onPoint?: (pointing: boolean) => void;
  /**
   * An option these answers don't allow: dim and dashed, still reachable by Tab, and a click does
   * nothing. Say why in words on the page and point `describedBy` at them; a tooltip isn't enough.
   */
  unavailable?: boolean;
  /**
   * Selected, and not by them: their other answers set it. It wears the weaker fill, without the ✎
   * that says it came from their writing. Say so in words too, and point `describedBy` at them.
   */
  assumed?: boolean;
  /** The id of the words that explain the chip. */
  describedBy?: string;
}) {
  const selected = tier === 'solid' || tier === 'extracted';
  const heard = spoken === undefined ? label : `${label}, ${spoken}`;
  const chip = (
    <button
      type="button"
      onClick={unavailable ? undefined : onClick}
      {...(unavailable ? { 'aria-disabled': true } : {})}
      {...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {})}
      {...(onPoint !== undefined
        ? {
            onPointerEnter: () => onPoint(true),
            onPointerLeave: () => onPoint(false),
            onFocus: () => onPoint(true),
            onBlur: () => onPoint(false),
          }
        : {})}
      aria-pressed={selected}
      {...(title !== undefined ? { title } : {})}
      aria-label={
        tier === 'ghost'
          ? `${heard}, suggested`
          : tier === 'extracted'
            ? `${heard}, from your writing`
            : heard
      }
      data-attr="sheet-chip"
      data-tier={tier}
      {...(assumed ? { 'data-assumed': '' } : {})}
      className={cn(
        'relative inline-flex cursor-pointer items-center gap-(--space-1_5) rounded-control border border-solid font-(family-name:--family-sans) outline-none',
        'transition-[background-color,color] duration-(--duration-fast) ease-standard focus-visible:shadow-focus',
        // Under a finger, tall enough to press. A name longer than the row wraps rather than spills.
        'max-w-full py-(--space-0_5) text-left leading-snug',
        compact
          ? 'min-h-6.5 px-(--space-2) text-assist in-data-phone:min-h-9 in-data-phone:px-(--space-2_5) pointer-coarse:min-h-9'
          : 'min-h-7.5 px-(--space-2_5) text-row in-data-phone:min-h-10 pointer-coarse:min-h-10',
        tier === 'solid' && !assumed && 'border-fg bg-fg text-bg',
        (tier === 'extracted' || (tier === 'solid' && assumed)) && 'border-fg2 bg-fg2 text-bg',
        tier === 'ghost' && 'border-dashed border-line2 bg-transparent text-fg2',
        tier === undefined &&
          (unavailable
            ? 'cursor-not-allowed border-dashed border-line bg-transparent text-fg3 line-through'
            : 'border-line2 bg-transparent text-fg1 hover:bg-lift-08'),
        emphasis && 'shadow-[0_0_0_1px_var(--color-acc)]',
      )}
    >
      {tier === 'ghost' ? (
        <span aria-hidden className="text-fg3">
          +
        </span>
      ) : null}
      {label}
      {trailing}
      {tier === 'extracted' ? (
        <span aria-hidden className="text-[0.625rem] opacity-70">
          ✎
        </span>
      ) : null}
    </button>
  );
  if (tip === undefined) return chip;
  return (
    <Tooltip>
      <TooltipTrigger render={chip} />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A row of chips over one reducer field: the field's own vocabulary as plain options, with the
 * reducer's chips (ghosts, extractions, the author's clicks) drawn in their tiers on top. Clicking
 * a selected chip deselects it; clicking anything else selects it. The order is the vocabulary's,
 * never a suggestion's — nothing reorders (D187).
 */
export function ChipRow<K extends SheetFieldKey, V extends string>({
  sheet,
  field,
  options,
  label,
  onSelect,
  onDeselect,
  children,
  trailing,
  spoken,
  emphasisKey,
  bare = false,
}: {
  sheet: ReportSheetState;
  field: K;
  options: readonly V[];
  label: (value: V) => string;
  onSelect: (value: V) => void;
  onDeselect: (key: string) => void;
  /** Rendered after the row — a where affordance, a helper line. */
  children?: ReactNode;
  /** A mark after a selected chip's label, by its key (the `where` it carries). */
  trailing?: (key: string) => ReactNode;
  /** What a screen reader hears after a selected chip's label. */
  spoken?: (value: V) => string | undefined;
  /** The chip a where question is open for. */
  emphasisKey?: string | null;
  /** The chips alone, no row around them — for a caller that sets two fields in one row. */
  bare?: boolean;
}) {
  const chips = (sheet.fields[field] as ChipField<unknown>).chips;
  const items = options.map((option) => {
    const chip = chipOfOption(chips, option);
    const tier = chip?.tier;
    const selected = tier === 'solid' || tier === 'extracted';
    return (
      <SheetChip
        key={option}
        label={label(option)}
        {...(tier !== undefined ? { tier } : {})}
        emphasis={emphasisKey === option}
        {...(selected && trailing ? { trailing: trailing(option) } : {})}
        {...(selected && spoken?.(option) !== undefined ? { spoken: spoken(option) } : {})}
        onClick={() => (selected ? onDeselect(option) : onSelect(option))}
      />
    );
  });
  if (bare) return <>{items}</>;
  return (
    <div className="flex flex-col gap-(--space-2)">
      <div className="flex flex-wrap gap-(--space-1_5)">{items}</div>
      {children}
    </div>
  );
}
