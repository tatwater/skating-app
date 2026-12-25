import { cleanImage, IMAGE_CONTENT_TYPES, SUPPORT_STAFF_REFUSAL_MESSAGES } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import { Toaster } from '@/components/kit/toast';
import heicO1Url from '../../../../../../../../packages/core/src/imageClean/testing/fixtures/heic-o1.heic?url';
import heicO6Url from '../../../../../../../../packages/core/src/imageClean/testing/fixtures/heic-o6.heic?url';
import jpegO6Url from '../../../../../../../../packages/core/src/imageClean/testing/fixtures/jpeg-progressive-o6.jpg?url';
import pngO6Url from '../../../../../../../../packages/core/src/imageClean/testing/fixtures/png-o6.png?url';
import webpO6Url from '../../../../../../../../packages/core/src/imageClean/testing/fixtures/webp-lossy-o6.webp?url';
import { ThemePair } from '../../../../../../.storybook/theme';
import { EmailImages } from '../../blocks/emailImages/EmailImages';
import {
  browserDecode,
  type EmailImageSource,
  EmailImageSourceContext,
  type HeicConversion,
  lazyConvertHeic,
} from '../../blocks/emailImages/emailImageSource';
import type { EmailImage } from '../../blocks/emailImages/imageModel';
import {
  BLUE,
  near,
  paintImage,
  pixelAt,
  RED,
  retagOrientation,
  storyImageSource,
} from '../../blocks/emailImages/imageStoryFixtures';
import { type StoryDeleteImage, StoryTicketInspector, type StoryWrite } from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import {
  EMAILED_FIVE_IMAGES,
  EMAILED_FIVE_LARGE,
  EMAILED_HEIC,
  EMAILED_HUGE_PNG,
  EMAILED_IMAGES_DELETE_REFUSED,
  EMAILED_IMAGES_ONLY,
  EMAILED_IMAGES_PENDING,
  EMAILED_IMAGES_RESOLVED,
  EMAILED_LONG_IMAGE_NAME,
  EMAILED_LONGEST_TAKEN,
  EMAILED_NOT_KEPT,
  EMAILED_ONE_IMAGE,
  EMAILED_ONE_PENDING,
  EMAILED_TURNED_WEBP,
  FIVE_IMAGES,
  FIVE_LARGE,
  HEIC_PHOTO,
  HUGE_PNG,
  IMAGES_BEFORE_FIELDS,
  keptImage,
  LONG_IMAGE_NAME,
  SHORE_JPEG,
  TURNED_WEBP,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * **An email's kept images in the ticket** — each a tile in its own shape, nothing fetched until
 * *Show*; shown, drawn upright and opened larger in the viewer; *Download* on each; *Delete* behind
 * its confirm where the server allows it; the count still being brought in; and what wasn't kept,
 * each with its reason. The fetch is the story's (`storyImageSource`): the images are painted in the
 * browser, a red block at each one's top-left, so a play can read which way up it was drawn.
 *
 * Every read waits for the state to settle (`waitFor`); nothing is read from a node held across an
 * await.
 */
const onWrite = fn(async (_write: StoryWrite) => true);

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Images',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  beforeEach: () => {
    forgetTicketDrafts();
    onWrite.mockReset();
    onWrite.mockImplementation(async () => true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (q: ParentNode, name: string) => q.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (q: ParentNode, name: string) => [
  ...q.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
/** One of an image block's own controls, by the block's hook (the kit's slots stay the kit's). */
const control = (q: ParentNode, name: string) =>
  q.querySelector<HTMLElement>(`[data-email-image-control="${name}"]`);
const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];
const tileOf = (q: ParentNode, image: EmailImage) =>
  must(q.querySelector<HTMLElement>(`[data-image="${image.imageId}"]`));

/**
 * Every image of an item painted in its own shape — a large one at a tenth of its shown size, a small
 * one at its own — and one stored sideways stored so, its orientation in the file.
 */
function paintedFiles(images: readonly EmailImage[]): Record<string, () => Promise<Blob>> {
  const type = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/jpeg' };
  return Object.fromEntries(
    images.map((i) => {
      const scale = Math.max(i.width, i.height) > 256 ? 10 : 1;
      return [
        i.imageId,
        () =>
          paintImage(
            Math.max(8, Math.round(i.width / scale)),
            Math.max(8, Math.round(i.height / scale)),
            type[i.type] as 'image/jpeg',
            i.orientation,
          ),
      ];
    }),
  );
}

/** One inspector, its toasts docked inside it. */
function Frame({
  item,
  source,
  width = 788,
  narrow = false,
  deleteImage,
}: {
  item: TicketItem;
  source: EmailImageSource;
  width?: number;
  narrow?: boolean;
  deleteImage?: StoryDeleteImage;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setBox} className="relative" style={{ width }}>
      <StoryTicketInspector
        item={item}
        onWrite={onWrite}
        imageSource={source}
        width={width}
        narrow={narrow}
        {...(narrow && { height: 800 })}
        {...(deleteImage !== undefined && { deleteImage })}
      />
      {box !== null && <Toaster contained container={box} />}
    </div>
  );
}

const pair = (ui: () => ReactNode) => (
  <ThemePair surface="admin" columns="one">
    {ui}
  </ThemePair>
);

// ── One image ──────────────────────────────────────────────────────────────────────────────

const ONE = storyImageSource({ files: paintedFiles([SHORE_JPEG]) });

/**
 * One JPEG at rest — its shape, its name isolated, "JPEG · 2.1 MB", *Show*, *Download* and *Delete*,
 * nothing fetched — in both modes.
 */
export const OneJpeg: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector item={EMAILED_ONE_IMAGE} onWrite={onWrite} imageSource={ONE} />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const tile = tileOf(q, SHORE_JPEG);
        expect(tile.querySelector('[data-email-image-control="image"]')).toHaveAttribute(
          'data-state',
          'rest',
        );
        const name = must(slot(tile, 'email-image-name'));
        expect(name.tagName).toBe('BDI');
        expect(name).toHaveTextContent('shore.jpg');
        // Never set in capitals; kept out of analytics.
        expect(getComputedStyle(name).textTransform).toBe('none');
        expect(name.closest('.ph-no-capture')).not.toBeNull();
        expect(slot(tile, 'image-tile-facts')).toHaveTextContent('JPEG · 2.1 MB');
        // The shape: 4 : 3, as large as the tile allows; no image, no address, in the page.
        const shape = must(slot(tile, 'image-tile-shape'));
        expect(shape.getBoundingClientRect().width).toBeCloseTo(128, 0);
        expect(shape.getBoundingClientRect().height).toBeCloseTo(96, 0);
        expect(tile.querySelector('img')).toBeNull();
        const s = within(tile);
        expect(s.getByRole('button', { name: 'Show' })).toBeVisible();
        expect(s.getByRole('button', { name: 'Download' })).toBeVisible();
        expect(s.getByRole('button', { name: 'Delete' })).toBeVisible();
        // One image: no Show all.
        expect(control(q, 'show-all')).toBeNull();
        // Under the words, inside the message, above its status.
        const message = must(tile.closest('[data-slot="ticket-inbound"]'));
        const body = must(slot(message, 'thread-message-body'));
        expect(body.contains(tile)).toBe(false);
        expect(body.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      });
    }
    await expect(ONE.asked).toEqual([]);
  },
};

