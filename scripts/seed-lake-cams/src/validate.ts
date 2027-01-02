/**
 * What `cameras.json` must hold to before anything is loaded from it. Every problem is reported, not
 * only the first, each naming its camera.
 */

import {
  CAMERA_HIDDEN_REASONS,
  cameraSourceKey,
  MAX_CHECK_EVERY_MS,
  MIN_CHECK_EVERY_MS,
} from '@skating/core';
import { MINUTE_MS, sourceOf, staffSourceOf } from './row';
import type { Camera, CameraList, CameraSource, LatLng, Provenance, Publisher } from './types';

const STANDINGS = ['show', 'link', 'off'];
const KINDS = ['youtube', 'still', 'link'];
const BASES = ['writtenTerms', 'nothingForbids', 'linkOnly', 'ownerForbids'];
const SOURCES_FOR_KIND: Record<string, string[]> = {
  youtube: ['youtube'],
  still: ['vermontRoads', 'usgs', 'picture'],
  link: ['page'],
};

const CONFIDENCES = ['high', 'medium', 'low'];

/** Each publisher, and the cameras it publishes. */
const PUBLISHES: Record<Publisher, (source: CameraSource) => boolean> = {
  vermontRoadFeed: (s) => s.type === 'vermontRoads',
  usgs: (s) => s.type === 'usgs',
  phenocam: (s) => s.type === 'picture' && new URL(s.url).hostname === 'phenocam.nau.edu',
};

/** Owners who said no, by host: whatever a row's permission says, theirs are only ever links. */
const LINK_ONLY_HOSTS = [
  'pointbaymarina.com',
  'heroswelcome.com',
  'ipcamlive.com',
  'skylinewebcams.com',
];

/** Nothing a skater reads about a camera may say or imply the ice will hold (D3). */
const ICE_CLAIM = /\b(safe|safely|skat(e)?able|good to go|thick|solid|holds?|frozen over)\b/i;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value !== '';

/** A real calendar day, written `2027-01-01`. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

function isWebAddress(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//.test(value) && URL.canParse(value);
}

/** Inside the five states the app covers, with a little room. */
function inRegion(at: LatLng): boolean {
  return at.lat >= 40 && at.lat <= 48 && at.lng >= -80.5 && at.lng <= -66.5;
}

function addressesOf(camera: Camera): string[] {
  const source = camera.source;
  const own = source.type === 'picture' || source.type === 'page' ? [source.url] : [];
  return [...own, camera.owner.page].filter(isWebAddress);
}

