import { POST_MAX_REPORTS, type PostSheet } from '@skating/core';

/**
 * How many reports one post holds, said before it's reached rather than at *Post* (`POST_MAX_REPORTS`;
 * the server refuses more). Every word about it is here, and reads the number from there.
 */

/** This few left, and *Another report* says how many. */
const SAID_FROM = 2;

/** How many more reports the Post can take: under zero for a draft from before the sheet said so. */
export const roomInPost = (post: Pick<PostSheet, 'reports'>): number =>
  POST_MAX_REPORTS - post.reports.length;

const HOLDS = `A post holds ${POST_MAX_REPORTS} reports.`;

/** Where *Another report* was, on a post that can't take one. */
export const POST_FULL = { title: HOLDS, sub: 'The rest can go in another post.' };

/** "1 left", from when it's worth knowing; `null` before that, and once there's no room at all. */
export const roomLeft = (room: number): string | null =>
  room > 0 && room <= SAID_FROM ? `${room} left` : null;

/** The same, as a sentence: "A post holds 10 reports, so there’s room for 1 more." */
export const roomLeftWords = (room: number): string | null =>
  roomLeft(room) === null
    ? null
    : `A post holds ${POST_MAX_REPORTS} reports, so there’s room for ${room} more.`;

/** A draft kept with more than a post holds: what's wrong, and what to do. `null` when it fits. */
export function overLimitWords(room: number): string | null {
  if (room >= 0) return null;
  const over = -room;
  return `This post has ${POST_MAX_REPORTS + over} reports, and a post holds ${POST_MAX_REPORTS}, so it can’t go up like this. Take ${over} off with the × on ${over === 1 ? 'its tab' : 'their tabs'}, and put ${over === 1 ? 'it' : 'those'} in another post.`;
}

/** Photos that would have started a report of their own, on a post with no room for one. */
export const photosNoRoomWords = (count: number): string =>
  `${HOLDS} ${
    count === 1
      ? 'One of those photos would need another, so it doesn’t have its own report.'
      : `${count} of those photos would need more, so they don’t have their own report.`
  }`;
