/**
 * **What a look at a camera writes** (B10 §1.4). Two rules run through it: a skater's row
 * (`lakeCamStates`) is written only when what they see changes, and a YouTube camera keeps no history.
 */

import {
  type CameraSource,
  type CameraTrouble,
  CONFIRM_LIVE_EVERY_MS,
  cameraShows,
  cameraSourceKey,
  type LookFailure,
  MAX_KEPT_CHECKS,
  MAX_LAKE_CAMS,
  pictureChangedAt,
  stillTroubles,
  usualIntervalMs,
  withChange,
  youTubeDataIsDue,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import { deleteStoredBlob } from '../storageBlobs';
import { deleteLeftBehind, isCameraFile } from './files';
import { allCams, checksOf, factsOf, keepPicture, mayVisit, stateOf } from './rows';
import type { StreamLook } from './youtube';

/** Spells begin and end here. A trouble the look says nothing about is left as it was. */
async function settleTroubles(
  ctx: MutationCtx,
  camera: Doc<'lakeCams'>,
  found: Partial<Record<CameraTrouble, boolean>>,
  now: number,
  /** When the dark began, where that was before this look. */
  darkSince = now,
): Promise<void> {
  const open = await openTroubles(ctx, camera._id);
  for (const [trouble, on] of Object.entries(found) as [CameraTrouble, boolean][]) {
    const spells = open.filter((t) => t.trouble === trouble);
    if (on && spells.length === 0) {
      const startedAt = trouble === 'dark' ? Math.min(darkSince, now) : now;
      await ctx.db.insert('lakeCamTroubles', { cameraId: camera._id, trouble, startedAt });
    } else if (!on) {
      for (const spell of spells) {
        if (camera.source.kind === 'youtube') await ctx.db.delete(spell._id);
        else await ctx.db.patch(spell._id, { endedAt: now });
      }
    }
  }
}

const openTroubles = (ctx: MutationCtx, cameraId: Id<'lakeCams'>) =>
  ctx.db
    .query('lakeCamTroubles')
    .withIndex('by_camera_ended', (q) => q.eq('cameraId', cameraId).eq('endedAt', undefined))
    .take(50);

/** The map's mark follows what a skater is shown. Returns whether it turned on or off. */
async function settleMark(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
): Promise<'on' | 'off' | null> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null) return null;
  const { as } = cameraShows(await factsOf(ctx, camera, now), now);
  const on = as === 'picture' || as === 'video';
  if (on === (camera.onSince !== undefined)) return null;
  await ctx.db.patch(cameraId, { onSince: on ? now : undefined });
  return on ? 'on' : 'off';
}

/** What a look did, for the run's report. */
export type LookDone = { turned: 'on' | 'off' | null; stored: boolean };

/** What a run of them did. */
export interface PicturesRan {
  looked: number;
  /** New pictures kept. */
  stored: number;
  /** Cameras that gave none. */
  failed: number;
  /** Looks we broke off ourselves. */
  stopped: number;
  turnedOn: number;
  turnedOff: number;
}

export interface PictureLook {
  cameraId: Id<'lakeCams'>;
  /** Where we looked. If staff have pointed the camera elsewhere since, it says nothing. */
  source: CameraSource;
  at: number;
  ms: number;
  /** This run's entry in `storing`, when it stored a file. */
  storingAt?: number;
  movedTo?: string;
  certificateEndsAt?: number;
  got:
    | {
        ok: true;
        hash: string;
        bytes: number;
        width: number;
        height: number;
        takenAt?: number;
        /** Absent: it's the picture already kept. */
        fileId?: Id<'_storage'>;
      }
    | { ok: false; why: LookFailure };
}

