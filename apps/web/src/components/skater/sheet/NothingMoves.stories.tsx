import {
  destinationPoint,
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
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { must, phoneScreen, realFinger, realPair } from '@/components/kit/storyKit';
import { cn } from '@/lib/utils';
import { EMPTY_HAZARD_DRAFT, useHazardDraftStore } from '@/stores/hazardDraftStore';
import { AccessPanel } from './AccessPanel';
import { ConsoleModeProvider } from './ConsoleMode';
import { HazardsPanel } from './HazardsPanel';
import { ObservedFromPanel } from './ReportPanels';
import { SHEET_COLUMN } from './sheetFrame';
import { type SheetSlots, SheetSlotsProvider } from './sheetSlots';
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

const AT_FIRST: Record<string, unknown> = {
  'profiles:current': { _id: 'me' },
  'hazardAnswers:mine': [{ hazardId: 'h3', verdict: 'still_there', at: NOW }],
  'hazards:listBundleCandidates': [],
};
let ANSWERS = AT_FIRST;
const heard = new Set<() => void>();
/** The server says something new, which is told as it comes. */
const answer = (name: string, value: unknown) => {
  ANSWERS = { ...ANSWERS, [name]: value };
  for (const tell of heard) tell();
  return drawn();
};
const CONNECTED = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
const CLIENT = {
  connectionState: () => CONNECTED,
  subscribeToConnectionState: () => () => {},
  setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
  clearAuth: () => {},
  watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: (tell: () => void) => {
      heard.add(tell);
      return () => heard.delete(tell);
    },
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
let change: Dispatch<SetStateAction<SheetReport>> = () => {};
let lakeIs: Dispatch<SetStateAction<SheetBody>> = () => {};
const say = (action: Parameters<typeof sheetReducer>[1]) =>
  change((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));

function Sections({
  report,
  body,
  setReport,
}: {
  report: SheetReport;
  body: SheetBody;
  setReport: Dispatch<SetStateAction<SheetReport>>;
}) {
  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);
  const props = {
    report,
    body,
    dispatch: (action: Parameters<typeof sheetReducer>[1]) =>
      setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
    setReport: (update: (r: SheetReport) => SheetReport) => setReport(update),
    gaps: new Set<never>(),
    editing: false,
    timeZone: 'America/New_York',
  };
  return (
    <div ref={sections} className="flex shrink-0 flex-col px-(--space-4)">
      {/* Stands in for *When*, over them on a phone as beside them on a desk. */}
      <TimeOfDay />
      {report.sheet.collapsed.observedFrom ? null : <ObservedFromPanel {...props} />}
      <HazardsPanel {...props} />
      <AccessPanel {...props} />
    </div>
  );
}

/** Stands in for the lake over the questions, or beside them, where a track is added: a line longer with one. */
const TheLake = ({ report }: { report: SheetReport }) => (
  <div className="shrink-0 p-(--space-4)">
    <Button
      size="sm"
      onClick={() => {
        change((r) => ({ ...r, activityId: 'a' }));
      }}
    >
      {report.activityId === undefined ? 'Add your GPS track' : 'Remove track'}
    </Button>
    {report.activityId === undefined ? null : <p>Your GPS track is on this lake.</p>}
  </div>
);

const TimeOfDay = () => (
  <button
    type="button"
    className="my-(--space-4) h-btn w-full border border-line border-solid bg-transparent text-fg"
    onClick={() =>
      say({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { kind: 'preset', label: '3 pm', ms: NOW } as never,
      })
    }
  >
    Got off at 3 pm
  </button>
);

function Sheet({ phone, lake = BODY }: { phone: boolean; lake?: SheetBody }) {
  const [body, setBody] = useState(lake);
  lakeIs = setBody;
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
  change = setReport;
  useEffect(
    () => () => {
      forgetOfferedHazards();
      ANSWERS = AT_FIRST;
      useHazardDraftStore.setState({ draft: null, aside: {} });
    },
    [],
  );
  return (
    <ConvexProviderWithAuth client={CLIENT} useAuth={signedIn}>
      <ConsoleModeProvider instrument={!phone}>
        <div {...(phone ? { 'data-phone': '' } : {})} className="flex h-svh bg-bg">
          <div
            data-slot="sheet-column"
            className={cn(
              phone ? SHEET_COLUMN : 'relative w-[29.25rem] overflow-y-auto',
              // Safari keeps nothing where it was by itself, so nor does the browser these run in.
              '[overflow-anchor:none]',
            )}
          >
            {phone ? <TheLake report={report} /> : null}
            <Sections report={report} body={body} setReport={setReport} />
          </div>
          {phone ? null : (
            <div className="w-60 p-(--space-4)">
              <TimeOfDay />
              <TheLake report={report} />
            </div>
          )}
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

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Longer than the page goes on putting what was pressed first. */
const A_WHILE = 1100;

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

  // It has come into view by itself, as far as it had to, and takes a press once that's done.
  await later(A_WHILE);
  const block = done.getBoundingClientRect();
  await expect(block.top).toBeGreaterThanOrEqual(0);
  await expect(block.bottom).toBeLessThanOrEqual(window.innerHeight);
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

const boxes = () =>
  [...document.querySelectorAll('[data-slot="offered-hazards"] fieldset')].map((row) => {
    const { top, left, width, height } = row.getBoundingClientRect();
    return [top, left, width, height];
  });
/** Where they were, to the part of a pixel a column can't be scrolled to. */
const where = async (now: number[][], was: number[][]) => {
  await expect(now).toHaveLength(was.length);
  const off = now.flatMap((box, i) => box.map((at, j) => Math.abs(at - (was[i]?.[j] ?? 0))));
  await expect(Math.max(...off)).toBeLessThan(1);
};
const ownHazard = (id: string) => ({
  id,
  type: 'thin_ice',
  placeLine: 'By Fox Point',
  coord: at(4, 12),
  firstReportedAt: NOW,
  createdAt: NOW,
  retired: false,
  expired: false,
  mayTakeBack: false,
});
const candidate = (i: number) => ({
  _id: `mine-${i}`,
  type: 'pressure_ridge',
  firstReportedAt: NOW,
  createdAt: NOW,
});

/**
 * Everything that can land over the rows or among them once they're up, each on its own and after the last
 * press is long over, with the rows where they were after each. Then a press where one of their answers is,
 * twice over: the one that's there, and no other.
 */
async function nothingPushesThem(canvas: HTMLElement, by: 'mouse' | 'finger') {
  const c = within(canvas);
  await waitFor(() => expect(rows()).toHaveLength(8));
  const row = must(canvas.querySelector('[data-hazard="h4"], [data-hazard="h5"]'));
  const chip = within(row as HTMLElement).getByRole('button', {
    name: /^(Still there|Crossed here)$/,
  });
  await thumbOn(chip);
  const was = boxes();
  const still = async () => {
    await drawn();
    await where(boxes(), was);
    await expect(answers()).toEqual({});
  };

  // The time, given beside them at a desk and over them on a phone, and their own hazards from that day.
  const time = must(c.getAllByRole('button', { name: 'Got off at 3 pm' }).at(-1));
  if (by === 'mouse') await realPair()(middle(time), { by, apart: 120 });
  else time.click();
  await drawn();
  await still();
  await answer('hazards:listBundleCandidates', [candidate(0)]);
  await expect(c.getByText('You flagged 1 hazard here')).toBeInTheDocument();
  await still();
  await answer('hazards:listBundleCandidates', [candidate(0), candidate(1)]);
  await still();

  // What they've put up from here, and one more of them, whenever that's known.
  say({ type: 'setScalar', key: 'hazardIds', value: ['own-1'] });
  await drawn();
  await still();
  await later(A_WHILE);
  await answer('hazards:listOwn', { hazards: [ownHazard('own-1')], takenBack: [] });
  await expect(c.getByText('On the map already')).toBeInTheDocument();
  await still();
  await answer('hazards:listOwn', {
    hazards: [ownHazard('own-1'), ownHazard('own-2')],
    takenBack: [],
  });
  await still();

  // One begun and left, and finished somewhere else.
  useHazardDraftStore.setState({
    draft: { ...EMPTY_HAZARD_DRAFT, draftId: 'd', waterBodyId: 'big', note: 'By the point' },
  });
  await drawn();
  await expect(canvas.querySelector('[data-slot="unfinished-hazard"]')).not.toBeNull();
  await still();
  useHazardDraftStore.setState({ draft: null });
  await drawn();
  await still();
  // And taken off the map again, from its own page.
  await answer('hazards:listOwn', { hazards: [ownHazard('own-1')], takenBack: [] });
  await still();

  // Two presses where they've been looking all along: the answer that was there, given and taken back.
  await realPair()(middle(chip), { by, apart: 120 });
  await still();
  chip.click();
  await drawn();
  await drawn();
  await expect(Object.keys(answers() ?? {})).toEqual([row.getAttribute('data-hazard')]);
}

export const NothingLandsOnThemOnAPhone: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await nothingPushesThem(canvasElement, 'finger');
  },
};

export const NothingLandsOnThemAtADesk: StoryObj = {
  render: () => <Sheet phone={false} />,
  play: ({ canvasElement }) => nothingPushesThem(canvasElement, 'mouse'),
};

/**
 * What they've pressed over the rows stays where it is while the mouse is still on it, however late the change
 * comes; once it has gone, the rows do. And so does *Done*, when the open question is answered on the map.
 */
export const WhatThePointerIsOnStays: StoryObj = {
  render: () => <Sheet phone={false} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    say({ type: 'setCollapsed', section: 'observedFrom', collapsed: false });
    say({ type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' });
    say({ type: 'setScalar', key: 'hazardIds', value: ['own-1'] });
    await answer('hazards:listOwn', { hazards: [], takenBack: [] });
    await waitFor(() => expect(rows()).toHaveLength(8));
    const chip = c.getByRole('button', { name: /^Open water/ });
    const inSight = async () => {
      column().scrollTop += chip.getBoundingClientRect().top - 8;
      await drawn();
      await expect(boxes().some(([top]) => (top ?? 0) < window.innerHeight)).toBe(true);
    };
    const lands = (...ids: string[]) =>
      answer('hazards:listOwn', { hazards: ids.map(ownHazard), takenBack: [] });
    const top = (el: Element) => el.getBoundingClientRect().top;

    await inSight();
    await realPair()(middle(chip), { by: 'mouse', apart: 120 });
    chip.click();
    await later(A_WHILE);
    const chipWas = top(chip);
    await lands('own-1');
    await drawn();
    await expect(Math.abs(top(chip) - chipWas)).toBeLessThan(1);

    const { x, y } = middle(must(c.getAllByRole('button', { name: 'Got off at 3 pm' }).at(-1)));
    document.dispatchEvent(
      new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse' }),
    );
    await drawn();
    const was = boxes();
    await lands('own-1', 'own-2');
    await drawn();
    await where(boxes(), was);

    (await c.findByRole('button', { name: /to answer$/ })).click();
    const done = await c.findByRole('button', { name: 'Done' });
    await later(A_WHILE);
    const doneWas = top(done);
    // Beside the column, where the map is.
    must(document.querySelector<HTMLElement>('.w-60')).click();
    await lands('own-1', 'own-2', 'own-3');
    await drawn();
    await expect(Math.abs(top(done) - doneWas)).toBeLessThan(1);
    await expect(answers()).toEqual({});
  },
};

/**
 * What's being typed under them comes before them, for as long as it takes, and till the mouse goes to one of
 * them: the list grows over it, and it doesn't go off down the page.
 */
export const WordsBeingTypedStay: StoryObj = {
  render: () => <Sheet phone={false} lake={ROUND} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(rows()).toHaveLength(8));
    const c = within(canvasElement);
    say({ type: 'setScalar', key: 'putInId', value: 'putIn-4' });
    (await c.findByRole('button', { name: 'Icy lot' })).click();
    const field = await c.findByRole('textbox', { name: /^A line about what you found/ });
    const top = () => field.getBoundingClientRect().top;
    column().scrollTop += top() - window.innerHeight * 0.8;
    await drawn();
    await expect(boxes().some(([, , , h], i) => h && (boxes()[i]?.[0] ?? -1) > 0)).toBe(true);
    await userEvent.type(field, 'By the ramp');
    await expect(field).toHaveFocus();
    await later(A_WHILE);
    const was = top();
    change((r) => ({ ...r, activityId: 'a' }));
    await answer('gpsActivities:listMine', [TRACK]);
    await waitFor(() => expect(rows().length).toBeGreaterThan(8));
    await drawn();
    await expect(Math.abs(top() - was)).toBeLessThan(1);

    const last = must([...canvasElement.querySelectorAll('[data-hazard]')].at(-1));
    const { x, y } = middle(last);
    document.dispatchEvent(
      new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse' }),
    );
    await drawn();
    const rowWas = last.getBoundingClientRect().top;
    say({ type: 'setScalar', key: 'hazardIds', value: ['own-1'] });
    await answer('hazards:listOwn', { hazards: [ownHazard('own-1')], takenBack: [] });
    await drawn();
    await expect(Math.abs(last.getBoundingClientRect().top - rowWas)).toBeLessThan(1);
    await expect(Math.abs(top() - was)).toBeLessThan(1);
  },
};

