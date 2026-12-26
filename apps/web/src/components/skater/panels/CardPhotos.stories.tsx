import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { FIVE } from '../../kit/photoFixtures';
import { must, phoneScreen } from '../../kit/storyKit';
import { CardPhotos } from './CardPhotos';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { ReportPanelView } from './ReportPanelView';
import { pagesIn, pressBack, StoryRouter } from './storyRouter';

/**
 * A card's photos, on the card. Press one and it fills the screen; Back puts it away and leaves the
 * card as it was, on the photo that was pressed and scrolled to where it stood.
 */
const meta = {
  title: 'Skater/Panels/Card photos',
  component: CardPhotos,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CardPhotos>;

export default meta;
type Story = StoryObj<typeof meta>;

const PHOTOS = FIVE.map((photo) => ({
  photoId: photo.id,
  url: photo.src ?? photo.thumb,
  thumbUrl: photo.thumb,
  ...(photo.caption !== undefined ? { caption: photo.caption } : {}),
}));

const closeCard = fn();

function Card() {
  return (
    <StoryRouter back>
      <div className="relative h-dvh w-full overflow-hidden bg-raise">
        <PanelColumn>
          <InsetCard backTo="Mascoma Lake" onClose={closeCard} returnKey="story" label="Report">
            <ReportPanelView data={{ ...REPORT_PAT, photos: PHOTOS }} />
          </InsetCard>
        </PanelColumn>
      </div>
    </StoryRouter>
  );
}

const viewer = () => document.querySelector<HTMLElement>('[data-slot="photo-viewer"]');

/** The phone's sheet, all the way up and still: scrolling the card would raise it otherwise. */
async function fullSheet() {
  const sheet = await waitFor(() =>
    must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]')),
  );
  await userEvent.click(must(sheet.querySelector('[data-attr="phone-lake-snap"]')));
  await waitFor(() => expect(sheet).toHaveAttribute('data-snap', 'full'));
  let last = Number.NaN;
  await waitFor(
    () => {
      const { top } = sheet.getBoundingClientRect();
      const still = top === last;
      last = top;
      expect(still).toBe(true);
    },
    { interval: 100 },
  );
}

const backs = (size?: readonly [number, number]): Story => ({
  args: {} as never,
  // Sized by the browser, so a phone's runs under the story tests only.
  ...(size ? { tags: ['!dev'] } : {}),
  render: () => <Card />,
  play: async () => {
    if (size) await phoneScreen(...size);
    closeCard.mockClear();
    // The sheet first: the card is drawn again when the page turns into a phone's.
    if (size) await fullSheet();
    const thumb = await waitFor(() =>
      within(document.body).getByRole('button', { name: /^Open photo 3 of 5/ }),
    );
    // The card is a line taller until its own font is in, and where it stands is measured here.
    await document.fonts.ready;
    thumb.scrollIntoView({ block: 'center' });
    const body = must(document.querySelector('[data-slot="inset-card-body"]'));
    const scrolled = body.scrollTop;
    await expect(scrolled).toBeGreaterThan(0);
    const card = pagesIn();

    // Twice: the second would find a stray entry the first left behind.
    for (const _ of [1, 2]) {
      await userEvent.click(thumb);
      await waitFor(() => expect(viewer()).toHaveAccessibleName('Photo 3 of 5'));
      await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
      await userEvent.keyboard('{ArrowRight}');
      await waitFor(() => expect(viewer()).toHaveAccessibleName('Photo 4 of 5'));
      pressBack();
      await waitFor(() => expect(viewer()).toBeNull());
      await expect(pagesIn()).toBe(card);
      await expect(closeCard).not.toHaveBeenCalled();
      await expect(thumb).toHaveFocus();
      await expect(body.scrollTop).toBe(scrolled);
    }

    // Closed by Esc: the viewer alone, and the entry it held goes with it.
    await userEvent.click(thumb);
    await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(viewer()).toBeNull());
    await expect(closeCard).not.toHaveBeenCalled();
    pressBack();
    await waitFor(() => expect(pagesIn()).toBe(card - 1));
  },
});

export const Desk: Story = backs();
export const Phone390: Story = backs([390, 844]);
export const Phone320: Story = backs([320, 568]);
export const PhoneOnItsSide: Story = backs([740, 360]);
