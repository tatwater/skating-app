import {
  emptySheet,
  GETTING_ON_NOTE_HINT,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_LINE,
  SHOW_PUT_IN_OFF_NOTE,
  type SheetAction,
  type SheetReport,
  sectorFrame,
  sheetReducer,
  showPutInExplainer,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import { useRef, useState } from 'react';
import { expect, waitFor, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { AccessPanel } from './AccessPanel';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { SHEET_COLUMN } from './sheetFrame';
import { useHoldStill } from './useHoldStill';
import type { SheetBody } from './useSheetBody';

/**
 * *Access* on a lake with seventy lots: a handful by name, the map before them, and nothing that moves out
 * from under a finger once something is chosen.
 */
const NOW = Date.UTC(2026, 11, 30, 20);
const pin = (kind: 'putIn' | 'parking') => (_: unknown, i: number) => ({
  id: `${kind}-${i}`,
  coord: { lat: 43.5 + i / 400, lng: -71.35 - (i % 7) / 100 },
  // As the server has them: told apart already.
  name:
    kind === 'parking'
      ? `Lot ${i}`
      : i % 3 === 0
        ? `West side launch, by Pier ${i}`
        : `Launch ${i}`,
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
    point: { lat: 43.5 + i / 20, lng: -71.37 },
    aliases: [],
    prominence: 1,
  })),
  putIns: Array.from({ length: 60 }, pin('putIn')),
  parking: Array.from({ length: 73 }, pin('parking')),
  hazards: [],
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
const NO_BACKEND = new ConvexReactClient('https://no-backend.convex.cloud');

const signedOut = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

/** The map beside the sheet, for the one press it takes here. */
function Beside() {
  const { mode } = useConsoleMode();
  return (
    <button
      type="button"
      className="w-40 shrink-0"
      onClick={() => mode?.kind === 'putIn' && mode.onPickPin('putIn-9', 'putIn')}
    >
      A launch on the map
    </button>
  );
}

function Sheet({
  phone,
  body = BODY,
  said = [],
  editing = false,
}: {
  phone: boolean;
  body?: SheetBody;
  said?: readonly SheetAction[];
  editing?: boolean;
}) {
  const [report, setReport] = useState<SheetReport>(() => {
    const sheet = said.reduce(sheetReducer, emptySheet(NOW, 'big'));
    return {
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: { ...sheet, collapsed: { ...sheet.collapsed, access: false } },
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    };
  });
  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);
  const near = report.sheet.scalars.point !== undefined;
  return (
    <ConvexProviderWithAuth client={NO_BACKEND} useAuth={signedOut}>
      <ConsoleModeProvider instrument={!phone}>
        <div {...(phone ? { 'data-phone': '' } : {})} className="flex h-svh bg-bg">
          {phone ? null : <Beside />}
          <div
            data-slot="sheet-column"
            className={phone ? SHEET_COLUMN : 'relative w-[29.25rem] overflow-y-auto'}
          >
            <div ref={sections} className="flex shrink-0 flex-col px-(--space-4)">
              {/* What's asked of the lake's hazards goes by where they got on: more of them, once it's said. */}
              <div className="shrink-0" style={{ height: near ? '44rem' : '22rem' }} />
              <AccessPanel
                report={report}
                body={body}
                dispatch={(action) =>
                  setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))
                }
                setReport={(update) => setReport(update)}
                gaps={new Set()}
                editing={editing}
                timeZone="America/New_York"
              />
              <div className="h-svh shrink-0" />
            </div>
          </div>
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  );
}

