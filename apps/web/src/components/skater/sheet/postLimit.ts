import { POST_MAX_REPORTS, type PostSheet } from '@skating/core';

/**
 * How many reports one post holds, said before it's reached rather than at *Post* (`POST_MAX_REPORTS`;
 * the server refuses more). Every word about it is here, and reads the number from there.
 */

/** From this few left, the row of lakes says how many of them there are. */
const SAID_FROM = 2;

/** How many more reports the Post can take: under zero for a draft from before the sheet said so. */
export const roomInPost = (post: Pick<PostSheet, 'reports'>): number =>
  POST_MAX_REPORTS - post.reports.length;

export const POST_HOLDS = `A post holds ${POST_MAX_REPORTS} reports.`;

/**
 * The note in the row of lakes as a post fills, in two short lines: "19 of 20 lake reports", "allowed per
 * post". `null` before it's worth knowing, and for a draft over the limit, whose own notice says what to
 * do (`overLimitWords`).
 */
export function limitNote(post: Pick<PostSheet, 'reports'>): [count: string, of: string] | null {
  const room = roomInPost(post);
  return room < 0 || room > SAID_FROM
    ? null
    : [`${post.reports.length} of ${POST_MAX_REPORTS} lake reports`, 'allowed per post'];
}

/** A draft kept with more than a post holds: what's wrong, and what to do. `null` when it fits. */
export function overLimitWords(room: number): string | null {
  if (room >= 0) return null;
  const over = -room;
  return `This post has ${POST_MAX_REPORTS + over} reports, and a post holds ${POST_MAX_REPORTS}, so it can’t go up like this. Take ${over} off with the × on ${over === 1 ? 'its tab' : 'their tabs'}, and put ${over === 1 ? 'it' : 'those'} in another post.`;
}

/** Photos that would have started a report of their own, on a post with no room for one. */
export const photosNoRoomWords = (count: number): string =>
  `${POST_HOLDS} ${
    count === 1
      ? 'One of those photos would need another, so it doesn’t have its own report.'
      : `${count} of those photos would need more, so they don’t have their own report.`
  }`;
