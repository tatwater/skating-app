import { emptySheet, NO_KNOWN_HAZARDS, type SheetReport, sheetReducer } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_HAZARD_DRAFT,
  type HazardDraft,
  useHazardDraftStore,
} from '@/stores/hazardDraftStore';
import { convexReact, fakes, resetFakes } from '../testMocks';
import type { ConsoleMode } from './ConsoleMode';
import type { SheetBody, SheetHazard } from './useSheetBody';

vi.mock('convex/react', () => convexReact);
vi.mock('@/components/HazardBundlePrompt', () => ({
  HazardBundlePrompt: () => <p>bundle prompt</p>,
}));
vi.mock('./sheetSlots', () => ({
  useSheetContainer: () => null,
  ReportHazardButton: ({ resume }: { resume?: boolean }) => (
    <button type="button">{resume ? 'Finish it' : 'Mark one here'}</button>
  ),
}));

const { HazardsPanel } = await import('./HazardsPanel');
const { ConsoleModeProvider, useConsoleMode } = await import('./ConsoleMode');

const NOW = Date.UTC(2026, 0, 10, 20);

function hazard(id: string, type: string, lat: number, createdByUserId?: string): SheetHazard {
  return {
    id,
    type: type as SheetHazard['type'],
    shape: { geometryKind: 'point', geometry: { type: 'Point', coordinates: [-72.15, lat] } },
    bbox: { minLat: lat, maxLat: lat, minLng: -72.15, maxLng: -72.15 },
    label: type,
    ...(createdByUserId !== undefined ? { createdByUserId } : {}),
  } as unknown as SheetHazard;
}

function bodyWith(hazards: SheetHazard[]): SheetBody {
  return {
    waterBodyId: 'wb1',
    name: 'Lake Morey',
    polygon: null,
    silhouette: null,
    frame: null,
    bays: [],
    landmarks: [],
    putIns: [{ id: 'put-1', coord: { lat: 43.9, lng: -72.15 }, name: 'Launch', kind: 'putIn' }],
    parking: [],
    hazards,
    recentCards: [],
    sunAt: () => null,
    timeZone: 'America/New_York',
  };
}

function renderPanel(
  body: SheetBody | null,
  opts: { editing?: boolean; instrument?: boolean } = {},
) {
  let latest: SheetReport | undefined;
  let mode: ConsoleMode | null = null;
  function ModeProbe() {
    mode = useConsoleMode().mode;
    return null;
  }
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => {
      const sheet = emptySheet(NOW, 'wb1');
      return {
        id: 'r1',
        idempotencyKey: 'k1',
        sheet: { ...sheet, scalars: { ...sheet.scalars, putInId: 'put-1' } },
        photos: [],
        keptPhotoIds: [],
        bundleCandidateIds: [],
        unbundledHazardIds: [],
      };
    });
    latest = report;
    return (
      <HazardsPanel
        report={report}
        body={body}
        dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing={opts.editing ?? false}
        timeZone="America/New_York"
      />
    );
  }
  render(
    <ConsoleModeProvider instrument={opts.instrument ?? true}>
      <Wrapper />
      <ModeProbe />
    </ConsoleModeProvider>,
  );
  return { verdicts: () => latest?.sheet.scalars.passedVerdicts ?? {}, mode: () => mode };
}

beforeEach(() => {
  resetFakes();
  fakes.queries.set('profiles:current', { _id: 'me' });
  useHazardDraftStore.setState({ draft: null, aside: {} });
});

const begun = (waterBodyId: string, over: Partial<HazardDraft> = {}): HazardDraft => ({
  ...EMPTY_HAZARD_DRAFT,
  draftId: 'd1',
  waterBodyId,
  hazardType: 'pressure_ridge',
  note: 'Runs from the point',
  ...over,
});

