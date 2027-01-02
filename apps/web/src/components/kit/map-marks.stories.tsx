import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties, ReactNode } from 'react';
import { expect } from 'storybook/test';

import {
  CamMark,
  HazardMark,
  LookalikeMark,
  LotMark,
  MARK_BOX,
  PhotoMark,
  PhotoPin,
  PhotoStem,
  PutInMark,
  photoNumbers,
  ReticleMark,
} from './map-marks';
import { computedColor, sameColor } from './measure';
import { must, StateMatrix } from './storyKit';

const meta = {
  title: 'Kit/MapMarks',
  component: PutInMark,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'The point marks every map draws: a put-in (ice, a dot), a lot (gray, a P), a photo (light, a lens), a lake cam (the map’s ink, a camera; hollow once it’s off) and a hazard (its tone: a warning, one healing over, or a reported crossing). Each is a 14–16 px square on a 2 px halo in the map’s ground (`--map-ground`, which the map sets), centered on its point. A hazard’s or a cam’s `count` is how many it stands for. `big` is the one being talked about; `dim` recedes behind a chosen one, never below half; `highlight` (or a hazard’s `selected`) adds the corner brackets; `glyph` is the map key’s 12 px face, no halo and no state.',
      },
    },
  },
} satisfies Meta<typeof PutInMark>;

export default meta;
type Story = StoryObj<typeof meta>;

const MARKS = [
  { key: 'putIn', label: 'Put-in' },
  { key: 'lot', label: 'Lot' },
  { key: 'photo', label: 'Photo' },
  { key: 'cam', label: 'Lake cam' },
  { key: 'cams', label: 'Three, or twelve, cams' },
  { key: 'camOff', label: 'Cam that’s off' },
  { key: 'hazard', label: 'Hazard' },
  { key: 'several', label: 'Three, or twelve, hazards' },
  { key: 'healing', label: 'Healing' },
  { key: 'passage', label: 'Crossing' },
  { key: 'dicey', label: 'Crossing in doubt' },
] as const;
type MarkKey = (typeof MARKS)[number]['key'];

const STATES = [
  { key: 'rest', label: 'Rest' },
  { key: 'big', label: 'Big' },
  { key: 'dim', label: 'Dim' },
  { key: 'highlight', label: 'Highlight' },
  { key: 'glyph', label: 'Glyph' },
] as const;
type StateKey = (typeof STATES)[number]['key'];

function Mark({ mark, state }: { mark: MarkKey; state: StateKey }) {
  const props = {
    dim: state === 'dim',
    highlight: state === 'highlight',
    glyph: state === 'glyph',
  };
  const big = state === 'big';
  const drawn: Record<MarkKey, ReactNode> = {
    putIn: <PutInMark big={big} {...props} />,
    lot: <LotMark big={big} {...props} />,
    photo: <PhotoMark big={big} {...props} />,
    cam: <CamMark {...props} />,
    cams: <CamMark count={big ? 12 : 3} {...props} />,
    camOff: <CamMark off {...props} />,
    // A hazard has no `big`: it is always 16 px. Its "big" cell is the one an inset card is open on.
    hazard: <HazardMark selected={big} {...props} />,
    several: <HazardMark count={big ? 12 : 3} {...props} />,
    healing: <HazardMark tone="healing" selected={big} {...props} />,
    passage: <HazardMark tone="passage" selected={big} {...props} />,
    dicey: <HazardMark tone="dicey" selected={big} {...props} />,
  };
  return (
    <span data-mark={mark} data-state={state} className="inline-grid place-items-center">
      {drawn[mark]}
    </span>
  );
}

/** The marks on a map's ground, the halo reading it. */
function Board() {
  return (
    <div
      className="w-fit bg-bg p-(--space-2)"
      style={{ '--map-ground': 'var(--bg)' } as CSSProperties}
    >
      <StateMatrix
        rows={MARKS}
        states={STATES}
        cell={(mark, state) => <Mark mark={mark} state={state} />}
      />
    </div>
  );
}

const cell = (root: ParentNode, mark: MarkKey, state: StateKey) =>
  must(root.querySelector<HTMLElement>(`[data-mark="${mark}"][data-state="${state}"] svg`));

