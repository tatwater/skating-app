/**
 * **Staff's writes of a camera** (B10 §4, §5): what `lakeCamsStaff.ts`, a suggestion's approval and the
 * undos (`undoHandlersCameras.ts`) call. Each leaves one audit row whose metadata holds what it
 * replaced (`prev`), and a write that would change nothing leaves none.
 *
 * {@link change} is the one way a camera's row is written here, and it holds the two rules that matter
 * most, whatever calls it:
 * - an owner's "no" comes off only with their recorded yes, or by undoing the row that recorded it;
 * - a camera that may not play keeps no picture, and one set to its newest only keeps no other: they're
 *   deleted in the same transaction.
 */

import {
  agoMs,
  type CameraHiddenReason,
  cameraStanding,
  MAX_CAMERA_NOTE_CHARS,
  MAX_CHECK_EVERY_MS,
  MIN_CHECK_EVERY_MS,
  mayBeSameStream,
  type OwnerNoSource,
  sameJson,
} from '@skating/core';
import { ConvexError, type Infer, type ObjectType, v } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import {
  type AuditReasonOrText,
  checkedReason,
  composed,
  type ModerationAction,
  writeAudit,
} from '../audit';
import { resolveSurvivor } from '../bodies';
import type { latLng } from '../validators';
import { dropDay } from './day';
import { type CameraFields, readCamera, readPlacement } from './fields';
import {
  allCams,
  camRoomRefusal,
  checksOf,
  deleteCamera,
  dropPicture,
  PictureInTheWay,
  rightsOf,
  stateOf,
} from './rows';
import { cameraFields, cameraPermission } from './validators';

type Camera = Doc<'lakeCams'>;
type Staff = Pick<Doc<'profiles'>, '_id'>;
type Patch = Partial<Omit<Camera, '_id' | '_creationTime'>>;
type Point = Infer<typeof latLng>;

const DAY_MS = 86_400_000;
const FIELD_KEYS = Object.keys(cameraFields) as (keyof CameraFields)[];

const orNull = <T extends Parameters<typeof v.union>[number]>(field: T) =>
  v.optional(v.union(field, v.null()));

/** `cameraFields` in part. `null` clears a field; one left out stays as it is. */
export const cameraEdits = {
  name: v.optional(v.string()),
  source: v.optional(cameraFields.source),
  waterBodyId: orNull(v.id('waterBodies')),
  place: orNull(v.string()),
  pictureWas: orNull(v.string()),
  pageUrl: orNull(v.string()),
  noLink: orNull(v.string()),
  ownerName: orNull(v.string()),
  credit: orNull(v.string()),
  permission: orNull(cameraPermission),
  privateHome: orNull(v.boolean()),
  noPin: orNull(v.string()),
  noDirection: orNull(v.string()),
  weakView: orNull(v.boolean()),
  newestOnly: orNull(v.boolean()),
  expectedEveryMs: orNull(v.number()),
  checkEveryMs: orNull(v.number()),
  toConfirm: orNull(v.string()),
  notes: orNull(v.string()),
};
export type CameraEdits = ObjectType<typeof cameraEdits>;

function refuse(why: string): never {
  throw new ConvexError(why);
}

