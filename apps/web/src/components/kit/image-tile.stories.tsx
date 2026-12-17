import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { Button } from './button';
import { ImageTile } from './image-tile';
import { must } from './storyKit';

/** A 4 × 3 picture as a data URL (a red top-left block), so the shown tile draws a real image. */
function picture(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 30;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#c8d0d8';
  ctx.fillRect(0, 0, 40, 30);
  ctx.fillStyle = '#dc2828';
  ctx.fillRect(0, 0, 10, 10);
  return canvas.toDataURL('image/png');
}

const FRAME = { width: 128, height: 96 };
const onOpen = fn();

/**
 * The image tile (first used by the Inbox's emailed images), in each state: at rest (only its
 * shape and a photo icon), loading, shown (the image in the same box, a button that opens it), and
 * one that can't be shown (its note, the icon slashed) — a tall one, a panorama and the thinnest
 * shapes either way (3:1) among them, every word the caller's. The levers stack, each the tile's
 * width: Show, Download and Delete; Hide in Show's place; a Download still loading.
 */
function Tiles() {
  const actions = (
    <>
      <Button size="xs">Show</Button>
      <Button size="xs">Download</Button>
      <Button size="xs">Delete</Button>
    </>
  );
  const busy = (
    <>
      <Button size="xs">Hide</Button>
      <Button size="xs" loading>
        Download
      </Button>
      <Button size="xs">Delete</Button>
    </>
  );
  return (
    <div className="flex flex-wrap items-start gap-(--space-3)">
      <ImageTile
        data-story="rest"
        frame={FRAME}
        box={{ width: 72, height: 96 }}
        state="rest"
        name={<bdi>IMG_2041.jpg</bdi>}
        facts="JPEG · 3.0 MB"
        actions={actions}
      />
      <ImageTile
        data-story="loading"
        frame={FRAME}
        box={{ width: 128, height: 43 }}
        state="loading"
        loadingLabel="Loading the image"
        name={<bdi>whole-lake-panorama.webp</bdi>}
        facts="WebP · 4.2 MB"
        actions={busy}
      />
      <ImageTile
        data-story="rest-tall"
        frame={FRAME}
        box={{ width: 32, height: 96 }}
        state="rest"
        name={<bdi>ice-auger.png</bdi>}
        facts="PNG · 0.9 MB"
        actions={actions}
      />
      <ImageTile
        data-story="rest-wide"
        frame={FRAME}
        box={{ width: 128, height: 43 }}
        state="rest"
        name={<bdi>shoreline-strip.jpg</bdi>}
        facts="JPEG · 1.4 MB"
        actions={actions}
      />
      <ImageTile
        data-story="shown-tall"
        frame={FRAME}
        box={{ width: 72, height: 96 }}
        state="shown"
        src={picture()}
        alt="Emailed image 4 of 4"
        openLabel="Open image 4 larger"
        name={<bdi>skater.jpg</bdi>}
        facts="JPEG · 1.8 MB"
        actions={busy}
      />
      <ImageTile
        data-story="shown"
        frame={FRAME}
        box={{ width: 128, height: 96 }}
        state="shown"
        src={picture()}
        alt="Emailed image 3 of 4"
        openLabel="Open image 3 larger"
        onOpen={onOpen}
        name={<bdi>shore.jpg</bdi>}
        facts="JPEG · 2.1 MB"
        actions={<Button size="xs">Hide</Button>}
      />
      <ImageTile
        data-story="cant"
        frame={FRAME}
        box={{ width: 128, height: 96 }}
        state="cant"
        note="This browser can’t show HEIC images. Download it to open it."
        name={<bdi>{`${'a-very-long-file-name-'.repeat(4)}.heic`}</bdi>}
        facts="HEIC · 2.8 MB"
      />
    </div>
  );
}

