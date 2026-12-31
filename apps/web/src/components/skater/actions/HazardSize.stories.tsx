import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Polygon } from 'geojson';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor } from 'storybook/test';
import type { HazardDraft } from '@/stores/hazardDraftStore';
import { must, phoneScreen, settled } from '../../kit/storyKit';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { HazardSheetChrome } from '../sheet/HazardSheetFrame';
import { HazardFlowView } from './HazardFlowView';
import {
  applyMapClick,
  chooseDrawKind,
  chooseType,
  flipShore,
  resize,
  startDraft,
  stopPlacing,
} from './hazardFlowModel';
import { ReshapeFlowView } from './ReshapeFlowView';
import { NO_CROSSINGS, NOTHING_CHANGED } from './reshapeModel';
import { useDrawing } from './useDrawing';

/**
 * How big it is, a press at a time. The − and + are pressed over and over without looking, so neither
 * moves, whatever the press before it brought up, on a phone or a laptop.
 */
const meta = {
  title: 'Skater/Report a hazard — how big',
  globals: { surface: 'skater', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const RING = (MASCOMA_RINGS[0] ?? []) as unknown as number[][];
const POLY: Polygon = { type: 'Polygon', coordinates: [RING] };
const fresh = startDraft('mascoma', false);
const RIDGE = stopPlacing(
  [
    { lat: 43.6286, lng: -72.15316 },
    { lat: 43.6292, lng: -72.1497 },
    { lat: 43.62985, lng: -72.14641 },
  ].reduce((d, c) => applyMapClick(d, c, POLY), chooseType(fresh, 'pressure_ridge')),
);

/** Two basins and a neck 40 m wide between them, which a band along the shore seals once it's wide enough. */
const xy = (x: number, y: number): [number, number] => [
  -72.15 + x / 111_320 / Math.cos((43.62 * Math.PI) / 180),
  43.62 + y / 111_320,
];
const NECK: Polygon = {
  type: 'Polygon',
  coordinates: [
    (
      [
        [0, 0],
        [200, 0],
        [200, 200],
        [120, 200],
        [120, 260],
        [200, 260],
        [200, 460],
        [0, 460],
        [0, 260],
        [80, 260],
        [80, 200],
        [0, 200],
        [0, 0],
      ] as const
    ).map(([x, y]) => xy(x, y)),
  ],
};
const SHORE = [xy(20, 460), xy(180, 460)].reduce(
  (d, [lng, lat]) => applyMapClick(d, { lng, lat }, NECK),
  chooseDrawKind(chooseType(fresh, 'open_water'), 'shore'),
);

function Sheet({
  initial,
  reshape,
  polygon = POLY,
}: {
  initial: HazardDraft;
  reshape: boolean;
  polygon?: Polygon;
}) {
  const [draft, setDraft] = useState(initial);
  const drawing = useDrawing({ draft, apply: (f) => setDraft(f), polygon });
  const shared = {
    draft,
    undoable: drawing.undoable,
    redoable: drawing.redoable,
    onUndo: drawing.undo,
    onRedo: drawing.redo,
    onStopPlacing: fn(),
    onChooseDrawKind: fn(),
    onFlipShore: fn(),
    onResize: (direction: 1 | -1) => drawing.draw((d) => resize(d, direction, polygon)),
    onCancel: fn(),
  };
  return (
    <div className="h-svh bg-bg">
      <HazardSheetChrome name="Mascoma Lake" onClose={fn()} map={<div className="size-full" />}>
        {reshape ? (
          <ReshapeFlowView
            {...shared}
            crossings={NO_CROSSINGS}
            blocker={drawing.undoable ? null : NOTHING_CHANGED}
            saving={false}
            onSave={fn()}
          />
        ) : (
          <HazardFlowView
            {...shared}
            photos={[]}
            lostPhotos={0}
            nudge={null}
            error={null}
            submitting={false}
            onChooseType={fn()}
            onClearType={fn()}
            onNoteChange={fn()}
            onAddPhotos={fn()}
            onRemovePhoto={fn()}
            onConfirmNearby={fn()}
            onFileDistinct={fn()}
            onPost={fn()}
          />
        )}
      </HazardSheetChrome>
    </div>
  );
}

const at = (attr: string) => must(document.querySelector<HTMLElement>(`[data-attr="${attr}"]`));
const top = (el: Element) => Math.round(el.getBoundingClientRect().top * 10) / 10;
const ended = () => document.querySelector('[data-slot="hazard-size-end"]');

/** Down to the narrowest and back out, measuring both buttons after every press. */
const stepped = (size: [number, number], reshape: boolean, initial: HazardDraft): Story => ({
  render: () => <Sheet initial={initial} reshape={reshape} />,
  play: async () => {
    await phoneScreen(...size);
    const [down, up] = [at('hazard-size-down'), at('hazard-size-up')];
    down.scrollIntoView({ block: 'center' });
    await settled(down);
    const stood = [top(down), top(up)];
    await expect(stood[0]).toBe(stood[1]);
    const press = async (el: HTMLElement) => {
      await userEvent.click(el);
      await new Promise((resolve) => setTimeout(resolve, 60));
      await expect([top(down), top(up)]).toEqual(stood);
    };
    for (let i = 0; i < 8 && ended() === null; i++) await press(down);
    // Said between the two buttons, so it's on the screen whenever they are.
    await waitFor(() => expect(ended()).toHaveTextContent('That’s the narrowest it goes.'));
    const said = must(ended()).getBoundingClientRect();
    const { top: from, bottom: to } = must(
      down.closest('[data-slot="hazard-question"]'),
    ).getBoundingClientRect();
    await expect(said.top >= from && said.bottom <= to).toBe(true);
    await press(up);
    await expect(ended()).toBeNull();
  },
});

export const RedrawnOnAPhone = stepped([390, 844], true, RIDGE);
export const RedrawnOnALaptop = stepped([1280, 800], true, RIDGE);
export const ReportedOnAPhone = stepped([390, 844], false, RIDGE);
export const ReportedOnALaptop = stepped([1280, 800], false, RIDGE);

/** A stretch too wide for its bay, out and back: why is said under the buttons that get out of it. */
const refused = (size: [number, number]): Story => ({
  render: () => <Sheet reshape={false} polygon={NECK} initial={flipShore(SHORE, NECK)} />,
  play: async () => {
    await phoneScreen(...size);
    const [down, up] = [at('hazard-size-down'), at('hazard-size-up')];
    up.scrollIntoView({ block: 'center' });
    await settled(up);
    const stood = top(up);
    const alert = () => document.querySelector('[role="alert"]');
    for (let i = 0; i < 12 && alert() === null && ended() === null; i++) {
      await userEvent.click(up);
      await new Promise((resolve) => setTimeout(resolve, 60));
      await expect(top(up)).toBe(stood);
    }
    await expect(must(alert())).toBeVisible();
    await userEvent.click(down);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await expect(alert()).toBeNull();
    await expect(top(down)).toBe(stood);
  },
});
export const TooWideOnAPhone = refused([390, 844]);
export const TooWideOnALaptop = refused([1280, 800]);
