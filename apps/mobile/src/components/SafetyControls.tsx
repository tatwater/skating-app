import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { useState } from 'react';
import { Button, Text, XStack, YStack } from 'tamagui';
import { Badge } from './detailUi';
import { TextArea } from './ThemedInputs';
import { useLimitToast } from './Toast';

/** Flag targets + reasons mirror the backend enums (`FLAG_TARGET_TYPES` / `FLAG_REASONS`). */
export type FlagTargetType = 'report' | 'comment' | 'photo' | 'user' | 'hazard';

/** `unsafe_false_report` leads — a dangerously false "ice is great" claim is a safety issue (D3). */
const REASONS: { value: string; label: string }[] = [
  { value: 'unsafe_false_report', label: 'Dangerously false ice report' },
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate' },
  { value: 'other', label: 'Other' },
];

/** A blocked author's report stays visible (safety, D3); the line carries this muted chip. */
export function BlockedChip() {
  return <Badge>Blocked</Badge>;
}

/**
 * Flag content for abuse (D32) — an inline reason picker (incl. the first-class
 * `unsafe_false_report`, D3) + optional note, submitted to `contentFlags.flag`. Deduped server-side
 * to one open flag per target and reason (D645).
 */
export function FlagControl({
  targetType,
  targetId,
  label = 'Flag',
}: {
  targetType: FlagTargetType;
  targetId: string;
  label?: string;
}) {
  const flag = useMutation(api.contentFlags.flag);
  const limitToast = useLimitToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  if (submitted) {
    return <Text color="foregroundMuted">Flag submitted — a moderator will review it.</Text>;
  }

  if (!open) {
    return (
      <Button size="sm" variant="quiet" onPress={() => setOpen(true)}>
        {label}
      </Button>
    );
  }

  return (
    <YStack
      gap="2"
      padding="2"
      borderColor="border"
      borderWidth={1}
      borderRadius="4"
      backgroundColor="surfaceMuted"
    >
      <Text color="foreground">Why are you flagging this {targetType}?</Text>
      <YStack gap="1-5">
        {REASONS.map((r) => (
          <Button
            key={r.value}
            size="sm"
            backgroundColor={reason === r.value ? 'primary' : undefined}
            color={reason === r.value ? 'primaryForeground' : undefined}
            onPress={() => setReason(r.value)}
          >
            {r.label}
          </Button>
        ))}
      </YStack>
      <TextArea
        value={note}
        onChangeText={setNote}
        placeholder="Add context (optional)"
        borderColor="border"
      />
      <XStack gap="2">
        <Button
          size="sm"
          backgroundColor="primary"
          color="primaryForeground"
          disabled={!reason}
          onPress={async () => {
            if (!reason) return;
            try {
              await flag({
                targetType,
                targetId,
                reason: reason as 'unsafe_false_report',
                ...(note.trim() ? { note: note.trim() } : {}),
              });
            } catch (error) {
              if (limitToast(error)) return;
              throw error;
            }
            setSubmitted(true);
          }}
        >
          Submit
        </Button>
        <Button size="sm" variant="quiet" onPress={() => setOpen(false)}>
          Cancel
        </Button>
      </XStack>
    </YStack>
  );
}

/**
 * Block a user (D32) — hides profiles + comments both ways, never their reports (D3). An inline
 * confirm explains that; on success the profile query re-runs and the profile becomes not-found
 * (unblock lives in the You tab → Blocked users).
 */
export function BlockButton({
  targetUserId,
  displayName,
}: {
  targetUserId: string;
  displayName: string;
}) {
  const block = useMutation(api.blocks.block);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return (
      <Button size="sm" onPress={() => setConfirming(true)}>
        Block
      </Button>
    );
  }

  // Await the mutation and surface a failure inline (mirrors web): on success the parent profile
  // query re-runs and this control unmounts; on error we stay in the confirm state with a message
  // rather than firing-and-forgetting, so blocking a harasser can't fail silently.
  const confirm = async () => {
    setError(null);
    setPending(true);
    try {
      await block({ targetUserId: targetUserId as Id<'profiles'> });
    } catch {
      setError('Could not block. Please try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <YStack
      gap="2"
      padding="2"
      borderColor="border"
      borderWidth={1}
      borderRadius="4"
      backgroundColor="surfaceMuted"
    >
      <Text color="foreground">
        Block {displayName}? You won’t see each other’s profiles or comments, and you won’t be
        notified of theirs. We don’t tell them, and only you’ll see “Blocked” on their reports.
        Their ice reports stay on the map.
      </Text>
      {error ? <Text color="danger">{error}</Text> : null}
      <XStack gap="2">
        <Button
          size="sm"
          backgroundColor="danger"
          color="dangerForeground"
          disabled={pending}
          onPress={confirm}
        >
          Block
        </Button>
        <Button size="sm" variant="quiet" onPress={() => setConfirming(false)}>
          Cancel
        </Button>
      </XStack>
    </YStack>
  );
}