/** Every mark in every state. */
export const Matrix: Story = {
  render: () => <Board />,
  play: async ({ canvasElement }) => {
    for (const { key } of MARKS) {
      const rest = cell(canvasElement, key, 'rest');
      await expect(rest.getBoundingClientRect().width).toBe(MARK_BOX);
      // The halo is the map's ground; the brackets only when pointed at.
      await expect(getComputedStyle(must(rest.querySelector('rect'))).fill).toEqual(
        sameColor(computedColor(rest, 'var(--bg)')),
      );
      await expect(rest.querySelector('[data-slot$="-brackets"]')).toBeNull();
      await expect(
        cell(canvasElement, key, 'highlight').querySelector('[data-slot$="-brackets"]'),
      ).not.toBeNull();
      // Dim recedes, never below half.
      const dim = cell(canvasElement, key, 'dim');
      await expect(Number(getComputedStyle(dim).opacity)).toBeGreaterThanOrEqual(0.5);
      await expect(Number(getComputedStyle(dim).opacity)).toBeLessThan(1);
      // The key's glyph: 12 px, the face alone.
      const glyph = cell(canvasElement, key, 'glyph');
      await expect(glyph.getBoundingClientRect().width).toBe(12);
      await expect(glyph.querySelectorAll('rect')).toHaveLength(1);
    }
    // A hazard's face is its tone.
    const face = (mark: MarkKey) =>
      getComputedStyle(must(cell(canvasElement, mark, 'glyph').querySelector('rect'))).fill;
    await expect(face('hazard')).toEqual(sameColor(computedColor(canvasElement, 'var(--bad)')));
    await expect(face('healing')).toEqual(sameColor(computedColor(canvasElement, 'var(--warn)')));
    await expect(face('passage')).toEqual(sameColor(computedColor(canvasElement, 'var(--acc)')));
    // One warned about since is the warning's color and another shape, so neither is all that says it.
    await expect(face('dicey')).toEqual(sameColor(computedColor(canvasElement, 'var(--warn)')));
    const drawn = (mark: MarkKey) =>
      must(cell(canvasElement, mark, 'glyph').querySelector('path')).getAttribute('d');
    await expect(new Set([drawn('passage'), drawn('dicey'), drawn('healing')]).size).toBe(3);
    await expect(face('putIn')).toEqual(sameColor(computedColor(canvasElement, 'var(--acc)')));
  },
};

/** The marks in all four maps. */
export const FourUp: Story = {
  render: () => <Board />,
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      const lot = cell(q, 'lot', 'rest');
      await expect(getComputedStyle(must(lot.querySelectorAll('rect')[1])).fill).toEqual(
        sameColor(computedColor(q, 'var(--fg2)')),
      );
    }
  },
};

// ── Marks that point at a place (the Inbox's reticle and lookalike) ──────────────────────────

const TARGETS = [
  { key: 'reticle', label: 'Reticle · safety' },
  { key: 'asked', label: 'Reticle · asked' },
  { key: 'lookalike', label: 'Lookalike' },
] as const;
type TargetKey = (typeof TARGETS)[number]['key'];

const TARGET_STATES = [
  { key: 'rest', label: 'Rest' },
  { key: 'dim', label: 'Dim' },
  { key: 'fade', label: 'Fade' },
  { key: 'highlight', label: 'Highlight' },
  { key: 'glyph', label: 'Glyph' },
] as const;
type TargetState = (typeof TARGET_STATES)[number]['key'];

function Target({ mark, state }: { mark: TargetKey; state: TargetState }) {
  const props = {
    dim: state === 'dim',
    fade: state === 'fade',
    highlight: state === 'highlight',
    glyph: state === 'glyph',
  };
  const drawn: Record<TargetKey, ReactNode> = {
    reticle: <ReticleMark tone="bad" {...props} />,
    asked: <ReticleMark tone="fg" {...props} />,
    lookalike: <LookalikeMark {...props} />,
  };
  return (
    <span data-mark={mark} data-state={state} className="inline-grid place-items-center">
      {drawn[mark]}
    </span>
  );
}

const target = (root: ParentNode, mark: TargetKey, state: TargetState) =>
  must(root.querySelector<HTMLElement>(`[data-mark="${mark}"][data-state="${state}"] svg`));

