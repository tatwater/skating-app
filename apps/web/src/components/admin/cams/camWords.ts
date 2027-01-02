import type {
  CameraHiddenReason,
  CameraPermission,
  CameraStanding,
  GuessConfidence,
  OwnerNoSource,
  Placed,
} from '@skating/core';
import type { StaffCam } from './camTypes';

/** What staff read about taking a lake cam down, in the Inbox and on the lake's page alike. */

/** How an owner's "no" reached us, as a person picks it. */
export const OWNER_NO_WORDS: Record<OwnerNoSource, string> = {
  asked: 'The owner asked',
  terms: 'Their terms say no',
};

/** Why a camera is hidden completely, as a person picks it. */
export const HIDDEN_WORDS: Record<CameraHiddenReason, string> = {
  owner_wants_no_link: 'The owner doesn’t want the link either',
  shows_a_home: 'It shows somebody’s home',
  no_lake_in_view: 'There’s no lake in view',
  gone_for_good: 'It’s gone for good',
};

/** What lets us show a camera, as a person picks it. */
export const PERMISSION_WORDS: Record<CameraPermission, string> = {
  written_terms: 'Their written terms allow it',
  none_found_against: 'We looked and found nothing against it',
  owner_said_yes: 'The owner said yes',
  link_only: 'We may only link to it',
};

export type TakeDownFact = { label: string; value: string };

/** What *Take it down* does: now, what stays, and later. */
export function takeDownFacts(standing: CameraStanding, hasLink: boolean): TakeDownFact[] {
  return [
    {
      label: 'Now',
      value:
        standing === 'play'
          ? 'Picture stops, our copies are deleted'
          : 'We don’t show its picture, and now we never will',
    },
    {
      label: 'Stays',
      value: !hasLink
        ? 'Nothing for skaters: we have no page of theirs to link to'
        : standing === 'hidden'
          ? 'Skaters still see nothing of it'
          : 'The mark, with a link to their site',
    },
    { label: 'Later', value: 'Can’t be added back without their yes' },
  ];
}

/** What *Hide it completely* does. */
export function hideFacts(
  standing: CameraStanding,
  reason: CameraHiddenReason | null,
): TakeDownFact[] {
  return [
    {
      label: 'Now',
      value:
        standing === 'play'
          ? 'The mark and the link go, our copies are deleted'
          : 'The mark and the link go',
    },
    { label: 'Stays', value: 'Staff still see it here, so we know it if somebody suggests it' },
    {
      label: 'Later',
      value:
        reason === 'owner_wants_no_link'
          ? 'Their picture can’t come back without their yes'
          : 'You can stop hiding it',
    },
  ];
}

// ── Where it stands ─────────────────────────────────────────────────────────────────────────────

const GUESS_WORDS: Readonly<Record<GuessConfidence, string>> = {
  high: 'We’re fairly sure',
  medium: 'Our best guess',
  low: 'Mostly a guess',
};

/** Who publishes a place, by the launch list's short name for them. */
const PUBLISHERS: Readonly<Record<string, string>> = {
  usgs: 'the U.S. Geological Survey',
  vermontRoadFeed: 'Vermont’s list of road cameras',
  phenocam: 'the PhenoCam network',
};

/** Who says so, for one part of a camera's place. */
export function placedWords(placed: Placed, nameOf: (userId: string) => string | null): string {
  if (placed.from === 'guess') return GUESS_WORDS[placed.confidence ?? 'medium'];
  if (placed.from === 'published') {
    const { publisher = 'its owner' } = placed;
    return `From ${PUBLISHERS[publisher] ?? publisher}`;
  }
  return `Checked by ${nameOf(placed.byUserId) ?? 'staff'}`;
}

/** What skaters can go back through, or `null` for a camera that has no pictures of ours to keep. */
export function dayWords(
  cam: Pick<StaffCam, 'kind' | 'canCheck' | 'earlierPictures'> & {
    camera: Pick<StaffCam['camera'], 'newestOnly'>;
  },
): string | null {
  if (cam.kind !== 'still' || !cam.canCheck) return null;
  if (cam.camera.newestOnly === true) return 'Its newest picture only';
  const n = cam.earlierPictures;
  return n === 0
    ? 'No earlier pictures yet'
    : `${n} earlier ${n === 1 ? 'picture' : 'pictures'}, from the last day`;
}
