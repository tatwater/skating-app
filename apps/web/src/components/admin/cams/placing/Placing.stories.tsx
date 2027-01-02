import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { CAM_NOW, camId, staffCam } from '../camFixtures';
import { PlacingBoard } from './placingBoard';

/** Placing lake cams: the queue at the console's width and on a phone, over a still map. */
const meta = {
  title: 'Admin/Cams/Placing',
  component: PlacingBoard,
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: { cams: [] },
} satisfies Meta<typeof PlacingBoard>;
export default meta;
type Story = StoryObj<typeof meta>;

const GUESS = staffCam();
const LIVE = staffCam(
  {
    _id: camId(2),
    name: 'Shaker Hill live',
    source: { kind: 'youtube', channelId: 'UC0000000000000000000000', matchWords: ['lake'] },
  },
  {
    kind: 'youtube',
    shows: { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: CAM_NOW - 600_000 },
  },
);
const { pin: _pin, ...pinless } = GUESS.camera;
const NO_PIN = {
  ...staffCam(
    { _id: camId(3), name: 'Somewhere on the north shore' },
    { shows: { as: 'off', lastSeenAt: null }, visitedAt: null, lastSeenAt: null },
  ),
};
NO_PIN.camera = {
  ...pinless,
  _id: camId(3),
  name: NO_PIN.name,
  noPin: 'Nothing says which part of the shore it is on, or whose it is.',
};
const HOME = staffCam({ _id: camId(4), name: 'Crystal Lake cam', privateHome: true });
HOME.camera = { ...HOME.camera };
delete HOME.camera.pin;
delete HOME.camera.direction;
delete HOME.camera.width;

const pane = (root: HTMLElement) => must(root.querySelector<HTMLElement>('[data-pane=detail]'));

export const Queue: Story = {
  args: { cams: [GUESS, LIVE, NO_PIN], onSave: fn(async () => true) },
};

/** A drag turns the wedge and moves the pin, and the button says it will save. */
export const Moving: Story = {
  args: { cams: [GUESS, LIVE], onSave: fn(async () => true) },
  play: async ({ canvas, canvasElement, args }) => {
    const turn = await canvas.findByRole('button', { name: /Which way it looks, 250/ });
    turn.focus();
    await userEvent.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    await expect(
      await canvas.findByRole('button', { name: 'Which way it looks, 280°' }),
    ).toHaveFocus();
    await expect(canvas.getByRole('button', { name: /Put it back/ })).toBeVisible();
    pane(canvasElement).focus();
    await userEvent.keyboard('s');
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith({
        do: 'place',
        to: expect.objectContaining({ bearingDeg: 280, widthDeg: 70 }),
      }),
    );
    await expect(await canvas.findByRole('heading', { name: 'Shaker Hill live' })).toBeVisible();
  },
};

/** The keys alone: right, next, back. */
export const ByKeys: Story = {
  args: { cams: [GUESS, LIVE, NO_PIN], onSave: fn(async () => true) },
  play: async ({ canvas, canvasElement, args }) => {
    await waitFor(() => expect(pane(canvasElement)).toHaveFocus());
    await userEvent.keyboard('t');
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith(expect.objectContaining({ do: 'confirm' })),
    );
    await expect(await canvas.findByRole('heading', { name: 'Shaker Hill live' })).toBeVisible();
    await waitFor(() => expect(pane(canvasElement)).toHaveFocus());
    await userEvent.keyboard('n');
    await expect(await canvas.findByRole('heading', { name: /north shore/ })).toBeVisible();
    await userEvent.keyboard('b');
    await expect(await canvas.findByRole('heading', { name: 'Shaker Hill live' })).toBeVisible();
  },
};

/** No place found for it: the reason, and nothing that insists. */
export const NoPin: Story = {
  args: { cams: [NO_PIN, GUESS] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Nothing says which part of the shore/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Where it stands' })).toBeNull();
  },
};

/** At somebody's home: no pin to put down at all. */
export const AtAHome: Story = {
  args: { cams: [HOME], queue: false },
  play: async ({ canvasElement, canvas }) => {
    await expect(canvas.getByText(/at somebody’s home/)).toBeVisible();
    await expect(
      within(
        must(canvasElement.querySelector<HTMLElement>('[data-slot=cam-place-map]')),
      ).queryByText(/Press the map/),
    ).toBeNull();
  },
};

export const OnAPhone: Story = {
  args: { cams: [GUESS, LIVE], phone: true, mapHeight: 352, onLeave: fn() },
  play: async ({ canvas, canvasElement, args }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Back to Corpus' }));
    await expect(args.onLeave).toHaveBeenCalled();
    const page = must(canvasElement.querySelector('[data-slot=placing-page]'));
    await expect(page.scrollWidth).toBe(page.clientWidth);
  },
};
