import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faRoute } from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  POST_MAX_REPORTS,
  type PostSheet,
  type SheetReport,
  sheetReducer,
  updateReport,
} from '@skating/core';
import { useConvex, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactNode, useRef } from 'react';
import { Button } from '@/components/kit/button';
import { toast, toastManager } from '@/components/kit/toast';
import { accountScoped } from '@/lib/accountScoped';
import { bucketPointCount, useAnalytics } from '@/lib/analytics';
import { type GpxIngestPlan, planGpxFile } from '@/lib/gpxParse';
import {
  endGpxRun,
  type GpxRun,
  gpxReportsToCome,
  inGpxTurn,
  settleGpxRun,
  startGpxRun,
  useGpxReading,
} from '@/lib/gpxRuns';
import { getSheet, getSheetOwner, readStoredSheet, updateDraft } from '@/lib/sheetStore';
import { recordSheetTrack } from '@/lib/sheetTracks';
import { cn } from '@/lib/utils';
import { addDifferentLake } from './AnotherReport';
import { authoredEndMs } from './endGuess';
import { dayKey } from './photoSort';
import { setReportBody } from './sheetModel';
import type { GpxImportSlotProps } from './sheetSlots';

/** The server's refusal in its own words — ingest errors are plain strings (B03 §11). */
export function ingestMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === 'string') return error.data;
  return "Couldn't import that track. Check your connection and try again.";
}

/**
 * The track lands on the Report: the activity linked, and the lake, the day and the times seeded
 * where the sheet is blank — never over what the author already answered. The times are the
 * track's own (`gps`), so the ruler draws them exactly; the lake is the one the server resolved.
 * A defaulted end (a phone's "now") is not an answer, so the track's times replace it.
 */
export function seedFromTrack(
  post: PostSheet,
  reportId: string,
  activityId: string,
  plan: { startTime: number; endTime: number },
  lake: { waterBodyId: string; name: string } | null,
): PostSheet {
  let next = updateReport(post, reportId, (r) => ({ ...r, activityId }));
  const report = next.reports.find((r) => r.id === reportId);
  if (report === undefined) return post;
  if (lake !== null && report.sheet.waterBodyId === undefined)
    next = setReportBody(next, reportId, lake);
  return updateReport(next, reportId, (r) => {
    if (authoredEndMs(r) !== undefined) return r;
    let sheet = sheetReducer(r.sheet, {
      type: 'select',
      field: 'endTime',
      key: 'gps',
      value: { ms: plan.endTime, precision: 'gps' },
    });
    if (r.sheet.scalars.skateStartTime === undefined)
      sheet = sheetReducer(sheet, {
        type: 'setScalar',
        key: 'skateStartTime',
        value: plan.startTime,
      });
    return { ...r, sheet };
  });
}

/**
 * Whether a track may land on a Report that already has answers — `null` when it may, else the
 * sentence that says why not. The author's lake and day stand: a track on another lake, or off every
 * lake we know, or from another day than the one the author chose, is not linked to this Report and
 * nothing on it moves (the track is in their activities either way, for a Report of its own). A
 * Report with no lake yet takes the track's; one with no end time yet — or only the sheet's
 * defaulted "now" — takes the track's times, if a start the author chose fits them.
 */
export function trackRefusal(
  report: SheetReport,
  plan: { startTime: number; endTime: number },
  lake: { waterBodyId: string; name: string } | null,
  timeZone: string,
): string | null {
  const chosen = report.sheet.waterBodyId;
  if (chosen !== undefined && lake?.waterBodyId !== chosen) {
    const here = report.bodyName ?? 'this lake';
    return lake === null
      ? `We couldn't place that track on ${here}. Start a report from it to keep it.`
      : `That track is on ${lake.name}, not ${here}. Add it as another report to keep it.`;
  }
  const end = authoredEndMs(report);
  // Said wherever the author is by then, so it names the report by its lake.
  const whose = report.bodyName !== undefined ? `your ${report.bodyName} report` : 'this report';
  const otherDay = `That track is from ${longDay(plan.endTime, timeZone)}, not the day of ${whose}.`;
  if (end !== undefined) {
    return dayKey(end, timeZone) !== dayKey(plan.endTime, timeZone) ? otherDay : null;
  }
  // The track's times will replace a missing or defaulted end; a start the author chose stays, so
  // it has to fit them by Post's own rule — strictly before the end (`resolveSkateWindow`), else the
  // Report would hold a start after its end, locked by the track. A start the night before a track
  // that runs past midnight fits; one more than a day before the track's end is another day's.
  const start = report.sheet.scalars.skateStartTime;
  if (start !== undefined) {
    if (plan.endTime - start > DAY_MS) return otherDay;
    if (start >= plan.endTime) {
      const at = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour: 'numeric',
        minute: '2-digit',
      }).format(plan.endTime);
      const forWhose = report.bodyName !== undefined ? ` for ${whose}` : '';
      return `That track ends at ${at}, before the start you chose${forWhose}.`;
    }
  }
  return null;
}