export async function cameraOr(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<Camera> {
  return (await ctx.db.get(cameraId)) ?? refuse('That camera isn’t here any more.');
}

// ── What staff typed ────────────────────────────────────────────────────────────────────────────

const EMAIL_ADDRESS = /[^\s@/:<>()]+@[^\s@/]+\.[a-z]{2,}/i;

/** An owner's contact address stays with their message, which is cleared; a camera's row is kept. */
function refuseContact(...texts: (string | null | undefined)[]): void {
  if (texts.some((text) => EMAIL_ADDRESS.test(text ?? ''))) {
    refuse('Please leave email addresses out. The owner’s stays with their message.');
  }
}

function noteOf(typed: string | undefined): string | undefined {
  const note = typed?.trim();
  if (!note) return undefined;
  if (note.length > MAX_CAMERA_NOTE_CHARS) {
    refuse(`That note is over ${MAX_CAMERA_NOTE_CHARS} characters.`);
  }
  refuseContact(note);
  return note;
}

/** A time somebody gave for something that has happened. */
function pastTime(at: number, what: string, now: number): number {
  if (!(at > 0) || agoMs(at, now) === null) refuse(`The day ${what} can’t be in the future.`);
  return Math.min(at, now);
}

/** What only a person's typing gets wrong, which `readCamera` leaves be. */
function refuseFields(typed: CameraEdits, now: number): void {
  const { name, place, ownerName, credit, noLink, noPin, noDirection, toConfirm, notes } = typed;
  refuseContact(name, place, ownerName, credit, noLink, noPin, noDirection, toConfirm, notes);
  refuseContact(typed.permission?.evidence);
  if (typed.permission) pastTime(typed.permission.lookedAt, 'somebody looked', now);
  const { checkEveryMs: every, expectedEveryMs: expected } = typed;
  if (typeof every === 'number' && !(every >= MIN_CHECK_EVERY_MS && every <= MAX_CHECK_EVERY_MS)) {
    refuse('We can check a camera every 5 minutes at most, and once a day at least.');
  }
  if (typeof expected === 'number' && !(expected > 0 && Number.isFinite(expected))) {
    refuse('How often its picture changes has to be more than nothing.');
  }
}

/** The lake a camera goes on, past any merge. */
async function lakeFor(ctx: MutationCtx, waterBodyId: Id<'waterBodies'>) {
  const lake = await resolveSurvivor(ctx, waterBodyId);
  if (lake === null || lake.removedAt !== undefined) return refuse('That lake isn’t on the map.');
  return lake._id;
}

/** When a camera's owner said no to its picture, or `null`. The launch data can hide one for its owner
 *  without a "no" of its own on the row. */
const noAt = ({ ownerNo, hidden, permission }: Pick<Camera, 'ownerNo' | 'hidden' | 'permission'>) =>
  ownerNo?.at ??
  (hidden?.reason === 'owner_wants_no_link' && permission?.basis !== 'owner_said_yes'
    ? hidden.at
    : null);

/**
 * Why this can't go in beside the cameras already here, or `null`: one of them is this camera, or the
 * owner of one said no to what this would show. `since`: only a "no" from then on counts.
 */
async function clashRefusal(
  ctx: MutationCtx,
  camera: Pick<Camera, keyof CameraFields | 'sourceKey' | 'pageKey' | 'ownerNo' | 'hidden'>,
  was?: Camera,
  since = Number.NEGATIVE_INFINITY,
): Promise<string | null> {
  const self = was?._id;
  const others = (await allCams(ctx)).filter((c) => c._id !== self);
  const named = (c: Camera) => c.name.toLowerCase() === camera.name.toLowerCase();
  const twin = others.find(
    (c) =>
      (camera.sourceKey !== undefined && c.sourceKey === camera.sourceKey) ||
      // A page can hold several cameras, so a link is the same one only by its name too.
      (camera.source.kind === 'link' &&
        camera.pageKey !== undefined &&
        c.pageKey === camera.pageKey &&
        named(c)),
  );
  if (twin !== undefined) {
    const but =
      twin.hidden !== undefined
        ? ' It’s hidden from skaters.'
        : twin.ownerNo !== undefined
          ? ' Its owner said no, so it’s shown as a link.'
          : twin.pictureWas !== undefined
            ? ' It’s a link, and we don’t ask for its picture.'
            : '';
    return `We already have that camera: ${twin.name}.${but}`;
  }
  // One that showed the same thing already isn't asked again: its name can be put right.
  const showedIt =
    was !== undefined &&
    plays(was) &&
    sameJson(was.source, camera.source) &&
    was.pageKey === camera.pageKey;
  if (!plays(camera) || showedIt) return null;
  const no = others.find((c) => {
    const at = noAt(c);
    return (
      at !== null &&
      at >= since &&
      (mayBeSameStream(c.source, camera.source) ||
        (camera.pageKey !== undefined && c.pageKey === camera.pageKey))
    );
  });
  return no === undefined
    ? null
    : `The owner of ${no.name} said no, and this looks like the same page or channel. Make it a link, or record their yes on ${no.name} first.`;
}

const plays = (camera: Parameters<typeof rightsOf>[0]) =>
  cameraStanding(rightsOf(camera)) === 'play';

/** Refused where a skater would find nothing at all, and nothing says why. */
function refuseNothingToShow(camera: Parameters<typeof rightsOf>[0]): void {
  const { hidden, pageUrl } = camera;
  if (
    hidden === undefined &&
    pageUrl === undefined &&
    cameraStanding(rightsOf(camera)) === 'hidden'
  ) {
    refuse('Skaters would see nothing here. Add the owner’s page, so there’s something to open.');
  }
}

// ── The one write ───────────────────────────────────────────────────────────────────────────────

/** What a change replaced or put in place, by field; `null` for a field that wasn't there. */
type Recorded = Record<string, unknown>;

interface Say {
  action: ModerationAction;
  reason: AuditReasonOrText;
  /** This write is the owner's yes, or undoes the row that recorded their "no". */
  liftsNo?: true;
  /** What else its undo needs. */
  extra?: Recorded;
}

/**
 * Patch a camera and write its audit row, or do neither when nothing would change (`null`). A camera
 * that may not play afterwards, or whose source moved, loses every picture we hold of it here.
 */
async function change(
  ctx: MutationCtx,
  actor: Staff,
  camera: Camera,
  patch: Patch,
  { action, reason, liftsNo, extra }: Say,
): Promise<Id<'moderationActions'> | null> {
  const now = Date.now();
  const prev: Recorded = {};
  const next: Recorded = {};
  for (const key of Object.keys(patch) as (keyof Patch)[]) {
    if (sameJson(camera[key], patch[key])) continue;
    prev[key] = camera[key] ?? null;
    next[key] = patch[key] ?? null;
  }
  if (Object.keys(next).length === 0 && extra === undefined) return null;
  const after: Camera = { ...camera, ...patch };
  if (camera.ownerNo !== undefined && after.ownerNo === undefined && liftsNo !== true) {
    throw new Error('An owner’s “no” comes off only with their yes');
  }
  const moved = 'source' in next;
  const stops = moved || !plays(after);
  await ctx.db.patch(camera._id, {
    ...patch,
    ...(stops ? { onSince: undefined } : {}),
    updatedAt: now,
  });
  if (stops) {
    await dropPicture(ctx, camera._id);
    await endTroubles(ctx, camera, now);
  } else if (after.newestOnly === true) await dropDay(ctx, camera._id);
  if (moved) await forgetChecks(ctx, camera._id);
  return writeAudit(ctx, {
    actorId: actor._id,
    action,
    targetType: 'lakeCam',
    targetId: camera._id,
    reason,
    metadata: {
      cameraName: after.name,
      ...(after.waterBodyId !== undefined ? { waterBodyId: after.waterBodyId } : {}),
      prev,
      next,
      ...extra,
    },
    createdAt: now,
  });
}

/** Nobody checks it now, so nothing would ever end these. A YouTube camera's leave no history. */
async function endTroubles(ctx: MutationCtx, camera: Camera, now: number): Promise<void> {
  const open = await ctx.db
    .query('lakeCamTroubles')
    .withIndex('by_camera_ended', (q) => q.eq('cameraId', camera._id).eq('endedAt', undefined))
    .take(100);
  for (const { _id } of open) {
    if (camera.source.kind === 'youtube') await ctx.db.delete(_id);
    else await ctx.db.patch(_id, { endedAt: now });
  }
}

/**
 * What was learned of the old source says nothing of the new one, and would date the new one's first
 * picture by the old one's last. When its owner was last visited is kept: that promise still holds. So
 * is `storing`, which finds a file a cut-off run left.
 */
async function forgetChecks(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<void> {
  const checks = await checksOf(ctx, cameraId);
  if (checks === null) return;
  await ctx.db.replace(checks._id, {
    cameraId,
    ...(checks.visitedAt !== undefined ? { visitedAt: checks.visitedAt } : {}),
    ...(checks.storing !== undefined ? { storing: checks.storing } : {}),
    failuresInARow: 0,
    recent: [],
    changes: [],
  });
}

// ── Add and edit ────────────────────────────────────────────────────────────────────────────────

export interface StaffPlacement {
  point: Point;
  bearingDeg?: number;
  widthDeg?: number;
}

/**
 * Add a camera. `placement` is the staff member's own, so it's vouched for from the start. Refuses one
 * that's here already by its name; that camera isn't touched.
 */
export async function addCamera(
  ctx: MutationCtx,
  actor: Staff,
  typed: CameraFields,
  placement?: StaffPlacement,
  /** The skater's ask it answers, whose own undo is the one that takes it back. */
  requestId?: Id<'waterBodyRequests'>,
): Promise<Id<'lakeCams'>> {
  const now = Date.now();
  refuseFields(typed, now);
  const read = readCamera(typed);
  if (!read.ok) return refuse(read.why);
  const { fields } = read;
  if (fields.waterBodyId === undefined) return refuse('Pick the lake it looks at.');
  const waterBodyId = await lakeFor(ctx, fields.waterBodyId);
  const row = {
    ...fields,
    waterBodyId,
    ...(placement !== undefined ? partsOf(actor, placement, now) : {}),
  };
  const full = await camRoomRefusal(ctx, waterBodyId);
  const clash = await clashRefusal(ctx, row);
  if (clash !== null || full !== null) refuse((clash ?? full) as string);
  refuseNothingToShow(row);
  const cameraId = await ctx.db.insert('lakeCams', {
    ...row,
    addedByUserId: actor._id,
    createdAt: now,
    updatedAt: now,
  });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'add_lake_cam',
    targetType: 'lakeCam',
    targetId: cameraId,
    reason: composed`Added ${fields.name}`,
    metadata: {
      cameraName: fields.name,
      waterBodyId,
      ...(requestId !== undefined ? { requestId } : {}),
    },
    createdAt: now,
  });
  return cameraId;
}

