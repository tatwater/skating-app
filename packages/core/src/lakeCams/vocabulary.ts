/**
 * Lake cams: public webcams that look at a lake (`plans/phases/B10-lake-cams.md`). The words.
 * Nothing here, and nothing built on it, reads a picture or says anything about the ice (D3).
 */

/** How a camera reaches us: a YouTube stream, a still picture we keep the newest of, or a link out. */
export const CAMERA_KINDS = ['youtube', 'still', 'link'] as const;
export type CameraKind = (typeof CAMERA_KINDS)[number];

/** Where a still comes from: a plain picture address, Vermont's road feed, or USGS. */
export const STILL_SOURCES = ['address', 'vermont_roads', 'usgs'] as const;
export type StillSource = (typeof STILL_SOURCES)[number];

/**
 * What we found when we looked at who may show a camera: written terms allow it; none were found
 * against it; its owner said yes (the only one that follows an owner's "no"); or nothing forbids it, but
 * there is nothing of theirs we can show, so it's a link. Each is kept with the date somebody looked.
 */
export const CAMERA_PERMISSIONS = [
  'written_terms',
  'none_found_against',
  'owner_said_yes',
  'link_only',
] as const;
export type CameraPermission = (typeof CAMERA_PERMISSIONS)[number];

/** How an owner's "no" reached us: their site or video host forbids it, or they asked. */
export const OWNER_NO_SOURCES = ['terms', 'asked'] as const;
export type OwnerNoSource = (typeof OWNER_NO_SOURCES)[number];

/** What somebody may say is wrong with a camera. `my_camera` opens the owner's form, never a flag. */
export const CAMERA_FLAG_REASONS = [
  'wrong_place',
  'points_another_way',
  'not_this_lake',
  'shows_a_home',
  'my_camera',
] as const;
export type CameraFlagReason = (typeof CAMERA_FLAG_REASONS)[number];

/** Why a camera is kept for staff only, so a suggestion of it is recognized. Skaters see nothing. */
export const CAMERA_HIDDEN_REASONS = [
  'no_lake_in_view',
  'gone_for_good',
  'owner_wants_no_link',
  'shows_a_home',
] as const;
export type CameraHiddenReason = (typeof CAMERA_HIDDEN_REASONS)[number];

/** What the checker can find wrong, each kept as a spell with a start and an end. */
export const CAMERA_TROUBLES = [
  'dark',
  'stuck',
  /** A file too small to be a picture of anything (`looksBlank`). */
  'tiny_file',
  'size_changed',
  'address_moved',
  'certificate',
  'embedding_off',
  'unclear_match',
] as const;
export type CameraTrouble = (typeof CAMERA_TROUBLES)[number];
