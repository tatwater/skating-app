/**
 * What the console's buttons do (A10-5 / §10.3): *Post* sends the whole Post in one go, and
 * *Save changes* on the edit door updates the Report and its Post's words.
 *
 * **There is no offline queue on web** (§10.3): a Post with no connection fails with a message.
 * What there is, instead, is the same orchestration the phone runs — core's `flushPost`, with the
 * browser's effects injected. That is deliberate: the order of operations (resolve the lake,
 * re-validate, resolve bundled hazards, ask the create-only rules in the server's words, upload
 * each photo with its id checkpointed, create the Post, then file the condition alerts with the
 * new Report as provenance) is a dozen rules that must not have two answers. Mobile and web differ
 * in where the draft is kept and whether a failure waits; they do not differ in what a Post is.
 * The tick-through's hazard verdicts are filed after the Post lands, as the phone files them
 * (`fileConfirmations`, the queue-less twin of mobile's `queueConfirmations`).
 *
 * The checkpointed draft a failed attempt returns is handed back to the caller, so a retry reuses
 * every photo that already landed instead of uploading it twice. A tab closed mid-attempt leaves
 * its uploads to the 30-day orphan sweep (`photoOrphans`), which is what that sweep is for.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type AccessConditionFiling,
  type AccessPhotoTarget,
  type AccessReason,
  confirmableVerdict,
  editedAccess,
  flushErrorMessage,
  flushPost,
  hazardAnswers,
  keptCaptionsToSave,
  type LimitRefusal,
  limitRefusalIn,
  type PostDraft,
  type PostFlushEffects,
  type PostSheet,
  postCreateSent,
  postServerFailureWords,
  type ReportDraft,
  reportDraftPlacementIds,
  rowPlacementOf,
  rowStillSays,
  SERVER_FAILURE_TRIES,
  selectedValues,
  sendablePlacement,
  sightingsSaidToBe,
  toPostDraft,
  toReportInput,
  withUploadsOf,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { uploadToStorage } from '../components/photoPipeline';
import { fileSpotWithReport, hasSpotToSend } from './accidentSpot';
import { ACCIDENT_WEB_WORDS } from './accidentWords';
import { tabPlacementKnown } from './placementKnown';
import { sheetPhotoBlob } from './sheetPhotos';
import { getSheetResend, setSheetAttempt } from './sheetStore';

/** What came of "Post and share"'s share: going in ten minutes, or refused with toast words. */
export type ShareAnswer =
  | { kind: 'started'; sendAfter: number }
  | { kind: 'refused'; message: string };

/** The sheet's "Also share to N groups" box, and where its answer goes. */
export interface ShareOptions {
  shareToGroups: boolean;
  onShare: (answer: ShareAnswer) => void;
}

export type WebPostOutcome =
  /** `notice`: photos a limit left off a Post that went anyway, because it files a hazard (B07-2). */
  | { kind: 'posted'; postId: string; reportId: string; notice?: string }
  /**
   * The attempt failed; `draft` carries what already landed, so a retry resumes rather than repeats.
   * `refusal`: a limit's (B07-2) — the sheet keeps the Post, and the words go in a toast.
   */
  | { kind: 'refused'; message: string; draft: PostDraft; refusal?: LimitRefusal };

/**
 * Post the sheet. `previous` is the draft a prior failed attempt returned — pass it back to resume
 * from its checkpoints; omit it for a first try.
 *
 * **A sent attempt is resent as it went** (`postCreateSent`, PR #77 review). Its create may have
 * landed, and the server answers a retry under the same key with the Post it already has — so a
 * draft rebuilt from a sheet changed since would show the author their change and then drop it.
 * The store refuses the change in the first place; this makes the retry not depend on that: the
 * resend is `previous` itself, with its `creating` mark (a lost ack must not be refused as a
 * stale report), its Post id and its filed conditions.
 */