/** A look at a picture camera, written down; its picture put up when it's a new one. */
export async function recordPicture(ctx: MutationCtx, look: PictureLook): Promise<LookDone> {
  const { cameraId, at, ms, got } = look;
  const fileId = got.ok ? got.fileId : undefined;
  if (fileId !== undefined && !(await isCameraFile(ctx, fileId, cameraId, look.storingAt))) {
    throw new Error('That file isn’t this look’s own');
  }
  const camera = await ctx.db.get(cameraId);
  const checks = await checksOf(ctx, cameraId);
  const from = cameraSourceKey(look.source) ?? undefined;
  const stillOurs =
    camera !== null && mayVisit(camera) && cameraSourceKey(camera.source) === (from ?? null);
  if (camera === null || checks === null || !stillOurs) {
    // Taken down, ruled out or pointed elsewhere while we were fetching: nothing of it is kept.
    if (fileId !== undefined) {
      const failed = await deleteStoredBlob(ctx, fileId);
      // Its entry in `storing` stays with the row, and finds it again.
      if (failed !== null) throw new Error('A picture we may not keep could not be deleted');
    }
    if (checks !== null) await ctx.db.patch(checks._id, { storing: storingWithout(checks, look) });
    return { turned: null, stored: false };
  }
  await retryOwed(ctx, cameraId);

  let stored = false;
  let changes = checks.changes;
  let unchangedSince = checks._creationTime;
  let sizeChanged = false;
  let picture = checks.picture;
  if (got.ok) {
    const state = await stateOf(ctx, cameraId);
    const last = checks.picture?.from === from ? checks.picture : undefined;
    const changedAt = pictureChangedAt({
      ...(last !== undefined
        ? { previous: { hash: last.hash, seenAt: last.seenAt, changedAt: state?.changedAt } }
        : {}),
      hash: got.hash,
      takenAt: got.takenAt,
      now: at,
    });
    if (fileId !== undefined) {
      stored = await keepPicture(ctx, cameraId, { fileId, changedAt });
    }
    if (last?.hash !== got.hash && changedAt !== undefined)
      changes = withChange(changes, changedAt);
    if (changedAt !== undefined) unchangedSince = changedAt;
    sizeChanged = last !== undefined && (last.width !== got.width || last.height !== got.height);
    const { hash, bytes, width, height } = got;
    picture = { hash, seenAt: at, bytes, width, height, from };
  }

  const failuresInARow = got.ok ? 0 : checks.failuresInARow + 1;
  const usual = usualIntervalMs(changes) ?? undefined;
  const sizeSpell = (await openTroubles(ctx, cameraId)).find((t) => t.trouble === 'size_changed');
  const troubles = stillTroubles({
    now: at,
    failure: got.ok ? undefined : got.why,
    failuresInARow,
    unchangedSince,
    usualIntervalMs: usual,
    sizeChanged,
    sizeChangedAt: sizeSpell?.startedAt,
    moved: look.movedTo !== undefined,
    certificateEndsAt: look.certificateEndsAt,
  });
  const trouble = (Object.keys(troubles) as CameraTrouble[]).find((t) => troubles[t] === true);
  const check = {
    at,
    ok: got.ok,
    ms,
    ...(trouble !== undefined ? { trouble } : {}),
    ...(got.ok ? {} : { why: got.why }),
  };
  const recent = [...checks.recent, check].slice(-MAX_KEPT_CHECKS);
  // Dark since the first of these failures, not since we made up our mind.
  const darkSince = recent.slice(-failuresInARow)[0]?.at;
  await ctx.db.patch(checks._id, {
    lastCheckedAt: at,
    failuresInARow,
    recent,
    changes,
    usualIntervalMs: usual,
    picture,
    storing: storingWithout(checks, look),
    ...(got.ok ? { movedTo: look.movedTo, certificateEndsAt: look.certificateEndsAt } : {}),
  });
  await settleTroubles(ctx, camera, troubles, at, darkSince);
  return { turned: await settleMark(ctx, cameraId, at), stored };
}

function storingWithout(checks: Doc<'lakeCamChecks'>, { storingAt }: PictureLook) {
  const left = checks.storing?.filter((at) => at !== storingAt);
  return left?.length ? left : undefined;
}

