import { openPostSheet, type SheetReport } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';
import { phoneScreen, settled } from '@/components/kit/storyKit';
import type { ConsoleMode } from '../sheet/ConsoleMode';
import { HazardMapSheet } from '../sheet/HazardSheetFrame';
import { PlacingFrameView } from '../sheet/PlacingFrame';
import type { SheetBody } from '../sheet/useSheetBody';

/**
 * **A browser that gives a map no graphics to draw with.** The real MapLibre in the real sheets, its
 * WebGL2 refused as Edge refuses it: the note stands in the map's place and the sheet around it stays up.
 * Each threw the whole page away before (`MapBoundary`).
 */
const meta = {
  title: 'Skater/Map/No map',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  beforeEach: () => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof real>
    ) {
      return args[0] === 'webgl2' ? null : real.apply(this, args);
    } as typeof real;
    return () => {
      HTMLCanvasElement.prototype.getContext = real;
    };
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LAKE = {
  waterBodyId: 'b0',
  name: 'Mascoma Lake',
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.2, 43.6],
        [-72.1, 43.6],
        [-72.1, 43.7],
        [-72.2, 43.7],
        [-72.2, 43.6],
      ],
    ],
  },
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
} as unknown as SheetBody;

/** The note, whole and pressable: inside what holds it, with nothing over its button. */
async function noteFits() {
  // Asked until it holds: a screen that has just become a phone's still has a desk's longer words on it.
  const note = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-slot="no-map"]');
    if (el === null) throw new Error('no note yet');
    expect(el).toHaveTextContent('The map couldn’t start in this browser.');
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight);
    return el;
  });
  const again = within(note).getByRole('button', { name: 'Try again' }).getBoundingClientRect();
  const over = document.elementFromPoint(
    again.left + again.width / 2,
    again.top + again.height / 2,
  );
  await expect(over !== null && note.contains(over)).toBe(true);
}

const hazard = (phone?: [number, number]): Story => ({
  ...(phone ? { tags: ['!dev'] } : {}),
  render: () => (
    <HazardMapSheet body={LAKE} placing={false} mapState={null} capturing={false} onExit={fn()}>
      <p className="m-0 text-row text-fg1">The questions</p>
    </HazardMapSheet>
  ),
  play: async () => {
    if (phone) await phoneScreen(...phone);
    await noteFits();
    // The longer note, for a desk: a phone's browser has no such setting to look for.
    const setting = within(document.body).queryByText(/hardware acceleration/);
    await expect(setting === null).toBe(phone !== undefined);
    await expect(within(document.body).getByText('The questions')).toBeVisible();
    await expect(within(document.body).getByText(/can’t be posted from here/)).toBeVisible();
  },
});
export const HazardSheet = hazard();
export const HazardSheetOnAPhone = hazard([390, 844]);

const PUT_IN: ConsoleMode = { kind: 'putIn', onPickPin: fn(), onPickShore: fn() };
const REPORT = openPostSheet(
  'body',
  { waterBodyId: 'b0', bodyName: 'Mascoma Lake' },
  Date.UTC(2027, 0, 16, 16, 52),
  () => 'r0',
).reports[0] as SheetReport;
export const PuttingInOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <PlacingFrameView mode={PUT_IN} report={REPORT} body={LAKE} container={null} onClose={fn()} />
  ),
  play: async () => {
    await phoneScreen(390, 844);
    await noteFits();
    const frame = document.querySelector<HTMLElement>('[data-slot="placing-frame"]');
    if (frame !== null) await settled(frame);
    await expect(within(document.body).getByRole('button', { name: 'Cancel' })).toBeVisible();
  },
};
