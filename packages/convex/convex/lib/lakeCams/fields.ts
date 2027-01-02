/** What every writer of a camera's row goes through, a person's or the loader's: checked, and tidied. */

import {
  addressKey,
  type CameraPlacement,
  type CameraSource,
  cameraSourceKey,
  isWebAddress,
  isYouTubeChannelId,
  keyWithoutTime,
  MAX_CAMERA_ADDRESS_CHARS,
  MAX_CAMERA_CREDIT_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_CAMERA_NOTE_CHARS,
  MAX_CAMERA_OWNER_CHARS,
  MAX_CAMERA_PLACE_CHARS,
  normalizeBearing,
  normalizeWidth,
  streamWords,
} from '@skating/core';
import { type ObjectType, v } from 'convex/values';
import { type cameraFields, cameraPlacement } from './validators';

export type CameraFields = ObjectType<typeof cameraFields>;
const placement = v.object(cameraPlacement);
type StoredPlacement = (typeof placement)['type'];

const TEXT_CAPS = {
  name: MAX_CAMERA_NAME_CHARS,
  place: MAX_CAMERA_PLACE_CHARS,
  ownerName: MAX_CAMERA_OWNER_CHARS,
  credit: MAX_CAMERA_CREDIT_CHARS,
  pageUrl: MAX_CAMERA_ADDRESS_CHARS,
  pictureWas: MAX_CAMERA_ADDRESS_CHARS,
  noLink: MAX_CAMERA_NOTE_CHARS,
  noPin: MAX_CAMERA_NOTE_CHARS,
  noDirection: MAX_CAMERA_NOTE_CHARS,
  toConfirm: MAX_CAMERA_NOTE_CHARS,
  notes: MAX_CAMERA_NOTE_CHARS,
} as const;

function sourceRefusal(source: CameraSource): string | null {
  if (source.kind === 'youtube') {
    if (!isYouTubeChannelId(source.channelId)) return 'That isn’t a YouTube channel’s id.';
    return source.matchWords.join(' ').length > MAX_CAMERA_NOTE_CHARS
      ? 'Those are too many words to tell a stream by.'
      : null;
  }
  if (source.kind === 'link') return null;
  if (source.from === 'address') {
    return isWebAddress(source.url) && source.url.length <= MAX_CAMERA_ADDRESS_CHARS
      ? null
      : 'The picture’s address isn’t a web address.';
  }
  const named = source.from === 'usgs' ? [source.cameraId] : [source.netId, source.id];
  return named.every((id) => id.trim() !== '' && id.length <= MAX_CAMERA_NAME_CHARS)
    ? null
    : 'The camera’s id is missing.';
}

/** A source as it's stored: our words for a stream in order, and no stray spaces round an id. */
function tidied(source: CameraSource): CameraSource {
  if (source.kind === 'link') return source;
  if (source.kind === 'youtube') return { ...source, matchWords: streamWords(source.matchWords) };
  if (source.from === 'address') return { ...source, url: source.url.trim() };
  return source.from === 'usgs'
    ? { ...source, cameraId: source.cameraId.trim() }
    : { ...source, netId: source.netId.trim(), id: source.id.trim() };
}

/**
 * A camera's own fields as they may be stored, with the keys it's recognized by, or why they may not
 * be. Says nothing of its lake's room ({@link camRoomRefusal}) or of another row with its key.
 */
export function readCamera<F extends CameraFields>(
  typed: F,
): { ok: true; fields: F & { sourceKey?: string; pageKey?: string } } | { ok: false; why: string } {
  const refuse = (why: string) => ({ ok: false as const, why });
  const fields = { ...typed };
  for (const key of Object.keys(TEXT_CAPS) as (keyof typeof TEXT_CAPS)[]) {
    const text = fields[key]?.trim();
    if (text === undefined) continue;
    if (text.length > TEXT_CAPS[key])
      return refuse(`Its ${key} is over ${TEXT_CAPS[key]} characters.`);
    if (text === '') delete fields[key];
    else (fields as CameraFields)[key] = text;
  }
  if (!fields.name) return refuse('A camera needs a name.');
  if (fields.pageUrl !== undefined && !isWebAddress(fields.pageUrl)) {
    return refuse('The owner’s page isn’t a web address.');
  }
  if ((fields.permission?.evidence?.length ?? 0) > MAX_CAMERA_NOTE_CHARS) {
    return refuse(`What lets us show it is over ${MAX_CAMERA_NOTE_CHARS} characters.`);
  }
  fields.source = tidied(fields.source);
  const bad = sourceRefusal(fields.source);
  if (bad !== null) return refuse(bad);
  if (fields.source.kind !== 'link') delete fields.pictureWas;
  if (fields.pictureWas !== undefined && !isWebAddress(fields.pictureWas)) {
    return refuse('The picture it used to show isn’t a web address.');
  }
  const sourceKey = cameraSourceKey(fields.source, fields.pictureWas) ?? undefined;
  // A link's page may be the picture itself, and then a time after it doesn't count either.
  const pageKey = keyWithoutTime((fields.pageUrl && addressKey(fields.pageUrl)) ?? '') || undefined;
  return { ok: true, fields: { ...fields, sourceKey, pageKey } };
}

/** A placement as it may be stored, or `null` when a number in it isn't one or a note is too long. */
export function readPlacement({
  pin,
  direction,
  width,
}: Pick<StoredPlacement, 'pin' | 'direction' | 'width'>): StoredPlacement | null {
  const bearingDeg = direction && normalizeBearing(direction.bearingDeg);
  const widthDeg = width && normalizeWidth(width.widthDeg);
  if (bearingDeg === null || widthDeg === null) return null;
  if (pin && !(Math.abs(pin.point.lat) <= 90 && Math.abs(pin.point.lng) <= 180)) return null;
  const notes = [pin, direction, width].flatMap((part) =>
    part && 'note' in part.placed ? (part.placed.note ?? []) : [],
  );
  if (notes.some((note) => note.length > MAX_CAMERA_NOTE_CHARS)) return null;
  return {
    ...(pin ? { pin } : {}),
    ...(direction && bearingDeg !== undefined ? { direction: { ...direction, bearingDeg } } : {}),
    ...(width && widthDeg !== undefined ? { width: { ...width, widthDeg } } : {}),
  } satisfies CameraPlacement;
}
