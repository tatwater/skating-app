import {
  cardHazardLabels,
  type HazardType,
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_MORE,
  THIN_ICE_TITLE,
  type ThinIceWarning,
  thinIceNotAllClear,
  thinIcePoints,
  thinIceWarningLead,
} from '@skating/core';
import { openBrowserAsync } from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, type HostInstance, Linking, Modal, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Paragraph, type TamaguiElement, Text, YStack } from 'tamagui';
import { thinIceMarkFor } from '../lib/thinIceView';
import { useUnits } from '../lib/unitsStore';
import { Badge } from './detailUi';

/** Long enough for the page to slide away before the screen reader is sent back to the warning. */
const RETURN_FOCUS_MS = 400;

/**
 * The thin-ice warning on an open report (D502), above anything its author said. Never dismissible,
 * and not an alert: it is part of the report, read in its turn. All of it is the button that opens the
 * long text, which a cold thumb can't miss, with *Why it matters* running on in the line. Core decides
 * when there is one and holds every word.
 */
export function ThinIceBanner({ thin }: { thin: ThinIceWarning }) {
  const units = useUnits();
  const [open, setOpen] = useState(false);
  const banner = useRef<TamaguiElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const timer = setTimeout(() => {
      const host = banner.current as unknown as HostInstance | null;
      if (host) AccessibilityInfo.sendAccessibilityEvent(host, 'focus');
    }, RETURN_FOCUS_MS);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <YStack
      ref={banner}
      padding="3"
      borderRadius="3"
      borderWidth={2}
      borderColor="warning"
      backgroundColor="surfaceMuted"
      opacity="press:0.7"
      onPress={() => setOpen(true)}
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${thinIceWarningLead(thin, units)} ${THIN_ICE_LINE} ${THIN_ICE_MORE}`}
    >
      <Paragraph color="foreground" fontSize={14} lineHeight="20px">
        <Text color="foreground" fontWeight="700">
          {thinIceWarningLead(thin, units)}
        </Text>{' '}
        {THIN_ICE_LINE}{' '}
        <Text color="foreground" fontWeight="700" textDecorationLine="underline">
          {THIN_ICE_MORE}
        </Text>
      </Paragraph>
      <ThinIcePage open={open} onClose={() => setOpen(false)} />
    </YStack>
  );
}

/** The mark on a compact row that isn't a feed card: `Thin ice: 1.5″`. Nothing without a warning. */
export function ThinIceMark({ row }: { row: Parameters<typeof thinIceMarkFor>[0] }) {
  const mark = thinIceMarkFor(row, useUnits());
  return mark ? <Badge tone="warning">{mark}</Badge> : null;
}

/** What else its author marked there that day (D657), on the same rows: the worst named, the rest counted. */
export function HazardMarks({
  row,
}: {
  row: { hazardTypes?: HazardType[]; hazardsUnread?: boolean };
}) {
  return cardHazardLabels(row.hazardTypes, row.hazardsUnread).map((label) => (
    <Badge key={label} tone="warning">
      {label}
    </Badge>
  ));
}

/** In-app first, so a reader comes back to where they were (D76); the phone's own browser if not. */
function openGuide(url: string) {
  openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => {}));
}

/**
 * The long text, as a page over the report: the app's full-screen modal (`sheet/BodyPicker`), which
 * the back button closes. Everything on it is in the app, so it reads with no signal; only the links
 * need one. The title scrolls with the rest and the one fixed thing is *Close*, so large type still
 * leaves room to read.
 */
function ThinIcePage({ open, onClose }: { open: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const units = useUnits();
  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose}>
      <YStack
        flex={1}
        backgroundColor="background"
        paddingTop={insets.top}
        paddingBottom={insets.bottom}
        accessibilityViewIsModal
      >
        <ScrollView contentContainerStyle={{ padding: 16, gap: 18 }}>
          <Text color="foreground" fontSize={22} fontWeight="700" accessibilityRole="header">
            {THIN_ICE_TITLE}
          </Text>
          {thinIcePoints(units).map((point) => (
            <YStack key={point.heading} gap="1">
              <Text color="foreground" fontSize={16} fontWeight="700" accessibilityRole="header">
                {point.heading}
              </Text>
              <Paragraph color="foreground" fontSize={16} lineHeight="23px">
                {point.body}
              </Paragraph>
            </YStack>
          ))}
          <YStack
            padding="3"
            borderRadius="3"
            borderWidth={2}
            borderColor="danger"
            backgroundColor="surfaceMuted"
          >
            <Paragraph color="foreground" fontSize={16} lineHeight="23px" fontWeight="600">
              {THIN_ICE_IF_SOMEONE_GOES_IN}
            </Paragraph>
          </YStack>
          <Paragraph color="foreground" fontSize={16} lineHeight="23px">
            {thinIceNotAllClear(units)}
          </Paragraph>
          <YStack>
            {THIN_ICE_LINKS.map((link) => (
              <YStack
                key={link.url}
                minHeight={52}
                justifyContent="center"
                paddingVertical="2"
                borderTopWidth={1}
                borderTopColor="border"
                opacity="press:0.7"
                accessible
                accessibilityRole="link"
                accessibilityLabel={link.label}
                onPress={() => openGuide(link.url)}
              >
                <Text color="primary" fontSize={16} textDecorationLine="underline">
                  {link.label}
                </Text>
              </YStack>
            ))}
          </YStack>
        </ScrollView>
        <YStack padding="3" borderTopWidth={1} borderTopColor="border">
          <Button size="xl" onPress={onClose}>
            Close
          </Button>
        </YStack>
      </YStack>
    </Modal>
  );
}
