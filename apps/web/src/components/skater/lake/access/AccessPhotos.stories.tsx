import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { FIVE } from '../../../kit/photoFixtures';
import { must, phoneScreen } from '../../../kit/storyKit';
import { pagesIn, pressBack, StoryRouter } from '../../panels/storyRouter';
import { AccessPhotoStrip } from './AccessViews';

/**
 * A launch's photos, on its card: press one to see the road full size, under the launch's name. The
 * corner button takes a photo off, and is its own; Back puts an open photo away. Two launches, as a
 * lake has: each strip has its own viewer, and Back closes the open one.
 */
const meta = {
  title: 'Skater/Lake/Launch photos',
  component: AccessPhotoStrip,
  globals: { surface: 'skater', mode: 'light' },
} satisfies Meta<typeof AccessPhotoStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

const PHOTOS = FIVE.map((photo) => ({
  id: photo.id,
  thumbUrl: photo.thumb,
  url: photo.src ?? photo.thumb,
  canRemove: true,
}));

const remove = fn();

function Launches() {
  const rest = { uploading: false, error: null, onAdd: () => {}, onRemove: remove };
  return (
    <StoryRouter back>
      <div className="flex w-full max-w-[24rem] flex-col gap-(--space-5)">
        <AccessPhotoStrip name="Mascoma Lake Boat Launch" photos={PHOTOS.slice(0, 3)} {...rest} />
        <AccessPhotoStrip name="Shakoma Beach" photos={PHOTOS.slice(3, 4)} {...rest} />
      </div>
    </StoryRouter>
  );
}

const viewer = () => document.querySelector<HTMLElement>('[data-slot="photo-viewer"]');

const opens = (size?: readonly [number, number]): Story => ({
  args: {} as never,
  // Sized by the browser, so a phone's runs under the story tests only.
  ...(size ? { tags: ['!dev'] } : {}),
  render: () => <Launches />,
  play: async ({ canvasElement }) => {
    if (size) await phoneScreen(...size);
    remove.mockClear();
    const page = within(canvasElement);
    await page.findByRole('button', { name: 'Open photo: Shakoma Beach' });
    const lake = pagesIn();
    for (const [name, title] of [
      ['Open photo 2 of 3: Mascoma Lake Boat Launch', 'Photo 2 of 3'],
      ['Open photo: Shakoma Beach', 'Photo'],
    ] as const) {
      const thumb = await page.findByRole('button', { name });
      await userEvent.click(thumb);
      await waitFor(() => expect(viewer()).toHaveAccessibleName(title));
      await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
      await waitFor(() =>
        expect(within(must(viewer())).getByText(name.replace(/^.*: /, ''))).toBeVisible(),
      );
      pressBack();
      await waitFor(() => expect(viewer()).toBeNull());
      await expect(pagesIn()).toBe(lake);
      await expect(thumb).toHaveFocus();
    }

    // The corner is Remove's and the rest is the photo's, under a finger as under the pointer.
    const thumb = page.getByRole('button', { name: 'Open photo 1 of 3: Mascoma Lake Boat Launch' });
    const corner = must(thumb.parentElement).querySelector('[aria-label="Remove photo"]');
    const box = thumb.getBoundingClientRect();
    const under = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button');
    await expect(under(box.right - 12, box.top + 12)).toBe(corner);
    await expect(under(box.left + box.width / 2, box.top + box.height / 2)).toBe(thumb);
    const next = page.getByRole('button', { name: 'Open photo 2 of 3: Mascoma Lake Boat Launch' });
    const beside = next.getBoundingClientRect();
    await expect(under(beside.left + 2, beside.top + 12)).toBe(next);
    await expect(under(box.right - 12, box.bottom - 6)).toBe(thumb);
    await userEvent.click(must(corner));
    await expect(remove).toHaveBeenCalledOnce();
    await expect(viewer()).toBeNull();

    // Nothing left behind: one Back leaves the lake.
    pressBack();
    await waitFor(() => expect(pagesIn()).toBe(lake - 1));
  },
});

export const Desk: Story = opens();
export const Phone390: Story = opens([390, 844]);
export const Phone320: Story = opens([320, 568]);