/** What's pressed over the questions in the same column opens where it is: nothing under it is being pressed. */
export const WhatOpensOverThemStaysInSight: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 300);
    await waitFor(() => expect(rows()).toHaveLength(8));
    const c = within(canvasElement);
    c.getByRole('button', { name: 'Got off at 3 pm' }).click();
    await drawn();
    await expect(boxes().every(([top]) => (top ?? 0) >= window.innerHeight)).toBe(true);
    const was = column().scrollTop;
    const add = c.getByRole('button', { name: 'Add your GPS track' });
    add.click();
    await expect(await c.findByText('Your GPS track is on this lake.')).toBeVisible();
    await drawn();
    await expect(column().scrollTop).toBe(was);
  },
};

/** The rest of the lake's come in at the end, all at once, and the press that asked for them gives no answer. */
async function theRest(canvas: HTMLElement, by: 'mouse' | 'finger') {
  const c = within(canvas);
  await waitFor(() => expect(rows()).toHaveLength(8));
  await expect(c.getByText('Starts with the ones nearest the middle of the lake')).toBeVisible();
  const more = c.getByRole('button', { name: 'Show the other 4' });
  await thumbOn(more);
  const was = boxes();
  await realPair()(middle(more), { by, apart: 120 });
  await waitFor(() => expect(rows()).toHaveLength(12));
  await drawn();
  await where(boxes().slice(0, 8), was);
  await expect(answers()).toEqual({});
  await expect(c.queryByRole('button', { name: /^Show the other/ })).toBeNull();
}

