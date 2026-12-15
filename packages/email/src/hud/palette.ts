/**
 * **The email's colors, both modes** — the skater surface's designed palette (`@skating/design`'s
 * `skater/light` and `skater/dark` maps) as hex, because a mail client reads neither OKLCH nor CSS
 * variables. Written out rather than imported: the token entry point solves every theme with culori
 * as it loads, which a Convex action would pay on every send. `palette.test.ts` holds each value to
 * the token it copies, so a palette change fails the test with the hex to paste here.
 *
 * `field` is the page around the card and `card` the card itself: in light the card is the
 * brightest thing on the page; in dark the page is the darkest and the card sits one step up.
 */

export interface HudPalette {
  field: string;
  card: string;
  line: string;
  /** Titles and the strongest text. */
  fg: string;
  /** Fact values. */
  fg1: string;
  /** Body text. */
  fg2: string;
  /** Labels and the meta line. */
  fg3: string;
  /** The brackets, links and the rule's first segment. */
  acc: string;
  /** The safety tone. */
  bad: string;
  /** The quote block's ground. */
  panel: string;
  /** The button: its ground and its label. */
  invBg: string;
  invFg: string;
  /** The arrow on a button, and the logo's underline: the brand's light ice in both modes. */
  arrow: string;
  /** The dev banner. */
  warn: string;
}

export const LIGHT: HudPalette = {
  field: '#eeeeee', // raise
  card: '#ffffff', // bg
  line: '#e1e1e1',
  fg: '#0a0a0a',
  fg1: '#262626',
  fg2: '#474747',
  fg3: '#6b6b6b',
  acc: '#006c88',
  bad: '#c80b23',
  panel: '#f6f6f6',
  invBg: '#0a0a0a',
  invFg: '#ffffff',
  arrow: '#8fd3ee',
  warn: '#895a00',
};

export const DARK: HudPalette = {
  field: '#050505', // bg
  card: '#0d0d0d', // panel
  line: '#222222',
  fg: '#f7f7f7',
  fg1: '#dadada',
  fg2: '#a6a6a6',
  fg3: '#8a8a8a',
  acc: '#2fd3f4',
  bad: '#ff4a55',
  panel: '#151515', // raise
  invBg: '#f7f7f7',
  invFg: '#050505',
  arrow: '#006c88',
  warn: '#f3b71a',
};

/** The type, with fallbacks for every client that won't load a web font (Gmail, Outlook). */
export const FONT = {
  sans: "'Saira', 'Segoe UI', system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif",
  mono: "'Martian Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Courier New', monospace",
} as const;
