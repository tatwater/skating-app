import { useCallback, useState } from 'react';

import { accountScoped } from '@/lib/accountScoped';

/**
 * What's been written about a camera and not sent, kept for this tab: an Esc or a swipe that closes the
 * form doesn't cost anybody their words. In memory only, and forgotten when the person changes.
 */
const kept = new Map<string, object>();
accountScoped(() => kept.clear());

/** One form's fields, and their writer. `forget` once they've gone. */
export function useKeptAsk<T extends object>(
  key: string,
  blank: T,
): [T, (patch: Partial<T>) => void, () => void] {
  const [fields, setFields] = useState<T>(() => ({ ...blank, ...(kept.get(key) as T) }));
  const write = useCallback(
    (patch: Partial<T>) => {
      setFields((was) => {
        const next = { ...was, ...patch };
        kept.set(key, next);
        return next;
      });
    },
    [key],
  );
  const forget = useCallback(() => void kept.delete(key), [key]);
  return [fields, write, forget];
}
