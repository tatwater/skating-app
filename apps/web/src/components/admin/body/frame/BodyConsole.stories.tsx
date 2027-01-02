import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useRef, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import type { ReadFailure } from '@/components/admin/reads/consoleReads';
import { computedColor, contrastBetween, resolvePx, sameColor } from '@/components/kit/measure';
import { RetryNote } from '@/components/kit/retry-note';
import {
  expectControlsInside,
  expectNoSidewaysScroll,
  faceLoaded,
  must,
  settled,
} from '@/components/kit/storyKit';
import { fitCamera } from '@/lib/mapSurface';
import { frameInRealBox, MAX_ZOOM } from '../map/bodyMapFraming';
import { adminToken } from '../map/bodyMapPalette';
import { FIT_PADDING } from '../map/useBodyMapCanvas';
import type { MergeFlowProps } from '../tabs/shape/MergeFlow';
import {
  MERGE_HEAVY,
  MERGE_REFUSED,
  MERGE_TO_CRYSTAL,
  MERGE_UNMERGING,
} from '../tabs/shape/mergeFixtures';
import { BodyBoard, BodyGoneBoard } from './bodyBoard';
import { CAPPED_HISTORY, MASCOMA_BOUNDS, NEIGHBOR_ID, NEIGHBOR_POLYGON } from './bodyFixtures';
import { NOT_COMPUTED } from './bodyModel';

/**
 * Boards 5.4.1 Body | Shape and 5.4.1 Shape | Scrolled: the Body console as an admin first finds
 * it, in the console's frame at the boards' 1440 × 900, on the boards' day (14 Oct 2026). The map is
 * the still — the same chrome over an SVG of Mascoma's real dev outline. Render one beside its board
 * to compare.
 */
const meta = {
  title: 'Admin/Body/Console',
  component: BodyBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof BodyBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One animation frame: what Base UI's popups wait on between their styles. */
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];

/** Board 5.4.1 — Shape, as an admin first finds it: no task, no mode. */
export const Shape: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    await expect(page.getByRole('heading', { level: 1, name: 'Mascoma Lake' })).toBeVisible();
    // The way back, in the top bar: a long left arrow before *Corpus*, unheard — the name is the label.
    const back = page.getByRole('button', { name: 'Corpus' });
    await expect(back).toBeVisible();
    const arrow = back.querySelector('svg[data-slot="return-arrow"]');
    await expect(arrow).toHaveAttribute('aria-hidden', 'true');
    // Before the label: the first thing in the button's label.
    const label = back.querySelector('[data-slot="label"]');
    await expect(label?.firstElementChild).toBe(arrow);
    await expect(label).toHaveTextContent(/^Corpus$/);
    // The tab grid: ten tabs, Shape open, the amber square on Water alone.
    const tabs = page.getAllByRole('tab');
    await expect(tabs.map((t) => t.textContent?.replace('(Missing something)', '').trim())).toEqual(
      [
        'Shape',
        'Names',
        'Places',
        'Access',
        'Water',
        'Imagery',
        'Hazards',
        'Standing',
        'Links',
        'Lake cams',
      ],
    );
    await expect(page.getByRole('tab', { name: /Shape/ })).toHaveAttribute('aria-selected', 'true');
    const flagged = tabs.filter((t) => t.querySelector('[data-slot="tabs-flag"]') !== null);
    await expect(flagged.map((t) => t.textContent)).toEqual(['Water(Missing something)']);
    // Completeness: 9 / 10, bathymetry missing, said in amber.
    await expect(page.getByRole('meter', { name: /Complete/ })).toHaveAttribute(
      'aria-valuenow',
      '9',
    );
    const missing = slot(canvasElement, 'body-missing');
    await expect(missing).toHaveTextContent('Missing bathymetry');
    await expect(getComputedStyle(missing).color).toEqual(
      sameColor(computedColor(missing, 'var(--warn)')),
    );
    // The map: the graticule labeled at its edges, the key listing what the map draws.
    const labels = slots(canvasElement, 'map-graticule-label').map((l) => l.textContent ?? '');
    await expect(labels.some((l) => /^43\.\d{2}°N$/.test(l))).toBe(true);
    await expect(labels.some((l) => /^72\.\d{2}°W$/.test(l))).toBe(true);
    const key = [...slot(canvasElement, 'map-key').querySelectorAll('li')].map(
      (li) => li.textContent,
    );
    await expect(key).toEqual([
      'Put-in',
      'Lot',
      'Island',
      'Beach',
      'Bridge',
      'Dam',
      'River',
      'Town',
      'Camp',
      'Point',
    ]);
    // The bays, named along their basins.
    const bayNames = slots(canvasElement, 'body-map-label').map((l) => l.textContent);
    await expect(bayNames).toEqual(['Mascoma North', 'Mascoma South']);
    // Shape's three ways to start a bay, each with its key.
    await expect(
      slots(canvasElement, 'bay-way').map((b) => b.getAttribute('aria-keyshortcuts')),
    ).toEqual(['C', 'F', 'P']);
  },
};

/**
 * Board 5.4.1 Shape | Scrolled — the left column scrolled: the lockup folds to the name and its kind
 * on one line over its rule; the figures, completeness and boost scroll away with the record. The
 * board's one hover plate is Relham Island.
 */
export const ShapeScrolled: Story = {
  name: 'Shape | Scrolled',
  args: { hoverId: 'landmark:lm0' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    const scroller = slot(canvasElement, 'body-left-scroll');
    scroller.scrollTop = 506;
    scroller.dispatchEvent(new Event('scroll'));
    await waitFor(() =>
      expect(slot(canvasElement, 'record-lockup')).toHaveAttribute('data-folded'),
    );
    const plate = slot(canvasElement, 'map-hover-plate');
    await expect(plate).toHaveTextContent('Island · OSM');
    await expect(plate).toHaveTextContent('Relham Island');
  },
};

/** Board 5.4.1 in the console's light map. */
export const ShapeLight: Story = {
  globals: { surface: 'admin', mode: 'light' },
  play: async ({ canvasElement }) => {
    const name = slot(canvasElement, 'record-lockup-name');
    await faceLoaded(name);
    await expect(getComputedStyle(name).color).toEqual(sameColor(computedColor(name, 'var(--fg)')));
  },
};

