import { openPostSheet, type PostSheet, type SheetReport, sheetReducer } from '@skating/core';
import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetSheetStoreForTests, setSheet } from '@/lib/sheetStore';
import { convexReact, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
const asked = vi.hoisted(() => ({ of: null as SheetReport | null }));
vi.mock('./HazardsPanel', () => ({
  HazardsPanel: ({ report }: { report: SheetReport }) => {
    asked.of = report;
    return null;
  },
}));

const { ConsoleModeProvider } = await import('./ConsoleMode');
const { ReportPanels } = await import('./ReportPanels');

const NOW = Date.UTC(2027, 0, 16, 18);

beforeEach(() => {
  resetFakes();
  resetSheetStoreForTests();
});

it('a start given before they said they only looked doesn’t narrow the hazards they’re offered', () => {
  const begun = openPostSheet('body', { waterBodyId: 'b1' }, NOW, () => 'r1');
  const report = begun.reports[0] as SheetReport;
  const given = {
    ...report,
    sheet: sheetReducer(report.sheet, {
      type: 'setScalar',
      key: 'skateStartTime',
      value: NOW - 3_600_000,
    }),
  };
  const looked = {
    ...given,
    sheet: sheetReducer(given.sheet, {
      type: 'select',
      field: 'observedFrom',
      key: 'shore',
      value: 'shore',
    }),
  };
  const panels = (r: SheetReport) => {
    const post: PostSheet = { ...begun, reports: [r] };
    setSheet(post);
    return (
      <ConsoleModeProvider>
        <ReportPanels
          report={r}
          body={null}
          gaps={new Set()}
          editing={false}
          accident={{ spot: null, needsWho: false, canPin: false } as never}
        />
      </ConsoleModeProvider>
    );
  };
  const { rerender } = render(panels(given));
  // As it is, and the same object, while there's nothing to leave out.
  expect(asked.of).toBe(given);
  rerender(panels(looked));
  expect(asked.of?.sheet.scalars.skateStartTime).toBeUndefined();
  // Kept on the sheet, for *On the ice* to bring back.
  expect(looked.sheet.scalars.skateStartTime).toBe(NOW - 3_600_000);
});
