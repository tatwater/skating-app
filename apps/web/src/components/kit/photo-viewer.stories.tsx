import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef, useState } from 'react';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';

import { PhotoGrid, PhotoViewer, type ViewerPhoto } from './photo-viewer';
import { FIVE, LANDSCAPE, PANORAMA, PORTRAIT, storyPhoto } from './photoFixtures';
import {
  closeWithEscape,
  laptopScreen,
  must,
  openWith,
  phoneScreen,
  realPair,
  settled,
} from './storyKit';

/**
 * A card's thumbnails and the viewer they open. On a phone: swipe across for the next, down to put
 * it away; pinch or double-tap to zoom, then drag to look around. The gestures here are pointer
 * events sent as a finger's; Back is the page's (`Skater/Panels/Card photos`).
 */
const meta = {
  title: 'Kit/Photo viewer',
  component: PhotoViewer,
  globals: { surface: 'skater', mode: 'light' },
} satisfies Meta<typeof PhotoViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

function Photos({ photos }: { photos: readonly ViewerPhoto[] }) {
  const [index, setIndex] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <div className="w-full max-w-[24rem]">
      <PhotoGrid
        photos={photos}
        onOpen={(i, from) => {
          opener.current = from;
          setIndex(i);
        }}
      />
      <PhotoViewer
        photos={photos}
        index={index}
        onIndexChange={setIndex}
        onClose={() => setIndex(null)}
        returnFocus={() => opener.current}
      />
    </div>
  );
}

const of = (photos: readonly ViewerPhoto[], play: Story['play'], tags?: string[]): Story => ({
  args: {} as never,
  ...(tags ? { tags } : {}),
  render: () => <Photos photos={photos} />,
  ...(play ? { play } : {}),
});

const viewer = () => document.querySelector<HTMLElement>('[data-slot="photo-viewer"]');
const part = (name: string) =>
  must(viewer()?.querySelector<HTMLElement>(`[data-slot="photo-viewer-${name}"]`));
const current = () =>
  must(viewer()?.querySelector<HTMLElement>('[data-slot="photo-viewer-slide"][data-current]'));
const photoEl = () => must(current().querySelector<HTMLElement>('[role="img"]'));
const button = (name: string) => within(must(viewer())).getByRole('button', { name });

/** The photo is in, the viewer has faded up and has the keys, and nothing is still moving. */
async function atRest() {
  await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
  await waitFor(() => expect(current()).toHaveAttribute('data-state', 'loaded'));
  await settled(must(viewer()));
  await settled(part('track'));
  await settled(photoEl());
}

