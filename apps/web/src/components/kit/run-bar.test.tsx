import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RunBar, type RunBarState, runBarFill } from './run-bar';

/** The run bar: how full each state draws, its tick, its tones, and that it stays decoration. */

const draw = (bar: RunBarState, warn?: boolean) => {
  const { container } = render(<RunBar bar={bar} {...(warn !== undefined && { warn })} />);
  const root = container.querySelector<HTMLElement>('[data-slot="run-bar"]');
  return {
    root,
    fill: container.querySelector<HTMLElement>('[data-slot="run-bar-fill"]'),
    edge: container.querySelector<HTMLElement>('[data-slot="run-bar-edge"]'),
  };
};

describe('runBarFill', () => {
  it('is empty unmeasured, whole at rest, and whole for a live run that can’t say', () => {
    expect(runBarFill({ kind: 'none' })).toBe(0);
    expect(runBarFill({ kind: 'full' })).toBe(1);
    expect(runBarFill({ kind: 'live', fill: null })).toBe(1);
  });
  it('is the run’s own share otherwise, clamped to 0–1', () => {
    expect(runBarFill({ kind: 'live', fill: 0.42 })).toBe(0.42);
    expect(runBarFill({ kind: 'part', fill: 0.3 })).toBe(0.3);
    expect(runBarFill({ kind: 'part', fill: 1.7 })).toBe(1);
    expect(runBarFill({ kind: 'live', fill: -0.2 })).toBe(0);
    expect(runBarFill({ kind: 'part', fill: Number.NaN })).toBe(0);
  });
});

describe('RunBar', () => {
  it('is hidden from a reader in every state: the words beside it say it', () => {
    for (const bar of [
      { kind: 'none' },
      { kind: 'full' },
      { kind: 'live', fill: 0.5 },
      { kind: 'part', fill: 0.5 },
    ] as const) {
      expect(draw(bar).root).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('draws nothing measured as a dashed, empty outline', () => {
    const { root, fill } = draw({ kind: 'none' });
    expect(root).toHaveAttribute('data-kind', 'none');
    expect(root).toHaveClass('border-dashed');
    expect(fill).toBeNull();
  });

  it('fills a resting bar whole in the quiet ink, with no tick', () => {
    const { fill, edge } = draw({ kind: 'full' });
    expect(fill?.style.width).toBe('100%');
    expect(fill).toHaveClass('bg-fg3');
    expect(edge).toBeNull();
  });

  it('fills a live run to its share in the bright ink, the tick at its edge', () => {
    const { fill, edge } = draw({ kind: 'live', fill: 0.25 });
    expect(fill?.style.width).toBe('25%');
    expect(fill).toHaveClass('bg-fg', 'shadow-glow-w');
    expect(fill).not.toHaveClass('opacity-40');
    expect(edge?.style.left).toBe('25%');
    expect(edge).toHaveClass('bg-fg');
  });

  it('dims a live run that can’t say how far, and draws no tick', () => {
    const { fill, edge } = draw({ kind: 'live', fill: null });
    expect(fill?.style.width).toBe('100%');
    expect(fill).toHaveClass('opacity-40');
    expect(edge).toBeNull();
  });

  it('fills a stopped run to where it got, with no tick', () => {
    const { fill, edge } = draw({ kind: 'part', fill: 0.6 });
    expect(fill?.style.width).toBe('60%');
    expect(fill).toHaveClass('bg-fg3');
    expect(edge).toBeNull();
  });

  it('turns the fill and the tick amber in trouble', () => {
    const part = draw({ kind: 'part', fill: 0.6 }, true);
    expect(part.fill).toHaveClass('bg-warn');
    const live = draw({ kind: 'live', fill: 0.6 }, true);
    expect(live.fill).toHaveClass('bg-warn');
    expect(live.fill).not.toHaveClass('shadow-glow-w');
    expect(live.edge).toHaveClass('bg-warn');
  });

  it('clamps a fill past the end so neither the fill nor the tick runs out of the bar', () => {
    const { fill, edge } = draw({ kind: 'live', fill: 1.4 });
    expect(fill?.style.width).toBe('100%');
    expect(edge?.style.left).toBe('100%');
  });
});
