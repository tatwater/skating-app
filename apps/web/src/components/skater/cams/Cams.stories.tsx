import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, waitFor, within } from 'storybook/test';
import { BOARD_NOON } from '@/test/boardNow';
import { must, phoneScreen } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { CamList } from './CamList';
import { CamViewer, type CamViewerProps } from './CamViewer';
import { LAST, LINKED, LIVE, MANY, MINUTE, OFF, OLD, OUTLINE, ROAD, STILL } from './camFixtures';
import { agedCams, type LakeCamView } from './useLakeCams';
import { withoutYouTube } from './withoutYouTube';

/**
 * A lake's cameras (boards 1.2–2.6), dark and light: the plate that floats over the map, and the same
 * at a phone's width. The lake is real; the cameras are invented, and the pictures drawn.
 */
const meta = {
  title: 'Skater/Lake cams',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  beforeEach: withoutYouTube,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PLATE =
  'flex w-[33rem] max-w-full flex-col border border-solid border-line2 bg-plate-solid shadow-plate max-md:border-x-0';
const aged = (cam: LakeCamView) => must(agedCams([cam], BOARD_NOON)[0]);

const pair = (children: () => ReactNode) => (
  <SkaterPair heading>
    {() => (
      <section aria-label="Lake cams" className={PLATE}>
        {children()}
      </section>
    )}
  </SkaterPair>
);

const viewer = (cam: LakeCamView, over: Partial<CamViewerProps> = {}) =>
  pair(() => (
    <CamViewer
      cam={aged(cam)}
      outline={OUTLINE}
      now={BOARD_NOON}
      onAsk={fn()}
      onClose={fn()}
      {...over}
    />
  ));

const PLACE = { index: 1, total: 5, onStep: fn(), onList: fn() };

export const Picture: Story = {
  render: () => viewer(STILL),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const age = must(quad.querySelector('[data-slot="cam-age"]'));
      const picture = within(quad).getByRole('img');
      // Under the picture, never on it: cameras write their own words into every corner.
      await expect(age.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        picture.getBoundingClientRect().bottom - 0.5,
      );
    }
  },
};

/** Six hours on, in the warning's amber; a day on, in red. */
export const LastPicture: Story = {
  render: () => viewer(LAST),
  play: async ({ canvasElement }) => inkOf(canvasElement, '--warn'),
};
export const DayOldPicture: Story = {
  render: () => viewer(OLD),
  play: async ({ canvasElement }) => inkOf(canvasElement, '--bad'),
};

async function inkOf(root: HTMLElement, token: string) {
  for (const quad of pairQuads(root)) {
    const probe = document.createElement('i');
    probe.style.color = `var(${token})`;
    quad.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    const age = must(quad.querySelector('[data-slot="cam-age"]'));
    await expect(getComputedStyle(age).color).toBe(want);
    await expect(getComputedStyle(within(quad).getByText(/The camera may be off/)).color).toBe(
      want,
    );
  }
}

export const RoadCamera: Story = { render: () => viewer(ROAD, { place: PLACE }) };
/** It starts by itself. What's drawn here is the player's place: a story never asks YouTube for it. */
export const Live: Story = { render: () => viewer(LIVE, { place: PLACE }) };
/** For somebody whose browser asks for less motion, or less data. */
export const BeforeYouPressPlay: Story = {
  render: () => viewer(LIVE, { place: PLACE }),
  beforeEach: () => {
    const { matchMedia } = window;
    window.matchMedia = (query) =>
      matchMedia.call(window, query.includes('reduced-data') ? 'all' : query);
    return () => {
      window.matchMedia = matchMedia;
    };
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByRole('button', { name: 'Watch live' })).toHaveLength(
      pairQuads(canvasElement).length,
    );
    await expect(canvasElement.querySelector('iframe')).toBeNull();
  },
};
export const OnTheOwnersSite: Story = { render: () => viewer(LINKED, { place: PLACE }) };
export const Off: Story = { render: () => viewer(OFF, { place: PLACE }) };
export const OffAndNeverSeen: Story = {
  render: () => viewer({ ...OFF, shows: { as: 'off', lastSeenAt: null } }),
};

export const Many: Story = {
  render: () =>
    pair(() => (
      <CamList
        cams={agedCams(
          [...MANY, { ...LAST, _id: 'a' as never }, { ...OLD, _id: 'b' as never }],
          BOARD_NOON,
        )}
        lakeName="Mascoma Lake"
        outline={OUTLINE}
        now={BOARD_NOON}
        linkTo={() => ({ href: '#cam' })}
        onClose={fn()}
      />
    )),
};

/** What a player may never be: small, or under anything of ours. */
async function playerIsClear(root: HTMLElement) {
  const player = must(root.querySelector('iframe'));
  const box = player.getBoundingClientRect();
  await expect(box.width).toBeGreaterThanOrEqual(200);
  await expect(box.height).toBeGreaterThanOrEqual(200);
  for (const x of [0.02, 0.25, 0.5, 0.75, 0.98])
    for (const y of [0.02, 0.25, 0.5, 0.75, 0.98])
      await expect(
        document.elementFromPoint(box.left + x * box.width, box.top + y * box.height),
      ).toBe(player);
}

/** The player's own box, at a phone's width, the smallest phone's and a desktop's. */
export const PlayerIsNeverCovered: Story = {
  tags: ['!dev'],
  render: () => (
    <section aria-label="Lake cams" className={PLATE}>
      <CamViewer
        cam={aged(LIVE)}
        outline={OUTLINE}
        now={BOARD_NOON + MINUTE}
        place={PLACE}
        phone
        onAsk={fn()}
        onClose={fn()}
      />
    </section>
  ),
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [1440, 900],
    ] as const) {
      await phoneScreen(width, height);
      const player = await waitFor(() => must(canvasElement.querySelector('iframe')));
      await expect(player.dataset.src).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\//);
      player.scrollIntoView({ block: 'nearest' });
      await waitFor(() => playerIsClear(canvasElement));
    }
  },
};

/** At 390 and 320 px nothing runs off the side, in any state, and every control is a finger's size. */
export const OnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <>
      {[STILL, OLD, ROAD, LIVE, LINKED, OFF].map((cam) => (
        <section
          key={`${cam._id} ${cam.name} ${JSON.stringify(cam.shows)}`}
          data-case={cam.name}
          className={PLATE}
        >
          <CamViewer
            cam={aged(cam)}
            outline={OUTLINE}
            now={BOARD_NOON}
            place={PLACE}
            phone
            onAsk={fn()}
            onClose={fn()}
          />
        </section>
      ))}
    </>
  ),
  play: async ({ canvasElement }) => {
    for (const width of [390, 320]) {
      await phoneScreen(width, 844);
      for (const el of canvasElement.querySelectorAll<HTMLElement>('[data-case]')) {
        await expect(el.scrollWidth).toBeLessThanOrEqual(width);
        for (const control of el.querySelectorAll('button, a')) {
          const box = control.getBoundingClientRect();
          await expect(box.right).toBeLessThanOrEqual(width);
          await expect(box.height, control.textContent ?? '').toBeGreaterThanOrEqual(43.5);
        }
      }
    }
  },
};