/** Edit what staff typed of a camera. Never its owner's "no", whether it's hidden, or its place. */
export async function editCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  edits: CameraEdits,
): Promise<void> {
  refuseFields(edits, Date.now());
  const camera = await cameraOr(ctx, cameraId);
  const typed = Object.fromEntries(
    FIELD_KEYS.flatMap((key) => {
      const value = edits[key] === undefined ? camera[key] : edits[key];
      return value === null || value === undefined ? [] : [[key, value]];
    }),
  ) as CameraFields;
  // One made a link is still known by its picture, or somebody could send that in and we'd ask for it again.
  // An undo doesn't come by here: it puts back what was there, so an address pasted by mistake isn't kept.
  const { source } = camera;
  if (edits.pictureWas === undefined && source.kind === 'still' && source.from === 'address') {
    typed.pictureWas = source.url;
  }
  await change(ctx, actor, camera, await readEdit(ctx, camera, typed), {
    action: 'edit_lake_cam',
    reason: composed`Edited ${camera.name}`,
  });
}

/** A camera's fields as an edit, or an edit's undo, would leave them: checked against the rest. */
async function readEdit(ctx: MutationCtx, camera: Camera, typed: CameraFields): Promise<Patch> {
  const read = readCamera(typed);
  if (!read.ok) return refuse(read.why);
  const patch: Patch = {
    ...Object.fromEntries(FIELD_KEYS.map((key) => [key, undefined])),
    ...read.fields,
  };
  const changed = (...keys: (keyof Patch)[]) =>
    keys.some((key) => !sameJson(camera[key], patch[key]));
  if (camera.ownerNo !== undefined) {
    if (changed('source')) {
      refuse('Its owner said no, so what it shows can’t be changed. Record their yes first.');
    }
    if (changed('permission') && patch.permission?.basis === 'owner_said_yes') {
      refuse('Its owner said no. To show it again, record their yes.');
    }
  }
  if (changed('waterBodyId')) {
    if (patch.waterBodyId !== undefined) {
      patch.waterBodyId = await lakeFor(ctx, patch.waterBodyId);
      const full = await camRoomRefusal(ctx, patch.waterBodyId, camera._id);
      if (full !== null) refuse(full);
    } else if (camera.hidden === undefined) {
      refuse('A camera skaters can see needs a lake. Hide it first if it’s on none.');
    }
  }
  const after: Camera = { ...camera, ...patch };
  if (changed('source', 'pictureWas', 'pageUrl', 'permission', 'name')) {
    const clash = await clashRefusal(ctx, after, camera);
    if (clash !== null) refuse(clash);
  }
  if (cameraStanding(rightsOf(camera)) !== 'hidden') refuseNothingToShow(after);
  return patch;
}

