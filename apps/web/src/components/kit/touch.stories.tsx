import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from './alert-dialog';
import { Button } from './button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './dialog';
import { Drawer, DrawerContent, DrawerTitle } from './drawer';
import { Field, FieldLabel, Input } from './input';
import { Kbd, KbdGroup, KbdHint } from './kbd';
import { MapModeBar, MapPane } from './map-controls';
import { NumberField } from './number-field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Sheet, SheetContent, SheetTitle } from './sheet';
import { must, phoneScreen, rootPx, settled } from './storyKit';
import { Switch } from './switch';
import { Textarea } from './textarea';
import { createToastManager, Toaster, toast } from './toast';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/**
 * What the kit does on a phone, measured on one: 320 px across (the narrowest in use) and worked by
 * a finger, which a narrow window alone isn't. The console never takes these sizes; `OnTheConsole`
 * holds it to that.
 */
const meta = {
  title: 'Kit/On a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const W = 320;
const H = 568;
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const px = (value: string) => Number.parseFloat(value);

/** Wholly on the screen, both ways. */
function onScreen(el: Element) {
  const box = el.getBoundingClientRect();
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(W);
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(H);
}

/** The buttons top to bottom, each the same full width, none of them cut. */
function stacked(foot: HTMLElement): string[] {
  const buttons = within(foot)
    .getAllByRole('button')
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const [first, ...rest] = buttons.map((b) => b.getBoundingClientRect());
  let above = must(first);
  for (const box of rest) {
    expect(box.top).toBeGreaterThan(above.bottom);
    expect(box.width).toBeCloseTo(above.width, 0);
    above = box;
  }
  for (const b of buttons) {
    onScreen(b);
    // A pixel for the tracking after the last letter.
    expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth + 1);
    expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(2.75 * rootPx() - 0.5);
  }
  return buttons.map((b) => (b.textContent ?? '').trim());
}

/** Two long labels side by side ran the first off the screen: here the action, then the way out. */
export const DialogFoot: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button />}>Open</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change your phone number</DialogTitle>
        </DialogHeader>
        <DialogBody>We’ll text a code to the new one.</DialogBody>
        <DialogFooter note="US and Canada only">
          <DialogClose render={<Button />}>Keep the number I have now</DialogClose>
          <Button variant="primary">Send a code to the new number and carry on</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open' }));
    const foot = await waitFor(() => must(slot('dialog-footer')));
    await settled(must(slot('dialog-content')));
    await waitFor(() => {
      expect(stacked(must(slot('dialog-footer')))).toEqual([
        'Send a code to the new number and carry on',
        'Keep the number I have now',
      ]);
    });
    onScreen(must(within(foot).getByText('US and Canada only')));
  },
};

/** A confirm the same, and its action still fits once a first press has armed it. */
export const ConfirmFoot: Story = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger render={<Button />}>Remove</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove this phone number?</AlertDialogTitle>
          <AlertDialogDescription>You’ll sign in with your email instead.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction destructive>Remove phone number from my account</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Remove' }));
    await waitFor(() => must(slot('dialog-footer')));
    await settled(must(slot('alert-dialog-content')));
    // The key it wears on a laptop isn't in the way.
    await expect(must(slot('kbd')).getBoundingClientRect().width).toBe(0);
    await waitFor(() => stacked(must(slot('dialog-footer'))));
    await userEvent.click(
      within(must(slot('dialog-footer'))).getByRole('button', { name: /Remove phone/ }),
    );
    await waitFor(() => {
      const labels = stacked(must(slot('dialog-footer')));
      expect(labels[0]).toMatch(/again$/);
      expect(labels[1]).toBe('Cancel');
    });
  },
};

/** A popup in a layer that passes presses through (the phone's lake drawer lies in one) takes its own. */
export const LiveInAPassThroughLayer: Story = {
  render: function Layer() {
    const [layer, setLayer] = useState<HTMLElement | null>(null);
    return (
      <>
        <Dialog>
          <DialogTrigger render={<Button />}>Open</DialogTrigger>
          <DialogContent container={layer}>
            <DialogHeader>
              <DialogTitle>Access problem</DialogTitle>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="primary" />}>Done</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <div ref={setLayer} className="pointer-events-none fixed inset-0" />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open' }));
    await waitFor(() => must(slot('dialog-content')));
    await settled(must(slot('dialog-content')));
    const done = within(must(slot('dialog-content'))).getByRole('button', { name: 'Done' });
    const box = done.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(done.contains(hit)).toBe(true);
    // Outside the dialog, the scrim takes the press, so it closes instead of reaching the page.
    await expect(document.elementFromPoint(4, 4)).toBe(slot('dialog-scrim'));
  },
};