function isLinkOnlyHost(address: string): boolean {
  const host = new URL(address).hostname;
  return LINK_ONLY_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

function sourceProblems(camera: Camera): string[] {
  const { source, kind, standing } = camera;
  const problems: string[] = [];
  if (!SOURCES_FOR_KIND[kind]?.includes(source.type))
    problems.push(`a ${kind} camera can't come from ${source.type}`);
  if (source.type === 'youtube') {
    if (!/^UC[\w-]{22}$/.test(source.channelId)) problems.push('needs a YouTube channel id');
    if (source.matchWords.length === 0) {
      if (standing !== 'off') problems.push('needs the words that pick out its stream');
      // The checker skips a stream without words, and its notes are all that tells staff why.
      else if (!filled(camera.notes))
        problems.push('has no match words, so it is never checked: its notes must say why');
    }
    if (source.matchWords.some((words) => !filled(words) || words !== words.toLowerCase()))
      problems.push('needs its match words in lowercase');
  }
  if (source.type === 'vermontRoads' && !filled(source.cameraId))
    problems.push('needs a camera id');
  if (source.type === 'usgs' && !filled(source.camId)) problems.push('needs a camera id');
  if (source.type === 'picture' || source.type === 'page') {
    if (!isWebAddress(source.url)) problems.push('needs a web address');
  }
  if (source.type === 'picture' && source.robotsDisallowed === true && standing === 'show')
    problems.push("can't be shown: its site rules out fetching the picture");
  if (source.type === 'picture' && source.checkEveryMinutes !== undefined) {
    const every = source.checkEveryMinutes * MINUTE_MS;
    if (!(every >= MIN_CHECK_EVERY_MS && every <= MAX_CHECK_EVERY_MS))
      problems.push('has a pace outside what the checker keeps to');
  }
  return problems;
}

/** A value is published by the camera's own publisher or is our guess, and says what it rests on. */
function provenanceProblems(camera: Camera, what: string, value: Provenance): string[] {
  if (value.source === 'guess') {
    return CONFIDENCES.includes(value.confidence) && filled(value.reason)
      ? []
      : [`guesses its ${what} without a confidence and a reason`];
  }
  if (value.source !== 'published') return [`has a ${what} that is neither published nor a guess`];
  const problems: string[] = [];
  const publishes = PUBLISHES[value.publisher];
  if (publishes === undefined) problems.push(`has a published ${what} that doesn't say whose`);
  else if (!publishes(camera.source))
    problems.push(`has a ${what} from ${value.publisher} but isn't their camera`);
  if (!filled(value.check) || !isDay(value.checkedOn))
    problems.push(`has a published ${what} nobody checked`);
  return problems;
}

function placementProblems(camera: Camera): string[] {
  const { position, direction, width } = camera;
  const problems: string[] = [];
  for (const [what, value] of Object.entries({ position, direction, width })) {
    if (value !== null) problems.push(...provenanceProblems(camera, what, value));
  }
  if (position !== null && !inRegion(position)) problems.push('its position is outside our region');
  if (direction !== null && !(direction.degrees >= 0 && direction.degrees < 360))
    problems.push('needs its direction from 0 up to 360 degrees');
  if (width !== null && !(width.degrees > 0 && width.degrees <= 180))
    problems.push('needs its width above 0 and up to 180 degrees');
  if (width !== null && direction === null) problems.push('has a width but no direction');
  if (filled(camera.noPin) !== (position === null))
    problems.push('needs either a position or why it has none');
  if (filled(camera.noDirection) !== (direction === null))
    problems.push('needs either a direction or why it has none');
  if (camera.privateHome === true && (position !== null || direction !== null))
    problems.push("may be at somebody's home, so it can't be placed");
  return problems;
}

function cameraProblems(camera: Camera): string[] {
  const problems: string[] = [];
  const { standing, kind, permission, waterBody } = camera;
  if (!SLUG.test(camera.key)) problems.push('needs a key of lowercase words joined by hyphens');
  if (!STANDINGS.includes(standing)) problems.push(`unknown standing "${standing}"`);
  if (!KINDS.includes(kind)) problems.push(`unknown kind "${kind}"`);
  for (const field of ['name', 'place', 'credit'] as const) {
    if (!filled(camera[field])) problems.push(`needs a ${field}`);
    else if (ICE_CLAIM.test(camera[field])) problems.push(`its ${field} says something about ice`);
  }
  if (!filled(camera.owner.name)) problems.push('needs an owner');
  if (!isWebAddress(camera.owner.page)) problems.push("needs its owner's page");
  problems.push(...sourceProblems(camera));

  if (!BASES.includes(permission.basis) || !filled(permission.evidence))
    problems.push('needs a permission basis and what it rests on');
  if (!isDay(permission.lookedOn)) problems.push('needs the day we looked for its terms');
  if (standing === 'show') {
    if (kind === 'link') problems.push('a link is never shown as a picture');
    if (permission.basis !== 'writtenTerms' && permission.basis !== 'nothingForbids')
      problems.push(`can't be shown on "${permission.basis}"`);
  }
  if (standing === 'link' && kind !== 'link') problems.push('listed as a link but is not one');
  if (
    kind !== 'link' &&
    (permission.basis === 'ownerForbids' || addressesOf(camera).some(isLinkOnlyHost))
  )
    problems.push('its owner allows only a link');

  if (waterBody === null) {
    if (!filled(camera.missingWaterBody)) problems.push('needs a water body, or why it has none');
  } else {
    if (!filled(waterBody.name) || !/^(NY|VT|NH|ME|MA)$/.test(waterBody.state))
      problems.push('needs its water body by name and state');
    if (!inRegion(waterBody.near)) problems.push('its water body is outside our region');
  }

  problems.push(...placementProblems(camera));

  if (standing === 'off') {
    if (camera.lastSeen !== null && !isDay(camera.lastSeen))
      problems.push('is off, and needs the day it was last seen, or null');
  } else if (camera.lastSeen !== undefined) problems.push('has a last-seen day but is not off');
  return problems;
}

/** Every problem in the list, each as `key: what is wrong`. Empty means it may be loaded. */
export function validateList(list: CameraList): string[] {
  const problems: string[] = [];
  const seenKeys = new Set<string>();
  for (const { key } of [...list.cameras, ...list.notGoingIn]) {
    if (seenKeys.has(key)) problems.push(`${key}: the key is used twice`);
    seenKeys.add(key);
  }
  const seenSources = new Map<string, string>();
  const sameAs = (key: string, source: string | null) => {
    if (source === null) return;
    const first = seenSources.get(source);
    if (first !== undefined) problems.push(`${key}: the same camera as ${first}`);
    else seenSources.set(source, key);
  };
  for (const camera of list.cameras) {
    problems.push(...cameraProblems(camera).map((p) => `${camera.key}: ${p}`));
    const was = camera.source.type === 'page' ? camera.source.pictureWas : undefined;
    sameAs(camera.key, cameraSourceKey(sourceOf(camera.source), was));
    if (was !== undefined && !isWebAddress(was)) {
      problems.push(`${camera.key}: the picture it used to show needs a full address`);
    }
  }
  for (const row of list.notGoingIn) {
    const say = (p: string) => problems.push(`${row.key}: ${p}`);
    if (!SLUG.test(row.key)) say('needs a key of lowercase words joined by hyphens');
    if (!filled(row.name) || !filled(row.place)) say('needs a name and a place');
    if (!filled(row.reason) || !CAMERA_HIDDEN_REASONS.includes(row.hidden))
      say('needs the reason it is not going in');
    sameAs(row.key, cameraSourceKey(staffSourceOf(row)));
    if (!isWebAddress(row.address)) say('needs its address');
    if (!isDay(row.lookedOn)) say('needs the day we looked');
    if (!Number.isInteger(row.covers) || row.covers < 1) say('must stand for at least one camera');
  }
  return problems;
}