// ── Its place ───────────────────────────────────────────────────────────────────────────────────

/** Placement parts as this person says them. */
function partsOf(
  actor: Staff,
  { point, bearingDeg, widthDeg }: Partial<StaffPlacement>,
  now: number,
): Pick<Camera, 'pin' | 'direction' | 'width'> {
  const placed = { from: 'person' as const, byUserId: actor._id, at: now };
  return (
    readPlacement({
      ...(point !== undefined ? { pin: { point, placed } } : {}),
      ...(bearingDeg !== undefined ? { direction: { bearingDeg, placed } } : {}),
      ...(widthDeg !== undefined ? { width: { widthDeg, placed } } : {}),
    }) ?? refuse('That spot isn’t on the map.')
  );
}

/** Put a camera where this person says. `null` clears a part; one left out stays as it is. */
export async function placeCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  to: { point?: Point | null; bearingDeg?: number | null; widthDeg?: number | null },
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  const given = {
    ...(to.point != null ? { point: to.point } : {}),
    ...(to.bearingDeg != null ? { bearingDeg: to.bearingDeg } : {}),
    ...(to.widthDeg != null ? { widthDeg: to.widthDeg } : {}),
  };
  const parts = partsOf(actor, given, Date.now());
  const patch: Patch = {
    ...(to.point === null ? { pin: undefined } : {}),
    ...(to.bearingDeg === null ? { direction: undefined } : {}),
    ...(to.widthDeg === null ? { width: undefined } : {}),
    ...parts,
    // Why it had none no longer holds.
    ...(parts.pin !== undefined ? { noPin: undefined } : {}),
    ...(parts.direction !== undefined ? { noDirection: undefined } : {}),
  };
  // Somebody's own placement, given again just as it is, is no change, though its time is newer.
  if (camera.pin && sameSpot(camera.pin, patch.pin)) delete patch.pin;
  if (camera.direction && sameSpot(camera.direction, patch.direction)) delete patch.direction;
  if (camera.width && sameSpot(camera.width, patch.width)) delete patch.width;
  await change(ctx, actor, camera, patch, {
    action: 'place_lake_cam',
    reason: composed`Placed ${camera.name}`,
  });
}

