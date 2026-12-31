import { openPostSheet, type SheetReport, sheetReducer } from '@skating/core';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetSheetStoreForTests, setSheet, useSheet } from '@/lib/sheetStore';
import { convexReact, resetFakes } from '../testMocks';
import type { SheetBody } from './useSheetBody';

vi.mock('convex/react', () => convexReact);

const { ConsoleModeProvider } = await import('./ConsoleMode');
const { ReportPanels } = await import('./ReportPanels');

/** Ten at night where the reader is, whatever zone this runs in. */
const TEN_AT_NIGHT = new Date(2027, 0, 16, 22).getTime();
const HOUR = 3_600_000;

const BODY = {
  waterBodyId: 'mascoma',
  name: 'Mascoma Lake',
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [
    {
      skateEndTime: TEN_AT_NIGHT - 4 * HOUR,
      iceTypes: ['black_ice'],
      surfaceTags: ['glass'],
      author: { username: 'ann' },
    },
  ],
  sunAt: () => null,
  timeZone: 'America/New_York',
} as unknown as SheetBody;

function Panels() {
  const report = useSheet()?.reports[0];
  return report === undefined ? null : (
    <ConsoleModeProvider>
      <ReportPanels
        report={report}
        body={BODY}
        gaps={new Set()}
        editing={false}
        accident={{ spot: null, needsWho: false, canPin: false } as never}
      />
    </ConsoleModeProvider>
  );
}

beforeEach(() => {
  resetFakes();
  resetSheetStoreForTests();
  vi.useFakeTimers({ now: TEN_AT_NIGHT });
});
afterEach(() => vi.useRealTimers());

it('a sheet left open past midnight stops calling last evening’s ice today’s', () => {
  const post = openPostSheet(
    'body',
    { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
    TEN_AT_NIGHT,
    () => 'id',
  );
  const report = post.reports[0] as SheetReport;
  setSheet({
    ...post,
    reports: [
      {
        ...report,
        sheet: sheetReducer(report.sheet, {
          type: 'setCollapsed',
          section: 'iceAndSurface',
          collapsed: false,
        }),
      },
    ],
  });
  render(<Panels />);
  expect(screen.getByText('Someone said glass earlier today — same?')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(3 * HOUR));
  expect(screen.queryByText(/earlier today/)).not.toBeInTheDocument();
  expect(screen.getByText('Someone said glass yesterday evening — same?')).toBeInTheDocument();
  expect(screen.getByText('Someone said black ice yesterday evening — same?')).toBeInTheDocument();
});
