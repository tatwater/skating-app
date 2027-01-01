import { LANDMARK_KINDS } from '@skating/core';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CameraMark,
  HazardMark,
  KEY_GLYPH,
  LookalikeMark,
  LotMark,
  MARK_BOX,
  PhotoMark,
  PLACE_KEY_LABELS,
  PlaceMark,
  PutInMark,
  ReticleMark,
} from './map-marks';

const slot = (container: HTMLElement, name: string) =>
  container.querySelector(`[data-slot="${name}"]`) as HTMLElement | null;

describe('marks', () => {
  it('draws a put-in at 14 px, 16 px when it’s the one in question, on a ground halo', () => {
    const { container, rerender } = render(<PutInMark />);
    const rects = () => [...container.querySelectorAll('rect')].map((r) => r.getAttribute('width'));
    expect(rects()).toEqual(['18', '14']);
    rerender(<PutInMark big />);
    expect(rects()).toEqual(['20', '16']);
    expect(container.querySelector('rect')?.getAttribute('class')).toBe('fill-(--map-ground)');
  });

  it('draws a hazard at 16 px in its tone, with brackets when chosen and receded otherwise', () => {
    const { container, rerender } = render(<HazardMark />);
    expect(container.querySelectorAll('rect')[1]?.getAttribute('class')).toBe('fill-bad');
    expect(slot(container, 'hazard-mark-brackets')).toBeNull();
    rerender(<HazardMark tone="healing" selected />);
    expect(container.querySelectorAll('rect')[1]?.getAttribute('class')).toBe('fill-warn');
    expect(slot(container, 'hazard-mark-brackets')).not.toBeNull();
    rerender(<HazardMark tone="passage" dim />);
    expect(container.querySelectorAll('rect')[1]?.getAttribute('class')).toBe('fill-acc');
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('opacity-55');
    expect(container.querySelector('svg')).toHaveAttribute('data-dim');
    // Pointed at, a hazard takes the same brackets as an open one.
    rerender(<HazardMark highlight />);
    expect(slot(container, 'hazard-mark-brackets')).not.toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('data-highlight');
  });

  it('says how many hazards one mark stands for, in place of the triangle', () => {
    const { container, rerender } = render(<HazardMark count={3} tone="healing" />);
    expect(container.querySelector('text')).toHaveTextContent('3');
    expect(slot(container, 'hazard-mark-behind')?.getAttribute('class')).toBe('stroke-warn');
    expect(container.querySelector('svg')).toHaveAttribute('data-count', '3');
    const size = () => Number(container.querySelector('text')?.getAttribute('font-size'));
    const one = size();
    rerender(<HazardMark count={140} />);
    expect(container.querySelector('text')).toHaveTextContent('99');
    expect(size()).toBeLessThan(one);
    rerender(<HazardMark count={1} />);
    expect(container.querySelector('text')).toBeNull();
    expect(slot(container, 'hazard-mark-behind')).toBeNull();
  });

  it('draws a lot as a gray square with a P cut in it, in the same family', () => {
    const { container, rerender } = render(<LotMark />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-kind', 'lot');
    expect(svg).toHaveAttribute('width', '34');
    const rects = [...container.querySelectorAll('rect')];
    expect(rects.map((r) => r.getAttribute('width'))).toEqual(['18', '14']);
    expect(rects[1]?.getAttribute('class')).toBe('fill-fg2');
    expect(container.querySelector('path')?.getAttribute('class')).toBe('fill-bg');
    rerender(<LotMark big highlight dim />);
    expect(container.querySelectorAll('rect')[1]).toHaveAttribute('width', '16');
    expect(container.querySelector('path')?.getAttribute('transform')).toBe(`scale(${8 / 7})`);
    expect(slot(container, 'lot-mark-brackets')).not.toBeNull();
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('opacity-55');
  });

  it('draws a photo as a light square with a lens', () => {
    const { container, rerender } = render(<PhotoMark />);
    expect(container.querySelector('svg')).toHaveAttribute('data-kind', 'photo');
    expect(container.querySelectorAll('rect')[1]?.getAttribute('class')).toBe('fill-fg1');
    expect(container.querySelector('circle')?.getAttribute('class')).toBe('stroke-bg');
    rerender(<PhotoMark big />);
    expect(container.querySelectorAll('rect')[1]).toHaveAttribute('width', '14');
  });

  it('draws a lake cam as a white square with a camera in it', () => {
    const { container, rerender } = render(<CameraMark />);
    expect(container.querySelector('svg')).toHaveAttribute('data-kind', 'camera');
    expect(container.querySelectorAll('rect')[1]?.getAttribute('class')).toBe('fill-fg');
    rerender(<CameraMark big />);
    expect(container.querySelectorAll('rect')[1]).toHaveAttribute('width', '18');
  });

  it('draws any mark as the key’s glyph: the face alone at 12 px, never dimmed or bracketed', () => {
    const { container } = render(<PutInMark glyph dim highlight />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '12');
    expect(svg).toHaveAttribute('viewBox', '-7 -7 14 14');
    expect(container.querySelectorAll('rect')).toHaveLength(1);
    expect(svg).not.toHaveAttribute('data-dim');
    expect(slot(container, 'put-in-mark-brackets')).toBeNull();
  });
});

describe('place marks', () => {
  it('draws every landmark kind as a plate on the ground halo, at a put-in’s weight', () => {
    for (const kind of LANDMARK_KINDS) {
      const { container, unmount } = render(<PlaceMark kind={kind} />);
      const svg = slot(container, 'place-mark');
      expect(svg).toHaveAttribute('data-kind', kind);
      expect(svg).toHaveAttribute('width', '34');
      // The halo is the face (14) plus 2 on each side.
      expect(svg?.querySelector('rect')).toHaveAttribute('width', '18');
      unmount();
    }
  });

  it('names every kind with one word — a noun, never a word about the ice', () => {
    expect(PLACE_KEY_LABELS.settlement).toBe('Town');
    expect(PLACE_KEY_LABELS.waterway).toBe('River');
    expect(PLACE_KEY_LABELS.establishment).toBe('Camp');
    for (const word of Object.values(PLACE_KEY_LABELS)) {
      expect(word).not.toMatch(/safe|skat|good|open|clear/i);
      expect(word.split(' ').length).toBeLessThanOrEqual(2);
    }
  });

  it('draws a sample point without a halo, and a proposal dashed with a question mark', () => {
    const { container, rerender } = render(<PlaceMark kind="sample" />);
    expect(container.querySelector('rect')).toHaveAttribute('width', '7');
    rerender(<PlaceMark kind="proposal" />);
    const frame = container.querySelectorAll('rect')[1];
    expect(frame).toHaveAttribute('stroke-dasharray', '1.6 1.2');
    expect(container.querySelector('[data-slot="proposal-query"]')).not.toBeNull();
    expect(container.textContent).toBe('');
  });

  it('fades for a hover elsewhere, but a hazard never goes below half for it', () => {
    const { container, rerender } = render(<PlaceMark kind="island" fade />);
    expect(slot(container, 'place-mark')?.getAttribute('class')).toContain(
      'opacity-(--opacity-fade)',
    );
    rerender(<HazardMark fade />);
    const hazard = slot(container, 'hazard-mark')?.getAttribute('class') ?? '';
    expect(hazard).toContain('opacity-55');
    expect(hazard).not.toContain('opacity-fade');
  });
});

describe('ReticleMark', () => {
  it('draws in the kit marks’ box, red with a glowing dot for a safety point', () => {
    const { container } = render(<ReticleMark tone="bad" />);
    const svg = container.querySelector('svg[data-slot="reticle-mark"]');
    expect(svg).toHaveAttribute('width', String(MARK_BOX));
    expect(svg).toHaveAttribute('data-tone', 'bad');
    const [ring, ticks, dot] = [...(svg?.children ?? [])];
    expect(ring?.getAttribute('class')).toBe('stroke-bad');
    expect(ticks?.getAttribute('class')).toBe('stroke-bad');
    expect((dot as SVGElement | undefined)?.style.filter).toContain('var(--bad-glow)');
  });

  it('is the bright ink by default, with no glow and no halo', () => {
    const { container } = render(<ReticleMark />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-tone', 'fg');
    const dot = svg?.querySelectorAll('circle')[1] as SVGElement;
    expect(dot.getAttribute('class')).toBe('fill-fg');
    expect(dot.style.filter).toBe('');
    expect(svg?.querySelector('rect')).toBeNull();
  });

  it('takes the kit states: dim, fade, the brackets, and the key glyph', () => {
    const dim = render(<ReticleMark dim fade />).container.querySelector('svg');
    expect(dim).toHaveAttribute('data-dim');
    expect(dim?.getAttribute('class')).toContain('opacity-55');
    expect(dim?.getAttribute('class')).not.toContain('opacity-(--opacity-fade)');
    const faded = render(<ReticleMark fade />).container.querySelector('svg');
    expect(faded?.getAttribute('class')).toContain('opacity-(--opacity-fade)');
    const lit = render(<ReticleMark highlight />).container;
    expect(lit.querySelector('[data-slot="reticle-mark-brackets"]')).not.toBeNull();
    const glyph = render(<ReticleMark glyph />).container.querySelector('svg');
    expect(glyph).toHaveAttribute('width', String(KEY_GLYPH));
    expect(glyph).not.toHaveAttribute('data-highlight');
  });
});

describe('LookalikeMark', () => {
  it('is a dashed amber ring and a dot', () => {
    const { container } = render(<LookalikeMark />);
    const [ring, dot] = [...container.querySelectorAll('circle')];
    expect(ring).toHaveAttribute('stroke-dasharray', '2 2');
    expect(ring?.getAttribute('class')).toBe('stroke-warn');
    expect(dot?.getAttribute('class')).toBe('fill-warn');
  });
});
