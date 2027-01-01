import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test';

import {
  AlertDialog,
  AlertDialogAction,
  type AlertDialogActionProps,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogError,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogReason,
  AlertDialogTitle,
  AlertDialogTrigger,
} from './alert-dialog';
import { Button } from './button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog';
import { Field, FieldLabel, Input } from './input';
import { computedColor, JUNCTION_TOLERANCE_PX, resolvePx, sameColor } from './measure';
import {
  closeWithEscape,
  must,
  openWith,
  phoneScreen,
  realKeyboard,
  useQuadOpen,
} from './storyKit';

const meta = {
  title: 'Kit/AlertDialog',
  component: AlertDialog,
  tags: ['autodocs'],
} satisfies Meta<typeof AlertDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const popup = (root: ParentNode = document) =>
  root.querySelector<HTMLElement>('[data-slot="alert-dialog-content"]');
const scrim = () => document.querySelector<HTMLElement>('[data-slot="alert-dialog-scrim"]');
const part = (root: Element, slot: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${slot}"]`));
const action = (dialog: HTMLElement) => part(dialog, 'alert-dialog-action');

/** What the confirm handlers below received, for the stories to check. */
const confirmed = fn();

type ReasonDialogProps = {
  trigger: string;
  title: string;
  description: string;
  verb: string;
  destructive?: boolean;
  defaultReason?: string;
  armFor?: number;
  container?: HTMLElement | null;
  /** Extra fields over the reason, and whether they're complete. */
  extra?: (ready: (ok: boolean) => void) => ReactNode;
  error?: ReactNode;
  /** A caller's own key handler on the action. */
  onActionKeyDown?: AlertDialogActionProps['onKeyDown'];
};

/** The reason dialog as the console uses it: a question, a reason, Cancel and the one action. */
function ReasonDialog({
  trigger,
  title,
  description,
  verb,
  destructive,
  defaultReason = '',
  armFor,
  container,
  extra,
  error,
  onActionKeyDown,
}: ReasonDialogProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(defaultReason);
  const [extraReady, setExtraReady] = useState(extra === undefined);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant={destructive ? 'danger' : 'outline'} />}>
        {trigger}
      </AlertDialogTrigger>
      <AlertDialogContent container={container}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          {error}
          {extra?.(setExtraReady)}
          <AlertDialogReason
            label="Reason · audit log and the author"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive={destructive}
            armFor={armFor}
            waiting={reason.trim() === '' || !extraReady}
            onKeyDown={onActionKeyDown}
            onClick={() => {
              confirmed(reason);
              setOpen(false);
            }}
          >
            {verb}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const HIDE = {
  trigger: 'Hide',
  title: 'Hide this report?',
  description:
    'It leaves every public surface. The author still sees it, with your reason. Undo from the toast or History.',
  verb: 'Hide',
} as const;

const REMOVE = {
  trigger: 'Remove',
  title: 'Remove this report?',
  description:
    'Removed reports leave storage after 30 days unless restored. This one has 3 photos and 2 comments.',
  verb: 'Remove',
  destructive: true,
  defaultReason: 'Duplicate of the 4 Oct report, same photos.',
} as const;

/**
 * A reason, required. The action waits (inert) until the reason holds something; the box brightens
 * to `fg2` on focus, never the bright ink. A press on the scrim doesn't dismiss it; ⌘⏎ confirms.
 */
export const ReasonRequired: Story = {
  render: () => <ReasonDialog {...HIDE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Hide' }));
    const dialog = await waitFor(() => must(popup()));
    await expect(dialog).toHaveAttribute('role', 'alertdialog');
    await expect(dialog).toHaveAccessibleName('Hide this report?');
    await expect(action(dialog)).toBeDisabled();
    await expect(action(dialog)).toHaveAttribute('aria-keyshortcuts', 'Meta+Enter Control+Enter');
    // No ×: Cancel and the action are the only ways out, besides Esc.
    await expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Cancel', 'Hide⌘⏎']);

    const box = within(dialog).getByRole('textbox', { name: /Reason/ });
    await userEvent.click(box);
    // Resolved outside `waitFor`: the probe it appends is a mutation, which would re-run the
    // callback forever.
    const focusEdge = computedColor(box, 'var(--fg2)');
    await waitFor(() => expect(getComputedStyle(box).borderTopColor).toEqual(sameColor(focusEdge)));
    await expect(getComputedStyle(box).borderTopColor).not.toEqual(
      sameColor(computedColor(box, 'var(--fg)')),
    );
    await expect(getComputedStyle(box).borderRadius).toBe('0px');

    // ⌘⏎ on a waiting action does nothing.
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect(confirmed).not.toHaveBeenCalled();

    await userEvent.type(box, 'Same claim as the hidden 4 Oct report.');
    await expect(action(dialog)).toBeEnabled();

    // The scrim doesn't dismiss a reason dialog.
    await userEvent.click(must(scrim()));
    await expect(popup()).not.toBeNull();

    // From anywhere inside the dialog (Ctrl for a keyboard without ⌘).
    await userEvent.click(box);
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect(confirmed).toHaveBeenCalledWith('Same claim as the hidden 4 Oct report.');
    await waitFor(() => expect(popup()).toBeNull());
  },
};

/** Esc and Cancel close it without acting. */
export const Dismiss: Story = {
  render: () => <ReasonDialog {...HIDE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Hide' });
    await userEvent.click(trigger);
    await waitFor(() => expect(popup()).not.toBeNull());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(popup()).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.click(trigger);
    await userEvent.click(within(must(popup())).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(popup()).toBeNull());
    await expect(confirmed).not.toHaveBeenCalled();
  },
};

/**
 * Destructive: never red at rest. The first press arms it — red label and dots, "· again", and the
 * foot says how to finish; the second press acts.
 */
export const DestructiveTwoPress: Story = {
  render: () => <ReasonDialog {...REMOVE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    await expect(remove).toBeEnabled();
    await expect(remove).not.toHaveAttribute('data-armed');
    const bad = computedColor(remove, 'var(--bad)');
    await expect(getComputedStyle(remove).color).not.toEqual(sameColor(bad));
    await expect(part(dialog, 'dialog-note').textContent).toBe('');

    await userEvent.click(remove);
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(remove).toHaveAttribute('data-armed');
    await expect(remove).toHaveTextContent('Remove · again');
    await waitFor(() => expect(getComputedStyle(remove).color).toEqual(sameColor(bad)));
    await expect(part(dialog, 'dialog-note')).toHaveTextContent('Press again within 10 s');
    await expect(part(dialog, 'alert-dialog-said')).toHaveTextContent('Press again within 10 s');

    await userEvent.click(remove);
    await expect(confirmed).toHaveBeenCalledWith(REMOVE.defaultReason);
    await waitFor(() => expect(popup()).toBeNull());
  },
};

const ARMED = 'Press again within 10 s';

/**
 * What's pressed stays where it was: at rest, armed and lapsed, the action and Cancel are in one place, so
 * a second press where the first was is the action's. On a phone, where the dialog is centered over a
 * stacked foot, a line more in it once moved the action up and Cancel under the finger.
 */
const holdsStill = (verb: string, screen?: [number, number]): Story => ({
  // The screen's size and touch come from the browser, which only the story tests hold.
  ...(screen ? { tags: ['!dev'] } : {}),
  globals: { surface: 'skater', mode: 'light' },
  render: () => <ReasonDialog {...REMOVE} verb={verb} armFor={400} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    if (screen) await phoneScreen(...screen);
    await openWith(canvasElement, REMOVE.trigger);
    const dialog = await waitFor(() => must(popup()));
    await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
    const act = action(dialog);
    const boxes = () =>
      [act, part(dialog, 'alert-dialog-cancel'), dialog].map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { left, top, right, bottom };
      });
    const same = async (was: ReturnType<typeof boxes>) => {
      for (const [i, now] of boxes().entries())
        for (const side of ['left', 'top', 'right', 'bottom'] as const)
          await expect(Math.abs(now[side] - must(was[i])[side])).toBeLessThan(1);
    };
    const rest = boxes();
    const low = must(rest[0]).bottom - 3;
    const middle = (must(rest[0]).left + must(rest[0]).right) / 2;
    await userEvent.click(act);
    await expect(act).toHaveAttribute('data-armed');
    await same(rest);
    // On one line, over nothing: beside the buttons it was four short ones.
    const note = part(dialog, 'dialog-note');
    const said = must(
      [...note.querySelectorAll('span')].filter((s) => s.textContent === ARMED).at(-1),
    );
    const words = document.createRange();
    words.selectNodeContents(said);
    await expect(words.getClientRects()).toHaveLength(1);
    await expect(act.contains(document.elementFromPoint(middle, low))).toBe(true);
    await waitFor(() => expect(act).not.toHaveAttribute('data-armed'), { timeout: 2000 });
    await expect(part(dialog, 'dialog-note')).toHaveTextContent('Nothing’s changed.');
    await same(rest);
    await closeWithEscape(popup);
  },
});
export const HoldsStill: Story = holdsStill('Remove');
export const HoldsStillOnAPhone: Story = holdsStill('Remove hazard', [390, 844]);
export const HoldsStillOnASmallPhone: Story = holdsStill(
  'Remove every one of these hazards',
  [320, 568],
);