function Targets() {
  return (
    <div
      className="w-fit bg-map-earth p-(--space-3)"
      style={{ '--map-ground': 'var(--map-earth)' } as CSSProperties}
    >
      <StateMatrix
        rows={TARGETS}
        states={TARGET_STATES}
        cell={(mark, state) => <Target mark={mark} state={state} />}
      />
    </div>
  );
}

/** The reticle (safety red, asked bright) and the lookalike, in every state. */
export const TargetMarks: Story = {
  render: () => <Targets />,
  play: async ({ canvasElement }) => {
    for (const { key } of TARGETS) {
      const rest = target(canvasElement, key, 'rest');
      await expect(rest.getBoundingClientRect().width).toBe(MARK_BOX);
      await expect(rest.querySelector('[data-slot$="-brackets"]')).toBeNull();
      await expect(
        target(canvasElement, key, 'highlight').querySelector('[data-slot$="-brackets"]'),
      ).not.toBeNull();
      await expect(target(canvasElement, key, 'glyph').getBoundingClientRect().width).toBe(12);
    }
    const stroke = (mark: TargetKey) =>
      getComputedStyle(must(target(canvasElement, mark, 'rest').querySelector('circle'))).stroke;
    const [bad, fg, warn] = ['var(--bad)', 'var(--fg)', 'var(--warn)'].map((c) =>
      computedColor(canvasElement, c),
    ) as [string, string, string];
    await expect(stroke('reticle')).toEqual(sameColor(bad));
    await expect(stroke('asked')).toEqual(sameColor(fg));
    await expect(stroke('lookalike')).toEqual(sameColor(warn));
  },
};

/** The pointing marks in all four maps: each ink its map's token. */
export const TargetMarksFourUp: Story = {
  render: () => <Targets />,
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      const ring = must(target(q, 'lookalike', 'rest').querySelector('circle'));
      await expect(getComputedStyle(ring).stroke).toEqual(
        sameColor(computedColor(q, 'var(--warn)')),
      );
      const red = must(target(q, 'reticle', 'rest').querySelector('circle'));
      await expect(getComputedStyle(red).stroke).toEqual(sameColor(computedColor(q, 'var(--bad)')));
    }
  },
};

/**
 * A report's photos by number: one, one with more on its spot, two figures, and several that share a pin, in all
 * four maps. The last is a little way off its spot, which has a dot, on a stem.
 */
export const PhotoPins: Story = {
  render: () => (
    <div
      className="flex w-fit gap-2 bg-bg p-(--space-2)"
      style={{ '--map-ground': 'var(--bg)' } as CSSProperties}
    >
      <PhotoPin n={3} />
      <PhotoPin n={3} stacked />
      <PhotoPin n={12} />
      <PhotoPin n={photoNumbers([2, 3])} />
      <PhotoPin n={photoNumbers([10, 12])} />
      <PhotoPin n={photoNumbers([1, 2, 3, 5])} className="mx-3" />
      <PhotoPin n={photoNumbers([1, 3, 5, 7, 9])} className="mx-4" />
      <span className="relative block">
        <PhotoStem at={{ x: 24, y: -4 }} />
        <span className="absolute -top-1 left-6">
          <PhotoPin n={4} />
        </span>
      </span>
    </div>
  ),
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const pins = [...canvasElement.querySelectorAll('[data-slot="photo-pin-mark"]')];
    await expect(pins).toHaveLength(32);
    for (const pin of pins) {
      // The number is in the middle of its circle, or of its longer pin, and inside it.
      const faceOf = pin.querySelector('[data-slot="photo-pin-long"]');
      const face = must(
        faceOf ?? [...pin.querySelectorAll('circle')].at(-1),
      ).getBoundingClientRect();
      const text = must(pin.querySelector('text')).getBoundingClientRect();
      await expect(Math.abs(text.left + text.width / 2 - face.left - face.width / 2)).toBeLessThan(
        0.75,
      );
      await expect(text.width).toBeLessThan(face.width - 2);
      await expect(getComputedStyle(must(pin.querySelector('text'))).fill).not.toBe(
        getComputedStyle(must(faceOf ?? [...pin.querySelectorAll('circle')].at(-1))).fill,
      );
    }
  },
};
