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
 * Under the chosen lake's name: where it is (`lakePlace`), so the wrong one of two lakes by one
 * name is seen here and not on the report; and, for a lake that came with a track, why it stays. Found by
 * a bay, it says the bay first: the name over it is the lake's, which isn't what they picked (D713). `onBay` is the
 * bay a picture beside it is drawn on, which may be the one whose page they came from: an outline can't say which.
 */
export function LakePlaceLine({
  report,
  body,
  onBay,
  className,
}: {
  report: SheetReport;
  body: SheetBody | null;
  onBay?: string | undefined;
  className?: string;
}) {
  const bay =
    onBay ??
    (body?.bayId === undefined ? undefined : body.bays.find((b) => b.id === body.bayId)?.name);
  const place = [bay, body?.place === undefined ? '' : lakePlaceLine(body.place)]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ');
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
