import { api } from '@skating/convex/api';
import { isLeaving } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { useState } from 'react';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { TextArea } from './ThemedInputs';

/** Whether the current user is at least a moderator (D37). Read-only chrome only — see below. */
export function useIsModerator(): boolean {
  const profile = useQuery(api.profiles.current, {});
  return profile?.role === 'moderator' || profile?.role === 'admin';
}

/**
 * Whether the current user may take a moderator **action** — the role, and not being mid-deletion.
 *
 * Mirrors the server's `requireRole` / `requireContributorRole` split: a departing operator keeps
 * privileged *reads* and loses every privileged *write*, so a control that submits has to ask this
 * rather than {@link useIsModerator}. Otherwise the app offers a takedown button that the server now
 * refuses, which is the failure the "hide exactly what the server blocks" rule exists to prevent.
 */
export function useCanModerate(): boolean {
  const profile = useQuery(api.profiles.current, {});
  const hasRole = profile?.role === 'moderator' || profile?.role === 'admin';
  return hasRole && !isLeaving(profile);
}

/** What happens to the flags on it, in the web box's words. */
const FLAGS =
  'Any flags open on it are closed, and whoever sent them is told. One you sent yourself stays open for another moderator.';

/**
 * Role-gated inline moderator takedown (D32/D37) — hide/remove a visible report/comment with a
 * required reason (audited). Renders nothing for non-moderators. The full queue + restore live in
 * Phase 07's `/admin`.
 */
export function ModeratorActions({
  targetType,
  targetId,
  label = 'Moderate',
}: {
  targetType: 'report' | 'post' | 'comment';
  targetId: string;
  /** The trigger's text — set when two of these sit side by side (a Report and its Post). */
  label?: string;
}) {
  const canModerate = useCanModerate();
  const setStatus = useMutation(api.moderation.setModerationStatus);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  // The action gate, not the chrome gate — see `useCanModerate`.
  if (!canModerate) return null;

  if (!open) {
    return (
      <Button size="sm" variant="quiet" onPress={() => setOpen(true)}>
        {label}
      </Button>
    );
  }

  const act = async (status: 'hidden' | 'removed') => {
    if (!reason.trim()) return;
    await setStatus({ targetType, targetId, status, reason: reason.trim() });
    setOpen(false);
    setReason('');
  };

  // A post's author is told by the reports it takes down, so of one with none in it nobody is.
  const told =
    targetType === 'post'
      ? 'If there are reports in it, their author is told too, but not who did it or why.'
      : 'Its author is told too, but not who did it or why.';

  return (
    <YStack
      gap="2"
      padding="2"
      borderColor="border"
      borderWidth={1}
      borderRadius="4"
      backgroundColor="surfaceMuted"
    >
      <Paragraph color="foregroundMuted">{`${FLAGS} ${told}`}</Paragraph>
      <Text color="foreground">Reason (required)</Text>
      <TextArea
        value={reason}
        onChangeText={setReason}
        placeholder="Why is this being taken down?"
        borderColor="border"
      />
      <XStack gap="2">
        <Button size="sm" disabled={!reason.trim()} onPress={() => act('hidden')}>
          Hide
        </Button>
        <Button
          size="sm"
          backgroundColor="danger"
          color="dangerForeground"
          disabled={!reason.trim()}
          onPress={() => act('removed')}
        >
          Remove
        </Button>
        <Button size="sm" variant="quiet" onPress={() => setOpen(false)}>
          Cancel
        </Button>
      </XStack>
    </YStack>
  );
}
