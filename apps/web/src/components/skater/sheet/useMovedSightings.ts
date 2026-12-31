import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useQuery } from 'convex/react';
import { useMemo } from 'react';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';

/** The sightings of the report being edited, by key, whose hazard has been moved on the map since. */
export function useMovedSightings(): ReadonlySet<string | null> {
  const mode = useSheet()?.mode;
  const report = useQuery(
    api.reports.get,
    useSignedInArgs(mode?.kind === 'edit' ? { reportId: mode.reportId as Id<'reports'> } : 'skip'),
  );
  const moved = report?.movedSightings;
  return useMemo(() => new Set(moved), [moved]);
}
