import { useAuth } from '@clerk/tanstack-react-start';
import { haversineMeters, type LatLng } from '@skating/core';
import { useCallback, useMemo } from 'react';
import { create } from 'zustand';

import { accountScoped } from '@/lib/accountScoped';

import { commentsUnder, type UnsentByPlace, type UnsentComments } from './panels/unsentComments';
import { flagFrom, type HeldFlag, type UnsentFlag } from './panels/unsentFlag';
import type { SupportState, SupportTopic } from './settings/SupportSection';

/**
 * **Words written and not sent yet** (Contact support's message, Send feedback's, a comment under a
 * report, a flag's note, the note asking for a lake), kept for this tab, so Back, a look at another page or a wrong
 * tap doesn't cost someone what they typed.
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
  /** Flags not sent yet, by what they're on (`report:…`, `user:…`). */
  flags: Readonly<Record<string, HeldFlag>>;
  /** The notes asking for a lake, each where its water was tapped: in memory only, like the click. */
  requests: readonly UnsentRequest[];
}

interface UnsentRequest {
  /** Its own for as long as it's kept: `at` follows the latest tap, so an answer can't go by that. */
  id: number;
  at: LatLng;
  note: string;
  /** The words out with the server, while they are: what's here may have been changed since. */
  sending?: string;
}

const EMPTY: UnsentWords = {
  feedback: '',
  feedbackSending: false,
  supportTopic: null,
  supportBody: '',
  supportState: 'idle',
  comments: {},
  flags: {},
  requests: [],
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

/**
 * A flag on one thing, half written or on its way, the signed-in person's own: kept as its box closes,
 * so a look back at what's being flagged doesn't cost the note about it. Like a comment's, its answer
 * lands on whoever wrote it, and on nobody after a sign-out.
 */
export function useUnsentFlag(target: string, targetId: string): UnsentFlag {
  const me = useAuth().userId ?? '';
  const key = `${target}:${targetId}`;
  const held = useStore((s) => (s[me] ?? EMPTY).flags[key]);
  return flagFrom(held, (from) =>
    useStore.setState((s) => {
      const mine = s[me] ?? EMPTY;
      const { [key]: was, ...others } = mine.flags;
      const next = from(was);
      if (next === was) return s;
      return { [me]: { ...mine, flags: next === undefined ? others : { ...others, [key]: next } } };
    }),
  );
}

export interface UnsentRequestNote {
  note: string;
  /** Nothing is written here and no ask is out: one that was has been filed. */
  empty: boolean;
  /** An ask for this water is out, whichever box sent it. */
  sending: boolean;
  type: (note: string) => void;
  /** The ask went out with the words as they stand; its answer goes to what this returns. */
  sent: () => SentRequest;
}

/** One ask that's out, told how it ended: the very note it took, wherever that one is by now. */
export interface SentRequest {
  /** It didn't go: the words stay. */
  failed: () => void;
  /** The ask is done with (filed, or the water turned out to be listed): the words it took go. */
  done: () => void;
}

let lastRequestId = 0;

/**
 * The note asking for the water at `at`, the signed-in person's own. The same water is never tapped
 * at quite the same point twice, so the nearest note within `reachM` is this spot's; a tap farther
 * off is different water, and starts empty. Like a comment's, a send answers whoever wrote it, and
 * clears only the words it took: any written since, in a box opened again meanwhile, were never sent.
 */
export function useUnsentRequestNote(at: LatLng, reachM: number): UnsentRequestNote {
  const me = useAuth().userId ?? '';
  const held = noteNear(
    useStore((s) => (s[me] ?? EMPTY).requests),
    at,
    reachM,
  );
  const put = (from: (was: UnsentRequest | undefined) => UnsentRequest) =>
    useStore.setState((s) => {
      const mine = s[me] ?? EMPTY;
      const was = noteNear(mine.requests, at, reachM);
      return {
        [me]: { ...mine, requests: [...mine.requests.filter((r) => r !== was), from(was)] },
      };
    });
  const fresh = (): UnsentRequest => {
    lastRequestId += 1;
    return { id: lastRequestId, at, note: '' };
  };
  return {
    note: held?.note ?? '',
    empty: held === undefined,
    sending: held?.sending !== undefined,
    type: (note) => put((was) => ({ ...(was ?? fresh()), at, note })),
    sent: () => {
      let id = 0;
      put((was) => {
        const out = was ?? fresh();
        id = out.id;
        return { ...out, sending: out.note };
      });
      const answer = (filed: boolean) =>
        useStore.setState((s) => {
          const mine = s[me];
          // Forgotten since, at a sign-out.
          if (mine === undefined) return s;
          const requests = mine.requests.flatMap((r) => {
            if (r.id !== id) return [r];
            const { sending, ...kept } = r;
            return filed && kept.note === sending ? [] : [kept];
          });
          return { [me]: { ...mine, requests } };
        });
      return { failed: () => answer(false), done: () => answer(true) };
    },
  };
}

function noteNear(
  requests: readonly UnsentRequest[],
  at: LatLng,
  reachM: number,
): UnsentRequest | undefined {
  let nearest: UnsentRequest | undefined;
  let nearestM = reachM;
  for (const request of requests) {
    const away = haversineMeters(request.at, at);
    if (away <= nearestM) {
      nearest = request;
      nearestM = away;
    }
  }
  return nearest;
}
