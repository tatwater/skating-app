/**
 * The Post sheet's state (A10-3 / D186, D187) — pure, so the doors, the draft round trip and the
 * *Post* decision are unit-tested without a screen. A **Post sheet** is the words (title, prose)
 * over one or more **Report sheets** (`ReportSheetState`, one per lake or visit), each with the
 * things a sheet carries beside its chips: the photos not yet uploaded, the track it describes,
 * the D55 bundle choice.
 *
 * One sheet, every door (D187): a body (chips first), the tab (prose first), a finished recording,
 * an unreported skate, a saved draft, a published Report or Post to edit. Every door lands on the
 * same state shape; only what is pre-filled differs. `mode` says what *Post* does — queue a new
 * Post, or update what is published — and nothing else branches on the door.
 *
 * It lives in core, not on a surface (lifted from mobile at A10-5): the mobile sheet and the web
 * console are two compositions of this one model, and a rule that differed between them — which
 * gaps refuse a Post, what *Save changes* addresses — would be a rule with two answers. Ids are
 * plain strings here as everywhere in core; each surface casts at its own wire.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { ReportAccess } from './accessAlert';
import {
  type AccessPhotoTarget,
  accessConditionFilings,
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  type HazardRef,
  type PostDraft,
  type ReportDraft,
  reportDraftInput,
  unassignedPhotosMessage,
} from './draftQueue';
import { endNotYet } from './endTimeChips';
import { type LatLng, polygonBBox } from './geometry';
import { hazardIdOfRef, hazardRefFor, optOutsFromSavedRefs } from './hazardBundle';
import { type StartedWith, sheetStartedWith, startedWith } from './nextReport';
import type { PassedTrackPoint } from './passedHazards';
import { type AssignCandidate, assignPhoto, onWater } from './photoAssignment';
import { placementInstant } from './photoTime';
import {
  type CapsHeld,
  capsHeldBy,
  futureReportMessage,
  type MinimumSetReport,
  type MinimumSetTerm,
  minimumSetGaps,
  minimumSetMessage,
  reportErrorWords,
  type SheetTerm,
  sheetTermGaps,
  validateReportInput,
} from './report';
import { formCreateRefusal } from './reportForm';
import {
  emptySheet,
  type ReportSheetState,
  reviveSheetState,
  SHEET_SECTIONS,
  type SheetSection,
  type SheetSeed,
  sectionFilled,
  selectedValues,
  sheetFromReport,
  sheetSkateStart,
  toReportInput,
} from './reportSheet';
import type { SentPin } from './sightingHazards';
import { SKATE_WINDOW_WORDS, skateWindowTrouble } from './skateWindow';
import {
  canJudgeByTrack,
  heldOff,
  hiddenPutInPlacement,
  ownLocation,
  placementKnownFor,
  placementTrack,
  placeOnReportLake,
  putOnTheMap,
  takenOffTheMap,
} from './trackPlacement';
import { ACCESS_LINE_MAX_CHARS } from './writeCaps';

/** One Report on the sheet: its chips (core) and what rides beside them on this device. */
export interface SheetReport {
  id: string;
  idempotencyKey: string;
  sheet: ReportSheetState;
  bodyName?: string;
  /**
   * The bay they found the lake by, in the search. The report is the lake's and says nothing of the bay: it's
   * where their map opens, and what its lists begin with. So it's never sent.
   */
  bayId?: string;
  /** Device GPS at capture, for a lake the cache could not name — the flush resolves it (D30). */
  coord?: LatLng;
  /** Photos picked on this device, not yet uploaded — the draft's own files once saved. */
  photos: DraftPhoto[];
  /**
   * Where an edit's author had placed their spot when it was opened. The lake's map marks it by now, and to
   * them it's no launch with a name (`unlistedPutIns`), whatever they pick since.
   */
  placedAt?: LatLng;
  /** An edit's already-attached photos, kept unless the author removes one (A06f). */
  keptPhotoIds: string[];
  /** The **local** recording this Report describes (Phase 08), when opened from a finished skate. */
  trackDraftId?: string;
  /** A **server** activity (A06f): an unreported skate, or a draft's resolved track. */
  activityId?: string;
  /**
   * The lake that activity's track is on, when it's on one we know. A Report on that lake keeps it:
   * the lake is where the track is, not a choice.
   */
  trackBodyId?: string;
  /**
   * The track came from a file the author added here, so they can take it off again, and this is what
   * it filled in. Absent for a skate from a watch or the phone (the activity *is* the skate), and on a
   * sheet stored before this was kept.
   */
  fileTrack?: FileTrack;
  /** D55: the candidates the prompt offered and the author's opt-outs — stored as opt-outs so a hazard that syncs in later is still included. */
  bundleCandidateIds: string[];
  unbundledHazardIds: string[];
  /** A reopened draft's saved choice, applied once the candidates load (A10-2b delta 6). */
  savedHazardRefs?: HazardRef[];
  /** It was saved before a draft kept what its author had unticked (D655): told from `savedHazardRefs`. */
  savedWithoutUnticks?: true;
  /**
   * The sighting pins a server failure sent on their own (B07, `ReportDraft.sentPins`): read here
   * so the sheet can say, where a sighting is changed, that its pin stays on the map.
   */
  sentPins?: SentPin[];
  sentPinIds?: string[];
  /**
   * A hazard was added or taken back while this was open. That's done, whatever becomes of an edit: so
   * leaving one says it stays, where it says the rest goes.
   */
  hazardsChanged?: true;
  /** What it was begun with, from the Report before it (`startedWith`). Not something said on this one. */
  startedWith?: StartedWith;
}

/** What a file's track answered on the Report, so taking it off takes only that. */
export interface FileTrack {
  /** The lake was the track's: the Report had none. */
  lake?: true;
  /** The start it set. One the author has moved since is theirs. */
  startMs?: number;
  /** The day they had picked, with no time yet, which the track's own time replaced. */
  dayMs?: number;
}

