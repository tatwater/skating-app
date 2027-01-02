/**
 * **The words of a report** (D185). What somebody types in the report sheet's main box is the post's
 * (`posts.title`, `posts.body`); a report's own `notes` are only what they wrote about one lake of it. Both
 * are what its readers read, so everybody who judges a report is shown both, and it has "no notes" only when
 * neither holds a word. A post of several lakes says which words are the whole post's.
 */
import type { Doc } from '../_generated/dataModel';

/** What was written for a report's whole post. */
export interface PostWords {
  title: string | null;
  body: string | null;
  /**
   * Written for more than one report, so they may be about another lake. Not how many: a post keeps the
   * reports its author deleted until they are erased, and counting those left is a read for each.
   */
  several: boolean;
}

type PostDoc = Pick<Doc<'posts'>, 'title' | 'body' | 'reportIds'>;

/** A post's words, or `null` when it holds none (or there is no post, as for a report older than posts). */
export function postWordsOf(post: PostDoc | null | undefined): PostWords | null {
  if (!post) return null;
  const title = post.title?.trim() || null;
  const body = post.body?.trim() || null;
  return title === null && body === null
    ? null
    : { title, body, several: post.reportIds.length > 1 };
}

/**
 * Everything typed on the report itself, for whoever judges it: its notes, and its line about a put-in its
 * author placed (D742), which says what it is. `null` when neither was written.
 */
export function ownWordsOf(report: Pick<Doc<'reports'>, 'notes' | 'gettingOnNote'>): string | null {
  const line = report.gettingOnNote?.trim();
  return (
    [report.notes?.trim(), line && `Getting on the ice: ${line}`].filter(Boolean).join('\n\n') ||
    null
  );
}

/** Whether a report has words of its own, so its post needn't be read for a line that shows one of the two. */
export const hasOwnWords = (report: Pick<Doc<'reports'>, 'notes'>): boolean =>
  (report.notes?.trim() ?? '') !== '';

/**
 * A report's words as one line says them: its own, else its post's (the prose before the title), named as
 * the post's when that holds other reports too. With neither, its line about where they got on. Empty when
 * nobody wrote any.
 */
export function reportLine(
  report: Pick<Doc<'reports'>, 'notes' | 'gettingOnNote'>,
  post: PostDoc | null | undefined,
): string {
  const own = report.notes?.trim();
  if (own) return own;
  const words = postWordsOf(post);
  const line = words?.body ?? words?.title ?? ownWordsOf(report) ?? '';
  return words?.several ? `From its post: ${line}` : line;
}