const SHOWN = storyImageSource({ files: paintedFiles([SHORE_JPEG]) });

/**
 * *Show* fetches it and draws it; a press on it opens the viewer — its name the title, Esc closes
 * it, and focus goes back to the image; *Hide* puts it back at rest.
 */
export const ShowOpenHide: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={SHOWN} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    const img = await waitFor(() => {
      const found = must(tile().querySelector<HTMLImageElement>('img'));
      expect(found.complete && found.naturalWidth > 0).toBe(true);
      return found;
    });
    // Named by its place, never its file's name (an attribute reaches error reports).
    await expect(img).toHaveAttribute('alt', 'Emailed image');
    await expect(img.src.startsWith('blob:')).toBe(true);
    await expect(SHOWN.asked).toEqual([SHORE_JPEG.imageId]);
    await expect(img.closest('.ph-no-capture')).not.toBeNull();
    // Larger, in the viewer.
    const open = within(tile()).getByRole('button', { name: 'Open the image larger' });
    await userEvent.click(open);
    const viewer = await waitFor(() => must(control(document.body, 'viewer')));
    await waitFor(() => {
      expect(within(viewer).getByRole('heading', { name: 'shore.jpg' })).toBeVisible();
      expect(slot(viewer, 'email-image-viewer-name')?.tagName).toBe('BDI');
      // The block's own hook finds it; the kit's slot stays the kit's.
      expect(control(document.body, 'viewer')?.dataset.slot).toBe('dialog-content');
      expect(viewer.classList.contains('ph-no-capture')).toBe(true);
      const big = must(slot(viewer, 'email-image-viewer-image'));
      expect(big).toHaveAttribute('alt', 'Emailed image');
    });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(control(document.body, 'viewer')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(tile()).getByRole('button', { name: 'Open the image larger' }),
      ),
    );
    // Hidden: back at rest, its image gone from the page, and nothing fetched again.
    await userEvent.click(within(tile()).getByRole('button', { name: 'Hide' }));
    await waitFor(() => {
      expect(tile().querySelector('img')).toBeNull();
      expect(within(tile()).getByRole('button', { name: 'Show' })).toBeVisible();
    });
    await expect(SHOWN.asked).toHaveLength(1);
  },
};

const HELD = (() => {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { source: storyImageSource({ files: paintedFiles([SHORE_JPEG]), wait }), release };
})();

/** While it is fetched, the tile says so, and its lever is *Hide* — a slow one can be stopped. */
export const Loading: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={HELD.source} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(within(tile()).getByRole('img', { name: 'Loading the image' })).toBeVisible();
      expect(within(tile()).getByRole('button', { name: 'Hide' })).toBeVisible();
      expect(within(tile()).queryByRole('button', { name: 'Show' })).toBeNull();
    });
    HELD.release();
    await waitFor(() => expect(tile().querySelector('img')).not.toBeNull());
  },
};

const STOPPED = (() => {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { source: storyImageSource({ files: paintedFiles([SHORE_JPEG]), wait }), release };
})();

/** *Hide* while it loads: back at rest at once, and an answer that lands after shows nothing. */
export const HideWhileLoading: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={STOPPED.source} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await userEvent.click(await within(tile()).findByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(within(tile()).getByRole('button', { name: 'Show' })).toBeVisible());
    STOPPED.release();
    // Given the answer time to land: still at rest, no image.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await waitFor(() => {
      expect(tile().querySelector('img')).toBeNull();
      expect(tile().querySelector('[data-email-image-control="image"]')).toHaveAttribute(
        'data-state',
        'rest',
      );
    });
  },
};

// ── Five images ────────────────────────────────────────────────────────────────────────────

const FIVE = storyImageSource({ files: paintedFiles(FIVE_IMAGES) });

/**
 * Five of every shape — portrait, landscape, panorama, a tiny logo, a phone photo stored sideways —
 * each in its own shape, bounded so none takes over; *Show all* shows each, the sideways one upright.
 */
export const FiveMixed: Story = {
  render: () => <Frame item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const [portrait, landscape, panorama, logo, sideways] = FIVE_IMAGES as [
      EmailImage,
      EmailImage,
      EmailImage,
      EmailImage,
      EmailImage,
    ];
    const box = (image: EmailImage) =>
      must(slot(tileOf(canvasElement, image), 'image-tile-shape')).getBoundingClientRect();
    await waitFor(() => {
      expect(box(portrait).width).toBeCloseTo(72, 0);
      expect(box(landscape).width).toBeCloseTo(128, 0);
      expect(box(landscape).height).toBeCloseTo(72, 0);
      // A panorama is held at 3 : 1: never wider than its tile, never a line.
      expect(box(panorama).width).toBeCloseTo(128, 0);
      expect(box(panorama).height).toBeCloseTo(43, 0);
      expect(box(logo).width).toBeCloseTo(96, 0);
      // The sideways photo's tile is upright already: taller than wide.
      expect(box(sideways).height).toBeGreaterThan(box(sideways).width);
    });
    // Five fit in two rows of the thread's column.
    const tops = new Set(
      FIVE_IMAGES.map((i) => Math.round(tileOf(canvasElement, i).getBoundingClientRect().top)),
    );
    await expect(tops.size).toBeLessThanOrEqual(2);
    await expect(FIVE.asked).toEqual([]);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show all' }));
    await waitFor(() => {
      for (const image of FIVE_IMAGES) {
        const img = must(tileOf(canvasElement, image).querySelector<HTMLImageElement>('img'));
        expect(img.complete && img.naturalWidth > 0).toBe(true);
      }
      // Every image shown: Show all goes, and focus moves to the first image's lever, now Hide.
      expect(control(canvasElement, 'show-all')).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(
        within(tileOf(canvasElement, must(FIVE_IMAGES[0]))).getByRole('button', { name: 'Hide' }),
      );
    });
    await expect([...FIVE.asked].sort()).toEqual(FIVE_IMAGES.map((i) => i.imageId).sort());
    // The sideways JPEG drawn upright: portrait, its red block top-left, its blue bottom-right.
    const img = must(tileOf(canvasElement, sideways).querySelector<HTMLImageElement>('img'));
    await expect(img.naturalHeight).toBeGreaterThan(img.naturalWidth);
    await expect(near(pixelAt(img, 0.05, 0.05), RED)).toBe(true);
    await expect(near(pixelAt(img, 0.95, 0.95), BLUE)).toBe(true);
  },
};

