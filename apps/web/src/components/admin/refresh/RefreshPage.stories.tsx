import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { GITHUB_REFUSED, RefreshBoard, TOKEN_REFUSED } from './refreshBoard';
import {
  FAILED_CLEARING,
  FAILED_IMPORTING,
  NOT_STARTED,
  RUNNING,
  SUCCEEDED,
  SUCCEEDED_LOOK,
  SUCCEEDED_MOVED,
  status,
  TOKEN_REFUSED as TOKEN_REFUSED_RUN,
} from './refreshFixtures';
import * as W from './refreshWords';

/**
 * **Refresh** (dev only): the page at a console page's size over a fake server — never the real
 * action, which starts a real run. The last run done, going, stopped half way and never started; the
 * press off (not set up, one going) and a moderator's note; the warning in the confirm; a refused
 * start as a toast, never inline; the token's steps while dev has none and after GitHub turns it
 * down. Both modes, and a phone's 360.
 */
const meta = {
  title: 'Admin/Refresh',
  component: RefreshBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof RefreshBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const boardOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="refresh-board"]'));
const press = (root: HTMLElement) => within(boardOf(root)).getByRole('button', { name: W.START });
const toastOf = (root: HTMLElement) =>
  must(
    root.ownerDocument.body
      .querySelector<HTMLElement>('[data-slot="toast-title"]')
      ?.closest<HTMLElement>('[data-slot="toast"]'),
  );

/** The last run done: who, when, the result, and each table's count before and after. */
export const Done: Story = {
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(board).toHaveTextContent(W.WARNING);
    await expect(board).toHaveTextContent('Teagan Atwater');
    await expect(board).toHaveTextContent("The Inbox's sample work is filed again.");
    await expect(board).toHaveTextContent(W.TABLES_NOTE);
    // Nothing moved after the import: no marks and no line about it.
    await expect(board.querySelector('[data-slot="refresh-moved-note"]')).toBeNull();
    await expect(within(board).getByRole('link', { name: W.RUN_LINK })).toHaveAttribute(
      'target',
      '_blank',
    );
    await expect(press(canvasElement)).toBeEnabled();
    // No decision numbers, no section marks, nothing about the ice.
    await expect(board).not.toHaveTextContent(/\bD\d{2,}|§|safe|skateable/i);
  },
};
export const DoneLight: Story = { ...light, play: Done.play };

/**
 * Done, with two tables dev's own jobs changed right after the import: still done, both counts
 * shown, the moved ones marked, and a line saying why.
 */
export const DoneWithChanges: Story = {
  args: { status: status({ run: SUCCEEDED_MOVED }) },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(board).toHaveTextContent(W.MOVED_RESULT(2));
    await expect(board).toHaveTextContent(W.MOVED_NOTE(2));
    await expect(board.querySelectorAll('[data-moved]')).toHaveLength(2);
    await expect(board.querySelectorAll('[data-look]')).toHaveLength(0);
    await expect(board.querySelector('[data-slot="refresh-look-note"]')).toBeNull();
    await expect(within(board).getByRole('columnheader', { name: W.COPIED })).toBeVisible();
  },
};
export const DoneWithChangesLight: Story = {
  ...light,
  args: DoneWithChanges.args,
  play: DoneWithChanges.play,
};

/**
 * Finished, but needing a look: two tables changed in a way dev's own jobs don't explain, named in
 * the result and marked apart from the one dev's jobs moved.
 */
export const NeedsALook: Story = {
  args: { status: status({ run: SUCCEEDED_LOOK }) },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(board).toHaveTextContent(W.LOOK_RESULT(['putIns', 'regionStats']));
    await expect(board).not.toHaveTextContent(/Done\./);
    await expect(board).toHaveTextContent(W.LOOK_NOTE(2));
    await expect(board).toHaveTextContent(W.MOVED_NOTE(1));
    await expect(board.querySelectorAll('[data-look]')).toHaveLength(2);
    await expect(board.querySelectorAll('[data-moved]')).toHaveLength(1);
    await expect(board.querySelector('[data-look]')).toHaveAttribute('title', W.LOOK_MARK);
  },
};
export const NeedsALookLight: Story = { ...light, args: NeedsALook.args, play: NeedsALook.play };

