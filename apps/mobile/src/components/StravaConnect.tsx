import { api } from '@skating/convex/api';
import {
  OAUTH_REASON_PARAM,
  OAUTH_RESULT_COPY,
  OAUTH_RESULT_PARAM,
  STRAVA_ATTRIBUTION,
  STRAVA_BRAND_COLOR,
  STRAVA_CONNECT_EXPLAINER,
  STRAVA_CONNECT_LABEL,
  STRAVA_CONNECTED_LABEL,
  STRAVA_DISCONNECT_LABEL,
  STRAVA_GATE_WORDS,
  STRAVA_UNCONFIGURED_NOTE,
  STRAVA_VIEW_LABEL,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { useIsLeaving } from './LeavingNotice';
import { useToast } from './Toast';

/**
 * The Strava connect control (Phase 08 / L7 brand kit).
 *
 * The flow is: mint a state nonce server-side → open Strava's consent page in the **system browser**
 * (not a webview — OAuth in an embedded webview is both a phishing surface and increasingly refused
 * by providers) → Strava redirects to our Convex `.site` callback → the callback burns the nonce,
 * stores the tokens, and bounces back into the app via a deep link.
 *
 * The copy states what the integration does and doesn't do before the consent screen appears: we push
 * your own skates to your own account, and we never read anything back. That's the legal shape of the
 * integration (L7), not a reassurance we invented.
 */
export function StravaConnect() {
  const status = useQuery(api.strava.connectionStatus, {});
  const beginConnect = useMutation(api.strava.beginConnect);
  const disconnect = useMutation(api.strava.disconnect);
  const [busy, setBusy] = useState(false);
  const leaving = useIsLeaving();
  const toast = useToast();

  if (status === undefined) return null;
  // Connecting is a contribution path (it exists to push skates); `strava.beginConnect` refuses while
  // a deletion is pending. An *existing* connection still renders, because disconnecting stays open —
  // unlinking your Strava on the way out is exactly the kind of thing this window is for.
  if (leaving && !status.connected) return null;

  if (!status.configured) {
    return (
      <Paragraph color="foregroundMuted" fontSize={12}>
        {STRAVA_UNCONFIGURED_NOTE}
      </Paragraph>
    );
  }

  // The Strava gate (D481): not invited and not connected reads coming soon, with no button. An
  // existing connection below keeps its Disconnect, invited or not.
  if (!status.connected && !status.invited) {
    return (
      <YStack gap="2">
        <Text color="foregroundMuted">{STRAVA_GATE_WORDS.soonBadge}</Text>
        <Paragraph color="foregroundMuted" fontSize={12}>
          {STRAVA_GATE_WORDS.soonBody}
        </Paragraph>
      </YStack>
    );
  }

  async function connect() {
    setBusy(true);
    try {
      // This URL is OURS (`/strava/start`), not Strava's: it binds the flow to this browser session
      // with a cookie before forwarding to Strava, which is what stops someone else's consent from
      // being attached to this account (see `core/oauthSession.ts`).
      const { connectUrl } = await beginConnect({
        // Where the callback sends the browser once it's done — straight back into the app.
        redirectTo: Linking.createURL('/settings'),
      });
      const result = await WebBrowser.openAuthSessionAsync(
        connectUrl,
        Linking.createURL('/settings'),
      );
      // What the callback sent back: a refusal there (the gate's, if the invitation was withdrawn
      // while they were at Strava) is a toast too.
      if (result.type === 'success') {
        const said = Linking.parse(result.url).queryParams ?? {};
        if (said[OAUTH_RESULT_PARAM] === 'failed') {
          toast(
            said[OAUTH_REASON_PARAM] === 'invite'
              ? STRAVA_GATE_WORDS.notInvited
              : OAUTH_RESULT_COPY.failed.title,
          );
        }
      }
    } catch (error) {
      // A refusal (the Strava gate's, say) reaches a toast, in the server's words (D268).
      toast(
        error instanceof ConvexError && typeof error.data === 'string'
          ? error.data
          : 'Strava didn’t answer. Try again in a moment.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (status.connected) {
    return (
      <YStack gap="2">
        <XStack justifyContent="space-between" alignItems="center">
          <Text color="foreground">{STRAVA_CONNECTED_LABEL}</Text>
          <Button size="sm" variant="quiet" disabled={busy} onPress={() => disconnect()}>
            {STRAVA_DISCONNECT_LABEL}
          </Button>
        </XStack>
        {status.stravaUrl !== null && (
          // Strava's own words for the way to their account, bold and underlined (its guidelines).
          <Text
            color="foreground"
            fontWeight="700"
            textDecorationLine="underline"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(status.stravaUrl as string)}
          >
            {STRAVA_VIEW_LABEL}
          </Text>
        )}
        <Paragraph color="foregroundMuted" fontSize={11}>
          {STRAVA_ATTRIBUTION}
        </Paragraph>
      </YStack>
    );
  }

  return (
    <YStack gap="2">
      <Paragraph color="foregroundMuted" fontSize={12}>
        {STRAVA_CONNECT_EXPLAINER}
      </Paragraph>
      <Button
        size="lg"
        backgroundColor={STRAVA_BRAND_COLOR}
        color="#fff"
        disabled={busy}
        onPress={connect}
        accessibilityLabel={STRAVA_CONNECT_LABEL}
      >
        {busy ? 'Opening Strava…' : STRAVA_CONNECT_LABEL}
      </Button>
      <Paragraph color="foregroundMuted" fontSize={11}>
        {STRAVA_ATTRIBUTION}
      </Paragraph>
    </YStack>
  );
}