export type SheetMode =
  | { kind: 'create' }
  /** A published Report opened from its page: *Save changes* runs one `reports.update`, the Post's words included. */
  | {
      kind: 'edit';
      reportId: string;
      postId?: string;
      /** What the Report held when opened: a list or note past a cap may stay, not grow (B07). */
      held?: CapsHeld;
      /**
       * What the Report said of its launch and lot when opened, as `filedAccess` says it. *Save changes*
       * sends what it says now only when that is something else. Absent when it couldn't be read, or on an
       * edit kept from before it was: then what was filed is left alone, and the sheet says so.
       */
      access?: string;
      /** The line it held about a spot placed by hand (`gettingOnNoteLeft`). */
      gettingOnNote?: string;
      /** What it said, in full, before the author's first change (`editUndone`): put back, there's none to save. */
      asItWas?: string;
    };

/**
 * What a Report's sheet says was found getting on, as one string to compare: each condition, what it is
 * about, and the line.
 */
export function filedAccess(sheet: ReportSheetState): string {
  return JSON.stringify(
    accessConditionFilings(sheet)
      .map(({ observedAt: _when, noteAbout: _about, ...filing }) => filing)
      .sort((a, b) => (a.reason < b.reason ? -1 : 1)),
  );
}

/** What an edit found getting on, when it isn't what the Report said already; else `undefined`. */
export function editedAccess(post: PostSheet): ReportAccess | undefined {
  const [report] = post.reports;
  if (post.mode.kind !== 'edit' || post.mode.access === undefined || report === undefined)
    return undefined;
  if (filedAccess(report.sheet) === post.mode.access) return undefined;
  const filings = accessConditionFilings(report.sheet);
  const { note, noteAbout } = filings[0] ?? {};
  return {
    conditions: filings.map(({ reason }) => reason),
    ...(note !== undefined ? { note } : {}),
    ...(noteAbout !== undefined ? { noteAbout } : {}),
  };
}

/** Which door opened the sheet — only the layout reads it (the tab focuses the prose). */
/** `share`: photos shared to Gli from another app (A10-8 §8.7). */
export type SheetDoor = 'body' | 'page' | 'track' | 'activity' | 'draft' | 'edit' | 'share';

export interface PostSheet {
  /** The draft's id and key, minted at open so *Save draft* and *Post* address one row. */
  draftId: string;
  idempotencyKey: string;
  title: string;
  body: string;
  reports: SheetReport[];
  /**
   * The Post's pool (A10-7): photos the day could not put on a Report — no time in a window, no
   * location on a lake — waiting for the author to say. One with an `attachTo` is bound for the
   * put-in or the lot and posts as an access photo. Absent on sheets from before A10-7.
   */
  photos?: DraftPhoto[];
  mode: SheetMode;
  door: SheetDoor;
  /** The minute the sheet was opened — the pinned end-time chip's instant (D192). */
  openedAtMs: number;
  /** Has the author changed anything since open or last save? Decides the leave prompt. */
  dirty: boolean;
}

/** Ids are minted by the caller (mobile uses `expo-crypto`, web `crypto.randomUUID`); the model never guesses one. */
export type Mint = () => string;

export interface OpenReportArgs {
  waterBodyId?: string;
  bodyName?: string;
  coord?: LatLng;
  trackDraftId?: string;
  activityId?: string;
  showPutIn?: boolean;
  /** GPS-known end/start (a track door), stamped `gps` (D192). */
  gpsWindow?: { endMs: number; startMs?: number };
  /** What it starts with, from the Report before it. */
  startsWith?: StartedWith;
}

/** One fresh Report sheet for a door. */
export function openReport(args: OpenReportArgs, openedAtMs: number, mint: Mint): SheetReport {
  let sheet = emptySheet(openedAtMs, args.waterBodyId, {
    ...(args.showPutIn !== undefined ? { showPutIn: args.showPutIn } : {}),
  });
  if (args.startsWith !== undefined) sheet = sheetStartedWith(sheet, args.startsWith);
  if (args.gpsWindow !== undefined) {
    sheet = {
      ...sheet,
      fields: {
        ...sheet.fields,
        endTime: {
          ...sheet.fields.endTime,
          chips: [
            { key: 'gps', value: { ms: args.gpsWindow.endMs, precision: 'gps' }, tier: 'solid' },
          ],
        },
      },
      ...(args.gpsWindow.startMs !== undefined
        ? {
            scalars: { ...sheet.scalars, skateStartTime: args.gpsWindow.startMs },
            touchedScalars: { ...sheet.touchedScalars, skateStartTime: true as const },
          }
        : {}),
    };
  }
  return {
    id: mint(),
    idempotencyKey: mint(),
    sheet,
    ...(args.bodyName !== undefined ? { bodyName: args.bodyName } : {}),
    ...(args.coord !== undefined ? { coord: args.coord } : {}),
    photos: [],
    keptPhotoIds: [],
    ...(args.trackDraftId !== undefined ? { trackDraftId: args.trackDraftId } : {}),
    ...(args.activityId !== undefined ? { activityId: args.activityId } : {}),
    bundleCandidateIds: [],
    unbundledHazardIds: [],
    ...(args.startsWith !== undefined ? { startedWith: args.startsWith } : {}),
  };
}

/** A fresh Post sheet with one Report, for the body, page, track and activity doors. */
export function openPostSheet(
  door: Exclude<SheetDoor, 'draft' | 'edit'>,
  first: OpenReportArgs,
  openedAtMs: number,
  mint: Mint,
): PostSheet {
  return {
    draftId: mint(),
    idempotencyKey: mint(),
    title: '',
    body: '',
    reports: [openReport(first, openedAtMs, mint)],
    mode: { kind: 'create' },
    door,
    openedAtMs,
    dirty: false,
  };
}

/**
 * Reopen a saved draft — held or queued — as the sheet it was. A pre-sheet Report draft (the
 * `form` shape) is lifted through the same seed the edit door uses, so nothing it said is lost and
 * the sheet has one case.
 */
