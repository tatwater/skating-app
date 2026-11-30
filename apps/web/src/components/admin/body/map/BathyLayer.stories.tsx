import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { MASCOMA_CONTOURS } from '@/components/skater/map/mapStoryDepth';
import { BodyBoard } from '../frame/bodyBoard';
import { MASCOMA_BOUNDS, MASCOMA_ID, MASCOMA_SCENE } from '../frame/bodyFixtures';
import { shapeMapScene } from '../tabs/shape/shapeModel';
import { BodyMapStillView } from './BodyMap';
import { BATHY_WORDS, bathyScene, withBathy } from './bathyContours';
import { mergeScenes } from './bodyScene';

/**
 * **The Body console's Bathy layer** — the rack's *Bathy* switch drawing the body's contour lines.
 * A story can't read the contour archive (the bucket answers only the app's own addresses), so the
 * still stands Mascoma's real NH GRANIT isobaths (the skater stories' `MASCOMA_CONTOURS`) in for
 * its tiles, painted as the live layer paints them: the depth ramp's line for each band, a 25 ft
 * multiple in its index ink a touch heavier, over the water and under the shore, the bays and the
 * marks. With no contours on record the row is disabled and says why; with no archive configured
 * there is no row.
 */
const meta = {
  title: 'Admin/Body/Bathy layer',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Stands for the archive's address: the still reads nothing from it. */
const STORY_ARCHIVE = 'https://fixture.invalid/bathymetry.pmtiles';

type Coverage = Parameters<typeof bathyScene>[1];

/** Its parent's size, measured: what the still map is drawn at. */
function Measured({ children }: { children: (w: number, h: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="absolute inset-0">
      {size !== null && size.w > 0 && children(size.w, size.h)}
    </div>
  );
}

/** The Body console on Shape, its map's Bathy row as the deployment and the coverage make it. */
function Console({
  archive = STORY_ARCHIVE,
  coverage: given = { hasBathymetry: true },
  checking = false,
  on = false,
  aerial = false,
}: {
  archive?: string;
  coverage?: Coverage;
  /** The coverage read still on its way. */
  checking?: boolean;
  /** The switch on as the board opens. */
  on?: boolean;
  aerial?: boolean;
}) {
  const coverage = checking ? undefined : given;
  const frame = withBathy(MASCOMA_SCENE, bathyScene(archive, coverage, { _id: MASCOMA_ID }));
  const scene = mergeScenes(frame, {
    ...shapeMapScene(null, null),
    ...(on && { layers: { ...shapeMapScene(null, null).layers, bathy: true } }),
  });
  return (
    <BodyBoard
      map={
        <Measured>
          {(w, h) => (
            <BodyMapStillView
              bbox={MASCOMA_BOUNDS}
              scene={scene}
              resetKey="shape"
              width={w}
              height={h}
              aerial={aerial}
              contourLines={MASCOMA_CONTOURS}
            />
          )}
        </Measured>
      }
    />
  );
}

const bathyRow = (canvasElement: HTMLElement) =>
  within(canvasElement).queryByRole('switch', { name: /Bathy/i });
const contourCount = (canvasElement: HTMLElement) =>
  canvasElement.querySelectorAll('[data-slot="body-map-contour"]').length;

/** Bathy on: Mascoma's lines in the depth ramp, under the shore, the bays and the marks. */
export const On: Story = {
  render: () => <Console on />,
  play: async ({ canvasElement }) => {
    const row = bathyRow(canvasElement) as HTMLElement;
    await expect(row).toHaveAttribute('aria-checked', 'true');
    await expect(contourCount(canvasElement)).toBe(MASCOMA_CONTOURS.length);
    // Off takes them away; on brings them back.
    await userEvent.click(row);
    await expect(contourCount(canvasElement)).toBe(0);
    await userEvent.click(row);
    await expect(contourCount(canvasElement)).toBe(MASCOMA_CONTOURS.length);
  },
};

/** The same, light. */
export const OnLight: Story = {
  ...On,
  globals: { surface: 'admin', mode: 'light' },
};

/** Off, as every body first opens: the row on offer, nothing drawn. */
export const Offered: Story = {
  render: () => <Console />,
  play: async ({ canvasElement }) => {
    const row = bathyRow(canvasElement) as HTMLElement;
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await expect(row).not.toHaveAttribute('aria-disabled');
    await expect(contourCount(canvasElement)).toBe(0);
  },
};

/** Over the summer aerial: the lines take the dark map's inks, as everything the map draws does. */
export const OnOverSummerAerial: Story = {
  render: () => <Console on aerial />,
  play: async ({ canvasElement }) => {
    await expect(contourCount(canvasElement)).toBe(MASCOMA_CONTOURS.length);
  },
};

/** The same, light: the inks are the dark map's in either theme. */
export const OnOverSummerAerialLight: Story = {
  ...OnOverSummerAerial,
  globals: { surface: 'admin', mode: 'light' },
};

/** No contours on record: the row disabled, as any row with nothing to draw, saying why. */
export const NoBathymetry: Story = {
  render: () => <Console coverage={{ hasBathymetry: false }} />,
  play: async ({ canvasElement }) => {
    const row = bathyRow(canvasElement) as HTMLElement;
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(row);
    await waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        BATHY_WORDS.none,
      ),
    );
    await userEvent.unhover(row);
  },
};

/** The same, light. */
export const NoBathymetryLight: Story = {
  ...NoBathymetry,
  globals: { surface: 'admin', mode: 'light' },
};

/** The coverage read still on its way: disabled, and saying it is checking. */
export const Checking: Story = {
  render: () => <Console checking />,
  play: async ({ canvasElement }) => {
    const row = bathyRow(canvasElement) as HTMLElement;
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await expect(
      document.getElementById(row.getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent(BATHY_WORDS.checking);
  },
};

/** No contour archive configured for this deployment: no Bathy row at all. */
export const NoArchive: Story = {
  render: () => <Console archive="" />,
  play: async ({ canvasElement }) => {
    await expect(bathyRow(canvasElement)).toBeNull();
    await expect(within(canvasElement).getByRole('switch', { name: /Outline/i })).toBeVisible();
  },
};