/** Board 5.4.1 Scrolled in the light map. */
export const ShapeScrolledLight: Story = {
  ...ShapeScrolled,
  name: 'Shape | Scrolled · Light',
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * Shape with the summer aerial on: the rack's last row lit, the photograph's stand-in over the
 * fills and under the shore (a story can't fetch it — `Summer aerial (live)` draws the real one),
 * its date the row's sub-line, and the dock the scale and the zoom pair alone.
 */
export const SummerAerial: Story = {
  args: { aerial: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const aerial = page.getByRole('switch', { name: 'Summer aerial' });
    await expect(aerial).toBeChecked();
    // Every row's name sits on its plate: none runs off the rack.
    for (const row of slots(canvasElement, 'switch-row')) {
      const label = must(row.querySelector<HTMLElement>('[data-slot="switch-label"]'));
      await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
        row.getBoundingClientRect().right,
      );
    }
    const credit = slot(canvasElement, 'body-map-aerial-credit');
    await expect(credit).toHaveTextContent(/^NAIP Jun 2023$/);
    await expect(aerial).toHaveAccessibleDescription('NAIP Jun 2023');
    await expectRackCredit(canvasElement);
    await expect(slot(canvasElement, 'body-map-aerial-still')).toBeInTheDocument();
    // The bottom-right corner is the scale and the zoom pair again: no plates in the dock.
    await expect(slot(canvasElement, 'map-dock')).not.toContainElement(credit);
    await expect(canvasElement.querySelector('[data-map-plate]')).toBeNull();
    await expectScaleReads(canvasElement);
    await expectDockClear(canvasElement);
  },
};

/** Turned off again, the map is as it was: no stand-in, no credit, the scale as it always was. */
export const SummerAerialOff: Story = {
  args: { aerial: true },
  play: async ({ canvasElement }) => {
    const aerial = within(canvasElement).getByRole('switch', { name: 'Summer aerial' });
    await userEvent.click(aerial);
    await expect(aerial).not.toBeChecked();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-still"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-credit"]')).toBeNull();
    // The row's plate is one row tall again.
    const row = slot(canvasElement, 'body-map-aerial-row').getBoundingClientRect();
    near(row.height, aerial.getBoundingClientRect().height);
    const scale = slot(canvasElement, 'map-scale');
    await expect(scale).toHaveAttribute('data-dress', 'bare');
    await expect(getComputedStyle(slot(canvasElement, 'map-scale-label')).textShadow).toBe('none');
  },
};

/**
 * The same, light: a photograph is dark ground whatever the theme, so the map's own inks — the
 * still's drawing, the graticule, the scene's labels, the scale — are the dark map's, while the
 * chrome on its plates (the rack and the date in it, the zoom pair, the key, the marks) keeps the
 * light theme. Turned off, the light inks come straight back.
 */
export const SummerAerialLight: Story = {
  args: { aerial: true },
  globals: { surface: 'admin', mode: 'light' },
  play: async ({ canvasElement }) => {
    // The `--fg2` an element resolves (an SVG's too), and a token's hex, both as computed colors.
    const token = (el: Element) =>
      computedColor(canvasElement, getComputedStyle(el).getPropertyValue('--fg2'));
    const as = (hex: string) => sameColor(computedColor(canvasElement, hex));
    const onMap = () => [
      slot(canvasElement, 'body-map-still'),
      slot(canvasElement, 'map-graticule'),
      slot(canvasElement, 'body-map-label'),
      slot(canvasElement, 'map-scale'),
    ];
    for (const el of onMap()) await expect(token(el)).toEqual(as(adminToken('dark', 'fg2')));
    // The scene's quiet labels draw in the dark map's ink, light on the photograph.
    await expect(getComputedStyle(slot(canvasElement, 'body-map-label')).color).toEqual(
      as(adminToken('dark', 'fg3')),
    );
    for (const el of [
      slot(canvasElement, 'map-layer-rack'),
      slot(canvasElement, 'map-key'),
      slot(canvasElement, 'body-map-point'),
      must(canvasElement.querySelector('[data-map-zoom]')),
      slot(canvasElement, 'body-map-aerial-credit'),
    ]) {
      await expect(token(el)).toEqual(as(adminToken('light', 'fg2')));
    }
    await expectRackCredit(canvasElement);
    await expectScaleReads(canvasElement);
    await userEvent.click(within(canvasElement).getByRole('switch', { name: 'Summer aerial' }));
    for (const el of onMap()) await expect(token(el)).toEqual(as(adminToken('light', 'fg2')));
  },
};

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(0.5);

/**
 * The date and its state under the *Summer aerial* row: on the row's own plate, each line on one
 * line, **starting at the switch's left edge** (founder, 2026-11-29) and ending inside the row's
 * inner edge (Chromium on Linux rounds glyphs differently: tolerances, never exact widths); *Try
 * again* at the same left edge, inside the plate; and the words hold AA on the plate, over black
 * and over white.
 */