/** No key to press, so no key drawn, nor the words that only explain one. */
export const NoKeys: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-(--space-4) p-(--space-4)">
      <Button>
        Search <Kbd>/</Kbd>
      </Button>
      <KbdGroup>
        <Kbd>⇧</Kbd>
        <Kbd>⏎</Kbd>
      </KbdGroup>
      <KbdHint>
        <Kbd>Esc</Kbd>
        Close
      </KbdHint>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const hints = () =>
      [...canvasElement.querySelectorAll('[data-slot^="kbd"]')].filter(
        (el) => el.getBoundingClientRect().width > 0,
      );
    // Drawn for a mouse and a keyboard, at any width.
    await expect(hints()).toHaveLength(6);
    await phoneScreen(W, H);
    await waitFor(() => expect(hints()).toHaveLength(0));
  },
};

function Controls({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-(--space-4) p-(--space-4)">
      <Button data-testid="btn">Save</Button>
      <Button size="sm" data-testid="btn-sm">
        Small
      </Button>
      <Button size="xs" data-testid="btn-xs">
        In a row
      </Button>
      <Switch aria-label="Push" data-testid="switch" />
      <Field>
        <FieldLabel>Town</FieldLabel>
        <Input />
      </Field>
      <Textarea aria-label="Bio" />
      <NumberField label="Thickness" unit="in" />
      {children}
    </div>
  );
}

const heightOf = (root: HTMLElement, id: string) =>
  within(root).getByTestId(id).getBoundingClientRect().height / rootPx();

/** Every size a finger presses, and every field at the 16 px iOS doesn't zoom into. */
export const Sizes: Story = {
  render: () => (
    <Controls>
      <Select defaultValue="30">
        <SelectTrigger aria-label="Within">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="30">30 min</SelectItem>
        </SelectContent>
      </Select>
    </Controls>
  ),
  play: async ({ canvasElement }) => {
    const before = heightOf(canvasElement, 'btn');
    await expect(before).toBeCloseTo(2.25, 2);
    await phoneScreen(W, H);
    await waitFor(() => expect(heightOf(canvasElement, 'btn')).toBeCloseTo(2.75, 2));
    await expect(heightOf(canvasElement, 'btn-sm')).toBeCloseTo(2.5, 2);
    await expect(heightOf(canvasElement, 'btn-xs')).toBeCloseTo(2.25, 2);
    const fields = [
      ...canvasElement.querySelectorAll('input:not([type]), input[type=text], textarea'),
    ].filter((el) => el.getBoundingClientRect().width > 8);
    await expect(fields.length).toBeGreaterThanOrEqual(3);
    for (const field of fields) {
      await expect(px(getComputedStyle(field).fontSize)).toBeGreaterThanOrEqual(rootPx());
    }
  },
};

/** On its side the phone is wider than `md`, and the finger is no smaller. */
export const SizesOnItsSide: Story = {
  render: () => <Controls />,
  play: async ({ canvasElement }) => {
    await phoneScreen(844, 390);
    await waitFor(() => expect(heightOf(canvasElement, 'btn')).toBeCloseTo(2.75, 2));
    await expect(heightOf(canvasElement, 'btn-sm')).toBeCloseTo(2.5, 2);
    await expect(heightOf(canvasElement, 'btn-xs')).toBeCloseTo(2.25, 2);
  },
};

/** A tablet is wide enough for the laptop's sizes, but iOS zooms into a small field there too. */
export const FieldsOnATablet: Story = {
  render: () => <Controls />,
  play: async ({ canvasElement }) => {
    await phoneScreen(1024, 768);
    const town = within(canvasElement).getByRole('textbox', { name: 'Town' });
    await waitFor(() => expect(px(getComputedStyle(town).fontSize)).toBe(rootPx()));
    await expect(heightOf(canvasElement, 'btn')).toBeCloseTo(2.25, 2);
  },
};