type Part = NonNullable<Camera['pin'] | Camera['direction'] | Camera['width']>;
function sameSpot(was: Part, given: Part | undefined): boolean {
  if (given === undefined || was.placed.from !== 'person') return false;
  return sameJson({ ...was, placed: null }, { ...given, placed: null });
}

/**
 * *That's right*: each guess this person saw becomes theirs. Refused when any part isn't what they saw,
 * so nobody vouches for a place they never looked at; a guess they weren't shown stays a guess.
 */
export async function confirmCameraPlacement(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  saw: Partial<StaffPlacement>,
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  const { point, bearingDeg, widthDeg } = saw;
  if (point === undefined && bearingDeg === undefined && widthDeg === undefined) {
    refuse('There’s nothing here to confirm.');
  }
  const same = <T>(given: T | undefined, now: T | undefined) =>
    given === undefined || (now !== undefined && sameJson(given, now));
  if (
    !same(point, camera.pin?.point) ||
    !same(bearingDeg, camera.direction?.bearingDeg) ||
    !same(widthDeg, camera.width?.widthDeg)
  ) {
    refuse('Somebody moved this camera while you were looking. Check it again.');
  }
  const placed = { from: 'person' as const, byUserId: actor._id, at: Date.now() };
  const { pin, direction, width } = camera;
  const patch: Patch = {
    ...(point && pin?.placed.from === 'guess' ? { pin: { ...pin, placed } } : {}),
    ...(bearingDeg !== undefined && direction?.placed.from === 'guess'
      ? { direction: { ...direction, placed } }
      : {}),
    ...(widthDeg !== undefined && width?.placed.from === 'guess'
      ? { width: { ...width, placed } }
      : {}),
  };
  await change(ctx, actor, camera, patch, {
    action: 'confirm_lake_cam',
    reason: composed`Confirmed where ${camera.name} stands`,
  });
}

