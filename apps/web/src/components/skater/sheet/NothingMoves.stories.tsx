import {
  emptySheet,
  type ReportSheetState,
  type SheetReport,
  sectorFrame,
  sheetReducer,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from 'react';
import { expect, waitFor, within } from 'storybook/test';
import { must, phoneScreen, realPair } from '@/components/kit/storyKit';
import { AccessPanel } from './AccessPanel';
import { ConsoleModeProvider } from './ConsoleMode';
import { HazardsPanel } from './HazardsPanel';
import { SHEET_COLUMN } from './sheetFrame';
import { useHoldStill } from './useHoldStill';
import { forgetOfferedHazards } from './useOfferedHazards';
import type { SheetBody } from './useSheetBody';

/**
 * *Hazards* over *Access*, as the sheet has them: one press on a row answers for somebody else's hazard, so
 * nothing chosen under it may move the rows, or the finger's next press. Twelve hazards, more than are asked
 * about at once, and launches at both ends of the lake.
 */
const NOW = Date.UTC(2026, 11, 30, 20);
const KINDS = ['pressure_ridge', 'thin_ice', 'open_water', 'overflow', 'ridge_crossing', 'crack'];
const at = (i: number, of: number) => ({ lat: 43.5 + (0.18 * i) / of, lng: -71.38 });
const pin = (kind: 'putIn' | 'parking') => (_: unknown, i: number) => ({
  id: `${kind}-${i}`,
  coord: at(i, 24),
  name: `${kind === 'putIn' ? 'Launch' : 'Lot'} ${i}`,
  kind,
});
const BODY = {
  waterBodyId: 'big',
  name: 'Big Lake',
  bays: [],
  landmarks: [0, 1, 2, 3].map((i) => ({
    _id: `l${i}`,
    name: `${['Doe', 'Fox', 'Elm', 'Oak'][i]} Point`,
    kind: 'point',
    point: { lat: 43.5 + i / 20, lng: -71.38 },
    aliases: [],
    prominence: 1,
  })),
  putIns: Array.from({ length: 24 }, pin('putIn')),
  parking: Array.from({ length: 24 }, pin('parking')),
  hazards: Array.from({ length: 12 }, (_, i) => {
    const { lat, lng } = at(i, 12);
    return {
      id: `h${i}`,
      type: KINDS[i % KINDS.length],
      createdByUserId: 'somebody',
      shape: {
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [lng, lat] },
      },
      bbox: { minLat: lat, maxLat: lat, minLng: lng, maxLng: lng },
      label: 'A hazard',
      seen: {
        type: KINDS[i % KINDS.length],
        firstReportedAt: NOW,
        createdAt: NOW,
        lastConfirmedAt: NOW,
        // Rows of different heights.
        confirmCount: i % 3,
      },
    };
  }),
  frame: sectorFrame(
    {
      type: 'Polygon',
      coordinates: [
        [
          [-71.42, 43.49],
          [-71.34, 43.49],
          [-71.34, 43.69],
          [-71.42, 43.69],
          [-71.42, 43.49],
        ],
      ],
    },
    undefined,
  ),
} as unknown as SheetBody;

const ANSWERS: Record<string, unknown> = {
  'profiles:current': { _id: 'me' },
  'hazardAnswers:mine': [{ hazardId: 'h3', verdict: 'still_there', at: NOW }],
};
const CLIENT = {
  setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
  clearAuth: () => {},
  watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => () => {},
    journal: () => undefined,
    localQueryResult: () => ANSWERS[getFunctionName(query)],
  }),
} as unknown as ConvexReactClient;
const signedIn = () => ({
  isLoading: false,
  isAuthenticated: true,
  fetchAccessToken: async () => 'token',
});

let latest: ReportSheetState | null = null;

function Sections({
  report,
  setReport,
}: {
  report: SheetReport;
  setReport: Dispatch<SetStateAction<SheetReport>>;
}) {
  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);
  const props = {
    report,
    body: BODY,
    dispatch: (action: Parameters<typeof sheetReducer>[1]) =>
      setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
    setReport: (update: (r: SheetReport) => SheetReport) => setReport(update),
    gaps: new Set<never>(),
    editing: false,
    timeZone: 'America/New_York',
  };
  return (
    <div ref={sections} className="flex shrink-0 flex-col px-(--space-4)">
      <HazardsPanel {...props} />
      <AccessPanel {...props} />
    </div>
  );
}

function Sheet({ phone }: { phone: boolean }) {
  const [report, setReport] = useState<SheetReport>(() => {
    const sheet = emptySheet(NOW, 'big');
    return {
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: { ...sheet, collapsed: { ...sheet.collapsed, hazards: false, access: false } },
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    };
  });
  latest = report.sheet;
  useEffect(() => forgetOfferedHazards, []);
  return (
    <ConvexProviderWithAuth client={CLIENT} useAuth={signedIn}>
      <ConsoleModeProvider instrument={!phone}>
        <div {...(phone ? { 'data-phone': '' } : {})} className="flex h-svh bg-bg">
          <div
            data-slot="sheet-column"
            className={phone ? SHEET_COLUMN : 'relative w-[29.25rem] overflow-y-auto'}
          >
            <Sections report={report} setReport={setReport} />
          </div>
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  );
}