export const TheRestOnAPhone: StoryObj = {
  tags: ['dev'],
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await theRest(canvasElement, 'finger');
  },
};

export const TheRestAtADesk: StoryObj = {
  tags: ['dev'],
  render: () => <Sheet phone={false} />,
  play: ({ canvasElement }) => theRest(canvasElement, 'mouse'),
};

/** Launches that come in while the question is open come in after the ones that are there. */
export const LaunchesThatComeInLate: StoryObj = {
  render: () => <Sheet phone lake={{ ...BODY, putIns: BODY.putIns.slice(8, 12) }} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    c.getByRole('button', { name: /^Choose (a launch|on the lake)$/ }).click();
    await drawn();
    const launches = () => c.getAllByRole('button', { name: /^Launch \d+$/ });
    await waitFor(() => expect(launches()).toHaveLength(4));
    const first = must(launches()[0]);
    await thumbOn(first);
    const was = launches().map((b) => [b.textContent, Math.round(b.getBoundingClientRect().top)]);
    lakeIs(BODY);
    await drawn();
    await drawn();
    await expect(launches().length).toBeGreaterThan(4);
    await expect(
      launches()
        .slice(0, 4)
        .map((b) => [b.textContent, Math.round(b.getBoundingClientRect().top)]),
    ).toEqual(was);
    const name = first.textContent;
    await realPair()(middle(first), { by: 'finger', apart: 120 });
    // Chosen and taken back, or chosen: never the one that would have been in its place.
    first.click();
    await drawn();
    await expect([undefined, `putIn-${name?.split(' ')[1]}`]).toContain(latest?.scalars.putInId);
    await expect(rows().length).toBeGreaterThan(0);
  },
};

