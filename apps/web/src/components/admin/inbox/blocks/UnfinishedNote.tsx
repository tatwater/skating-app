import { Note } from '@/components/kit/note';
import type { InboxItemView } from '../list/inboxTypes';
import { FLAGS_UNFINISHED, REPORTS_UNFINISHED } from '../words/inboxWords';

/**
 * **Some of an item's flags were left part way**: the server closes them behind a decision, or opens them
 * again behind its undo, and gave up before the last. It waits on a person from here, so it's amber.
 */
export function UnfinishedNote({
  item,
  className,
}: {
  item: Pick<InboxItemView, 'kind' | 'flagsUnfinished'>;
  className?: string;
}) {
  if (item.flagsUnfinished === undefined) return null;
  const words = item.kind === 'access' ? REPORTS_UNFINISHED : FLAGS_UNFINISHED;
  return (
    <Note data-slot="flags-unfinished" tone="warn" className={className}>
      {words[item.flagsUnfinished]}
    </Note>
  );
}
