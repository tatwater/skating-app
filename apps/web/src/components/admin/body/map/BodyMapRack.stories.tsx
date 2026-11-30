import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
import { expect } from 'storybook/test';

import { resolvePx } from '@/components/kit/measure';
import { must } from '@/components/kit/storyKit';
import { fitCamera, stillSurface } from '@/lib/mapSurface';
import { MASCOMA_BOUNDS, MASCOMA_SCENE } from '../frame/bodyFixtures';
import { BodyMapPane, RACK_WIDTHS } from './BodyMapPane';
import { BodyMapStill } from './BodyMapStill';
import { BATHY_WORDS } from './bathyContours';
import { drawScene, layerSwitches, rackRows } from './bodyScene';
import { BODY_MAP_LAYERS, type BodyMapLayer } from './mapDescriptors';
import { FIT_PADDING } from './useBodyMapCanvas';

/**
 * **The rack's width follows the rows it holds** (`rackWidth`; the governor, 2026-11-29): 10.5rem
 * while it holds the *Winter satellite* row or the *Summer aerial* row, the old 9rem with neither.
 * Each case at the narrowest map the console keeps its columns for (316 px: an 1,100 px page, the
 * inspector at its 380), where a wider rack costs the map the most. Every Body console rack holds
 * *Winter satellite* (a layer with nothing to draw keeps its place, disabled), so the narrow rack is
 * one no console map draws today; it is here so the rule is seen both ways. The *Bathy* row (#213)
 * is in every rack here, disabled as Mascoma's still has no contours to hand it; its name is short,
 * and with its reason (wrapped for the tooltip) it still spans the rack as every row does.
 */
const meta = {
  title: 'Admin/Body/Map rack width',
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The narrowest console map's width, 316 px; 640 px tall holds the rack (the console's is 830). */
const W = 316;
const H = 640;

const WITHOUT_WINTER: readonly BodyMapLayer[] = BODY_MAP_LAYERS.filter((l) => l !== 'aerial');

function Pane({
  layers,
  summer,
  bathyWhy,
}: {
  layers: readonly BodyMapLayer[];
  summer: boolean;
  /** The Bathy row's reason for being disabled, as the frame hands it (`bathyScene`'s notes). */
  bathyWhy?: string;
}) {
  const drawn = useMemo(
    () => drawScene(MASCOMA_SCENE, layerSwitches(MASCOMA_SCENE.layers, {})),
    [],
  );
  const surface = useMemo(
    () => stillSurface(W, H, fitCamera(MASCOMA_BOUNDS, W, H, FIT_PADDING)),
    [],
  );
  const rows = rackRows(
    MASCOMA_SCENE.items,
    layerSwitches(MASCOMA_SCENE.layers, {}),
    bathyWhy === undefined ? {} : { bathy: bathyWhy },
  ).filter((r) => layers.includes(r.layer));
  return (
    <div style={{ width: W, height: H }}>
      <BodyMapPane
        surface={surface}
        ground={<BodyMapStill surface={surface} drawn={drawn} aerial={summer} />}
        drawn={drawn}
        rack={rows}
        {...(summer && { aerial: { on: true, onChange: () => {} } })}
        overAerial={summer}
        credit={summer ? 'NAIP Aug 2023' : null}
        aerialLoad={summer ? { load: 'loaded' } : null}
      />
    </div>
  );
}

/** The rack is the width the rule says, and no row's name runs off its plate. */
async function expectRack(root: HTMLElement, width: 'wide' | 'narrow') {
  await document.fonts.ready;
  const rack = must(root.querySelector<HTMLElement>('[data-slot="map-layer-rack"]'));
  await expect(rack).toHaveClass(RACK_WIDTHS[width]);
  const rem = width === 'wide' ? '10.5rem' : '9rem';
  await expect(rack.getBoundingClientRect().width).toBeCloseTo(resolvePx(rack, rem), 1);
  const rows = [...rack.querySelectorAll<HTMLElement>('[data-slot="switch-row"]')];
  // Every row's plate spans the rack's inner width — a disabled row that says why (wrapped for its
  // tooltip) and the summer aerial's (inside its block) as much as any — within a pixel.
  const right = must(rows[0]).getBoundingClientRect().right;
  for (const row of rows) {
    await expect(Math.abs(row.getBoundingClientRect().right - right)).toBeLessThanOrEqual(1);
    const label = must(row.querySelector<HTMLElement>('[data-slot="switch-label"]'));
    await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right - resolvePx(row, '0.25em'),
    );
  }
}

/** *Winter satellite* in the rack (as on every Body console map), no archive: wide. */
export const WinterSatellite: Story = {
  render: () => <Pane layers={BODY_MAP_LAYERS} summer={false} />,
  play: async ({ canvasElement }) => expectRack(canvasElement, 'wide'),
};

/** *Summer aerial* alone, on, with its date under it: wide. */
export const SummerAerial: Story = {
  render: () => <Pane layers={WITHOUT_WINTER} summer />,
  play: async ({ canvasElement }) => expectRack(canvasElement, 'wide'),
};

/** Both rows (the console with an archive): wide. */
export const Both: Story = {
  render: () => <Pane layers={BODY_MAP_LAYERS} summer />,
  play: async ({ canvasElement }) => expectRack(canvasElement, 'wide'),
};

/** Neither row: the old 9rem. */
export const Neither: Story = {
  render: () => <Pane layers={WITHOUT_WINTER} summer={false} />,
  play: async ({ canvasElement }) => expectRack(canvasElement, 'narrow'),
};

/** Neither, light. */
export const NeitherLight: Story = {
  ...Neither,
  globals: { surface: 'admin', mode: 'light' },
};

/** Both, light. */
export const BothLight: Story = {
  ...Both,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * Neither satellite row, with *Bathy* disabled and saying why (no contours on record): the old 9rem
 * holds its name, and its row — wrapped for the tooltip — spans the rack as every other does.
 */
export const NeitherWithBathyReason: Story = {
  render: () => <Pane layers={WITHOUT_WINTER} summer={false} bathyWhy={BATHY_WORDS.none} />,
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-layer="bathy"]')?.closest('[data-slot="switch-row-hint"]'),
    ).not.toBeNull();
    await expectRack(canvasElement, 'narrow');
  },
};

/** Both satellite rows, with *Bathy* disabled and saying why: wide, and the hinted row spans it. */
export const BothWithBathyReason: Story = {
  render: () => <Pane layers={BODY_MAP_LAYERS} summer bathyWhy={BATHY_WORDS.none} />,
  play: async ({ canvasElement }) => expectRack(canvasElement, 'wide'),
};
