/**
 * The offline hazard queue (Phase 09a offline) — the pure half of "flag it now, send it later".
 *
 * Reuses the Phase 02a §6.2 report-queue contract rather than inventing a second one: same `DraftStatus`
 * machine, same transient-vs-permanent classification, same "persist after every advance" rule, so
 * one flush loop drains all three kinds and there's a single definition of what a retry does.
 *
 * **Why this matters more for hazards than for reports.** A report written offline is written from a
 * lake you've left. A hazard is flagged *while standing next to it*, which is exactly when there's no
 * signal — so the offline path isn't a fallback here, it's the common case. Two consequences shape
 * the design:
 *
 * 1. **Duplicates are worse than for reports.** Two overlapping footprints read as two hazards, and
 *    the confirm loop then has to retire both. So a queued hazard carries an `idempotencyKey` from
 *    capture and keeps it across every retry; the server returns the original on a lost-ack replay.
 * 2. **A confirmation records when you *stood there*, not when it sent.** `observedAt` is stamped at
 *    capture and passed through the flush, because a confirmation that surfaces hours later must not
 *    reset the hazard's freshness clock to the moment the phone found signal. Getting that backwards
 *    would make a stale hazard look freshly verified by someone who was nowhere near it.
 */

import type { DraftPhoto, DraftStatus, FlushErrorKind } from './draftQueue';
import {
  classifyFlushError,
  flushErrorMessage,
  hazardRetryAt,
  isDue,
  PermanentFlushError,
  retryKindOf,
  SERVER_FAILURE_TRIES,
} from './draftQueue';
import type { LatLng } from './geometry';
import { type HazardShape, storableShape } from './hazardGeometry';
import type { HazardVerdict } from './hazardLifecycle';
import { limitRefusalIn, photosLeftOutWords } from './rateLimits';
import type { HazardType } from './types';

/**
 * The verdict, as the confirm mutation takes it (D52 + D65's `never_existed`).
 *
 * Deliberately a re-declaration rather than an import of `HazardVerdict`: this is the wire shape of a
 * row already sitting in a phone's SQLite queue, so widening it is a decision about what an *older*
 * build may have written, not just about what the server accepts today. Adding a verdict is safe in
 * that direction — an old client never wrote one — and it keeps the offline path able to carry the
 * new one the moment the drawer offers it.
 */
export type QueuedVerdict = 'still_there' | 'healing_unsafe' | 'fully_healed' | 'never_existed';

/**
 * The re-declaration is deliberate; **drifting from it is not.** These two lines fail to compile if
 * the wire shape and the live vocabulary stop agreeing in either direction — a verdict the server
 * accepts that the queue can't carry, or one the queue can write that the server would reject.
 *
 * That is the whole value of writing it twice: the duplication is a *statement* that an old build's
 * rows are still readable, and an assertion is what stops it decaying into an oversight. Widening
 * stays safe (an old client never wrote the new value); if a verdict is ever *removed*, the second
 * line breaks here and the decision about already-queued rows gets made deliberately.
 */
type _QueuedVerdictCoversLive = HazardVerdict extends QueuedVerdict ? true : never;
type _LiveCoversQueuedVerdict = QueuedVerdict extends HazardVerdict ? true : never;

/**
 * How a queued confirmation was triggered — mirrors the backend `HAZARD_CONFIRM_VIA` enum. Carried on
 * the queue item so the origin survives an offline round-trip: a confirmation cast from the proximity
 * banner (`proximity_alert`, standing within alert range — strong evidence) must not be indistinguishable
 * from one tapped in the hazard drawer (`app_open_nearby`) after the queue drains. D50 will weigh these.
 */
export type QueuedConfirmVia =
  | 'app_open_nearby'
  | 'proximity_alert'
  | 'report_flow'
  | 'strava_path'
  | 'duplicate_nudge';