/** A destructive dialog with a choice that widens what it does, its key given or not. */
function WideningDialog({ keyed }: { keyed: boolean }) {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="danger" />}>Remove</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {wide ? 'Remove all three reports?' : 'Remove this report?'}
          </AlertDialogTitle>
          <AlertDialogDescription>They leave storage after 30 days.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <Button variant="outline" onClick={() => setWide((w) => !w)}>
            Widen
          </Button>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive
            {...(keyed ? { armedFor: wide ? 'wide' : 'one' } : {})}
            onClick={() => {
              confirmed(wide ? 'wide' : 'one');
              setOpen(false);
            }}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Armed, then widened: with `armedFor`, the change lapses the arming, so the next press only arms
 * again and the one after acts on what is now shown.
 */
export const ArmedForChangeDisarms: Story = {
  render: () => <WideningDialog keyed />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    await userEvent.click(action(dialog));
    await waitFor(() => expect(action(dialog)).toHaveAttribute('data-armed'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Widen' }));
    // Well inside the 3 s arm window, so the lapse can't be what disarmed it.
    await waitFor(() => expect(action(dialog)).not.toHaveAttribute('data-armed'), { timeout: 500 });
    await userEvent.click(action(dialog));
    await expect(confirmed).not.toHaveBeenCalled();
    await waitFor(() => expect(action(dialog)).toHaveAttribute('data-armed'));
    await userEvent.click(action(dialog));
    await expect(confirmed).toHaveBeenCalledWith('wide');
  },
};

/** With no `armedFor`, a change in the body leaves the arming as it was. */
export const NoArmedForKeepsArm: Story = {
  render: () => <WideningDialog keyed={false} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    await userEvent.click(action(dialog));
    await waitFor(() => expect(action(dialog)).toHaveAttribute('data-armed'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Widen' }));
    await expect(action(dialog)).toHaveAttribute('data-armed');
    await userEvent.click(action(dialog));
    await expect(confirmed).toHaveBeenCalledWith('wide');
  },
};

/**
 * A held ⌘⏎ is one press: the keyboard's repeats neither arm nor confirm, so holding it arms a
 * destructive action and stops there; a second, deliberate press confirms.
 */
export const HeldShortcutArmsOnly: Story = {
  render: () => <ReasonDialog {...REMOVE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    const chord = (repeat: boolean) =>
      fireEvent.keyDown(dialog, { key: 'Enter', ctrlKey: true, repeat });
    // A repeat alone (its first keydown landed elsewhere) does nothing — and is cancelled, so it
    // reaches nothing else either.
    await expect(chord(true)).toBe(false);
    await expect(remove).not.toHaveAttribute('data-armed');
    // Pressed and held: the first keydown arms, and the repeats that follow don't confirm.
    chord(false);
    await waitFor(() => expect(remove).toHaveAttribute('data-armed'));
    for (let n = 0; n < 3; n++) await expect(chord(true)).toBe(false);
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(remove).toHaveAttribute('data-armed');
    await expect(popup()).not.toBeNull();
    // A repeat on anything else in the dialog is cancelled too — Cancel, the reason — so a held
    // chord presses nothing that has focus.
    for (const target of [
      within(dialog).getByRole('button', { name: 'Cancel' }),
      within(dialog).getByRole('textbox'),
    ]) {
      const repeat = { key: 'Enter', ctrlKey: true, repeat: true };
      await expect(fireEvent.keyDown(target, repeat)).toBe(false);
    }
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(popup()).not.toBeNull();
    // Let go and pressed again: that confirms.
    chord(false);
    await expect(confirmed).toHaveBeenCalledWith(REMOVE.defaultReason);
    await waitFor(() => expect(popup()).toBeNull());
  },
};

/**
 * The same held ⌘⏎ with the action itself focused, on the real keyboard: the first keydown arms,
 * and every repeat is cancelled before it can reach the button — Firefox presses a focused button
 * on each repeated Ctrl+⏎, and a repeat left alone would confirm. (Chromium never presses a button
 * on Ctrl+⏎, so there the cancelled repeat is what shows it.) Let go and pressed again: that
 * confirms.
 */
export const HeldShortcutOnTheAction: Story = {
  tags: ['!dev'],
  render: () => <ReasonDialog {...REMOVE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    remove.focus();
    await expect(remove).toHaveFocus();

    await realKeyboard().press('{Control>}{Enter>6}{/Control}');
    await waitFor(() => expect(remove).toHaveAttribute('data-armed'));
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(popup()).not.toBeNull();

    // Each repeat, sent to the focused action, comes back cancelled (`fireEvent` answers whether
    // the event went uncancelled).
    for (const ctrlKey of [true, false]) {
      const repeat = { key: 'Enter', ctrlKey, metaKey: !ctrlKey, repeat: true };
      await expect(fireEvent.keyDown(remove, repeat)).toBe(false);
    }
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(remove).toHaveAttribute('data-armed');

    await realKeyboard().press('{Control>}{Enter}{/Control}');
    await expect(confirmed).toHaveBeenCalledWith(REMOVE.defaultReason);
    await waitFor(() => expect(popup()).toBeNull());
  },
};

/**
 * A held ⏎ on the focused action is one press, too: every browser presses a focused button again
 * on each repeat, so without this the first would arm and the second confirm. Held, it arms and
 * stops there; let go and pressed again, it confirms. (A held Space presses once, on its keyup.)
 */
export const HeldEnterOnTheAction: Story = {
  tags: ['!dev'],
  render: () => <ReasonDialog {...REMOVE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    remove.focus();
    await expect(remove).toHaveFocus();

    await realKeyboard().press('{Enter>6}');
    await waitFor(() => expect(remove).toHaveAttribute('data-armed'));
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(popup()).not.toBeNull();
    for (const shiftKey of [false, true]) {
      await expect(fireEvent.keyDown(remove, { key: 'Enter', shiftKey, repeat: true })).toBe(false);
    }
    // A first keydown is never cancelled: it's a press.
    await expect(fireEvent.keyDown(remove, { key: 'Enter' })).toBe(true);

    await realKeyboard().press('{Enter}');
    await expect(confirmed).toHaveBeenCalledWith(REMOVE.defaultReason);
    await waitFor(() => expect(popup()).toBeNull());

    // The keypad's ⏎ is the same key ('Enter', from the code 'NumpadEnter'), held the same way.
    confirmed.mockClear();
    await openWith(canvasElement, 'Remove');
    const again = action(await waitFor(() => must(popup())));
    again.focus();
    await expect(again).toHaveFocus();
    await realKeyboard().press('{NumpadEnter>6}');
    await waitFor(() => expect(again).toHaveAttribute('data-armed'));
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(popup()).not.toBeNull();
    await closeWithEscape(popup);
  },
};

/**
 * The action cancels its own repeated chord, not only the dialog: a caller whose handler on the
 * action stops the keydown short of the dialog still can't have a held ⌘⏎ press it again.
 */
export const HeldShortcutPastAStoppedAction: Story = {
  render: () => <ReasonDialog {...REMOVE} onActionKeyDown={(event) => event.stopPropagation()} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    for (const ctrlKey of [true, false]) {
      const repeat = { key: 'Enter', ctrlKey, metaKey: !ctrlKey, repeat: true };
      await expect(fireEvent.keyDown(remove, repeat)).toBe(false);
    }
    await expect(confirmed).not.toHaveBeenCalled();
    await closeWithEscape(popup);
  },
};

/** The armed window lapses on its own, and clearing the reason disarms at once. */
export const ArmLapses: Story = {
  render: () => <ReasonDialog {...REMOVE} armFor={300} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    await userEvent.click(remove);
    await expect(remove).toHaveAttribute('data-armed');
    await waitFor(() => expect(remove).not.toHaveAttribute('data-armed'), { timeout: 2000 });
    // Said, on the foot and out loud: a button that went quiet looks as if it had worked.
    await expect(part(dialog, 'dialog-note')).toHaveTextContent('Nothing’s changed.');
    await expect(part(dialog, 'alert-dialog-said')).toHaveTextContent('Nothing’s changed.');

    await userEvent.click(remove);
    await expect(remove).toHaveAttribute('data-armed');
    await userEvent.clear(within(dialog).getByRole('textbox'));
    await expect(remove).not.toHaveAttribute('data-armed');
    await expect(remove).toBeDisabled();
    await expect(confirmed).not.toHaveBeenCalled();
    await closeWithEscape(popup);
  },
};