export async function postSheetOnWeb(
  convex: ConvexReactClient,
  post: PostSheet,
  now: number,
  previous?: PostDraft | null,
  share?: ShareOptions,
): Promise<WebPostOutcome> {
  let attempt: PostDraft;
  if (previous != null && postCreateSent(previous)) {
    attempt = previous;
  } else {
    const draft = toPostDraft(post, 'pending', now, previous ?? null);
    // An attempt that failed before its create keeps only its uploads: each photo that already
    // landed — a Report's or the pool's (A10-7) — keeps its files and row, beside the placement the
    // sheet holds now (never the attempt's). The flush reuses a row only while it still says what
    // the photo does (D478); one the person moved or took off the map since is uploaded again.
    attempt =
      previous == null
        ? draft
        : {
            ...draft,
            ...(draft.photos !== undefined
              ? {
                  photos: draft.photos.map((photo) =>
                    withUploadsOf(
                      photo,
                      previous.photos?.find((p) => p.id === photo.id),
                    ),
                  ),
                }
              : {}),
            reports: draft.reports.map((r) => {
              const prior = previous.reports.find((p) => p.id === r.id);
              if (!prior) return r;
              // The pins a server failure sent on their own ride through `toPostDraft` (B07).
              return {
                ...r,
                photos: r.photos.map((photo) =>
                  withUploadsOf(
                    photo,
                    prior.photos.find((p) => p.id === photo.id),
                  ),
                ),
              };
            }),
          };
  }

  // The share choice rides with the attempt (B08-3b): a send without the sheet's options — the
  // host's resend after a reload — shares as the failed attempt was asked to.
  const shareToGroups =
    share !== undefined ? share.shareToGroups : previous?.shareToGroups === true;
  if (shareToGroups) attempt = { ...attempt, shareToGroups: true };
  else if (attempt.shareToGroups !== undefined) {
    const { shareToGroups: _dropped, ...rest } = attempt;
    attempt = rest;
  }
  // Where someone went through goes first, on its own key, and the Report picks it up (D503): the
  // same pin whether it was sent already, goes now, or went with an attempt that failed after it.
  let spotLeftOff = false;
  const attachSpots = async (input: CreateInput): Promise<CreateInput> => {
    const reports: CreateInput['reports'] = [];
    for (const sent of input.reports) {
      const report = post.reports.find((r) => r.idempotencyKey === sent.idempotencyKey);
      if (report === undefined || !hasSpotToSend(report)) {
        reports.push(sent);
        continue;
      }
      const pin = await fileSpotWithReport(convex, report, now);
      if (pin === null) spotLeftOff = true;
      const attached = sent.attachHazardIds ?? [];
      const take = pin !== null && !attached.includes(pin);
      reports.push(take ? { ...sent, attachHazardIds: [...attached, pin] } : sent);
    }
    return { ...input, reports };
  };
  const effects = webEffects(
    convex,
    { shareToGroups, onShare: share?.onShare ?? (() => {}) },
    attachSpots,
  );
  let result = await flushPost(attempt, effects, now);
  // A failure inside the server (B07) is tried again from this tab, spaced as the phone's queue
  // spaces it, and the third in a row comes back with its words. What was seen does not wait on
  // the retries: the flush sent each Report's pins on its own at the first failure, and the hazard
  // votes go here at the same moment. Waits are counted from the attempt's own clock, so a test
  // clock (D243) spaces them the same.
  //
  // Three tries, as the phone's quick ones: the tab has no queue to keep a Post trying after that
  // (§10.3), even one whose open water or thin ice still isn't up — so it stops, and says so.
  let votesFiled = false;
  let lostEarly = Number.POSITIVE_INFINITY;
  let at = now;
  while (
    !result.ok &&
    result.retryAt !== undefined &&
    (result.draft.serverFailures ?? 0) < SERVER_FAILURE_TRIES
  ) {
    if (!votesFiled) {
      votesFiled = true;
      lostEarly = await fileConfirmations(convex, post);
    }
    await serverRetryPause(Math.max(0, result.retryAt - at));
    at = result.retryAt;
    result = await flushPost(result.draft, effects, at);
  }
  if (result.ok) {
    // Sent again where they went ahead of it: one a newer answer already stood over leaves word on the
    // Report (D614), which wasn't there to have it. One that got through either time isn't lost: the first
    // *It's gone* can have been what took the hazard down.
    const votesLost = Math.min(lostEarly, await fileConfirmations(convex, post));
    const reportId = result.reportIds[0];
    const notice = [
      result.notice,
      spotLeftOff ? ACCIDENT_WEB_WORDS.pinLeftOff : undefined,
      votesLost > 0 ? ANSWERS_LOST_WORDS : undefined,
    ]
      .filter((words) => words !== undefined)
      .join(' ');
    return reportId !== undefined
      ? {
          kind: 'posted',
          postId: result.postId,
          reportId,
          ...(notice !== '' ? { notice } : {}),
        }
      : { kind: 'refused', message: 'That post came back without a report.', draft: result.draft };
  }
  // A limit holding the Post back never holds the hazard votes in it (B07-2, D3): they go now, as
  // the phone's go through its hazard queue whatever the Post's answer. The resend files them again,
  // which refreshes the same row rather than counting twice.
  if (result.refusal !== undefined && !votesFiled) await fileConfirmations(convex, post);
  return {
    kind: 'refused',
    // A Post the phone would keep trying is kept by this sheet instead: words true for the tab.
    message: result.retryAt !== undefined ? postServerFailureWords(result.draft) : result.message,
    draft: result.draft,
    ...(result.refusal !== undefined ? { refusal: result.refusal } : {}),
  };
}

