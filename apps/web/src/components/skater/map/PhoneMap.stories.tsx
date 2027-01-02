import type { Meta, StoryObj } from '@storybook/react-vite';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { UnitsProvider } from '@/lib/units';
import { DOUBLE_PRESS_MS } from '../../kit/double-press';
import { MapKey } from '../../kit/map-key';
import { fingerPath, must, phoneScreen, realFinger, settled, stopped } from '../../kit/storyKit';
import { DepthKeyEntry } from './DepthLegend';
import { MapDockControls } from './MapDockControls';
import { MapMarksLayer } from './MapMarksLayer';

/** The map's own controls and marks under a finger, on the screens where room is short. */
const meta = {
  title: 'Skater/Map/On a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
/** Marks placed by px from the pane's corner, for what a finger's room does between them. */
const CROWD = [
  // 30 px apart, as two hazards on one small lake are; the second is drawn over the first's room.
  { id: 'mine', hazardType: 'pressure_ridge', lng: 150, lat: 300 },
  { id: 'neighbor', hazardType: 'open_water', lng: 180, lat: 300 },
].map((h) => ({ ...h, tone: 'danger' as const, provisional: false }));

const LONG = 'Mascoma Lakeside Park Boat Ramp and Overflow Parking';

/** Pins by where they fall in the pane, as parts of it: every corner, each edge, the middle. */
const SPOTS = [0.06, 0.3, 0.41, 0.66, 0.94].flatMap((x) =>
  [0.05, 0.16, 0.3, 0.5, 0.7, 0.94].map((y) => ({ x, y })),
);

/** The dock and one pin at a time over a plain ground; `at` places the pin. */
function PhoneMap({ at }: { at?: { x: number; y: number } }) {
  const pane = useRef<HTMLDivElement | null>(null);
  // The marks measure the pane as they mount, so it's there first.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const map = useMemo(
    () => ({
      // The pin's `lng`/`lat` are parts of the pane here.
      project: ([x, y]: [number, number]) => ({
        x: x * (pane.current?.clientWidth ?? 0),
        y: y * (pane.current?.clientHeight ?? 0),
      }),
      getContainer: () => must(pane.current),
      getZoom: () => 0,
      getMaxZoom: () => 12,
      // The screen's own resize is this map's.
      on: (event: string, heard: () => void) => {
        if (event === 'resize') window.addEventListener('resize', heard);
      },
      off: (event: string, heard: () => void) => {
        if (event === 'resize') window.removeEventListener('resize', heard);
      },
    }),
    [],
  );
  const reserved = useMemo(
    () => () => {
      const host = must(pane.current).getBoundingClientRect();
      const boxes = must(pane.current).querySelectorAll(
        '[data-slot="map-dock"], [data-slot="map-foot-controls"] > *',
      );
      return [...boxes].map((el) => {
        const box = el.getBoundingClientRect();
        return {
          left: box.left - host.left,
          top: box.top - host.top,
          right: box.right - host.left,
          bottom: box.bottom - host.top,
        };
      });
    },
    [],
  );
  return (
    <div ref={pane} data-slot="map-pane" className="relative h-dvh w-full overflow-hidden bg-raise">
      {mounted && at !== undefined && (
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[{ id: 'p', name: LONG, lng: at.x, lat: at.y, opens: true }]}
          hazards={[]}
          onOpenHazard={fn()}
          onChooseHazard={fn()}
          onOpenPutIn={fn()}
          reserved={reserved}
        />
      )}
      <MapDockControls
        controls={{
          zoom: true,
          layers: true,
          locate: true,
          imagery: false,
          cams: false,
          legend: true,
        }}
        onZoomIn={fn()}
        onZoomOut={fn()}
        onLocate={fn()}
        onReturnToRegion={fn()}
        lakeName="Mascoma Lake"
        contourCredit="NH GRANIT"
        depthShown
      />
    </div>
  );
}