const meta = {
  title: 'Skater/Nothing moves under a finger',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;

const column = () => must(document.querySelector<HTMLElement>('[data-slot="sheet-column"]'));
const drawn = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
const rows = () =>
  [...document.querySelectorAll('[data-slot="offered-hazards"] fieldset')].map(
    (row) => row.textContent,
  );
const answers = () => latest?.scalars.passedVerdicts;
const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
/** Puts it a third of the way down, which is where a thumb has it. */
async function thumbOn(el: Element) {
  column().scrollTop += el.getBoundingClientRect().top - window.innerHeight / 3;
  await drawn();
}

/** Every press here is two in the same place, the second as quick as somebody who thinks the first was missed. */
async function chooseALaunch(canvas: HTMLElement, by: 'mouse' | 'finger') {
  const c = within(canvas);
  const twice = (el: Element) => realPair()(middle(el), { by, apart: 120 });
  await waitFor(() => expect(rows()).toHaveLength(8));
  const before = rows();

  const ask = c.getByRole('button', { name: /^Choose (a launch|on the lake)$/ });
  await thumbOn(ask);
  await twice(ask);
  const done = await c.findByRole('button', { name: 'Done' });
  await expect(answers()).toEqual({});

  const more = c.getByRole('button', { name: /^More launches/ });
  await thumbOn(more);
  await twice(more);
  await expect(latest?.scalars.putInId).toBeUndefined();
  const field = c.getByRole('searchbox');
  // A finger's second press on the blank beside a chip takes the focus, as one anywhere does.
  if (by === 'mouse') await expect(field).toHaveFocus();
  // In sight, with what it finds under it, clear of a phone's keyboard.
  const { top, bottom } = field.getBoundingClientRect();
  await expect(top).toBeGreaterThanOrEqual(0);
  await expect(bottom).toBeLessThan(window.innerHeight * (by === 'finger' ? 0.4 : 1));

  // The other end of the lake from the hazards that are asked about.
  const launch = c.getByRole('button', { name: 'Launch 17' });
  await thumbOn(launch);
  const was = launch.getBoundingClientRect();
  const stayed = async (el: Element, box: DOMRect) => {
    await drawn();
    const is = el.getBoundingClientRect();
    await expect(Math.abs(is.top - box.top)).toBeLessThan(1);
    await expect(is.left).toBe(box.left);
    await expect(rows()).toEqual(before);
    await expect(answers()).toEqual({});
  };
  launch.click();
  await stayed(launch, was);
  await expect(latest?.scalars.putInId).toBe('putIn-17');
  // Chosen and pressed twice more, it's taken back and chosen again: never a hazard's answer.
  await twice(launch);
  await stayed(launch, was);
  await expect(latest?.scalars.putInId).toBe('putIn-17');
  // The lots that are likely now come in after the ones that were there.
  const lots = () => c.getAllByRole('button', { name: /^Lot \d+$/ }).map((b) => b.textContent);
  await expect(lots().slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5].map((i) => `Lot ${i}`));
  await expect(lots()).toContain('Lot 17');

  await thumbOn(done);
  await twice(done);
  await drawn();
  await expect(answers()).toEqual({});
  await expect(rows()).toEqual(before);
}

export const ALaunchOnAPhone: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await chooseALaunch(canvasElement, 'finger');
  },
};

export const ALaunchAtADesk: StoryObj = {
  render: () => <Sheet phone={false} />,
  play: ({ canvasElement }) => chooseALaunch(canvasElement, 'mouse'),
};

/** An answer says it's given, moves nothing it was pressed among, and goes with a second press. */
export const AnswerAndTakeItBack: StoryObj = {
  tags: ['dev'],
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(rows()).toHaveLength(8));
    // One they've answered about before, whose line about it is over the answers.
    const row = must(
      [...canvasElement.querySelectorAll('fieldset')].find((f) =>
        f.textContent?.includes('You answered'),
      ),
    );
    const chip = within(row).getByRole('button', { name: 'Fully healed' });
    await thumbOn(chip);
    const was = chip.getBoundingClientRect().top;
    chip.click();
    await drawn();
    await expect(answers()).toEqual({ h3: 'fully_healed' });
    await expect(chip.getBoundingClientRect().top).toBe(was);
    await expect(
      c.getByText('Goes in with your report. Press it again to take it back.'),
    ).toBeVisible();
    chip.click();
    await drawn();
    await expect(answers()).toEqual({});
    await expect(chip.getBoundingClientRect().top).toBe(was);
    chip.click();
  },
};