const meta = {
  title: 'Skater/Access on a big lake',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;

const column = () => must(document.querySelector<HTMLElement>('[data-slot="sheet-column"]'));
const drawn = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

export const OnAPhone: StoryObj = {
  render: () => <Sheet phone />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const c = within(canvasElement);
    c.getByRole('button', { name: 'Choose a launch' }).click();
    const [map] = await c.findAllByRole('button', { name: 'Choose on the map' });
    column().scrollTop = 200;
    await drawn();
    const more = c.getByRole('button', { name: /^More launches/ });
    // The whole question, map first, on one screen.
    await expect(
      more.getBoundingClientRect().bottom - must(map).getBoundingClientRect().top,
    ).toBeLessThan(500);
    const launches = () =>
      c.getAllByRole('button', { name: /^(Launch|West side)/ }).map((b) => b.textContent);
    const before = launches();
    await expect(new Set(before).size).toBe(before.length);
    const chosen = must(c.getAllByRole('button', { name: /^Launch \d/ })[2]);
    const was = chosen.getBoundingClientRect();
    chosen.click();
    await drawn();
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    // Where it was, with twice as much over it, and in the same company.
    await expect(Math.abs(chosen.getBoundingClientRect().top - was.top)).toBeLessThan(1);
    await expect(chosen.getBoundingClientRect().left).toBe(was.left);
    await expect(launches()).toEqual(before);
    more.click();
    await expect(await c.findByRole('searchbox')).toHaveFocus();
    await expect(await c.findByRole('searchbox')).toBeVisible();
  },
};

/** Somewhere they got on: without one there's nothing for the switch to show or hide. */
const SOMEWHERE: SheetAction[] = [{ type: 'setScalar', key: 'parkingAreaId', value: 'parking-3' }];

/** The switch over where they got on, and all that's printed under it, in one look at the narrowest phone. */
export const TheSwitchOnANarrowPhone: StoryObj = {
  render: () => <Sheet phone said={SOMEWHERE} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const c = within(canvasElement);
    const box = c.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL });
    const row = must(box.closest<HTMLElement>('[data-slot="show-put-in"]'));
    row.scrollIntoView({ block: 'start' });
    await drawn();
    const was = box.getBoundingClientRect().top;
    await expect(c.getByText(showPutInExplainer(false))).toBeVisible();
    box.click();
    await drawn();
    // Off, with the second note under it: the switch hasn't moved, and both are on the screen with it.
    await expect(Math.abs(box.getBoundingClientRect().top - was)).toBeLessThan(1);
    const note = c.getByText(SHOW_PUT_IN_OFF_NOTE).getBoundingClientRect();
    // Short of the 568, for the sheet's own top and foot.
    await expect(note.bottom - row.getBoundingClientRect().top).toBeLessThan(400);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};

/** The same beside a map, where the words are a tip: off, one line of it is printed and the switch stays put. */
export const TheSwitchBesideAMap: StoryObj = {
  render: () => <Sheet phone={false} said={SOMEWHERE} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const box = c.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL });
    must(box.closest<HTMLElement>('[data-slot="show-put-in"]')).scrollIntoView({ block: 'start' });
    await drawn();
    const was = box.getBoundingClientRect().top;
    await expect(c.queryByText(SHOW_PUT_IN_OFF_LINE)).toBeNull();
    box.click();
    await drawn();
    await expect(Math.abs(box.getBoundingClientRect().top - was)).toBeLessThan(1);
    const line = c.getByText(SHOW_PUT_IN_OFF_LINE);
    await expect(line).toBeVisible();
    // Next under the switch, before what off doesn't do.
    await expect(line.getBoundingClientRect().top).toBeLessThan(
      c.getByText(SHOW_PUT_IN_OFF_NOTE).getBoundingClientRect().top,
    );
  },
};

/** *Where did you get on?* and the chip that answers it sit on one line of type, whatever their sizes (D784). */
const onOneLine = (phone: boolean): StoryObj => ({
  render: () => <Sheet phone={phone} body={SMALL} said={AT_STATE} />,
  play: async ({ canvasElement }) => {
    if (phone) await phoneScreen(390, 844);
    await document.fonts.ready;
    const c = within(canvasElement);
    /** Where its line of type stands: a box with no height, put in beside the words. */
    const baseline = (el: Element) => {
      const words = must([...el.childNodes].find((node) => node instanceof Text));
      const line = document.createElement('span');
      const mark = document.createElement('span');
      mark.style.cssText = 'display: inline-block; width: 0; height: 0';
      words.replaceWith(line);
      line.append(mark, words);
      const { bottom } = mark.getBoundingClientRect();
      line.replaceWith(words);
      return bottom;
    };
    const question = c.getByText('Where did you get on?');
    const chosen = must(c.getByText('State launch'));
    await expect(Math.abs(baseline(question) - baseline(chosen))).toBeLessThan(1);
  },
});
export const TheSpotOnItsQuestionsLine = onOneLine(false);
export const TheSpotOnItsQuestionsLineOnAPhone = onOneLine(true);

