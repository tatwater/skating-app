import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { useRef, useState } from 'react';
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { useChromeStore } from '@/stores/chromeStore';
import { BOARD_NOON } from '@/test/boardNow';
import type { Mode } from '../../../../.storybook/theme';
import { must, phoneScreen, settled } from '../../kit/storyKit';
import { LakeHeader } from '../lake/LakeHeader';
import { LakeSidebar } from '../lake/LakeSidebar';
import { hrefWith, type PageNav } from '../lake/lakeNav';
import { camMarks, camViewFeatures, camZoom, placedCams } from '../map/camMarks';
import { MapDockControls } from '../map/MapDockControls';
import { MapFloatContext } from '../map/MapFloat';
import { MapMarksLayer } from '../map/MapMarksLayer';
import { camsMapSpec, lakeMapSpec } from '../map/mapSpec';
import { MapStill, type StillView, zoomOf } from '../map/mapStill';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { StoryRouter } from '../panels/storyRouter';
import { PhoneLakeSheet } from '../phone/PhoneLakeDrawer';
import { FlagCard } from './asks/FlagCard';
import { OwnerCard } from './asks/OwnerCard';
import { CamsPane } from './CamsPane';
import {
  camera,
  changed,
  DARK,
  EARLIER,
  EVENING,
  HOUR,
  LAST,
  LIVE,
  MANY,
  OFF,
  OLD,
  OUTLINE,
  PICTURE,
  STILL,
} from './camFixtures';
import { CAMS_CLOSED, camsEdit } from './camsNav';
import { playerIsClear, withoutYouTube } from './playerStories';
import { type EarlierPicture, useDayBack } from './useDayBack';
import { agedCams, type LakeCamView } from './useLakeCams';
import { openCams } from './useOpenCams';

/**
 * Lake cams where a skater meets them (boards 1.1–2.6): the marks on the lake with the way each one
 * looks, the map's own button, and the viewer over the map, or in the lake's sheet on a phone. One
 * map at the window's own size, in the toolbar's mode; the pair of each state is in *Lake cams*.
 */
const meta = {
  title: 'Skater/Lake with cams',
  globals: { surface: 'skater' },
  parameters: { layout: 'fullscreen' },
  beforeEach: withoutYouTube,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two more where two already stand, so that mark is four cameras'. */
const TOGETHER = [
  camera({ _id: 'same1', name: 'Shaker Landing, the beach', shows: changed(7 * HOUR) }),
  camera({ _id: 'same2', name: 'Shaker Landing, the docks', facing: null, shows: OFF.shows }),
];

const HAZARD = {
  id: 'h1',
  hazardType: 'open_water',
  lng: STILL.pin?.lng ?? 0,
  lat: (STILL.pin?.lat ?? 0) + 0.006,
  tone: 'danger',
  provisional: false,
} as const;

const hazardOpened = fn();

/** Answers the two reads a form makes, and takes what it sends: no network behind it. */
const clientWith = (day: EarlierPicture[]) => {
  const answers: Record<string, unknown> = {
    'contentFlags:mine': NOTHING_SENT,
    'lakeCams:listEarlier': day,
  };
  return {
    setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
    clearAuth: () => {},
    mutation: async (_: unknown, { pictureId }: { pictureId?: string }) => {
      const picture = day.find(({ _id }) => _id === pictureId);
      return picture ? { url: PICTURE, changedAt: picture.changedAt } : null;
    },
    watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
      onUpdate: () => () => {},
      journal: () => undefined,
      localQueryResult: () => answers[getFunctionName(query)] ?? MASCOMA,
    }),
  } as unknown as ConvexReactClient;
};
const NOTHING_SENT: unknown[] = [];
const MASCOMA = { available: true, body: { name: 'Mascoma Lake' } };
const signedIn = () => ({
  isLoading: false,
  isAuthenticated: true,
  fetchAccessToken: async () => 'token',
});

interface LakeProps {
  cams: readonly LakeCamView[];
  at?: string;
  mode: Mode;
  /** The open camera's earlier pictures, and the time it is. */
  day?: EarlierPicture[];
  now?: number;
}

function Lake({ day = NO_DAY, ...props }: LakeProps) {
  const [client] = useState(() => clientWith(day));
  return (
    <ConvexProviderWithAuth client={client} useAuth={signedIn}>
      <LakeAround {...props} />
    </ConvexProviderWithAuth>
  );
}
const NO_DAY: EarlierPicture[] = [];

