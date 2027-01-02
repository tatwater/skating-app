import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCircleInfo } from '@fortawesome/sharp-light-svg-icons';
import type { WordChip } from '@skating/core';
import { type ReactNode, useState } from 'react';
import { H4, Paragraph, Spinner, Text, useTheme, XStack, YStack } from 'tamagui';

/**
 * Small shared Tamagui pieces for the map detail drawers (§6) — the mobile analog of web's
 * `DrawerStates` + the badge/section helpers, themed via `@skating/design` tokens (D7/D34).
 */

/** Loading state while a detail query resolves. */
export function DetailLoading() {
  return (
    <YStack padding="4" alignItems="center">
      <Spinner color="primary" />
    </YStack>
  );
}

/** Friendly not-found / removed state (distinct from a blank), mirroring web's `UnavailableState`. */
export function Unavailable({ title, message }: { title: string; message: string }) {
  return (
    <YStack gap="2" padding="2">
      <H4 color="foreground">{title}</H4>
      <Paragraph color="foregroundMuted">{message}</Paragraph>
    </YStack>
  );
}

/** A labeled section block. */
export function Section({
  label,
  about,
  children,
}: {
  label: string;
  /** An (i) beside the label: a tap puts its words under it, and a second takes them away, as a chip's does. */
  about?: { label: string; words: string };
  children: ReactNode;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const heading = (
    <Text color="foregroundMuted" fontSize={11} letterSpacing={1.5} textTransform="uppercase">
      {label}
    </Text>
  );
  return (
    <YStack gap="1-5">
      {about === undefined ? (
        heading
      ) : (
        <XStack gap="1-5" alignItems="center">
          {heading}
          <YStack
            onPress={() => setOpen(!open)}
            hitSlop={16}
            accessible
            accessibilityRole="button"
            accessibilityLabel={about.label}
            accessibilityState={{ expanded: open }}
          >
            <FontAwesomeIcon
              icon={faCircleInfo}
              size={12}
              // An SVG knows nothing of theme tokens.
              {...(theme.foregroundMuted?.val ? { color: theme.foregroundMuted.val } : {})}
            />
          </YStack>
        </XStack>
      )}
      {about !== undefined && open ? <Meaning>{about.words}</Meaning> : null}
      {children}
    </YStack>
  );
}

/** What a tap asked about, said aloud as it comes up. */
function Meaning({ children }: { children: string }) {
  return (
    <Paragraph color="foreground" fontSize={14} lineHeight="20px" accessibilityLiveRegion="polite">
      {children}
    </Paragraph>
  );
}

/**
 * An outline pill (chip). `tone="solid"` renders the filled variant used for skate quality;
 * `tone="danger"` the warning fill an author's "Don't go" wears (A10 / D190, D3); `tone="warning"`
 * the thin-ice mark (D502).
 */
export function Badge({
  children,
  tone = 'outline',
  dotted = false,
}: {
  children: ReactNode;
  tone?: 'outline' | 'solid' | 'danger' | 'warning';
  /** A dotted rule under the words: pressed, they say more. */
  dotted?: boolean;
}) {
  const fill = {
    outline: 'transparent',
    solid: 'primary',
    danger: 'danger',
    warning: 'warning',
  } as const;
  const text = {
    outline: 'foreground',
    solid: 'primaryForeground',
    danger: 'dangerForeground',
    warning: 'warningForeground',
  } as const;
  return (
    <XStack
      borderWidth={1}
      borderColor={tone === 'outline' ? 'border' : fill[tone]}
      backgroundColor={fill[tone]}
      borderRadius="4"
      paddingHorizontal="2-5"
      paddingVertical="1"
      alignSelf="flex-start"
    >
      <Text
        color={text[tone]}
        fontSize={12}
        {...(dotted
          ? { textDecorationLine: 'underline' as const, textDecorationStyle: 'dotted' as const }
          : {})}
      >
        {children}
      </Text>
    </XStack>
  );
}

/**
 * Chips that can say what they mean: a tap on one with a `meaning` puts it under the row, and a second tap
 * takes it away. One without reads as an ordinary chip. The dotted rule marks the difference.
 */
export function ExplainedChips({
  chips,
}: {
  chips: readonly Pick<WordChip, 'text' | 'meaning'>[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const meaning = chips.find((chip) => chip.text === open)?.meaning;
  return (
    <YStack gap="1-5">
      <XStack gap="1-5" flexWrap="wrap">
        {chips.map(({ text, meaning }) =>
          meaning === undefined ? (
            <Badge key={text}>{text}</Badge>
          ) : (
            <YStack
              key={text}
              onPress={() => setOpen(open === text ? null : text)}
              hitSlop={8}
              accessible
              accessibilityRole="button"
              accessibilityState={{ expanded: open === text }}
            >
              <Badge dotted>{text}</Badge>
            </YStack>
          ),
        )}
      </XStack>
      {meaning !== undefined ? <Meaning>{meaning}</Meaning> : null}
    </YStack>
  );
}