describe('a hazard begun and never posted', () => {
  const note = () => document.querySelector('[data-slot="unfinished-hazard"]')?.textContent;
  const square = () => document.querySelector('[data-state]')?.getAttribute('data-state');

  it('says it won’t go with the report, and the way back into it', () => {
    useHazardDraftStore.setState({ draft: begun('wb1') });
    renderPanel(bodyWith([]));
    expect(note()).toMatch(/^Pressure ridge: you started this one .* won’t go up with this report/);
    expect(screen.getByRole('button', { name: 'Finish it' })).toBeInTheDocument();
    expect(square()).toBe('needed');
    // Folded, the line says it still.
    const line = screen.getByRole('button', { name: /^Hazards/ });
    if (line.getAttribute('aria-expanded') === 'true') fireEvent.click(line);
    const folded = line.querySelector('[data-slot="sheet-section-value"]');
    expect(folded).toHaveTextContent('One not posted yet');
  });

  it('finds one set aside for this lake while another’s is open', () => {
    useHazardDraftStore.setState({
      draft: begun('elsewhere', { draftId: 'd2' }),
      aside: {
        wb1: { draft: begun('wb1', { hazardType: null }), restored: false, photoFiles: [] },
      },
    });
    renderPanel(bodyWith([]));
    expect(note()).toMatch(/^A hazard: you started/);
  });

  it.each([
    ['another lake’s', begun('elsewhere')],
    ['one with nothing in it but its kind', begun('wb1', { note: '' })],
  ])('says nothing about %s', (_, draft) => {
    useHazardDraftStore.setState({ draft });
    renderPanel(bodyWith([]));
    expect(note()).toBeUndefined();
    expect(square()).toBe('empty');
    expect(screen.getByRole('button', { name: 'Mark one here' })).toBeInTheDocument();
  });

  it('keeps the button it was opened from as the draft appears behind it', () => {
    renderPanel(bodyWith([]));
    const button = screen.getByRole('button', { name: 'Mark one here' });
    act(() => useHazardDraftStore.setState({ draft: begun('wb1') }));
    expect(screen.getByRole('button', { name: 'Finish it' })).toBe(button);
  });
});

describe('HazardsPanel', () => {
  it('says what an empty list means and does not mean — never an all-clear (D3)', () => {
    renderPanel(bodyWith([]));
    expect(screen.getByText(NO_KNOWN_HAZARDS)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/all clear|no open hazards/i);
  });

  it('asks about others’ hazards nearest the put-in first, never the author’s own', () => {
    renderPanel(
      bodyWith([
        hazard('far', 'thin_ice', 43.99),
        hazard('mine', 'open_water', 43.9, 'me'),
        hazard('near', 'pressure_ridge', 43.901),
      ]),
    );
    expect(screen.getByText('Did you see any of these?')).toBeInTheDocument();
    const rows = [...document.querySelectorAll('p.font-semibold')].map((p) => p.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/ridge/i);
    expect(rows[1]).toMatch(/thin/i);
    // The bundle prompt waits for an end time; the hand-off to mark one doesn't.
    expect(screen.queryByText('bundle prompt')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark one here' })).toBeInTheDocument();
  });

  it('files the answer the skater gives, and only that', () => {
    const p = renderPanel(bodyWith([hazard('h1', 'thin_ice', 43.901)]));
    expect(p.verdicts()).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'Healing, not safe' }));
    expect(p.verdicts()).toEqual({ h1: 'healing_unsafe' });
  });

  it('names a crossing marker’s “still there” as a crossing', () => {
    renderPanel(bodyWith([hazard('x1', 'ridge_crossing', 43.901)]));
    expect(screen.getByRole('button', { name: 'Crossed here' })).toBeInTheDocument();
  });

  it('waits for the viewer before offering anything, and an edit drops the hand-offs', () => {
    fakes.queries.set('profiles:current', undefined);
    renderPanel(bodyWith([hazard('h1', 'thin_ice', 43.901)]), { editing: true });
    expect(screen.queryByText('Did you see any of these?')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark one here' })).toBeNull();
  });

  // The map beside the sheet says which is which on a laptop; a phone has the words and the map.
  it('on a phone, says where each one is, never how it is, and opens the lake on it', () => {
    const p = renderPanel(
      {
        ...bodyWith([hazard('h1', 'pressure_ridge', 43.901)]),
        landmarks: [
          {
            _id: 'lm',
            name: 'Shakoma Beach',
            kind: 'beach',
            point: { lat: 43.901, lng: -72.15 },
            aliases: [],
            prominence: 1,
          },
        ],
      },
      { instrument: false },
    );
    expect(document.querySelector('p.font-semibold')?.textContent).toBe(
      'Pressure ridge · near Shakoma Beach',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'See on map: Pressure ridge, near Shakoma Beach' }),
    );
    expect(p.mode()).toEqual({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' });
  });

  it('on a laptop, the map beside it is the answer: no words, no button', () => {
    renderPanel({
      ...bodyWith([hazard('h1', 'pressure_ridge', 43.901)]),
      landmarks: [
        {
          _id: 'lm',
          name: 'Shakoma Beach',
          kind: 'beach',
          point: { lat: 43.901, lng: -72.15 },
          aliases: [],
          prominence: 1,
        },
      ],
    });
    expect(document.querySelector('p.font-semibold')?.textContent).toBe('Pressure ridge');
    expect(screen.queryByRole('button', { name: /See on map/ })).toBeNull();
  });
});
