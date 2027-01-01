import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { addressKey } from '@skating/core';
import { useAction } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { LinkCheck } from './suggestWords';

/** How long after the last letter a link is looked at: each look can ask YouTube. */
export const SETTLED_MS = 600;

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
      const asked = asking.current.get(key) ?? check({ waterBodyId, address: link });
      asking.current.set(key, asked);
      asked
        .then(
          (told) => {
            answers.current.set(key, told);
            if (current) setState({ of: key, told });
          },
          () => current && setState(null),
        )
        .finally(() => asking.current.delete(key));
    }, SETTLED_MS);
    return () => {
      current = false;
      window.clearTimeout(wait);
    };
  }, [check, waterBodyId, key, link]);

  /** What sending it found out. */
  const learn = useCallback(
    (told: LinkCheck) => {
      answers.current.set(key, told);
      setState({ of: key, told });
    },
    [key],
  );
  return { told: state?.of === key && key !== '' ? state.told : null, learn };
}