const WEBP = storyImageSource({ files: paintedFiles([TURNED_WEBP]) });

/**
 * A WebP stored sideways: Chromium draws WebP without its orientation (its probe says so), so the
 * console turns it — the same upright portrait, in the same tile shape.
 */
export const SidewaysWebp: Story = {
  render: () => <Frame item={EMAILED_TURNED_WEBP} source={WEBP} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, TURNED_WEBP);
    const shape = await waitFor(() =>
      must(slot(tile(), 'image-tile-shape')).getBoundingClientRect(),
    );
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    const img = await waitFor(() => {
      const found = must(tile().querySelector<HTMLImageElement>('img'));
      expect(found.complete && found.naturalWidth > 0).toBe(true);
      return found;
    });
    await expect(img.naturalHeight).toBeGreaterThan(img.naturalWidth);
    await expect(near(pixelAt(img, 0.05, 0.05), RED)).toBe(true);
    await expect(near(pixelAt(img, 0.95, 0.95), BLUE)).toBe(true);
    // Its button is the box the shape was.
    const button = must(slot(tile(), 'image-tile-open')).getBoundingClientRect();
    await expect(button.width).toBeCloseTo(shape.width, 0);
    await expect(button.height).toBeCloseTo(shape.height, 0);
  },
};

/** The sideways photos at a phone's width: two tiles a row, nothing goes sideways. */
export const PhoneWidth: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector
        item={EMAILED_FIVE_IMAGES}
        onWrite={onWrite}
        imageSource={FIVE}
        width={360}
        height={800}
        narrow
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const tops = FIVE_IMAGES.map((i) => Math.round(tileOf(q, i).getBoundingClientRect().top));
        expect(new Set(tops.slice(0, 2)).size).toBe(1);
        expect(tops[2]).toBeGreaterThan(tops[0] as number);
      });
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};

// ── HEIC ───────────────────────────────────────────────────────────────────────────────────

const HEIC_NATIVE_CONVERT = fn(
  async (_blob: Blob, _signal: AbortSignal): Promise<HeicConversion> => ({
    ok: false,
    why: 'failed',
  }),
);
const HEIC_NATIVE = storyImageSource({
  // A browser that draws HEIC itself: the bytes decode as they are.
  files: { [HEIC_PHOTO.imageId]: () => paintImage(403, 302, 'image/jpeg') },
  convertHeic: HEIC_NATIVE_CONVERT,
});

/** A HEIC the browser draws itself: shown as it is, nothing converted. */
export const HeicNative: Story = {
  render: () => <Frame item={EMAILED_HEIC} source={HEIC_NATIVE} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, HEIC_PHOTO);
    await waitFor(() =>
      expect(slot(tile(), 'image-tile-facts')).toHaveTextContent('HEIC · 2.8 MB'),
    );
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(tile().querySelector('img')).not.toBeNull());
    await expect(HEIC_NATIVE_CONVERT).not.toHaveBeenCalled();
  },
};

/** Bytes no browser here draws: a HEIC as Chromium sees one. */
const undrawable = async () =>
  new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'image/heic' });

const HEIC_CONVERT = fn(
  async (_blob: Blob, _signal: AbortSignal): Promise<HeicConversion> => ({
    ok: true,
    blob: await paintImage(403, 302, 'image/jpeg'),
  }),
);
const HEIC_CONVERTED = storyImageSource({
  files: { [HEIC_PHOTO.imageId]: undrawable },
  convertHeic: HEIC_CONVERT,
});

/** A HEIC the browser can't draw: converted in the browser (stubbed here), then shown. */
export const HeicConverted: Story = {
  render: () => <Frame item={EMAILED_HEIC} source={HEIC_CONVERTED} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, HEIC_PHOTO);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      const img = must(tile().querySelector<HTMLImageElement>('img'));
      expect(img.complete && img.naturalWidth > 0).toBe(true);
    });
    await expect(HEIC_CONVERT).toHaveBeenCalledTimes(1);
  },
};

const HEIC_UNSUPPORTED = storyImageSource({
  files: { [HEIC_PHOTO.imageId]: undrawable },
  convertHeic: async () => ({ ok: false, why: 'unsupported' }),
});

/**
 * A HEIC in a browser where the converter can't run at all (no workers, no WebAssembly): HEIC's own
 * words, and Download still offered.
 */
export const HeicCantShow: Story = {
  render: () => <Frame item={EMAILED_HEIC} source={HEIC_UNSUPPORTED} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, HEIC_PHOTO);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(slot(tile(), 'image-tile-note')).toHaveTextContent(
        'This browser can’t show HEIC images. Download it to open it.',
      );
      expect(tile().querySelector('img')).toBeNull();
      expect(within(tile()).getByRole('button', { name: 'Download' })).toBeVisible();
      expect(within(tile()).getByRole('button', { name: 'Hide' })).toBeVisible();
    });
  },
};

const HEIC_FAILS = storyImageSource({
  files: { [HEIC_PHOTO.imageId]: undrawable },
  convertHeic: async () => ({ ok: false, why: 'failed' }),
});

/**
 * A HEIC the converter ran on but couldn't convert (a file it couldn't read, an error, too slow): the
 * general note any image the browser can't show gets.
 */
export const HeicConvertFailed: Story = {
  render: () => <Frame item={EMAILED_HEIC} source={HEIC_FAILS} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, HEIC_PHOTO);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(slot(tile(), 'image-tile-note')).toHaveTextContent(
        'This image couldn’t be shown. Download it to open it.',
      );
      expect(tile().querySelector('img')).toBeNull();
      expect(within(tile()).getByRole('button', { name: 'Download' })).toBeVisible();
    });
  },
};

const BROKEN = storyImageSource({
  files: { [SHORE_JPEG.imageId]: async () => new Blob(['not a jpeg'], { type: 'image/jpeg' }) },
});

/** Any other image the browser can't draw: said in words, never the broken-image glyph. */
export const CantShow: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={BROKEN} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(slot(tile(), 'image-tile-note')).toHaveTextContent(
        'This image couldn’t be shown. Download it to open it.',
      );
      expect(tile().querySelector('img')).toBeNull();
    });
  },
};

// ── The drawing budget ─────────────────────────────────────────────────────────────────────

