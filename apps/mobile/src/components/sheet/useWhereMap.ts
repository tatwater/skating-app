import type { HazardType, SheetReport, Where } from '@skating/core';
import { useRouter } from 'expo-router';
import { askForWater } from '../../lib/whereDraw';
import type { SheetBody } from './useSheetBody';

/** Hand a where question to the real map, which hands the place back to `keep` and returns to the sheet. */
export function useWhereMap(report: SheetReport, body: SheetBody | null) {
  const router = useRouter();
  const { waterBodyId } = report.sheet;
  return (ask: {
    question: string;
    where: Where | undefined;
    type?: HazardType;
    keep: (where: Where) => void;
  }) => {
    askForWater({
      ...ask,
      reportId: report.id,
      lake: body,
      ...(waterBodyId !== undefined ? { waterBodyId } : {}),
    });
    router.navigate(
      waterBodyId !== undefined ? { pathname: '/water/[id]', params: { id: waterBodyId } } : '/',
    );
  };
}