// ── Down, back, hidden, off ─────────────────────────────────────────────────────────────────────

/** The owner said no: their "no" goes on the row and our picture is deleted, in this transaction. */
export async function takeCameraDown(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  { how, note: typed }: { how: OwnerNoSource; note?: string },
): Promise<Id<'moderationActions'>> {
  const camera = await cameraOr(ctx, cameraId);
  const note = noteOf(typed);
  if (camera.ownerNo !== undefined) refuse('That one is already down. Only the link shows.');
  const patch: Patch = {
    ownerNo: noFrom(actor, how, note),
    // It was playing, so an old word that it's off is out of date, and would hide the link.
    ...(plays(camera) ? { saidOff: undefined } : {}),
  };
  const said = how === 'asked' ? 'The owner asked' : 'The owner’s terms say no';
  const actionId = await change(ctx, actor, camera, patch, {
    action: 'take_down_lake_cam',
    reason: note === undefined ? said : composed`${said}: ${checkedReason(note)}`,
  });
  return actionId as Id<'moderationActions'>;
}

const noFrom = (actor: Staff, how: OwnerNoSource, note: string | undefined) => ({
  how,
  at: Date.now(),
  recordedByUserId: actor._id,
  ...(note !== undefined ? { note } : {}),
});

/** The owner's yes, which is the only thing that answers their "no". */
export async function restoreCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  ownersYes: { note: string; at: number },
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  const evidence = noteOf(ownersYes.note) ?? refuse('Say how the owner told us yes.');
  const at = pastTime(ownersYes.at, 'they said yes', Date.now());
  if (camera.ownerNo === undefined) return refuse('Nobody has said no to this camera.');
  // A day's room: their yes may be given as a date, and its "no" has a time.
  if (at < camera.ownerNo.at - DAY_MS) {
    refuse('That yes is older than their no. It takes a newer one to show the camera again.');
  }
  await change(
    ctx,
    actor,
    camera,
    { ownerNo: undefined, permission: { basis: 'owner_said_yes', evidence, lookedAt: at } },
    {
      action: 'restore_lake_cam',
      reason: composed`The owner said yes: ${checkedReason(evidence)}`,
      liftsNo: true,
    },
  );
}

const HIDDEN_WHY: Record<CameraHiddenReason, string> = {
  no_lake_in_view: 'No lake in view',
  gone_for_good: 'It’s gone for good',
  owner_wants_no_link: 'The owner doesn’t want the link either',
  shows_a_home: 'It shows somebody’s home',
};

/**
 * Hide a camera from skaters completely, and keep its row. An owner who wants no link has said no to
 * the picture too, so that goes on the row with it and outlasts the hiding.
 */