const HUGE = storyImageSource({ files: paintedFiles([HUGE_PNG]) });

/**
 * An image whose stored size is past what one image is drawn at: from the first draw it says so on
 * the tile and is never offered a Show; Download is still there, for its bytes, and nothing else is
 * — no Show, and no Hide, since nothing is shown. No press brought the note, so the live region
 * leaves it to the tile.
 */
export const TooLargeToShow: Story = {
  render: () => <Frame item={EMAILED_HUGE_PNG} source={HUGE} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, HUGE_PNG);
    await waitFor(() => {
      expect(slot(tile(), 'image-tile-note')).toHaveTextContent('Too large to show here.');
      expect(tile().querySelector('img')).toBeNull();
      expect(within(tile()).getByRole('button', { name: 'Download' })).toBeEnabled();
      expect(within(tile()).queryByRole('button', { name: 'Hide' })).toBeNull();
      expect(within(tile()).queryByRole('button', { name: 'Show' })).toBeNull();
      expect(control(canvasElement, 'notes')?.textContent).toBe('');
    });
    await expect(HUGE.asked).toEqual([]);
    await expect(slot(canvasElement, 'toast')).toBeNull();
  },
};

const LARGE = storyImageSource({ files: paintedFiles(FIVE_LARGE) });

/**
 * Five 60-megapixel photos and *Show all*: the four that fit what may be open at once are shown, and
 * the fifth says why not, keeping its Show, and Show all goes (it could show nothing more). Hiding
 * one clears the note at once and brings Show all back; the fifth then shows.
 */
export const TooManyOpen: Story = {
  render: () => <Frame item={EMAILED_FIVE_LARGE} source={LARGE} />,
  play: async ({ canvasElement }) => {
    const first = must(FIVE_LARGE[0]);
    const fifth = must(FIVE_LARGE[4]);
    const tile = (image: EmailImage) => tileOf(canvasElement, image);
    await userEvent.click(must(control(canvasElement, 'show-all')));
    await waitFor(() => {
      for (const image of FIVE_LARGE.slice(0, 4)) {
        expect(tile(image).querySelector('img')).not.toBeNull();
      }
      expect(slot(tile(fifth), 'image-tile-note')).toHaveTextContent(
        'Too many images open. Hide one to show this.',
      );
      expect(within(tile(fifth)).getByRole('button', { name: 'Show' })).toBeEnabled();
      expect(control(canvasElement, 'show-all')).toBeNull();
      // Show all went from under focus: focus is on the first image's lever, now Hide.
      expect(document.activeElement).toBe(
        within(tile(first)).getByRole('button', { name: 'Hide' }),
      );
      expect(control(canvasElement, 'notes')).toHaveTextContent(
        'Emailed image 5 of 5: Too many images open. Hide one to show this.',
      );
    });
    await expect(LARGE.asked).not.toContain(fifth.imageId);
    await expect(slot(canvasElement, 'toast')).toBeNull();
    await userEvent.click(within(tile(first)).getByRole('button', { name: 'Hide' }));
    await waitFor(() => {
      expect(slot(tile(fifth), 'image-tile-note')).toBeNull();
      expect(control(canvasElement, 'notes')?.textContent).toBe('');
      expect(control(canvasElement, 'show-all')).not.toBeNull();
    });
    await userEvent.click(within(tile(fifth)).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(tile(fifth).querySelector('img')).not.toBeNull();
      expect(slot(tile(fifth), 'image-tile-note')).toBeNull();
    });
  },
};

// ── The route's answers ────────────────────────────────────────────────────────────────────

const GONE = storyImageSource({});

/** The route's 404 (deleted, or its file gone): a toast, and the tile back at rest. */
export const ImageGone: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={GONE} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(slot(canvasElement, 'toast')).toHaveTextContent('This image isn’t available anymore.');
      expect(within(tile()).getByRole('button', { name: 'Show' })).toBeEnabled();
      expect(tile().querySelector('img')).toBeNull();
    });
  },
};

const FAILING: EmailImageSource = {
  ...storyImageSource({}),
  fetchImage: async () => ({ ok: false, why: 'failed' }),
};

/** A fetch that failed: a toast saying to try again, and the tile back at rest. */
export const ImageFailed: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={FAILING} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Download' }));
    await waitFor(() =>
      expect(slot(canvasElement, 'toast')).toHaveTextContent(
        'Couldn’t load this image. Try again.',
      ),
    );
  },
};

// ── Delete ─────────────────────────────────────────────────────────────────────────────────

const TO_DELETE = storyImageSource({ files: paintedFiles([SHORE_JPEG]) });

/**
 * *Delete* asks first — "Delete this image?" — its action arming on the first press and deleting on
 * the second; landed, the shown image is let go, and no receipt is raised.
 */
export const DeleteConfirm: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={TO_DELETE} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(tile().querySelector('img')).not.toBeNull());
    await userEvent.click(within(tile()).getByRole('button', { name: 'Delete' }));
    const dialog = await waitFor(() => must(control(document.body, 'delete-confirm')));
    await waitFor(() => {
      expect(within(dialog).getByRole('heading', { name: 'Delete this image?' })).toBeVisible();
      expect(dialog).toHaveTextContent(
        'It’s removed for good and can’t be brought back. The email will show it as deleted by staff.',
      );
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeVisible();
    });
    const action = within(dialog).getByRole('button', { name: /^Delete/ });
    await userEvent.click(action);
    // Armed, not yet sent.
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: /^Delete/ }));
    await waitFor(() => {
      expect(onWrite).toHaveBeenCalledWith({ act: 'deleteImage', imageId: SHORE_JPEG.imageId });
      expect(control(document.body, 'delete-confirm')).toBeNull();
      // The shown image is let go; nothing is said for a delete that landed.
      expect(tile().querySelector('img')).toBeNull();
      expect(slot(canvasElement, 'toast')).toBeNull();
    });
  },
};

/** Cancel closes the confirm and deletes nothing. */
export const DeleteCanceled: Story = {
  render: () => <Frame item={EMAILED_ONE_IMAGE} source={TO_DELETE} />,
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Delete' }));
    const dialog = await waitFor(() => must(control(document.body, 'delete-confirm')));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(control(document.body, 'delete-confirm')).toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
  },
};

/** The item with one image taken off its message, as the server's read does. */
const without = (was: TicketItem, imageId: string): TicketItem => ({
  ...was,
  messages: was.messages.map((m) =>
    m.inbound?.images === undefined
      ? m
      : {
          ...m,
          inbound: { ...m.inbound, images: m.inbound.images.filter((i) => i.imageId !== imageId) },
        },
  ),
});

/** Another staffer's delete, landing in this story's item while its play runs. */
const elsewhere: { take: ((imageId: string) => void) | null } = { take: null };