/** A look at one camera's stream, written down. `null` when the camera isn't ours to ask about now. */
export async function recordStream(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  look: StreamLook,
  /** The channel that was asked about. */
  channelId: string,
  now: number,
): Promise<{ turned: 'on' | 'off' | null; wasLive: boolean } | null> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null || !mayVisit(camera)) return null;
  if (camera.source.kind !== 'youtube' || camera.source.channelId !== channelId) return null;
  const state = await stateOf(ctx, cameraId);
  const wasLive = state?.video !== undefined && state.confirmedAt !== undefined;

  if ('stream' in look) {
    const { videoId, title, madeForKids } = look.stream;
    const held = state?.video;
    const live = look.found === 'live';
    // A title alone can wait for the hour: some carry a clock.
    const same = held?.videoId === videoId && held.madeForKids === madeForKids;
    const due = now - (held?.fetchedAt ?? 0) >= CONFIRM_LIVE_EVERY_MS;
    if (!same || due || live !== wasLive) {
      const seen = state?.confirmedAt ?? state?.lastSeenAt;
      const next = {
        video: {
          videoId,
          title,
          ...(madeForKids !== undefined ? { madeForKids } : {}),
          fetchedAt: now,
        },
        // One that can't be embedded is held, so it's asked about by its id, and isn't shown.
        confirmedAt: live ? now : undefined,
        lastSeenAt: live ? undefined : seen,
      };
      if (state === null) await ctx.db.insert('lakeCamStates', { cameraId, ...next });
      else await ctx.db.patch(state._id, next);
    }
  } else if (state?.video !== undefined || state?.confirmedAt !== undefined) {
    await ctx.db.patch(state._id, {
      video: undefined,
      confirmedAt: undefined,
      lastSeenAt: state.confirmedAt ?? state.lastSeenAt,
    });
  }

  const checks = await checksOf(ctx, cameraId);
  if (checks !== null) {
    await ctx.db.patch(checks._id, {
      lastCheckedAt: now,
      failuresInARow: look.found === 'live' ? 0 : checks.failuresInARow + 1,
    });
  }
  await settleTroubles(
    ctx,
    camera,
    {
      dark: look.found !== 'live',
      embedding_off: look.found === 'no_embed',
      unclear_match: look.found === 'unclear',
    },
    now,
  );
  return { turned: await settleMark(ctx, cameraId, now), wasLive };
}

/** Pictures storage wouldn't delete before, tried again. */
async function retryOwed(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<void> {
  const state = await stateOf(ctx, cameraId);
  if (state?.filesOwed === undefined) return;
  const owed: Id<'_storage'>[] = [];
  for (const file of state.filesOwed) {
    if ((await deleteStoredBlob(ctx, file)) !== null) owed.push(file);
  }
  if (owed.length < state.filesOwed.length) {
    await ctx.db.patch(state._id, { filesOwed: owed.length > 0 ? owed : undefined });
  }
}

/** Cut-off stores looked for in one pass: each reads a window of the storage table. */
const LEFT_BEHIND_A_PASS = 4;

/**
 * **What no look at a camera gets to**: a picture or a stream that stopped being shown by time alone, a
 * file owed or left behind by a camera we no longer visit, and YouTube's data past its time.
 */
export async function tidy(ctx: MutationCtx, now: number): Promise<{ turnedOff: number }> {
  let turnedOff = 0;
  for (const camera of await allCams(ctx)) {
    if (camera.onSince !== undefined && (await settleMark(ctx, camera._id, now)) !== null) {
      turnedOff++;
    }
  }
  const states = await ctx.db.query('lakeCamStates').take(MAX_LAKE_CAMS);
  for (const state of states) {
    if (state.filesOwed !== undefined) await retryOwed(ctx, state.cameraId);
    if (state.video !== undefined && youTubeDataIsDue(state.video.fetchedAt, now)) {
      await ctx.db.patch(state._id, { video: undefined });
    }
  }
  const channels = await ctx.db.query('lakeCamChannels').take(MAX_LAKE_CAMS);
  for (const channel of channels) {
    if (channel.title !== undefined && youTubeDataIsDue(channel.title.fetchedAt, now)) {
      await ctx.db.patch(channel._id, { title: undefined });
    }
  }
  const checks = await ctx.db.query('lakeCamChecks').take(MAX_LAKE_CAMS);
  const storing = checks.filter((c) => c.storing !== undefined).slice(0, LEFT_BEHIND_A_PASS);
  for (const row of storing) await deleteLeftBehind(ctx, row, now);
  return { turnedOff };
}
