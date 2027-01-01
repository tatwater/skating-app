import type { Id } from '@skating/convex/dataModel';
import type { CameraShows } from '@skating/core';
import { useMutation } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { useEffect, useState } from 'react';

import { toast } from '@/components/kit/toast';
import { said } from '../said';
import { clock, dayMonth, sameDay } from '../shell/timeWords';

/**
 * Have a camera looked at now: the only way one is ever checked on dev, where nothing runs by schedule.
 *
 * Named rather than imported from `api`, since the checker is built on its own branch (the plan's §1.4).
 */
const CHECK_NOW = makeFunctionReference<
  'mutation',
  { cameraId: Id<'lakeCams'> },
  { started: true } | { started: false; nextAt: number | null }
>('lakeCamsChecker:checkNow');

/** How long a check may take before the button comes back. */
const CHECK_WAIT_MS = 60_000;

/** What moves when a check lands. */
const landed = (cam: Looked) => JSON.stringify([cam.visitedAt, cam.shows]);
interface Looked {
  _id: Id<'lakeCams'>;
  name: string;
  visitedAt: number | null;
  shows: CameraShows;
}

/** When it may be checked again, for a toast: *at 14:20*, or *on 3 Feb at 14:20*. */
export const whenWords = (at: number, now: number): string =>
  sameDay(at, now) ? `at ${clock(at)}` : `on ${dayMonth(at)} at ${clock(at)}`;

export interface CheckNow {
  /** A look is under way. */
  checking: boolean;
  checkNow: () => void;
}

/** *Check now* for one camera. */
export function useCheckNow(cam: Looked): CheckNow {
  const send = useMutation(CHECK_NOW);
  const [asked, setAsked] = useState<{ id: string; was: string } | null>(null);
  const checking = asked !== null && asked.id === cam._id && asked.was === landed(cam);
  useEffect(() => {
    if (!checking) return;
    const wait = setTimeout(() => setAsked(null), CHECK_WAIT_MS);
    return () => clearTimeout(wait);
  }, [checking]);
  return {
    checking,
    checkNow: async () => {
      if (checking) return;
      const mine = { id: cam._id, was: landed(cam) };
      setAsked(mine);
      const sent = await said(
        () => send({ cameraId: cam._id }),
        (description) => ({ title: `Not checked · ${cam.name}`, description }),
      );
      if (sent.landed && sent.value.started) return;
      setAsked((now) => (now === mine ? null : now));
      if (!sent.landed || sent.value.started) return;
      const { nextAt } = sent.value;
      toast({
        title: `Checked a moment ago · ${cam.name}`,
        description:
          nextAt === null
            ? 'Try again in a few minutes.'
            : `We can look again ${whenWords(nextAt, Date.now())}.`,
      });
    },
  };
}
