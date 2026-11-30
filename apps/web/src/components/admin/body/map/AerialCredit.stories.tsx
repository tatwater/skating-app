import type { NaipCreditRange } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type CSSProperties, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { computedColor, contrastBetween } from '@/components/kit/measure';
import { KICKER, must, realPointer } from '@/components/kit/storyKit';
import { SwitchRow } from '@/components/kit/switch';
import { InboxMapStill } from '../../inbox/map/InboxMap';
import { ADMIT } from '../../inbox/map/inboxMapFixtures';
import { admitScene } from '../../inbox/map/inboxMapScene';
import { AerialCredit } from './AerialCredit';
import { RACK_WIDTHS, rackWidth } from './BodyMapPane';
import type { AerialLoad, AerialLoadView } from './consoleAerial';

/** The rack's width with its *Summer aerial* row in it, by the pane's own rule. */
const RACK_WIDTH = rackWidth([], true);

/**
 * The summer aerial's credit: every state at rest, in the rack and in a dock (`States`, four-up),
 * and with an archive behind it (the boards' stills hold *Trying again…* for ever). In the
 * `Retry…` stories *Try again* is answered, so the one thing only a real browser can show is shown:
 * the button goes while focus is on it, and focus stays on the credit. Chromium blurs a focused node
 * as it is removed, which jsdom doesn't. In both places: under the rack's switch (the Body
 * console's) and in an embed's dock.
 */
const meta = {
  title: 'Admin/Body/Aerial credit',
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const CREDIT = 'NAIP Jun 2023';

/** Part of the photograph didn't come; *Try again* is answered a moment after it is pressed. */
function Answered({ place }: { place: 'rack' | 'dock' }) {
  const [at, setAt] = useState<'partial' | 'asking' | 'in'>('partial');
  return (
    // In the rack, on a plate the rack's width.
    <div
      className={
        place === 'rack' ? `m-(--space-5) ${RACK_WIDTH} bg-plate` : 'flex bg-bg p-(--space-5)'
      }
    >
      <AerialCredit
        place={place}
        credit={CREDIT}
        state={
          at === 'in'
            ? { load: 'loaded' }
            : {
                load: at === 'asking' ? 'loading' : 'partial',
                pending: at === 'asking',
                onRetry: () => {
                  setAt('asking');
                  setTimeout(() => setAt('in'), 60);
                },
              }
        }
      />
    </div>
  );
}

/** Pressed from the keys: *Trying again…* holds focus, then the credit takes it as the button goes. */
export const RetryAnswered: Story = {
  render: () => <Answered place="rack" />,
  play: async ({ canvasElement }) => {
    const credit = must(
      canvasElement.querySelector<HTMLElement>('[data-slot="body-map-aerial-credit"]'),
    );
    const retry = within(canvasElement).getByRole('button', { name: 'Try again' });
    await userEvent.tab();
    await expect(retry).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(within(canvasElement).queryByRole('button')).toBeNull());
    await expect(credit).toHaveTextContent(CREDIT);
    await expect(credit).toHaveAttribute('data-state', 'loaded');
    // Never the page: a keyboard reader is left on the words that say it is in.
    await waitFor(() => expect(credit).toHaveFocus());
  },
};

/** The same in an embed's dock (the Corpus head map's): one haloed line, the button beside it. */
export const RetryAnsweredInTheDock: Story = {
  ...RetryAnswered,
  render: () => <Answered place="dock" />,
};

/** Focus that was somewhere else when the button went is left where it was. */
export const RetryAnsweredFromElsewhere: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-(--space-3)">
      <button type="button">Elsewhere</button>
      <Answered place="rack" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const elsewhere = within(canvasElement).getByRole('button', { name: 'Elsewhere' });
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Try again' }));
    elsewhere.focus();
    await waitFor(() =>
      expect(within(canvasElement).queryByRole('button', { name: /again/i })).toBeNull(),
    );
    await expect(elsewhere).toHaveFocus();
  },
};

// ── Every state, in the rack and in a dock ─────────────────────────────────────────────────────

const MONTH: NaipCreditRange = { from: '2023-08-08', to: '2023-08-08' };
const PILOT_RANGE: NaipCreditRange = { from: '2024-07-14', to: '2025-08-02' };