export async function hideCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  { reason, note: typed }: { reason: CameraHiddenReason; note?: string },
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  const note = noteOf(typed);
  if (camera.hidden !== undefined) refuse('That one is already hidden.');
  const hidden = {
    reason,
    at: Date.now(),
    byUserId: actor._id,
    ...(note !== undefined ? { note } : {}),
  };
  const no = reason === 'owner_wants_no_link' && camera.ownerNo === undefined;
  const said = HIDDEN_WHY[reason];
  await change(
    ctx,
    actor,
    camera,
    { hidden, ...(no ? { ownerNo: noFrom(actor, 'asked', note) } : {}) },
    {
      action: 'hide_lake_cam',
      reason: note === undefined ? said : composed`${said}: ${checkedReason(note)}`,
    },
  );
}

/** Stop hiding a camera. One whose owner wanted no link comes back as a link, never as its picture. */
export async function unhideCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  const { hidden, ownerNo } = camera;
  if (hidden === undefined) return refuse('That one isn’t hidden.');
  if (camera.waterBodyId === undefined) refuse('It’s on no lake. Pick its lake first.');
  const owed = ownerNo === undefined && noAt(camera) !== null;
  const patch: Patch = {
    hidden: undefined,
    ...(owed
      ? {
          ownerNo: {
            how: 'asked',
            at: hidden.at,
            ...(hidden.byUserId !== undefined ? { recordedByUserId: hidden.byUserId } : {}),
            ...(hidden.note !== undefined ? { note: hidden.note } : {}),
          },
        }
      : {}),
  };
  const after: Camera = { ...camera, ...patch };
  const clash = await clashRefusal(ctx, after, camera);
  if (clash !== null) refuse(clash);
  refuseNothingToShow(after);
  await change(ctx, actor, camera, patch, {
    action: 'unhide_lake_cam',
    reason: composed`Stopped hiding ${camera.name}`,
  });
}

/** Say a link's camera is off, which we can't check ourselves. */
export async function sayCameraOff(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  lastSeenAt?: number,
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  if (plays(camera)) refuse('We check this one ourselves, and it says so when it’s off.');
  if (camera.saidOff !== undefined) refuse('That one is already marked off.');
  const seen =
    lastSeenAt === undefined ? undefined : pastTime(lastSeenAt, 'it last worked', Date.now());
  const before = (await stateOf(ctx, cameraId))?.lastSeenAt;
  await change(
    ctx,
    actor,
    camera,
    { saidOff: { at: Date.now(), byUserId: actor._id } },
    {
      action: 'say_lake_cam_off',
      reason: composed`${camera.name} is off`,
      ...(seen !== undefined ? { extra: { lastSeenBefore: before ?? null } } : {}),
    },
  );
  if (seen !== undefined) await setLastSeen(ctx, cameraId, seen);
}

/** A link's camera is on again. */
export async function sayCameraOn(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  if (camera.saidOff === undefined) refuse('That one isn’t marked off.');
  const { saidOff: _, ...rights } = rightsOf(camera);
  if (camera.hidden === undefined && cameraStanding(rights) === 'hidden') {
    refuse(
      'There’s no page of it we can link to, so skaters would lose sight of it. Add one first.',
    );
  }
  await change(
    ctx,
    actor,
    camera,
    { saidOff: undefined },
    { action: 'say_lake_cam_on', reason: composed`${camera.name} is on again` },
  );
}

async function setLastSeen(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  lastSeenAt: number | undefined,
): Promise<void> {
  const state = await stateOf(ctx, cameraId);
  if (state !== null) await ctx.db.patch(state._id, { lastSeenAt });
  else if (lastSeenAt !== undefined) await ctx.db.insert('lakeCamStates', { cameraId, lastSeenAt });
}

// ── Remove ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Delete a camera that should never have been here. Never one with an owner's "no", or one kept so a
 * suggestion of it is recognized: the row is the only thing that remembers either.
 */
