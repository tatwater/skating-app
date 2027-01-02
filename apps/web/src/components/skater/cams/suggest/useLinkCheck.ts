import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { addressKey } from '@skating/core';
import { useAction } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { LinkCheck } from './suggestWords';

/** How long after the last letter a link is looked at: each look can ask YouTube. */
export const SETTLED_MS = 600;
/** How long sending one waits for its answer, which YouTube can keep for longer. */
export const SEND_WAITS_MS = 4_000;

/**
 * What the server says of the link in the box, asked once somebody has stopped typing. Each link is asked
 * about once, however it's typed. A look that fails says nothing: sending it asks again.
 */
export function useLinkCheck(waterBodyId: Id<'waterBodies'>, typed: string) {
  const check = useAction(api.lakeCamsAsks.checkLink);
  const answers = useRef(new Map<string, LinkCheck>());
  // Still being looked at: the same link typed another way waits for that answer.
  const asking = useRef(new Map<string, Promise<LinkCheck>>());
  const link = typed.trim();
  const key = addressKey(link) ?? link;
  const [state, setState] = useState<{ of: string; told: LinkCheck | 'looking' } | null>(null);

  const ask = useCallback((): Promise<LinkCheck> => {
    const asked =
      asking.current.get(key) ??
      check({ waterBodyId, address: link })
        .then((told) => {
          answers.current.set(key, told);
          return told;
        })
        .finally(() => asking.current.delete(key));
    asking.current.set(key, asked);
    return asked;
  }, [check, waterBodyId, key, link]);

  useEffect(() => {
    if (key === '') return;
    const held = answers.current.get(key);
    if (held !== undefined) return setState({ of: key, told: held });
    let current = true;
    const wait = window.setTimeout(() => {
      // In since this link was typed: the same one, another way.
      const known = answers.current.get(key);
      if (known !== undefined) return setState({ of: key, told: known });
      if (addressKey(link) === null) {
        return setState({ of: key, told: { did: 'not_a_link' } });
      }
      setState({ of: key, told: 'looking' });
      ask().then(
        (told) => current && setState({ of: key, told }),
        () => current && setState(null),
      );
    }, SETTLED_MS);
    return () => {
      current = false;
      window.clearTimeout(wait);
    };
  }, [ask, key, link]);

  /** What's known of the link as it's sent: its answer, if one is in or comes soon. */
  const look = useCallback(async (): Promise<LinkCheck | null> => {
    const held = answers.current.get(key);
    if (held !== undefined || addressKey(link) === null) return held ?? null;
    return await Promise.race([
      ask().catch(() => null),
      new Promise<null>((done) => window.setTimeout(() => done(null), SEND_WAITS_MS)),
    ]);
  }, [ask, key, link]);

  /** What sending it found out. */
  const learn = useCallback(
    (told: LinkCheck) => {
      answers.current.set(key, told);
      setState({ of: key, told });
    },
    [key],
  );
  return { told: state?.of === key && key !== '' ? state.told : null, learn, look };
}