async function expectRackCredit(root: HTMLElement) {
  const plate = slot(root, 'body-map-aerial-row');
  const box = plate.getBoundingClientRect();
  const track = must(
    root.querySelector<HTMLElement>('[data-layer="summerAerial"] [data-slot="switch-track"]'),
  );
  const left = track.getBoundingClientRect().left;
  const row = must(root.querySelector<HTMLElement>('[data-layer="summerAerial"]'));
  const inner =
    row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight);
  const credit = slot(root, 'body-map-aerial-credit');
  await expect(plate).toContainElement(credit);
  for (const line of credit.querySelectorAll<HTMLElement>(
    '[data-slot="body-map-aerial-date"], [data-slot="body-map-aerial-state"]',
  )) {
    await expect(line.getClientRects()).toHaveLength(1);
    await expect(line.getBoundingClientRect().height).toBeLessThan(resolvePx(line, '1.5em'));
    const r = line.getBoundingClientRect();
    await expect(Math.abs(r.left - left)).toBeLessThanOrEqual(1);
    await expect(r.right).toBeLessThanOrEqual(inner + 1);
    const ink = getComputedStyle(line).color;
    for (const under of ['#000000', '#ffffff']) {
      await expect(
        contrastBetween(plate, [ink], [under, getComputedStyle(plate).backgroundColor]),
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
  const retry = root.querySelector<HTMLElement>('[data-slot="body-map-aerial-retry"]');
  if (retry !== null) {
    const r = retry.getBoundingClientRect();
    await expect(Math.abs(r.left - left)).toBeLessThanOrEqual(1);
    await expect(r.right).toBeLessThanOrEqual(box.right + 0.5);
    await expect(r.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
  }
}

/** The credit's lines as drawn (`body-map-aerial-date`), each one's text. */
const dateLines = (root: HTMLElement) =>
  slots(root, 'body-map-aerial-date').map((el) => el.textContent ?? '');

/**
 * The scale over the photograph, no plate: the dark map's ink ringed in its ground, so the label
 * holds AA against its own ring whatever the photograph does past it (the rendered contrast over
 * the real photograph is measured beside the live stories, not here).
 */
async function expectScaleReads(root: HTMLElement) {
  const scale = slot(root, 'map-scale');
  await expect(scale).toHaveAttribute('data-dress', 'halo');
  const label = slot(root, 'map-scale-label');
  const ground = getComputedStyle(scale).getPropertyValue('--map-ground');
  await expect(getComputedStyle(label).textShadow).toContain(computedColor(scale, ground));
  await expect(contrastBetween(scale, [getComputedStyle(label).color], [ground])).toBeGreaterThan(
    4.5,
  );
  await expect(label.getClientRects()).toHaveLength(1);
}

/**
 * *Try again* (in the rack), the scale and the zoom pair, in each state: none over another, the
 * zoom pair or the graticule's labels, and all inside the map.
 */
async function expectDockClear(root: HTMLElement) {
  const map = slot(root, 'body-map').getBoundingClientRect();
  const chrome =
    '[data-map-plate], [data-slot="map-scale"], [data-slot="body-map-aerial-row"], [data-map-zoom]';
  // Each outermost: a plate's own scale is the plate.
  const boxes = [...root.querySelectorAll<HTMLElement>(chrome)]
    .filter((el) => el.parentElement?.closest(chrome) == null)
    .map((el) => el.getBoundingClientRect());
  const labels = slots(root, 'map-graticule-label').map((el) => el.getBoundingClientRect());
  const mode = root.querySelector('[data-slot="map-mode-bar"]')?.getBoundingClientRect();
  const apart = (a: DOMRect, b: DOMRect) =>
    a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
  for (const [i, a] of boxes.entries()) {
    await expect(a.left).toBeGreaterThanOrEqual(map.left);
    await expect(a.right).toBeLessThanOrEqual(map.right + 0.5);
    for (const b of boxes.slice(i + 1)) await expect(apart(a, b)).toBe(true);
    for (const l of labels) await expect(apart(a, l)).toBe(true);
    if (mode !== undefined) await expect(apart(a, mode)).toBe(true);
  }
}

/**
 * The flights under the view span two months (the pilot's Champlain north end reads so, across the
 * Vermont–New York line): a range, on one line under the switch — whole where it fits the rack, in
 * short years (*NAIP Jul ’24 – Aug ’25*) where it doesn't — and a reader hears it whole.
 */
export const SummerAerialRange: Story = {
  args: { aerial: true, aerialRange: { from: '2024-07-14', to: '2025-08-02' } },
  play: async ({ canvasElement }) => {
    const whole = 'NAIP Jul 2024 – Aug 2025';
    await expect(
      within(canvasElement).getByRole('switch', { name: 'Summer aerial' }),
    ).toHaveAccessibleDescription(whole);
    const lines = dateLines(canvasElement);
    await expect(lines).toHaveLength(1);
    await expect([whole, 'NAIP Jul ’24 – Aug ’25']).toContain(lines[0]);
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
  },
};

/**
 * The widest range the region's years can make, too wide for the rack whole: its short years on one
 * line, *NAIP May ’20 – May ’26*; focused (or hovered), the whole credit laid over it, past the
 * rack, and the line keeps its height. A reader hears the whole credit only.
 */
export const SummerAerialRangeShort: Story = {
  args: { aerial: true, aerialRange: { from: '2020-05-20', to: '2026-05-20' } },
  play: async ({ canvasElement }) => {
    const whole = 'NAIP May 2020 – May 2026';
    const line = slot(canvasElement, 'body-map-aerial-line');
    await waitFor(() => expect(line).toHaveAttribute('data-short'));
    await expect(slot(line, 'body-map-aerial-date')).toHaveTextContent('NAIP May ’20 – May ’26');
    await expect(
      within(canvasElement).getByRole('switch', { name: 'Summer aerial' }),
    ).toHaveAccessibleDescription(whole);
    await expectRackCredit(canvasElement);
    const overlay = slot(line, 'body-map-aerial-whole');
    const height = line.getBoundingClientRect().height;
    await expect(getComputedStyle(overlay).display).toBe('none');
    // The keys reach it as the pointer does: focused, the whole credit is laid over it.
    line.focus();
    await expect(line).toHaveFocus();
    await waitFor(() => expect(getComputedStyle(overlay).display).toBe('block'));
    await expect(overlay).toHaveTextContent(whole);
    await expect(Math.abs(line.getBoundingClientRect().height - height)).toBeLessThan(0.5);
    await expectDockClear(canvasElement);
  },
};

/** The same, light. */
export const SummerAerialRangeShortLight: Story = {
  ...SummerAerialRangeShort,
  globals: { surface: 'admin', mode: 'light' },
};

/** The same, light. */
export const SummerAerialRangeLight: Story = {
  ...SummerAerialRange,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * The dates on their way: *NAIP* and a spinner to its right, on one line as tall as a date's, so
 * the dates replace it without a jump; nothing to press. A reader hears *Loading the aerial’s
 * dates*; the region is busy until they come. The spinner is still under reduced motion.
 */
export const SummerAerialLoading: Story = {
  args: { aerial: true, aerialLoad: 'loading' },
  play: async ({ canvasElement }) => {
    const credit = slot(canvasElement, 'body-map-aerial-credit');
    await expect(credit).toHaveTextContent('NAIP · Loading the aerial’s dates');
    await expect(credit).toHaveAttribute('aria-busy', 'true');
    await expect(credit).toHaveAttribute('role', 'status');
    await expect(credit).toHaveAttribute('data-state', 'loading');
    const [line] = slots(canvasElement, 'body-map-aerial-date');
    const spinner = slot(canvasElement, 'spinner');
    await expect(spinner).toHaveAttribute('aria-hidden', 'true');
    // To the right of *NAIP*, on its line.
    const l = must(line).getBoundingClientRect();
    const sp = spinner.getBoundingClientRect();
    await expect(sp.left).toBeGreaterThan(l.left);
    await expect(sp.top).toBeGreaterThanOrEqual(l.top - 1);
    await expect(sp.bottom).toBeLessThanOrEqual(l.bottom + 1);
    // As tall as a date's line (`leading-none`: one em), within a pixel.
    await expect(Math.abs(l.height - resolvePx(must(line), '1em'))).toBeLessThanOrEqual(1);
    // It turns only where motion is welcome.
    await expect(spinner.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-retry"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-state"]')).toBeNull();
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
  },
};

/**
 * The dates (or the archive) didn't come: *NAIP · Didn’t load*, *Try again* under it — a read in
 * place, never a toast — and nothing of the photograph drawn. Pressed, it holds as *Trying again…*
 * (still focusable).
 */
export const SummerAerialFailed: Story = {
  args: { aerial: true, aerialLoad: 'failed', aerialRange: null },
  play: async ({ canvasElement }) => {
    const credit = slot(canvasElement, 'body-map-aerial-credit');
    await expect(credit).toHaveTextContent(/^NAIP · Didn’t load$/);
    const retry = within(canvasElement).getByRole('button', { name: 'Try again' });
    await expect(retry).toHaveAccessibleDescription('NAIP · Didn’t load');
    // In the rack, never the dock.
    await expect(slot(canvasElement, 'map-layer-rack')).toContainElement(retry);
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
    await userEvent.click(retry);
    await expect(retry).toHaveTextContent('Trying again…');
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    await expect(retry).not.toBeDisabled();
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
  },
};

/** The same, light. */
export const SummerAerialFailedLight: Story = {
  ...SummerAerialFailed,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * Some tiles came, some didn't: the photograph with a gap. The date stays (a photograph on screen
 * keeps its date), *Part didn’t load* on its own line, *Try again* under it.
 */
export const SummerAerialPartial: Story = {
  args: { aerial: true, aerialLoad: 'partial' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'body-map-aerial-credit')).toHaveTextContent(
      'NAIP Jun 2023 · Part didn’t load',
    );
    await expect(slot(canvasElement, 'body-map-aerial-state')).toHaveTextContent(
      /^Part didn’t load$/,
    );
    await expect(within(canvasElement).getByRole('button', { name: 'Try again' })).toBeVisible();
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
  },
};

/** Zoomed out past the archive's widest level: nothing drawn, and the credit says what to do. */
export const SummerAerialZoomIn: Story = {
  args: { aerial: true, aerialLoad: 'zoomIn' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'body-map-aerial-credit')).toHaveTextContent(
      /^NAIP · Zoom in$/,
    );
    await expect(dateLines(canvasElement)).toEqual(['NAIP · Zoom in']);
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-retry"]')).toBeNull();
    await expectRackCredit(canvasElement);
  },
};

