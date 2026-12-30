import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { MOVE_MS, SETTLE_MS } from './cameraMove';
import { ENTRANCE_MS } from './entrance';
import { TALL_LAND, WIDE_LAND_SIZES, WIDE_STAGE } from './stageLand';

/**
 * The numbers the stylesheet and the code both have to know, held together: how long a move takes,
 * where the wide layout starts, and the fades, which are `linear()` samples of ramps over the camera's
 * ease (the approved prototype's `pose()`), so they're derived again here rather than trusted.
 */
const css = readFileSync(fileURLToPath(new URL('./stage.module.css', import.meta.url)), 'utf8');
const flat = css.replace(/\s+/g, ' ');

/** The camera's ease, by share of the move's time. */
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** A fade between two places on the camera's way. */
const ramp = (from: number, to: number, at: number) => {
  const x = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return x * x * (3 - 2 * x);
};

/** A `linear()` curve's value at `t`, as a browser reads it. */
function sample(curve: string, t: number): number {
  const stops = curve.split(',').map((part) => {
    const [value, at] = part.trim().split(/\s+/);
    return { value: Number(value), at: at === undefined ? null : Number.parseFloat(at) / 100 };
  });
  const placed = stops.map((stop, i) => ({
    value: stop.value,
    at: stop.at ?? (i === 0 ? 0 : 1),
  }));
  const next = placed.findIndex((stop) => stop.at >= t);
  if (next <= 0) return placed[Math.max(0, next)]?.value ?? Number.NaN;
  const [a, b] = [placed[next - 1], placed[next]];
  if (!a || !b) return Number.NaN;
  return b.at === a.at ? b.value : a.value + ((b.value - a.value) * (t - a.at)) / (b.at - a.at);
}

/** The curves named `--name`, in the order written: the tall layout's, then the wide one's own. */
const curves = (name: string) =>
  [...flat.matchAll(new RegExp(`--${name}: linear\\(([^)]*)\\)`, 'g'))].map((m) => m[1] ?? '');

describe('the stage’s fades', () => {
  it.each([
    ['label', 0, 0, 0.35],
    ['words', 0, 0.12, 0.46],
    ['foot', 0, 0, 0.4],
    ['title', 0, 0.5, 0.95],
    ['hush', 0, 0.4, 1],
    // The wide layout's title finishes with the camera.
    ['title', 1, 0.5, 1],
  ] as const)('%s follows the camera there and back (layout %i)', (name, layout, from, to) => {
    const go = curves(`${name}-go`)[layout] ?? '';
    const back = curves(`${name}-back`)[layout] ?? '';
    for (let t = 0; t <= 1; t += 0.01) {
      const want = ramp(from, to, ease(t));
      expect(Math.abs(sample(go, t) - want), `${name}-go at ${t}`).toBeLessThan(0.04);
      // Coming home is the same path walked backward.
      expect(Math.abs(sample(back, t) - (1 - ramp(from, to, ease(1 - t))))).toBeLessThan(0.04);
    }
  });
});

describe('what the stylesheet and the code share', () => {
  it('is how long a move takes, and what leaves is kept until just after it', () => {
    expect(flat).toContain(`--move: ${MOVE_MS}ms cubic-bezier(0.65, 0, 0.35, 1)`);
    const moves = [...flat.matchAll(/\.stage\[data-moving\][^{]*\{([^}]*)\}/g)].map(
      (m) => m[1] ?? '',
    );
    const times = moves.flatMap((rule) => [...rule.matchAll(/(\d+)ms/g)].map((m) => Number(m[1])));
    expect(new Set(times)).toEqual(new Set([MOVE_MS]));
    expect(SETTLE_MS).toBeGreaterThan(MOVE_MS);
  });

  it('is how long the entrance takes: the last thing in is in when it’s called over', () => {
    const from = flat.indexOf('@media screen and (prefers-reduced-motion: no-preference)');
    const rules = flat.slice(from, flat.indexOf('@keyframes rise'));
    // A rule states its length, and its wait after the curve; a sibling's says only a longer wait.
    let length = 0;
    const ends = [...rules.matchAll(/animation: ([^;]+);|animation-delay: (\d+)ms/g)].map((m) => {
      const [own = 0, wait = 0] = [...(m[1] ?? '').matchAll(/(\d+)ms/g)].map((t) => Number(t[1]));
      if (m[1]) length = own;
      return length + (m[2] ? Number(m[2]) : wait);
    });
    expect(ends.length).toBeGreaterThan(10);
    expect(Math.max(...ends)).toBe(ENTRANCE_MS);
  });

  it('is where the wide layout starts, which is also where the wide picture does', () => {
    const plain = (query: string) => query.replace(/\s*\/\s*/g, '/');
    expect(plain(flat)).toContain(`@media ${plain(WIDE_STAGE)} {`);
    expect(TALL_LAND).toMatch(/land-tall/);
  });

  it('is how large the wide picture is drawn, never asking for more than it covers', () => {
    // 2200 board pixels, scaled by the larger of width / 1440 and height / 900.
    const [, vw, vh] = /max\(([\d.]+)vw, ([\d.]+)vh\)/.exec(WIDE_LAND_SIZES) ?? [];
    expect(Number(vw)).toBeCloseTo((2200 / 1440) * 100, 0);
    expect(Number(vh)).toBeCloseTo((2200 / 900) * 100, 0);
    // At the board's own size the 2200-wide file is enough: a hair over would fetch the large one.
    expect(Math.max((1440 * Number(vw)) / 100, (900 * Number(vh)) / 100)).toBeLessThanOrEqual(2200);
  });

  it('moves with transforms and opacity, and nothing that lays the page out again', () => {
    const moved = [...flat.matchAll(/transition: ([^;]+);/g)].flatMap((m) =>
      (m[1] ?? '').split(/,(?![^(]*\))/).map((part) => part.trim().split(' ')[0]),
    );
    expect(new Set(moved)).toEqual(new Set(['transform', 'opacity', 'visibility', 'none']));
    const frames = [...flat.matchAll(/@keyframes [\w-]+ \{((?: \w+ \{[^}]*\})+) \}/g)].flatMap(
      (m) => [...(m[1] ?? '').matchAll(/([\w-]+):/g)].map((p) => p[1]),
    );
    expect(new Set(frames)).toEqual(new Set(['transform', 'opacity', 'clip-path']));
  });
});
