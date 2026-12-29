import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test';

import { onHeldEntry, pagesIn, pressBack, StoryRouter } from '../skater/panels/storyRouter';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogTrigger,
} from './alert-dialog';
import { Button } from './button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog';
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from './drawer';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { InfoTip } from './info-tip';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from './sheet';

/**
 * Back on a phone, over each thing the kit opens: it closes that, and the page is still there. The
 * kit does it (`overlay-back`), so nothing here asks for it.
 */
const meta = {
  title: 'Overlays/Back closes it',
  tags: ['!dev'],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const press = (name: string) => <Button>{name}</Button>;

const OVERLAYS: Record<string, ReactNode> = {
  Dialog: (
    <Dialog>
      <DialogTrigger render={press('Dialog')} />
      <DialogContent>
        <DialogTitle>Opened</DialogTitle>
      </DialogContent>
    </Dialog>
  ),
  Question: (
    <AlertDialog>
      <AlertDialogTrigger render={press('Question')} />
      <AlertDialogContent>
        <AlertDialogTitle>Opened</AlertDialogTitle>
      </AlertDialogContent>
    </AlertDialog>
  ),
  Sheet: (
    <Sheet>
      <SheetTrigger render={press('Sheet')} />
      <SheetContent>
        <SheetTitle>Opened</SheetTitle>
      </SheetContent>
    </Sheet>
  ),
  Drawer: (
    <Drawer>
      <DrawerTrigger render={press('Drawer')} />
      <DrawerContent>
        <DrawerTitle>Opened</DrawerTitle>
      </DrawerContent>
    </Drawer>
  ),
  Popover: (
    <Popover>
      <PopoverTrigger render={press('Popover')} />
      <PopoverContent>Opened</PopoverContent>
    </Popover>
  ),
  Menu: (
    <DropdownMenu>
      <DropdownMenuTrigger render={press('Menu')} />
      <DropdownMenuContent>
        <DropdownMenuItem>Opened</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  Select: (
    <Select items={{ a: 'Select', b: 'Opened' }} defaultValue="a">
      <SelectTrigger aria-label="Select">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="a">Select</SelectItem>
        <SelectItem value="b">Opened</SelectItem>
      </SelectContent>
    </Select>
  ),
  Tip: <InfoTip content="Opened">Tip</InfoTip>,
};

/** A select keeps its list in the page once it's been opened, unseen. */
const showing = () => screen.queryAllByText('Opened').some((said) => said.checkVisibility());
const isOpen = () => waitFor(() => expect(showing()).toBe(true));
const isShut = () => waitFor(() => expect(showing()).toBe(false));
const opener = (name: string) =>
  screen.findByRole(name === 'Select' ? 'combobox' : 'button', { name });

/** Each one, nobody holding it open from outside: opened, Back; opened, put away, Back leaves. */
export const EveryOverlay: Story = {
  render: () => (
    <StoryRouter back>
      <div className="flex flex-wrap items-center gap-(--space-3) p-(--space-4)">
        {Object.entries(OVERLAYS).map(([name, overlay]) => (
          <div key={name}>{overlay}</div>
        ))}
      </div>
    </StoryRouter>
  ),
  play: async () => {
    await opener('Dialog');
    const page = pagesIn();
    for (const name of Object.keys(OVERLAYS)) {
      await userEvent.click(await opener(name));
      await isOpen();
      pressBack();
      await isShut();
      await expect(pagesIn()).toBe(page);

      await userEvent.click(await opener(name));
      await isOpen();
      await userEvent.keyboard('{Escape}');
      await isShut();
      await expect(pagesIn()).toBe(page);
    }
    // Nothing left behind by any of them.
    pressBack();
    await waitFor(() => expect(pagesIn()).toBe(page - 1));
  },
};

const left = fn();

/** A form that asks before it drops what was typed, with a list open inside it. */
function Guarded() {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : setAsking(true))}>
      <DialogTrigger render={press('Form')} />
      <DialogContent>
        <DialogTitle>The form</DialogTitle>
        {OVERLAYS.Select}
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogTitle>Drop it?</AlertDialogTitle>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

/** Back is Esc's equal: the top one only, and one that asks first still asks. */
export const TopOneFirst: Story = {
  render: () => (
    <StoryRouter back>
      <Guarded />
    </StoryRouter>
  ),
  play: async () => {
    await userEvent.click(await opener('Form'));
    await waitFor(() => expect(screen.getByText('The form')).toBeVisible());
    const page = pagesIn();
    await userEvent.click(await opener('Select'));
    await isOpen();
    pressBack();
    await isShut();
    await expect(screen.getByText('The form')).toBeVisible();

    pressBack();
    await waitFor(() => expect(screen.getByText('Drop it?')).toBeVisible());
    await expect(screen.getByText('The form')).toBeVisible();
    // Back again is "no, keep it".
    pressBack();
    await waitFor(() => expect(screen.queryByText('Drop it?')).toBeNull());
    await expect(screen.getByText('The form')).toBeVisible();
    await expect(pagesIn()).toBe(page);
    // Held again for the form that's still open, before the next story draws.
    await waitFor(() => expect(onHeldEntry()).toBe(true));
  },
};

/** One the address opened has an entry already: the page's own Back is its way out. */
export const OpenedByTheAddress: Story = {
  render: () => (
    <StoryRouter back>
      <Dialog open ownsAddress onOpenChange={left}>
        <DialogContent>
          <DialogTitle>Opened</DialogTitle>
        </DialogContent>
      </Dialog>
    </StoryRouter>
  ),
  play: async () => {
    left.mockClear();
    await isOpen();
    const page = pagesIn();
    pressBack();
    await waitFor(() => expect(pagesIn()).toBe(page - 1));
    await expect(left).not.toHaveBeenCalled();
  },
};