function LakeAround({ cams, at = '', mode, now = BOARD_NOON }: LakeProps) {
  const phone = useIsPhone();
  const [search, setSearch] = useState(at);
  const [large, setLarge] = useState(false);
  const [float, setFloat] = useState<HTMLElement | null>(null);
  const params = new URLSearchParams(search);
  const open = params.get('act') === 'cams';
  const asked = params.get('ask');
  const last = useRef<'wrong' | 'mine'>(undefined);
  if (asked === 'wrong' || asked === 'mine') last.current = asked;
  const opened = openCams({ cams: agedCams(cams, now), now }, open, {
    cam: params.get('cam') ?? undefined,
    spot: params.get('spot') ?? undefined,
  });
  const back = useDayBack(opened.cam, { lat: 43.62, lng: -72.13 }, now);
  const go = (href: string) => setSearch(href.split('?')[1] ?? '');
  const nav: PageNav = {
    pathname: '/water/mascoma',
    search,
    push: go,
    replace: go,
    with: (edit) => hrefWith('/water/mascoma', search, edit),
    link: (href) => ({
      href,
      onClick: (event) => {
        event.preventDefault();
        go(href);
      },
    }),
  };
  const side = phone ? 0 : 472;
  const view: StillView = {
    // On a wide screen the lake keeps clear of the plate, as the app's own framing has it.
    bounds: phone ? [-72.19, 43.598, -72.108, 43.66] : [-72.26, 43.594, -72.1, 43.664],
    width: window.innerWidth - side,
    height: phone ? (open ? 330 : 440) : window.innerHeight,
  };
  const marks = camMarks(placedCams(opened.lake?.cams ?? []), camZoom(zoomOf(view)));
  const onOpenCams = (ids?: readonly string[]) => go(nav.with(camsEdit(ids)));
  const close = () => go(nav.with(CAMS_CLOSED));
  const pane = open && (
    <CamsPane
      open={{ ...opened, back }}
      lakeName="Mascoma Lake"
      polygon={OUTLINE}
      nav={nav}
      large={large}
      onLarge={setLarge}
      asked={last.current}
      onSuggest={fn()}
      onClose={close}
    />
  );
  // The forms under `CamAsk`, each told what it would read from the account.
  const closeAsk = () => go(nav.with({ ask: null }));
  const form = opened.cam && { cam: opened.cam, onDone: closeAsk, onClose: closeAsk };
  const question =
    form && asked === 'wrong' ? (
      <FlagCard {...form} onMine={() => go(nav.with({ ask: 'mine' }))} />
    ) : form && asked === 'mine' ? (
      <OwnerCard {...form} accountAddress="frontdesk@example.com" />
    ) : null;
  const lake = (
    <LakeSidebar
      label="Mascoma Lake"
      header={
        <LakeHeader
          kicker="Lake · Enfield, NH"
          name="Mascoma Lake"
          facts={[
            { kicker: 'Area', value: '1,143', unit: 'ac' },
            { kicker: 'Depth max', value: '79', unit: 'ft' },
          ]}
          favorite={{ on: false, pending: false, onToggle: fn() }}
          newReport={nav.link('?')}
          reportHazard={nav.link('?')}
          postBounty={nav.link('?')}
          directions={null}
        />
      }
      body={null}
    />
  );
  return (
    <StoryRouter>
      <div className="fixed inset-0 flex overflow-hidden bg-bg [--overlay-top:0px]">
        {!phone && <div className="w-(--size-sidebar) shrink-0">{lake}</div>}
        <div className="relative isolate min-w-0 flex-1">
          <MapStill
            mode={mode}
            view={view}
            water={[{ rings: MASCOMA_RINGS, selected: true }]}
            overlays={{
              camViews: camViewFeatures(marks, camZoom(zoomOf(view)), opened.cam?._id ?? null),
            }}
          >
            {(map) => (
              <>
                <MapMarksLayer
                  map={map}
                  labels={[]}
                  putIns={[]}
                  hazards={[HAZARD]}
                  cams={marks}
                  openCamId={opened.cam?._id ?? null}
                  onOpenCams={onOpenCams}
                  onOpenHazard={hazardOpened}
                  onChooseHazard={fn()}
                />
                <MapDockControls
                  controls={{
                    ...(open ? camsMapSpec('mascoma') : lakeMapSpec('mascoma')).dock,
                    legend: false,
                  }}
                  onZoomIn={fn()}
                  onZoomOut={fn()}
                  onLocate={fn()}
                  onReturnToRegion={fn()}
                  onOpenImagery={fn()}
                  camCount={cams.length}
                  onOpenCams={() => onOpenCams()}
                  depthShown={false}
                  lakeName="Mascoma Lake"
                  contourCredit={null}
                />
              </>
            )}
          </MapStill>
          <div ref={setFloat} className="pointer-events-none absolute inset-0 z-2" />
        </div>
        {/* Where the page draws its views: over the map on a phone, as `MapFrame` has it. */}
        <div
          data-slot="map-frame-view"
          className="contents max-md:pointer-events-none max-md:absolute max-md:inset-0 max-md:z-(--z-raised) max-md:block max-md:*:pointer-events-auto"
        >
          {question}
          {phone && question ? null : phone ? (
            <PhoneLakeSheet label={open ? 'Lake cams' : 'Mascoma Lake'} onClose={close}>
              {pane || lake}
            </PhoneLakeSheet>
          ) : (
            <MapFloatContext.Provider value={float}>{pane}</MapFloatContext.Provider>
          )}
        </div>
      </div>
    </StoryRouter>
  );
}

