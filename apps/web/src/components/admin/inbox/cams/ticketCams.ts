import { cameraLink, cameraShowsNow } from '@skating/core';

import type { CommandGroup } from '@/components/kit/command-palette';
import { shortAge } from '@/lib/ages';
import { bodyConsoleHref } from '../../body/frame/bodySearch';
import { camLit } from '../../body/tabs/cams/camsModel';
import { standingOf } from '../../cams/camStanding';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import { hideFacts, type TakeDownFact, takeDownFacts } from '../../cams/camWords';
import { placingSearchFor } from '../../cams/placing/placingSearch';
import type { TicketItem } from '../handlers/Ticket/ticketModel';

/**
 * A lake cam as the Inbox works it: what its owner asked for and whether it's done, the answer we start
 * for them, and where each fix is. Pure, with its words.
 */

/** What an owner asked for from the camera itself; `null` where staff picked the camera for an email. */
export type CamWants = NonNullable<TicketItem['ticket']['camera']>['wants'];

export const CAM_WORDS = {
  camera: 'Camera',
  takingDown: 'Taking it down',
  readFailed: 'This camera couldn’t be read.',
  gone: 'That camera has been deleted, so there’s nothing left to take down.',
  toLake: (lake: string) => `${lake} in Body`,
  noLake: 'On no lake',

  name: 'Name',
  lake: 'Lake',
  site: 'Site',
  noSite: 'We have no page of theirs',
  sender: 'Sender',
  showing: 'Showing',

  // ── Picking one for an email ──
  pick: 'Pick the lake cam',
  pickWhy: 'If they run one of our lake cams, pick it and you can take it down from here.',
  pickAnother: 'Pick another',
  unpick: 'Not about a camera',
  pickTitle: 'Pick a lake cam',
  pickPlaceholder: 'Find a camera by its name or its lake',
  pickEmpty: 'No camera by that name',
  pickFailed: 'The cameras couldn’t be read. Close this and try again.',
  notPicked: 'Camera not saved',

  // ── The answer ──
  startReply: 'Start the reply',
} as const;

const isDown = ({ camera }: StaffCam) => camera.ownerNo !== undefined;
const isHidden = ({ camera }: StaffCam) => camera.hidden !== undefined;
/** Down with no page of theirs to link to, so skaters get nothing of it. */
const isDownToNothing = (cam: StaffCam) => isDown(cam) && cameraLink(cam.camera) === null;

/** Whether what they asked for has been done. */
export const askDone = (cam: StaffCam, wants: CamWants): boolean =>
  isHidden(cam) || isDownToNothing(cam) || (wants !== 'nothing' && isDown(cam));

/** What they asked for, and where it stands. */
export function askLine(cam: StaffCam, wants: CamWants): string {
  if (isHidden(cam)) return 'It’s hidden. Skaters see nothing of it, not even the link.';
  if (isDownToNothing(cam))
    return 'It’s down. We have no page of theirs, so there’s no link either.';
  if (wants === 'nothing') {
    return isDown(cam)
      ? 'It’s down, but skaters still get the link, and they asked for that to go too. Hide it completely.'
      : 'They want the link gone too. Hide it completely does both.';
  }
  if (isDown(cam)) return 'It’s down. Skaters get a link to their site instead.';
  return wants === 'link_only'
    ? 'They’re fine with a link to their site, so Take it down is enough.'
    : 'Take it down leaves a link to their site. If they don’t want that either, hide it completely.';
}

/** What the button they need will do, until it's done. */
export function askFacts(cam: StaffCam, wants: CamWants): TakeDownFact[] {
  if (askDone(cam, wants)) return [];
  const standing = standingOf(cam.camera);
  return wants === 'nothing'
    ? hideFacts(standing, 'owner_wants_no_link')
    : takeDownFacts(standing, cameraLink(cam.camera) !== null);
}

/**
 * The answer we start once it's down: what we did, and a check that it was theirs to ask. Where nobody
 * reads an emailed answer (`answersByEmail`), it asks for none. Only ever started; whoever sends it reads it first.
 */
export function replyOnceDown(cam: StaffCam, answersByEmail: boolean): string {
  // Only where a look of ours ever brought one back.
  const copied = cam.camera.source.kind === 'still' && cam.recent.some((look) => look.ok);
  const copy = copied ? ', and we’ve deleted the copy we had' : '';
  const link = cameraLink(cam.camera) !== null;
  const did = isHidden(cam)
    ? `It’s off Gli completely, the link too${copy}.`
    : `It’s down${copy}.${link ? ' Skaters now see a link to your site instead.' : ''}`;
  if (!answersByEmail) return did;
  return [
    `${did} If you ever change your mind, just write back.`,
    'We took it down without checking who was asking, so one question: is the camera yours? If this wasn’t you, tell us and we’ll put it back.',
  ].join('\n\n');
}

/** What skaters see of it, in a word or two: "Picture, every 5 min". `at` is `useCameraClock`'s. */
export function showingWords(cam: StaffCam, at: number): string {
  const shows = cameraShowsNow(cam.shows, at);
  switch (shows.as) {
    case 'picture':
      return cam.usualIntervalMs === null
        ? 'Picture'
        : `Picture, every ${shortAge(cam.usualIntervalMs)}`;
    case 'video':
      return 'Live video';
    case 'link':
      return 'A link to their site';
    case 'off':
      return shows.newUntil === undefined
        ? 'Nothing right now: it’s off'
        : 'Nothing yet: it’s just been added';
    case 'hidden':
      return 'Nothing: it’s hidden';
  }
}

/** A page's address as somebody reads it aloud: no scheme, no `www.`, no path. */
export function siteOf(href: string | null): string | null {
  if (href === null) return null;
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** The domain of where we'd answer them, to hold beside the camera's own site. */
export function senderDomain(ticket: TicketItem['ticket']): string | null {
  const address = ticket.email?.fromEmail ?? ticket.replyTo ?? null;
  return address?.split('@').at(-1) || null;
}

// ── Where each fix is ───────────────────────────────────────────────────────────────────────────

/** The camera on its lake's page in the console, with the way back. */
export const lakeCamPath = (cameraId: string, waterBodyId: string, here: string): string =>
  `${bodyConsoleHref(waterBodyId, here, 'cams')}&${new URLSearchParams({ lit: camLit(cameraId) })}`;

/** Where its pin and direction are set, and back to its lake. */
export const placePath = (cam: { _id: string; waterBodyId: string | null }, here: string): string =>
  `/admin/corpus?${new URLSearchParams(
    placingSearchFor({
      item: cam._id,
      from: cam.waterBodyId === null ? null : lakeCamPath(cam._id, cam.waterBodyId, here),
    }),
  )}`;

// ── The picker ──────────────────────────────────────────────────────────────────────────────────

/** The cameras whose name or lake holds every word typed, as the palette draws them. */
export function camGroups(cams: readonly StaffCamRow[], query: string): CommandGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = cams.filter(({ name, waterBodyName }) => {
    const held = `${name} ${waterBodyName ?? ''}`.toLowerCase();
    return words.every((word) => held.includes(word));
  });
  if (found.length === 0) return [];
  return [
    {
      id: 'cams',
      label: 'Lake cams',
      items: found
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((cam) => ({
          id: cam._id,
          label: cam.name,
          sub: cam.waterBodyName ?? CAM_WORDS.noLake,
          ...(cam.shows.as === 'hidden' && { meta: 'hidden' }),
          verb: 'pick',
        })),
    },
  ];
}
