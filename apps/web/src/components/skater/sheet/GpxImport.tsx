import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faRoute } from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import * as Sentry from '@sentry/tanstackstart-react';
import { api } from '@skating/convex/api';
import { lengthGiven, type PostSheet, sheetReducer, updateReport } from '@skating/core';
import { useConvex, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactNode, type Ref, useImperativeHandle, useRef } from 'react';
import { Button } from '@/components/kit/button';
import { toast, toastManager } from '@/components/kit/toast';
import { accountScoped } from '@/lib/accountScoped';
import { bucketPointCount, useAnalytics } from '@/lib/analytics';
import { isConfigured } from '@/lib/env';
import { type GpxIngestPlan, planGpxFile } from '@/lib/gpxParse';
import {
  endGpxRun,
  type GpxRun,
  inGpxTurn,
  isGpxExpected,
  refuseGpxRun,
  startGpxRun,
  useGpxReading,
} from '@/lib/gpxRuns';
import {
  disarmDraft,
  getSheet,
  getSheetOwner,
  isWanted,
  readStoredSheet,
  updateDraft,
} from '@/lib/sheetStore';
import { recordSheetTrack } from '@/lib/sheetTracks';
import { cn } from '@/lib/utils';
import { authoredEndMs } from './endGuess';
import { sayTracksMoved } from './movedAside';
import { hearOfSkates, isOnPost, learnSkatesOn, type OwnSkate } from './sameSkate';
import { setReportBody } from './sheetModel';
import type { GpxImportSlotProps, TakesFiles } from './sheetSlots';
import {
  ALREADY_WORDS,
  ownReportsWords,
  ownReportWords,
  postFullWords,
  reportForTrack,
  roomForTracks,
  type TrackElsewhere,
  type TrackToPlace,
} from './trackReport';

/** The server's refusal in its own words — ingest errors are plain strings (B03 §11). */
export function ingestMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === 'string') return error.data;
  return "Couldn't import that track. Check your connection and try again.";
}

/**
 * A file's track on its Report (`seedFromTrack`), with a note of what it filled in there, so *Remove
 * track* takes that off and nothing else (`withoutTrack`).
 */
export function seedFromFile(
  post: PostSheet,
  reportId: string,
  activityId: string,
  plan: { startTime: number; endTime: number },
  lake: { waterBodyId: string; name: string } | null,
): PostSheet {
  const was = post.reports.find((r) => r.id === reportId);
  return updateReport(seedFromTrack(post, reportId, activityId, plan, lake), reportId, (r) => {
    const start = r.sheet.scalars.skateStartTime;
    return {
      ...r,
      fileTrack: {
        ...(was?.sheet.waterBodyId !== r.sheet.waterBodyId ? { lake: true } : {}),
        ...(start !== undefined && was?.sheet.scalars.skateStartTime === undefined
          ? { startMs: start }
          : {}),
        ...(was?.sheet.endDayMs !== undefined ? { dayMs: was.sheet.endDayMs } : {}),
      },
    };
  });
}

/**
 * The track lands on the Report: the activity linked, and the lake, the day and the times seeded
 * where the sheet is blank — never over what the author already answered. The times are the
 * track's own (`gps`), so the ruler draws them exactly; the lake is the one the server resolved.
 * A defaulted end (a phone's "now") is not an answer, so the track's times replace it. The Report
 * remembers the track's lake, which it then keeps (`lakeIsTracks`): unless it's a skate with no track
 * (`tracked`), whose lake is only the nearest one.
 */
export function seedFromTrack(
  post: PostSheet,
  reportId: string,
  activityId: string,
  plan: { startTime: number; endTime: number },
  lake: { waterBodyId: string; name: string } | null,
  tracked = true,
): PostSheet {
  let next = updateReport(post, reportId, (r) => ({ ...r, activityId }));
  const report = next.reports.find((r) => r.id === reportId);
  if (report === undefined) return post;
  if (lake !== null) {
    if (report.sheet.waterBodyId === undefined) next = setReportBody(next, reportId, lake);
    if (tracked)
      next = updateReport(next, reportId, (r) => ({ ...r, trackBodyId: lake.waterBodyId }));
  }
  return updateReport(next, reportId, (r) => {
    if (authoredEndMs(r) !== undefined) return r;
    let sheet = sheetReducer(r.sheet, {
      type: 'select',
      field: 'endTime',
      key: 'gps',
      value: { ms: plan.endTime, precision: 'gps' },
    });
    // A length they gave is counted back from the end the track says, not from the one it takes over from.
    const ms = lengthGiven(r.sheet);
    if (ms !== undefined)
      sheet = sheetReducer(sheet, { type: 'giveLength', startMs: plan.endTime - ms, ms });
    else if (r.sheet.scalars.skateStartTime === undefined)
      sheet = sheetReducer(sheet, {
        type: 'setScalar',
        key: 'skateStartTime',
        value: plan.startTime,
      });
    return { ...r, sheet };
  });
}

