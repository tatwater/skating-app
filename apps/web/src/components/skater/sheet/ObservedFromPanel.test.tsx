import {
  emptySheet,
  type SheetAction,
  type SheetReport,
  SIGHTING_FROM_ICE_MESSAGE,
  SIGHTING_NEEDS_VANTAGE_WORDS,
  SIGHTING_PIN_HINT,
  selectedValues,
  sheetReducer,
  toReportInput,
  validateReportInput,
} from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ConsoleModeProvider } from './ConsoleMode';
import { ObservedFromPanel } from './ReportPanels';

const NOW = Date.UTC(2026, 0, 10, 20);

/** Drive the real reducer, so the panel is asserted against the rules and not against a spy. */
function renderPanel(pre: SheetAction[] = []) {
  let latest: SheetReport | undefined;
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: pre.reduce(sheetReducer, emptySheet(NOW, 'wb1')),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    }));
    latest = report;
    return (
      <ObservedFromPanel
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
    <ConsoleModeProvider>
      <Wrapper />
    </ConsoleModeProvider>,
  );
  return () => latest as SheetReport;
}

const post = (report: SheetReport) =>
  validateReportInput(
    { ...toReportInput(report.sheet), skateEndTime: NOW - 3_600_000, skateQuality: 'good' },
    { now: NOW },
  );

const onTheIce: SheetAction = {
  type: 'select',
  field: 'observedFrom',
  key: 'on_ice',
  value: 'on_ice',
};

describe('How did you see it?', () => {
  it('is unanswered until someone answers it, posts that way, and can be unanswered again', () => {
    const get = renderPanel();
    const onIce = screen.getByRole('button', { name: 'On the ice' });
    expect(onIce).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('What did you see but not skate?')).not.toBeInTheDocument();
    const unanswered = post(get());
    expect(unanswered.ok && unanswered.normalized).not.toHaveProperty('observedFrom');

    fireEvent.click(onIce);
    expect(onIce).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('What did you see but not skate?')).toBeInTheDocument();
    const answered = post(get());
    expect(answered.ok && answered.normalized.observedFrom).toBe('on_ice');

    fireEvent.click(onIce);
    const again = post(get());
    expect(again.ok && again.normalized).not.toHaveProperty('observedFrom');
  });
});

it('how it was seen taken back leaves what was seen in view, and says what’s wanted', () => {
  const get = renderPanel([
    { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
    { type: 'select', field: 'sightings', key: 'open', value: { type: 'open' } },
  ]);
  expect(screen.queryByText(SIGHTING_NEEDS_VANTAGE_WORDS)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(screen.getByRole('button', { name: /Still open/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByText(SIGHTING_NEEDS_VANTAGE_WORDS)).toBeInTheDocument();
  // *Post* leads to the answer that's missing.
  expect(document.querySelector('[data-to-fix] button')).toHaveTextContent('On the ice');
  expect(post(get()).ok).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(document.querySelector('[data-to-fix]')).toBeNull();
  expect(post(get()).ok).toBe(true);
});

describe('What did you see? — located sightings (D210)', () => {
  it('from the ice: asks for the part not skated, opens the where at once, and posts once it has one', () => {
    const get = renderPanel([onTheIce]);
    expect(screen.getByText('What did you see but not skate?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Still open/ }));
    // The one chip tap that opens the where question: from the ice a sighting needs a place.
    expect(screen.getByText('Where was it still open?')).toBeInTheDocument();
    expect(screen.getByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).toBeInTheDocument();
    expect(post(get()).ok).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'South end' }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([
      { type: 'open', where: { sector: 'S' } },
    ]);
    expect(screen.queryByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).not.toBeInTheDocument();
    const result = post(get());
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.normalized.sightings).toEqual([{ type: 'open', where: { sector: 'S' } }]);
  });

  it('the last sighting gone closes the where, so a later one from shore is not asked', () => {
    renderPanel([onTheIce]);
    fireEvent.click(screen.getByRole('button', { name: /Still open/ }));
    expect(screen.getByText('Where was it still open?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Still open/ }));
    fireEvent.click(screen.getByRole('button', { name: /From shore/ }));
    fireEvent.click(screen.getByRole('button', { name: /Frozen over/ }));
    expect(screen.queryByText('Where was it frozen over?')).not.toBeInTheDocument();
  });

  it('a second place for the same sighting, and the pin it makes said aloud (Greptile P1/P2 on #82)', () => {
    const get = renderPanel([onTheIce]);
    fireEvent.click(screen.getByRole('button', { name: /Still open/ }));
    fireEvent.click(screen.getByRole('button', { name: 'South end' }));
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Another place' }));
    expect(screen.getByRole('tab', { name: /Still open \(2\)/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { sector: 'N' } },
    ]);
    // Deselecting the chip takes every place it was said of.
    fireEvent.click(screen.getByRole('button', { name: /Still open/ }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([]);
  });

  it('from shore: any sighting, no where asked for', () => {
    const get = renderPanel([
      { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
    ]);
    expect(screen.getByText('What did you see?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Frozen over/ }));
    expect(screen.queryByText('Where was it frozen over?')).not.toBeInTheDocument();
    expect(post(get()).ok).toBe(true);
  });
});