/** The console on the same phone: its own sizes, untouched. */
export const OnTheConsole: Story = {
  globals: { surface: 'admin', mode: 'dark' },
  render: () => <Controls />,
  play: async ({ canvasElement }) => {
    const read = () => ({
      sizes: ['btn', 'btn-sm', 'btn-xs', 'switch'].map((id) => heightOf(canvasElement, id)),
      fields: [...canvasElement.querySelectorAll('input, textarea')].map(
        (el) => getComputedStyle(el).fontSize,
      ),
    });
    const laptop = read();
    await expect(laptop.sizes.slice(0, 3)).toEqual([1.75, 1.5, 1.375]);
    await phoneScreen(W, H);
    await waitFor(() => expect(window.innerWidth).toBe(W));
    await expect(read()).toEqual(laptop);
  },
};

/** The same three buttons in a screen's column: with room for their words, and with text at twice its size. */
function Labels() {
  return (
    <div data-testid="column" className="flex flex-col items-start gap-(--space-4) p-(--space-5)">
      <Button className="h-[2.625rem] w-full">
        <span aria-hidden className="size-[1em] flex-none bg-fg3" />
        Continue with Google
      </Button>
      <Button size="sm">
        <span aria-hidden className="size-[1em] flex-none bg-fg3" />
        Sign out everywhere else
      </Button>
      <Button size="xs" variant="link">
        Create an account
      </Button>
    </div>
  );
}

const faces = (canvas: HTMLElement) =>
  [...must(canvas.querySelector('[data-testid="column"]')).children].map((el) => {
    const face = el.getBoundingClientRect();
    const label = must(el.querySelector('[data-slot="label"]')).getBoundingClientRect();
    return {
      width: face.width,
      height: face.height,
      inside:
        label.left >= face.left &&
        label.right <= face.right + 1 &&
        label.top >= face.top &&
        label.bottom <= face.bottom,
      onScreen: face.left >= 0 && face.right <= window.innerWidth,
    };
  });

/**
 * A label wider than its screen wraps and its button grows, for text at twice its size and a page
 * zoomed to 200%; at the usual size nothing about a button changes.
 */
export const LabelsWrapWhenTheyMust: Story = {
  render: () => <Labels />,
  play: async ({ canvasElement }) => {
    const root = document.documentElement;
    const laptop = faces(canvasElement).map((f) => f.height);
    await phoneScreen(390, 844);
    await waitFor(() => expect(window.innerWidth).toBe(390));
    // One line each, at the set heights: the first its own, the others the finger's.
    const once = faces(canvasElement);
    await expect(must(once[0]).height).toBe(must(laptop[0]));
    await expect(once.slice(1).map((f) => f.height)).toEqual(
      ['--size-btn-sm', '--size-btn-xs'].map((token) => {
        const el = must(canvasElement.querySelector('[data-slot="button"]'));
        return px(getComputedStyle(el).getPropertyValue(token)) * rootPx();
      }),
    );
    try {
      root.style.fontSize = '200%';
      for (const face of faces(canvasElement)) {
        await expect(face).toMatchObject({ inside: true, onScreen: true });
      }
      await expect(must(faces(canvasElement)[1]).height).toBeGreaterThan(must(once[1]).height * 2);
    } finally {
      root.style.fontSize = '';
    }
    await phoneScreen(195, 422);
    await waitFor(() => expect(window.innerWidth).toBe(195));
    for (const face of faces(canvasElement)) {
      await expect(face).toMatchObject({ inside: true, onScreen: true });
    }
  },
};

/** On the console a label keeps its one line and its set height, however narrow the window. */
export const ConsoleLabelsKeepOneLine: Story = {
  globals: { surface: 'admin', mode: 'dark' },
  render: () => <Labels />,
  play: async ({ canvasElement }) => {
    const read = () => faces(canvasElement).slice(1);
    const laptop = read();
    await phoneScreen(195, 422);
    await waitFor(() => expect(window.innerWidth).toBe(195));
    const phone = read();
    await expect(phone).toHaveLength(laptop.length);
    for (const [i, was] of laptop.entries()) {
      const face = must(phone[i]);
      await expect(face).toMatchObject({ height: was.height, inside: was.inside });
      // A pixel or so either way is the font's rounding at another scale, not a second line.
      await expect(Math.abs(face.width - was.width)).toBeLessThanOrEqual(2);
    }
  },
};