/** Each state as a story draws it: its name, the flights under the view, and where it stands. */
const STATES: {
  name: string;
  range: NaipCreditRange | null;
  load: AerialLoad;
  credit: string | null;
}[] = [
  { name: 'Loading', range: null, load: 'loading', credit: null },
  { name: 'One flight', range: MONTH, load: 'loaded', credit: 'NAIP Aug 2023' },
  { name: 'A range', range: PILOT_RANGE, load: 'loaded', credit: 'NAIP Jul 2024 – Aug 2025' },
  { name: 'Zoom in', range: null, load: 'zoomIn', credit: null },
  { name: 'None in view', range: null, load: 'none', credit: null },
  { name: 'Didn’t load', range: null, load: 'failed', credit: null },
  { name: 'Part didn’t load', range: MONTH, load: 'partial', credit: 'NAIP Aug 2023' },
];

const offered = (load: AerialLoad): AerialLoadView =>
  load === 'failed' || load === 'partial' ? { load, onRetry: () => {} } : { load };

/** The rack's *Summer aerial* row as `BodyMapPane` draws it, on a plate the rack's width. */
function RackRow({ credit, load }: { credit: string | null; load: AerialLoad }) {
  return (
    <div data-slot="state-rack" className={`${RACK_WIDTH} rounded-control bg-plate`}>
      <div className="flex flex-col rounded-control bg-[linear-gradient(var(--lift-08),var(--lift-08))]">
        <SwitchRow
          data-layer="summerAerial"
          label="Summer aerial"
          checked
          className="bg-transparent data-checked:bg-none"
          onCheckedChange={() => {}}
        />
        <AerialCredit place="rack" credit={credit} state={offered(load)} />
      </div>
    </div>
  );
}