export function postSheetFromDraft(draft: PostDraft, openedAtMs: number): PostSheet | null {
  const reports: SheetReport[] = [];
  for (const r of draft.reports) {
    let sheet: ReportSheetState;
    if (r.sheet !== undefined) {
      sheet = r.sheet;
    } else {
      const input = reportDraftInput(r, r.waterBodyId ?? '');
      if (input === null) return null;
      const seed: SheetSeed = {
        ...input,
        ...(r.waterBodyId !== undefined ? { waterBodyId: r.waterBodyId } : {}),
      };
      sheet = sheetFromReport(seed, openedAtMs);
      if (r.waterBodyId === undefined) sheet = { ...sheet, waterBodyId: undefined };
    }
    reports.push({
      id: r.id,
      idempotencyKey: r.idempotencyKey,
      sheet,
      ...(r.bodyName !== undefined ? { bodyName: r.bodyName } : {}),
      ...(r.coord !== undefined ? { coord: r.coord } : {}),
      photos: r.photos,
      keptPhotoIds: [],
      ...(r.trackDraftId !== undefined ? { trackDraftId: r.trackDraftId } : {}),
      ...(r.activityId !== undefined ? { activityId: r.activityId } : {}),
      bundleCandidateIds: [],
      unbundledHazardIds: (r.leftOutHazardRefs ?? []).map(hazardIdOfRef),
      ...(r.hazardRefs !== undefined ? { savedHazardRefs: r.hazardRefs } : {}),
      ...(r.hazardRefs !== undefined && r.leftOutHazardRefs === undefined
        ? { savedWithoutUnticks: true as const }
        : {}),
      ...(r.sentPins !== undefined ? { sentPins: r.sentPins } : {}),
      ...(r.sentPinIds !== undefined ? { sentPinIds: r.sentPinIds } : {}),
      ...(r.startedWith !== undefined ? { startedWith: r.startedWith } : {}),
    });
  }
  if (reports.length === 0) return null;
  return {
    draftId: draft.id,
    idempotencyKey: draft.idempotencyKey,
    title: draft.title ?? '',
    body: draft.body ?? '',
    reports,
    ...(draft.photos !== undefined && draft.photos.length > 0 ? { photos: draft.photos } : {}),
    mode: { kind: 'create' },
    door: 'draft',
    openedAtMs,
    dirty: false,
  };
}

/**
 * A Post sheet read back from storage (web's refresh, §10.3), each Report's chips brought to this
 * build's fields (`reviveSheetState`). The same object back when no Report needed it.
 */
export function revivePostSheet(post: PostSheet): PostSheet {
  let changed = false;
  const reports = post.reports.map((r) => {
    const sheet = reviveSheetState(r.sheet);
    if (sheet === r.sheet) return r;
    changed = true;
    return { ...r, sheet };
  });
  return changed ? { ...post, reports } : post;
}

/** The edit door: a published Report (and its Post's words) as a one-Report sheet. */
export function postSheetForEdit(
  report: SheetSeed & { reportId: string; bodyName?: string; photoIds: string[] },
  post: { postId: string; title?: string; body?: string } | null,
  openedAtMs: number,
  mint: Mint,
): PostSheet {
  // Found at a launch or lot the report no longer names: the phone moves the one and not the other. None of
  // it is about where the report says now, so it's left as it was filed, like one that couldn't be read.
  const apart =
    report.putInId === undefined &&
    !report.parkingAreaId &&
    ((report.access?.conditions.length ?? 0) > 0 || report.access?.note !== undefined);
  const { access, ...rest } = report;
  const known = apart ? undefined : access;
  const sheet = sheetFromReport({ ...rest, ...(known ? { access: known } : {}) }, openedAtMs);
  const placedAt = sheet.scalars.putInId === undefined ? sheet.scalars.point : undefined;
  return {
    draftId: mint(),
    idempotencyKey: mint(),
    title: post?.title ?? '',
    body: post?.body ?? '',
    reports: [
      {
        id: report.reportId,
        idempotencyKey: mint(),
        sheet,
        ...(report.bodyName !== undefined ? { bodyName: report.bodyName } : {}),
        ...(placedAt !== undefined ? { placedAt } : {}),
        photos: [],
        keptPhotoIds: [...report.photoIds],
        bundleCandidateIds: [],
        unbundledHazardIds: [],
      },
    ],
    mode: {
      kind: 'edit',
      reportId: report.reportId,
      ...(post ? { postId: post.postId } : {}),
      held: capsHeldBy(report),
      ...(known !== undefined ? { access: filedAccess(sheet) } : {}),
      ...(report.gettingOnNote ? { gettingOnNote: report.gettingOnNote } : {}),
    },
    door: 'edit',
    openedAtMs,
    dirty: false,
  };
}

/**
 * Everything on a sheet that its author can say, as one string to compare. It names what's left out and not
 * what's in it, so that what a sheet learns to say later is a change until somebody decides it isn't one.
 */
function allItSays(post: PostSheet): string {
  const reports = post.reports.map(({ sheet, ...report }) => {
    const { fields, scalars, ...rest } = sheet;
    const chosen = Object.fromEntries(
      (Object.keys(fields) as (keyof typeof fields)[]).map((field) => [
        field,
        // In no order: one taken off and put on again is last, and says the same.
        selectedValues(sheet, field)
          .map((value) => plainly(value))
          .sort(),
      ]),
    );
    return {
      ...report,
      // Offered, and not said.
      bundleCandidateIds: undefined,
      // On the map, or off it, as soon as it's done there: nothing for a save to send.
      hazardsChanged: undefined,
      sheet: {
        ...rest,
        collapsed: undefined,
        extractionSeq: undefined,
        touchedScalars: undefined,
        chosen,
        scalars: {
          ...scalars,
          hazardIds: undefined,
          // The section itself is something said, before anything in it is.
          accidentThere: scalars.accident !== undefined,
          // Shown is what it is when nobody says.
          showPutIn: scalars.showPutIn === false ? false : undefined,
        },
      },
    };
  });
  return plainly({ title: post.title, body: post.body, photos: post.photos, reports });
}