type GpxPlan = Extract<GpxIngestPlan, { ok: true }>;

/** Why a file's track isn't on a Report. `again`: it may well be, given once more. */
interface Refusal {
  refused: string;
  tone: 'warn' | 'bad';
  again?: boolean;
}

/** The server's refusal, or a call that never got through. */
const unsent = (error: unknown): Refusal => ({
  refused: ingestMessage(error),
  tone: 'bad',
  again: !(error instanceof ConvexError && typeof error.data === 'string'),
});

const FULL: Refusal = { refused: postFullWords('this file'), tone: 'bad' };
/** The same skate from another copy of its file: the server gives back the activity it already has. */
const ALREADY: Refusal = { refused: ALREADY_WORDS, tone: 'warn' };
/** Its Report, or the whole Post, went while the file was on its way. */
const LATE: Refusal = {
  refused:
    "That track came in too late to go on its report, so it isn't on one. Add the file to a new report to use it.",
  tone: 'bad',
};
/** The draft waits under an edit, and the browser wouldn't write the change to it. */
const UNSAVED: Refusal = {
  refused:
    "This browser couldn't save that track to your draft. Go back to the draft and add the file again.",
  tone: 'bad',
  again: true,
};
const SLOW_READ: Refusal = {
  refused:
    "That file took too long to read, so it wasn't added. Make sure it's on this device, then try again.",
  tone: 'bad',
  again: true,
};

/**
 * How long a file may take, so *Post* is never held for good: to be read (one a cloud folder has yet
 * to fetch may never be), as long as an email's image has to be converted; and to be sent, since a
 * dropped connection holds a mutation until it's back. Files given together share a wire, so each has
 * this long from the last of them to get through (`stallClock`).
 */
export const GPX_READ_MS = 30_000;
export const GPX_SEND_MS = 60_000;

/**
 * One clock for work done side by side: each piece answers, or is `late` once `ms` has gone by with
 * none of them finished. So a slow one is never late for waiting behind the rest.
 */
function stallClock(ms: number) {
  const waiting = new Set<(late: 'late') => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restart = () => {
    clearTimeout(timer);
    if (waiting.size > 0)
      timer = setTimeout(() => {
        for (const giveUp of waiting) giveUp('late');
      }, ms);
  };
  return async <T,>(work: Promise<T>): Promise<T | 'late'> => {
    let giveUp: (late: 'late') => void = () => {};
    const late = new Promise<'late'>((resolve) => {
      giveUp = resolve;
    });
    waiting.add(giveUp);
    restart();
    try {
      return await Promise.race([work, late]);
    } finally {
      waiting.delete(giveUp);
      restart();
    }
  };
}

/** A file's track once the server has it, and the skate it is. */
type TakenIn = TrackToPlace & { skate: OwnSkate };

/** A fault of ours, not of the file or the connection. */
const report = (e: unknown) => {
  if (isConfigured.sentry) Sentry.captureException(e);
};

/**
 * The `gpxImport` slot (5.2, flag `gpx-import`): choose or drop a GPX file → parsed and thinned on
 * this device (`planGpxFile`) → `gpsActivities.ingestTrack({ provider: 'gpx' })`, which resolves the
 * lake and refuses a file outside the seven-day window → the track lands on the instrument.
 * D239: the track is the route the file describes; nothing here calls it verified.
 *
 * - **An accepted track finds its Report** (`reportForTrack`): the one its file was given to, when it
 *   fits there, else one of its own in the same Post, whatever is on screen by then (`updateDraft`).
 *   Which one is only settled once the server has taken it in, in the order the files were given, so
 *   a refused file neither makes a Report nor takes one. The sheet stays where it is, and one toast
 *   says so for all the files given together.
 * - ***Post* waits** while any is on its way (`gpxRuns`), and none may take forever.
 * - **A refusal is a toast** (D268), the server's in its own words, and naming the file when others
 *   were being read beside it. Those stay until they're dismissed: the dock shows one at a time.
 */