/**
 * A cancelled arm doesn't come back: arm Remove, Cancel, reopen — the action is at rest again, and
 * its first press arms instead of acting.
 */
export const CancelDisarms: Story = {
  render: () => <ReasonDialog {...REMOVE} />,
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Remove');
    const first = await waitFor(() => must(popup()));
    await userEvent.click(action(first));
    await expect(action(first)).toHaveAttribute('data-armed');
    await userEvent.click(within(first).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(popup()).toBeNull());

    await openWith(canvasElement, 'Remove');
    const dialog = await waitFor(() => must(popup()));
    const remove = action(dialog);
    await expect(remove).not.toHaveAttribute('data-armed');
    await expect(part(dialog, 'dialog-note').textContent).toBe('');
    await userEvent.click(remove);
    await expect(confirmed).not.toHaveBeenCalled();
    await expect(remove).toHaveAttribute('data-armed');
    await closeWithEscape(popup);
  },
};

/** Typed confirmation, for what resets a season: the action waits for the word and the reason. */
export const TypedConfirmation: Story = {
  render: () => (
    <ReasonDialog
      trigger="Reset"
      title="Reset this watch?"
      description="Winter 2026–27 is re-detected from tonight with settings v4. The old record is kept as superseded and the staff emails don't resend."
      verb="Reset the watch"
      defaultReason="Thresholds tuned with Matt; v3 opened the watch a week early."
      extra={(ready) => (
        <Field>
          <FieldLabel>Type reset to confirm</FieldLabel>
          <Input autoComplete="off" onChange={(e) => ready(e.target.value === 'reset')} />
        </Field>
      )}
    />
  ),
  beforeEach: () => confirmed.mockClear(),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Reset');
    const dialog = await waitFor(() => must(popup()));
    const word = within(dialog).getByRole('textbox', { name: 'Type reset to confirm' });
    await userEvent.type(word, 'rese');
    await expect(action(dialog)).toBeDisabled();
    await userEvent.type(word, 't');
    await expect(action(dialog)).toBeEnabled();
    await closeWithEscape(popup);
  },
};

