import type { HTMLAttributes, ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { Button } from './button';

/**
 * **The pager** (promoted from the Rollovers' going-dormant list): *First · Previous · Page N of N
 * · Next · Last* under a list read a page at a time.
 *
 * - **Pages count from 0** (`page`), as a paged read does; *Page N of N* says them from 1.
 * - **One page or none**, on the first: only *Page 1 of 1*, quiet — no buttons that could go
 *   nowhere.
 * - **At an end**, *First* and *Previous* (or *Next* and *Last*) are disabled, never hidden, so the
 *   row never shifts under the pointer. A page past the known end (a link naming a later page
 *   than the count knows yet) is said as it is and keeps only *First* and *Previous*.
 * - **The words are the caller's** (`words`); the defaults are plain English. *Page N of N* is a
 *   polite live region, so a reader hears where a press landed.
 *
 * Tokens only; outline buttons at the kit's `xs` size.
 */

export type PagerWords = {
  first: ReactNode;
  previous: ReactNode;
  next: ReactNode;
  last: ReactNode;
  /** *Page N of N*, both counted from 1. */
  pageOf: (page: number, pages: number) => ReactNode;
};

const n = (x: number) => x.toLocaleString('en-US');

export const PAGER_WORDS: PagerWords = {
  first: 'First',
  previous: 'Previous',
  next: 'Next',
  last: 'Last',
  pageOf: (page, pages) => `Page ${n(page)} of ${n(pages)}`,
};

type PagerProps = Omit<HTMLAttributes<HTMLElement>, 'children'> & {
  /** The page shown, from 0. */
  page: number;
  /** How many pages there are; 0 or 1 (on the first page) draws only *Page 1 of 1*. */
  pages: number;
  /** A press: the page to show, from 0. */
  onPage: (page: number) => void;
  /** What a reader hears the buttons as ("The list's pages"). */
  'aria-label': string;
  words?: Partial<PagerWords>;
};

function Pager({
  page,
  pages,
  onPage,
  words,
  'aria-label': label,
  className,
  ...props
}: PagerProps) {
  const w: PagerWords = {
    first: words?.first ?? PAGER_WORDS.first,
    previous: words?.previous ?? PAGER_WORDS.previous,
    next: words?.next ?? PAGER_WORDS.next,
    last: words?.last ?? PAGER_WORDS.last,
    pageOf: words?.pageOf ?? PAGER_WORDS.pageOf,
  };
  if (pages <= 1 && page <= 0) {
    return (
      <span
        data-slot="pager"
        className={cn('font-(family-name:--family-mono) text-mono-sm text-fg3', className)}
        {...props}
      >
        {w.pageOf(1, 1)}
      </span>
    );
  }
  const last = Math.max(1, pages) - 1;
  return (
    <nav
      data-slot="pager"
      aria-label={label}
      className={cn('flex flex-wrap items-center gap-x-(--space-2) gap-y-(--space-2)', className)}
      {...props}
    >
      <Button variant="outline" size="xs" disabled={page <= 0} onClick={() => onPage(0)}>
        {w.first}
      </Button>
      <Button variant="outline" size="xs" disabled={page <= 0} onClick={() => onPage(page - 1)}>
        {w.previous}
      </Button>
      <span
        data-slot="pager-page-of"
        aria-live="polite"
        className="px-(--space-1) font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2"
      >
        {w.pageOf(page + 1, Math.max(1, pages))}
      </span>
      <Button variant="outline" size="xs" disabled={page >= last} onClick={() => onPage(page + 1)}>
        {w.next}
      </Button>
      <Button variant="outline" size="xs" disabled={page >= last} onClick={() => onPage(last)}>
        {w.last}
      </Button>
    </nav>
  );
}

export { Pager, type PagerProps };