/** The same, light. */
export const SummerAerialZoomInLight: Story = {
  ...SummerAerialZoomIn,
  globals: { surface: 'admin', mode: 'light' },
};

/** A view with none of the archive in it (past the border, out to sea): never a dateless *NAIP*. */
export const SummerAerialNoneInView: Story = {
  args: { aerial: true, aerialRange: null },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'body-map-aerial-credit')).toHaveTextContent(
      /^NAIP · None in view$/,
    );
    await expect(dateLines(canvasElement)).toEqual(['NAIP · None in view']);
    await expectRackCredit(canvasElement);
  },
};

/** The same, light. */
export const SummerAerialNoneInViewLight: Story = {
  ...SummerAerialNoneInView,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * A deployment with no archive (`VITE_NAIP_PMTILES_URL` blank): no *Summer aerial* row at all —
 * never a disabled one — and the winter pass's row reads *Winter satellite*.
 */
export const SummerAerialNotConfigured: Story = {
  args: { aerial: true, aerialAvailable: false },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('switch', { name: 'Summer aerial' })).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-row"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-credit"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-map-aerial-still"]')).toBeNull();
    await expect(
      within(canvasElement).getByRole('switch', { name: 'Winter satellite' }),
    ).toBeInTheDocument();
  },
};

/**
 * The longest state (a range, *Part didn't load*, with *Try again*) at the narrowest the console
 * keeps its columns (an 1,100 px page, the inspector at its 380, a map about 316 px wide): the rack
 * keeps its width and its lines, and the dock — the scale and the zoom pair — keeps one line.
 */
export const SummerAerialNarrowest: Story = {
  args: {
    aerial: true,
    aerialLoad: 'partial',
    aerialRange: { from: '2024-07-14', to: '2025-08-02' },
    className: 'h-[56.25rem] w-[68.75rem]',
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'body-map-aerial-credit')).toBeVisible();
    await expect(dateLines(canvasElement)).toHaveLength(1);
    await expectRackCredit(canvasElement);
    await expectDockClear(canvasElement);
    const label = must(canvasElement.querySelector<HTMLElement>('[data-slot="map-scale-label"]'));
    await expect(label.getClientRects()).toHaveLength(1);
    await expect(label.getBoundingClientRect().height).toBeLessThan(resolvePx(label, '2em'));
  },
};

/** The same, light. */
export const SummerAerialNarrowestLight: Story = {
  ...SummerAerialNarrowest,
  globals: { surface: 'admin', mode: 'light' },
};

/** The same, light. */
export const SummerAerialPartialLight: Story = {
  ...SummerAerialPartial,
  globals: { surface: 'admin', mode: 'light' },
};

/** Loading, light. */
export const SummerAerialLoadingLight: Story = {
  ...SummerAerialLoading,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * The scale's other form, for the founder to set beside the haloed one (`AERIAL_SCALE` in
 * `BodyMapPane` switches every console map): a compact plate, the label tucked inside the bracket,
 * no taller than the zoom pair's − button beside it.
 */
export const SummerAerialCompactScale: Story = {
  args: { aerial: true, aerialScale: 'plate' },
  play: async ({ canvasElement }) => {
    const plate = must(canvasElement.querySelector<HTMLElement>('[data-map-plate="scale"]'));
    await expect(slot(plate, 'map-scale')).toHaveAttribute('data-dress', 'tucked');
    const zoomOut = within(canvasElement).getByRole('button', { name: 'Zoom out' });
    await expect(plate.getBoundingClientRect().height).toBeLessThanOrEqual(
      zoomOut.getBoundingClientRect().height + 0.5,
    );
    // Chrome in the page's theme, its words AA on it over black and over white.
    const ink = getComputedStyle(slot(plate, 'map-scale-label')).color;
    for (const under of ['#000000', '#ffffff']) {
      await expect(
        contrastBetween(plate, [ink], [under, getComputedStyle(plate).backgroundColor]),
      ).toBeGreaterThanOrEqual(4.5);
    }
    await expectDockClear(canvasElement);
  },
};

