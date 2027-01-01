import type { PostSheet } from '@skating/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '../styles';
import { overLimitWords, POST_FULL, roomInPost } from './postLimit';
import { lakesOf, waitingForLake } from './sheetModel';

/** What the skater said to {@link DraftQuestion}. `close` is no answer: back to the page they were on. */
export type DraftAnswer = 'keep' | 'add' | 'close';

/** "You have a report started for Mascoma Lake": which one, so nobody has to open it to find out. */
export function draftStartedWords(post: PostSheet): string {
  const [first, second, ...rest] = lakesOf(post);
  const started = 'You have a report started';
  if (first === undefined) return started;
  if (second === undefined) return `${started} for ${first}`;
  if (rest.length === 0) return `${started} for ${first} and ${second}`;
  return `${started} for ${first} and ${rest.length + 1} other lakes`;
}

/**
 * *New report* on one lake with a report begun on another (D507). The draft is never dropped for the
 * new lake, and opening it without a word put one lake's conditions on another: so it asks, over the
 * page, before any sheet is up. A post can hold both lakes, which is what adding this one does.
 */
export function DraftQuestion({
  post,
  lake,
  onAnswer,
}: {
  post: PostSheet;
  /** The lake they asked to report on; `null` when it couldn't be read, so can't be added either. */
  lake: string | null;
  onAnswer: (answer: DraftAnswer) => void;
}) {
  // A post holds only so many, unless one on it is still waiting for its lake.
  const full = lake !== null && roomInPost(post) <= 0 && waitingForLake(post) === undefined;
  const adds = lake !== null && !full;
  return (
    // The address opened this, as it does the sheet: Back is already the page before.
    <AlertDialog open ownsAddress onOpenChange={(next) => !next && onAnswer('close')}>
      <AlertDialogContent data-slot="draft-question" className="md:w-[36rem]">
        <AlertDialogHeader>
          <AlertDialogTitle>{draftStartedWords(post)}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <p className="m-0 text-row text-fg1">
            {full
              ? `You haven’t posted it yet. ${overLimitWords(roomInPost(post)) ?? `${POST_FULL.title} Post that one first, and ${lake} can go in another.`}`
              : lake !== null
                ? `You haven’t posted it yet. Pick up where you left off, or add ${lake} and post them together.`
                : 'You haven’t posted it yet. We can’t reach this lake’s details right now, so it can’t be added here. Once you’re connected, you can add it from inside the report.'}
          </p>
        </AlertDialogBody>
        {/* A long lake name wraps the three of them; on a phone they stack, the first choice on top. */}
        <AlertDialogFooter className="[&>span]:flex-wrap [&>span]:justify-end">
          <AlertDialogCancel data-attr="draft-question-close">Not now</AlertDialogCancel>
          <Button
            data-attr="draft-question-keep"
            {...(!adds ? { variant: 'primary' as const, className: INK_PRIMARY } : {})}
            onClick={() => onAnswer('keep')}
          >
            Keep writing it
          </Button>
          {adds ? (
            <AlertDialogAction
              data-attr="draft-question-add"
              className={INK_PRIMARY}
              onClick={() => onAnswer('add')}
            >
              Add {lake} to it
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