/** How long a server failure waits before this tab tries again (B07). */
const serverRetryPause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Said once the Report is up, when an answer it gave about somebody's hazard isn't. */
export const ANSWERS_LOST_WORDS =
  'An answer about a hazard didn’t go through. You can give it again from the hazard’s own page.';

/**
 * The Report's answers about hazards that aren't its own (`hazardAnswers`) as confirmation votes — `via: 'report_flow'`, observed
 * at the end time — filed at Post, never before. *Didn't look* files nothing, so silence is never a
 * vote. The phone's `queueConfirmations` does this through the hazard queue; web has no queue
 * (§10.3), so each vote goes straight to the mutation.
 *
 * **Best effort, after the Post has landed — or once a limit holds it** (B07-2: nothing holds a
 * hazard back). One vote row per user per hazard server-side, so a re-post of a resumed draft
 * refreshes rather than double-counts. A vote that fails must not turn a Post that succeeded into a
 * refusal — the Report is up. Returns how many failed, for the author to hear of (`ANSWERS_LOST_WORDS`).
 */
async function fileConfirmations(convex: ConvexReactClient, post: PostSheet): Promise<number> {
  let lost = 0;
  for (const report of post.reports) {
    const [end] = selectedValues(report.sheet, 'endTime');
    // By the id of one that's up, else the key it posts under: its day dates these, now and if it's edited.
    const fromReport = post.mode.kind === 'edit' ? post.mode.reportId : report.idempotencyKey;
    for (const [hazardId, verdict] of Object.entries(hazardAnswers(report.sheet))) {
      const v = confirmableVerdict(verdict);
      if (v === null) continue;
      // A yes about what they saw: the server holds it to where that hazard stands by then.
      const sightings = sightingsSaidToBe(report.sheet, hazardId);
      try {
        await convex.mutation(api.hazardConfirmations.confirm, {
          hazardId: hazardId as Id<'hazards'>,
          verdict: v,
          via: 'report_flow',
          ...(end !== undefined ? { observedAt: end.ms } : {}),
          ...(fromReport !== undefined ? { fromReport } : {}),
          ...(sightings.length > 0 ? { sightings } : {}),
        });
      } catch {
        // The hazard was taken down or moved, or the connection dropped. The Report stands.
        lost++;
      }
    }
  }
  return lost;
}

