import type { PasskeyResource } from '@clerk/shared/types';
import { useReverification, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { useState } from 'react';

import { toast } from '../../kit/toast';
import { isPasskeyDismissed } from '../auth/authFlow';
import { usePasskeySupport } from '../auth/passkeySupport';
import type { PasskeyRow, PasskeysBusy, PasskeysSectionProps } from './PasskeysSection';

/** The first code on a Clerk error, if it carries one. */
function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { errors, code } = error as { errors?: { code?: unknown }[]; code?: unknown };
  const first = Array.isArray(errors) ? errors[0]?.code : undefined;
  if (typeof first === 'string') return first;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Whether a failure was the person stepping back — the browser's sheet closed, or Clerk's "confirm
 * it's you" closed — rather than anything going wrong. Those say nothing.
 */
export function stepBack(error: unknown): boolean {
  return isReverificationCancelledError(error) || isPasskeyDismissed(error);
}

/** The words for a failed add: ours, by code, never Clerk's text. */
export function addFailureWords(error: unknown): string {
  return codeOf(error) === 'passkey_already_exists'
    ? 'This device already has a passkey for Gli.'
    : 'We couldn’t add a passkey. Try again in a moment.';
}

const toRow = (passkey: PasskeyResource): PasskeyRow => ({
  id: passkey.id,
  name: passkey.name,
  createdAt: passkey.createdAt.getTime(),
  lastUsedAt: passkey.lastUsedAt?.getTime() ?? null,
});

/**
 * The Passkeys block, bound to Clerk. Adding and removing a passkey are among the actions Clerk
 * guards when reverification is on (production's setting): a session older than its window is
 * asked to confirm it's them first. `useReverification` opens Clerk's own dialog for that, themed
 * like every Clerk surface here, and runs the call again once it's done. Every refusal is a toast;
 * stepping back from either dialog says nothing.
 */
export function usePasskeys(): Omit<PasskeysSectionProps, 'timeZone' | 'container'> {
  const { user } = useUser();
  const supported = usePasskeySupport();
  const [busy, setBusy] = useState<PasskeysBusy>(null);

  const create = useReverification(async () => {
    await user?.createPasskey();
    await user?.reload();
  });
  const remove = useReverification(async (passkey: PasskeyResource) => {
    await passkey.delete();
    await user?.reload();
  });
  const rename = useReverification(async (passkey: PasskeyResource, name: string) => {
    await passkey.update({ name });
    await user?.reload();
  });

  const find = (id: string) => user?.passkeys.find((p) => p.id === id);

  return {
    passkeys: (user?.passkeys ?? []).map(toRow),
    supported,
    busy,
    onAdd: () => {
      if (busy !== null || !user) return;
      setBusy({ kind: 'adding' });
      create().then(
        () => {
          setBusy(null);
          toast({ title: 'Passkey added.' });
        },
        (error: unknown) => {
          setBusy(null);
          if (!stepBack(error)) toast({ title: addFailureWords(error), tone: 'bad' });
        },
      );
    },
    onRename: async (id, name) => {
      const passkey = find(id);
      if (busy !== null || !passkey) return false;
      setBusy({ kind: 'renaming', id });
      try {
        await rename(passkey, name);
        return true;
      } catch (error) {
        if (!stepBack(error)) {
          toast({ title: 'We couldn’t rename that passkey. Try again.', tone: 'bad' });
        }
        return false;
      } finally {
        setBusy(null);
      }
    },
    onRemove: async (id) => {
      const passkey = find(id);
      if (busy !== null || !passkey) return false;
      setBusy({ kind: 'removing', id });
      try {
        await remove(passkey);
        toast({ title: 'Passkey removed.' });
        return true;
      } catch (error) {
        if (!stepBack(error)) {
          toast({ title: 'We couldn’t remove that passkey. Try again.', tone: 'bad' });
        }
        return false;
      } finally {
        setBusy(null);
      }
    },
  };
}