/** A launch pressed on the map: *Done* is still where it was for the next press. */
export const ChosenOnTheMapBeside: StoryObj = {
  render: () => <Sheet phone={false} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    c.getByRole('button', { name: 'Choose on the lake' }).click();
    const done = await c.findByRole('button', { name: 'Done' });
    column().scrollTop = 120;
    await drawn();
    const was = done.getBoundingClientRect();
    c.getByRole('button', { name: 'A launch on the map' }).click();
    await drawn();
    await waitFor(() => expect(c.getByRole('button', { name: 'Launch 1' })).toBeInTheDocument());
    await expect(c.getAllByRole('button', { pressed: true })).toHaveLength(1);
    await expect(Math.abs(done.getBoundingClientRect().top - was.top)).toBeLessThan(1);
    const under = document.elementFromPoint(was.left + 4, was.top + 4);
    await expect(under !== null && done.contains(under)).toBe(true);
  },
};

/** A small lake: a launch of its own, one nobody named by a beach, and one nobody named by anything. */
const SMALL = {
  ...BODY,
  name: 'Lake Morey',
  landmarks: [],
  putIns: [
    { id: 'state', coord: { lat: 43.52, lng: -71.41 }, name: 'State launch', kind: 'putIn' },
    {
      id: 'beach',
      coord: { lat: 43.6, lng: -71.35 },
      name: 'Cummings Beach launch',
      kind: 'putIn',
    },
    { id: 'south', coord: { lat: 43.495, lng: -71.38 }, name: 'South side launch', kind: 'putIn' },
  ],
  spots: [
    {
      id: 'unlisted:lot',
      coord: { lat: 43.68, lng: -71.38 },
      name: 'By Fishing Access',
      kind: 'putIn',
    },
  ],
  parking: [
    { id: 'lot', coord: { lat: 43.68, lng: -71.38 }, name: 'Fishing Access', kind: 'parking' },
  ],
} as unknown as SheetBody;