/** The layers menu is taller than a short screen: a finger scrolls it to its last switch and credit. */
export const LayersScroll: Story = {
  render: () => <PhoneMap />,
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    for (const [width, height] of [
      [844, 390],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Map layers' }));
      const plate = await waitFor(() =>
        must(document.querySelector<HTMLElement>('[data-slot="popover-content"]')),
      );
      await settled(plate);
      await wait(DOUBLE_PRESS_MS);
      const box = plate.getBoundingClientRect();
      await expect(box.top).toBeGreaterThanOrEqual(0);
      await expect(box.bottom).toBeLessThanOrEqual(height);
      await expect(box.left).toBeGreaterThanOrEqual(0);
      await expect(box.right).toBeLessThanOrEqual(width);
      const { x } = middle(plate);
      for (let i = 0; i < 2 && plate.scrollHeight > plate.clientHeight; i++) {
        await realFinger()(fingerPath({ x, y: box.bottom - 20 }, { x, y: box.top + 20 }), {
          over: 200,
        });
        await stopped(plate);
      }
      // The last switch is on screen, and a tap works it.
      const last = body.getByRole('switch', { name: /Favorites/ });
      const at = last.getBoundingClientRect();
      await expect(at.top).toBeGreaterThanOrEqual(box.top);
      await expect(at.bottom).toBeLessThanOrEqual(box.bottom);
      const was = last.getAttribute('aria-checked');
      await realFinger()([middle(last)]);
      await waitFor(() => expect(last).not.toHaveAttribute('aria-checked', was as string));
      const credit = body.getByText(/OpenStreetMap contributors/).getBoundingClientRect();
      await expect(credit.bottom).toBeLessThanOrEqual(box.bottom);
      await userEvent.keyboard('{Escape}');
      await waitFor(() =>
        expect(document.querySelector('[data-slot="popover-content"]')).toBeNull(),
      );
    }
  },
};

function EveryPin() {
  return (
    <>
      {SPOTS.map((at) => (
        <div key={`${at.x},${at.y}`} data-spot={`${at.x},${at.y}`}>
          <PhoneMap at={at} />
        </div>
      ))}
    </>
  );
}

/** Wherever its pin is, a put-in's plate is all on the map, clear of the zoom pair and the depth key. */
export const PutInPlateStaysWhole: Story = {
  render: () => <EveryPin />,
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [844, 390],
    ] as const) {
      await phoneScreen(width, height);
      for (const spot of canvasElement.querySelectorAll<HTMLElement>('[data-spot]')) {
        const where = `${spot.dataset.spot} at ${width}`;
        spot.scrollIntoView();
        // A button once the page has heard it's a finger's now; under a mouse it's only a mark.
        const pin = await waitFor(() =>
          must(spot.querySelector<HTMLElement>('button[data-slot="put-in"]')),
        );
        const pane = spot.getBoundingClientRect();
        // The marks hear of the new screen a moment after the page has it.
        const down = Number(must(spot.dataset.spot).split(',')[1]);
        await waitFor(() =>
          expect(Math.abs(middle(pin).y - pane.top - down * pane.height)).toBeLessThan(24),
        );
        pin.click();
        const plate = await waitFor(() =>
          must(spot.querySelector<HTMLElement>('[data-slot="map-hover-plate"]')),
        );
        const box = plate.getBoundingClientRect();
        await expect(box.left, where).toBeGreaterThanOrEqual(pane.left);
        await expect(box.right, where).toBeLessThanOrEqual(pane.right);
        await expect(box.top, where).toBeGreaterThanOrEqual(pane.top);
        await expect(box.bottom, where).toBeLessThanOrEqual(pane.bottom);
        // The words are inside it too, wrapped where they have to be.
        for (const words of plate.children) {
          await expect(words.scrollWidth, where).toBeLessThanOrEqual(words.clientWidth + 1);
        }
        for (const el of spot.querySelectorAll(
          '[data-slot="map-dock"], [data-slot="map-foot-controls"] > *',
        )) {
          const other = el.getBoundingClientRect();
          const over =
            other.left < box.right &&
            other.right > box.left &&
            other.top < box.bottom &&
            other.bottom > box.top;
          await expect(over, `${where} over ${el.getAttribute('data-slot')}`).toBe(false);
        }
        pin.blur();
        document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }
    }
  },
};

const openHazard = fn();