/** A hazard captured on the ice, waiting for signal. */
export interface QueuedHazard {
  kind: 'hazard';
  id: string;
  /** Client-generated at capture, carried across every flush retry (server dedup). */
  idempotencyKey: string;
  status: DraftStatus;
  errorMessage?: string;
  /** Resolved locally at capture via the Layer-2 body cache; absent ⇒ resolved from `coord` at flush. */
  waterBodyId?: string;
  /** Device GPS at capture — resolves the lake at flush when `waterBodyId` is absent. */
  coord?: LatLng;
  type: HazardType;
  shape: HazardShape;
  description?: string;
  /**
   * Photos, flushed through the same checkpointed upload path as report photos.
   *
   * The on-ice capture UI doesn't attach photos yet, so in practice this is empty today — the field
   * exists now so adding the camera later is a UI change rather than an on-device schema migration,
   * the same discipline `bodyCache` uses for its future tile-pack column.
   */
  photos: DraftPhoto[];
  capturedAt: number;
  /**
   * The pin the draw-time nudge offered and this skater said was a **different** hazard (A05c / D80).
   *
   * **Queued rather than dropped, and that is the whole point of the field existing.** The nudge fires
   * hardest exactly where there is no signal — two skaters, one ridge, both flagging it — so the
   * offline path is where a dismissal is most likely to be made and, without this, most likely to be
   * lost. A pin that flushes an hour later without it would be auto-merged into the very hazard the
   * skater looked at and rejected: the machine overruling a person who was standing on the ice, which
   * is the one thing `dismissedDuplicateOf` exists to prevent.
   *
   * Same discipline as `capturedAt` and a confirmation's `observedAt`: what the skater decided on the
   * ice must survive the round trip to signal unchanged.
   */
  dismissedDuplicateOf?: string;
  /** Someone went through the ice here, about when (D503). */
  wentThroughAt?: number;
  /**
   * Flush checkpoint: the server hazard id, once created (A10 §9.1). A flushed hazard's row is
   * **kept**, `done`, while a Post draft still bundles it by local id (D55 offline) — the draft's
   * flush resolves the ref through this field — and swept once nothing points at it
   * (`removableHazardItems`), the way a flushed track's row is kept for the report it belongs to.
   */
  hazardId?: string;
  /** How many times in a row the server failed on it (`serverRetryAt`, B07). */
  serverFailures?: number;
  /** Not to be sent again before this instant (`isDue`): the wait after a server failure (B07). */
  retryAt?: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * The queue's discriminator for a confirmation. `confirmation_vote`, **not** `hazard_confirmation`:
 * that string is the *notification type* for mail arriving at a hazard's author ("someone confirmed
 * your hazard"), and this is the opposite direction — a vote you cast, waiting on your own phone for
 * signal. The two shared a name until A08, and a reader grepping it found two mechanisms with no
 * connection. Renamed here and migrated on-device in the mobile `draftStore` (rows already queued
 * under the old name are rewritten once, at open).
 */
export const CONFIRMATION_VOTE_KIND = 'confirmation_vote';

/** A three-tier confirmation cast on the ice, waiting for signal. */
export interface QueuedHazardConfirmation {
  kind: typeof CONFIRMATION_VOTE_KIND;
  id: string;
  status: DraftStatus;
  errorMessage?: string;
  hazardId: string;
  verdict: QueuedVerdict;
  /** The trigger that produced this vote, preserved across the offline round-trip (D50 evidence). */
  via: QueuedConfirmVia;
  atCoord?: LatLng;
  /** When the skater actually observed it — see the module note on why this isn't the send time. */
  observedAt: number;
  /** As a hazard's (B07). */
  serverFailures?: number;
  retryAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type HazardQueueItem = QueuedHazard | QueuedHazardConfirmation;

/** Still needs sending unless it's already `done` or parked in a permanent `error`. */
export function isHazardItemFlushable(item: HazardQueueItem): boolean {
  return item.status !== 'done' && item.status !== 'error';
}

/**
 * The flushable subset, oldest first (capture order) — the reconnect-flush work list. Given `now`,
 * only those due (`isDue`): one waiting out a server failure stays until its time.
 */
export function flushableHazardItems(
  items: readonly HazardQueueItem[],
  now?: number,
): HazardQueueItem[] {
  return items
    .filter((item) => isHazardItemFlushable(item) && (now === undefined || isDue(item, now)))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * What a hazard the server has failed on three times running says (B07, D3): plainly not on the
 * map, that it keeps trying on its own, and that it can go again now. A confirmation's says it
 * isn't counted. Said once, as a toast, at the third failure, and on *Waiting to send* after.
 */
export function hazardServerFailureWords(kind: HazardQueueItem['kind']): string {
  return kind === 'hazard'
    ? "This hazard hasn't gone through yet, so it isn't on the map and no one else can see it. It's saved on this phone and keeps trying on its own — or send it again now."
    : "This confirmation hasn't gone through yet, so it isn't counted. It's saved on this phone and keeps trying on its own — or send it again now.";
}

/**
 * Is this item still trying after three server failures (B07)? It keeps trying in the background;
 * *Waiting to send* says so and offers to send it again now.
 */
export function retryingAfterServerFailures(item: {
  status: DraftStatus;
  serverFailures?: number;
}): boolean {
  return (
    item.status !== 'done' &&
    item.status !== 'error' &&
    (item.serverFailures ?? 0) >= SERVER_FAILURE_TRIES
  );
}

/**
 * An item sent again by the person's hand (B07): due at once. Its count of failures stands, so a
 * failure now waits the next gap rather than starting the quick tries over.
 */
export function resendHazardItem<T extends HazardQueueItem>(item: T, now: number): T {
  const { retryAt: _r, ...rest } = item;
  return { ...rest, status: 'pending', updatedAt: now } as T;
}

/**
 * The flushed hazards whose rows may now go: `done`, and no Post draft bundles them by local id any
 * more (A10 §9.1). A confirmation is never kept past its flush — nothing references one — so a
 * `done` confirmation is always removable. Runs after every drain, like the track retention.
 */
export function removableHazardItems(
  items: readonly HazardQueueItem[],
  referencedLocalIds: ReadonlySet<string>,
): HazardQueueItem[] {
  return items.filter(
    (item) =>
      item.status === 'done' && (item.kind !== 'hazard' || !referencedLocalIds.has(item.id)),
  );
}

export function createQueuedHazard(args: {
  id: string;
  idempotencyKey: string;
  now: number;
  type: HazardType;
  shape: HazardShape;
  waterBodyId?: string;
  coord?: LatLng;
  description?: string;
  photos?: DraftPhoto[];
  capturedAt?: number;
  dismissedDuplicateOf?: string;
  wentThroughAt?: number;
  /**
   * The create already went out once, from the capture screen, and its answer never came (B07-2):
   * queued as `creating`, so the flush replays the key with the photos the create had and leaves
   * the rest off, with the notice, rather than upload them for a pin the server answers as it stands.
   */
  createSent?: boolean;
}): QueuedHazard {
  return {
    kind: 'hazard',
    id: args.id,
    idempotencyKey: args.idempotencyKey,
    status: args.createSent === true ? 'creating' : 'pending',
    waterBodyId: args.waterBodyId,
    coord: args.coord,
    type: args.type,
    shape: args.shape,
    description: args.description,
    photos: args.photos ?? [],
    capturedAt: args.capturedAt ?? args.now,
    dismissedDuplicateOf: args.dismissedDuplicateOf,
    ...(args.wentThroughAt !== undefined ? { wentThroughAt: args.wentThroughAt } : {}),
    createdAt: args.now,
    updatedAt: args.now,
  };
}

export function createQueuedConfirmation(args: {
  id: string;
  now: number;
  hazardId: string;
  verdict: QueuedVerdict;
  via: QueuedConfirmVia;
  atCoord?: LatLng;
  observedAt?: number;
}): QueuedHazardConfirmation {
  return {
    kind: CONFIRMATION_VOTE_KIND,
    id: args.id,
    status: 'pending',
    hazardId: args.hazardId,
    verdict: args.verdict,
    via: args.via,
    atCoord: args.atCoord,
    observedAt: args.observedAt ?? args.now,
    createdAt: args.now,
    updatedAt: args.now,
  };
}

/** External effects, injected so the orchestration is testable with fakes (as `DraftFlushEffects`). */
export interface HazardFlushEffects {
  /**
   * The time now, asked when a send fails (B07): a retry's wait counts from the failure, not from
   * when the drain began — uploads before it can take a while. Absent, the flush's `now`.
   */
  clock?(): number;
  resolveBody(coord: LatLng): Promise<string | null>;
  uploadPhoto(localUri: string): Promise<string>;
  /** Free a file uploaded for a photo a limit left off the hazard (B07-2); best-effort. */
  removeBlob?(storageId: string): Promise<void>;
  createPhotoRow(input: {
    storageId: string;
    thumbStorageId: string;
    placeOnMap: boolean;
    coord?: LatLng;
  }): Promise<string>;
  createHazard(input: {
    waterBodyId: string;
    idempotencyKey: string;
    type: HazardType;
    shape: HazardShape;
    description?: string;
    photoIds: string[];
    // The on-ice capture moment, forwarded so a draft that flushes after the skate ends is still
    // stamped `firstReportedAt` at capture time — the D55 auto-bundle keys on it. Analogous to a
    // confirmation's `observedAt`: neither must reset to signal-recovery time.
    capturedAt: number;
    /** Carried so a dismissal made offline still blocks the merge it was made about (D80). */
    dismissedDuplicateOf?: string;
    wentThroughAt?: number;
  }): Promise<string>;
  confirmHazard(input: {
    hazardId: string;
    verdict: QueuedVerdict;
    via: QueuedConfirmVia;
    atCoord?: LatLng;
    observedAt: number;
  }): Promise<void>;
  persist(item: HazardQueueItem): Promise<void>;
}

export type HazardFlushResult =
  | {
      ok: true;
      item: HazardQueueItem;
      hazardId?: string;
      /** Something the person should hear though the hazard is up: photos a limit left off (B07-2). */
      notice?: string;
    }
  | {
      ok: false;
      item: HazardQueueItem;
      kind: FlushErrorKind;
      message: string;
      /** A server failure to be tried again (B07): not before this instant (`hazardRetryAt`). */
      retryAt?: number;
      /** Words to say now, wherever the person is: the third server failure in a row (B07). */
      announce?: string;
    };

/**
 * What the capture does with a hazard it sent through the queue (B07, D3). The capture saves the
 * hazard on the phone before anything goes out, then sends it with the queue's own flush, so
 * closing the app at any point leaves it in the queue to send. Then:
 *
 * - `posted`: it is up.
 * - `kept`: on the phone and sending by itself — when there's signal again, or shortly after a
 *   server failure — and the words say it isn't on the map yet. A third server failure parks it
 *   in the queue with its own words, and a way to send it again.
 * - `refused`: the server said no (a minor posting, a removed lake): the capture keeps the draft
 *   with the reason, and the queue's copy goes.
 */
export type CapturedHazardOutcome =
  | { kind: 'posted'; hazardId?: string; notice?: string }
  | { kind: 'kept'; words: string }
  | { kind: 'refused'; message: string };

/** What a capture says when its hazard waits for signal. */
export const CAPTURE_OFFLINE_WORDS = 'Saved — it’ll post when you’re back in signal.';

/** What a capture says when the server failed on its hazard and it will be tried again (B07). */
export const CAPTURE_RETRYING_WORDS =
  "Saved on this phone. It didn't go through, so it isn't on the map yet — it'll try again in a moment.";

/** What a hazard vote says when it waits for signal (it isn't counted until it sends). */
export const CONFIRMATION_OFFLINE_WORDS =
  "Saved on this phone — it isn't counted yet, and it'll send when you're back in signal.";

/** What a hazard vote says when the server failed on it and it will be tried again (B07). */
export const CONFIRMATION_RETRYING_WORDS =
  "Saved on this phone. It didn't go through, so it isn't counted yet — it'll try again in a moment.";

/** The capture's outcome for the queue flush that sent its hazard (`CapturedHazardOutcome`). */
export function capturedHazardOutcome(result: HazardFlushResult): CapturedHazardOutcome {
  if (result.ok) {
    return {
      kind: 'posted',
      ...(result.hazardId !== undefined ? { hazardId: result.hazardId } : {}),
      ...(result.notice !== undefined ? { notice: result.notice } : {}),
    };
  }
  if (result.retryAt !== undefined)
    return { kind: 'kept', words: result.announce ?? CAPTURE_RETRYING_WORDS };
  if (result.kind === 'permanent') return { kind: 'refused', message: result.message };
  return { kind: 'kept', words: CAPTURE_OFFLINE_WORDS };
}

function replacePhoto(photos: readonly DraftPhoto[], updated: DraftPhoto): DraftPhoto[] {
  return photos.map((p) => (p.id === updated.id ? updated : p));
}

/**
 * Flush one queued item. Never throws: a failure is classified and the item parked (`error` =
 * permanent, needs the user; `pending` = transient, retried on the next flush) and returned.
 */
export async function flushHazardItem(
  item: HazardQueueItem,
  effects: HazardFlushEffects,
  now: number,
): Promise<HazardFlushResult> {
  let current: HazardQueueItem = item;
  const save = async (patch: Partial<QueuedHazard> & Partial<QueuedHazardConfirmation>) => {
    current = { ...current, ...patch, updatedAt: now } as HazardQueueItem;
    await effects.persist(current);
  };

  /**
   * The hazard's create was sent once and its answer never came (`creating`, kept through the
   * retry like a Post's): it went with the photos it had, so one without its row now is left off
   * rather than uploaded for a pin the server answers with as it already stands.
   */
  const createSent = item.kind === 'hazard' && item.status === 'creating';

  try {
    await save({ status: createSent ? 'creating' : 'uploading', errorMessage: undefined });

    if (current.kind === CONFIRMATION_VOTE_KIND) {
      await save({ status: 'creating' });
      const c = current as QueuedHazardConfirmation;
      // `observedAt` is the capture moment, not `now` — a confirmation that sends hours later must
      // not reset the hazard's freshness clock to when the phone found signal.
      await effects.confirmHazard({
        hazardId: c.hazardId,
        verdict: c.verdict,
        via: c.via,
        ...(c.atCoord ? { atCoord: c.atCoord } : {}),
        observedAt: c.observedAt,
      });
      await save({ status: 'done' });
      return { ok: true, item: current };
    }

    const h = current as QueuedHazard;

    // 1. Resolve the lake — the id captured on-device, else the coord at flush time.
    let waterBodyId = h.waterBodyId;
    if (waterBodyId === undefined) {
      if (h.coord === undefined) {
        throw new PermanentFlushError('This hazard has no lake and no location to find one.');
      }
      const resolved = await effects.resolveBody(h.coord);
      if (resolved === null) {
        throw new PermanentFlushError("Couldn't match this hazard's location to a known lake.");
      }
      waterBodyId = resolved;
      await save({ waterBodyId });
    }

    // 2. Re-validate the geometry before spending any uploads on it. A shape the server will reject
    //    is permanently broken, not a network problem. An area with no size, which an earlier build
    //    could save, goes as the band it drew as (`storableShape`), as the server would file it:
    //    parking it would keep it off the map, and hold any report that bundles it.
    const shape = storableShape(h.shape);
    if (shape === null) throw new PermanentFlushError('This hazard’s shape is incomplete.');
    if (shape !== h.shape) await save({ shape });

    // 3. Photos, checkpointing each id the instant it lands so a partial failure keeps what uploaded.
    //    **A photo limit never holds the hazard** (B07-2, D3): from the first photo a limit refuses,
    //    the rest are left off and the hazard goes now. A hazard takes no photos once posted, so
    //    those don't wait for it; the person is told how many (the result's `notice`). Once the
    //    create was sent (`createSent`), every photo still without its row is left off the same way.
    const photoIds: string[] = [];
    const leftOff: DraftPhoto[] = [];
    for (const original of h.photos) {
      let p = original;
      if (p.photoId === undefined && (createSent || leftOff.length > 0)) {
        leftOff.push(p);
        continue;
      }
      if (p.photoId === undefined) {
        try {
          let fullStorageId = p.fullStorageId;
          if (fullStorageId === undefined) {
            fullStorageId = await effects.uploadPhoto(p.fullUri);
            p = { ...p, fullStorageId };
            await save({ photos: replacePhoto((current as QueuedHazard).photos, p) });
          }
          let thumbStorageId = p.thumbStorageId;
          if (thumbStorageId === undefined) {
            thumbStorageId = await effects.uploadPhoto(p.thumbUri);
            p = { ...p, thumbStorageId };
            await save({ photos: replacePhoto((current as QueuedHazard).photos, p) });
          }
          const photoId = await effects.createPhotoRow({
            storageId: fullStorageId,
            thumbStorageId,
            placeOnMap: p.placeOnMap,
            ...(p.coord ? { coord: p.coord } : {}),
          });
          p = { ...p, photoId };
          await save({ photos: replacePhoto((current as QueuedHazard).photos, p) });
          photoIds.push(photoId);
        } catch (error) {
          if (limitRefusalIn(error) === null) throw error;
          leftOff.push(p);
        }
      } else {
        photoIds.push(p.photoId);
      }
    }

    // 4. Create — idempotent on the capture-time key, so a lost ack replays to the same pin.
    await save({ status: 'creating' });
    const hazardId = await effects.createHazard({
      waterBodyId,
      idempotencyKey: h.idempotencyKey,
      type: h.type,
      shape,
      ...(h.description !== undefined ? { description: h.description } : {}),
      photoIds,
      capturedAt: h.capturedAt,
      // The skater already answered this question, on the ice, before they lost signal.
      ...(h.dismissedDuplicateOf !== undefined
        ? { dismissedDuplicateOf: h.dismissedDuplicateOf }
        : {}),
      ...(h.wentThroughAt !== undefined ? { wentThroughAt: h.wentThroughAt } : {}),
    });
    // The server id is checkpointed on the row: a hazard's row outlives its flush while a draft
    // bundles it (a confirmation returned above — it carries the id it voted on already). The
    // halves of a left-off photo that landed belong to nothing now: the same save forgets them, then
    // they are freed, so the kept row never names a file that is gone.
    const offIds = new Set(leftOff.map((p) => p.id));
    const freed: string[] = [];
    const photos = (current as QueuedHazard).photos.map((p) => {
      if (!offIds.has(p.id)) return p;
      if (p.fullStorageId !== undefined) freed.push(p.fullStorageId);
      if (p.thumbStorageId !== undefined) freed.push(p.thumbStorageId);
      const { fullStorageId: _full, thumbStorageId: _thumb, ...kept } = p;
      return kept;
    });
    await save({ status: 'done', hazardId, ...(freed.length > 0 ? { photos } : {}) });
    for (const id of freed) await effects.removeBlob?.(id).catch(() => {});
    return {
      ok: true,
      item: current,
      hazardId,
      ...(leftOff.length > 0 ? { notice: photosLeftOutWords('hazard', leftOff.length) } : {}),
    };
  } catch (error) {
    // A failure inside the server (B07): tried again three times quickly, then in the background
    // with a growing gap, for as long as it's queued — a hazard never stops trying on its own. From
    // the third failure running it says it isn't on the map, and that moment is announced. Its
    // transaction rolled back, so nothing was created: `pending`, not `creating`, and the photos
    // it uploaded are kept by their checkpoints.
    if (classifyFlushError(error) === 'server') {
      const serverFailures = (current.serverFailures ?? 0) + 1;
      const retryAt = hazardRetryAt(serverFailures, effects.clock?.() ?? now);
      const words =
        serverFailures >= SERVER_FAILURE_TRIES ? hazardServerFailureWords(current.kind) : undefined;
      await save({ status: 'pending', serverFailures, retryAt, errorMessage: words });
      return {
        ok: false,
        item: current,
        kind: 'transient',
        message: words ?? flushErrorMessage(error),
        retryAt,
        ...(serverFailures === SERVER_FAILURE_TRIES && words !== undefined
          ? { announce: words }
          : {}),
      };
    }
    const kind = retryKindOf(error);
    const message = flushErrorMessage(error);
    // A hazard create sent and never answered stays `creating`: the one fact the retry reads to
    // leave its unsent photos off (`createSent`). Still flushable.
    const sentUnanswered = current.kind === 'hazard' && current.status === 'creating';
    // No server wait is set here, so the last one goes (B07): one already past would read as due at
    // once, and the phone's retry timer would drain again with no wait for as long as it's offline.
    await save({
      status: kind === 'permanent' ? 'error' : sentUnanswered ? 'creating' : 'pending',
      errorMessage: kind === 'permanent' ? message : undefined,
      retryAt: undefined,
    });
    return { ok: false, item: current, kind, message };
  }
}