/** The server said no: the refusal leads the body, a red rule at its left; the reason is kept. */
export const ServerRefused: Story = {
  render: () => (
    <ReasonDialog
      trigger="Take off the map"
      title="Take Mascoma Lake off the map?"
      description="Landowner request."
      verb="Try again"
      defaultReason="Owner asked by email, 12 Oct."
      error={
        <AlertDialogError>
          Sarah set Mascoma Lake dormant at 14:41, after you opened this. Look at her note, then try
          again or undo hers.
        </AlertDialogError>
      }
    />
  ),
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Take off the map');
    const dialog = await waitFor(() => must(popup()));
    const error = within(dialog).getByRole('alert');
    await expect(error).toHaveTextContent(/^Not saved\. Sarah set/);
    const style = getComputedStyle(error);
    await expect(style.borderLeftColor).toEqual(sameColor(computedColor(error, 'var(--bad)')));
    await expect(parseFloat(style.borderLeftWidth)).toBe(resolvePx(error, 'var(--stroke-note)'));
    await expect(style.borderTopWidth).toBe('0px');
    await expect(within(dialog).getByRole('textbox')).toHaveValue('Owner asked by email, 12 Oct.');
    await closeWithEscape(popup);
  },
};

/**
 * The junctions: head, body and foot pad by the gutter; the question sits `space-1_5` over the
 * words; the reason's kicker `space-2` over its box. The scrim is the token, no blur.
 */
