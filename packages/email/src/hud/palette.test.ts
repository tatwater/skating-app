import tokens from '@skating/design/tokens.json';
import { describe, expect, it } from 'vitest';
import { DARK, LIGHT } from './palette';

type Map = Record<string, { native: string }>;
const maps = tokens.maps as unknown as Record<string, Map>;
const tok = (mode: 'light' | 'dark', name: string) =>
  maps[`skater/${mode}`]?.[`color.${name}`]?.native;

describe('the email palette', () => {
  // Each palette key, and the skater token it copies in each mode. The card sits one step up from
  // the page in both modes, which is why field/card/panel name different tokens per mode.
  const light: Record<string, string> = {
    field: 'raise',
    card: 'bg',
    panel: 'panel',
    line: 'line',
    fg: 'fg',
    fg1: 'fg1',
    fg2: 'fg2',
    fg3: 'fg3',
    acc: 'acc',
    bad: 'bad',
    warn: 'warn',
    invBg: 'inv-bg',
    invFg: 'inv-fg',
  };
  const dark: Record<string, string> = { ...light, field: 'bg', card: 'panel', panel: 'raise' };

  it.each(Object.entries(light))('light %s copies skater/light %s', (key, name) => {
    expect(LIGHT[key as keyof typeof LIGHT]).toBe(tok('light', name));
  });

  it.each(Object.entries(dark))('dark %s copies skater/dark %s', (key, name) => {
    expect(DARK[key as keyof typeof DARK]).toBe(tok('dark', name));
  });

  it("puts the other mode's accent on the dark button's arrow, so it reads on the light ground", () => {
    expect(DARK.arrow).toBe(tok('light', 'acc'));
  });

  it('is hex throughout: a mail client reads neither OKLCH nor variables', () => {
    for (const value of [...Object.values(LIGHT), ...Object.values(DARK)]) {
      expect(value).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