/**
 * On a touch screen a tip never opens on focus the page moved itself, whatever was typed before it;
 * a keyboard's Tab still opens it.
 */
export const TipsWaitForAKey: Story = {
  render: () => (
    <div className="p-(--space-10)">
      <Input aria-label="Search" />
      <Tooltip>
        <TooltipTrigger render={<Button />}>Settings</TooltipTrigger>
        <TooltipContent>Notification settings</TooltipContent>
      </Tooltip>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    await waitFor(() => expect(window.matchMedia('(pointer: coarse)').matches).toBe(true));
    const c = within(canvasElement);
    const search = c.getByRole('textbox', { name: 'Search' });
    await userEvent.type(search, 'ice');
    const trigger = c.getByRole('button', { name: 'Settings' });
    trigger.focus();
    await expect(trigger).toHaveFocus();
    // Focus opens a tip at once, so two frames on it would be here.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await expect(slot('tooltip-content')).toBeNull();
    await userEvent.click(search);
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await waitFor(() => expect(slot('tooltip-content')).toBeVisible());
  },
};

/** The toast stands over the phone's tab bar, and inside the screen. */
export const ToastOverTheTabs: Story = {
  render: function Docked() {
    const [manager] = useState(createToastManager);
    return (
      <>
        <Button
          onClick={() =>
            toast(
              {
                title: 'Couldn’t save that. You’ve reached today’s limit for new reports.',
                tone: 'bad',
              },
              manager,
            )
          }
        >
          Save
        </Button>
        <nav data-slot="tabs-stand-in" className="fixed inset-x-0 bottom-0 h-16 bg-raise" />
        <Toaster manager={manager} placement="edge" />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Save' }));
    await waitFor(() => must(slot('toast')));
    await settled(must(slot('toast')));
    await waitFor(() => {
      const box = must(slot('toast')).getBoundingClientRect();
      expect(box.bottom).toBeLessThan(must(slot('tabs-stand-in')).getBoundingClientRect().top);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(W);
    });
  },
};

/** A map mode with no Esc to press: a button that says what it does, and the whole instruction. */
export const MapMode: Story = {
  render: () => (
    <MapPane className="h-[20rem]">
      <MapModeBar mode="Hazard" step="Placing" onExit={() => {}} exitLabel="Cancel">
        Tap where the hazard is, then drag the pin until it sits right
      </MapModeBar>
    </MapPane>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(W, H);
    const exit = within(canvasElement).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(within(exit).getByText('Cancel')).toBeVisible());
    await expect(exit.getBoundingClientRect().height).toBeGreaterThanOrEqual(2.5 * rootPx() - 0.5);
    onScreen(exit);
    const line = must(slot('map-mode-bar-line'));
    await expect(line.scrollHeight).toBeLessThanOrEqual(line.clientHeight + 1);
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  },
};