/** As JSON, its keys in order, and nothing for what's empty: `{}`, `''` and not there at all say the same. */
function plainly(value: unknown): string {
  const bare = (v: unknown): unknown => {
    if (v === '') return undefined;
    if (Array.isArray(v)) return v.length === 0 ? undefined : v.map((one) => bare(one) ?? null);
    if (typeof v !== 'object' || v === null) return v;
    const kept = Object.entries(v)
      .map(([key, one]) => [key, bare(one)] as const)
      .filter(([, one]) => one !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return kept.length === 0 ? undefined : Object.fromEntries(kept);
  };
  return JSON.stringify(bare(value)) ?? '';
}

/**
 * An edit after a change to it, with nothing to save once it says again what was posted: an answer pressed
 * and pressed again is no change, and leaving it loses nothing.
 */
export function editUndone(before: PostSheet, after: PostSheet): PostSheet {
  if (after.mode.kind !== 'edit' || !after.dirty) return after;
  const asItWas = before.dirty ? after.mode.asItWas : allItSays(before);
  if (asItWas !== undefined && allItSays(after) === asItWas) return { ...after, dirty: false };
  return { ...after, mode: { ...after.mode, ...(asItWas !== undefined ? { asItWas } : {}) } };
}

/**
 * An edit whose save came back as an error. It may have landed all the same, so what's posted isn't known any
 * more: whatever it's put back to, there's a change to save.
 */
export function editTried(post: PostSheet): PostSheet {
  if (post.mode.kind !== 'edit') return post;
  const { asItWas: _, ...mode } = post.mode;
  return { ...post, mode };
}

// ── Editing the sheet ───────────────────────────────────────────────────────────────────────────

/**
 * Advance one Report. `quiet` is the sheet's own doing — a peer ghost offered, the pinned minute
 * preselected, the bundle candidates arriving — and leaves `dirty` as it was: only the author
 * makes a sheet worth parking or worth a leave prompt.
 */
export function updateReport(
  post: PostSheet,
  reportId: string,
  update: (report: SheetReport) => SheetReport,
  opts: { quiet?: boolean } = {},
): PostSheet {
  let changed = false;
  const reports = post.reports.map((r) => {
    if (r.id !== reportId) return r;
    const next = update(r);
    if (next !== r) changed = true;
    return next;
  });
  if (!changed) return post;
  return opts.quiet ? { ...post, reports } : { ...post, reports, dirty: true };
}

/**
 * *Add another lake* (§4.3): a fresh Report sheet after the last, on another body, started with how that one
 * was seen and, given a zone to tell it in, its day (`startedWith`).
 */
export function addLake(
  post: PostSheet,
  body: { waterBodyId: string; bodyName: string },
  openedAtMs: number,
  mint: Mint,
  timeZone?: string,
): PostSheet {
  const report = openReport(
    {
      waterBodyId: body.waterBodyId,
      bodyName: body.bodyName,
      showPutIn: lastShowPutIn(post),
      startsWith: startedWith(post.reports.at(-1)?.sheet, timeZone),
    },
    openedAtMs,
    mint,
  );
  return { ...post, reports: [...post.reports, report], dirty: true };
}

/** *Add an earlier visit* (§4.3): the same body as `afterId`, its own end time, before it in the day. */
export function addEarlierVisit(
  post: PostSheet,
  afterId: string,
  openedAtMs: number,
  mint: Mint,
  timeZone?: string,
): PostSheet {
  const source = post.reports.find((r) => r.id === afterId);
  if (!source) return post;
  const report = openReport(
    {
      ...(source.sheet.waterBodyId !== undefined ? { waterBodyId: source.sheet.waterBodyId } : {}),
      ...(source.bodyName !== undefined ? { bodyName: source.bodyName } : {}),
      showPutIn: lastShowPutIn(post),
      startsWith: startedWith(source.sheet, timeZone),
    },
    openedAtMs,
    mint,
  );
  const at = post.reports.findIndex((r) => r.id === afterId);
  const reports = [...post.reports.slice(0, at + 1), report, ...post.reports.slice(at + 1)];
  return { ...post, reports, dirty: true };
}

/** Drop a Report from the sheet — never the last one (a Post requires a Report, D186). */
export function removeReport(post: PostSheet, reportId: string): PostSheet {
  if (post.reports.length <= 1) return post;
  return { ...post, reports: post.reports.filter((r) => r.id !== reportId), dirty: true };
}

function lastShowPutIn(post: PostSheet): boolean | undefined {
  const last = post.reports[post.reports.length - 1];
  return last?.sheet.scalars.showPutIn;
}

/** The ids this Report will bundle (D55): the prompt's candidates minus the author's opt-outs. */
export function bundledIds(report: SheetReport): string[] {
  return report.bundleCandidateIds.filter((id) => !report.unbundledHazardIds.includes(id));
}

/**
 * The Report once the prompt knows which hazards to offer. What the author unticked stays unticked, in a
 * draft opened again too, and everything else is ticked: one they marked since the draft was saved was never
 * left out of it. A draft from before the unticks were kept has only the ticks to go by, and once.
 */
export function withBundleCandidates(report: SheetReport, ids: string[]): SheetReport {
  if (report.savedWithoutUnticks === undefined || ids.length === 0)
    return { ...report, bundleCandidateIds: ids };
  const { savedWithoutUnticks: _, ...rest } = report;
  return {
    ...rest,
    bundleCandidateIds: ids,
    unbundledHazardIds: optOutsFromSavedRefs(ids, report.savedHazardRefs),
  };
}

// ── Leaving the sheet ───────────────────────────────────────────────────────────────────────────

/**
 * The draft this sheet saves — held (`draft`) or queued (`pending`). Photos are expected to be on
 * persistent paths already (the caller copies them out of the picker cache first); the bundle
 * choice rides as `hazardRefs`.
 */
export function toPostDraft(
  post: PostSheet,
  status: 'draft' | 'pending',
  now: number,
  existing?: PostDraft | null,
): PostDraft {
  const reports: ReportDraft[] = post.reports.map((r) => {
    const prior = existing?.reports.find((p) => p.id === r.id);
    // The activity a flush resolved for the recording this Report still describes. The sheet's own
    // comes first: a track taken off since a failed Post isn't brought back by the attempt.
    const activityId =
      r.activityId ??
      (r.trackDraftId !== undefined && prior?.trackDraftId === r.trackDraftId
        ? prior.activityId
        : undefined);
    // The prompt's candidates come from the server; before they load a reopened draft keeps the refs it
    // saved rather than saving none.
    const bundled =
      r.bundleCandidateIds.length === 0 && r.savedHazardRefs !== undefined
        ? r.savedHazardRefs
        : bundledIds(r).map(hazardRefFor);
    // The ones drawn from this Report are on the map already, and never asked about: it takes them.
    const drawn = r.sheet.scalars.hazardIds.filter(
      (id) => !bundled.some((ref) => ref.hazardId === id),
    );
    const report = createReportDraft({
      id: r.id,
      idempotencyKey: r.idempotencyKey,
      sheet: r.sheet,
      ...(r.sheet.waterBodyId !== undefined ? { waterBodyId: r.sheet.waterBodyId } : {}),
      ...(r.bodyName !== undefined ? { bodyName: r.bodyName } : {}),
      ...(r.coord !== undefined ? { coord: r.coord } : {}),
      photos: r.photos,
      ...(r.trackDraftId !== undefined ? { trackDraftId: r.trackDraftId } : {}),
      ...(activityId !== undefined ? { activityId } : {}),
      hazardRefs: [...bundled, ...drawn.map(hazardRefFor)],
      // Every one they unticked, offered now or not: it stays their choice when the time they give moves.
      ...(r.savedWithoutUnticks === undefined
        ? { leftOutHazardRefs: r.unbundledHazardIds.map(hazardRefFor) }
        : {}),
    });
    // The pins a server failure sent on their own (B07) stay with the Report through a re-save, so
    // the next send attaches those its sightings still have and pins nothing a second time. What is
    // stored wins over what the sheet opened with: a flush may have sent more since.
    // Only for the Report as it was sent: one given a new key has left its lake, and they're on that.
    const sent = prior?.idempotencyKey === r.idempotencyKey ? prior : undefined;
    const sentPins = sent?.sentPins ?? r.sentPins;
    const sentPinIds = sent?.sentPinIds ?? r.sentPinIds;
    return {
      ...report,
      ...(r.startedWith !== undefined ? { startedWith: r.startedWith } : {}),
      ...(sentPins !== undefined ? { sentPins } : {}),
      ...(sentPinIds !== undefined ? { sentPinIds } : {}),
    };
  });
  const draft = createPostDraft({
    id: post.draftId,
    idempotencyKey: post.idempotencyKey,
    now: existing?.createdAt ?? now,
    ...(post.title.trim() ? { title: post.title.trim() } : {}),
    ...(post.body.trim() ? { body: post.body.trim() } : {}),
    reports,
    ...(post.photos !== undefined && post.photos.length > 0 ? { photos: post.photos } : {}),
    status,
  });
  return { ...draft, updatedAt: now };
}

export interface ReportRefusal<Term extends SheetTerm = MinimumSetTerm> {
  reportId: string;
  bodyName?: string;
  /** What is missing (D189), or can't be posted as it is: the chips the sheet can point at. */
  gaps: Term[];
  /** The sentence, in the server's words. */
  message: string;
  /** Where each thing to put right is, down the page, when nothing is missing. */
  sections?: SheetSection[];
}

/** What *Post* says while the line for the next skater is past its limit. */
export const ACCESS_LINE_TOO_LONG = `The line for the next skater is too long. Shorten it to ${ACCESS_LINE_MAX_CHARS} characters, under Access.`;

/**
 * Why this sheet cannot post yet, per Report: the validator's errors in plain words, then the create-only rules
 * (D189's set, D199's window) in the words `posts.create` would refuse with. Empty ⇒ may post.
 * Never asked on an edit (D189 amendment) — the edit door validates only.
 */
export function postRefusals(post: PostSheet, now: number): ReportRefusal[] {
  return refusalsBy(post, now, minimumSetGaps);
}

/**
 * The same, by a sheet that asks for all three of the questions at its top (D783): the website's. Nothing
 * else is held to it: not the phone's sheet, not the server, not a Post on its way, and no edit.
 */
export function sheetRefusals(post: PostSheet, now: number): ReportRefusal<SheetTerm>[] {
  return refusalsBy<SheetTerm>(post, now, sheetTermGaps);
}

function refusalsBy<Term extends SheetTerm>(
  post: PostSheet,
  now: number,
  missing: (report: MinimumSetReport, hazardCount: number) => (Term | MinimumSetTerm)[],
): ReportRefusal<Term | MinimumSetTerm>[] {
  const out: ReportRefusal<Term | MinimumSetTerm>[] = [];
  // The pool first (A10-7): a photo nobody has placed is the Post's gap, not a Report's.
  const unassigned = unassignedPhotos(post).length;
  if (unassigned > 0 && post.mode.kind !== 'edit') {
    out.push({ reportId: '', gaps: [], message: unassignedPhotosMessage(unassigned) });
  }
  for (const r of post.reports) {
    const bodyName = r.bodyName;
    if (r.sheet.waterBodyId === undefined && r.coord === undefined) {
      out.push({ reportId: r.id, bodyName, gaps: ['body'], message: minimumSetMessage(['body']) });
      continue;
    }
    // A body-less capture stands in a placeholder: the lake resolves at flush (D30).
    const input = { ...toReportInput(r.sheet), waterBodyId: r.sheet.waterBodyId ?? 'pending' };
    const hazardCount = bundledIds(r).length + r.sheet.scalars.hazardIds.length;
    // What to add comes before what is wrong: the set names the chips, the validator the shapes.
    if (post.mode.kind !== 'edit') {
      const gaps = missing(input, hazardCount);
      if (gaps.length > 0) {
        out.push({
          reportId: r.id,
          bodyName,
          gaps,
          message: minimumSetMessage(gaps, input.observedFrom),
        });
        continue;
      }
    }
    // Each of these is about when they came off the ice, so the sheet can go there.
    const [end] = selectedValues(r.sheet, 'endTime');
    if (endNotYet(end, now)) {
      const message = futureReportMessage(input.observedFrom);
      out.push({ reportId: r.id, bodyName, gaps: ['endTime'], message });
      continue;
    }
    // The times against each other: both are under *When*, so that is where it goes.
    // A report already posted with the two at one minute can still be edited, as the validator lets it.
    const asPosted = post.mode.kind === 'edit' && input.skateStartTime === input.skateEndTime;
    const trouble = asPosted ? null : skateWindowTrouble(input.skateStartTime, input.skateEndTime);
    if (trouble !== null) {
      const message = SKATE_WINDOW_WORDS[trouble];
      out.push({ reportId: r.id, bodyName, gaps: ['endTime'], message });
      continue;
    }
    const held = post.mode.kind === 'edit' ? post.mode.held : undefined;
    const validation = validateReportInput(input, { now, ...(held ? { held } : {}) });
    if (!validation.ok) {
      const sections: SheetSection[] = [
        ...(validation.errors.some((e) => e.field === 'sightings')
          ? (['observedFrom'] as const)
          : []),
        ...(validation.errors.some((e) => e.field.startsWith('iceThickness'))
          ? (['thickness'] as const)
          : []),
        ...(validation.errors.some((e) => e.field === 'gettingOnNote')
          ? (['access'] as const)
          : []),
      ];
      out.push({
        reportId: r.id,
        bodyName,
        gaps: validation.errors.some((e) => e.field === 'skateEndTime') ? ['endTime'] : [],
        ...(sections.length > 0 ? { sections } : {}),
        message: reportErrorWords(validation.errors, input.observedFrom),
      });
      continue;
    }
    const [filing] = accessConditionFilings(r.sheet);
    if (filing?.note !== undefined && filing.note.length > ACCESS_LINE_MAX_CHARS) {
      out.push({
        reportId: r.id,
        bodyName,
        gaps: [],
        sections: ['access'],
        message: ACCESS_LINE_TOO_LONG,
      });
      continue;
    }
    if (post.mode.kind === 'edit') continue;
    const refusal = formCreateRefusal(validation.normalized, hazardCount, now);
    // What was missing has been said: all that's left to refuse is a time outside the week.
    if (refusal !== null)
      out.push({ reportId: r.id, bodyName, gaps: ['endTime'], message: refusal });
  }
  return out;
}

/** The end time a Report's sheet holds, if any — the tabs sort on it. */
export function reportEndMs(report: SheetReport): number | undefined {
  const [end] = selectedValues(report.sheet, 'endTime');
  return end?.ms;
}

/**
 * The Post's Reports in **time order** (founder call 2026-09-23): by end time, earliest first; a
 * Report with no end time yet keeps its place after the timed ones, in the order it was added. The
 * tabs and the timeline's other-Report spans read this; the stored order (`post.reports`) is the
 * author's and is what posts.
 */
export function reportsInTimeOrder(post: PostSheet): SheetReport[] {
  const timed: { r: SheetReport; i: number; end: number }[] = [];
  const untimed: SheetReport[] = [];
  post.reports.forEach((r, i) => {
    const end = reportEndMs(r);
    if (end === undefined) untimed.push(r);
    else timed.push({ r, i, end });
  });
  timed.sort((a, b) => a.end - b.end || a.i - b.i);
  return [...timed.map((x) => x.r), ...untimed];
}

/** How many sections the sheet counts (the meter's denominator). */
export const SHEET_SECTION_COUNT = SHEET_SECTIONS.length;

/** How many of a Report's sections have something in them — the tab meter and the status bar. */
export function sectionsFilled(sheet: ReportSheetState): number {
  return SHEET_SECTIONS.filter((s) => sectionFilled(sheet, s)).length;
}

// ── The photo pool (A10-7) ──────────────────────────────────────────────────────────────────────

/** The pool photos still waiting for the author — not bound for a put-in or a lot. */
export function unassignedPhotos(post: PostSheet): DraftPhoto[] {
  return (post.photos ?? []).filter((p) => p.attachTo === undefined);
}

/**
 * A Report as the assignment rules see it: its window and, when its lake's outline is known, the
 * outline and its box; when this device holds its track with a time on every fix, the track (clipped
 * at both ends when the Report hides its put-in, D58); and its lake's zone, when known. `outlines`
 * and `zones` are keyed by water body id, `tracks` by the Report's `activityId` (an imported or
 * synced track) or its `trackDraftId` (the phone's own recording).
 */
export function assignCandidates(
  post: PostSheet,
  outlines: Readonly<Record<string, Polygon | MultiPolygon | undefined>>,
  tracks: Readonly<Record<string, readonly PassedTrackPoint[] | undefined>> = {},
  zones: Readonly<Record<string, string | undefined>> = {},
): AssignCandidate[] {
  return post.reports.map((r) =>
    reportCandidate(
      r,
      placementKnownFor(
        {
          waterBodyId: r.sheet.waterBodyId,
          activityId: r.activityId,
          trackDraftId: r.trackDraftId,
        },
        { outlines, tracks, zones },
      ),
    ),
  );
}

/**
 * The same, for the web's sheet, which looks up the lake a photo was taken at and opens a Report for it.
 * An edit has one Report and opens no other, so there the time is all there is to go by.
 */
export const candidatesLookedUp = (
  post: PostSheet,
  candidates: AssignCandidate[],
): AssignCandidate[] =>
  post.mode.kind === 'create' ? candidates.map((c) => ({ ...c, looksUp: true })) : candidates;

/**
 * One Report's candidate from what this device knows of its lake and track — what `assignCandidates`
 * builds for each, and what a surface that places one Report's photos (the phone's sheet) builds
 * for the one it has. The track is clipped here, once, when the Report hides its put-in.
 */
export function reportCandidate(
  r: SheetReport,
  known: {
    polygon?: Polygon | MultiPolygon | null;
    track?: readonly PassedTrackPoint[];
    timeZone?: string | null;
  },
): AssignCandidate {
  const end = reportEndMs(r);
  const start = sheetSkateStart(r.sheet);
  const polygon = known.polygon ?? undefined;
  const track = placementTrack(known.track, r.sheet.scalars.showPutIn === false);
  return {
    reportId: r.id,
    ...(r.sheet.waterBodyId !== undefined ? { waterBodyId: r.sheet.waterBodyId } : {}),
    ...(start !== undefined ? { startMs: start } : {}),
    ...(end !== undefined ? { endMs: end } : {}),
    ...(polygon !== undefined ? { bbox: polygonBBox(polygon), polygon } : {}),
    ...(track !== undefined ? { track } : {}),
    ...(known.timeZone ? { timeZone: known.timeZone } : {}),
  };
}

function onReport(
  photo: DraftPhoto,
  reportId: string,
  candidates: readonly AssignCandidate[],
): DraftPhoto {
  return placeOnReportLake(
    photo,
    candidates.find((c) => c.reportId === reportId),
  );
}

const sameCoord = (a: LatLng | undefined, b: LatLng | undefined) =>
  a?.lat === b?.lat && a?.lng === b?.lng;

/** `replaced` for a photo with a location of its own. */
function ownReplaced(p: DraftPhoto, candidate: AssignCandidate): DraftPhoto | undefined {
  if (heldOff(p) && p.placement !== 'off') return undefined;
  const byTrack = !sameCoord(p.coord, ownLocation(p));
  // The track's, and the track or the lake's zone isn't here to judge it again: it stays put.
  if (byTrack && !canJudgeByTrack(p, candidate)) return undefined;
  const next = placeOnReportLake(p, candidate);
  return sameCoord(next.coord, p.coord) && next.placeOnMap === p.placeOnMap ? undefined : next;
}

/**
 * One photo on a Report, brought in line with what this device now knows of the lake and the track
 * (D478): `undefined` when it stays as it is.
 *
 * - The author's calls stand: `off` stays off; a `hand` pin held while the lake's outline loaded
 *   (or unplaced by a lake change) is placed again at the author's own point once the outline has
 *   it on the water, and is never moved.
 * - A photo the track placed follows the track's answer: placed again where the rule now puts it,
 *   or, when the rule no longer places it by the track (the put-in hidden over the stretch it is
 *   on), unplaced, its placement free for a hand or for the track again. Without the track here
 *   (a reload whose store failed), or the lake's zone its wall clock was read in, it stays put. "As
 *   it is" is its point and whether it is placed, as `hiddenPutInPlacement` reads it: one a lake
 *   change unplaced comes back placed when the lake it was placed on is picked again.
 * - A photo the app left unplaced is placed when the rule says so, and only then: by its own
 *   location on the water, or along the track — as when it was added, so one a lake change
 *   unplaced comes back on a return to the lake it was on.
 * - One with a location of its own has one spot, the rule's (D478, D746), and nobody picks it: the track's,
 *   for one by the shore nobody has put on the map. One off it learns that spot, for when it's put back. One
 *   the author pressed onto the map by the shore stays where it was taken, whatever a track says since.
 * - An unplaced photo is placed again only when it carries the app's mark (`unplacedByApp`). One
 *   without it is the author's call (`heldOff`) — their take-off, or one from a draft saved before
 *   the mark existed, whose take-off left no `off` — and nothing here touches it.
 */
function replaced(p: DraftPhoto, candidate: AssignCandidate): DraftPhoto | undefined {
  const polygon = candidate.polygon;
  if (ownLocation(p) !== undefined) return ownReplaced(p, candidate);
  if (p.placement === 'off' || heldOff(p)) return undefined;
  if (p.placement === 'hand') {
    return !p.placeOnMap && onWater(p.coord, polygon) ? putOnTheMap(p, polygon) : undefined;
  }
  if (p.placement === 'track') {
    if (candidate.track === undefined) return undefined;
    // No instant to place it by yet (a wall clock whose lake's zone isn't here): no judgment. The
    // same question `placeOnReportLake` asks, so an exact time beside another (a Google pick's
    // `takenAtInstantMs`) is judged with no zone.
    if (placementInstant(p, candidate.timeZone) === undefined) return undefined;
    const next = placeOnReportLake(p, candidate);
    if (next.placement !== 'track') return next;
    return sameCoord(next.coord, p.coord) && next.placeOnMap === p.placeOnMap ? undefined : next;
  }
  if (p.placeOnMap) return undefined;
  const next = placeOnReportLake(p, candidate);
  return next.placeOnMap ? next : undefined;
}

/**
 * Keep a Post's Report photos in line with what the device knows (D478): run whenever a track
 * arrives after the photos (an import, a reload's restore), a lake's outline or zone does, or a
 * Report changes (its put-in hidden or shown). Only the Reports `candidates` names are touched (a
 * surface that knows one Report passes one). On a Report that hides its put-in, a track placement
 * the device can't judge again is unplaced first, whatever else is missing (`hiddenPutInPlacement`,
 * fail closed) — on any Post. A new Post's photos then follow `replaced`, once the outline is here;
 * an edit's are otherwise placed by hand. Returns `post` itself when nothing moved.
 */
export function placeAlongTracks(
  post: PostSheet,
  candidates: readonly AssignCandidate[],
): PostSheet {
  let changed = false;
  const reports = post.reports.map((r) => {
    const candidate = candidates.find((c) => c.reportId === r.id);
    if (candidate === undefined) return r;
    const hides = r.sheet.scalars.showPutIn === false;
    const ordinary = post.mode.kind === 'create' && candidate.polygon !== undefined;
    let touched = false;
    const photos = r.photos.map((p) => {
      const held = hiddenPutInPlacement(p, hides, candidate);
      const next = held !== undefined ? held : ordinary ? replaced(p, candidate) : undefined;
      if (next === undefined) return p;
      touched = true;
      return next;
    });
    if (!touched) return r;
    changed = true;
    return { ...r, photos };
  });
  return changed ? { ...post, reports } : post;
}

/**
 * Add photos to the Post: each lands on the Report the day says (by time, then by location), placed
 * when its location is on that lake, else in the pool. The author's hand, so the sheet is dirty.
 */
export function addPostPhotos(
  post: PostSheet,
  photos: readonly DraftPhoto[],
  candidates: readonly AssignCandidate[],
): PostSheet {
  let next = post;
  const pool: DraftPhoto[] = [...(post.photos ?? [])];
  for (const photo of photos) {
    const to = assignPhoto(photo, candidates);
    if (to === null) {
      pool.push(photo);
      continue;
    }
    next = updateReport(next, to.reportId, (r) => ({
      ...r,
      photos: [...r.photos, onReport(photo, to.reportId, candidates)],
    }));
  }
  return { ...next, photos: pool, dirty: true };
}

/**
 * Re-run the rules over the pool — a lake's geometry arrived, a Report's window changed. Quiet: the
 * sheet's doing. Only photos with no `attachTo`; what the author sent to a launch stays there.
 * `waits`: one that its place alone would put on that Report, and that isn't the Report's.
 */
export function reassignPool(
  post: PostSheet,
  candidates: readonly AssignCandidate[],
  waits: (photo: DraftPhoto, report: SheetReport) => boolean = () => false,
): PostSheet {
  const pool = post.photos ?? [];
  if (pool.length === 0) return post;
  let next = post;
  const kept: DraftPhoto[] = [];
  let moved = false;
  for (const photo of pool) {
    const to = photo.attachTo === undefined ? assignPhoto(photo, candidates) : null;
    const on = to?.by === 'location' ? post.reports.find((r) => r.id === to.reportId) : undefined;
    if (to === null || (on !== undefined && waits(photo, on))) {
      kept.push(photo);
      continue;
    }
    moved = true;
    next = updateReport(
      next,
      to.reportId,
      (r) => ({ ...r, photos: [...r.photos, onReport(photo, to.reportId, candidates)] }),
      { quiet: true },
    );
  }
  return moved ? { ...next, photos: kept } : post;
}

/** Every photo on the sheet with where it sits. */
export function findPhoto(
  post: PostSheet,
  photoId: string,
): { photo: DraftPhoto; reportId: string | null } | null {
  for (const r of post.reports) {
    const photo = r.photos.find((p) => p.id === photoId);
    if (photo) return { photo, reportId: r.id };
  }
  const pooled = (post.photos ?? []).find((p) => p.id === photoId);
  return pooled ? { photo: pooled, reportId: null } : null;
}

function withoutPhoto(post: PostSheet, photoId: string): PostSheet {
  const reports = post.reports.map((r) =>
    r.photos.some((p) => p.id === photoId)
      ? { ...r, photos: r.photos.filter((p) => p.id !== photoId) }
      : r,
  );
  return { ...post, reports, photos: (post.photos ?? []).filter((p) => p.id !== photoId) };
}

/** The author says: this photo is on that Report (the `?` menu's lake, or a move between tabs). */
export function movePhotoToReport(
  post: PostSheet,
  photoId: string,
  reportId: string,
  candidates: readonly AssignCandidate[],
): PostSheet {
  const found = findPhoto(post, photoId);
  if (!found || !post.reports.some((r) => r.id === reportId)) return post;
  const stripped = withoutPhoto(post, photoId);
  const next = updateReport(stripped, reportId, (r) => ({
    ...r,
    photos: [...r.photos, onReport(found.photo, reportId, candidates)],
  }));
  return { ...next, dirty: true };
}

/** The author says: this photo documents the put-in or the lot, not the ice (an access photo, A06d). */
export function sendPhotoToAccess(
  post: PostSheet,
  photoId: string,
  target: AccessPhotoTarget,
): PostSheet {
  const found = findPhoto(post, photoId);
  if (!found) return post;
  const stripped = withoutPhoto(post, photoId);
  // Un-placed, never located as an access photo (the flush sends no coordinate for one) — but the
  // coordinate stays on the record, so a change of mind back to a lake can still place it by it.
  return {
    ...stripped,
    photos: [...(stripped.photos ?? []), { ...found.photo, placeOnMap: false, attachTo: target }],
    dirty: true,
  };
}

/** The author says: leave it out. The caller releases the file. */
export function dropPhoto(post: PostSheet, photoId: string): PostSheet {
  if (!findPhoto(post, photoId)) return post;
  return { ...withoutPhoto(post, photoId), dirty: true };
}

/**
 * The author put a photo on its lake's map (`putOnTheMap`): at the one spot it has there (`outline`), when it
 * says where it was taken, or at `coord`, the spot they pressed, when it doesn't — theirs from now on, so no
 * track or outline arriving later moves it.
 */
export function placePhotoOnLake(
  post: PostSheet,
  photoId: string,
  outline: Polygon | MultiPolygon | null | undefined,
  coord?: LatLng,
): PostSheet {
  const found = findPhoto(post, photoId);
  if (!found || found.reportId === null) return post;
  const lake = post.reports.find((r) => r.id === found.reportId)?.sheet.waterBodyId;
  const placed = putOnTheMap(found.photo, outline, coord, lake);
  if (placed === found.photo) return post;
  return updateReport(post, found.reportId, (r) => ({
    ...r,
    photos: r.photos.map((p) => (p.id === photoId ? placed : p)),
  }));
}

/**
 * The author took a photo off the map: it stays on the Report, its coordinate is no longer sent
 * (D42), and nothing the app does later puts it back.
 */
export function unplacePhotoByHand(post: PostSheet, photoId: string): PostSheet {
  const found = findPhoto(post, photoId);
  if (!found || found.reportId === null || !found.photo.placeOnMap) return post;
  return updateReport(post, found.reportId, (r) => ({
    ...r,
    photos: r.photos.map((p) => (p.id === photoId ? takenOffTheMap(p) : p)),
  }));
}

/** How many photos the sheet holds, and how many of them have a home. */
export function photoCounts(post: PostSheet): { total: number; assigned: number } {
  const onReports = post.reports.reduce((n, r) => n + r.photos.length + r.keptPhotoIds.length, 0);
  const pool = post.photos ?? [];
  const bound = pool.filter((p) => p.attachTo !== undefined).length;
  return { total: onReports + pool.length, assigned: onReports + bound };
}

/** The chips a leave prompt or a label needs: which lakes this sheet is about. */
export function sheetLabel(post: PostSheet): string {
  if (post.title.trim()) return post.title.trim();
  const names = post.reports.map((r) => r.bodyName ?? 'Unknown lake');
  return names.join(' · ');
}
