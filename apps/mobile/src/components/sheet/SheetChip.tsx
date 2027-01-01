import {
  type ChipField,
  type ChipTier,
  chipOfOption,
  type ReportSheetState,
  type SheetFieldKey,
} from '@skating/core';
import type { ReactNode } from 'react';
import { Text, XStack, YStack } from 'tamagui';

/**
 * The sheet's chip (A10 / D188, re-skinned A10-6 / D206), in its three tiers. The tier is whose
 * words the value came from, and the drawing says so without a legend — and without a color,
 * because color on this sheet is rationed by meaning (D206):
 *
 * - **solid** — the author tapped it: **inverted ink**, the foreground as fill, the background as
 *   text.
 * - **extracted** — read from the author's own writing (A10-4): the same inversion, weaker — the
 *   muted foreground as fill — with a ✎. Pre-selected, but visibly less than a tap (founder call
 *   2026-09-23).
 * - **ghost** — someone else implied it: a dashed outline and a leading `+`, muted. An offer.
 * - **danger** — *don't go* (D190), the one chip that wears red: its outline until it is tapped, then
 *   its fill. Its words stay in ink, since the red is too dark to read on the dark theme.
 *
 * Two pixels of radius, one hairline, at least 32 dp tall (more with large text) so a row stays tappable while more chips fit.
 * One component for every chip row on the sheet, so the tiers cannot drift between sections.
 */
export function SheetChip({
  label,
  tier,
  onPress,
  onLongPress,
  danger = false,
  compact = false,
  disabled = false,
  assumed = false,
  trailing,
  spoken,
}: {
  label: string;
  /** `undefined` = an unselected, plain option (the row's own vocabulary, nobody suggested it). */
  tier?: ChipTier;
  onPress: () => void;
  onLongPress?: () => void;
  /** The warning treatment — *don't go* (D190). */
  danger?: boolean;
  compact?: boolean;
  /** Not on offer, and still drawn: faded and struck through, with the reason beside the row. */
  disabled?: boolean;
  /** Selected, and not by them: the weaker fill, without the ✎. The words beside the row say why. */
  assumed?: boolean;
  /** A small mark after the label — the `where` a chip carries. */
  trailing?: ReactNode;
  /** What that mark says, for somebody who hears the chip: the mark itself is only drawn. */
  spoken?: string | undefined;
}) {
  const selected = tier === 'solid' || tier === 'extracted';
  const heard = spoken === undefined ? label : `${label}, ${spoken}`;
  const look = assumed ? 'extracted' : tier;
  const fill =
    look === 'solid'
      ? danger
        ? 'danger'
        : 'foreground'
      : look === 'extracted'
        ? 'foregroundMuted'
        : 'transparent';
  const border =
    look === 'solid'
      ? danger
        ? 'danger'
        : 'foreground'
      : look === 'extracted'
        ? 'foregroundMuted'
        : look === 'ghost'
          ? 'borderStrong'
          : danger
            ? 'danger'
            : 'border';
  const color =
    look === 'solid'
      ? danger
        ? 'dangerForeground'
        : 'background'
      : look === 'extracted'
        ? 'background'
        : look === 'ghost'
          ? 'foregroundMuted'
          : 'foreground';
  return (
    <XStack
      borderWidth={1}
      borderStyle={tier === 'ghost' ? 'dashed' : 'solid'}
      borderColor={border}
      backgroundColor={fill}
      borderRadius="xs"
      minHeight={compact ? 26 : 32}
      paddingVertical={2}
      paddingHorizontal={compact ? 9 : 11}
      alignItems="center"
      gap={5}
      opacity={disabled ? 0.65 : 'press:0.7'}
      onPress={disabled ? undefined : onPress}
      onLongPress={disabled ? undefined : onLongPress}
      // With no press to take, only this keeps it in a screen reader's path.
      accessible={disabled ? true : undefined}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={
        tier === 'ghost'
          ? `${heard}, suggested`
          : tier === 'extracted'
            ? `${heard}, from your writing`
            : heard
      }
    >
      {tier === 'ghost' ? (
        <Text color="foregroundMuted" fontSize={compact ? 12 : 13}>
          +
        </Text>
      ) : null}
      <Text
        color={color}
        fontSize={compact ? 12 : 13.5}
        fontWeight={selected ? '600' : '500'}
        textDecorationLine={disabled ? 'line-through' : 'none'}
      >
        {label}
      </Text>
      {trailing}
      {tier === 'extracted' ? (
        <Text color={color} opacity={0.7} fontSize={10} accessibilityElementsHidden>
          ✎
        </Text>
      ) : null}
    </XStack>
  );
}

/**
 * A row of chips over one reducer field: the field's own vocabulary as plain options, with the
 * reducer's chips (ghosts, extractions, the author's taps) drawn in their tiers on top. Tapping a
 * selected chip deselects it; tapping anything else selects it. The order is the vocabulary's,
 * never a suggestion's — nothing reorders (D187).
 */
export function ChipRow<K extends SheetFieldKey, V extends string>({
  sheet,
  field,
  options,
  label,
  onSelect,
  onDeselect,
  danger,
  children,
  trailing,
  spoken,
}: {
  sheet: ReportSheetState;
  field: K;
  options: readonly V[];
  label: (value: V) => string;
  onSelect: (value: V) => void;
  onDeselect: (key: string) => void;
  /** Which option wears the warning treatment. */
  danger?: V;
  /** Rendered after the row — a where affordance, a helper line. */
  children?: ReactNode;
  /** A mark after a selected chip's label, by its key (the `where` it carries). */
  trailing?: (key: string) => ReactNode;
  /** What a screen reader hears after a selected chip's label. */
  spoken?: (value: V) => string | undefined;
}) {
  const chips = (sheet.fields[field] as ChipField<unknown>).chips;
  return (
    <YStack gap="2">
      <XStack gap={6} flexWrap="wrap">
        {options.map((option) => {
          const chip = chipOfOption(chips, option);
          const tier = chip?.tier;
          const selected = tier === 'solid' || tier === 'extracted';
          return (
            <SheetChip
              key={option}
              label={label(option)}
              tier={tier}
              danger={danger === option}
              trailing={selected && trailing ? trailing(option) : undefined}
              spoken={selected ? spoken?.(option) : undefined}
              onPress={() => (selected ? onDeselect(option) : onSelect(option))}
            />
          );
        })}
      </XStack>
      {children}
    </YStack>
  );
}
