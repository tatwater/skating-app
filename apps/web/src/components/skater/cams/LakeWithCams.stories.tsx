import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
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
import { CamAsk } from './CamAsk';
import { CamsPane } from './CamsPane';
import { camera, changed, HOUR, LAST, LIVE, MANY, OFF, OLD, OUTLINE, STILL } from './camFixtures';
import { CAMS_CLOSED, camsEdit } from './camsNav';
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

function Lake({ cams, at = '', mode }: { cams: readonly LakeCamView[]; at?: string; mode: Mode }) {
  const phone = useIsPhone();
  const [search, setSearch] = useState(at);
  const [float, setFloat] = useState<HTMLElement | null>(null);
  const params = new URLSearchParams(search);
  const open = params.get('act') === 'cams';
  const opened = openCams({ cams: agedCams(cams, BOARD_NOON), now: BOARD_NOON }, open, {
    cam: params.get('cam') ?? undefined,
    spot: params.get('spot') ?? undefined,
  });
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
    <CamsPane open={opened} lakeName="Mascoma Lake" polygon={OUTLINE} nav={nav} onClose={close} />
  );
  const asked = params.get('ask');
  const question = opened.cam && (asked === 'wrong' || asked === 'mine') && (
    <CamAsk
      kind={asked}
      cam={opened.cam}
      lakeName="Mascoma Lake"
      onClose={() => go(nav.with({ ask: null }))}
    />
  );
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
        {!phone && (
          <div className="relative z-1 w-(--size-sidebar) shrink-0 border-r border-solid border-line">
            {lake}
            {question}
          </div>
        )}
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
        {phone && question ? (
          question
        ) : phone ? (
          <PhoneLakeSheet label={open ? 'Lake cams' : 'Mascoma Lake'} onClose={close}>
            {pane || lake}
          </PhoneLakeSheet>
        ) : (
          <MapFloatContext.Provider value={float}>{pane}</MapFloatContext.Provider>
        )}
      </div>
    </StoryRouter>
  );
}

const lakeStory = (cams: readonly LakeCamView[], at = ''): Pick<Story, 'render'> => ({
  render: (_, { globals }) => (
    <Lake cams={cams} at={at} mode={globals.mode === 'dark' ? 'dark' : 'light'} />
  ),
});

const SEVERAL = [...MANY, ...TOGETHER];

export const OnTheMap: Story = lakeStory(SEVERAL);
export const OneOpen: Story = lakeStory([STILL], 'act=cams');
export const ListOpen: Story = lakeStory(SEVERAL, 'act=cams');
export const LiveOpen: Story = lakeStory(SEVERAL, `act=cams&cam=${LIVE._id}`);
/** Taken down while somebody had it open (board 6.4): the words, and the way to the rest. */
export const TakenDown: Story = lakeStory(MANY, 'act=cams&cam=gone');

/** What's asked about the open one: over the lake's sidebar with the camera beside it, or on a phone in its place. */
export const Asking: Story = lakeStory([STILL], 'act=cams&cam=cam1&ask=wrong');

/** Any one of them by its id, from the controls: a picture, a stream, a link, a road camera, one that's off. */
const EVERY = [...MANY, camera({ ...LAST, _id: 'last' }), camera({ ...OLD, _id: 'old' })];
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
    await expect(picture.getBoundingClientRect().top).toBeLessThan(600);
  },
};