const lakeStory = (
  cams: readonly LakeCamView[],
  at = '',
  over: Pick<LakeProps, 'day' | 'now'> = {},
): Pick<Story, 'render'> => ({
  render: (_, { globals }) => (
    <Lake cams={cams} at={at} mode={globals.mode === 'dark' ? 'dark' : 'light'} {...over} />
  ),
});

const SEVERAL = [...MANY, ...TOGETHER];

export const OnTheMap: Story = lakeStory(SEVERAL);
export const OneOpen: Story = lakeStory([STILL], 'act=cams');
export const ListOpen: Story = lakeStory(SEVERAL, 'act=cams');
export const LiveOpen: Story = lakeStory(SEVERAL, `act=cams&cam=${LIVE._id}`);
/** After dark, with the day to go back through: the button goes to the last picture from before sunset. */
const DAY_OF = lakeStory([DARK(), LIVE], 'act=cams&cam=cam1', { day: EARLIER, now: EVENING });
export const AfterDark: Story = DAY_OF;
export const BeforeSunset: Story = {
  ...DAY_OF,
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole('button', { name: 'See it before sunset' }));
    await expect(await page.findByText(/The lake may be different now/)).toBeVisible();
  },
};
/** Taken down while somebody had it open (board 6.4): the words, and the way to the rest. */
export const TakenDown: Story = lakeStory(MANY, 'act=cams&cam=gone');

/** What's asked about the open one: over the lake's sidebar with the camera beside it, or on a phone in its place. */
export const Asking: Story = lakeStory([STILL], 'act=cams&cam=cam1&ask=wrong');

/** Any one of them by its id, from the controls: a picture, a stream, a link, a road camera, one that's off. */
const EVERY = [
  ...MANY,
  camera({ ...LAST, _id: 'last' }),
  camera({ ...OLD, _id: 'old' }),
  // Staff marked it off, and nothing of ours looks for it to come back.
  camera({ ...OFF, _id: 'off-link', kind: 'link', checked: false }),
];
export const AnyOneOpen: StoryObj<{ cam: string }> = {
  args: { cam: 'cam1' },
  argTypes: { cam: { control: 'select', options: EVERY.map(({ _id }) => _id) } },
  render: ({ cam }, { globals }) => (
    <Lake
      key={cam}
      cams={EVERY}
      at={`act=cams&cam=${cam}`}
      mode={globals.mode === 'dark' ? 'dark' : 'light'}
    />
  ),
};

/** A mouse's press in the middle of a mark: the map goes by where it landed. */
const pressOn = (mark: HTMLElement) => {
  const { left, top, width, height } = mark.getBoundingClientRect();
  const coords = { clientX: left + width / 2, clientY: top + height / 2 };
  return userEvent.pointer([
    { target: mark, coords },
    { keys: '[MouseLeft]', target: mark, coords },
  ]);
};