/** Asked for at the foot of the column, the launches come up into view, and not by more than that takes. */
async function theListComesUp(canvas: HTMLElement, by: 'mouse' | 'finger') {
  const c = within(canvas);
  await waitFor(() => expect(rows()).toHaveLength(8));
  const ask = c.getByRole('button', { name: /^Choose (a launch|on the lake)$/ });
  // Room under it, as there is with the rest of the form there.
  must(document.querySelector<HTMLElement>('[data-slot="sheet-column"] > div')).style.marginBottom =
    '60rem';
  column().scrollTop += ask.getBoundingClientRect().bottom - window.innerHeight + 4;
  await drawn();
  await realPair()(middle(ask), { by, apart: 120 });
  const done = await c.findByRole('button', { name: 'Done' });
  const box = must(done.closest<HTMLElement>('.border-acc'));
  await waitFor(() => {
    const { top, bottom, height } = box.getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(-1);
    // Whole, or as much as there's room for from its top.
    expect(height > window.innerHeight ? Math.abs(top) : bottom - window.innerHeight).toBeLessThan(
      1,
    );
  });
  await expect(answers()).toEqual({});
  await expect(latest?.scalars.putInId).toBeUndefined();
}

export const TheLaunchesComeUpOnAPhone: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await theListComesUp(canvasElement, 'finger');
  },
};