function webEffects(
  convex: ConvexReactClient,
  share: ShareOptions,
  attachSpots: (input: CreateInput) => Promise<CreateInput>,
) {
  return {
    // Each photo's coordinate is decided as it uploads, against what the tab holds then (D478).
    placementKnown: (r: ReportDraft) => tabPlacementKnown(reportDraftPlacementIds(r)),
    resolveBody: async (coord: { lat: number; lng: number }) => {
      const res = await convex.query(api.waterBodies.resolveBodyForCoord, { coord });
      return res?.waterBodyId ?? null;
    },
    uploadPhoto: async (uri: string) => {
      const blob = sheetPhotoBlob(uri);
      if (blob === null) throw new Error('That photo is no longer in this tab — re-add it.');
      const url = await convex.mutation(api.photos.generateUploadUrl, {});
      return uploadToStorage(url, blob);
    },
    removeBlob: async (storageId: string) => {
      await convex.mutation(api.photos.removeBlob, { storageId: storageId as Id<'_storage'> });
    },
    removePhotoRow: async (photoId: string) => {
      await convex.mutation(api.photos.remove, { photoId: photoId as Id<'photos'> });
    },
    canPostHazards: async () =>
      (await convex.query(api.profiles.current, {}))?.canPostHazards !== false,
    createPhotoRow: async (input: {
      storageId: string;
      thumbStorageId: string;
      placeOnMap: boolean;
      coord?: { lat: number; lng: number };
      caption?: string;
    }) =>
      convex.mutation(api.photos.create, {
        storageId: input.storageId as Id<'_storage'>,
        thumbStorageId: input.thumbStorageId as Id<'_storage'>,
        placeOnMap: input.placeOnMap,
        ...(input.coord !== undefined ? { coord: input.coord } : {}),
        ...(input.caption !== undefined ? { caption: input.caption } : {}),
      }),
    // One filed on a hazard from this sheet: the one photo, on both.
    reuseHazardPhoto: async ({
      photoId,
      ...row
    }: Parameters<NonNullable<PostFlushEffects['reuseHazardPhoto']>>[0]) =>
      convex.mutation(api.photos.putOnReport, { photoId: photoId as Id<'photos'>, ...row }),
    // A Post that failed inside the server (B07, D3): each Report's sighting pins go on their own.
    fileSightingPins: async ({
      waterBodyId,
      coveredBy,
      ...rest
    }: Parameters<NonNullable<PostFlushEffects['fileSightingPins']>>[0]) =>
      convex.mutation(api.posts.fileSightingPins, {
        ...rest,
        waterBodyId: waterBodyId as Id<'waterBodies'>,
        coveredBy: coveredBy as Id<'hazards'>[],
      }),
    createPost: async (input: CreateInput) => {
      const created = await convex.mutation(api.posts.create, {
        ...toCreateArgs(await attachSpots(input)),
        ...(share.shareToGroups ? { shareToGroups: true } : {}),
      });
      if ('share' in created && created.share !== undefined) share.onShare(created.share);
      return created;
    },
    attachAccessPhoto: async (input: { photoId: string; target: AccessPhotoTarget }) => {
      await convex.mutation(api.accessPoints.attachPhoto, {
        targetType: input.target.kind,
        ...(input.target.kind === 'put_in' ? { putInId: input.target.id as Id<'putIns'> } : {}),
        ...(input.target.kind === 'parking_area'
          ? { parkingAreaId: input.target.id as Id<'parkingAreas'> }
          : {}),
        photoId: input.photoId as Id<'photos'>,
      });
    },
    createAccessAlert: async (
      input: AccessConditionFiling & { reportId: string; idempotencyKey: string },
    ) => {
      await convex.mutation(api.accessAlerts.create, {
        targetType: input.targetType,
        ...(input.putInId !== undefined ? { putInId: input.putInId as Id<'putIns'> } : {}),
        ...(input.parkingAreaId !== undefined
          ? { parkingAreaId: input.parkingAreaId as Id<'parkingAreas'> }
          : {}),
        reason: input.reason as AccessReason,
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
        reportId: input.reportId as Id<'reports'>,
        idempotencyKey: input.idempotencyKey,
      });
    },
    // Each checkpoint goes onto the open sheet's attempt record, so a tab closed mid-send keeps
    // the `creating` mark (and every uploaded photo id) across the close: the restore then resends
    // what went rather than a rebuilt draft the idempotent create would answer with the old Post.
    // Only while the store's one flight is this sheet's (`sending`): a direct call, or a sheet the
    // author has since left, writes nothing onto whatever is open now.
    persist: async (draft: PostDraft) => {
      if (getSheetResend() === 'sending') setSheetAttempt(draft);
    },
  };
}

