import { api } from '@skating/convex/api';
import { WATCH_MAKERS, type WatchMakerId } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import {
  connectedSince,
  showWatchRow,
  WATCH_SETTINGS_WORDS as W,
  WATCH_SERVICE,
} from '../lib/watchSkates';
import { useToast } from './Toast';

/**
 * A watch maker's row in Settings (B09 §8, §11): whether the person's account at the maker is
 * connected, since when, and a way to disconnect. Connecting happens on the website, never here:
 * the maker's sign-in returns to the website, where the phone's person may not be signed in, so the
 * row says where to go instead.
 *
 * Shown only to someone connected or who may connect now; anyone else, an uninvited person among
 * them, sees what the phone showed before, which is nothing. Words follow the website's row.
 */
export function WatchConnection({ provider }: { provider: WatchMakerId }) {
  const status = useQuery(api.connections.status, { provider });
  const disconnect = useMutation(api.connections.disconnect);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  if (!showWatchRow(status) || !status) return null;
  const { brand } = WATCH_MAKERS[provider];
  const service = WATCH_SERVICE[provider];

  const confirmDisconnect = () =>
    Alert.alert(W.disconnectTitle(service.name), W.disconnectBody, [
      { text: W.keep, style: 'cancel' },
      {
        text: W.disconnect,
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          disconnect({ provider })
            .catch((error: unknown) =>
              // A refusal reaches a toast, in the server's words (D268).
              toast(
                error instanceof ConvexError && typeof error.data === 'string'
                  ? error.data
                  : W.disconnectFailed,
              ),
            )
            .finally(() => setBusy(false));
        },
      },
    ]);

  return (
    <YStack gap="2">
      <XStack justifyContent="space-between" alignItems="center" gap="2">
        <YStack flex={1} gap="0-5">
          <Text color="foreground">{service.name}</Text>
          <Text color="foregroundMuted" fontSize={12}>
            {status.connected
              ? status.connectedAt !== null
                ? connectedSince(status.connectedAt)
                : W.connected
              : W.notConnected}
          </Text>
        </YStack>
        {status.connected ? (
          <Button size="sm" variant="quiet" disabled={busy} onPress={confirmDisconnect}>
            {busy ? W.disconnecting : W.disconnect}
          </Button>
        ) : null}
      </XStack>
      <Paragraph color="foregroundMuted" fontSize={12}>
        {status.connected ? W.connectedBody(brand) : W.notConnectedBody(brand)}
      </Paragraph>
      {status.connected ? null : (
        <Paragraph color="foregroundMuted" fontSize={12}>
          {W.connectOnWeb}
        </Paragraph>
      )}
      <Paragraph color="foregroundMuted" fontSize={11}>
        {service.trademark}
      </Paragraph>
    </YStack>
  );
}