export const TheLaunchesComeUpAtADesk: StoryObj = {
  render: () => <Sheet phone={false} />,
  play: ({ canvasElement }) => theListComesUp(canvasElement, 'mouse'),
};

/** Something seen from the shore, chosen at the foot of the column: where it was is asked in sight. */
export const WhereItWasComesUp: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    say({ type: 'setCollapsed', section: 'observedFrom', collapsed: false });
    say({ type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' });
    const open = await c.findByRole('button', { name: /^Open water/ });
    const line = () => canvasElement.querySelector('[data-slot="where-line"]');
    await waitFor(() => expect(rows()).toHaveLength(8));
    must(open.closest<HTMLElement>('[data-slot="sheet-question"]')).style.marginTop = '60rem';
    column().scrollTop += open.getBoundingClientRect().bottom - window.innerHeight + 4;
    await drawn();
    const was = middle(open);
    await realFinger()([middle(open)]);
    await waitFor(() => expect(line()).not.toBeNull());
    // Not while a finger could still be on its way down again.
    await expect(Math.abs(middle(open).y - was.y)).toBeLessThan(1);
    await waitFor(() =>
      expect(must(line()).getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight),
    );
    await expect(answers()).toEqual({});
    await expect(line()).toHaveTextContent('1 of 1 to answer');
    // Another tap there, on whatever has slid under it, says nothing they didn't see.
    await realFinger()([was]);
    await drawn();
    await expect(line()).toHaveTextContent('1 of 1 to answer');
    await expect(open).toHaveAttribute('aria-pressed', 'true');
  },
};

/** What the search is for is said whole in its box, on the narrowest phone too. */
export const TheSearchSaysAllOfIt: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await phoneScreen(320, 640);
    c.getByRole('button', { name: /^Choose (a launch|on the lake)$/ }).click();
    const more = await c.findByRole('button', { name: /^More launches/ });
    await later(A_WHILE);
    more.click();
    const field = await c.findByRole<HTMLInputElement>('searchbox', {
      name: 'Find a launch by name, town, or a place near it',
    });
    for (const width of [320, 360, 390]) {
      await phoneScreen(width, 640);
      await document.fonts.ready;
      const style = getComputedStyle(field);
      const pen = must(document.createElement('canvas').getContext('2d'));
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room =
        field.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      await expect(pen.measureText(field.placeholder).width, `${width} px`).toBeLessThanOrEqual(
        room,
      );
    }
  },
};