interface CreateInput {
  idempotencyKey: string;
  title?: string;
  body?: string;
  reports: (ReturnType<typeof toReportInput> & {
    waterBodyId: string;
    idempotencyKey: string;
    photoIds: string[];
    activityId?: string;
    attachHazardIds?: string[];
    leaveOutHazardIds?: string[];
  })[];
}

/**
 * Core's wire input for `posts.create`, with Convex's branded ids reapplied. The content goes
 * through **whole** — the args are core's `ReportInput` plus the ids — for the reason mobile's
 * `toReportArgs` learned the hard way: a version that listed the fields by name silently dropped
 * every field it did not list, and naming them again is how the next one goes missing.
 */
function toCreateArgs(input: CreateInput) {
  return {
    idempotencyKey: input.idempotencyKey,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.body !== undefined ? { body: input.body } : {}),
    reports: input.reports.map((report) => {
      const { waterBodyId, photoIds, activityId, attachHazardIds, leaveOutHazardIds, ...content } =
        report;
      return {
        ...content,
        waterBodyId: waterBodyId as Id<'waterBodies'>,
        photoIds: photoIds as Id<'photos'>[],
        ...(activityId !== undefined ? { activityId: activityId as Id<'gpsActivities'> } : {}),
        ...(attachHazardIds !== undefined
          ? { attachHazardIds: attachHazardIds as Id<'hazards'>[] }
          : {}),
        ...(leaveOutHazardIds !== undefined
          ? { leaveOutHazardIds: leaveOutHazardIds as Id<'hazards'>[] }
          : {}),
      };
    }),
  };
}

/**
 * *Save changes* on the edit door: the Report's whole content block (last-write-wins, so the kept
 * photos lead and the new uploads follow) and the Post's words when it has a Post, in one
 * `reports.update`. Throws with the server's sentence on refusal — an edit has no queue to park in
 * on either surface.
 */
