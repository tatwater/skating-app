import type { LocatedFieldKey, SheetReport, Where } from '@skating/core';
import { useRouter } from 'expo-router';
import { getSheet } from '../../lib/sheetStore';
import { askForWater, type WhereAsk } from '../../lib/whereDraw';
import type { SheetBody } from './useSheetBody';

/** Hand a chip's where question to the real map, which hands the place back to `keep` and returns to the sheet. */
export function useWhereMap(report: SheetReport, body: SheetBody | null) {
  const router = useRouter();
  const { waterBodyId } = report.sheet;
  return ({
    field,
    key,
    ...ask
  }: Pick<WhereAsk, 'question' | 'where' | 'type' | 'letGo' | 'keep'> & {
    field: LocatedFieldKey | 'thickness';
    key: string;
  }) => {
    askForWater({
      ...ask,
      reportId: report.id,
      lake: body,
      now: () => placeNow(report.id, field, key),
      ...(waterBodyId !== undefined ? { waterBodyId } : {}),
    });
    router.navigate(
      waterBodyId !== undefined ? { pathname: '/water/[id]', params: { id: waterBodyId } } : '/',
    );
  };
}

/** What the sheet says of that chip's place at this moment. */
function placeNow(
  reportId: string,
  field: LocatedFieldKey | 'thickness',
  key: string,
): Where | undefined {
  const sheet = getSheet()?.reports.find((r) => r.id === reportId)?.sheet;
  return sheet?.fields[field].chips.find((c) => c.key === key)?.value.where;
}
