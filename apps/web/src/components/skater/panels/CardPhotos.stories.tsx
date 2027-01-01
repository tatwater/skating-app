import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { FIVE } from '../../kit/photoFixtures';
import { laptopScreen, must, phoneScreen, realPair, settled } from '../../kit/storyKit';
import { CardPhotos } from './CardPhotos';
import type { FlagPhoto } from './FlagDialog';
import { FlagDialogView } from './FlagDialogView';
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

const flag: FlagPhoto = () => (
  <FlagDialogView target="photo" label="Flag this photo" inViewer onSubmit={async () => {}} />
);

function Card() {
  return (
    <StoryRouter back>
      <div className="relative h-dvh w-full overflow-hidden bg-raise">
        <PanelColumn>
          <InsetCard backTo="Mascoma Lake" onClose={closeCard} returnKey="story" label="Report">
            <ReportPanelView data={{ ...REPORT_PAT, photos: PHOTOS }} flagPhoto={flag} />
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

/**
 * One photo flagged from the viewer. The question is over the photo, its own keys stay its own (an arrow
 * among the reasons is not the next photo), and Esc or Back puts away the question and not the photo.
 */
const flags = (size?: readonly [number, number]): Story => ({
  args: {} as never,
  ...(size ? { tags: ['!dev'] } : {}),
  render: () => <Card />,
  play: async () => {
    if (size) await phoneScreen(...size);
    closeCard.mockClear();
    if (size) await fullSheet();
    await userEvent.click(
      await waitFor(() =>
        within(document.body).getByRole('button', { name: /^Open photo 3 of 5/ }),
      ),
    );
    await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
    const photo = within(must(viewer()));
    // Opened by the keyboard too, the × has the focus, never the flag.
    const close = photo.getByRole('button', { name: 'Close photo' }).getBoundingClientRect();
    const press = photo.getByRole('button', { name: 'Flag this photo' });
    const at = press.getBoundingClientRect();
    await expect(at.width).toBeGreaterThanOrEqual(44);
    await expect(at.right <= close.left || at.top >= close.bottom).toBe(true);
    const stage = must(document.querySelector('[data-slot="photo-viewer-stage"]'));
    const box = stage.getBoundingClientRect();
    await expect(at.bottom <= box.top || at.left >= box.right).toBe(true);
    // In the middle of a wide window, whatever stands beside the ×, and its arrow at the edge under it.
    if (!size) {
      await expect(Math.abs(box.left + box.right - window.innerWidth)).toBeLessThan(2);
      const next = photo.getByRole('button', { name: 'Next photo' }).getBoundingClientRect();
      await expect(Math.abs(next.left - close.left)).toBeLessThan(1);
    }

    for (const leave of ['esc', 'back'] as const) {
      await userEvent.click(press);
      const dialog = await within(document.body).findByRole('dialog', { name: 'Flag this photo' });
      const d = within(dialog);
      await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
      const reason = d.getByRole('radio', { name: 'Not their photo' });
      // What's on top where the reason is drawn is the reason, not the photo.
      await waitFor(() => {
        const r = reason.getBoundingClientRect();
        expect(
          dialog.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
        ).toBe(true);
      });
      await userEvent.click(reason);
      await userEvent.keyboard('{ArrowDown}{ArrowRight}');
      await expect(d.getByRole('radio', { name: 'Harassment' })).toBeChecked();
      if (leave === 'esc') await userEvent.keyboard('{Escape}');
      else pressBack();
      await waitFor(() => expect(dialog.isConnected).toBe(false));
      await expect(viewer()).toHaveAccessibleName('Photo 3 of 5');
      await expect(press).toHaveFocus();
    }
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(viewer()).toBeNull());
    await expect(closeCard).not.toHaveBeenCalled();
  },
});

export const FlagDesk: Story = flags();
export const FlagPhone: Story = flags([390, 844]);
export const FlagPhoneOnItsSide: Story = flags([740, 360]);

/** A double press on the question's own Cancel, or outside it, closes the question and leaves the photo. */
const closesOnlyTheQuestion = (screen: () => Promise<void>, by: 'finger' | 'mouse'): Story => ({
  args: {} as never,
  tags: ['!dev'],
  render: () => <Card />,
  play: async () => {
    await screen();
    closeCard.mockClear();
    if (by === 'finger') await fullSheet();
    const body = within(document.body);
    await userEvent.click(
      await waitFor(() => body.getByRole('button', { name: /^Open photo 3 of 5/ })),
    );
    await waitFor(() => expect(viewer()).toContainElement(document.activeElement as HTMLElement));
    const photo = within(must(viewer()));
    const middle = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };
    // Under the scrim there: the ×, and the bare ground beside the photo, which close it.
    const close = middle(photo.getByRole('button', { name: 'Close photo' }));
    const stage = must(document.querySelector('[data-slot="photo-viewer-stage"]'));
    const ground = { x: middle(stage).x, y: stage.getBoundingClientRect().top + 6 };
    for (const where of ['cancel', 'over the ×', 'beside the photo'] as const) {
      for (const apart of [60, 200, 400]) {
        await userEvent.click(photo.getByRole('button', { name: 'Flag this photo' }));
        const dialog = await body.findByRole('dialog', { name: 'Flag this photo' });
        await settled(dialog);
        const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
        const at = { cancel: middle(cancel), 'over the ×': close, 'beside the photo': ground };
        await realPair()(at[where], { by, apart });
        await waitFor(() => expect(dialog.isConnected).toBe(false));
        // Long enough for the photo to have gone too.
        await new Promise((done) => setTimeout(done, 300));
        await expect(viewer(), `${where}, ${apart} ms`).toHaveAccessibleName('Photo 3 of 5');
        await expect(closeCard).not.toHaveBeenCalled();
      }
    }
  },
});
export const DoubleClickOnAFlag: Story = closesOnlyTheQuestion(
  () => laptopScreen(1280, 700),
  'mouse',
);
export const DoubleTapOnAFlag: Story = closesOnlyTheQuestion(() => phoneScreen(390, 844), 'finger');