/** The two questions a drawer or a sheet asks: one a press outside answers, one it doesn't. */
function Questions() {
  return (
    <div className="flex flex-col gap-(--space-3) p-(--space-4)">
      <Dialog>
        <DialogTrigger render={<Button />}>Flag</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Flag this report</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <AlertDialog>
              <AlertDialogTrigger render={<Button />}>Start over</AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Start over?</AlertDialogTitle>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </DialogBody>
        </DialogContent>
      </Dialog>
      <AlertDialog>
        <AlertDialogTrigger render={<Button />}>Delete</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this report?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The phone's page: an area the drawer or sheet is scoped to, over a tab bar it leaves live. */
function OverTheTabs({ children }: { children: (host: HTMLElement) => ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  return (
    <div className="fixed inset-0">
      <div className="absolute inset-x-0 top-0 bottom-16">
        <div ref={setHost} className="pointer-events-none absolute inset-0" />
        {host !== null && children(host)}
      </div>
      <nav
        data-slot="tabs-stand-in"
        className="fixed inset-x-0 bottom-0 z-(--z-raised) flex h-16 bg-bg"
      >
        <button type="button" className="flex-1">
          Latest
        </button>
      </nav>
    </div>
  );
}

const shown = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)].filter((el) =>
    el.checkVisibility(),
  );

/** The scrims that darken anything now: one that has stepped out from under another is still there. */
const dimming = () =>
  [...document.querySelectorAll<HTMLElement>('[data-slot$="-scrim"]')]
    .filter((el) => getComputedStyle(el).opacity !== '0')
    .map((el) => el.dataset.slot);

/** What a press lands on at the middle of the tab bar, then on `overlay`'s own trigger. */
const hits = (overlay: string, trigger: string) => {
  const tabs = must(slot('tabs-stand-in')).getBoundingClientRect();
  const button = within(must(slot(overlay)))
    .getByRole('button', { name: trigger, hidden: true })
    .getBoundingClientRect();
  return {
    tabs: document.elementFromPoint(tabs.left + tabs.width / 2, tabs.top + tabs.height / 2),
    trigger: document.elementFromPoint(button.left + 8, button.top + 8),
  };
};

/** The lake drawer: over the map, no scrim of its own, the page around it live. */
export const QuestionFromADrawer: Story = {
  render: () => (
    <OverTheTabs>
      {(host) => (
        <Drawer open modal={false}>
          <DrawerContent container={host} scrim={false}>
            <DrawerTitle>Mascoma Lake</DrawerTitle>
            <Questions />
          </DrawerContent>
        </Drawer>
      )}
    </OverTheTabs>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    const body = within(document.body);
    await userEvent.click(await body.findByRole('button', { name: 'Flag' }));
    await waitFor(() => expect(shown('dialog-scrim')).toHaveLength(1));
    await settled(must(slot('dialog-scrim')));
    const over = hits('drawer-content', 'Flag');
    await expect(over.tabs).toBe(slot('dialog-scrim'));
    // The drawer is dimmed with the rest: the scrim lies over it.
    await expect(over.trigger).toBe(slot('dialog-scrim'));
    // A question asked from that one dims nothing twice.
    await userEvent.click(body.getByRole('button', { name: 'Start over' }));
    await waitFor(() => must(slot('alert-dialog-content')));
    await waitFor(() => expect(dimming()).toEqual(['alert-dialog-scrim']));
    await userEvent.click(body.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(slot('alert-dialog-content')).toBeNull());
    await waitFor(() => expect(dimming()).toEqual(['dialog-scrim']));
    // A press on the tab bar closes the question, and does nothing else.
    await userEvent.click(must(slot('dialog-scrim')));
    await waitFor(() => expect(slot('dialog-content')).toBeNull());

    await userEvent.click(body.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(shown('alert-dialog-scrim')).toHaveLength(1));
    const confirm = hits('drawer-content', 'Delete');
    await expect(confirm.tabs).toBe(slot('alert-dialog-scrim'));
    await expect(confirm.trigger).toBe(slot('alert-dialog-scrim'));
  },
};

/**
 * A sheet scoped to the page (Latest's open report): a question from it dims the sheet and the whole
 * window with it, once, the bars the sheet left lit included.
 */
export const QuestionFromASheet: Story = {
  render: () => (
    <OverTheTabs>
      {(host) => (
        <Sheet open>
          <SheetContent container={host} size="md">
            <SheetTitle>Report</SheetTitle>
            <Questions />
          </SheetContent>
        </Sheet>
      )}
    </OverTheTabs>
  ),
  play: async () => {
    const body = within(document.body);
    const ask = async () => {
      await userEvent.click(await body.findByRole('button', { name: 'Flag' }));
      const scrim = await waitFor(() => must(slot('dialog-scrim')));
      await settled(scrim);
      const over = hits('sheet-content', 'Flag');
      await expect(over.tabs).toBe(slot('dialog-scrim'));
      await expect(over.trigger).toBe(slot('dialog-scrim'));
      await waitFor(() => expect(dimming()).toEqual(['dialog-scrim']));
      await expect(getComputedStyle(scrim).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
      // A press on the sheet closes the question and leaves the sheet.
      await userEvent.click(must(over.trigger));
      await waitFor(() => expect(slot('dialog-content')).toBeNull());
      await expect(slot('sheet-content')).not.toBeNull();
      await waitFor(() => expect(dimming()).toEqual(['sheet-scrim']));
    };
    await waitFor(() => expect(window.innerWidth).toBeGreaterThan(768));
    await ask();

    await phoneScreen(390, 844);
    await waitFor(() => expect(window.innerWidth).toBe(390));
    await ask();
  },
};