export async function saveSheetEditOnWeb(
  convex: ConvexReactClient,
  post: PostSheet,
  /** The spots this edit put on the map (D503), for the Report to take with the hazards drawn from it. */
  spots: readonly string[] = [],
  /** What to tell them once it's saved: an answer about a hazard that didn't go with it. */
  onNotice: (words: string) => void = () => {},
): Promise<string> {
  if (post.mode.kind !== 'edit') throw new Error('Not an edit');
  const reportId = post.mode.reportId as Id<'reports'>;
  const report = post.reports[0];
  if (!report) throw new Error('Nothing to save');
  try {
    const uploaded: Id<'photos'>[] = [];
    const photoCaptions = keptCaptionsToSave(report);
    // Rows an earlier save made that no longer say what their photo does: deleted only once the
    // update that replaces them has landed, since one may be on the live Report already (an
    // earlier save that landed with its answer lost). Left alone if the update fails; a row no
    // Report names is the orphan sweep's.
    const stale: Id<'photos'>[] = [];
    for (const photo of report.photos) {
      // Judged as it uploads (D478): a track placement on a hidden put-in goes placed only when the
      // tab can check it against the trimmed track now.
      const row = rowPlacementOf(
        sendablePlacement(
          photo,
          report.sheet.scalars.showPutIn === false,
          tabPlacementKnown({
            waterBodyId: report.sheet.waterBodyId,
            activityId: report.activityId,
            trackDraftId: report.trackDraftId,
          }),
        ),
        photo.caption,
      );
      if (photo.photoId !== undefined) {
        // A row reused only while it still says what the photo does now; else a fresh one.
        if (rowStillSays(photo, row)) {
          uploaded.push(photo.photoId as Id<'photos'>);
          continue;
        }
        if (photo.hazardId === undefined) stale.push(photo.photoId as Id<'photos'>);
        // A hazard has it: that row goes on the report too, unless it went with its hazard since.
        else if (
          await convex.mutation(api.photos.putOnReport, {
            photoId: photo.photoId as Id<'photos'>,
            ...row,
          })
        ) {
          uploaded.push(photo.photoId as Id<'photos'>);
          // Said again with the edit, for one an earlier save whose answer was lost put on already.
          photoCaptions.push({ photoId: photo.photoId, caption: row.caption ?? null });
          continue;
        }
      }
      const upload = async (uri: string) => {
        const blob = sheetPhotoBlob(uri);
        if (blob === null) throw new Error('That photo is no longer in this tab — re-add it.');
        const url = await convex.mutation(api.photos.generateUploadUrl, {});
        return uploadToStorage(url, blob);
      };
      // One after the other, as the hazard path does: a thumbnail refused (the hour's photos spent,
      // B07-2) frees the full image already sent rather than leave a file no photo row names.
      const storageId = await upload(photo.fullUri);
      let thumbStorageId: string;
      try {
        thumbStorageId = await upload(photo.thumbUri);
      } catch (error) {
        void convex
          .mutation(api.photos.removeBlob, { storageId: storageId as Id<'_storage'> })
          .catch(() => {});
        throw error;
      }
      uploaded.push(
        await convex.mutation(api.photos.create, {
          storageId: storageId as Id<'_storage'>,
          thumbStorageId: thumbStorageId as Id<'_storage'>,
          ...row,
        }),
      );
    }
    const { waterBodyId: _body, ...content } = toReportInput(report.sheet);
    // One it has already is no change.
    // What they found at the launch, only when this edit changed it.
    const access = editedAccess(post);
    const attachHazardIds = [...new Set([...spots, ...report.sheet.scalars.hazardIds])];
    // One mutation for both halves — the Report's content and its Post's words — so a refusal of
    // either lands neither, and the sheet's "couldn't save" is always true of the whole edit.
    await convex.mutation(api.reports.update, {
      ...content,
      reportId,
      photoIds: [...(report.keptPhotoIds as Id<'photos'>[]), ...uploaded],
      ...(photoCaptions.length > 0
        ? {
            photoCaptions: photoCaptions.map(({ photoId, caption }) => ({
              photoId: photoId as Id<'photos'>,
              caption,
            })),
          }
        : {}),
      ...(attachHazardIds.length > 0
        ? { attachHazardIds: attachHazardIds as Id<'hazards'>[] }
        : {}),
      ...(access !== undefined ? { access } : {}),
      ...(post.mode.postId !== undefined
        ? {
            post: {
              ...(post.title.trim() ? { title: post.title.trim() } : {}),
              ...(post.body.trim() ? { body: post.body.trim() } : {}),
            },
          }
        : {}),
    });
    for (const photoId of stale) {
      void convex.mutation(api.photos.remove, { photoId }).catch(() => {});
    }
    if ((await fileConfirmations(convex, post)) > 0) onNotice(ANSWERS_LOST_WORDS);
    return reportId;
  } catch (error) {
    // A limit's refusal goes up as it came, for the sheet to toast in its own words (D268).
    if (limitRefusalIn(error) !== null) throw error;
    throw new Error(flushErrorMessage(error));
  }
}
