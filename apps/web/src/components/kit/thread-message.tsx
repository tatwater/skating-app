import type { ComponentProps, ReactNode } from 'react';

import { Avatar } from '@/components/kit/avatar';
import { personNameClass } from '@/components/PersonName';
import { cn } from '@/lib/utils';

/**
 * **One message in a thread** (board 2.8's `.msg`; first used by the Inbox's ticket handler): a
 * person's circle, their name, a kicker after it, the time at the row's end, and what they wrote
 * under it.
 *
 * - **A circle for a person** (`Avatar`, initials hidden from a reader: the name beside it is said
 *   once). Someone gone has no initials to show: `face={null}` draws the bare circle.
 * - **`glyph`: a sender who is not a person record** (an email address): the glyph stands in the
 *   circle's place, so nothing reads as a person who isn't one.
 * - **`staff`**: a note only staff see — its words in the dashed staff box, a step quieter.
 * - **`attachments`**: what came with the words (an email's images), under them and above the
 *   status — outside the words' box, so it keeps none of their line breaks or direction, and out of
 *   analytics like the words (a file's name, an image, an id a click's element chain would carry).
 * - **`status`**: a line under the words (a reply's *Sending in 42 s · Cancel*, *Not sent · …*).
 * - The words keep their line breaks and wrap anywhere a long run would push the pane sideways.
 * - **The name and the words are kept out of analytics** (`ph-no-capture`): a person's name and
 *   their message, and a click on them that does nothing can still be recorded with the text it
 *   landed on.
 * - **Each piece of someone's text is isolated** (`dir="auto"` on the words, `<bdi>` on the name):
 *   right-to-left words read right to left, and a direction change inside them never reorders the
 *   kicker, the time or the next line.
 */
type ThreadMessageProps = Omit<ComponentProps<'article'>, 'children'> & {
  /** Who wrote it, as the page may name them. */
  name: ReactNode;
  /** The circle's initials come from this name; `null` draws the circle bare (someone gone). */
  face: string | null;
  /** Their photo, in place of the initials once it loads; never drawn on a bare circle. */
  faceSrc?: string | undefined;
  /** Not a person (an email address): this glyph in the circle's place, and no circle. */
  glyph?: ReactNode;
  /** After the name ("Note · staff only"). */
  kicker?: ReactNode;
  /** The row's end: when it was written. */
  at: ReactNode;
  /** A staff-only note: the dashed box. */
  staff?: boolean;
  /** What came with the words, under them and above the status. */
  attachments?: ReactNode;
  /** A line under the words. */
  status?: ReactNode;
  children: ReactNode;
};

function ThreadMessage({
  name,
  face,
  faceSrc,
  glyph,
  kicker,
  at,
  staff = false,
  attachments,
  status,
  children,
  className,
  ...props
}: ThreadMessageProps) {
  return (
    <article
      data-slot="thread-message"
      data-thread-message=""
      data-staff={staff ? '' : undefined}
      className={cn(
        'grid min-w-0 grid-cols-[var(--size-avatar-lg)_minmax(0,1fr)] gap-x-(--space-3)',
        className,
      )}
      {...props}
    >
      {glyph !== undefined ? (
        <span
          aria-hidden="true"
          data-slot="thread-message-glyph"
          className="flex size-avatar-lg items-center justify-center text-row text-fg3"
        >
          {glyph}
        </span>
      ) : face === null ? (
        <span
          aria-hidden="true"
          data-slot="thread-message-face"
          className="size-avatar-lg rounded-full border border-dashed border-line2"
        />
      ) : (
        <Avatar
          data-slot="thread-message-face"
          name={face}
          src={faceSrc}
          size="lg"
          aria-hidden="true"
        />
      )}
      <div className="flex min-w-0 flex-col gap-(--space-1)">
        <header className="flex min-h-(--size-avatar-lg) min-w-0 flex-wrap items-center gap-x-(--space-2_5) gap-y-(--space-1)">
          <span
            data-slot="thread-message-name"
            className={cn(
              'min-w-0 text-row leading-none font-medium [overflow-wrap:anywhere] text-fg',
              personNameClass,
            )}
          >
            <bdi>{name}</bdi>
          </span>
          {kicker !== undefined && (
            <span
              data-slot="thread-message-kicker"
              className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
            >
              {kicker}
            </span>
          )}
          <span
            data-slot="thread-message-at"
            className="ms-auto font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
          >
            {at}
          </span>
        </header>
        <div
          data-slot="thread-message-body"
          dir="auto"
          className={cn(
            'min-w-0 leading-body break-words whitespace-pre-wrap',
            // Someone's own words: out of analytics, a dead click on them included.
            personNameClass,
            staff
              ? 'border border-dashed border-line2 px-(--space-3) py-(--space-2_5) text-row text-fg2'
              : 'text-body text-fg',
          )}
        >
          {children}
        </div>
        {attachments !== undefined && (
          <div
            data-slot="thread-message-attachments"
            className="ph-no-capture mt-(--space-2) min-w-0"
          >
            {attachments}
          </div>
        )}
        {status !== undefined && (
          <div
            data-slot="thread-message-status"
            className="flex min-w-0 flex-wrap items-center gap-x-(--space-2_5) gap-y-(--space-1) text-assist leading-list text-fg3"
          >
            {status}
          </div>
        )}
      </div>
    </article>
  );
}

/** A line across the thread between messages (2.8's `.evt`): "A note was removed". */
function ThreadEvent({ children, className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="thread-event"
      className={cn(
        'ms-[calc(var(--size-avatar-lg)+var(--space-3))] flex items-center gap-(--space-2_5)',
        'text-kick leading-none font-medium tracking-kick text-fg3 uppercase',
        "after:h-px after:flex-1 after:bg-line after:content-['']",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export { ThreadEvent, ThreadMessage, type ThreadMessageProps };
