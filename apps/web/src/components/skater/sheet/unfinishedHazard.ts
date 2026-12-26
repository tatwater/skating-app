import { hazardTypeLabel } from '@skating/core';
import { useCallback, useMemo } from 'react';
import { type HazardDraft, useHazardDraftStore } from '@/stores/hazardDraftStore';
import { hasWork } from '../actions/hazardFlowModel';

/**
 * **A hazard somebody began on a lake and never posted.** Its form closes over the report with
 * everything kept, which from the report looked the same as having filed it; it isn't on the map, and
 * it doesn't go with the report. So the report says so (`HazardsPanel`), and asks at *Post*.
 *
 * On the lake, wherever it was begun: the form opens on the same one from the lake's page.
 */
export interface UnfinishedHazard {
  /** This one, so an answer about it isn't taken for the next one's. */
  key: string;
  /** "Pressure ridge", or a word for one whose kind wasn't picked. */
  label: string;
}

export function unfinishedHazard(draft: HazardDraft | null | undefined): UnfinishedHazard | null {
  if (!draft || !hasWork(draft)) return null;
  return {
    key: draft.draftId ?? `on:${draft.waterBodyId}`,
    label: draft.hazardType === null ? 'A hazard' : hazardTypeLabel(draft.hazardType),
  };
}

/** Looks a lake's unfinished hazard up: the form's open draft, or the one set aside for the lake. */
export function useUnfinishedHazards(): (
  waterBodyId: string | undefined,
) => UnfinishedHazard | null {
  const draft = useHazardDraftStore((s) => s.draft);
  const aside = useHazardDraftStore((s) => s.aside);
  return useCallback(
    (waterBodyId) =>
      waterBodyId === undefined
        ? null
        : unfinishedHazard(draft?.waterBodyId === waterBodyId ? draft : aside[waterBodyId]?.draft),
    [draft, aside],
  );
}

export function useUnfinishedHazard(waterBodyId: string | undefined): UnfinishedHazard | null {
  const find = useUnfinishedHazards();
  return useMemo(() => find(waterBodyId), [find, waterBodyId]);
}
