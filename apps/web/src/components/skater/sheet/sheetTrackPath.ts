import { api } from '@skating/convex/api';
import type { SheetReport } from '@skating/core';
import { useQuery } from 'convex/react';
import { useMemo } from 'react';
import { useSheetTracks } from '@/lib/sheetTracks';

/** The line of the track a Report has, as `[lng, lat]` points, or nothing while there's none to draw. */
export function useSheetTrackPath(report: SheetReport): number[][] | undefined {
  const mine = useQuery(api.gpsActivities.listMine, report.activityId !== undefined ? {} : 'skip');
  const timedTracks = useSheetTracks();
  return useMemo(() => {
    const path = mine?.find((a) => a.activityId === report.activityId)?.path;
    if (path?.type === 'LineString') return path.coordinates as number[][];
    // `listMine` is the newest twenty, and the watch card offers older skates than that: one it
    // doesn't name still draws from the timed points this tab holds for it (an import, a watch skate).
    const points = report.activityId !== undefined ? timedTracks[report.activityId] : undefined;
    return points !== undefined && points.length >= 2
      ? points.map((p) => [p.lng, p.lat])
      : undefined;
  }, [mine, timedTracks, report.activityId]);
}
