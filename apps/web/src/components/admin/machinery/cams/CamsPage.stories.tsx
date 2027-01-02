import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import { CAM_NOW } from '../../cams/camFixtures';
import { CamsBoard } from './camsBoard';
import { DOWN, FLAGGED, LATE, LINK, LIVE, NEW, OFF, UNCLEAR } from './camsPageFixtures';

/** Machinery › Lake cams (board 7.1) at the board's size, and at a phone's 390 px. */
const meta = {
  title: 'Admin/Machinery/Lake cams',
  component: CamsBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CamsBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const PHONE = 'h-[52.75rem] w-[24.375rem]';
const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const detail = (root: HTMLElement) => must(root.querySelector<HTMLElement>('[data-pane="detail"]'));

/** The page opens on the one that most needs somebody, and its keys work in its pane. */
export const Late: Story = {
  args: { onCheck: fn(), onEdit: fn() },
  play: async ({ canvasElement, args }) => {
    const pane = detail(canvasElement);
    await expect(pane).toHaveTextContent('Westport Marina, main dock');
    await expect(pane).toHaveTextContent('Skaters see it in amber.');
    pane.focus();
    await userEvent.keyboard('r');
    await expect(args.onCheck).toHaveBeenCalledOnce();
    await userEvent.keyboard('e');
    await expect(args.onEdit).toHaveBeenCalledOnce();
    await userEvent.keyboard('t');
    await waitFor(() =>
      expect(screen.getByRole('alertdialog')).toHaveTextContent('Take down Westport Marina'),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  },
};

export const LateLight: Story = { ...light };
export const Flagged: Story = { args: { open: FLAGGED._id } };
export const Live: Story = { args: { open: LIVE._id } };
export const CantTellWhichStream: Story = { args: { open: UNCLEAR._id } };
export const Link: Story = { args: { open: LINK._id } };
export const Off: Story = { args: { open: OFF._id } };
export const TurnedAway: Story = {
  args: {
    open: OFF._id,
    cams: [
      {
        ...OFF,
        recent: [{ at: CAM_NOW - 60 * 60_000, ok: false, why: 'turned_away' }],
        turnedAway: {
          everyMs: 160 * 60_000,
          asksAt: CAM_NOW + 100 * 60_000,
        },
      },
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(detail(canvasElement)).toHaveTextContent(
      'we’ve slowed down and ask about every 3 hours',
    );
  },
};
export const TakenDown: Story = { args: { open: DOWN._id } };
export const New: Story = { args: { open: NEW._id, checking: true } };
export const LooksOnly: Story = { args: { looksOnly: true } };
export const Empty: Story = { args: { cams: [] } };
export const Loading: Story = { args: { state: 'loading' } };
export const Failed: Story = { args: { state: 'failed' } };

/** A phone: the list, then the camera, then back to its row. */
export const AtPhone: Story = {
  args: { className: PHONE },
  play: async ({ canvasElement }) => {
    const list = within(canvasElement).getByRole('listbox', { name: 'Cameras' });
    await expect(detail(canvasElement)).not.toBeVisible();
    // Nor is there one behind it: its video would be playing.
    await expect(detail(canvasElement)).toBeEmptyDOMElement();
    // Every camera has its room: the page scrolls around the list, which never shrinks to nothing.
    await expect(list.clientHeight).toBeGreaterThanOrEqual(9 * 40);
    await userEvent.click(within(list).getByText('Milton sandbar, US-2'));
    await waitFor(() => expect(detail(canvasElement)).toBeVisible());
    await expect(detail(canvasElement)).toHaveTextContent('There are 2 open flags on it.');
    await expectNoSidewaysScroll(canvasElement);
    await userEvent.click(within(canvasElement).getByText('Back to the cameras'));
    await waitFor(() => expect(list).toHaveFocus());
  },
};
export const OneAtPhone: Story = {
  args: { className: PHONE, open: LATE._id },
  play: async ({ canvasElement }) => expectNoSidewaysScroll(canvasElement),
};