const { seed: _seed, ...unseeded } = SUCCEEDED;

/** Canceled, or out of time: GitHub's one word, so the page's words fit both. */
export const Canceled: Story = {
  args: { status: status({ run: { ...unseeded, state: 'canceled', step: 'rebuilding' } }) },
  play: async ({ canvasElement }) => {
    await expect(boardOf(canvasElement)).toHaveTextContent(
      'Canceled or out of time while rebuilding the map cells and the Bodies library.',
    );
  },
};

/** The confirm, open: the warning again before anything starts. */
export const Confirm: Story = {
  args: { open: true },
  play: async ({ canvasElement }) => {
    const dialog = await within(boardOf(canvasElement)).findByRole('alertdialog');
    await expect(dialog).toHaveTextContent(W.DIALOG_TITLE);
    await expect(dialog).toHaveTextContent(W.WARNING);
  },
};
export const ConfirmLight: Story = { ...light, args: Confirm.args, play: Confirm.play };

/** Going: the press is off, and the step it's on is said. */
export const Running: Story = {
  args: { status: status({ run: RUNNING }) },
  play: async ({ canvasElement }) => {
    await expect(press(canvasElement)).toBeDisabled();
    await expect(boardOf(canvasElement)).toHaveTextContent('Running: importing into dev.');
    await expect(boardOf(canvasElement)).toHaveTextContent(W.BUSY);
  },
};
export const RunningLight: Story = { ...light, args: Running.args, play: Running.play };

/** Stopped while clearing the seed: where that leaves dev, and that another refresh finishes it. */
export const StoppedClearing: Story = {
  args: { status: status({ run: FAILED_CLEARING }) },
  play: async ({ canvasElement }) => {
    await expect(boardOf(canvasElement)).toHaveTextContent(W.STOPPED_AT.clearing);
    await expect(press(canvasElement)).toBeEnabled();
  },
};
export const StoppedClearingLight: Story = {
  ...light,
  args: StoppedClearing.args,
  play: StoppedClearing.play,
};

/** Stopped mid-import: the tables it reached have counts after; the rest have none. */
export const StoppedImporting: Story = {
  args: { status: status({ run: FAILED_IMPORTING }) },
  play: async ({ canvasElement }) => {
    await expect(boardOf(canvasElement)).toHaveTextContent(W.STOPPED_AT.importing);
    await expect(boardOf(canvasElement)).toHaveTextContent(W.NO_COUNT);
  },
};

/** Pressed, and GitHub never started it: the link goes to the workflow's runs. */
export const NeverStarted: Story = {
  args: { status: status({ run: NOT_STARTED }) },
  play: async ({ canvasElement }) => {
    await expect(boardOf(canvasElement)).toHaveTextContent(W.RESULT_WORDS.notStarted);
    await expect(
      within(boardOf(canvasElement)).getByRole('link', { name: W.RUNS_LINK }),
    ).toBeVisible();
    await expect(press(canvasElement)).toBeEnabled();
  },
};
export const NeverStartedLight: Story = {
  ...light,
  args: NeverStarted.args,
  play: NeverStarted.play,
};

const stepsOf = (root: HTMLElement) =>
  boardOf(root).querySelector<HTMLElement>('[data-slot="refresh-token-steps"]');

/** The token's steps, each in order, with the checklist's link opening in a new tab. */
async function stepsShown(root: HTMLElement, why: 'unset' | 'refused') {
  const steps = must(stepsOf(root));
  await expect(steps).toHaveAttribute('data-why', why);
  await expect(steps).toHaveTextContent(W.TOKEN_STEPS_LEAD[why]);
  const items = [...steps.querySelectorAll('li')].map((li) => li.textContent);
  await expect(items).toEqual([...W.TOKEN_STEPS]);
  const link = within(steps).getByRole('link', { name: W.TOKEN_STEPS_LINK });
  await expect(link).toHaveAttribute('href', expect.stringContaining('docs/deploy-settings.md#'));
  await expect(link).toHaveAttribute('target', '_blank');
  // No section marks or decision numbers on screen, and never a token.
  await expect(steps).not.toHaveTextContent(/\bD\d{2,}|§|github_pat_/);
}