/** A mark pressed opens its camera, and one that stands for four opens those four. */
export const MarksOpenTheViewer: Story = {
  ...lakeStory(SEVERAL),
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    await phoneScreen(1440, 900);
    const canvas = within(canvasElement);
    await pressOn(await canvas.findByRole('button', { name: /^4 lake cams/ }));
    const plate = await canvas.findByRole('region', { name: 'Lake cams' });
    await expect(within(plate).getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(within(plate).getByRole('button', { name: `See all ${SEVERAL.length}` }));
    await expect(within(plate).getAllByRole('listitem')).toHaveLength(SEVERAL.length);
    await pressOn(canvas.getByRole('button', { name: /^Lake cam.*Sunset Cam/ }));
    await expect(within(plate).getByRole('heading', { name: 'Sunset Cam' })).toBeVisible();
    await userEvent.click(within(plate).getByRole('button', { name: 'Close lake cams' }));
    await waitFor(() => expect(canvas.queryByRole('region', { name: 'Lake cams' })).toBeNull());
  },
};

/** In the sheet, the camera's head keeps clear of the sheet's own ×, and its picture is on the first screen. */
export const PhoneSheet: Story = {
  ...lakeStory(SEVERAL, `act=cams&cam=${STILL._id}`),
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    const drawer = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]')),
    );
    await settled(drawer);
    // Waited for: the sheet finds its own height once what it holds is drawn.
    await waitFor(() => {
      for (const name of ['Full screen', 'Next camera', 'Previous camera', 'Close Lake cams']) {
        const button = within(drawer).getByRole('button', { name });
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        expect(button.contains(hit), name).toBe(true);
      }
    });
    const picture = within(canvasElement.ownerDocument.body).getByRole('img', { name: /Shaker/ });
    await waitFor(() => expect(picture.getBoundingClientRect().top).toBeLessThan(600));
  },
};

/** On a phone the player starts where the sheet rests, big enough for YouTube's rules and all but clear of the edge. */
export const LiveOnAPhone: Story = {
  ...lakeStory(SEVERAL, `act=cams&cam=${LIVE._id}`),
  tags: ['!dev'],
  play: async () => {
    await phoneScreen(390, 844);
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    const player = await waitFor(() => must(document.querySelector('iframe')));
    await waitFor(() => {
      const box = player.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(200);
      expect(box.height).toBeGreaterThanOrEqual(200);
      const shown = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
      expect(shown / box.height).toBeGreaterThan(0.5);
    });
  },
};

/**
 * Every kind of camera full screen, at a phone's width, on its side, and a desktop's: nothing runs off, each
 * control is a finger's size on a phone, and the player is big enough and clear of ours, the menu open or not.
 */
