import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { LOOK_TAKES_MS } from '@skating/core';
import { useMutation } from 'convex/react';
import { useEffect, useRef, useState } from 'react';

import { toast } from '@/components/kit/toast';
import { said } from '../said';
import { clock, clockSeconds, dayMonth, sameDay } from '../shell/timeWords';
import type { StaffCam } from './camTypes';

/**
 * Having a camera looked at now: the only way one is ever checked on dev, where nothing runs by schedule.
 * A look is always somebody's press, never a screen's own doing. It's over when the server's `checking`
 * turns off, and an owner's cameras wait ten seconds for each other, so one may be in line first.
 */

/** When it may be checked again, for a toast: *at 14:20*, or *on 3 Feb at 14:20*. */
export const whenWords = (at: number, now: number): string =>
  sameDay(at, now) ? `at ${clock(at)}` : `on ${dayMonth(at)} at ${clock(at)}`;

export interface CheckNow {
  /** A look is waiting its turn or under way. */
  checking: boolean;
  /** When it starts, while it's in line behind another camera of the same owner's. */
  startsAt: number | null;
  checkNow: () => void;
}

/** *Check now* for one camera. */
export function useCheckNow(
  cam: Pick<StaffCam, '_id' | 'name' | 'checking' | 'visitedAt' | 'servedAt'>,
): CheckNow {
  const send = useMutation(api.lakeCamsChecker.checkNow);
  const [asking, setAsking] = useState(false);
  // A look that was cut off never says it's done, and nothing would run the read again.
  const [lapsed, setLapsed] = useState<number | null>(null);
  const { checking, visitedAt, servedAt } = cam;
  useEffect(() => {
    if (!checking || visitedAt === null) return;
    // By the server's clock: this computer's own may be minutes out.
    const left = visitedAt + LOOK_TAKES_MS - servedAt;
    const wait = setTimeout(() => setLapsed(visitedAt), Math.max(0, left));
    return () => clearTimeout(wait);
  }, [checking, visitedAt, servedAt]);
  const looking = checking && (visitedAt === null || lapsed !== visitedAt);
  return {
    checking: asking || looking,
    startsAt: looking && visitedAt !== null && visitedAt > servedAt ? visitedAt : null,
    checkNow: async () => {
      if (asking || looking) return;
      setAsking(true);
      const sent = await said(
        () => send({ cameraId: cam._id }),
        (description) => ({ title: `Not checked · ${cam.name}`, description }),
      );
      setAsking(false);
      if (!sent.landed || sent.value.started) return;
      const { why, nextAt } = sent.value;
      if (why === 'checking') toast({ title: `Already checking · ${cam.name}` });
      else if (why === 'never_checked') toast({ title: `We don’t check this one · ${cam.name}` });
      else {
        toast({
          title: `Checked a moment ago · ${cam.name}`,
          description: `We can look again ${whenWords(nextAt, Date.now())}.`,
        });
      }
    },
  };
}

const count = (n: number) => (n === 1 ? '1 camera' : `${n} cameras`);

/** One press for every camera given, in turn. A road feed's answer for each other, so they're asked once. */
export function useCheckAll(): {
  asking: boolean;
  checkAll: (ids: readonly Id<'lakeCams'>[]) => Promise<void>;
} {
  const send = useMutation(api.lakeCamsChecker.checkNow);
  const [asking, setAsking] = useState(false);
  const busy = useRef(false);
  return {
    asking,
    checkAll: async (ids) => {
      if (busy.current) return;
      busy.current = true;
      setAsking(true);
      const started = new Set<Id<'lakeCams'>>();
      let lastStart = 0;
      let underWay = 0;
      const again: number[] = [];
      for (const cameraId of ids) {
        if (started.has(cameraId)) continue;
        const sent = await said(
          () => send({ cameraId }),
          // The same reason for ten cameras is one toast.
          (why) => ({ title: 'Some weren’t checked', description: why, id: `cams-check:${why}` }),
        );
        if (!sent.landed) continue;
        const answer = sent.value;
        if (answer.started) {
          for (const id of answer.cameraIds) started.add(id);
          lastStart = Math.max(lastStart, answer.startsAt);
        } else if (answer.why === 'checking') underWay++;
        else if (answer.why === 'checked_lately') again.push(answer.nextAt);
      }
      busy.current = false;
      setAsking(false);
      const now = Date.now();
      if (started.size > 0) {
        toast({
          title: `Checking ${count(started.size)}`,
          ...(lastStart > now && {
            description: `An owner’s cameras go one at a time, so the last starts at ${clockSeconds(lastStart)}.`,
          }),
        });
      } else if (underWay > 0) toast({ title: `Already checking ${count(underWay)}` });
      else if (again.length > 0) {
        toast({
          title: 'Checked a moment ago',
          description: `We can look again ${whenWords(Math.min(...again), now)}.`,
        });
      }
    },
  };
}
