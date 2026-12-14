import { MAX_FEEDBACK_LENGTH } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { FeedbackDialog, type FeedbackDialogProps } from './FeedbackDialog';

/**
 * Send feedback's dialog, from the kit (there is no board for it): one text area, one button, and
 * on a lake's page a second line pointing at the hazard flow. The menus that open it are in the
 * avatar menu's and the phone's stories.
 */
const meta = {
  title: 'Skater/Feedback dialog',
  component: FeedbackDialog,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof FeedbackDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};
const BASE: Omit<FeedbackDialogProps, 'container'> = {
  open: true,
  onOpenChange: noop,
  text: '',
  onTextChange: noop,
  sending: false,
  onSend: noop,
  hazardHref: null,
  onHazard: noop,
};

const WRITTEN =
  'The Latest filter forgets my drive time every time I come back to it. Could it remember?';

/** The pair, each quad holding its own open dialog. */
function Pair(props: Partial<FeedbackDialogProps>) {
  return (
    <SkaterPair height="30rem">
      {(_, c) => <FeedbackDialog {...BASE} {...props} container={c} />}
    </SkaterPair>
  );
}

/**
 * The field, by its hook: each quad's dialog is modal, so the other quad reads as hidden, and a
 * hidden field's accessible name computes empty — query past that, and check the label by hand.
 */
const fieldIn = (q: HTMLElement) =>
  must(q.querySelector<HTMLTextAreaElement>('[data-attr="feedback-text"]'));

const dialogIn = (q: HTMLElement) =>
  waitFor(() => must(q.querySelector<HTMLElement>('[data-attr="feedback-dialog"]')));

/** Nothing written yet: Send waits for words, and there's no count while the end is far. */
export const Empty: Story = {
  args: {} as never,
  render: () => <Pair />,
  play: async ({ canvasElement }) => {
    for (const q of pairQuads(canvasElement)) {
      const d = within(await dialogIn(q));
      await expect(d.getByText('Tell us what you think')).toBeInTheDocument();
      await expect(
        d.getByText('Something broken, confusing, or missing? We read all of it.'),
      ).toBeInTheDocument();
      const field = fieldIn(q);
      await expect(field).toHaveAttribute('aria-label', 'Your feedback');
      await expect(field).toHaveAttribute('placeholder', 'What’s on your mind?');
      await expect(field).toHaveAttribute('maxlength', String(MAX_FEEDBACK_LENGTH));
      await expect(d.getByRole('button', { name: 'Send', hidden: true })).toBeDisabled();
      await expect(d.queryByText(/characters? left/)).toBeNull();
      await expect(d.queryByText(/Seen something dangerous/)).toBeNull();
      // A square container, as every dialog.
      await expect(getComputedStyle(await dialogIn(q)).borderRadius).toBe('0px');
    }
  },
};

/** Written, with room to spare: Send is live. */
export const Written: Story = {
  args: {} as never,
  render: () => <Pair text={WRITTEN} />,
  play: async ({ canvasElement }) => {
    for (const q of pairQuads(canvasElement)) {
      const d = within(await dialogIn(q));
      await expect(d.getByRole('button', { name: 'Send', hidden: true })).toBeEnabled();
      await expect(d.queryByText(/characters? left/)).toBeNull();
    }
  },
};

/** Near the cap: a quiet count of what's left, under the field at its right. */
export const NearTheEnd: Story = {
  args: {} as never,
  render: () => <Pair text={'a'.repeat(MAX_FEEDBACK_LENGTH - 120)} />,
  play: async ({ canvasElement }) => {
    for (const q of pairQuads(canvasElement)) {
      const d = within(await dialogIn(q));
      const left = d.getByText('120 characters left');
      await expect(left).toHaveAttribute('aria-live', 'polite');
      const field = fieldIn(q);
      // Under the field, flush with its right edge.
      await expect(left.getBoundingClientRect().top).toBeGreaterThan(
        field.getBoundingClientRect().bottom,
      );
      await expect(
        Math.abs(left.getBoundingClientRect().right - field.getBoundingClientRect().right),
      ).toBeLessThan(1);
    }
  },
};

const typedWhileSending = fn();

/** Sending: Send is busy, the words stay where they are and can't be changed until it answers. */
export const Sending: Story = {
  args: {} as never,
  render: () => <Pair text={WRITTEN} sending onTextChange={typedWhileSending} />,
  play: async ({ canvasElement }) => {
    for (const q of pairQuads(canvasElement)) {
      const d = within(await dialogIn(q));
      const send = d.getByRole('button', { name: /Send/, hidden: true });
      await expect(send).toHaveAttribute('aria-busy', 'true');
      await expect(send).toHaveAttribute('aria-disabled', 'true');
      await expect(fieldIn(q)).toHaveValue(WRITTEN);
      await expect(fieldIn(q)).toHaveAttribute('readonly');
    }
    // The quad opened last holds the modal focus; type into its field.
    const field = fieldIn(must(pairQuads(canvasElement).at(-1)));
    await userEvent.click(field);
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard(' and more');
    await expect(typedWhileSending).not.toHaveBeenCalled();
    await expect(field).toHaveValue(WRITTEN);
  },
};

const hazard = fn();

/** On a lake's page: the second line, and its link to that page's hazard flow. */
export const OnALake: Story = {
  args: {} as never,
  render: () => (
    <Pair hazardHref="/water/mascoma?tab=reports&act=hazard" onHazard={(href) => hazard(href)} />
  ),
  play: async ({ canvasElement }) => {
    for (const q of pairQuads(canvasElement)) {
      const d = within(await dialogIn(q));
      const line = must(q.querySelector<HTMLElement>('[data-slot="feedback-hazard"]'));
      await expect(line.textContent).toBe(
        'Seen something dangerous on the ice? Report a hazard so other skaters see it too.',
      );
      const link = d.getByRole('link', { name: 'Report a hazard', hidden: true });
      await expect(link).toHaveAttribute('href', '/water/mascoma?tab=reports&act=hazard');
    }
    const first = must(pairQuads(canvasElement)[0]);
    await userEvent.click(
      within(first).getByRole('link', { name: 'Report a hazard', hidden: true }),
    );
    await expect(hazard).toHaveBeenCalledWith('/water/mascoma?tab=reports&act=hazard');
  },
};

const sent = fn();

/**
 * The keyboard, on a lake's page: focus lands in the words (past the link above them), Tab walks
 * Cancel then Send, Shift+Tab from the words reaches the link, and Esc closes.
 */
export const Keyboard: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    return (
      <div className="flex h-[30rem] items-start p-(--space-4)">
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <FeedbackDialog
          {...BASE}
          open={open}
          onOpenChange={setOpen}
          text={text}
          onTextChange={setText}
          onSend={() => sent(text)}
          hazardHref="/water/mascoma?act=hazard"
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const opener = within(canvasElement).getByRole('button', { name: 'Open' });
    opener.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-attr="feedback-dialog"]')),
    );
    const d = within(dialog);
    const field = d.getByRole('textbox', { name: 'Your feedback' });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard('Hello{Enter}there');
    // Enter is a new line in the words, never a send.
    await expect(field).toHaveValue('Hello\nthere');
    await expect(sent).not.toHaveBeenCalled();
    await userEvent.tab();
    await expect(d.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.tab();
    const send = d.getByRole('button', { name: 'Send' });
    await expect(send).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(sent).toHaveBeenCalledWith('Hello\nthere');
    field.focus();
    await userEvent.tab({ shift: true });
    await expect(d.getByRole('link', { name: 'Report a hazard' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('[data-attr="feedback-dialog"]')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  },
};
