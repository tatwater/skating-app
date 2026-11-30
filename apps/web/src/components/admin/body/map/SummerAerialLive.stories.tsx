import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import 'maplibre-gl/dist/maplibre-gl.css';

import { GROTON_MAP } from '../../corpus/handlers/CorpusInspectorStory';
import { HEAD_MAP_MAX_ZOOM } from '../../corpus/map/CorpusHeadMap';
import { headMapScene } from '../../corpus/map/headMapScene';
import { InboxMap } from '../../inbox/map/InboxMap';
import { BodyBoard } from '../frame/bodyBoard';
import { MASCOMA_BOUNDS, MASCOMA_SCENE } from '../frame/bodyFixtures';
import { AERIAL_KEY } from './aerialSwitch';
import { BodyMap } from './BodyMap';
import type { BodyMapMode } from './bodyMapPalette';

/**
 * **The summer aerial on the live map — needs the network and the archive**, so it is a picture to
 * look at, never a test (`!test`): the stories that run as tests draw the still, whose stand-in
 * takes the photograph's place. Here the real MapLibre canvas reads our own NAIP archive
 * (`VITE_NAIP_PMTILES_URL`, through the page's shared `pmtiles` protocol) and its date index,
 * unmasked, in full color and lightly dimmed, under the dark map's inks in either theme (`mapInks`),
 * with the shore and the marks over it and the credit dating the cells under the view (under the
 * rack's switch; in an embed's dock).
 *
 * Two things these need that a checkout may not have: **the variable set** — without it there is no
 * *Summer aerial* row and no layer, by design — and **the imagery bucket's CORS answering
 * Storybook's origin** (`http://localhost:6006`), which today it doesn't (only the production alias
 * and `http://localhost:3000`): until the founder adds it, the credit honestly says *Didn’t load*
 * here. Mascoma and Groton lie outside the pilot archive (they read *None in view* against it). The
 * basemap's own tiles answer only a local dev address, so under the photograph the land is the
 * map's ground. `ConsoleOff` and `ConsoleOffLight` are the same view without it, to set beside; the
 * `CompactScale` stories draw the scale's other form (`AERIAL_SCALE`), to choose between.
 */
const meta = {
  title: 'Admin/Body/Summer aerial (live)',
  tags: ['!test'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The viewer's stored switch, set before the map mounts (the Body console reads it once). */
const withAerial =
  (on: boolean): Decorator =>
  (Story) => {
    try {
      if (on) window.localStorage.setItem(AERIAL_KEY, 'on');
      else window.localStorage.removeItem(AERIAL_KEY);
    } catch {
      // A blocked store draws the switch off.
    }
    return <Story />;
  };

const modeOf = (globals: Record<string, unknown>): BodyMapMode =>
  globals.mode === 'light' ? 'light' : 'dark';

function ConsoleLive({
  mode,
  className,
  aerialScale,
}: {
  mode: BodyMapMode;
  className?: string;
  aerialScale?: 'halo' | 'plate';
}) {
  return (
    <BodyBoard
      {...(className !== undefined && { className })}
      map={
        <BodyMap
          bbox={MASCOMA_BOUNDS}
          scene={MASCOMA_SCENE}
          resetKey="shape"
          mode={mode}
          {...(aerialScale !== undefined && { aerialScale })}
        />
      }
    />
  );
}

/** The Body console, Shape, with the summer aerial on. */
export const ConsoleOn: Story = {
  decorators: [withAerial(true)],
  render: (_, { globals }) => <ConsoleLive mode={modeOf(globals)} />,
};

/** The same, light. */
export const ConsoleOnLight: Story = {
  ...ConsoleOn,
  globals: { surface: 'admin', mode: 'light' },
};

/** The Body console, Shape, with it off: the switch at the rack's foot, the map as it was. */
export const ConsoleOff: Story = {
  decorators: [withAerial(false)],
  render: (_, { globals }) => <ConsoleLive mode={modeOf(globals)} />,
};

/** The same, light. */
export const ConsoleOffLight: Story = {
  ...ConsoleOff,
  globals: { surface: 'admin', mode: 'light' },
};

/**
 * The narrowest the console keeps its columns (an 1,100 px page, a map about 316 px wide), the
 * summer aerial on: the date under the rack's switch, the scale and the zoom pair in the corner.
 */
export const ConsoleOnNarrowest: Story = {
  decorators: [withAerial(true)],
  render: (_, { globals }) => (
    <ConsoleLive mode={modeOf(globals)} className="h-[56.25rem] w-[68.75rem]" />
  ),
};

/** The same, light. */
export const ConsoleOnNarrowestLight: Story = {
  ...ConsoleOnNarrowest,
  globals: { surface: 'admin', mode: 'light' },
};

/** The scale's other form over the photograph, to set beside the haloed one: a compact plate. */
export const ConsoleOnCompactScale: Story = {
  decorators: [withAerial(true)],
  render: (_, { globals }) => <ConsoleLive mode={modeOf(globals)} aerialScale="plate" />,
};

/** The same, light. */
export const ConsoleOnCompactScaleLight: Story = {
  ...ConsoleOnCompactScale,
  globals: { surface: 'admin', mode: 'light' },
};

function HeadMapLive({ mode, aerialScale }: { mode: BodyMapMode; aerialScale?: 'halo' | 'plate' }) {
  return (
    <div style={{ width: 720 }}>
      <InboxMap
        view={headMapScene(GROTON_MAP as Parameters<typeof headMapScene>[0])}
        mode={mode}
        height={250}
        aerial
        maxZoom={HEAD_MAP_MAX_ZOOM}
        {...(aerialScale !== undefined && { aerialScale })}
      />
    </div>
  );
}

/**
 * The Class conflicts head map (board 4.3's band) over the live aerial, at the page's width. It has
 * no rack, so its date stays in the dock — one haloed line before the scale.
 */
export const HeadMap: Story = {
  render: (_, { globals }) => <HeadMapLive mode={modeOf(globals)} />,
};

/** The same, light. */
export const HeadMapLight: Story = {
  ...HeadMap,
  globals: { surface: 'admin', mode: 'light' },
};

/** The head map with the scale's other form, a compact plate. */
export const HeadMapCompactScale: Story = {
  render: (_, { globals }) => <HeadMapLive mode={modeOf(globals)} aerialScale="plate" />,
};

/** The same, light. */
export const HeadMapCompactScaleLight: Story = {
  ...HeadMapCompactScale,
  globals: { surface: 'admin', mode: 'light' },
};