/**
 * An item whose deletes take the image off its message, as the server's read does — and, as Convex
 * orders them, before the write itself answers (here a third of a second later). With
 * `readFirst={false}`, the write answers at once and the read lands a second later: the confirm has
 * closed while the deleted image is still drawn.
 */
function Removing({
  item: first,
  source,
  readFirst = true,
}: {
  item: TicketItem;
  source: EmailImageSource;
  readFirst?: boolean;
}) {
  const [item, setItem] = useState(first);
  useEffect(() => {
    elsewhere.take = (imageId) => setItem((was) => without(was, imageId));
    return () => {
      elsewhere.take = null;
    };
  }, []);
  const deleteImage = async (imageId: string) => {
    if (!readFirst) {
      setTimeout(() => setItem((was) => without(was, imageId)), 1000);
      return;
    }
    setItem((was) => without(was, imageId));
    await new Promise((resolve) => setTimeout(resolve, 300));
  };
  return <Frame item={item} source={source} deleteImage={deleteImage} />;
}

/** Opens `image`'s confirm by keys: its Delete focused, then Enter. */
async function openConfirmByKeys(root: HTMLElement, image: EmailImage) {
  const del = within(tileOf(root, image)).getByRole('button', { name: 'Delete' });
  del.focus();
  await waitFor(() => expect(del).toHaveFocus());
  await userEvent.keyboard('{Enter}');
  // Open is not enough: the dialog takes focus a moment after it mounts, and a key pressed before
  // that goes to the tile's Delete, outside it, where the confirm's own shortcut never hears it.
  return waitFor(() => {
    const dialog = must(control(document.body, 'delete-confirm'));
    expect(dialog.contains(document.activeElement)).toBe(true);
    return dialog;
  });
}

/** The first control of `image`'s tile. */
const firstControlOf = (root: HTMLElement, image: EmailImage) =>
  must(tileOf(root, image).querySelector<HTMLElement>('button'));

/** Deletes `image` by keys alone: its Delete focused, Enter, then the confirm's action pressed twice. */
async function deleteByKeys(root: HTMLElement, image: EmailImage) {
  const dialog = await openConfirmByKeys(root, image);
  const action = await waitFor(() => within(dialog).getByRole('button', { name: /^Delete/ }));
  action.focus();
  await waitFor(() => expect(action).toHaveFocus());
  // The first press arms it, the second deletes.
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
  await userEvent.keyboard('{Enter}');
  await waitFor(() =>
    expect(onWrite).toHaveBeenCalledWith({ act: 'deleteImage', imageId: image.imageId }),
  );
  // Read only once the confirm has finished closing.
  await waitFor(() => expect(control(document.body, 'delete-confirm')).toBeNull());
}

/**
 * Deleted by keys, focus goes to the next image's first control once the confirm has closed (the
 * next, though there is one before too) — never to the page — and the pane's keys still act: R
 * resolves.
 */
export const DeleteByKeysFocusesNext: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const [, second, third] = FIVE_IMAGES as [EmailImage, EmailImage, EmailImage];
    await deleteByKeys(canvasElement, second);
    await waitFor(() => {
      expect(canvasElement.querySelector(`[data-image="${second.imageId}"]`)).toBeNull();
      expect(
        within(tileOf(canvasElement, third)).getByRole('button', { name: 'Show' }),
      ).toHaveFocus();
    });
    await userEvent.keyboard('r');
    await waitFor(() => expect(onWrite).toHaveBeenCalledWith({ act: 'resolve' }));
  },
};

/** The last image deleted by keys: no image is left to take focus, so the pane does, and R acts. */
export const DeleteByKeysFocusesPane: Story = {
  render: () => <Removing item={EMAILED_ONE_IMAGE} source={TO_DELETE} />,
  play: async ({ canvasElement }) => {
    await deleteByKeys(canvasElement, SHORE_JPEG);
    const pane = must(canvasElement.querySelector<HTMLElement>('[data-pane="inspector"]'));
    await waitFor(() => {
      expect(canvasElement.querySelector('[data-image]')).toBeNull();
      expect(pane).toHaveFocus();
    });
    await userEvent.keyboard('r');
    await waitFor(() => expect(onWrite).toHaveBeenCalledWith({ act: 'resolve' }));
  },
};

/**
 * The confirm's own shortcut deletes too: ⌘⏎ (or Ctrl+Enter) arms the action, and again deletes it —
 * the kit finds the action by its own slot, which the block leaves alone. Read once the confirm has
 * closed: the image is gone and the next one has focus.
 */
export const DeleteByShortcut: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const [, second, third] = FIVE_IMAGES as [EmailImage, EmailImage, EmailImage];
    const dialog = await openConfirmByKeys(canvasElement, second);
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(slot(dialog, 'alert-dialog-again')).not.toBeNull());
    await expect(onWrite).not.toHaveBeenCalled();
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() =>
      expect(onWrite).toHaveBeenCalledWith({ act: 'deleteImage', imageId: second.imageId }),
    );
    await waitFor(() => {
      expect(control(document.body, 'delete-confirm')).toBeNull();
      expect(canvasElement.querySelector(`[data-image="${second.imageId}"]`)).toBeNull();
      expect(firstControlOf(canvasElement, third)).toHaveFocus();
    });
  },
};

/** The last of several deleted by keys: no image after it, so the one before takes focus. */
export const DeleteLastFocusesPrevious: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const fourth = FIVE_IMAGES[3] as EmailImage;
    const fifth = FIVE_IMAGES[4] as EmailImage;
    await deleteByKeys(canvasElement, fifth);
    await waitFor(() => {
      expect(canvasElement.querySelector(`[data-image="${fifth.imageId}"]`)).toBeNull();
      expect(firstControlOf(canvasElement, fourth)).toHaveFocus();
    });
  },
};

/**
 * The write answers before the read redraws: the confirm closes while the deleted image is still
 * drawn, and focus passes over it to the next image all the same.
 */
export const DeleteBeforeRedrawSkipsIt: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} readFirst={false} />,
  play: async ({ canvasElement }) => {
    const [first, second] = FIVE_IMAGES as [EmailImage, EmailImage];
    await deleteByKeys(canvasElement, first);
    // Closed, and the deleted image still drawn: focus is already past it.
    await waitFor(() => {
      expect(canvasElement.querySelector(`[data-image="${first.imageId}"]`)).not.toBeNull();
      expect(firstControlOf(canvasElement, second)).toHaveFocus();
    });
    // The read lands; focus stays.
    await waitFor(() =>
      expect(canvasElement.querySelector(`[data-image="${first.imageId}"]`)).toBeNull(),
    );
    await expect(firstControlOf(canvasElement, second)).toHaveFocus();
  },
};