/** Where the photo itself is drawn, inside the box that holds it (`object-fit: contain`). */
function drawnBox() {
  const img = must(
    [...current().querySelectorAll('img')].find((el) =>
      el.checkVisibility({ visibilityProperty: true }),
    ),
  );
  const box = img.getBoundingClientRect();
  const by = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  const [width, height] = [img.naturalWidth * by, img.naturalHeight * by];
  const left = box.left + (box.width - width) / 2;
  const top = box.top + (box.height - height) / 2;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/** The whole photo is on the screen, clear of every button and of the words. */
async function expectWhole() {
  const photo = drawnBox();
  await expect(photo.width).toBeGreaterThan(80);
  await expect(photo.left).toBeGreaterThanOrEqual(-0.5);
  await expect(photo.right).toBeLessThanOrEqual(window.innerWidth + 0.5);
  await expect(photo.top).toBeGreaterThanOrEqual(-0.5);
  for (const el of [...must(viewer()).querySelectorAll('[data-slot="button"]'), part('about')]) {
    const box = el.getBoundingClientRect();
    const clear =
      box.right <= photo.left + 0.5 ||
      box.left >= photo.right - 0.5 ||
      box.bottom <= photo.top + 0.5 ||
      box.top >= photo.bottom - 0.5;
    await expect(clear).toBe(true);
    // And each is whole on the screen.
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  }
}

type At = readonly [number, number];
const finger = (pointerId: number, [clientX, clientY]: At) => ({
  pointerId,
  pointerType: 'touch',
  button: 0,
  clientX,
  clientY,
});

/** One finger from here to there, over enough of a moment that it's a drag and not a flick. */
async function drag(from: At, to: At) {
  const el = part('stage');
  fireEvent.pointerDown(el, finger(1, from));
  for (let i = 1; i <= 5; i++) {
    await new Promise((r) => setTimeout(r, 30));
    fireEvent.pointerMove(
      el,
      finger(1, [from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5]),
    );
  }
  fireEvent.pointerUp(el, finger(1, to));
}

/** Two fingers either side of `at`, from `near` px apart to `far`. */
function pinch(at: At, near: number, far: number) {
  const el = part('stage');
  const side = (spread: number, sign: number): At => [at[0] + (sign * spread) / 2, at[1]];
  fireEvent.pointerDown(el, finger(1, side(near, -1)));
  fireEvent.pointerDown(el, finger(2, side(near, 1)));
  fireEvent.pointerMove(el, finger(1, side(far, -1)));
  fireEvent.pointerMove(el, finger(2, side(far, 1)));
  fireEvent.pointerUp(el, finger(2, side(far, 1)));
  fireEvent.pointerUp(el, finger(1, side(far, -1)));
}

const middle = (): At => {
  const box = part('stage').getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
};
const count = (words: string) =>
  waitFor(() => expect(within(must(viewer())).getByRole('heading')).toHaveTextContent(words));

/** One photo: no count and nothing to move to. Focus goes back to its thumbnail. */
export const One: Story = of(
  [storyPhoto('only', LANDSCAPE, 230, { caption: 'Glass, all the way to the islands' })],
  async ({ canvasElement }) => {
    const thumb = await openWith(canvasElement, 'Open photo: Glass, all the way to the islands');
    await atRest();
    await expect(within(must(viewer())).queryByRole('button', { name: 'Next photo' })).toBeNull();
    await expect(within(must(viewer())).getByRole('heading')).toHaveTextContent(/^Photo$/);
    await expectWhole();
    await closeWithEscape(viewer);
    await waitFor(() => expect(thumb).toHaveFocus());
  },
);

/** Five: the buttons and the keys move between them, stop at the ends, and load only what's beside. */
export const Many: Story = of(FIVE, async ({ canvasElement }) => {
  const thumb = await openWith(canvasElement, 'Open photo 2 of 5');
  await atRest();
  await expect(within(must(viewer())).getByRole('heading')).toHaveTextContent('Photo 2 of 5');
  await expect(viewer()?.querySelectorAll('[data-slot="photo-viewer-slide"]')).toHaveLength(3);
  await userEvent.keyboard('{ArrowRight}');
  await count('Photo 3 of 5');
  await expect(within(must(viewer())).getByText('North basin, from the islands')).toBeVisible();
  await userEvent.keyboard('{Home}');
  await count('Photo 1 of 5');
  await expect(button('Previous photo')).toHaveAttribute('aria-disabled', 'true');
  await userEvent.keyboard('{ArrowLeft}');
  await count('Photo 1 of 5');
  await userEvent.click(button('Next photo'));
  await count('Photo 2 of 5');
  await userEvent.keyboard('{End}');
  await count('Photo 5 of 5');
  await expect(button('Next photo')).toHaveAttribute('aria-disabled', 'true');
  await atRest();
  // A press beside the photo puts it away, and focus goes back to the one that was pressed.
  const photo = drawnBox();
  await expect(photo.left).toBeGreaterThan(part('stage').getBoundingClientRect().left + 10);
  fireEvent.click(part('stage'), { clientX: photo.left - 5, clientY: photo.top + 40 });
  await waitFor(() => expect(viewer()).toBeNull());
  await waitFor(() => expect(thumb).toHaveFocus());
});

/** The same in the dark theme: the ground is near black in both. */
export const Dark: Story = {
  ...of(FIVE, async ({ canvasElement }) => {
    await openWith(canvasElement, 'Open photo 1 of 5: The launch at Shaker Bridge');
    await atRest();
    await expectWhole();
    await closeWithEscape(viewer);
  }),
  globals: { surface: 'skater', mode: 'dark' },
};

/** Beside a map that has them: the ones with a place wear their pin's number, here and in the viewer. */
export const Numbered: Story = of(
  FIVE.map((photo, i) =>
    i % 2 === 0 ? { ...photo, pin: i / 2 + 1, place: 'near Shaker Bridge' } : photo,
  ),
  async ({ canvasElement }) => {
    const thumb = within(canvasElement).getByRole('button', {
      name: 'Open photo 3 of 5, number 2 on the map: North basin, from the islands',
    });
    const box = thumb.getBoundingClientRect();
    const badge = must(thumb.querySelector('[data-slot="photo-pin-mark"]')).getBoundingClientRect();
    await expect(badge.left).toBeGreaterThanOrEqual(box.left);
    await expect(badge.top).toBeGreaterThanOrEqual(box.top);
    await expect(badge.width).toBeLessThan(box.width / 2);
    await userEvent.click(thumb);
    await atRest();
    await expect(part('about')).toHaveTextContent(/ · near Shaker Bridge · Number 2 on the map$/);
    await expectWhole();
    await userEvent.keyboard('{ArrowRight}');
    await count('Photo 4 of 5');
    await expect(part('about')).not.toHaveTextContent('on the map');
    await closeWithEscape(viewer);
  },
);
export const NumberedDark: Story = {
  ...Numbered,
  globals: { surface: 'skater', mode: 'dark' },
};

/** Upright, on its side, and a panorama: each whole, at the sizes and turns people hold. */
const everyShape = (width: number, height: number): Story =>
  of(
    [
      storyPhoto('landscape', LANDSCAPE, 230, { caption: 'On its side' }),
      storyPhoto('portrait', PORTRAIT, 200),
      storyPhoto('panorama', PANORAMA, 250),
    ],
    async ({ canvasElement }) => {
      await phoneScreen(width, height);
      await openWith(canvasElement, 'Open photo 1 of 3: On its side');
      for (const n of [1, 2, 3]) {
        await count(`Photo ${n} of 3`);
        await atRest();
        await expectWhole();
        await userEvent.click(button('Next photo'));
      }
      await userEvent.click(button('Close photo'));
      await waitFor(() => expect(viewer()).toBeNull());
    },
    ['!dev'],
  );
export const Shapes320: Story = everyShape(320, 568);
export const Shapes390: Story = everyShape(390, 844);
export const ShapesOnItsSide: Story = everyShape(844, 390);

/** A long caption and a long name: the words scroll in their own room, and the photo keeps its own. */
export const LongWords: Story = of(
  [
    storyPhoto('long', LANDSCAPE, 230, {
      caption:
        'A pressure ridge runs from the point past the second island, about a foot high, with open water on its north side where the current comes round. It has been there since the weekend.',
      by: 'Bartholomew Featherstonehaugh-Cholmondeley',
      place: 'Lake Winnipesaukee',
    }),
    storyPhoto('short', LANDSCAPE, 200),
  ],
  async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await openWith(canvasElement, /^Open photo 1 of 2/);
    await atRest();
    await expectWhole();
    const about = part('about');
    await expect(about.scrollWidth).toBeLessThanOrEqual(about.clientWidth);
    await expect(about.scrollHeight).toBeGreaterThan(about.clientHeight);
    const { height } = drawnBox();
    await userEvent.keyboard('{ArrowRight}');
    await count('Photo 2 of 2');
    await atRest();
    await expect(Math.abs(drawnBox().height - height)).toBeLessThan(1);
    await closeWithEscape(viewer);
  },
  ['!dev'],
);

