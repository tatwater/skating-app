import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { PressBoard } from './seasonBoard';
import {
  REFUSALS,
  SEASONS,
  SEASONS_FRESH,
  SEASONS_JULY_MEASURED,
  SEASONS_STOPPED,
} from './seasonFixtures';
import * as W from './seasonWords';

/**
 * Machinery › Rollovers, the two presses (board 6.7's job rows' action cells), over a fake server —
 * never the real mutations (a dry run reads the whole corpus and writes its record; a resume restarts
 * the pass). *Dry run now*: its confirm and the expense warning (measured, and not measured yet), its
 * landing (the coming season selected), each refusal's toast in the server's words, drawn disabled
 * with its reason when the read already knows. *Resume the pass*: drawn only while the pass has
 * stopped. A viewer without the capability sees neither. Both modes, and a phone's 360.
 */
const meta = {
  title: 'Admin/Machinery/Rollovers/Presses',
  component: PressBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PressBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const boardOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="press-board"]'));
const pressOf = (root: HTMLElement, name: string = W.DRY_RUN) =>
  within(boardOf(root)).getByRole('button', { name });
const confirmOf = (root: HTMLElement) =>
  must(root.ownerDocument.body.querySelector<HTMLElement>('[data-slot="dry-run-confirm"]'));
const toastOf = (root: HTMLElement) =>
  must(
    root.ownerDocument.body
      .querySelector<HTMLElement>('[data-slot="toast-title"]')
      ?.closest<HTMLElement>('[data-slot="toast"]'),
  );
const openConfirm = async (root: HTMLElement) => {
  await userEvent.click(pressOf(root));
  await waitFor(() => expect(confirmOf(root)).toBeVisible());
};
const goOf = (root: HTMLElement) =>
  within(confirmOf(root)).getByRole('button', { name: new RegExp(W.CONFIRM_ACTION) });

/** The confirm, warned with last July's numbers: nothing is written until it's confirmed. */
export const Confirm: Story = {
  args: { read: SEASONS_JULY_MEASURED },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    const confirm = confirmOf(canvasElement);
    await expect(confirm).toHaveTextContent(W.CONFIRM_TITLE);
    await expect(confirm).toHaveTextContent('so it’s expensive');
    await expect(confirm).toHaveTextContent('about 258 MB over 8,334 pages');
    await expect(confirm).toHaveTextContent('took about 43 minutes');
    await expect(confirm).toHaveTextContent(W.CONFIRM_CHANGES_NOTHING);
    await expect(boardOf(canvasElement)).toHaveAttribute('data-calls', '');
  },
};
export const ConfirmLight: Story = { ...light, args: Confirm.args, play: Confirm.play };

/** Nothing measured yet: it says so, plainly. */
export const ConfirmNotMeasured: Story = {
  args: { read: SEASONS_FRESH },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    await expect(confirmOf(canvasElement)).toHaveTextContent(W.COST_UNMEASURED);
  },
};

/** Confirmed: the receipt, and the coming season selected. */
export const Landing: Story = {
  args: { read: SEASONS_FRESH },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    await userEvent.click(goOf(canvasElement));
    await waitFor(() =>
      expect(boardOf(canvasElement)).toHaveAttribute(
        'data-selected',
        '{"kind":"season","season":2027}',
      ),
    );
    await expect(boardOf(canvasElement)).toHaveAttribute('data-calls', 'dryRun');
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.STARTED));
  },
};

/** The kit's shortcut confirms it too: Ctrl+Enter in the confirm starts the dry run. */
export const ConfirmByShortcut: Story = {
  args: { read: SEASONS_FRESH },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    goOf(canvasElement).focus();
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(boardOf(canvasElement)).toHaveAttribute('data-calls', 'dryRun'));
  },
};

const refused = (answer: keyof typeof REFUSALS): Story => ({
  args: { read: SEASONS_FRESH, answer },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    await userEvent.click(goOf(canvasElement));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.NOT_STARTED));
    await expect(toastOf(canvasElement)).toHaveTextContent(REFUSALS[answer]);
    // Never inline, and nothing selected.
    await expect(boardOf(canvasElement)).not.toHaveTextContent(REFUSALS[answer]);
    await expect(boardOf(canvasElement)).not.toHaveAttribute('data-selected');
  },
});
export const RefusedInJuly = refused('window');
export const RefusedDryRunGoing = refused('running');
export const RefusedJulyPassGoing = refused('july');
export const RefusedThisWeek = refused('recent');
export const RefusedNoPermission = refused('role');
export const RefusedThisWeekLight: Story = { ...light, ...refused('recent') };
/** The expensive-runs grant taken while the page was open: the server's refusal, a toast (D425). */
export const RefusedGrantTaken = refused('grant');