const DAY_MS = 24 * 3_600_000;

function longDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(ms);
}

type GpxPlan = Extract<GpxIngestPlan, { ok: true }>;

/** A file that has been read and taken in: the activity it made, its times, and the lake it's on. */
interface ReadTrack {
  activityId: string;
  plan: { startTime: number; endTime: number };
  lake: { waterBodyId: string; name: string } | null;
}

/** Why a file's track isn't on a Report. `warn`: it disagrees with what the author said there. */
interface Refusal {
  refused: string;
  tone: 'warn' | 'bad';
}

const FULL: Refusal = {
  refused: `A post can carry at most ${POST_MAX_REPORTS} reports, so this file wasn't added.`,
  tone: 'bad',
};
/** The same skate from another copy of its file: the server gives back the activity it already has. */
const ALREADY: Refusal = { refused: 'That track is already on this post.', tone: 'warn' };
/** Its Report, or the whole Post, went while the file was being read. */
const LATE: Refusal = {
  refused:
    "That track came in too late to go on its report, so it isn't on one. Add the file to a new report to use it.",
  tone: 'bad',
};

/**
 * The Post with a read track on its Report, or why it can't go there. A run for a Report still to be
 * made makes it here, the way *Another report* does (`addDifferentLake`), so there is never one
 * without its track.
 */
export function landTrack(
  post: PostSheet,
  run: Pick<GpxRun, 'reportId' | 'makes'> & { had?: string | undefined },
  track: ReadTrack,
  timeZone: string,
  now: number,
): { post: PostSheet; reportId: string } | Refusal {
  if (post.reports.some((r) => r.id !== run.reportId && r.activityId === track.activityId))
    return ALREADY;
  let on = post;
  let { reportId } = run;
  const there = post.reports.find((r) => r.id === reportId);
  // A watch's skate put on it while the file was being sent keeps it.
  const taken = there !== undefined && there.activityId !== run.had;
  if (run.makes || taken) {
    if (post.reports.length >= POST_MAX_REPORTS) return FULL;
    if (taken) reportId = crypto.randomUUID();
    const ids = [reportId];
    on = addDifferentLake(post, now, () => ids.shift() ?? crypto.randomUUID()).post;
  }
  const report = on.reports.find((r) => r.id === reportId);
  if (report === undefined) return LATE;
  const refused = trackRefusal(report, track.plan, track.lake, timeZone);
  if (refused !== null) return { refused, tone: 'warn' };
  return { post: seedFromTrack(on, reportId, track.activityId, track.plan, track.lake), reportId };
}

/**
 * The `gpxImport` slot (5.2, flag `gpx-import`): choose or drop a GPX file → parsed and thinned on
 * this device (`planGpxFile`) → `gpsActivities.ingestTrack({ provider: 'gpx' })`, which resolves the
 * lake and refuses a file outside the seven-day window → the track lands on the instrument.
 * D239: the track is the route the file describes; nothing here calls it verified.
 *
 * - **One file, one Report** (`gpxRuns`): several at once, or one given while another is being read,
 *   and each past the first starts another Report in the same Post, in the order they were given. A
 *   file that's no track isn't counted.
 * - **A track lands on the Report its file was given to**, whatever is on screen by then
 *   (`updateDraft`).
 * - **A refusal is a toast** (D268), the server's in its own words, and naming the file when others
 *   were being read beside it. Those stay until they're dismissed: the dock shows one at a time.
 */
