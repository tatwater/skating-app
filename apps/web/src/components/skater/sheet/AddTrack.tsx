import type { SheetReport } from '@skating/core';
import { Fragment } from 'react';
import { useFeatureFlag } from '@/lib/featureFlags';
import { useSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { RemoveTrack } from './RemoveTrack';
import { useSheetSlots } from './sheetSlots';

/** On the instrument: at the map key's end, over it. Where both don't fit, one goes above the other. */
export const INSTRUMENT_ADD_TRACK =
  'absolute right-0 bottom-0 z-[calc(var(--z-map-control)+1)] flex min-h-7.5 flex-wrap items-end justify-end gap-(--space-2) pr-(--space-1_5)';
/** On the box they share with the map: the map's credits stand clear of them, a key along the foot or none. */
export const INSTRUMENT_TRACK_ROOM =
  'has-[>[data-slot=add-track]:not(:empty)]:[&_.maplibregl-ctrl-bottom-right]:[--map-foot-room:1.875rem]';

/**
 * *Add your GPS track* once a Report has its lake (board 5.1, the map key's end; board 9.8's strip on
 * a phone), and beside it the skates a connected watch sent: what the *Which lake?* card offers
 * before a lake, so a track can be added at every point of a create — a second Report, after a failed
 * send, after a reload. Once the Report has a file's track it's *Remove track* that is offered here (a
 * watch's skate is the skate itself, and stays). Nothing on an edit (an edit's activity is the published
 * one's). The file is behind the card's own `gpx-import` flag; the watch decides for itself
 * who sees it. A track that disagrees with the author's lake or day gets a Report of its own
 * (`reportForTrack`).
 */
export function AddTrack({
  report,
  timeZone,
  className,
}: {
  report: SheetReport;
  timeZone: string;
  className?: string;
}) {
  const enabled = useFeatureFlag('gpx-import', false);
  const { gpxImport, watchSkates } = useSheetSlots();
  const editing = useSheet()?.mode.kind === 'edit';
  if (editing) return null;
  if (report.activityId !== undefined) {
    return report.fileTrack === undefined ? null : (
      <div data-slot="add-track" className={className}>
        <RemoveTrack key={report.id} report={report} />
      </div>
    );
  }
  return (
    <div data-slot="add-track" className={cn('empty:hidden', className)}>
      {enabled
        ? gpxImport?.({ reportId: report.id, variant: 'link', timeZone, onImported: () => {} })
        : null}
      {/* Keyed: a list left open is its own Report's. */}
      <Fragment key={report.id}>
        {watchSkates?.({ reportId: report.id, variant: 'link', timeZone })}
      </Fragment>
    </div>
  );
}