export const FullScreenAtEverySize: Story = {
  ...lakeStory(SEVERAL, `act=cams&cam=${STILL._id}`),
  tags: ['!dev'],
  play: async () => {
    const page = within(document.body);
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    await phoneScreen(390, 844);
    await userEvent.click(await page.findByRole('button', { name: 'Full screen' }));
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [375, 548],
      [667, 375],
      [568, 320],
      [360, 340],
      [1440, 900],
    ] as const) {
      await phoneScreen(width, height);
      // Turned on its side, or a wider window: the same camera, still full screen.
      const large = await page.findByRole('dialog');
      await settled(large);
      const fits = async () => {
        for (const part of large.querySelectorAll('button, a, h2, p')) {
          const box = part.getBoundingClientRect();
          await expect(box.left, part.textContent ?? '').toBeGreaterThanOrEqual(0);
          await expect(box.right, part.textContent ?? '').toBeLessThanOrEqual(width);
          if (width < 768 && part.matches('button, a'))
            await expect(box.height).toBeGreaterThanOrEqual(43.5);
        }
      };
      for (const _ of SEVERAL) {
        await fits();
        const words = large.querySelector('[data-slot="dialog-title"]');
        if (words?.textContent === 'Sunset Cam') {
          const player = await waitFor(() => must(large.querySelector('iframe')));
          const clear = () => playerIsClear(player);
          await waitFor(clear);
          const count = within(large).getByRole('button', { name: /Choose a camera/ });
          await userEvent.click(count);
          await fits();
          // The list stops where the words start, and there's some of it to see.
          const list = within(large).getByRole('list').getBoundingClientRect();
          const words = must(large.querySelector('p')).getBoundingClientRect();
          await expect(list.bottom).toBeLessThanOrEqual(words.top + 0.5);
          await expect(list.height).toBeGreaterThanOrEqual(100);
          await expect(large.querySelector('iframe')).toBe(player);
          await waitFor(clear);
          await userEvent.click(count);
        }
        await userEvent.click(within(large).getByRole('button', { name: 'Next camera' }));
      }
    }
    // By the keys: on to the next, its menu closed before the full screen, and back where it was opened from.
    const large = page.getByRole('dialog');
    await userEvent.keyboard('{ArrowRight}');
    await expect(large).toHaveAccessibleName('Sunset Cam');
    await userEvent.click(within(large).getByRole('button', { name: /Choose a camera/ }));
    await userEvent.keyboard('{Escape}');
    await expect(within(large).queryByRole('list')).toBeNull();
    await expect(large).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull());
    await expect(page.getByRole('heading', { name: 'Sunset Cam' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Full screen' })).toHaveFocus();
  },
};

/**
 * The day's line on the card and in full screen, at a phone's width, the smallest phone's, on its side and
 * a desktop's: nothing runs off or over anything else, each control is a finger's size on a phone, and a
 * drag moves the day and never the phone's sheet or the camera.
 */
export const DayLineAtEverySize: Story = {
  ...DAY_OF,
  tags: ['!dev'],
  play: async () => {
    const page = within(document.body);
    const part = (name: string, root: ParentNode = document) =>
      must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
    const drag = (to: number, root: ParentNode) => {
      const track = part('cam-day-track', root);
      const { left, top, width, height } = track.getBoundingClientRect();
      const at = (share: number) => ({
        clientX: left + width * share,
        clientY: top + height / 2,
        pointerId: 7,
        bubbles: true,
        cancelable: true,
      });
      track.setPointerCapture = () => {};
      track.dispatchEvent(new PointerEvent('pointerdown', at(0.98)));
      track.dispatchEvent(new PointerEvent('pointermove', at((1 + to) / 2)));
      track.dispatchEvent(new PointerEvent('pointerup', at(to)));
    };
    const fits = async (root: HTMLElement, width: number) => {
      const day = part('cam-day', root);
      const light = within(day).getByText('Daylight').getBoundingClientRect();
      // The three words keep clear of each other.
      await expect(light.left).toBeGreaterThan(
        within(day).getByText('Yesterday').getBoundingClientRect().right,
      );
      await expect(light.right).toBeLessThan(
        within(day).getByText('Now').getBoundingClientRect().left,
      );
      for (const el of [...root.querySelectorAll('button, p'), part('cam-day-thumb', root)]) {
        const box = el.getBoundingClientRect();
        await expect(box.left, el.textContent ?? '').toBeGreaterThanOrEqual(0);
        await expect(box.right, el.textContent ?? '').toBeLessThanOrEqual(width);
        if (width < 768 && el.matches('button'))
          await expect(box.height, el.textContent ?? '').toBeGreaterThanOrEqual(43.5);
      }
      if (width < 768)
        await expect(part('cam-day-track', root).offsetHeight).toBeGreaterThanOrEqual(43.5);
    };
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [667, 375],
      [1440, 900],
    ] as const) {
      await phoneScreen(width, height);
      const card = await page.findByRole('region', { name: 'Lake cams' });
      await settled(card);
      await fits(card, width);
      const sheet = document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]');
      if (sheet !== null) {
        await settled(sheet);
        await waitFor(() => expect(sheet.getBoundingClientRect().top).toBeLessThan(height - 1));
        await settled(sheet);
      }
      const rests = sheet?.getBoundingClientRect().top;
      drag(0.4, card);
      await page.findByText(/The lake may be different now/);
      await expect(part('cam-age', card).dataset.age).toBe('earlier');
      await expect(sheet?.getBoundingClientRect().top).toBe(rests);
      await fits(card, width);
      await userEvent.click(within(card).getByRole('button', { name: 'Full screen' }));
      const large = await waitFor(() => part('cam-full-screen'));
      await settled(large);
      await expect(part('cam-age', large).dataset.age).toBe('earlier');
      await fits(large, width);
      await userEvent.click(within(large).getByRole('button', { name: 'Back to newest' }));
      await expect(part('cam-age', large).dataset.age).toBe('fresh');
      const slider = within(large).getByRole('slider');
      await expect(slider).toHaveFocus();
      // To the first stop, as its *Home* key does.
      fireEvent.change(slider, { target: { value: '0' } });
      await waitFor(() => expect(part('cam-age', large).dataset.age).toBe('earlier'));
      await expect(large).toHaveAccessibleName('Shaker Landing');
      await userEvent.click(within(large).getByRole('button', { name: 'Back to newest' }));
      await userEvent.click(within(large).getByRole('button', { name: 'Close full screen' }));
      // By its slot: on a phone the sheet under it is a dialog too.
      await waitFor(() =>
        expect(document.querySelector('[data-slot="cam-full-screen"]')).toBeNull(),
      );
    }
  },
};