/** While the full photo is on its way, its thumbnail holds the same room. */
export const Loading: Story = of(
  [storyPhoto('waiting', PORTRAIT, 200, { src: undefined })],
  async ({ canvasElement }) => {
    await openWith(canvasElement, 'Open photo');
    await waitFor(() => expect(viewer()).not.toBeNull());
    await expect(within(must(viewer())).getByRole('status')).toHaveTextContent(
      'Loading the full photo',
    );
    await waitFor(() => expect(drawnBox().height).toBeGreaterThan(100));
    await expectWhole();
    await closeWithEscape(viewer);
  },
);

/** One that won't load says so in words, over its thumbnail, and can be asked for again. */
export const Failed: Story = of(
  [
    storyPhoto('broken', LANDSCAPE, 230, { src: 'data:image/png;base64,AAAA' }),
    FIVE[1] as ViewerPhoto,
  ],
  async ({ canvasElement }) => {
    await openWith(canvasElement, 'Open photo 1 of 2');
    const failed = await waitFor(() => within(must(viewer())).getByRole('alert'));
    await expect(failed).toHaveTextContent('The full photo didn’t load.');
    await expect(drawnBox().height).toBeGreaterThan(100);
    await userEvent.click(button('Try again'));
    // Asked for again, and refused again.
    await waitFor(() => expect(within(must(viewer())).getByRole('alert')).toBeVisible());
    // The others aren't held up by it.
    await userEvent.keyboard('{ArrowRight}');
    await atRest();
    await closeWithEscape(viewer);
  },
);