const meta = {
  title: 'Kit/ImageTile',
  component: Tiles,
  parameters: { fourUp: true },
} satisfies Meta<typeof Tiles>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourUp: Story = {
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      const tile = (name: string) => must(q.querySelector<HTMLElement>(`[data-story="${name}"]`));
      const part = (name: string, slot: string) =>
        must(tile(name).querySelector<HTMLElement>(`[data-slot="${slot}"]`));
      await waitFor(() => {
        // Every tile the same frame, so a row of them lines up.
        for (const name of ['rest', 'loading', 'shown', 'cant']) {
          const frame = part(name, 'image-tile-frame').getBoundingClientRect();
          expect(frame.width).toBeCloseTo(128, 0);
          expect(frame.height).toBeCloseTo(96, 0);
        }
        // At rest: only the shape, in its own proportions, hidden from a reader; no image.
        const shape = part('rest', 'image-tile-shape');
        expect(shape.getBoundingClientRect().width).toBeCloseTo(72, 0);
        expect(shape).toHaveAttribute('aria-hidden', 'true');
        expect(tile('rest').querySelector('img')).toBeNull();
        // Loading: said for a reader.
        expect(
          within(tile('loading')).getByRole('img', { name: 'Loading the image' }),
        ).toBeVisible();
        // Shown: the image in the same box, a button that opens it; out of analytics.
        const open = within(tile('shown')).getByRole('button', { name: 'Open image 3 larger' });
        expect(open.getBoundingClientRect().width).toBeCloseTo(128, 0);
        const img = must(tile('shown').querySelector('img'));
        expect(img).toHaveAttribute('alt', 'Emailed image 3 of 4');
        expect(open.classList.contains('ph-no-capture')).toBe(true);
        // Can't: its note, and no image.
        expect(part('cant', 'image-tile-note')).toHaveTextContent(
          'This browser can’t show HEIC images. Download it to open it.',
        );
        // The shape, and the image when shown, start at the frame's left, in line with the name.
        for (const [name, slot] of [
          ['rest', 'image-tile-shape'],
          ['rest-tall', 'image-tile-shape'],
          ['loading', 'image-tile-shape'],
          ['shown', 'image-tile-open'],
          ['shown-tall', 'image-tile-open'],
        ] as const) {
          expect(part(name, slot).getBoundingClientRect().left).toBeCloseTo(
            part(name, 'image-tile-name').getBoundingClientRect().left,
            0,
          );
        }
        // At rest a photo icon marks the shape, slashed when it can't be shown, inside even the
        // thinnest shape either way; loading, the spinner takes its place.
        for (const name of ['rest', 'rest-tall', 'rest-wide', 'cant']) {
          const icon = part(name, 'image-tile-icon').getBoundingClientRect();
          const shape = part(name, 'image-tile-shape').getBoundingClientRect();
          expect(icon.width).toBeGreaterThan(0);
          expect(icon.left).toBeGreaterThanOrEqual(shape.left);
          expect(icon.right).toBeLessThanOrEqual(shape.right);
          expect(icon.top).toBeGreaterThanOrEqual(shape.top);
          expect(icon.bottom).toBeLessThanOrEqual(shape.bottom);
          // Centered in the shape.
          expect((icon.left + icon.right) / 2).toBeCloseTo((shape.left + shape.right) / 2, 0);
        }
        expect(part('rest', 'image-tile-icon').getAttribute('data-icon')).toBe('image');
        expect(part('cant', 'image-tile-icon').getAttribute('data-icon')).toBe('image-slash');
        expect(tile('loading').querySelector('[data-slot="image-tile-icon"]')).toBeNull();
        // The levers stack: one column, every one the tile's full width, none overflowing — with
        // Hide in Show's place and a Download still loading too.
        for (const name of ['rest', 'loading', 'rest-tall', 'shown-tall']) {
          const tileWidth = tile(name).getBoundingClientRect().width;
          const levers = [...part(name, 'image-tile-actions').children] as HTMLElement[];
          expect(levers).toHaveLength(3);
          const lefts = new Set(levers.map((b) => Math.round(b.getBoundingClientRect().left)));
          expect(lefts.size).toBe(1);
          for (const b of levers) {
            expect(b.getBoundingClientRect().width).toBeCloseTo(tileWidth, 0);
            expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth + 1);
          }
        }
        // A name wraps inside its tile, never cut, never capitals, out of analytics.
        const name = part('cant', 'image-tile-name');
        expect(name.getClientRects().length).toBeGreaterThan(0);
        expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1);
        expect(getComputedStyle(name).textTransform).toBe('none');
        expect(name.classList.contains('ph-no-capture')).toBe(true);
      });
    }
    const first = must(quads[0]);
    await userEvent.click(within(first).getByRole('button', { name: 'Open image 3 larger' }));
    await expect(onOpen).toHaveBeenCalledTimes(1);
  },
};