/** Where their track went: along the north of the lake, through some, by the edge of some, and by others. */
const PAST = [0, 17, 40];
const TRACK = {
  activityId: 'a',
  startTime: NOW,
  path: {
    type: 'LineString',
    coordinates: [4, 5, 6, 7, 8, 9, 10, 11].map((i) => {
      const { lat, lng } = at(i, 12);
      const { lng: east } = destinationPoint({ lat, lng }, 90, PAST[i % 3] ?? 0);
      return [east, lat];
    }),
  },
};
const ROUND = {
  ...BODY,
  hazards: BODY.hazards.map((h) => ({ ...h, shape: { ...h.shape, radiusMeters: 15 } })),
} as SheetBody;

/**
 * The end of the list in view and something under it pressed, then a track added, and taken off again: words
 * come into the rows and more rows join them, all of it under what was there.
 */
async function aTrackComesIn(canvas: HTMLElement, by: 'mouse' | 'finger') {
  const c = within(canvas);
  await waitFor(() => expect(rows()).toHaveLength(8));
  // A photo on the report already, so what's under the rows has a place to ask about.
  change((r) => ({ ...r, keptPhotoIds: ['kept'] }));
  (await c.findByRole('checkbox')).click();
  const more = c.getByRole('button', { name: /^Show the other/ });
  column().scrollTop += more.getBoundingClientRect().bottom - window.innerHeight * 0.7;
  await drawn();
  const was = boxes();
  const inSight = must(document.querySelectorAll('[data-slot="offered-hazards"] fieldset')[7]);
  const names = () =>
    [...canvas.querySelectorAll('[data-hazard]')].map((row) => row.getAttribute('data-hazard'));
  const asked = names();
  const chip = within(inSight as HTMLElement).getByRole('button', { name: 'Ridge closed' });
  const { x, y } = middle(chip);
  /** Twice where that answer was: given and taken back, and nothing said of any other. */
  const still = async () => {
    await drawn();
    await where(boxes().slice(0, 8), was);
    await expect(names().slice(0, 8)).toEqual(asked);
    await expect(answers()).toEqual({});
    await later(A_WHILE);
    await realPair()({ x, y }, { by, apart: 120 });
    await drawn();
    await expect(answers()).toEqual({});
    await where(boxes().slice(0, 8), was);
  };
  const says = () =>
    [...canvas.querySelectorAll('[data-slot="track-says"]')].map((line) => line.textContent);
  const press = async (name: string) => {
    const button = c.getByRole('button', { name });
    // A finger has to go up to it, and come back down.
    if (by === 'mouse') await realPair()(middle(button), { by, apart: 700 });
    else button.click();
    await drawn();
  };

  await expect(new Set(says())).toEqual(new Set(['']));
  await press('Add your GPS track');
  await still();
  await answer('gpsActivities:listMine', [TRACK]);
  await waitFor(() => expect(rows().length).toBeGreaterThan(8));
  await expect(new Set(says())).toEqual(
    new Set(['', 'you were in it', 'you were near it', '80 ft off']),
  );
  // Each within its own side of the row, however long what the hazard is, and where, comes to be.
  for (const line of canvas.querySelectorAll('[data-slot="track-says"]')) {
    const words = document.createRange();
    words.selectNodeContents(line);
    const over = line.getBoundingClientRect().left - words.getBoundingClientRect().left;
    if (line.textContent !== '') await expect(over).toBeLessThan(0.5);
  }
  await still();
  const all = names();
  change(({ activityId: _, ...r }) => r);
  await still();
  await expect(names()).toEqual(all);
}

export const ATrackOnAPhone: StoryObj = {
  tags: ['dev'],
  render: () => <Sheet phone lake={ROUND} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await aTrackComesIn(canvasElement, 'finger');
  },
};