/**
 * Escape cancels the confirm: nothing is deleted, and focus is back on that image's Delete. A confirm
 * opened next, for another image, is its own: deleting that one moves focus past it.
 */
export const DeleteEscapeKeepsFocus: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const second = FIVE_IMAGES[1] as EmailImage;
    await openConfirmByKeys(canvasElement, second);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(control(document.body, 'delete-confirm')).toBeNull();
      expect(
        within(tileOf(canvasElement, second)).getByRole('button', { name: 'Delete' }),
      ).toHaveFocus();
    });
    await expect(onWrite).not.toHaveBeenCalled();
    const fourth = FIVE_IMAGES[3] as EmailImage;
    const fifth = FIVE_IMAGES[4] as EmailImage;
    await deleteByKeys(canvasElement, fourth);
    await waitFor(() => {
      expect(canvasElement.querySelector(`[data-image="${fourth.imageId}"]`)).toBeNull();
      expect(firstControlOf(canvasElement, fifth)).toHaveFocus();
    });
  },
};

/**
 * Under an open confirm, another staffer deletes the image before it and then this one: the confirm
 * closes, nothing is asked, and focus goes to the image that was next when it opened — not one past
 * it, though the image before has gone too.
 */
export const DeleteGoneUnderConfirm: Story = {
  render: () => <Removing item={EMAILED_FIVE_IMAGES} source={FIVE} />,
  play: async ({ canvasElement }) => {
    const [first, second, third] = FIVE_IMAGES as [EmailImage, EmailImage, EmailImage];
    await openConfirmByKeys(canvasElement, second);
    must(elsewhere.take)(first.imageId);
    await waitFor(() =>
      expect(canvasElement.querySelector(`[data-image="${first.imageId}"]`)).toBeNull(),
    );
    must(elsewhere.take)(second.imageId);
    await waitFor(() => {
      expect(control(document.body, 'delete-confirm')).toBeNull();
      expect(canvasElement.querySelector(`[data-image="${second.imageId}"]`)).toBeNull();
      expect(firstControlOf(canvasElement, third)).toHaveFocus();
    });
    await expect(onWrite).not.toHaveBeenCalled();
  },
};

const ALREADY_GONE = SUPPORT_STAFF_REFUSAL_MESSAGES.support_image_gone;

/**
 * A refused delete: a toast in the server's own words, naming whose ticket; the image is still
 * there, so focus is back on its Delete.
 */
export const DeleteRefused: Story = {
  render: () => (
    <Frame
      item={EMAILED_ONE_IMAGE}
      source={TO_DELETE}
      deleteImage={async () => {
        throw new ConvexError({ code: 'support_image_gone', message: ALREADY_GONE });
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const tile = () => tileOf(canvasElement, SHORE_JPEG);
    await userEvent.click(within(tile()).getByRole('button', { name: 'Delete' }));
    const dialog = await waitFor(() => must(control(document.body, 'delete-confirm')));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Delete/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Delete/ }));
    await waitFor(() => {
      const toast = must(slot(canvasElement, 'toast'));
      expect(toast).toHaveTextContent('Not saved · A support ticket');
      expect(toast).toHaveTextContent(`Deleting the image: ${ALREADY_GONE}`);
    });
    await waitFor(() => {
      expect(control(document.body, 'delete-confirm')).toBeNull();
      expect(within(tile()).getByRole('button', { name: 'Delete' })).toHaveFocus();
    });
  },
};

/** Kept for a legal reason: no Delete, and the refusal said once in place. */
export const DeleteNotOffered: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector
        item={EMAILED_IMAGES_DELETE_REFUSED}
        onWrite={onWrite}
        imageSource={ONE}
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const tile = tileOf(q, SHORE_JPEG);
        expect(within(tile).queryByRole('button', { name: 'Delete' })).toBeNull();
        expect(within(tile).getByRole('button', { name: 'Show' })).toBeVisible();
        expect(slots(q, 'ticket-refusal')).toHaveLength(1);
        expect(slot(q, 'ticket-refusal')).toHaveTextContent(
          SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_held,
        );
      });
    }
  },
};

/** Resolved, the image can still be deleted: deleting an image decides nothing. */
export const Resolved: Story = {
  render: () => <Frame item={EMAILED_IMAGES_RESOLVED} source={ONE} />,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        within(tileOf(canvasElement, SHORE_JPEG)).getByRole('button', { name: 'Delete' }),
      ).toBeVisible(),
    );
  },
};

// ── Pending, not kept ──────────────────────────────────────────────────────────────────────

/** Images still being brought in, counted under the tiles — and alone, with none kept yet. */
export const Pending: Story = {
  render: () =>
    pair(() => (
      <div className="flex flex-col gap-(--space-4)">
        <StoryTicketInspector
          item={EMAILED_IMAGES_PENDING}
          onWrite={onWrite}
          imageSource={ONE}
          height={520}
        />
        <StoryTicketInspector
          item={EMAILED_ONE_PENDING}
          onWrite={onWrite}
          imageSource={ONE}
          height={520}
        />
      </div>
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const lines = slots(q, 'email-images-pending');
        expect(lines.map((l) => l.textContent)).toEqual([
          '2 images are still being brought in.',
          '1 image is still being brought in.',
        ]);
        // Under the tiles.
        const tile = tileOf(q, SHORE_JPEG);
        expect(
          tile.compareDocumentPosition(must(lines[0])) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      });
    }
  },
};

/**
 * What wasn't kept, a line each, with core's reason — every reason, one of them deleted by staff;
 * an unknown size says none — under the kept image.
 */
export const NotKept: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector item={EMAILED_NOT_KEPT} onWrite={onWrite} imageSource={ONE} />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-attachments-lead')).toHaveTextContent(
          '9 or more attachments weren’t kept:',
        );
        expect(slots(q, 'ticket-attachment').map((f) => f.textContent)).toEqual([
          'whole-roll.jpg · 29.6 MB · Too large to keep',
          'scan.tiff · 4.2 MB · Not an image we keep',
          'odd.png · 89.8 KB · Couldn’t be cleaned of its hidden details',
          'lost.webp · Couldn’t be fetched',
          'sixth.jpg · 2.0 MB · Only the first five images are kept',
          'late.jpg · 1.8 MB · Too many images today',
          'full.jpg · 1.7 MB · No room left to keep it',
          'signature.png · 7.8 KB · Not kept from an automatic reply',
          'deleted.jpg · 2.1 MB · Deleted by staff',
        ]);
        // Each name isolated; the list under the kept image.
        expect(slots(q, 'ticket-attachment-name').every((n) => n.tagName === 'BDI')).toBe(true);
        const tile = tileOf(q, SHORE_JPEG);
        expect(
          tile.compareDocumentPosition(must(slot(q, 'ticket-attachments'))) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      });
    }
  },
};

