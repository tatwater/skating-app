import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { SendTestBoard } from './staffBoard';
import * as W from './staffWords';

/**
 * Machinery › Notifications, *Send a test to me* (board 6.6's action bar): the press at a detail
 * pane's foot over a fake server — never the real mutation, which sends for real. Accepted (the
 * receipt, and the page opening *To staff* on the test), refused within the minute and with nowhere
 * to send it (the server's sentence in a toast), and busy while out. Both modes, and a phone's 360.
 */
const meta = {
  title: 'Admin/Machinery/Notifications/Send a test',
  component: SendTestBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SendTestBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const boardOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="send-test-board"]'));
const press = (root: HTMLElement) =>
  within(boardOf(root)).getByRole('button', { name: new RegExp(W.SEND_TEST) });
/** The toast itself (a screen reader's announcement repeats its words elsewhere). */
const toastOf = (root: HTMLElement) =>
  must(
    root.ownerDocument.body
      .querySelector<HTMLElement>('[data-slot="toast-title"]')
      ?.closest<HTMLElement>('[data-slot="toast"]'),
  );

export const Accepted: Story = {
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(within(board).getByRole('toolbar', { name: W.BAR })).toHaveTextContent(W.BAR);
    await userEvent.click(press(canvasElement));
    await waitFor(() => expect(board).toHaveAttribute('data-opened', 'k57staffmail0002'));
    await expect(board).toHaveAttribute('data-receipt', W.SENT_TOAST);
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.SENT_TOAST));
    await expect(board).not.toHaveTextContent(/queue|inbox/i);
  },
};

export const AcceptedLight: Story = { ...light, play: Accepted.play };

export const TooSoon: Story = {
  args: { answer: 'tooSoon' },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await userEvent.click(press(canvasElement));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.NOT_SENT));
    await expect(toastOf(canvasElement)).toHaveTextContent(
      'A test just went out. Give it a minute.',
    );
    // Never inline, and nothing opened.
    await expect(board).not.toHaveTextContent(/minute/);
    await expect(board).not.toHaveAttribute('data-opened');
  },
};

export const TooSoonLight: Story = { ...light, args: TooSoon.args, play: TooSoon.play };

export const NowhereToSend: Story = {
  args: { answer: 'nowhere' },
  play: async ({ canvasElement }) => {
    await userEvent.click(press(canvasElement));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(/nowhere to send it/));
    await expect(boardOf(canvasElement)).not.toHaveTextContent(/nowhere/);
  },
};

/** The press out: busy (a second press then does nothing; the unit test counts the sends). */
export const Busy: Story = {
  args: { answer: 'hang' },
  play: async ({ canvasElement }) => {
    await userEvent.click(press(canvasElement));
    await waitFor(() => expect(press(canvasElement)).toHaveAttribute('aria-busy', 'true'));
  },
};

export const Phone: Story = {
  args: { className: 'h-[20rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    const button = press(canvasElement);
    const box = boardOf(canvasElement).getBoundingClientRect();
    const b = button.getBoundingClientRect();
    await expect(b.left).toBeGreaterThanOrEqual(box.left);
    await expect(b.right).toBeLessThanOrEqual(box.right);
  },
};

export const PhoneLight: Story = { ...light, args: Phone.args, play: Phone.play };
