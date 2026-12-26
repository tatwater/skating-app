import { useAuth } from '@clerk/tanstack-react-start';
import { useCallback, useMemo } from 'react';
import { create } from 'zustand';

import { accountScoped } from '@/lib/accountScoped';

import { commentsUnder, type UnsentByPlace, type UnsentComments } from './panels/unsentComments';
import type { SupportState, SupportTopic } from './settings/SupportSection';

/**
 * **Words written and not sent yet** (Contact support's message, Send feedback's, a comment under a
 * report), kept for this tab, so Back, a look at another page or a wrong tap doesn't cost someone
 * what they typed.
 *
 * - **The writer's alone.** Kept under the person's own id and read only by it, so another account
 *   in the same tab never sees them, even for the moment before the change of person is noticed;
 *   that change, and a sign-out, forget them all (`lib/accountScoped`).
 * - **A send answers its writer.** It is out wherever the page is, so leaving and coming back can't
 *   send the same words twice, and it clears the words of the person who sent them.
 * - In memory only: they are private, and may say things about a person that storage shouldn't hold.
 */
export interface UnsentWords {
  feedback: string;
  feedbackSending: boolean;
  supportTopic: SupportTopic | null;
  supportBody: string;
  supportState: SupportState;
  /** By what they're under: a report, or a comment of someone's (`commentsUnder`). */
  comments: UnsentByPlace;
}

const EMPTY: UnsentWords = {
  feedback: '',
  feedbackSending: false,
  supportTopic: null,
  supportBody: '',
  supportState: 'idle',
  comments: {},
};

const useStore = create<Readonly<Record<string, UnsentWords>>>(() => ({}));
accountScoped(() => useStore.setState({}, true));

export type WriteUnsent = (patch: Partial<UnsentWords>) => void;

/** The signed-in person's unsent words, and their writer: whoever is signed in when it's called. */
export function useUnsentWords(): [UnsentWords, WriteUnsent] {
  const me = useAuth().userId ?? '';
  const words = useStore((s) => s[me] ?? EMPTY);
  const write = useCallback<WriteUnsent>(
    (patch) => useStore.setState((s) => ({ [me]: { ...(s[me] ?? EMPTY), ...patch } })),
    [me],
  );
  return [words, write];
}

/**
 * Comments typed under a report and not posted, the signed-in person's own. A send keeps the writer
 * it went out with, so one that lands after they've left, or signed out, touches nobody else's.
 */
export function useUnsentComments(reportId: string): UnsentComments {
  const me = useAuth().userId ?? '';
  const comments = useStore((s) => (s[me] ?? EMPTY).comments);
  return useMemo(
    () =>
      commentsUnder(reportId, comments, (from) =>
        useStore.setState((s) => {
          const mine = s[me] ?? EMPTY;
          const next = from(mine.comments);
          return next === mine.comments ? s : { [me]: { ...mine, comments: next } };
        }),
      ),
    [me, comments, reportId],
  );
}