export function GpxImport({
  reportId,
  onImported,
  variant = 'drop',
  lead,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: GpxImportSlotProps) {
  const convex = useConvex();
  const ingest = useMutation(api.gpsActivities.ingestTrack);
  const { capture } = useAnalytics();
  const busy = useGpxReading(reportId);

  const take = (files: readonly File[]) => {
    const given = getSheet();
    if (given === null) return;
    const { draftId } = given;
    const owner = getSheetOwner();
    const to = given.reports.find((r) => r.id === reportId);
    if (to === undefined) return;
    const refuse = (run: GpxRun, why: Refusal) => {
      endGpxRun(run);
      // Signed out meanwhile: it's not for whoever is here now.
      if (getSheetOwner() === owner) say(why, run);
    };
    const reads = files
      .map((file) => startGpxRun(draftId, to, file))
      .filter((run) => run !== null)
      .map(async (run) => {
        capture('gpx_import_started');
        try {
          const plan = await planGpxFile(run.file, reportId);
          if (plan.ok) return { run, plan };
          refuse(run, { refused: plan.message, tone: 'bad' });
        } catch (e) {
          refuse(run, { refused: ingestMessage(e), tone: 'bad' });
        }
        return null;
      });
    // A file that's no track is refused before any Report is settled: it takes none, and no room.
    void inGpxTurn(reportId, async () => {
      for (const read of await Promise.all(reads)) {
        if (read === null) continue;
        const { run, plan } = read;
        const open = getSheet();
        const post = open?.draftId === draftId ? open : readStoredSheet(Date.now())?.sheet;
        const on = post?.draftId === draftId && post.reports.find((r) => r.id === reportId);
        if (getSheetOwner() !== owner || !on) {
          refuse(run, LATE);
          continue;
        }
        settleGpxRun(run, on.activityId === run.had, () => crypto.randomUUID());
        if (run.makes && post.reports.length + gpxReportsToCome(draftId) > POST_MAX_REPORTS)
          refuse(run, FULL);
        else void send(run, plan, refuse);
      }
    });
  };

  const send = async (run: GpxRun, plan: GpxPlan, refuse: (run: GpxRun, why: Refusal) => void) => {
    try {
      const activityId = await ingest({
        idempotencyKey: plan.idempotencyKey,
        provider: 'gpx',
        path: plan.path,
        startTime: plan.startTime,
        endTime: plan.endTime,
        elapsedSeconds: plan.elapsedSeconds,
      });
      const lake = await resolveLake(activityId);
      const refusals: Refusal[] = [];
      let landedOn: string | undefined;
      const took = await updateDraft(run.draftId, (post) => {
        const landed = landTrack(post, run, { activityId, plan, lake }, timeZone, Date.now());
        if ('refused' in landed) {
          refusals.push(landed);
          return post;
        }
        // The points with their times stay in this tab: the server keeps the line, not the minutes,
        // and the sheet places photos along them (D478).
        recordSheetTrack(activityId, plan.points);
        landedOn = landed.reportId;
        return landed.post;
      });
      const refused = took ? refusals[0] : LATE;
      if (refused !== undefined) {
        refuse(run, refused);
        return;
      }
      capture('gpx_import_completed', { point_count_bucket: bucketPointCount(plan.pointCount) });
      if (landedOn === run.givenTo) onImported();
    } catch (e) {
      refuse(run, { refused: ingestMessage(e), tone: 'bad' });
    } finally {
      endGpxRun(run);
    }
  };

  // The activity's lake, from the author's own activities (the server resolved it at ingest).
  const resolveLake = async (
    activityId: Id<'gpsActivities'>,
  ): Promise<{ waterBodyId: string; name: string } | null> => {
    const mine = await convex.query(api.gpsActivities.listMine, {});
    const row = mine.find((a) => a.activityId === activityId);
    return row?.waterBodyId !== undefined && row.waterBodyName !== null
      ? { waterBodyId: row.waterBodyId, name: row.waterBodyName }
      : null;
  };

  return <GpxImportView variant={variant} lead={lead} busy={busy} onFiles={take} />;
}

/** What came of a file, as a toast; one read beside others is named, and stays until dismissed. */
function say({ refused, tone }: Refusal, run: GpxRun): void {
  said.push(
    toast(
      run.named
        ? { title: `${run.file.name}: ${refused}`, tone, timeout: 0 }
        : { title: refused, tone },
    ),
  );
}

/** The toasts said, taken down with the person they were for: one that stays would outlast them. */
const said: string[] = [];
accountScoped(() => {
  for (const id of said.splice(0)) toastManager.close(id);
});

/**
 * The drop zone's controls, Convex-free: choose or drop files. With a `lead` it is a whole row, words
 * and button, and a file dropped anywhere on it lands.
 */
export function GpxImportView({
  variant = 'drop',
  lead,
  busy,
  onFiles,
}: {
  variant?: 'drop' | 'link';
  lead?: ReactNode;
  busy: boolean;
  onFiles: (files: readonly File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const link = variant === 'link';
  const row = lead !== undefined;
  return (
    <fieldset
      aria-label="Import a GPX file"
      className={cn(
        'm-0 flex min-w-0 gap-(--space-2) border-0 p-0',
        link ? 'flex-col items-end' : row ? 'flex-wrap items-center' : 'flex-col items-center',
      )}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onFiles([...e.dataTransfer.files]);
      }}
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