export const ATrackAtADesk: StoryObj = {
  tags: ['dev'],
  render: () => <Sheet phone={false} lake={ROUND} />,
  play: ({ canvasElement }) => aTrackComesIn(canvasElement, 'mouse'),
};

/** Stands in for the hazard's own form, over the whole report. */
const FORM: SheetSlots = {
  stackedHazard: ({ onClose }) => (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="viewer" data-slot="hazard-sheet" className="inset-0 gap-(--space-2)">
        <DialogTitle>Report a hazard</DialogTitle>
        <Button
          onClick={() =>
            useHazardDraftStore.setState({
              draft: { ...EMPTY_HAZARD_DRAFT, draftId: 'd', waterBodyId: 'big', note: 'By it' },
            })
          }
        >
          Draw it
        </Button>
        <Button onClick={onClose}>Close</Button>
        <Button
          onClick={() => {
            useHazardDraftStore.setState({ draft: null });
            onClose();
          }}
        >
          Discard hazard
        </Button>
      </DialogContent>
    </Dialog>
  ),
};

/**
 * Begun, left, taken up again and thrown away by the form's own buttons, with a question further up still open,
 * in sight or not: what's pressed in the form answers nothing in it, so the rows are what's held.
 */
async function oneBegunAndLeft(canvas: HTMLElement, by: 'mouse' | 'finger', inSight: boolean) {
  const c = within(canvas);
  const page = within(document.body);
  say({ type: 'setCollapsed', section: 'observedFrom', collapsed: false });
  say({ type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' });
  await waitFor(() => expect(rows()).toHaveLength(8));
  c.getByRole('button', { name: /^Open water/ }).click();
  (await c.findByRole('button', { name: /to answer$/ })).click();
  const done = await c.findByRole('button', { name: 'Done' });
  await later(A_WHILE);
  const press = async (name: string) => {
    const el = await page.findByRole('button', { name });
    await waitFor(() => expect(el).toBeVisible());
    if (by === 'finger') await realFinger()([middle(el)]);
    else await realPair()(middle(el), { by, apart: 700 });
    await drawn();
  };
  const open = c.getByRole('button', { name: 'Report a new hazard' });
  const question = must(done.closest<HTMLElement>('.border-acc'));
  if (inSight) {
    // No room on a phone for the question and the rows it isn't about.
    question.style.height = '6rem';
    question.style.overflow = 'hidden';
    column().scrollTop += done.getBoundingClientRect().top - 120;
  }
  // Its head stays up for as long as any of it shows, so all of it has to have gone by, with what's pressed
  // down where the form will be.
  else {
    question.style.marginBottom = '5rem';
    column().scrollTop += open.getBoundingClientRect().top - 160;
  }
  await drawn();
  await expect(done.getBoundingClientRect().bottom > 0).toBe(inSight);
  await expect(boxes().some(([top]) => (top ?? 0) < window.innerHeight)).toBe(true);
  const was = boxes();
  const still = async () => {
    await later(A_WHILE);
    await where(boxes(), was);
    await expect(answers()).toEqual({});
  };
  await press('Report a new hazard');
  await press('Draw it');
  await still();
  await press('Close');
  await expect(canvas.querySelector('[data-slot="unfinished-hazard"]')).not.toBeNull();
  await still();
  await press('Finish it');
  await press('Discard hazard');
  await expect(canvas.querySelector('[data-slot="unfinished-hazard"]')).toBeNull();
  await still();
}

const withTheForm = (phone: boolean) => (
  <SheetSlotsProvider value={FORM}>
    <Sheet phone={phone} />
  </SheetSlotsProvider>
);

export const OneBegunAndLeftOnAPhone: StoryObj = {
  render: () => withTheForm(true),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await oneBegunAndLeft(canvasElement, 'finger', false);
  },
};

export const OneBegunAndLeftByAnOpenQuestion: StoryObj = {
  render: () => withTheForm(true),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await oneBegunAndLeft(canvasElement, 'finger', true);
  },
};

export const OneBegunAndLeftAtADesk: StoryObj = {
  render: () => withTheForm(false),
  play: ({ canvasElement }) => oneBegunAndLeft(canvasElement, 'mouse', false),
};
