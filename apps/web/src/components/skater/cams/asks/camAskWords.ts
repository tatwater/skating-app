/**
 * **Every word somebody asking about a camera reads** (B10): a skater who says what's wrong with one,
 * and above all the owner who wants theirs taken down. What's promised here is what staff do: the camera
 * comes down first and we write after, with no proof asked for and no time named, since a person does it.
 */

import type { api } from '@skating/convex/api';
import type { CameraFlagReason } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

/** A camera on a lake's page, as `lakeCams.listForBody` lists it. */
export type LakeCamView = FunctionReturnType<typeof api.lakeCams.listForBody>['cams'][number];

/** What whoever opens one of the forms gives it. */
export interface CamAskProps {
  cam: LakeCamView;
  /** It was sent. */
  onDone: () => void;
  onClose: () => void;
}

/** A flag's reasons: core's, less the owner's ask, which has its own form. */
export type CamFlagReason = Exclude<CameraFlagReason, 'my_camera'>;

/** In the order the form lists them. */
export const CAM_REASONS: Readonly<Record<CamFlagReason, string>> = {
  its_back: 'It’s back',
  wrong_place: 'It’s in the wrong place',
  points_another_way: 'It points another way',
  not_this_lake: 'It doesn’t show this lake',
  shows_a_home: 'It shows somebody’s home',
};

/** What can be said of this one. Only a camera that's off, and that we don't check, can be back. */
export const reasonsFor = (cam: Pick<LakeCamView, 'shows' | 'checked'>): CamFlagReason[] =>
  (Object.keys(CAM_REASONS) as CamFlagReason[]).filter(
    (reason) => reason !== 'its_back' || (cam.shows.as === 'off' && !cam.checked),
  );

export const FLAG_FORM = {
  title: 'What’s wrong?',
  note: 'Anything we should know?',
  optional: 'Optional',
  mine: 'It’s my camera',
  cancel: 'Cancel',
  send: 'Send',
  sent: 'Thanks. We’ll take a look.',
  sentBack: 'Thanks. We’ll take a look, and mark it on again if it is.',
  sentBefore: 'You’ve told us',
  /** Under a reason they've sent already, which a note is added to. */
  addsToIt: 'You’ve told us this one. What you write is added to it.',
  takeBack: 'Take it back',
  tookBack: 'Taken back.',
  notTakenBack: 'Not taken back. Try again in a minute.',
  notSent: 'That didn’t send. Try again in a minute.',
} as const;

export const OWNER_FORM = {
  title: 'Is this your camera?',
  reach: 'How do we reach you?',
  reachHelp: 'An address at the camera’s own site is quickest to confirm.',
  know: 'Anything we should know?',
  optional: 'Optional',
  cancel: 'Cancel',
  ask: 'Ask us to take it down',
  next: 'We’ll take it down first, then write to you to check it’s yours. You don’t have to prove anything now.',
  sent: 'Thanks. We’ll take it down, then write to you.',
  noAddress: 'We need an email address to answer you at.',
  notSent: FLAG_FORM.notSent,
} as const;

/** What an owner can ask of this camera, as it's shown now. */
export interface OwnerAsk {
  /** What happens when they ask. */
  offer: string;
  /** The box that takes the link as well, where there's something else to take. */
  linkToo: string | null;
}

export function ownerAsk(cam: Pick<LakeCamView, 'kind' | 'pageUrl' | 'onlyALink'>): OwnerAsk {
  const shown = cam.kind === 'youtube' ? 'video' : 'picture';
  // Nowhere to send anybody, so without its picture there's no camera left to list.
  if (cam.pageUrl === null) {
    return {
      offer: 'If you’d rather not have it here, tell us and we’ll take it off Gli.',
      linkToo: null,
    };
  }
  if (cam.onlyALink) {
    return {
      offer:
        'All we show is a link to your site. If you’d rather not have that here either, tell us and we’ll take it off Gli.',
      linkToo: null,
    };
  }
  return {
    offer: `If you’d rather not have it here, tell us and we’ll take the ${shown} down. Skaters will still see that there’s a camera, with a link to your site.`,
    linkToo: 'Take the link down too',
  };
}

/** Whose camera it is and its site: "Lake Morey Resort · lakemoreyresort.com". */
export function whoseCamera(cam: Pick<LakeCamView, 'name' | 'ownerName' | 'pageUrl'>): string {
  const who = cam.ownerName ?? cam.name;
  if (cam.pageUrl === null) return who;
  return `${who} · ${new URL(cam.pageUrl).hostname.replace(/^www\./, '')}`;
}