export async function removeCamera(
  ctx: MutationCtx,
  actor: Staff,
  cameraId: Id<'lakeCams'>,
  reason?: string,
): Promise<void> {
  const camera = await cameraOr(ctx, cameraId);
  if (camera.ownerNo !== undefined) {
    refuse('Its owner said no, and this is where we remember it. Hide it instead.');
  }
  if (camera.hidden !== undefined) {
    refuse('We keep hidden cameras, so we know one if somebody suggests it.');
  }
  const { name, waterBodyId } = camera;
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'remove_lake_cam',
    targetType: 'lakeCam',
    targetId: cameraId,
    reason: reason ?? composed`Removed ${name}`,
    metadata: { cameraName: name, ...(waterBodyId !== undefined ? { waterBodyId } : {}) },
  });
  try {
    await deleteCamera(ctx, cameraId, actor._id, Date.now());
  } catch (error) {
    // Anything else says what it is: it isn't the picture's doing.
    if (!(error instanceof PictureInTheWay)) throw error;
    refuse(error.message);
  }
}

// ── Undo ────────────────────────────────────────────────────────────────────────────────────────

/** The fields each write's undo may put back. Only three may touch an owner's "no". */
const PUTS_BACK = {
  edit_lake_cam: FIELD_KEYS,
  place_lake_cam: ['pin', 'direction', 'width', 'noPin', 'noDirection'],
  confirm_lake_cam: ['pin', 'direction', 'width'],
  take_down_lake_cam: ['ownerNo', 'saidOff', 'permission'],
  put_back_lake_cam: ['ownerNo', 'saidOff', 'permission'],
  restore_lake_cam: ['ownerNo', 'permission'],
  hide_lake_cam: ['hidden', 'ownerNo'],
  unhide_lake_cam: ['hidden', 'ownerNo'],
  say_lake_cam_off: ['saidOff'],
  say_lake_cam_on: ['saidOff'],
} as const satisfies Partial<Record<ModerationAction, readonly (keyof Patch)[]>>;
export type UndoneCameraWrite = keyof typeof PUTS_BACK;

/** Put back what one of these writes replaced, as `action`, through the same rules. */
export async function putBackCamera(
  ctx: MutationCtx,
  actor: Staff,
  row: Doc<'moderationActions'>,
  action: ModerationAction,
  reason: string,
): Promise<void> {
  const camera = await cameraOr(ctx, row.targetId as Id<'lakeCams'>);
  const undone = row.action as UndoneCameraWrite;
  const { prev, lastSeenBefore } = row.metadata as {
    prev: Recorded;
    lastSeenBefore?: number | null;
  };
  const back: Patch = Object.fromEntries(
    PUTS_BACK[undone].flatMap((key) => (key in prev ? [[key, prev[key] ?? undefined]] : [])),
  );
  // Hiding a camera again says nothing about its owner, so a "no" the unhiding recorded stays.
  if (undone === 'unhide_lake_cam' && back.ownerNo === undefined) delete back.ownerNo;
  const patch =
    undone === 'edit_lake_cam'
      ? await readEdit(ctx, camera, fieldsOf({ ...camera, ...back }))
      : back;
  const after: Camera = { ...camera, ...patch };
  if (plays(after) && !plays(camera)) {
    // What it did is undone, and not a "no" an owner gave since for the same page or stream.
    const clash = await clashRefusal(ctx, after, camera, row._creationTime);
    if (clash !== null) refuse(clash);
  }
  await change(ctx, actor, camera, patch, {
    action,
    reason,
    ...(undone === 'take_down_lake_cam' || undone === 'hide_lake_cam'
      ? { liftsNo: true as const }
      : {}),
  });
  if (lastSeenBefore !== undefined) {
    await setLastSeen(ctx, camera._id, lastSeenBefore ?? undefined);
  }
}

const fieldsOf = (camera: Camera): CameraFields =>
  Object.fromEntries(
    FIELD_KEYS.flatMap((key) => (camera[key] === undefined ? [] : [[key, camera[key]]])),
  ) as CameraFields;