function StateBoard() {
  return (
    <div className="flex flex-col gap-(--space-5)">
      {STATES.map(({ name, range, load, credit }) => (
        <div
          key={name}
          data-state-row={name}
          className="flex flex-wrap items-start gap-(--space-5)"
        >
          <span className={`${KICKER} w-[7rem] shrink-0 pt-(--space-2)`}>{name}</span>
          <RackRow credit={credit} load={load} />
          {/* The narrowest dock that draws the aerial: a phone's embed, 328 px (the 248 px square
              head map beside a name draws no aerial). */}
          <div data-slot="state-dock" className="w-[328px] shrink-0">
            <InboxMapStill
              view={admitScene(ADMIT)}
              width={328}
              height={248}
              aerial
              aerialRange={range}
              aerialLoad={load}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Two rects that don't overlap. */
const apart = (a: DOMRect, b: DOMRect) =>
  a.right <= b.left + 0.5 ||
  b.right <= a.left + 0.5 ||
  a.bottom <= b.top + 0.5 ||
  b.bottom <= a.top + 0.5;

/**
 * Every state, in the rack (the line at the switch's left edge, within the row's inner edge) and in
 * the narrowest aerial embed's dock (inside the map, nothing over anything), in both themes on
 * both surfaces. Loading's line is as tall as a month's; a range is one line in the rack.
 */
export const States: Story = {
  render: () => <StateBoard />,
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const quad of quads) {
      const heights: Record<string, number> = {};
      for (const { name } of STATES) {
        const row = must(quad.querySelector<HTMLElement>(`[data-state-row="${name}"]`));
        const rack = must(row.querySelector<HTMLElement>('[data-slot="state-rack"]'));
        const sw = must(rack.querySelector<HTMLElement>('[data-slot="switch-row"]'));
        const track = must(rack.querySelector<HTMLElement>('[data-slot="switch-track"]'));
        const left = track.getBoundingClientRect().left;
        const inner =
          sw.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(sw).paddingRight);
        const credit = must(
          rack.querySelector<HTMLElement>('[data-slot="body-map-aerial-credit"]'),
        );
        const lines = [
          ...credit.querySelectorAll<HTMLElement>(
            '[data-slot="body-map-aerial-date"], [data-slot="body-map-aerial-state"]',
          ),
        ];
        for (const line of lines) {
          const r = line.getBoundingClientRect();
          await expect(line.getClientRects()).toHaveLength(1);
          await expect(Math.abs(r.left - left), `${name}: ${line.textContent}`).toBeLessThanOrEqual(
            1,
          );
          await expect(r.right, `${name}: ${line.textContent}`).toBeLessThanOrEqual(inner + 1);
        }
        const retry = rack.querySelector<HTMLElement>('[data-slot="body-map-aerial-retry"]');
        if (retry)
          await expect(Math.abs(retry.getBoundingClientRect().left - left)).toBeLessThanOrEqual(1);
        heights[name] = must(lines[0]).getBoundingClientRect().height;

        // The dock: the credit, Try again, the scale and the zoom pair inside the map, apart.
        const dock = must(row.querySelector<HTMLElement>('[data-slot="state-dock"]'));
        const map = must(
          dock.querySelector<HTMLElement>('[data-slot="inbox-map"]'),
        ).getBoundingClientRect();
        const parts = [
          ...dock.querySelectorAll<HTMLElement>(
            '[data-slot="body-map-aerial-credit"], [data-slot="body-map-aerial-retry"], [data-slot="map-scale"], [data-map-zoom]',
          ),
        ].map((el) => el.getBoundingClientRect());
        for (const [i, a] of parts.entries()) {
          await expect(a.left, `${name}: dock`).toBeGreaterThanOrEqual(map.left);
          await expect(a.right, `${name}: dock`).toBeLessThanOrEqual(map.right + 0.5);
          for (const b of parts.slice(i + 1)) await expect(apart(a, b), `${name}: dock`).toBe(true);
        }
      }
      // Loading's NAIP and spinner hold a date's line height: the dates replace it without a jump.
      await expect(
        Math.abs((heights.Loading ?? 0) - (heights['One flight'] ?? 0)),
      ).toBeLessThanOrEqual(1);
      // A range is one line under the switch, like a month.
      const rangeRow = must(
        quad.querySelector('[data-state-row="A range"] [data-slot="state-rack"]'),
      );
      await expect(rangeRow.querySelectorAll('[data-slot="body-map-aerial-date"]')).toHaveLength(1);
    }
  },
};

/** The dock at the narrowest embed that draws the aerial (328 px): one flight, a range and loading. */
export const InTheDock: Story = {
  render: () => (
    <div className="flex flex-wrap gap-(--space-5)">
      {(
        [
          ['month', MONTH],
          ['range', PILOT_RANGE],
          ['loading', null],
        ] as const
      ).map(([key, range]) => (
        <div key={key} className="w-[328px]">
          <InboxMapStill
            view={admitScene(ADMIT)}
            width={328}
            height={248}
            aerial
            aerialRange={range}
            {...(range === null && { aerialLoad: 'loading' as const })}
          />
        </div>
      ))}
    </div>
  ),
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const credits = [
        ...quad.querySelectorAll<HTMLElement>('[data-slot="body-map-aerial-credit"]'),
      ];
      await expect(credits.map((c) => c.textContent)).toEqual([
        'NAIP Aug 2023',
        'NAIP Jul 2024 – Aug 2025',
        'NAIP · Loading the aerial’s dates',
      ]);
      await expect(credits[2]).toHaveAttribute('aria-busy', 'true');
    }
  },
};

// ── A range too wide for its line ──────────────────────────────────────────────────────────────

const WIDEST_WORDS = 'NAIP May 2020 – May 2026';

/** The rack row at a width, over a stand-in for the map's ground so the overflow shows on it. */
function OverMap({ width }: { width: string }) {
  return (
    <div
      className="w-[22rem] bg-map-earth p-(--space-4)"
      style={{ '--map-ground': 'var(--map-earth)' } as CSSProperties}
    >
      <div className={`${width} rounded-control bg-plate`}>
        <div className="flex flex-col rounded-control bg-[linear-gradient(var(--lift-08),var(--lift-08))]">
          <SwitchRow
            data-layer="summerAerial"
            label="Summer aerial"
            checked
            className="bg-transparent data-checked:bg-none"
            onCheckedChange={() => {}}
          />
          <AerialCredit place="rack" credit={WIDEST_WORDS} state={{ load: 'loaded' }} />
        </div>
      </div>
    </div>
  );
}

/** The line, its whole-credit overlay and the words it shows. */
const parts = (root: HTMLElement) => {
  const line = must(root.querySelector<HTMLElement>('[data-slot="body-map-aerial-line"]'));
  return {
    line,
    overlay: must(line.querySelector<HTMLElement>('[data-slot="body-map-aerial-whole"]')),
    shown: must(line.querySelector<HTMLElement>('[data-slot="body-map-aerial-date"]')),
  };
};

