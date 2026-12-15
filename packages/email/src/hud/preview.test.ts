import { describe, expect, it } from 'vitest';
import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { BLOCK_SAMPLES, blockSpec, LAYOUT_SAMPLES } from '../samples';
import { forceScheme } from './preview';
import { renderHud } from './render';

describe('forceScheme', () => {
  it('pins the dark rules on or off, and changes nothing else', async () => {
    const { html } = await renderHud(FIXTURES.digest, PREVIEW_ASSETS);
    expect(html).toContain('@media (prefers-color-scheme: dark){');
    const dark = forceScheme(html, 'dark');
    const light = forceScheme(html, 'light');
    expect(dark).not.toContain('prefers-color-scheme: dark');
    expect(dark).toContain('@media all{.gl-');
    expect(light).toContain('@media not all{.gl-');
    expect(dark.replace('@media all{', '@media (prefers-color-scheme: dark){')).toBe(html);
    expect(light.replace('@media not all{', '@media (prefers-color-scheme: dark){')).toBe(html);
  });
});

describe('the samples', () => {
  it('render every block kind and every layout variant', async () => {
    for (const block of Object.values(BLOCK_SAMPLES)) {
      const { html, text } = await renderHud(blockSpec(block), PREVIEW_ASSETS);
      expect(html).toContain(`The ${block.kind} block`);
      expect(text.length).toBeGreaterThan(0);
    }
    for (const spec of Object.values(LAYOUT_SAMPLES)) {
      const { html } = await renderHud(spec, PREVIEW_ASSETS);
      expect(html).toContain(spec.channel);
    }
  });
});
