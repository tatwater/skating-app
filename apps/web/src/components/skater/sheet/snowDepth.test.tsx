import {
  describeSnow,
  emptySheet,
  type SheetReport,
  sheetReducer,
  type Units,
} from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { UnitsProvider } from '@/lib/units';
import { Snow } from './ReportPanels';

/** The snow section over the real reducer, with snow on the ice. */
function renderSnow(units: Units) {
  let latest: SheetReport | undefined;
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: sheetReducer(emptySheet(Date.UTC(2026, 0, 10, 20), 'wb1'), {
        type: 'select',
        field: 'snowCoverage',
        key: 'everywhere',
        value: 'everywhere',
      }),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    }));
    latest = report;
    return (
      <Snow
        report={report}
        body={null}
        dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing={false}
        timeZone="America/New_York"
      />
    );
  }
  render(
    <UnitsProvider units={units}>
      <Wrapper />
    </UnitsProvider>,
  );
  return () => latest?.sheet.scalars.snowDepthCm;
}

const chips = () =>
  screen
    .getAllByRole('button')
    .map((b) => b.textContent ?? '')
    .filter((text) => text.startsWith('~'));

it('offers round depths in either units, and a pick reads round to everybody', () => {
  const depth = renderSnow('metric');
  expect(chips()).toEqual(['~3 cm', '~5 cm', '~10 cm', '~15 cm', '~20 cm', '~30 cm']);
  fireEvent.click(screen.getByRole('button', { name: '~30 cm' }));
  const picked = { depthCm: depth() as number };
  expect(describeSnow(picked, 'metric')).toBe('~30 cm');
  expect(describeSnow(picked, 'us')).toBe('~12″');
});

it('offers the same depths in inches', () => {
  renderSnow('us');
  expect(chips()).toEqual(['~1"', '~2"', '~4"', '~6"', '~8"', '~12"']);
});
