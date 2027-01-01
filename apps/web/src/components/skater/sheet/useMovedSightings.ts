import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useQuery } from 'convex/react';
import { useMemo } from 'react';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';

function useEditedReport() {
  const mode = useSheet()?.mode;
  return useQuery(
    api.reports.get,
    useSignedInArgs(mode?.kind === 'edit' ? { reportId: mode.reportId as Id<'reports'> } : 'skip'),
  );
}

/** The sightings of the report being edited, by key, whose hazard has been moved on the map since. */
export function useMovedSightings(): ReadonlySet<string | null> {
  const moved = useEditedReport()?.movedSightings;
  return useMemo(() => new Set(moved), [moved]);
}

/** The ones of those whose hazard was then taken off the map, and the drawn ones that were (`drawnHazardOf`). */
export function useTakenBackSightings(): ReadonlySet<string | null> {
  const gone = useEditedReport()?.movedThenTakenBack;
  return useMemo(() => new Set(gone), [gone]);
}