const AT_STATE: SheetAction[] = [
  { type: 'setScalar', key: 'putInId', value: 'state' },
  { type: 'setScalar', key: 'point', value: { lat: 43.52, lng: -71.41 } },
  { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
  { type: 'select', field: 'accessConditions', key: 'lot_plowed', value: 'lot_plowed' },
  { type: 'select', field: 'accessConditions', key: 'gate_locked', value: 'gate_locked' },
];
const BY_HAND: SheetAction[] = [
  { type: 'setScalar', key: 'point', value: { lat: 43.55, lng: -71.42 } },
  {
    type: 'setScalar',
    key: 'accessNote',
    value: 'I parked at the pull-off north of the bridge and walked down.',
  },
];

const chips: StoryObj['play'] = async ({ canvasElement }) => {
  const c = within(canvasElement);
  const chip = (name: string) => c.getByRole('button', { name });
  for (const name of ['Lot plowed', 'Not plowed', 'Lot full', 'Gate locked'])
    await expect(chip(name)).toBeVisible();
  // The lot can't be both, and a gate is no part of that.
  chip('Not plowed').click();
  await waitFor(() => expect(chip('Lot plowed')).not.toHaveAttribute('aria-pressed', 'true'));
  await expect(chip('Gate locked')).toHaveAttribute('aria-pressed', 'true');
  chip('Lot plowed').click();
  await waitFor(() => expect(chip('Not plowed')).not.toHaveAttribute('aria-pressed', 'true'));
};

export const WhatTheyFound: StoryObj = {
  render: () => <Sheet phone={false} body={SMALL} said={AT_STATE} />,
  play: chips,
};

export const WhatTheyFoundOnAPhone: StoryObj = {
  render: () => <Sheet phone body={SMALL} said={AT_STATE} />,
  play: async (ctx) => {
    await phoneScreen(390, 844);
    await chips(ctx);
  },
};

const byHand: StoryObj['play'] = async ({ canvasElement }) => {
  const c = within(canvasElement);
  const line = c.getByRole('textbox', { name: 'A line about where you got on' });
  await expect(c.getByText(GETTING_ON_NOTE_HINT)).toBeVisible();
  // All of a line that long, without scrolling the field.
  await expect(line.scrollHeight).toBeLessThanOrEqual(line.clientHeight + 1);
  await expect(c.queryByRole('button', { name: 'Lot plowed' })).toBeNull();
};

/** A spot they placed themselves: their own line, and how far it goes. */
export const PlacedByHand: StoryObj = {
  render: () => <Sheet phone={false} body={SMALL} said={BY_HAND} />,
  play: byHand,
};

export const PlacedByHandOnAPhone: StoryObj = {
  render: () => <Sheet phone body={SMALL} said={BY_HAND} />,
  play: async (ctx) => {
    await phoneScreen(390, 844);
    await byHand(ctx);
  },
};

/** What an edit says becomes of their line, by what they've done since with the spot it's about (D746). */
const OFF: SheetAction = { type: 'setScalar', key: 'point', value: undefined };
const A_LOT: SheetAction = { type: 'setScalar', key: 'parkingAreaId', value: 'lot' };
const HIDDEN: SheetAction = { type: 'setScalar', key: 'showPutIn', value: false };
const A_LAUNCH: SheetAction[] = [
  { type: 'setScalar', key: 'putInId', value: 'state' },
  { type: 'setScalar', key: 'point', value: { lat: 43.52, lng: -71.41 } },
];
const TOOK_OFF =
  'You took off the spot you placed, so saving leaves your line about it off this report. Mark the spot again to keep it.';

const lineStory = (phone: boolean, since: readonly SheetAction[], words: string): StoryObj => ({
  render: () => <Sheet phone={phone} editing body={SMALL} said={[...BY_HAND, ...since]} />,
  play: async ({ canvasElement }) => {
    if (phone) await phoneScreen(390, 844);
    const c = within(canvasElement);
    const said = c.getByText(words);
    said.scrollIntoView({ block: 'center' });
    await drawn();
    await expect(said).toBeVisible();
    // All of it, in the column.
    const [at, frame] = [said.getBoundingClientRect(), column().getBoundingClientRect()];
    await expect(at.left).toBeGreaterThanOrEqual(frame.left);
    await expect(at.right).toBeLessThanOrEqual(frame.right);
    await expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth);
    // Out of the box, where there's still one: that's for what they say of the lot or launch.
    for (const box of c.queryAllByRole('textbox', { name: /^A line about/ }))
      await expect(box).toHaveValue('');
  },
});

const NOWHERE =
  'Nothing says where you got on, so saving leaves your line off this report. Mark the spot to keep it.';
const KEPT =
  'Your line about the spot you placed stays on the report, and only you and our moderators see it.';

export const LineSpotTakenOff = lineStory(false, [OFF], NOWHERE);
export const LineSpotTakenOffOnAPhone = lineStory(true, [OFF], NOWHERE);
export const LineSpotTakenOffWithALot = lineStory(false, [OFF, A_LOT], TOOK_OFF);
export const LineSpotTakenOffWithALotOnAPhone = lineStory(true, [OFF, A_LOT], TOOK_OFF);
export const LineSwappedForALaunch = lineStory(false, [HIDDEN, ...A_LAUNCH], TOOK_OFF);
export const LineSwappedForALaunchOnAPhone = lineStory(true, [HIDDEN, ...A_LAUNCH], TOOK_OFF);
export const LineLaunchHiddenWithALot = lineStory(false, [HIDDEN, A_LOT], KEPT);
export const LineLaunchHiddenWithALotOnAPhone = lineStory(true, [HIDDEN, A_LOT], KEPT);

/** What launches nobody named are called, and a lot at the shore beside them. */
export const WhatLaunchesAreCalled: StoryObj = {
  render: () => <Sheet phone={false} body={SMALL} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    c.getByRole('button', { name: 'Choose on the lake' }).click();
    for (const name of ['Cummings Beach launch', 'South side launch', 'By Fishing Access'])
      await expect(await c.findByRole('button', { name })).toBeVisible();
  },
};