/** A finger across goes on and back; at the last there's nowhere to go; a short one stays. */
export const Swipe: Story = of(
  FIVE.slice(0, 3),
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await openWith(canvasElement, /^Open photo 1 of 3/);
    await atRest();
    await drag([300, 400], [120, 410]);
    await count('Photo 2 of 3');
    await atRest();
    await drag([300, 400], [270, 400]);
    await atRest();
    await count('Photo 2 of 3');
    await drag([120, 400], [300, 400]);
    await count('Photo 1 of 3');
    await atRest();
    await drag([120, 400], [300, 400]);
    await atRest();
    await count('Photo 1 of 3');
    // It came back to its place: the photo is where it was.
    await expectWhole();
    await closeWithEscape(viewer);
  },
  ['!dev'],
);

/** Down puts it away; a little way down, it comes back. */
export const SwipeDown: Story = of(
  FIVE,
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const thumb = await openWith(canvasElement, /^Open photo 1 of 5/);
    await atRest();
    await drag([200, 300], [205, 350]);
    await atRest();
    await expectWhole();
    await drag([200, 300], [205, 500]);
    await waitFor(() => expect(viewer()).toBeNull());
    await waitFor(() => expect(thumb).toHaveFocus());
  },
  ['!dev'],
);

/** Pinch and double tap zoom about the fingers; zoomed, a drag looks around and changes nothing else. */
export const Zoom: Story = of(
  FIVE,
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await openWith(canvasElement, /^Open photo 1 of 5/);
    await atRest();
    const whole = drawnBox();
    pinch(middle(), 100, 200);
    await atRest();
    await waitFor(() => expect(drawnBox().width).toBeCloseTo(whole.width * 2, 0));
    // Zoomed: across pans, as far as the photo's edge, and down doesn't close.
    await drag([100, 400], [380, 400]);
    await atRest();
    await count('Photo 1 of 5');
    await waitFor(() => expect(drawnBox().left).toBeCloseTo(0, 0));
    await drag([200, 300], [200, 600]);
    await expect(viewer()).not.toBeNull();
    // Double tap: whole again, and in again about the finger.
    const twice = async (at: At) => {
      for (let i = 0; i < 2; i++) {
        fireEvent.pointerDown(part('stage'), finger(1, at));
        fireEvent.pointerUp(part('stage'), finger(1, at));
        fireEvent.click(part('stage'), { clientX: at[0], clientY: at[1] });
      }
      await atRest();
    };
    await twice(middle());
    await waitFor(() => expect(drawnBox().width).toBeCloseTo(whole.width, 0));
    await twice(middle());
    await waitFor(() => expect(drawnBox().width).toBeCloseTo(whole.width * 2.5, 0));
    // The next photo starts whole.
    await userEvent.click(button('Next photo'));
    await count('Photo 2 of 5');
    await atRest();
    await expectWhole();
    // Nothing of it reached the page.
    await expect(window.visualViewport?.scale).toBe(1);
    await closeWithEscape(viewer);
  },
  ['!dev'],
);

/** A double press on the × closes the photo, and presses nothing of the page it was over. */
const closesOnly = (screen: () => Promise<void>, by: 'finger' | 'mouse'): Story => ({
  args: {} as never,
  tags: ['!dev'],
  render: function ClosesOnly() {
    const [pressed, setPressed] = useState(0);
    return (
      <>
        <button
          type="button"
          className="fixed top-0 right-0 size-14"
          onClick={() => setPressed(pressed + 1)}
        >
          Account, {pressed}
        </button>
        <Photos photos={FIVE} />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    await screen();
    const page = within(canvasElement);
    for (const apart of [60, 200, 400]) {
      await userEvent.click(must(canvasElement.querySelector('[data-slot="photo-thumb-button"]')));
      await atRest();
      const box = button('Close photo').getBoundingClientRect();
      await realPair()({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, { by, apart });
      await waitFor(() => expect(viewer()).toBeNull());
      await expect(page.getByText(/^Account/), `${apart} ms`).toHaveTextContent('Account, 0');
    }
  },
});
export const DoubleTapCloses: Story = closesOnly(() => phoneScreen(390, 844), 'finger');
export const DoubleClickCloses: Story = closesOnly(() => laptopScreen(1280, 700), 'mouse');