/** The same, light. */
export const SummerAerialCompactScaleLight: Story = {
  ...SummerAerialCompactScale,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * An ask opened from the left: ⏎ on it opens its tab with the ask lit, and focus moves into the
 * inspector, where the tab's keys listen.
 */
export const OpenAnAsk: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const list = page.getByRole('listbox', { name: 'Asked of this body' });
    list.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() =>
      expect(page.getByRole('tab', { name: /Places/ })).toHaveAttribute('aria-selected', 'true'),
    );
    await expect(page.getByRole('option', { name: /the flats by the dam/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() => expect(slot(canvasElement, 'body-tab-panel')).toHaveFocus());
    // Places isn't built in this story's frame: its slot says so and links the old editor.
    await expect(page.getByRole('link', { name: 'Old editor →' })).toBeVisible();
  },
};

/** A bay lit from the table is lit on the map as well. */
export const LitBay: Story = {
  args: { lit: 'bay:bay-north' },
  play: async ({ canvasElement }) => {
    const row = must(canvasElement.querySelector('tr[data-id="bay:bay-north"]'));
    await expect(row).toHaveAttribute('data-selected');
    await expect(
      must(canvasElement.querySelector('[data-id="bay:bay-north"][data-lit]')),
    ).toBeTruthy();
  },
};

/**
 * A body the record has no answer for yet: no stored completeness, its towns not computed yet, no
 * one vouching for its outline. Each is drawn as absent, *Not recorded yet* or *Not computed yet* —
 * never a zero, never a guess, never "in no town", and never an amber square for a gap the record
 * can't name.
 */
export const NotRecorded: Story = {
  name: 'Not recorded',
  args: { completeness: null, towns: NOT_COMPUTED, trust: null },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getByText('Not computed yet')).toBeVisible();
    await expect(page.queryByText('In no town')).toBeNull();
    await expect(page.queryByText('Trusted')).toBeNull();
    await expect(page.getByText('Not recorded yet')).toBeVisible();
    await expect(page.queryByRole('meter', { name: /Complete/ })).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="body-missing"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="tabs-flag"]')).toBeNull();
  },
};

const failure = (): ReadFailure => ({ failed: true, pending: false, retry: fn() });

/**
 * Every read beside the body's own failed: each block says so in its own place, with *Try again*,
 * and the record, the tabs and the map still stand.
 */
export const ReadsFailed: Story = {
  name: 'Reads failed',
  args: {
    completeness: failure(),
    towns: failure(),
    trust: failure(),
    asks: failure(),
    history: failure(),
    foot: (
      <div className="m-(--space-3) max-w-(--size-inspector) border border-solid border-line bg-panel p-(--space-2_5)">
        <RetryNote onRetry={fn()}>The map couldn’t read the bays and the lots</RetryNote>
      </div>
    ),
  },
  play: async ({ canvasElement, args }) => {
    const page = within(canvasElement);
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    await expect(page.getByRole('heading', { level: 1, name: 'Mascoma Lake' })).toBeVisible();
    // Every block's note is mounted; the ones that speak are the failures.
    const notes = slots(canvasElement, 'retry-note').filter((n) => n.textContent !== '');
    await expect(notes.map((n) => n.textContent?.replace('Try again', ''))).toEqual([
      'Completeness couldn’t be read',
      'The towns and the outline’s trust couldn’t be read',
      'What is asked of this body couldn’t be read',
      'The history couldn’t be read',
      'The map couldn’t read the bays and the lots',
    ]);
    // Gray, never red at rest: a failed read is something worth knowing.
    const note = must(notes[0]?.querySelector<HTMLElement>('[data-slot="note"]'));
    await expect(note).toHaveAttribute('data-tone', 'default');
    await userEvent.click(page.getAllByRole('button', { name: 'Try again' })[3] as HTMLElement);
    await expect((args.history as ReadFailure).retry).toHaveBeenCalledTimes(1);
  },
};

/** A very large lake: the history read always stops short, and the page never draws it as whole. */
export const CappedHistory: Story = {
  name: 'History capped',
  args: { history: CAPPED_HISTORY },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'body-history-head')).toHaveTextContent('Latest 6');
    await expect(slot(canvasElement, 'body-history-capped')).toHaveTextContent(
      'More history exists than is shown here.',
    );
  },
};

const touchingScene = {
  items: [
    {
      kind: 'outline' as const,
      id: `neighbor:${NEIGHBOR_ID}`,
      layer: 'outline' as const,
      geometry: NEIGHBOR_POLYGON,
      style: 'neighbor' as const,
    },
  ],
  lit: `neighbor:${NEIGHBOR_ID}`,
};
const touchingMerge = {
  touching: [{ lit: `neighbor:${NEIGHBOR_ID}`, id: NEIGHBOR_ID, name: 'Crystal Lake' }],
  note: null,
};
const CRYSTAL_PICK = { id: NEIGHBOR_ID, name: 'Crystal Lake' };
/** The merge flow as a viewer with the duplicates capability has it; each story sets its state. */
const mergeFlow = (over: Partial<MergeFlowProps> = {}): MergeFlowProps => ({
  survivor: null,
  onPick: fn(),
  query: '',
  onQueryChange: fn(),
  hits: null,
  preview: undefined,
  bodyName: 'Mascoma Lake',
  onMerge: fn(async () => true),
  ...over,
});
/** The Shape tab's Merge block, with a merge flow in the given state. */
const mergeArgs = (over: Partial<MergeFlowProps> = {}, lit: string | null = null) => ({
  lit,
  tabScene: { ...touchingScene, lit },
  shape: {
    merge: touchingMerge,
    // biome-ignore lint/a11y/useAnchorContent: the link takes its words from what renders it.
    bodyLink: (id: string) => <a href={`#body-${id}`} />,
    mergeFlow: mergeFlow(over),
  },
});
const mergeBlock = (root: HTMLElement) =>
  within(root).getByRole('region', { name: 'Merge into another body' });

/**
 * Another body touches this one: the map draws it quiet and dashed beside the shore, and Shape
 * lists it, lit from its row — for a viewer who can't merge, nothing more.
 */
