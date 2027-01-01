import { useState } from 'react';

import type { FlagReason } from './FlagDialogView';

/** A flag being written: its reason, its note, and whether it's on its way to the server. */
export interface HeldFlag {
  reason: FlagReason | null;
  note: string;
  sending: boolean;
}

/** One flag's words, and their writer. The box can close on them at any point: they're held outside it. */
export interface UnsentFlag extends HeldFlag {
  write: (patch: Partial<Pick<HeldFlag, 'reason' | 'note'>>) => void;
  /** The box closed. A note is kept for the next time; a reason picked with no note is not. */
  closed: () => void;
  /** It went out with the words as they stand; its answer goes to what this returns. */
  sent: () => { failed: () => void; done: () => void };
}

const NO_FLAG: HeldFlag = { reason: null, note: '', sending: false };

/** What can be done to one flag's words, whoever holds them. */
export function flagFrom(
  held: HeldFlag | undefined,
  change: (from: (was: HeldFlag | undefined) => HeldFlag | undefined) => void,
): UnsentFlag {
  const now = held ?? NO_FLAG;
  return {
    ...now,
    write: (patch) => change((was) => ({ ...(was ?? NO_FLAG), ...patch })),
    closed: () => change((was) => (was?.note.trim() === '' && !was.sending ? undefined : was)),
    sent: () => {
      change((was) => was && { ...was, sending: true });
      return {
        failed: () => change((was) => was && { ...was, sending: false }),
        // Words changed while it was going out aren't in it: they stay.
        done: () =>
          change((was) =>
            was?.reason === now.reason && was.note === now.note
              ? undefined
              : was && { ...was, sending: false },
          ),
      };
    },
  };
}

/** The words held only where they're drawn, for a flag with nowhere else to keep them (a story). */
export function useOwnFlag(): UnsentFlag {
  const [held, setHeld] = useState<HeldFlag>();
  return flagFrom(held, setHeld);
}