/** On its side a phone's sheet is short: the player is no taller than it has to be, and starts once it's in view. */
export const LiveOnAPhoneOnItsSide: Story = {
  ...lakeStory(SEVERAL, `act=cams&cam=${LIVE._id}`),
  tags: ['!dev'],
  play: async () => {
    await phoneScreen(667, 375);
    useChromeStore.setState({ phoneDrawerSnap: 'full' });
    const player = await waitFor(() => must(document.querySelector('iframe')));
    await expect(player.getBoundingClientRect().height).toBeCloseTo(200, 0);
  },
};

const theForm = () =>
  waitFor(async () => {
    const form = must(
      document.querySelector<HTMLElement>(
        '[data-slot="inset-card"], [data-slot="phone-lake-drawer"]:has([data-slot="phone-card"])',
      ),
    );
    await settled(form);
    return form;
  });
const onTop = (el: HTMLElement) => {
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  expect(el.contains(hit), el.textContent ?? '').toBe(true);
};
const ALL = { ...lakeStory([STILL], 'act=cams&cam=cam1'), tags: ['!dev'] } satisfies Story;

/** Camera, form and large picture at once on a desktop: each is pressed where it's seen, and each Esc closes one. */
export const FormBesideTheCamera: Story = {
  ...ALL,
  play: async ({ canvasElement }) => {
    await phoneScreen(1440, 900);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole('button', { name: 'Something’s wrong' }));
    await userEvent.click(await page.findByRole('button', { name: 'It’s my camera' }));
    const form = await theForm();
    const send = within(form).getByRole('button', { name: 'Ask us to take it down' });
    await waitFor(() => onTop(send));
    // The camera stays whole beside it.
    onTop(page.getByRole('button', { name: 'Full screen' }));
    await userEvent.click(page.getByRole('button', { name: 'Full screen' }));
    const large = await page.findByRole('dialog', { name: 'Shaker Landing' });
    await settled(large);
    await waitFor(() => onTop(within(large).getByRole('img')));
    // Wherever the focus is, even on nothing.
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('dialog', { name: 'Shaker Landing' })).toBeNull());
    await expect(form).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(form.isConnected).toBe(false));
    // Where it was: on the plate, on the last thing pressed there.
    await expect(page.getByRole('button', { name: 'Full screen' })).toHaveFocus();
  },
};

/** In a short window the plate is narrow: the site's address is cut short, and never runs over the camera's name. */
export const NarrowPlate: Story = {
  ...lakeStory([STILL], 'act=cams&cam=cam1'),
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    await phoneScreen(844, 390);
    const page = within(canvasElement.ownerDocument.body);
    const words = await page.findByText('shakerlanding.example');
    const link = words.closest('a') as HTMLElement;
    const name = page.getByRole('heading', { name: 'Shaker Landing' });
    await waitFor(() => {
      const [text, box] = [words.getBoundingClientRect(), link.getBoundingClientRect()];
      expect(text.left).toBeGreaterThanOrEqual(box.left);
      expect(text.right).toBeLessThanOrEqual(box.right);
      expect(box.left).toBeGreaterThanOrEqual(name.getBoundingClientRect().right);
    });
  },
};

/** On a phone the form is the sheet, whole and reachable, and the camera comes back with the focus on what was pressed. */
export const FormOnAPhone: Story = {
  ...ALL,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    const page = within(canvasElement.ownerDocument.body);
    const ask = await page.findByRole('button', { name: 'Something’s wrong' });
    ask.scrollIntoView({ block: 'nearest' });
    await userEvent.click(ask);
    await userEvent.click(await page.findByRole('button', { name: 'It’s my camera' }));
    const form = await theForm();
    await expect(page.queryByRole('region', { name: 'Lake cams' })).toBeNull();
    await waitFor(() =>
      onTop(within(form).getByRole('button', { name: 'Ask us to take it down' })),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(page.getByRole('button', { name: 'Something’s wrong' })).toHaveFocus(),
    );
  },
};