/** The whole credit laid over the line: same left edge and baseline, the line beneath clear. */
async function laidOver(root: HTMLElement, height: number) {
  const { line, overlay, shown } = parts(root);
  await waitFor(() => expect(getComputedStyle(overlay).display).toBe('block'));
  await expect(overlay).toHaveTextContent(WIDEST_WORDS);
  const o = overlay.getBoundingClientRect();
  const s = shown.getBoundingClientRect();
  await expect(Math.abs(o.left - s.left)).toBeLessThan(0.5);
  await expect(Math.abs(o.bottom - s.bottom)).toBeLessThan(0.5);
  await expect(o.width).toBeGreaterThan(s.width);
  await expect(getComputedStyle(shown).color).toBe('rgba(0, 0, 0, 0)');
  // Nothing moves: the line keeps its box.
  await expect(Math.abs(line.getBoundingClientRect().height - height)).toBeLessThan(0.5);
  // Ringed in the map's ground, so it reads past the rack's plate, and that ring holds AA.
  const ground = getComputedStyle(overlay).getPropertyValue('--map-ground');
  await expect(getComputedStyle(overlay).textShadow).toContain(computedColor(overlay, ground));
  await expect(
    contrastBetween(overlay, [getComputedStyle(overlay).color], [ground]),
  ).toBeGreaterThanOrEqual(4.5);
}

/** At rest the line shows less than the whole; focused from the keys, the whole is laid over it. */
async function focusShowsWhole(root: HTMLElement) {
  const { line, overlay } = parts(root);
  const height = line.getBoundingClientRect().height;
  // The whole credit is what a reader hears.
  await expect(must(root.querySelector('[data-slot="body-map-aerial-credit"]'))).toHaveTextContent(
    WIDEST_WORDS,
  );
  await expect(getComputedStyle(overlay).display).toBe('none');
  // A stop for the keys only because it shows less than the whole.
  await expect(line).toHaveAttribute('tabindex', '0');
  await userEvent.tab();
  await userEvent.tab();
  await expect(line).toHaveFocus();
  await laidOver(root, height);
}

/** At the rack's width: the widest range in short years, whole on focus (and on hover). */
export const RangeShortYears: Story = {
  render: () => <OverMap width={RACK_WIDTH} />,
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    const { line, shown } = parts(canvasElement);
    await waitFor(() => expect(line).toHaveAttribute('data-short'));
    await expect(line).not.toHaveAttribute('data-cut');
    await expect(shown).toHaveTextContent('NAIP May ’20 – May ’26');
    await focusShowsWhole(canvasElement);
  },
};

/** The same, light. */
export const RangeShortYearsLight: Story = { ...RangeShortYears, globals: { mode: 'light' } };

/**
 * At the rack's first 9rem, where even the short years miss by a few pixels: cut by CSS's ellipsis
 * at its end, whole on focus (and on hover).
 */
export const RangeCut: Story = {
  render: () => <OverMap width={RACK_WIDTHS.narrow} />,
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    const { line, shown } = parts(canvasElement);
    await waitFor(() => expect(line).toHaveAttribute('data-cut'));
    // Cut by CSS, never by the string: the text is the short form whole.
    await expect(shown.textContent).toBe('NAIP May ’20 – May ’26');
    await expect(getComputedStyle(shown).textOverflow).toBe('ellipsis');
    await expect(shown.scrollWidth).toBeGreaterThan(shown.clientWidth);
    await focusShowsWhole(canvasElement);
  },
};

/** The same, light. */
export const RangeCutLight: Story = { ...RangeCut, globals: { mode: 'light' } };

/**
 * The real pointer over a cut line: the whole credit laid over it, gone again when the pointer
 * leaves. (CSS `:hover` needs the real pointer, so this runs under the story tests only.)
 */
export const RangeCutHovered: Story = {
  render: () => <OverMap width={RACK_WIDTHS.narrow} />,
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    await document.fonts.ready;
    const { line, overlay } = parts(canvasElement);
    await waitFor(() => expect(line).toHaveAttribute('data-cut'));
    const height = line.getBoundingClientRect().height;
    await realPointer().hover(line);
    await laidOver(canvasElement, height);
    await realPointer().park();
    await waitFor(() => expect(getComputedStyle(overlay).display).toBe('none'));
  },
};

/** The same, light. */
export const RangeCutHoveredLight: Story = { ...RangeCutHovered, globals: { mode: 'light' } };
