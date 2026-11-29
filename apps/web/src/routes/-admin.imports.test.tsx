import { canUse } from '@skating/core';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { isNotFound } from '../components/AuthGate';
import { placeItems } from '../components/admin/shell/ConsolePalette';
import {
  CONSOLE_MODES,
  LEGACY_PAGES,
  modeAt,
  OLD_SHELL_TREES,
  usesOldShell,
} from '../components/admin/shell/consoleNav';
import { THEME_INIT_SCRIPT } from '../lib/theme';
import { routeTree } from '../routeTree.gen';

// The `-` prefix keeps this file out of the generated route tree (`routeFileIgnorePrefix`).

/**
 * **The old imports page is retired, and only its redirect is left** (B01-8d-2, D351). Against the
 * app's real route tree: `/admin/imports` still matches (URLs in old terminal logs must land), a bare
 * one goes to Machinery before anything draws, and nothing the console offers — a rail mode, a go
 * letter, the Legacy menu, the palette, the old shell's trees, the first-paint script — points at it.
 */

const OLD = '/admin/imports';
const router = (path: string) =>
  createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });

describe('the old imports URL', () => {
  it('still matches its own route, in the console shell, not the old one and not the 404', () => {
    const r = router(`${OLD}?run=k17abc`);
    const matches = r.matchRoutes(r.state.location);
    expect(isNotFound({ matches })).toBe(false);
    expect(matches.at(-1)?.routeId).toBe(OLD);
    expect(usesOldShell(OLD)).toBe(false);
    expect(modeAt(OLD)).toBeUndefined();
  });

  it('reads the two params the old page took, trimmed (the stub’s own test drops the rest)', () => {
    const r = router(`${OLD}?run=%20k17abc%20&campaign=a07a-20261012`);
    const match = r.matchRoutes(r.state.location).at(-1);
    expect(match?.search).toEqual({ run: 'k17abc', campaign: 'a07a-20261012' });
  });

  it('sends a bare URL to Machinery before anything draws, replacing the history entry', async () => {
    const r = router(OLD);
    await r.load();
    // Machinery's index then opens Health, its landing page.
    expect(r.state.location.pathname).toBe('/admin/machinery/health');
    expect(r.history.length).toBe(1);
  });

  it('is the only route under that name: every other path in the tree is a real page', () => {
    const paths = Object.keys(router('/').routesByPath);
    expect(paths.filter((p) => p.includes('imports'))).toEqual([OLD]);
  });
});

describe('nothing the console offers points at the old imports page', () => {
  const pointsThere = (to: string) =>
    to === OLD || to.startsWith(`${OLD}/`) || to.startsWith(`${OLD}?`);

  it('no rail mode, nor any tree a mode owns', () => {
    for (const m of CONSOLE_MODES) {
      for (const to of [m.to, ...(m.also ?? [])]) expect(pointsThere(to)).toBe(false);
    }
  });

  it('no go letter is used twice now that Imports is gone', () => {
    const letters = CONSOLE_MODES.map((m) => m.goKey);
    expect(new Set(letters).size).toBe(letters.length);
  });

  it('no Legacy line, no old-shell tree, nor the first-paint script’s copy of them', () => {
    expect(LEGACY_PAGES.filter((p) => pointsThere(p.to))).toEqual([]);
    expect(OLD_SHELL_TREES.filter((t) => pointsThere(t))).toEqual([]);
    expect(THEME_INIT_SCRIPT).not.toContain(OLD);
  });

  it.each(['moderator', 'admin'] as const)('no palette item, for a %s', (role) => {
    const items = placeItems('', (c) => canUse(role, false, c, {}));
    expect(items.filter((i) => pointsThere(i.id))).toEqual([]);
    expect(items.map((i) => i.label)).not.toContain('Imports');
  });
});