function CrowdedMap() {
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const map = useMemo(
    () => ({
      project: ([x, y]: [number, number]) => ({ x, y }),
      getContainer: () => must(pane),
      getZoom: () => 0,
      getMaxZoom: () => 12,
      on: () => undefined,
      off: () => undefined,
    }),
    [pane],
  );
  return (
    <div ref={setPane} className="relative h-dvh w-full overflow-hidden bg-raise">
      {pane && (
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={CROWD}
          onOpenHazard={openHazard}
          onChooseHazard={fn()}
        />
      )}
    </div>
  );
}

/** Two hazards nearer than a finger is wide: a tap opens the one it's nearest, not the last drawn. */
export const NearestMarkWins: Story = {
  render: () => <CrowdedMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    openHazard.mockClear();
    const mark = (id: string) => must(canvasElement.querySelector(`[data-pin="${id}"]`));
    // Inside the neighbor's room, which is what the browser hits there.
    const { x, y } = middle(mark('mine'));
    await waitFor(() =>
      expect(document.elementFromPoint(x + 8, y)?.closest('[data-pin]')).toBe(mark('neighbor')),
    );
    for (const [dx, id] of [
      [0, 'mine'],
      [8, 'mine'],
      [22, 'neighbor'],
      [30, 'neighbor'],
    ] as const) {
      await realFinger()([{ x: x + dx, y }]);
      await waitFor(() => expect(openHazard, `${dx} px along`).toHaveBeenLastCalledWith(id));
      await waitFor(() => expect(mark(id)).toHaveFocus());
      openHazard.mockClear();
      // Half a second, or the next is this one's double tap.
      await new Promise((done) => setTimeout(done, 550));
    }
  },
};

/** A deep lake's bands, with three figures in most of them. */
const DEEP = [0, 50, 100, 200, 300, 400].map((minDepthFt, i, all) => ({
  bandIndex: i,
  minDepthFt,
  ...(all[i + 1] !== undefined ? { maxDepthFt: all[i + 1] as number } : {}),
}));

/**
 * The depths in the row along a phone's foot, after everything a lake can have there: each figure is under its own
 * swatch and clear of the next, in feet, in meters and in large text, and a finger brings the last of it in.
 */
export const DepthsAlongTheFoot: Story = {
  render: () => (
    <div className="flex flex-col">
      {(['us', 'metric'] as const).map((units) => (
        <UnitsProvider key={units} units={units}>
          <div className="relative h-40 w-full overflow-clip bg-raise">
            <MapKey
              kinds={['putIn', 'hazard', 'healing', 'passage', 'dicey', 'trackMarks', 'track']}
              className="touch-pan-x"
            >
              <DepthKeyEntry bands={DEEP} />
            </MapKey>
          </div>
        </UnitsProvider>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const root = document.documentElement;
    const was = root.style.fontSize;
    await phoneScreen(360, 640);
    try {
      for (const size of ['', '200%']) {
        root.style.fontSize = size;
        for (const key of canvasElement.querySelectorAll<HTMLElement>('[data-slot="map-key"]')) {
          const row = key.getBoundingClientRect();
          const bands = [...key.querySelectorAll('b')].map((b) => {
            const figure = must(b.nextElementSibling);
            const words = document.createRange();
            words.selectNodeContents(figure);
            return { swatch: b.getBoundingClientRect(), figure: words.getBoundingClientRect() };
          });
          await expect(bands).toHaveLength(DEEP.length);
          for (const [i, { swatch, figure }] of bands.entries()) {
            await expect(figure.left).toBeCloseTo(swatch.left, 0);
            await expect(swatch.top).toBeGreaterThanOrEqual(row.top);
            await expect(figure.bottom).toBeLessThanOrEqual(row.bottom);
            const next = bands[i + 1];
            if (next) await expect(figure.right, `${i} at ${size}`).toBeLessThan(next.figure.left);
          }
          key.scrollLeft = 0;
          const { x, y } = middle(key);
          for (let i = 0; i < 12 && key.scrollLeft + key.clientWidth < key.scrollWidth - 1; i++) {
            await realFinger()(fingerPath({ x: x + 140, y }, { x: x - 140, y }), { over: 120 });
            await wait(300);
          }
          const last = must(
            key.querySelector('[data-slot="depth-legend"]'),
          ).getBoundingClientRect();
          await expect(last.right).toBeLessThanOrEqual(360);
        }
      }
    } finally {
      root.style.fontSize = was;
    }
  },
};