export const Touching: Story = {
  args: {
    lit: `neighbor:${NEIGHBOR_ID}`,
    tabScene: touchingScene,
    shape: {
      merge: touchingMerge,
      // biome-ignore lint/a11y/useAnchorContent: the link takes its words from what renders it.
      bodyLink: (id) => <a href={`#body-${id}`} />,
    },
  },
  play: async ({ canvasElement }) => {
    const merge = mergeBlock(canvasElement);
    await expect(within(merge).getByText('Crystal Lake')).toBeVisible();
    await expect(
      must(merge.querySelector(`tr[data-id="neighbor:${NEIGHBOR_ID}"]`)),
    ).toHaveAttribute('data-selected');
    await expect(within(merge).queryByRole('searchbox')).toBeNull();
    await expect(within(merge).queryByRole('button', { name: /Merge into/ })).toBeNull();
  },
};

/** The merge, before a survivor is picked: the touching body to press, or one found by name. */
export const MergeStart: Story = {
  name: 'Merge | Start',
  args: mergeArgs(),
  play: async ({ canvasElement }) => {
    const merge = mergeBlock(canvasElement);
    await expect(within(merge).getByRole('searchbox')).toBeVisible();
    await expect(
      must(merge.querySelector(`tr[data-id="neighbor:${NEIGHBOR_ID}"]`)),
    ).not.toHaveAttribute('data-selected');
    await expect(within(merge).queryByRole('button', { name: /Merge into/ })).toBeNull();
  },
};

/** A survivor found by name: two of one name told apart by their kind and states. */
export const MergeSearch: Story = {
  name: 'Merge | Search',
  args: mergeArgs({
    query: 'post',
    hits: [
      { id: 'kpostnh', name: 'Post Pond', sub: 'Pond · NH' },
      { id: 'kpostvt', name: 'Post Pond', sub: 'Pond · VT' },
    ],
  }),
  play: async ({ canvasElement }) => {
    const merge = mergeBlock(canvasElement);
    await expect(within(merge).getByText('Pond · VT')).toBeVisible();
    await expect(within(merge).getAllByText('Post Pond')).toHaveLength(2);
  },
};

/**
 * Crystal Lake picked, and the server's preview: what moves, what it runs into, what stays here,
 * and the confirm — which asks the reason before anything is sent.
 */
export const MergePreview: Story = {
  name: 'Merge | Preview',
  args: mergeArgs({ survivor: CRYSTAL_PICK, preview: MERGE_TO_CRYSTAL }, `neighbor:${NEIGHBOR_ID}`),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const preview = within(canvasElement).getByRole('region', { name: 'Into Crystal Lake' });
    await expect(preview).toHaveTextContent('Reports 3');
    await expect(preview).toHaveTextContent('West cove · Crystal Lake has a bay by that name');
    await expect(preview).toHaveTextContent('1 access alert · 2 linked lots');
    // Nothing in the block runs off its column sideways, read once the faces have settled.
    await waitFor(() => {
      const block = slot(canvasElement, 'merge-preview');
      expect(block.scrollWidth).toBeLessThanOrEqual(block.clientWidth + 1);
    });
    const confirm = within(preview).getByRole('button', { name: 'Merge into Crystal Lake' });
    await expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    // The dialog's fade is waited on as events, never the clock: Base UI drops its starting style
    // on a later frame, the opacity transition then runs to its end, and on Escape the ending style
    // goes on and the popup unmounts once that transition finishes. Each arrives — nothing here waits
    // on a read — but a starved runner can make any of them later than a fixed timeout.
    const dialog = await page.findByRole('alertdialog');
    await expect(dialog).toHaveTextContent('Merge Mascoma Lake into Crystal Lake');
    while (dialog.hasAttribute('data-starting-style')) await nextFrame();
    await settled(dialog);
    await expect(within(dialog).getByText('Reason · kept in the audit log')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    while (dialog.isConnected && !dialog.hasAttribute('data-ending-style')) await nextFrame();
    await settled(dialog);
    // Only the unmount's commit is left once the fade has finished.
    await waitFor(() => expect(page.queryByRole('alertdialog')).toBeNull());
  },
};

/** The preview in the console's light map. */
export const MergePreviewLight: Story = {
  ...MergePreview,
  name: 'Merge | Preview · Light',
  globals: { surface: 'admin', mode: 'light' },
};

/** Too much to move in one go: the counts as floors, the sentence, and no confirm to press. */
export const MergeTooHeavy: Story = {
  name: 'Merge | Too heavy',
  args: mergeArgs({ survivor: CRYSTAL_PICK, preview: MERGE_HEAVY }, `neighbor:${NEIGHBOR_ID}`),
  play: async ({ canvasElement }) => {
    const preview = within(canvasElement).getByRole('region', { name: 'Into Crystal Lake' });
    await expect(preview).toHaveTextContent('Reports 1,000+');
    await expect(within(preview).getByRole('note')).toHaveTextContent(
      MERGE_HEAVY.refusal as string,
    );
    await expect(
      within(preview).getByRole('button', { name: 'Merge into Crystal Lake' }),
    ).toBeDisabled();
  },
};

/** Too heavy, in the light map. */
export const MergeTooHeavyLight: Story = {
  ...MergeTooHeavy,
  name: 'Merge | Too heavy · Light',
  globals: { surface: 'admin', mode: 'light' },
};

/** The server refuses the merge outright: its sentence, and no confirm. */
export const MergeRefused: Story = {
  name: 'Merge | Refused',
  args: mergeArgs({ survivor: CRYSTAL_PICK, preview: MERGE_REFUSED }, `neighbor:${NEIGHBOR_ID}`),
  play: async ({ canvasElement }) => {
    const preview = within(canvasElement).getByRole('region', { name: 'Into Crystal Lake' });
    await expect(within(preview).getByRole('note')).toHaveTextContent(
      'Survivor is itself merged — pick the canonical body',
    );
    await expect(
      within(preview).getByRole('button', { name: 'Merge into Crystal Lake' }),
    ).toBeDisabled();
  },
};

/**
 * The merge lands: the record is the survivor's, and the frame draws the merged page in the console's
 * place — as the route does. The dialog and the confirm that held focus go with the console, so the
 * merged page takes focus (the console's rule on arriving at a body with nothing focused).
 */
