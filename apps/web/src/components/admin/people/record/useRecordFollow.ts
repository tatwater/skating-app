import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

import { routerTarget } from '@/lib/routerTarget';
import { encodeSitting, type PersonSearch, personPath, type RecordSitting } from './recordFollow';
import { consoleHref, type RecordLink } from './recordLinks';

/**
 * **The person route's half of following a record link** (board 8.10). `onFollow` keeps the sheet's
 * sitting in the person's address — a replace, so Back lands on it — and then goes to the console page
 * the link names, its own way back (`from`) returning to the same sitting. `onClosed` drops a kept
 * sitting once the operator closes the sheet, so a reload doesn't open it again.
 */
export function useRecordFollow(userId: string, search: PersonSearch) {
  const navigate = useNavigate();
  const onFollow = useCallback(
    async ({ sitting, to }: { sitting: RecordSitting; to: RecordLink }) => {
      const kept: PersonSearch = { ...search, record: encodeSitting(sitting) };
      await navigate({ to: '.', search: kept, replace: true } as never);
      // A person's way back is the People list; a body's and the Inbox's, this sitting.
      const from = to.kind === 'person' ? undefined : personPath(userId, kept);
      await navigate(routerTarget(consoleHref(to, from)) as never);
    },
    [navigate, search, userId],
  );
  const record = search.record;
  const onClosed = useCallback(() => {
    if (record === undefined) return;
    const { record: _dropped, ...rest } = search;
    void navigate({ to: '.', search: rest, replace: true } as never);
  }, [navigate, record, search]);
  return { onFollow, onClosed };
}