/** Never refreshed, not set up, and a moderator's note: the token's steps under the press. */
export const NotSetUp: Story = {
  args: { status: status({ run: null, configured: false, refilesSeed: false }) },
  play: async ({ canvasElement }) => {
    const board = boardOf(canvasElement);
    await expect(board).toHaveTextContent(W.NO_RUN);
    await expect(board).toHaveTextContent(W.NOT_CONFIGURED);
    await expect(board).toHaveTextContent(W.MODERATOR_SEED);
    await expect(press(canvasElement)).toBeDisabled();
    await stepsShown(canvasElement, 'unset');
  },
};
export const NotSetUpLight: Story = { ...light, args: NotSetUp.args, play: NotSetUp.play };

/** Started: the confirm closes, and the page follows the run from its read. */
export const Started: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(press(canvasElement));
    const dialog = await within(boardOf(canvasElement)).findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: W.DIALOG_CONFIRM }));
    await waitFor(() => expect(boardOf(canvasElement)).toHaveAttribute('data-started', '1'));
  },
};

/** GitHub didn't take it: a toast in the server's words, never inline. */
export const Refused: Story = {
  args: { answer: 'github' },
  play: async ({ canvasElement }) => {
    await userEvent.click(press(canvasElement));
    const dialog = await within(boardOf(canvasElement)).findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: W.DIALOG_CONFIRM }));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.NOT_STARTED));
    await expect(toastOf(canvasElement)).toHaveTextContent(GITHUB_REFUSED);
    await expect(boardOf(canvasElement)).not.toHaveTextContent(/GitHub didn’t take/);
    await expect(boardOf(canvasElement)).toHaveAttribute('data-started', '0');
  },
};
export const RefusedLight: Story = { ...light, args: Refused.args, play: Refused.play };

/**
 * GitHub turned the token down (it has lapsed): a toast, and the token's steps on the page from the
 * refused run's row, so they stay after the toast has gone. The press stays on for after the new
 * token is in.
 */
export const TokenRefused: Story = {
  args: { answer: 'token' },
  play: async ({ canvasElement }) => {
    await expect(stepsOf(canvasElement)).toBeNull();
    await userEvent.click(press(canvasElement));
    const dialog = await within(boardOf(canvasElement)).findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: W.DIALOG_CONFIRM }));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.NOT_STARTED));
    await expect(toastOf(canvasElement)).toHaveTextContent(TOKEN_REFUSED);
    await stepsShown(canvasElement, 'refused');
    await expect(boardOf(canvasElement)).toHaveTextContent(W.RESULT_WORDS.tokenRefused);
    await expect(press(canvasElement)).toBeEnabled();
  },
};
export const TokenRefusedLight: Story = {
  ...light,
  args: TokenRefused.args,
  play: TokenRefused.play,
};

/** Opened later, after the toast is long gone: the steps are still there, from the run's row. */
export const TokenRefusedLater: Story = {
  args: { status: status({ run: TOKEN_REFUSED_RUN }) },
  play: async ({ canvasElement }) => {
    await stepsShown(canvasElement, 'refused');
    await expect(boardOf(canvasElement)).toHaveTextContent(W.RESULT_WORDS.tokenRefused);
  },
};

/** The steps at a phone's width: inside the page, nothing past its edge. */
export const TokenStepsPhone: Story = {
  args: {
    className: 'h-[48rem] w-[22.5rem]',
    status: status({ run: TOKEN_REFUSED_RUN }),
  },
  play: async ({ canvasElement }) => {
    const box = boardOf(canvasElement).getBoundingClientRect();
    const steps = must(stepsOf(canvasElement)).getBoundingClientRect();
    await expect(steps.left).toBeGreaterThanOrEqual(box.left);
    await expect(steps.right).toBeLessThanOrEqual(box.right);
  },
};

export const Phone: Story = {
  args: { className: 'h-[48rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    const box = boardOf(canvasElement).getBoundingClientRect();
    const b = press(canvasElement).getBoundingClientRect();
    await expect(b.left).toBeGreaterThanOrEqual(box.left);
    await expect(b.right).toBeLessThanOrEqual(box.right);
  },
};
export const PhoneLight: Story = { ...light, args: Phone.args, play: Phone.play };