function MergeLands() {
  const [merged, setMerged] = useState(false);
  if (merged)
    return (
      <BodyGoneBoard
        survivor={CRYSTAL_PICK}
        removal={{ verb: 'Merged', when: '9 Oct 2026', who: 'Matt', reason: null }}
        removalShown
        towns={null}
        reports={null}
        record={null}
        // biome-ignore lint/a11y/useAnchorContent: the link takes its words from what renders it.
        survivorLink={(id) => <a href={`#body-${id}`} />}
        history={CAPPED_HISTORY}
      />
    );
  const args = mergeArgs(
    {
      survivor: CRYSTAL_PICK,
      preview: MERGE_TO_CRYSTAL,
      onMerge: async () => {
        setMerged(true);
        return true;
      },
    },
    `neighbor:${NEIGHBOR_ID}`,
  );
  return <BodyBoard {...args} />;
}

export const MergeLandsFocus: Story = {
  name: 'Merge | Lands · focus',
  render: () => <MergeLands />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole('button', { name: 'Merge into Crystal Lake' }));
    const dialog = await page.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Drawn twice');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    // Read and asserted in one retry: the merged page holds focus once the swap has settled.
    await waitFor(() => {
      expect(page.getByText(/This body was merged into/)).toBeVisible();
      expect(canvasElement.ownerDocument.activeElement).toHaveAttribute(
        'data-slot',
        'body-console-gone',
      );
    });
  },
};

/** An unmerge still runs on one of the pair: the server's sentence, and no confirm. */
export const MergeUnmerging: Story = {
  name: 'Merge | Unmerging',
  args: mergeArgs({ survivor: CRYSTAL_PICK, preview: MERGE_UNMERGING }, `neighbor:${NEIGHBOR_ID}`),
  play: async ({ canvasElement }) => {
    const preview = within(canvasElement).getByRole('region', { name: 'Into Crystal Lake' });
    await expect(within(preview).getByRole('note')).toHaveTextContent(
      'This body is still being unmerged. Merge it once that finishes.',
    );
    await expect(
      within(preview).getByRole('button', { name: 'Merge into Crystal Lake' }),
    ).toBeDisabled();
  },
};

/** Everything on its way: each block holds its place. */
export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="record-lockup"]')).toBeNull();
    await expect(slots(canvasElement, 'skeleton').length).toBeGreaterThan(0);
  },
};

/** The record in, the frame's other reads on their way: completeness, towns and trust hold their places. */
export const ExtrasLoading: Story = {
  name: 'Extras loading',
  args: { extrasLoading: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getByRole('heading', { level: 1, name: 'Mascoma Lake' })).toBeVisible();
    await expect(slot(canvasElement, 'body-complete')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('Towns')).toBeVisible();
    await expect(page.queryByText('Enfield, NH')).toBeNull();
  },
};

/**
 * A phone (360 px), with no board drawn for it yet: the console's narrow rule makes the page one pane
 * at a time — the body first, then the tabs or the map from its head, and back. Each pane takes the
 * page's width, nothing scrolls sideways, every control in it is inside the page, and focus moves
 * with the pane. Read afresh after every wait: nothing here holds a node across one.
 */
export const Phone: Story = {
  args: { bare: true, className: 'h-[52.75rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    const page = () => slot(canvasElement, 'body-console');
    const pane = (name: string) =>
      must(page().querySelector<HTMLElement>(`:scope > [data-pane="${name}"]`));
    const drawn = () =>
      ['body', 'map', 'inspector'].filter((n) => getComputedStyle(pane(n)).display !== 'none');
    const press = async (from: string, name: string) =>
      userEvent.click(within(pane(from)).getByRole('button', { name }));
    const whole = async (name: string) => {
      await expect(pane(name).getBoundingClientRect().width).toBeGreaterThanOrEqual(
        page().getBoundingClientRect().width - 1,
      );
      // The map key's row scrolls sideways on a phone by the kit's own design (never wraps).
      await expectNoSidewaysScroll(page(), { except: ['map-key'] });
      await expectControlsInside(page(), pane(name));
    };

    await waitFor(() => expect(page()).toHaveAttribute('data-narrow'));
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    await expect(drawn()).toEqual(['body']);
    await whole('body');

    await press('body', 'Show the tabs');
    await waitFor(() => expect(drawn()).toEqual(['inspector']));
    await waitFor(() => expect(pane('inspector')).toHaveFocus());
    await expect(within(pane('inspector')).getAllByRole('tab')).toHaveLength(10);
    await whole('inspector');

    await press('inspector', 'Show the map');
    await waitFor(() => expect(drawn()).toEqual(['map']));
    await waitFor(() => expect(pane('map')).toHaveFocus());
    // The still is drawn at the pane's size once shown: the map has room, not a sliver.
    await waitFor(() =>
      expect(must(pane('map').querySelector('[data-slot="map-key"]'))).toBeVisible(),
    );
    await whole('map');

    await press('map', 'Back to the body');
    await waitFor(() => expect(drawn()).toEqual(['body']));
    await waitFor(() => expect(pane('body')).toHaveFocus());
  },
};

