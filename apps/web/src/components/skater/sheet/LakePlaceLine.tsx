import { lakePlaceLine, type SheetReport } from '@skating/core';
import { cn } from '@/lib/utils';
import { lakeIsTracks } from './sheetModel';
import type { SheetBody } from './useSheetBody';

/** Why there's no way to change the lake. */
export const LAKE_IS_TRACKS = 'Your GPS track is on this lake, so it can’t be changed.';
/** The same for a file's track, which can be taken off (`RemoveTrack`). */
export const LAKE_IS_FILE_TRACKS =
  'Your GPS track is on this lake. To change the lake, remove the track.';

/**
 * Under the chosen lake's name: the towns and the state it's in, so the wrong one of two lakes by one
 * name is seen here and not on the report; and, for a lake that came with a track, why it stays.
 */
export function LakePlaceLine({
  report,
  body,
  className,
}: {
  report: SheetReport;
  body: SheetBody | null;
  className?: string;
}) {
  const place = body?.place === undefined ? '' : lakePlaceLine(body.place);
  return (
    <div
      data-slot="lake-place"
      className={cn('flex flex-col gap-(--space-1) text-assist leading-tight text-fg2', className)}
    >
      {place !== '' ? <span>{place}</span> : null}
      {lakeIsTracks(report) ? (
        <span className="text-fg3">
          {report.fileTrack === undefined ? LAKE_IS_TRACKS : LAKE_IS_FILE_TRACKS}
        </span>
      ) : null}
    </div>
  );
}