/** An email with no words, only images: core's line says so, and the images are under it. */
export const ImagesOnly: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector item={EMAILED_IMAGES_ONLY} onWrite={onWrite} imageSource={ONE} />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const opening = must(q.querySelector<HTMLElement>('[data-opening]'));
        expect(slot(opening, 'thread-message-body')).toHaveTextContent(
          'This email had no text, only attachments.',
        );
        expect([...opening.querySelectorAll('[data-email-image-control="image"]')]).toHaveLength(2);
        expect(control(opening, 'show-all')).toBeVisible();
      });
    }
  },
};

// ── Names, and an older server ─────────────────────────────────────────────────────────────

/**
 * A 200-character name with a right-to-left override inside and a second extension at its end:
 * isolated, never cut, never capitals — it wraps inside its tile, at a phone's width too.
 */
export const LongName: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector
        item={EMAILED_LONG_IMAGE_NAME}
        onWrite={onWrite}
        imageSource={ONE}
        width={360}
        height={800}
        narrow
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const name = must(slot(q, 'email-image-name'));
        expect(name.tagName).toBe('BDI');
        expect(name.textContent).toBe(LONG_IMAGE_NAME);
        expect(name.textContent).toHaveLength(200);
        expect(getComputedStyle(name).textOverflow).not.toBe('ellipsis');
        expect(getComputedStyle(name).textTransform).toBe('none');
        expect(name.getClientRects().length).toBeGreaterThan(1);
        // Its tile holds it: the name never runs past the tile's edge.
        const tile = must(name.closest<HTMLElement>('[data-email-image-control="image"]'));
        expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
          tile.getBoundingClientRect().right + 0.5,
        );
        // Its facts after it, in their own order: the override reorders nothing past the name.
        expect(slot(tile, 'image-tile-facts')).toHaveTextContent('PNG · 85.9 KB');
      });
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};

/**
 * The longest capture-time line, a quarter-hour offset and all, in a tile at its narrowest (a phone's
 * width): it wraps inside the tile, every line of it inside, under the facts and above the buttons.
 */
export const LongestTakenLine: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector
        item={EMAILED_LONGEST_TAKEN}
        onWrite={onWrite}
        imageSource={ONE}
        width={360}
        height={800}
        narrow
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const taken = must(slot(q, 'email-image-taken'));
        expect(taken).toHaveTextContent('Taken 31 Dec 2026, 23:59 (camera’s clock, UTC+5:45)');
        const tile = must(taken.closest<HTMLElement>('[data-email-image-control="image"]'));
        const box = tile.getBoundingClientRect();
        expect(Math.round(box.width)).toBe(128);
        // Wrapped, never cut: its text on more than one line, and nothing it holds wider than it.
        const text = document.createRange();
        text.selectNodeContents(taken);
        const lines = [...text.getClientRects()];
        expect(new Set(lines.map((l) => Math.round(l.top))).size).toBeGreaterThan(1);
        expect(taken.scrollWidth).toBeLessThanOrEqual(taken.clientWidth);
        expect(getComputedStyle(taken).overflowWrap).toBe('anywhere');
        for (const line of lines) {
          expect(line.left).toBeGreaterThanOrEqual(box.left - 0.5);
          expect(line.right).toBeLessThanOrEqual(box.right + 0.5);
        }
        // Below the type and size, above the buttons: no line sits on another.
        const own = taken.getBoundingClientRect();
        const facts = must(slot(tile, 'image-tile-facts'));
        expect(facts.firstChild?.textContent).toBe('JPEG · 3.0 MB');
        const typeAndSize = document.createRange();
        typeAndSize.selectNodeContents(must(facts.firstChild));
        // A text box runs a hair past its line box (the font's own height): a pixel of slack.
        expect(own.top).toBeGreaterThanOrEqual(typeAndSize.getBoundingClientRect().bottom - 1);
        const actions = must(slot(tile, 'image-tile-actions')).getBoundingClientRect();
        expect(actions.top).toBeGreaterThanOrEqual(own.bottom - 0.5);
      });
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};

/** A server one deploy older serves no images and no Delete: the email draws as it always has. */
export const OlderServer: Story = {
  render: () => pair(() => <StoryTicketInspector item={IMAGES_BEFORE_FIELDS} onWrite={onWrite} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(must(q.querySelector('[data-opening]'))).toHaveTextContent('Emailed in');
        expect(slot(q, 'email-images')).toBeNull();
        expect(slot(q, 'thread-message-attachments')).toBeNull();
      });
    }
  },
};

// ── A newer server's type ──────────────────────────────────────────────────────────────────

/** An image of a type this build doesn't know: its size alone, Download, and never Show. */
const NEWER = { ...keptImage('scan.avif', 'jpeg', 2_202_010, 1600, 1200), type: 'avif' };

export const UnknownType: Story = {
  render: () =>
    pair(() => (
      <EmailImageSourceContext.Provider value={storyImageSource({})}>
        <EmailImages
          images={[NEWER as unknown as EmailImage]}
          pending={0}
          words={W}
          canDelete={false}
        />
      </EmailImageSourceContext.Provider>
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const tile = tileOf(q, NEWER as unknown as EmailImage);
        expect(slot(tile, 'image-tile-facts')).toHaveTextContent(/^2\.1 MB$/u);
        expect(within(tile).queryByRole('button', { name: 'Show' })).toBeNull();
        expect(within(tile).getByRole('button', { name: 'Download' })).toBeVisible();
      });
    }
  },
};

// ── Real files, in this browser ────────────────────────────────────────────────────────────

const bytesAt = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());

type Px = { w: number; h: number; d: Uint8ClampedArray };