/** The phone in the light map. */
export const PhoneLight: Story = {
  ...Phone,
  name: 'Phone · Light',
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * The merge's preview on a phone (360 px): the tabs' pane takes the page, and the Merge block — its
 * search, the preview's rows and the confirm — keeps inside it, nothing scrolling sideways.
 */
export const PhoneMerge: Story = {
  name: 'Phone | Merge',
  args: {
    bare: true,
    className: 'h-[52.75rem] w-[22.5rem]',
    ...mergeArgs({ survivor: CRYSTAL_PICK, preview: MERGE_TO_CRYSTAL }, `neighbor:${NEIGHBOR_ID}`),
  },
  play: async ({ canvasElement }) => {
    const page = () => slot(canvasElement, 'body-console');
    const pane = (name: string) =>
      must(page().querySelector<HTMLElement>(`:scope > [data-pane="${name}"]`));
    await waitFor(() => expect(page()).toHaveAttribute('data-narrow'));
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    // Arriving with the survivor lit, the page opens on the tab's pane (the console's narrow rule).
    await waitFor(() => expect(page()).toHaveAttribute('data-pane-shown', 'tab'));
    slot(canvasElement, 'merge-preview').scrollIntoView({ block: 'center' });
    // Layout, read and asserted in one retry once it has settled.
    await waitFor(() => {
      const right = page().getBoundingClientRect().right + 0.5;
      for (const name of ['shape-merge', 'merge-search', 'merge-preview', 'merge-confirm'])
        expect(slot(canvasElement, name).getBoundingClientRect().right).toBeLessThanOrEqual(right);
      const block = slot(canvasElement, 'merge-preview');
      expect(block.scrollWidth).toBeLessThanOrEqual(block.clientWidth + 1);
    });
    await expectNoSidewaysScroll(page(), { except: ['map-key'] });
    await expectControlsInside(page(), pane('inspector'));
  },
};

/** The merge on a phone, in the light map. */
export const PhoneMergeLight: Story = {
  ...PhoneMerge,
  name: 'Phone | Merge · Light',
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * An ask opened on a phone: its tab takes the page, the ask lit, focus in the tab's panel — as at
 * the boards' width, with the body handing over the page.
 */
export const PhoneOpenAnAsk: Story = {
  name: 'Phone | Open an ask',
  args: { bare: true, className: 'h-[52.75rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await waitFor(() => expect(slot(canvasElement, 'body-console')).toHaveAttribute('data-narrow'));
    page.getByRole('listbox', { name: 'Asked of this body' }).focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() =>
      expect(page.getByRole('tab', { name: /Places/ })).toHaveAttribute('aria-selected', 'true'),
    );
    await waitFor(() => expect(slot(canvasElement, 'body-tab-panel')).toHaveFocus());
    await expect(getComputedStyle(slot(canvasElement, 'body-left')).display).toBe('none');
  },
};

/** The probe's controls, for the play: its map's load, which the story fires when it chooses. */
const PROBE = { load: () => {} };

/**
 * The map's framing over the pane's real box: a stand-in map whose container is the pane's own
 * element and whose resizes are the browser's (`ResizeObserver`, as MapLibre's), framed by the
 * console's one rule (`frameInRealBox`). Its zoom is written where the play can read it.
 */
function FramingProbe() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current as HTMLDivElement;
    const framed = { current: null as string | null };
    const map = {
      getContainer: () => el,
      setMinZoom: () => {},
      setMaxZoom: () => {},
      setMaxBounds: () => {},
      jumpTo: ({ zoom: z }: { zoom: number }) => setZoom(z),
    };
    let loaded = false;
    const observer = new ResizeObserver(() => {
      if (loaded) frameInRealBox(map, MASCOMA_BOUNDS, FIT_PADDING, framed);
    });
    observer.observe(el);
    PROBE.load = () => {
      loaded = true;
      frameInRealBox(map, MASCOMA_BOUNDS, FIT_PADDING, framed);
    };
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} data-slot="framing-probe" data-zoom={zoom ?? ''} className="size-full" />;
}

/**
 * Greptile's P1 on #144, over the real layout: the map's pane is left before its map loads, so the
 * load lands in a hidden pane — a box the browser measures zero. Nothing is framed then; shown
 * again, the body is framed for the pane's real size, once.
 */
export const PhoneMapLoadsHidden: Story = {
  name: 'Phone | Map loads hidden',
  args: { bare: true, className: 'h-[52.75rem] w-[22.5rem]', map: <FramingProbe /> },
  play: async ({ canvasElement }) => {
    const page = () => slot(canvasElement, 'body-console');
    const pane = (name: string) =>
      must(page().querySelector<HTMLElement>(`:scope > [data-pane="${name}"]`));
    const probe = () => slot(canvasElement, 'framing-probe');
    await waitFor(() => expect(page()).toHaveAttribute('data-narrow'));
    await userEvent.click(within(pane('body')).getByRole('button', { name: 'Show the map' }));
    await waitFor(() => expect(probe().clientWidth).toBeGreaterThan(0));
    await userEvent.click(within(pane('map')).getByRole('button', { name: 'Back to the body' }));
    await waitFor(() => expect(probe().clientWidth).toBe(0));
    PROBE.load();
    await expect(probe().dataset.zoom).toBe('');
    await userEvent.click(within(pane('body')).getByRole('button', { name: 'Show the map' }));
    await waitFor(() => expect(probe().dataset.zoom).not.toBe(''));
    const expected = fitCamera(
      MASCOMA_BOUNDS,
      probe().clientWidth,
      probe().clientHeight,
      FIT_PADDING,
    ).zoom;
    await expect(Number(probe().dataset.zoom)).toBeCloseTo(Math.min(MAX_ZOOM, expected), 6);
    // Framed for a real pane, not one pixel of room: past the zoom a 1 px box would give.
    await expect(Number(probe().dataset.zoom)).toBeGreaterThan(
      fitCamera(MASCOMA_BOUNDS, 1, 1, FIT_PADDING).zoom + 5,
    );
  },
};

/**
 * Going to another pane and back keeps each pane's place: a hidden box keeps its scroll in the
 * browser, and nothing here resets it, so the body's column (and its folded lockup) comes back where
 * the operator left it — a switch is not a tab change, which opens a tab at its top.
 */
export const PhoneKeepsThePlace: Story = {
  name: 'Phone | Coming back keeps the place',
  args: { bare: true, className: 'h-[52.75rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    const page = () => slot(canvasElement, 'body-console');
    const pane = (name: string) =>
      must(page().querySelector<HTMLElement>(`:scope > [data-pane="${name}"]`));
    const scroller = () => slot(canvasElement, 'body-left-scroll');
    await waitFor(() => expect(page()).toHaveAttribute('data-narrow'));
    await faceLoaded(slot(canvasElement, 'record-lockup-name'));
    scroller().scrollTop = 400;
    scroller().dispatchEvent(new Event('scroll'));
    await waitFor(() =>
      expect(slot(canvasElement, 'record-lockup')).toHaveAttribute('data-folded'),
    );
    const left = scroller().scrollTop;
    await expect(left).toBeGreaterThan(0);
    await userEvent.click(within(pane('body')).getByRole('button', { name: 'Show the tabs' }));
    await waitFor(() => expect(getComputedStyle(pane('inspector')).display).not.toBe('none'));
    // A scroll notification delivered while the body has no layout box must not unfold it.
    await expect(scroller().scrollTop).toBe(0);
    scroller().dispatchEvent(new Event('scroll'));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await expect(slot(canvasElement, 'record-lockup')).toHaveAttribute('data-folded');
    await userEvent.click(
      within(pane('inspector')).getByRole('button', { name: 'Back to the body' }),
    );
    await waitFor(() => expect(getComputedStyle(pane('body')).display).not.toBe('none'));
    await waitFor(() => {
      expect(scroller().scrollTop).toBeCloseTo(left, 0);
      expect(slot(canvasElement, 'record-lockup')).toHaveAttribute('data-folded');
    });
  },
};
