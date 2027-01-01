import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, waitFor, within } from 'storybook/test';

import { Button } from './button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetTitle } from './sheet';
import {
  laptopScreen,
  phoneScreen,
  realFinger,
  realKeyboard,
  realPair,
  realPointer,
} from './storyKit';

/**
 * A double press, by a real finger and a real mouse, on what opens or closes a question or a sheet: the browser's
 * own events, with its own times on them (`double-press`).
 */
const meta = {
  title: 'Kit/Double press',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const body = within(document.body);
const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A phone that takes `ms` to draw this, and hears nothing meanwhile. */
function Slow({ ms }: { ms: number }) {
  useState(() => {
    const until = performance.now() + ms;
    while (performance.now() < until);
  });
  return null;
}

const sent = fn();

function Asks({ slow = 0 }: { slow?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-dvh items-end justify-center pb-(--space-4)">
      <Button onClick={() => setOpen(true)}>Flag</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <Slow ms={slow} />
          <DialogHeader>
            <DialogTitle>Flag this report</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={sent}>Send</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const staysOpen =
  (screen: () => Promise<void>, by: 'finger' | 'mouse'): NonNullable<Story['play']> =>
  async () => {
    await screen();
    for (const apart of [60, 200, 300, 400]) {
      await realPair()(middle(body.getByRole('button', { name: 'Flag' })), { by, apart });
      await body.findByRole('dialog', { name: 'Flag this report' });
      // Long enough for a close to have shown itself.
      await wait(600);
      await expect(body.getByRole('dialog'), `${apart} ms`).toHaveAttribute('data-open');
      await realKeyboard().press('{Escape}');
      await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
    }
  };

/** On a phone that takes most of a second to draw the question: the second tap is heard late, and is still one. */
export const OnASlowPhone: Story = {
  render: () => <Asks slow={600} />,
  play: staysOpen(() => phoneScreen(390, 844), 'finger'),
};
export const ByAMouse: Story = {
  render: () => <Asks slow={600} />,
  play: staysOpen(() => laptopScreen(1280, 700), 'mouse'),
};

/** Somebody who knows where they're going: the next press counts as soon as there's something to press. */
export const TheNextPressCounts: Story = {
  render: () => <Asks />,
  play: async () => {
    await phoneScreen(390, 844);
    sent.mockClear();
    const flag = middle(body.getByRole('button', { name: 'Flag' }));
    await realFinger()([flag]);
    const send = middle(await body.findByRole('button', { name: 'Send' }));
    await realKeyboard().press('{Escape}');
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
    const pressed: number[] = [];
    const time = (event: Event) => pressed.push(event.timeStamp);
    document.addEventListener('pointerdown', time, true);
    try {
      await realFinger()([flag]);
      await realFinger()([send]);
    } finally {
      document.removeEventListener('pointerdown', time, true);
    }
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    const [first = 0, second = 0] = pressed;
    await expect(second - first).toBeLessThan(500);
  },
};

const author = fn();

/** A slow double click on a card, where the sheet lands: it picks no word and follows no name. */
export const OntoASheet: Story = {
  render: function OntoASheet() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" className="h-dvh w-full" onClick={() => setOpen(true)}>
          The card
        </button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent>
            <SheetTitle>A report</SheetTitle>
            <button type="button" className="grow" onClick={author}>
              Who wrote it
            </button>
            <p className="m-0 grow">Gray ice by the bridge, and black past it.</p>
          </SheetContent>
        </Sheet>
      </>
    );
  },
  play: async () => {
    await laptopScreen(1280, 700);
    author.mockClear();
    await realPointer().press(body.getByRole('button', { name: 'The card' }));
    await wait(700);
    const text = body.getByText(/^Gray ice/).getBoundingClientRect();
    const spots = [
      middle(body.getByRole('button', { name: 'Who wrote it' })),
      // On its first word.
      { x: text.left + 12, y: text.top + 8 },
    ];
    for (const at of spots) {
      await realKeyboard().press('{Escape}');
      await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
      await realPair()(at, { by: 'mouse', apart: 400 });
      await wait(600);
      await expect(body.getByRole('dialog', { name: 'A report' })).toHaveAttribute('data-open');
      await expect(author).not.toHaveBeenCalled();
      await expect(String(getSelection())).toBe('');
    }
  },
};

const under = fn();

/** A double press on the scrim closes the sheet, and presses nothing of the page that's under it. */
const closesOnly =
  (screen: () => Promise<void>, by: 'finger' | 'mouse'): NonNullable<Story['play']> =>
  async () => {
    await screen();
    for (const apart of [60, 200, 400]) {
      under.mockClear();
      await realPointer().press(body.getByRole('button', { name: 'The page' }));
      await body.findByRole('dialog', { name: 'A report' });
      await expect(under).toHaveBeenCalledOnce();
      await wait(700);
      await realPair()({ x: 30, y: 400 }, { by, apart });
      await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
      await wait(600);
      await expect(body.queryByRole('dialog'), `${apart} ms`).toBeNull();
      await expect(under, `${apart} ms`).toHaveBeenCalledOnce();
    }
  };

function OverAPage({ slide }: { slide?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="h-dvh w-full"
        onClick={() => {
          under();
          setOpen(true);
        }}
      >
        The page
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          className="w-[calc(100%-60px)]"
          {...(slide && { style: { '--duration-slow': slide } as React.CSSProperties })}
        >
          <SheetTitle>A report</SheetTitle>
          <button type="button" className="h-40 w-40" onClick={author}>
            Who wrote it
          </button>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** A press in a sheet that's still sliding in, where a thing will be and isn't yet, neither closes it nor lands. */
const waitsForTheSlide =
  (screen: () => Promise<void>, by: 'finger' | 'mouse'): NonNullable<Story['play']> =>
  async () => {
    await screen();
    const spot = async () => middle(await body.findByRole('button', { name: 'Who wrote it' }));
    author.mockClear();
    await realPointer().press(body.getByRole('button', { name: 'The page' }));
    await body.findByRole('dialog', { name: 'A report' });
    await wait(1500);
    const there = await spot();
    // Once it's there, it's pressed like anything else.
    if (by === 'finger') await realFinger()([there]);
    else await realPointer().press(body.getByRole('button', { name: 'Who wrote it' }));
    await waitFor(() => expect(author).toHaveBeenCalledOnce());
    for (const at of [there, { x: 8, y: there.y }]) {
      for (const after of [100, 400, 700]) {
        await realKeyboard().press('{Escape}');
        await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
        author.mockClear();
        await realPointer().press(body.getByRole('button', { name: 'The page' }));
        const sheet = await body.findByRole('dialog', { name: 'A report' });
        await wait(after);
        const coming = sheet.getAnimations().some((a) => a.playState === 'running');
        if (by === 'finger') await realFinger()([at]);
        else await realPair()(at, { by, apart: 60 });
        // A busy machine can be past the slide by now, which is another thing.
        if (!coming || !sheet.getAnimations().some((a) => a.playState === 'running')) continue;
        await wait(1500);
        await expect(body.getByRole('dialog'), `${after} ms`).toHaveAttribute('data-open');
        await expect(author, `${after} ms`).not.toHaveBeenCalled();
      }
    }
  };

export const AsItSlidesIn: Story = {
  render: () => <OverAPage slide="1s" />,
  play: waitsForTheSlide(() => phoneScreen(390, 844), 'finger'),
};
export const AsItSlidesInByAMouse: Story = {
  render: () => <OverAPage slide="1s" />,
  play: waitsForTheSlide(() => laptopScreen(1280, 700), 'mouse'),
};

export const OnTheScrim: Story = {
  render: () => <OverAPage />,
  play: closesOnly(() => laptopScreen(1280, 700), 'mouse'),
};
export const OnTheScrimByAFinger: Story = {
  render: () => <OverAPage />,
  play: closesOnly(() => phoneScreen(390, 844), 'finger'),
};