/** An image's pixels as this browser shows it (drawn as the page draws an `<img>` of it). */
async function pixelsOf(url: string): Promise<Px> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.drawImage(img, 0, 0);
  return {
    w: canvas.width,
    h: canvas.height,
    d: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

/**
 * Shown pixel (x, y) of a stored picture `w` × `h` under EXIF `o`: the stored pixel it comes from —
 * the EXIF definitions, written here apart from the console's own transform.
 */
function storedAt(o: number, x: number, y: number, w: number, h: number): [number, number] {
  switch (o) {
    case 2:
      return [w - 1 - x, y];
    case 3:
      return [w - 1 - x, h - 1 - y];
    case 4:
      return [x, h - 1 - y];
    case 5:
      return [y, x];
    case 6:
      return [y, h - 1 - x];
    case 7:
      return [w - 1 - y, h - 1 - x];
    case 8:
      return [w - 1 - y, x];
    default:
      return [x, y];
  }
}

/** Which of the eight orientations of `stored` the `shown` pixels are: the closest, by mean error. */
function shownAs(stored: Px, shown: Px): number {
  let best = { o: 0, err: Number.POSITIVE_INFINITY };
  for (let o = 1; o <= 8; o++) {
    const [w, h] = o >= 5 ? [stored.h, stored.w] : [stored.w, stored.h];
    if (shown.w !== w || shown.h !== h) continue;
    let sum = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [sx, sy] = storedAt(o, x, y, stored.w, stored.h);
        const i = (y * w + x) * 4;
        const j = (sy * stored.w + sx) * 4;
        for (let k = 0; k < 3; k++) sum += Math.abs((shown.d[i + k] ?? 0) - (stored.d[j + k] ?? 0));
      }
    }
    const err = sum / (w * h * 3);
    if (err < best.err) best = { o, err };
  }
  return best.o;
}

type Variant = { image: EmailImage; file: Blob; stored: string };

/**
 * Core's own fixtures — a JPEG, a PNG and a WebP — kept by core's cleaner, then retagged with each
 * of the eight orientations (the cleaner's own block, its value changed): 24 files, each served with
 * the facts the server serves (its shown size swapped for 5–8).
 */
async function orientationVariants(): Promise<Variant[]> {
  const out: Variant[] = [];
  for (const [type, url] of [
    ['jpeg', jpegO6Url],
    ['png', pngO6Url],
    ['webp', webpO6Url],
  ] as const) {
    const kept = cleanImage(await bytesAt(url));
    if (!kept.ok) throw new Error(`${type} not kept: ${kept.why}`);
    const mime = IMAGE_CONTENT_TYPES[type];
    const stored = URL.createObjectURL(
      new Blob([retagOrientation(type, kept.bytes, 1)], { type: mime }),
    );
    for (let o = 1; o <= 8; o++) {
      const turned = o >= 5;
      const image = keptImage(
        `${type}-o${o}.${type}`,
        type,
        kept.bytes.length,
        turned ? kept.height : kept.width,
        turned ? kept.width : kept.height,
        o,
      );
      const file = new Blob([retagOrientation(type, kept.bytes, o)], { type: mime });
      out.push({ image, file, stored });
    }
  }
  return out;
}

function Variants({ load }: { load: () => Promise<Variant[]> }) {
  const [variants, setVariants] = useState<Variant[] | null>(null);
  if (variants === null) {
    void load().then(setVariants);
    return null;
  }
  const source = storyImageSource({
    files: Object.fromEntries(variants.map((v) => [v.image.imageId, async () => v.file])),
  });
  return (
    <div data-story="variants" style={{ width: 788 }}>
      <EmailImageSourceContext.Provider value={source}>
        <EmailImages
          images={variants.map((v) => v.image)}
          pending={0}
          words={W}
          canDelete={false}
        />
      </EmailImageSourceContext.Provider>
    </div>
  );
}

const VARIANTS = orientationVariants();

/**
 * **Every orientation upright, in this browser** — the cleaner's JPEG, PNG and WebP in each of the
 * eight orientations, mirrored and squarely turned alike: *Show all*, and each shown image is the
 * upright picture, pixel for pixel. Chromium draws JPEG's and PNG's orientation itself and WebP's
 * not at all; the probe finds which, and only WebP is turned.
 */
export const EveryOrientationUpright: Story = {
  render: () => <Variants load={() => VARIANTS} />,
  play: async ({ canvasElement }) => {
    const variants = await VARIANTS;
    const root = await waitFor(() =>
      must(canvasElement.querySelector<HTMLElement>('[data-story="variants"]')),
    );
    await userEvent.click(within(root).getByRole('button', { name: 'Show all' }));
    await waitFor(
      () => {
        for (const { image } of variants) {
          const img = must(tileOf(root, image).querySelector<HTMLImageElement>('img'));
          expect(img.complete && img.naturalWidth > 0).toBe(true);
        }
      },
      { timeout: 10_000 },
    );
    const wrong: string[] = [];
    for (const { image, stored } of variants) {
      const img = must(tileOf(root, image).querySelector<HTMLImageElement>('img'));
      const as = shownAs(await pixelsOf(stored), await pixelsOf(img.src));
      // Shown as the stored picture under its own orientation: upright.
      if (as !== image.orientation) wrong.push(`${image.name} shown as o${as}`);
    }
    await expect(wrong).toEqual([]);
  },
};

/**
 * **A real HEIC converted, in this browser**: Chromium can't draw HEIC, so core's own fixture (stored
 * 128 × 96, turned a quarter in its container) goes through the real converter — its worker, libheif,
 * the JPEG saved in the worker — and comes out upright, 96 × 128, matching the upright fixture turned.
 */
const HEIC_O6 = keptImage('IMG_0006.HEIC', 'heic', 4000, 96, 128, 6);
const REAL_HEIC = {
  ...storyImageSource({
    files: {
      [HEIC_O6.imageId]: async () => new Blob([await bytesAt(heicO6Url)], { type: 'image/heic' }),
    },
  }),
  convertHeic: lazyConvertHeic,
};

export const HeicRealConverter: Story = {
  render: () => (
    <div style={{ width: 788 }}>
      <EmailImageSourceContext.Provider value={REAL_HEIC}>
        <EmailImages images={[HEIC_O6]} pending={0} words={W} canDelete={false} />
      </EmailImageSourceContext.Provider>
    </div>
  ),
  play: async ({ canvasElement }) => {
    // This browser can't draw it: the converter is what shows it.
    const native = await browserDecode(
      URL.createObjectURL(new Blob([await bytesAt(heicO6Url)], { type: 'image/heic' })),
    );
    await expect(native).toBeNull();
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show' }));
    const img = await waitFor(
      () => {
        const found = must(tileOf(canvasElement, HEIC_O6).querySelector<HTMLImageElement>('img'));
        expect(found.complete && found.naturalWidth > 0).toBe(true);
        return found;
      },
      { timeout: 20_000 },
    );
    await expect([img.naturalWidth, img.naturalHeight]).toEqual([96, 128]);
    // The upright fixture, converted the same way, is the stored picture: shown as it turned by 6.
    const upright = await lazyConvertHeic(
      new Blob([await bytesAt(heicO1Url)], { type: 'image/heic' }),
      new AbortController().signal,
    );
    if (!upright.ok) throw new Error('heic-o1 not converted');
    const stored = await pixelsOf(URL.createObjectURL(upright.blob));
    await expect(shownAs(stored, await pixelsOf(img.src))).toBe(6);
  },
};