export const JunctionOpen: Story = {
  render: () => <ReasonDialog {...HIDE} />,
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, 'Hide');
    const dialog = await waitFor(() => must(popup()));
    await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
    const near = (a: number, b: number) =>
      expect(Math.abs(a - b)).toBeLessThanOrEqual(JUNCTION_TOLERANCE_PX);
    const box = dialog.getBoundingClientRect();
    const edge = resolvePx(dialog, 'var(--stroke-hair)');
    const gutter = resolvePx(dialog, 'var(--gap-gutter)');
    const title = part(dialog, 'alert-dialog-title').getBoundingClientRect();
    const words = part(dialog, 'alert-dialog-description').getBoundingClientRect();
    await near(title.left - box.left - edge, gutter);
    await near(words.top - title.bottom, resolvePx(dialog, 'var(--space-1_5)'));
    const reason = part(dialog, 'alert-dialog-reason');
    const label = must(reason.querySelector('label')).getBoundingClientRect();
    const field = must(reason.querySelector('textarea')).getBoundingClientRect();
    await near(field.top - label.bottom, resolvePx(dialog, 'var(--space-2)'));
    await near(field.left - box.left - edge, gutter);
    await near(box.right - edge - action(dialog).getBoundingClientRect().right, gutter);
    // The question is sentence case, not a kicker.
    await expect(getComputedStyle(part(dialog, 'alert-dialog-title')).textTransform).toBe('none');
    const dim = must(scrim());
    await expect(getComputedStyle(dim).backgroundColor).toEqual(
      sameColor(computedColor(dim, 'var(--scrim)')),
    );
    await expect(getComputedStyle(dim).backdropFilter).toBe('none');
    await closeWithEscape(popup);
  },
};