/** The read already knows (a dry run finished today): disabled, its reason a tooltip, never a toast. */
export const HeldThisWeek: Story = {
  args: { read: SEASONS },
  play: async ({ canvasElement }) => {
    const press = pressOf(canvasElement);
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    press.focus();
    await waitFor(() =>
      expect(canvasElement.ownerDocument.body).toHaveTextContent(REFUSALS.recent),
    );
    await expect(
      canvasElement.ownerDocument.body.querySelector('[data-slot="dry-run-confirm"]'),
    ).toBeNull();
  },
};

/** This season's pass stopped: *Resume the pass*, and its press. */
export const Resume: Story = {
  args: { which: 'recurrence', read: SEASONS_STOPPED },
  play: async ({ canvasElement }) => {
    await userEvent.click(pressOf(canvasElement, W.RESUME));
    await waitFor(() => expect(boardOf(canvasElement)).toHaveAttribute('data-calls', 'resume'));
    await waitFor(() => expect(toastOf(canvasElement)).toHaveTextContent(W.RESUMED));
  },
};
export const ResumeLight: Story = {
  ...light,
  args: { which: 'recurrence', read: SEASONS_STOPPED },
};

/** The pass isn't stopped: no *Resume the pass* at all — not a disabled one. */
export const ResumeNotDrawn: Story = {
  args: { which: 'recurrence', read: SEASONS },
  play: async ({ canvasElement }) => {
    await expect(within(boardOf(canvasElement)).queryByRole('button')).toBeNull();
  },
};

/** A viewer without `machinery.rollovers`: neither press. */
export const WithoutTheCapability: Story = {
  args: { read: SEASONS_STOPPED, canPress: false },
  play: async ({ canvasElement }) => {
    await expect(within(boardOf(canvasElement)).queryByRole('button')).toBeNull();
  },
};

/**
 * An admin without expensive runs (D425): *Dry run now* drawn, disabled, still reachable by keyboard;
 * its tooltip and its accessible description say what it needs and where it is given.
 */
export const LockedDryRun: Story = {
  args: { read: SEASONS_FRESH, canRunExpensive: false },
  play: async ({ canvasElement }) => {
    const press = pressOf(canvasElement);
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    await expect(press).toHaveAccessibleDescription(EXPENSIVE_RUN_REFUSAL);
    press.focus();
    await expect(press).toHaveFocus();
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.body.querySelector('[data-slot="tooltip-body"]'),
      ).toHaveTextContent(EXPENSIVE_RUN_REFUSAL),
    );
    await userEvent.click(press);
    await expect(boardOf(canvasElement)).toHaveAttribute('data-calls', '');
    await expect(
      canvasElement.ownerDocument.body.querySelector('[data-slot="dry-run-confirm"]'),
    ).toBeNull();
  },
};
export const LockedDryRunLight: Story = {
  ...light,
  args: LockedDryRun.args,
  play: LockedDryRun.play,
};

/** A stopped pass, seen by an admin without expensive runs: someone who has it has to press it. */
export const LockedResume: Story = {
  args: { which: 'recurrence', read: SEASONS_STOPPED, canRunExpensive: false },
  play: async ({ canvasElement }) => {
    const press = pressOf(canvasElement, W.RESUME);
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    await expect(press).toHaveAccessibleDescription(W.RESUME_LOCKED);
    press.focus();
    await expect(press).toHaveFocus();
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.body.querySelector('[data-slot="tooltip-body"]'),
      ).toHaveTextContent(W.RESUME_LOCKED),
    );
    await userEvent.click(press);
    await expect(boardOf(canvasElement)).toHaveAttribute('data-calls', '');
  },
};
export const LockedResumeLight: Story = {
  ...light,
  args: LockedResume.args,
  play: LockedResume.play,
};

/** A phone's 360: the confirm fits. */
export const Phone: Story = {
  args: { read: SEASONS_JULY_MEASURED, className: 'h-[12rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
    const box = confirmOf(canvasElement).getBoundingClientRect();
    await expect(box.left).toBeGreaterThanOrEqual(0);
  },
};
export const PhoneLight: Story = { ...light, args: Phone.args, play: Phone.play };