export function GpxImport({
  reportId,
  onImported,
  variant = 'drop',
  lead,
  takesFiles,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: GpxImportSlotProps) {
  const convex = useConvex();
  const ingest = useMutation(api.gpsActivities.ingestTrack);
  const { capture } = useAnalytics();
  const busy = useGpxReading(reportId);

  const take = (files: readonly File[]) => {
    const draftId = getSheet()?.draftId;
    if (draftId === undefined) return;
    const owner = getSheetOwner();
    // Thrown away meanwhile, or signed out: nothing is sent for it, and nothing said of it.
    const wanted = () => isWanted(draftId, owner);
    /** The draft, on screen or where it waits under an edit. */
    const draft = () => {
      const open = getSheet();
      return open?.draftId === draftId ? open : readStoredSheet(Date.now())?.sheet;
    };
    /** Landed, or refused: each file is one or the other, once. */
    const answered = new Set<GpxRun>();
    const refuse = (run: GpxRun, { refused, tone, again = false }: Refusal) => {
      if (answered.has(run)) return;
      answered.add(run);
      // *Post* and a resend wait on it till an owed one is taken back, or that would go in between.
      refuseGpxRun(run);
      if (again) void disarmDraft(draftId).finally(() => endGpxRun(run));
      else endGpxRun(run);
      if (!wanted()) return;
      say(
        run.named
          ? { title: `${run.file.name}: ${refused}`, tone, timeout: 0 }
          : { title: refused, tone },
      );
    };
    const runs = files
      .map((file) => startGpxRun(draftId, reportId, file))
      .filter((run) => run !== null);

    const reading = stallClock(GPX_READ_MS);
    const read = async (run: GpxRun) => {
      capture('gpx_import_started');
      try {
        const plan = await reading(planGpxFile(run.file, reportId));
        if (plan === 'late') refuse(run, SLOW_READ);
        else if (!plan.ok) refuse(run, { refused: plan.message, tone: 'bad' });
        else return { run, plan };
      } catch (e) {
        refuse(run, unsent(e));
      }
      return null;
    };

    const sending = stallClock(GPX_SEND_MS);
    const send = async ({ run, plan }: { run: GpxRun; plan: GpxPlan }) => {
      try {
        const track = await sending(takeIn(plan, draft));
        if (track !== 'late') return { run, plan, track };
        refuse(run, unsent(null));
      } catch (e) {
        refuse(run, unsent(e));
      }
      return null;
    };

    /** The track on its Report; what to say of it when that isn't the one it was given to. */
    const land = async ({
      run,
      plan,
      track,
    }: {
      run: GpxRun;
      plan: GpxPlan;
      track: TakenIn;
    }): Promise<TrackElsewhere | null> => {
      let on: ReturnType<typeof reportForTrack> = 'gone';
      const took = await updateDraft(draftId, (post) => {
        on = reportForTrack(post, reportId, track, {
          timeZone,
          now: Date.now(),
          mint: () => crypto.randomUUID(),
          expected: isGpxExpected,
          onPost: (p) => isOnPost(p, track.skate),
        });
        if (typeof on === 'string') return post;
        return seedFromFile(on.post, on.reportId, track.activityId, plan, track.lake);
      });
      // Assigned in the update, which TypeScript can't see.
      const placed = on as ReturnType<typeof reportForTrack>;
      if (took !== 'changed' || typeof placed === 'string') {
        const why = took === 'unsaved' ? UNSAVED : placed;
        refuse(
          run,
          why === 'full' ? FULL : why === 'already' ? ALREADY : why === UNSAVED ? why : LATE,
        );
        return null;
      }
      // The points with their times stay in this tab: the server keeps the line, not the minutes,
      // and the sheet places photos along them (D478).
      recordSheetTrack(track.activityId, plan.points);
      capture('gpx_import_completed', { point_count_bucket: bucketPointCount(plan.pointCount) });
      answered.add(run);
      endGpxRun(run);
      if (placed.misfit === null) {
        onImported();
        return null;
      }
      const { activityId, lake } = track;
      const after = draft()?.reports.find((r) => r.id === placed.reportId);
      return {
        misfit: placed.misfit,
        plan,
        lake,
        ...(after !== undefined
          ? {
              aside: {
                activityId,
                plan,
                lake,
                went: { before: placed.before, after },
                seed: (post, id) => seedFromFile(post, id, activityId, plan, lake),
              },
            }
          : {}),
      };
    };

    const reads = runs.map(read);
    const takeTurn = async () => {
      let left = (await Promise.all(reads)).filter((r) => r !== null);
      const elsewhere: TrackElsewhere[] = [];
      while (left.length > 0) {
        const post = draft();
        const gone = post?.draftId !== draftId || !post.reports.some((r) => r.id === reportId);
        // No more sent at once than the Post could take, so none that surely has no place is taken in.
        const room = gone || !wanted() ? 0 : roomForTracks(post, reportId);
        if (room <= 0) {
          for (const { run } of left) refuse(run, gone ? LATE : FULL);
          break;
        }
        const sent = left.slice(0, room).map(send);
        left = left.slice(room);
        for (const answer of sent) {
          const taken = await answer;
          if (taken === null) continue;
          try {
            const moved = await land(taken);
            if (moved !== null) elsewhere.push(moved);
          } catch (e) {
            report(e);
            refuse(taken.run, unsent(e));
          }
        }
      }
      const [first] = elsewhere;
      if (first === undefined || !wanted()) return;
      say({
        title: runs.length === 1 ? ownReportWords(first, timeZone) : ownReportsWords(elsewhere),
      });
      sayTracksMoved(draftId, reportId, elsewhere, timeZone);
    };
    // *Post* waits on every run, so a turn leaves none behind, however it ends.
    void inGpxTurn(reportId, () =>
      takeTurn().catch((e) => {
        report(e);
        for (const run of runs) refuse(run, unsent(e));
      }),
    );
  };

  /** Sent to the server, which resolves the lake, or refuses it in its own words. */
  const takeIn = async (plan: GpxPlan, draft: () => PostSheet | undefined): Promise<TakenIn> => {
    const activityId = await ingest({
      idempotencyKey: plan.idempotencyKey,
      provider: 'gpx',
      path: plan.path,
      startTime: plan.startTime,
      endTime: plan.endTime,
      elapsedSeconds: plan.elapsedSeconds,
    });
    // From the author's own activities: the lake the server resolved, and what the skates already on
    // the Post are, for telling whether this is one of them (`isOnPost`). The file's key has the
    // Report in it, so the very file given to another Report is another activity.
    const mine = await convex.query(api.gpsActivities.listMine, {});
    const row = mine.find((a) => a.activityId === activityId);
    const skate = {
      activityId,
      startTime: plan.startTime,
      endTime: plan.endTime,
      waterBodyId: row?.waterBodyId,
      waterBodyIds: row?.waterBodyIds,
    };
    hearOfSkates([...mine, skate]);
    await learnSkatesOn(convex, draft());
    return {
      activityId,
      plan,
      skate,
      lake:
        row?.waterBodyId !== undefined && row.waterBodyName !== null
          ? { waterBodyId: row.waterBodyId, name: row.waterBodyName }
          : null,
    };
  };

  return (
    <GpxImportView
      variant={variant}
      lead={lead}
      {...(takesFiles !== undefined ? { takesFiles } : {})}
      busy={busy}
      onFiles={take}
    />
  );
}

function say(what: Parameters<typeof toast>[0]): void {
  said.push(toast(what));
}

/** The toasts said, taken down with the person they were for: one that stays would outlast them. */
const said: string[] = [];
accountScoped(() => {
  for (const id of said.splice(0)) toastManager.close(id);
});

/**
 * The drop zone's controls, Convex-free: choose or drop files. With a `lead` it is a whole row, words
 * and button, and a file dropped anywhere on it lands. With `takesFiles` the card around it takes the
 * drop instead, wherever on the card it falls, so one on the row isn't taken twice.
 */
export function GpxImportView({
  variant = 'drop',
  lead,
  takesFiles,
  busy,
  onFiles,
}: {
  variant?: 'drop' | 'link';
  lead?: ReactNode;
  takesFiles?: Ref<TakesFiles>;
  busy: boolean;
  onFiles: (files: readonly File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const link = variant === 'link';
  const row = lead !== undefined;
  useImperativeHandle(takesFiles, () => onFiles);
  return (
    <fieldset
      aria-label="Import a GPX file"
      className={cn(
        'm-0 flex min-w-0 gap-(--space-2) border-0 p-0',
        link ? 'flex-col items-end' : row ? 'flex-wrap items-center' : 'flex-col items-center',
      )}
      {...(takesFiles === undefined
        ? {
            onDragOver: (e) => e.preventDefault(),
            onDrop: (e) => {
              e.preventDefault();
              onFiles([...e.dataTransfer.files]);
            },
          }
        : {})}
    >
      {lead}
      {link ? (
        <Button
          size="xs"
          loading={busy}
          data-attr="gpx-add-track"
          onClick={() => inputRef.current?.click()}
        >
          <FontAwesomeIcon icon={faRoute} />
          {busy ? 'Reading the track…' : 'Add your GPS track'}
        </Button>
      ) : (
        <Button
          size="sm"
          loading={busy}
          data-attr="gpx-choose"
          className={cn(row && 'ml-auto')}
          onClick={() => inputRef.current?.click()}
        >
          <FontAwesomeIcon icon={faPlus} />
          {busy ? 'Reading the track…' : 'Choose a file'}
        </Button>
      )}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".gpx,application/gpx+xml,application/xml,text/xml"
        hidden
        aria-label="A GPX file"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </fieldset>
  );
}