/**
 * `layer="top"`: a question raised while a viewer is up. A viewer sits above an ordinary dialog's
 * layer, so on the default one the question would open unseen behind it. Nested in the viewer, it
 * still draws its own scrim — over the viewer, under the question.
 */
export const TopLayer: Story = {
  render: () => (
    <Dialog open>
      <DialogContent size="viewer">
        <DialogTitle>A viewer</DialogTitle>
        <AlertDialog open>
          <AlertDialogContent layer="top">
            <AlertDialogHeader>
              <AlertDialogTitle>Leave without posting?</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel />
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    const dialog = await within(document.body).findByRole('alertdialog');
    await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
    const box = dialog.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(dialog.contains(hit)).toBe(true);
    // The viewer's corner, its title, is under the question's scrim.
    const viewer = must(document.querySelector<HTMLElement>('[data-slot="dialog-content"]'));
    const corner = viewer.getBoundingClientRect();
    await waitFor(() =>
      expect(document.elementFromPoint(corner.left + 8, corner.top + 8)).toBe(scrim()),
    );
  },
};

/**
 * Four modal alert dialogs open at once would trap focus against each other, forever. The four-up
 * only shows the face, so each quad mounts the same content under a non-modal Dialog root (an
 * alert dialog's parts are Base UI's dialog parts).
 */
function QuadReason(): ReactNode {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const quad = useQuadOpen(frame);
  return (
    <div ref={setFrame} className="relative h-[26rem]">
      {frame !== null && (
        <Dialog {...quad} modal={false}>
          <DialogTrigger render={<Button variant="danger" />}>{REMOVE.trigger}</DialogTrigger>
          <AlertDialogContent container={frame}>
            <AlertDialogHeader>
              <AlertDialogTitle>{REMOVE.title}</AlertDialogTitle>
              <AlertDialogDescription>{REMOVE.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody>
              <AlertDialogReason defaultValue={REMOVE.defaultReason} />
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel />
              <AlertDialogAction destructive>{REMOVE.verb}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </Dialog>
      )}
    </div>
  );
}

/**
 * Open in all four maps (each quad's Remove opens its own): the console's is denser, and the armed
 * red is each map's own.
 */
export const FourUp: Story = {
  render: () => <QuadReason />,
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    const sizes: Record<string, number[]> = { admin: [], skater: [] };
    for (const q of quads) await userEvent.click(within(q).getByRole('button', { name: 'Remove' }));
    for (const q of quads) {
      const dialog = await waitFor(() => must(popup(q)));
      sizes[must(q.dataset.surface)]?.push(
        parseFloat(getComputedStyle(part(dialog, 'alert-dialog-title')).fontSize),
      );
    }
    await expect(Math.max(...(sizes.admin ?? []))).toBeLessThan(Math.min(...(sizes.skater ?? [])));
  },
};
