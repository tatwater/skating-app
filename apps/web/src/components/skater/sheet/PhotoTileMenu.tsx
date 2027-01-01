import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faLocationCrosshairs,
  faLocationDotSlash,
  faTrashCan,
  faTriangleExclamation,
} from '@fortawesome/sharp-light-svg-icons';
import {
  dropPhoto,
  freshnessRefusal,
  movePhotoToReport,
  placePhotoByHand,
  reportEndMs,
  reportsInTimeOrder,
  sheetSkateStart,
  unplacePhotoByHand,
} from '@skating/core';
import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { useAnalytics } from '@/lib/analytics';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { sheetCandidates } from '@/lib/sheetCandidates';
import { sheetPhotoBlob } from '@/lib/sheetPhotos';
import { updateSheet, useSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { useConsoleMode } from './ConsoleMode';
import { releaseIfDropped } from './photoRelease';
import { StackedHazard } from './StackedHazard';
import { type PhotoTileMenuSlotProps, useSheetContainer } from './sheetSlots';

function clock(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
    .format(ms)
    .replace(/\s?[AP]M$/, '');
}

/**
 * The `photoTileMenu` slot (5.19/5.20): a photo tile's corner mark opens *This photo is from* — a
 * row per Report, numbered as its tab, with its times — then *Place it on the lake* (the instrument
 * takes the click, or on a phone the map opened over the sheet; a placed photo moves the same way), *Take it off the map* for a placed one (it
 * stays on the Report, unplaced, and nothing automatic places it again), *This is a hazard…* (the
 * hazard sheet stacks over the report with this photo in it; filed, the photo goes with the hazard
 * and leaves the report), and *Leave it out*. The Post model has no cover photo, so there is no
 * "set as cover" here (a model change, not a menu one).
 */
export function PhotoTileMenu({ photo, reportId, trigger }: PhotoTileMenuSlotProps) {
  const post = useSheet();
  const outlines = useBodyOutlines();
  const { setMode } = useConsoleMode();
  const container = useSheetContainer();
  const { capture } = useAnalytics();
  const [hazard, setHazard] = useState<{
    waterBodyId: string;
    reportId: string;
    files: File[];
  } | null>(null);
  if (post === null) return <>{trigger}</>;
  const ordered = reportsInTimeOrder(post);
  const here = ordered.find((r) => r.id === reportId);
  const lake = here?.sheet.waterBodyId;
  // A hazard is held to the week a report is, and an old report being edited is past it: drawn there, it
  // would be refused with nothing on the sheet to put right.
  const hereEnd = here === undefined ? undefined : reportEndMs(here);
  const tooOld = hereEnd !== undefined && freshnessRefusal(hereEnd, Date.now()) === 'too_old';

  const moveTo = (to: string) =>
    updateSheet((p) => movePhotoToReport(p, photo.id, to, sheetCandidates(p, outlines)));
  // Off the map, kept on the Report: the person's call, which nothing automatic undoes.
  const takeOff = () => updateSheet((p) => unplacePhotoByHand(p, photo.id));
  const place = () => {
    if (reportId === null) return;
    setMode({
      kind: 'place',
      photoId: photo.id,
      reportId,
      ...(photo.placeOnMap && photo.coord !== undefined ? { placed: { coord: photo.coord } } : {}),
      onClear: takeOff,
      onPlace: (coord) => {
        updateSheet((p) => placePhotoByHand(p, photo.id, coord));
        setMode(null);
      },
    });
  };
  const leaveOut = () => {
    updateSheet((p) => dropPhoto(p, photo.id));
    releaseIfDropped(photo.id);
  };
  const asHazard = () => {
    if (lake === undefined || reportId === null) return;
    const blob = sheetPhotoBlob(photo.fullUri);
    const files = blob ? [blob] : [];
    capture('hazard_flow_started', { entry: 'report_sheet' });
    // The photo leaves the report only once the hazard is filed with it; a hazard left unfiled
    // leaves the photo where it was.
    setHazard({ waterBodyId: lake, reportId, files });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          data-attr="photo-tile-menu"
          aria-label="This photo’s lake and options"
          render={<button type="button" />}
          // A finger gets the whole tile: the corner mark is too small to press.
          className="absolute top-0 left-0 flex size-6 cursor-pointer items-start justify-start border-0 bg-transparent p-0 outline-none focus-visible:shadow-focus pointer-coarse:size-full in-data-phone:size-full"
        >
          {trigger}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-65" {...(container !== null ? { container } : {})}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>This photo is from</DropdownMenuLabel>
            {ordered.map((r, i) => {
              const end = reportEndMs(r);
              const start = sheetSkateStart(r.sheet);
              const on = r.id === reportId;
              return (
                <DropdownMenuItem
                  key={r.id}
                  data-attr="photo-tile-lake"
                  label={r.bodyName ?? 'Which lake?'}
                  disabled={r.sheet.waterBodyId === undefined && r.coord === undefined}
                  className={cn(on && 'bg-lift-05 text-fg')}
                  icon={
                    <span className="flex size-4 items-center justify-center bg-fg1 font-(family-name:--family-mono) text-[0.625rem] text-bg">
                      {i + 1}
                    </span>
                  }
                  onClick={() => (on ? undefined : moveTo(r.id))}
                >
                  <span className="flex items-center gap-(--space-3)">
                    <span className="min-w-0 truncate">{r.bodyName ?? 'Which lake?'}</span>
                    {end !== undefined ? (
                      <span className="ml-auto font-(family-name:--family-mono) text-mono-sm text-fg2">
                        {start !== undefined ? `${clock(start)}–` : ''}
                        {clock(end)}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-attr="photo-tile-place"
            disabled={reportId === null || lake === undefined}
            icon={<FontAwesomeIcon icon={faLocationCrosshairs} />}
            onClick={place}
          >
            Place it on the lake
          </DropdownMenuItem>
          {photo.placeOnMap && reportId !== null ? (
            <DropdownMenuItem
              data-attr="photo-tile-unplace"
              icon={<FontAwesomeIcon icon={faLocationDotSlash} />}
              onClick={takeOff}
            >
              Take it off the map
            </DropdownMenuItem>
          ) : null}
          {tooOld ? null : (
            <DropdownMenuItem
              data-attr="photo-tile-hazard"
              disabled={reportId === null || lake === undefined}
              icon={<FontAwesomeIcon icon={faTriangleExclamation} />}
              onClick={asHazard}
            >
              This is a hazard…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            data-attr="photo-tile-leave-out"
            className="text-fg2"
            icon={<FontAwesomeIcon icon={faTrashCan} />}
            onClick={leaveOut}
          >
            Leave it out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {hazard !== null ? (
        <StackedHazard
          waterBodyId={hazard.waterBodyId}
          reportId={hazard.reportId}
          container={container}
          seedPhotos={hazard.files}
          onFiled={leaveOut}
          onClose={() => setHazard(null)}
        />
      ) : null}
    </>
  );
}
