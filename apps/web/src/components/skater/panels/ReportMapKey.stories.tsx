import { NO_KNOWN_HAZARDS_SHORT } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, within } from 'storybook/test';
import { cn } from '@/lib/utils';
import { OSM_ATTRIBUTION } from '@/lib/waterMap';
import type { Mode } from '../../../../.storybook/theme';
import { MAP_FOOT_ROOM } from '../../kit/map-key';
import { must } from '../../kit/storyKit';
import { MapDockControls } from '../map/MapDockControls';
import { panelMapSpec } from '../map/mapSpec';
import { MapStill, type StillView } from '../map/mapStill';
import { MapCredits } from '../map/mapStillCredits';
import { MASCOMA_RINGS, NEARBY_RINGS } from '../map/mapStoryData';
import {
  MASCOMA_CONTOURS,
  MASCOMA_RIDGE,
  MASCOMA_TRACK,
  type StoryHazard,
} from '../map/mapStoryDepth';
import { pairQuads, SkaterPair } from '../storySupport';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { whereSomeoneWentThrough, wordsOver } from './pictureFixtures';
import { NOT_ON_THE_MAP } from './pictureModel';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { trackKeyTitle } from './reportMap';
import { StoryRouter } from './storyRouter';

/**
 * The report page (board 6b): the report's card beside the region map, which draws the report's
 * track and keys it at the top of the depth's card, bottom left: the author's track, and the watch
 * that recorded it. The map is a still of the dev outlines; the report's card and the map's controls
 * are the real components, at a laptop's width and at the narrowest that shows the two side by side.
 */
const meta = {
  title: 'Skater/Panels/Report map key',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LAKE: StillView = { bounds: [-72.19, 43.603, -72.115, 43.652], width: 968, height: 704 };
/** The map beside the report on a 768 px screen, the narrowest that shows the two side by side. */
const NARROW: StillView = { ...LAKE, width: 296 };

const dockProps = {
  onZoomIn: fn(),
  onZoomOut: fn(),
  onLocate: fn(),
  onOpenImagery: fn(),
  onReturnToRegion: fn(),
  lakeName: 'Mascoma Lake',
  contourCredit: null,
};

function ReportPage({
  mode,
  credit,
  narrow = false,
  depth = true,
  data = REPORT_PAT,
  onMap = [MASCOMA_RIDGE],
}: {
  mode: Mode;
  credit?: string;
  narrow?: boolean;
  depth?: boolean;
  data?: ReportPanelData;
  /** The hazards the lake's map has. What the key says of them is the page's own rule for the two. */
  onMap?: readonly StoryHazard[];
}) {
  // The spec the report declares, so the still shows the controls and the key the page would.
  const spec = panelMapSpec('mascoma', {
    track: { key: 'story', data: { type: 'FeatureCollection', features: [] } },
    trackKey: {
      title: trackKeyTitle({ own: false, displayName: 'Pat Lacasse' }),
      ...(credit !== undefined ? { credit } : {}),
    },
    hazardWords: wordsOver(data, onMap.length),
  });
  return (
    <div
      className="grid h-[44rem] grid-cols-[var(--size-sidebar)_minmax(0,1fr)]"
      style={{ width: narrow ? 768 : 1440 }}
    >
      <div className="min-h-0 overflow-hidden">
        <StoryRouter>
          <PanelColumn>
            <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Report">
              <ReportPanelView data={{ ...data, ...(credit !== undefined ? { credit } : {}) }} />
            </InsetCard>
          </PanelColumn>
        </StoryRouter>
      </div>
      <div
        data-slot="story-map"
        // The room the app's frame gives the map's foot controls.
        className={cn('relative min-h-0 min-w-0 overflow-hidden', MAP_FOOT_ROOM)}
      >
        <MapStill
          mode={mode}
          view={narrow ? NARROW : LAKE}
          water={[
            {
              rings: MASCOMA_RINGS,
              selected: true,
              ...(depth ? { contours: MASCOMA_CONTOURS } : {}),
            },
            { rings: NEARBY_RINGS['Crystal Lake'] ?? [] },
          ]}
          overlays={{ track: MASCOMA_TRACK, hazards: onMap }}
        >
          {() => (
            <>
              <MapCredits credits={[OSM_ATTRIBUTION]} open={false} />
              <MapDockControls
                {...dockProps}
                controls={spec.dock}
                trackKey={spec.trackKey}
                hazardWords={spec.hazardWords}
                depthShown={depth}
              />
            </>
          )}
        </MapStill>
      </div>
    </div>
  );
}

const one = (root: HTMLElement, selector: string) =>
  must(root.querySelector<HTMLElement>(selector));

/** The key's card is at the map's bottom left, whole, and clear of every control around it. */
async function expectClear(map: HTMLElement) {
  const card = one(map, '[data-slot="map-legend"]').getBoundingClientRect();
  const pane = map.getBoundingClientRect();
  const imagery = within(map)
    .getByRole('button', { name: 'Latest imagery' })
    .getBoundingClientRect();
  const credits = one(map, '.maplibregl-ctrl-attrib').getBoundingClientRect();
  const dock = one(map, '[data-slot="map-dock"]').getBoundingClientRect();
  // The still is as wide as the column it stands in, so nothing measured here is cut off.
  await expect(one(map, '[data-slot="map-pane"]').getBoundingClientRect().width).toBe(pane.width);
  await expect(card.left - pane.left).toBeCloseTo(16, 0);
  await expect(card.left).toBeCloseTo(imagery.left, 0);
  await expect(card.bottom).toBeLessThanOrEqual(imagery.top - 8);
  await expect(card.right).toBeLessThanOrEqual(pane.right - 16);
  await expect(card.bottom).toBeLessThan(credits.top);
  await expect(imagery.right).toBeLessThan(credits.left - 8);
  await expect(card.top).toBeGreaterThan(dock.bottom);
}

/** A report from a watch's skate: *Pat's track*, *Recorded on Garmin fēnix 8*, over the depth. */
export const FromAWatch: Story = {
  render: () => (
    <SkaterPair columns="one">
      {(mode) => <ReportPage mode={mode} credit="Garmin fēnix 8" />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = one(quad, '[data-slot="story-map"]');
      const card = one(map, '[data-slot="map-legend"]');
      const key = one(card, '[data-slot="track-key"]');
      const depth = one(card, '[data-slot="depth-legend"]');
      const title = within(key).getByText('Pat’s track');
      await expect(title).toBeVisible();
      // The depth heading's own style, a line of the track's color before it.
      const heading = getComputedStyle(within(depth).getByText('Depth'));
      const style = getComputedStyle(title);
      for (const prop of [
        'fontSize',
        'fontWeight',
        'color',
        'letterSpacing',
        'textTransform',
      ] as const) {
        await expect(style[prop]).toBe(heading[prop]);
      }
      const credit = one(key, '[data-slot="device-credit"]');
      await expect(credit).toHaveTextContent('Recorded on Garmin fēnix 8');
      await expect(getComputedStyle(credit).textTransform).toBe('none');
      // One color across the line, the device a weight up; on one line, nothing cut short.
      const device = getComputedStyle(within(credit).getByText('Garmin fēnix 8'));
      await expect(device.color).toBe(getComputedStyle(credit).color);
      await expect(device.fontWeight).toBe('500');
      await expect(credit.scrollWidth).toBeLessThanOrEqual(credit.clientWidth + 1);
      await expect(credit.getBoundingClientRect().height).toBeLessThan(24);
      // One card, ruled across its full width between the two.
      const inner = card.clientWidth;
      await expect(key.getBoundingClientRect().width).toBeCloseTo(inner, 0);
      await expect(getComputedStyle(key).borderBottomColor).toBe(
        getComputedStyle(card).borderTopColor,
      );
      await expect(getComputedStyle(depth).borderTopWidth).toBe('0px');
      await expect(key.getBoundingClientRect().bottom).toBeCloseTo(
        depth.getBoundingClientRect().top,
        0,
      );
      await expectClear(map);
    }
  },
};

/** A long device name on the narrowest map beside a report: it wraps, inside the card. */
export const NarrowMap: Story = {
  render: () => (
    <SkaterPair columns="one">
      {(mode) => (
        <ReportPage mode={mode} narrow credit="Garmin Forerunner 965 Solar Titanium Edition" />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = one(quad, '[data-slot="story-map"]');
      const credit = one(map, '[data-slot="device-credit"]');
      await expect(credit).toHaveTextContent(
        'Recorded on Garmin Forerunner 965 Solar Titanium Edition',
      );
      await expect(credit.scrollWidth).toBeLessThanOrEqual(credit.clientWidth + 1);
      await expectClear(map);
    }
  },
};

/** A lake with no survey: the key is a card of its own in the same place. */
export const NoDepth: Story = {
  render: () => (
    <SkaterPair columns="one">
      {(mode) => <ReportPage mode={mode} credit="Garmin fēnix 8" depth={false} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = one(quad, '[data-slot="story-map"]');
      await expect(map.querySelector('[data-slot="depth-legend"]')).toBeNull();
      const key = one(map, '[data-slot="track-key"]');
      await expect(within(key).getByText('Garmin fēnix 8')).toBeVisible();
      await expect(getComputedStyle(key).borderBottomWidth).toBe('0px');
      await expectClear(map);
    }
  },
};

/** What the key says with no hazard on the lake's map, as the small map over Latest does. */
const withNoneOnIt = (data: ReportPanelData, said: string): Story => ({
  render: () => (
    <SkaterPair columns="one">
      {(mode) => <ReportPage mode={mode} narrow credit="Garmin fēnix 8" data={data} onMap={[]} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = one(quad, '[data-slot="story-map"]');
      const words = one(map, '[data-slot="map-hazard-words"]');
      await expect(words).toHaveTextContent(said);
      await expect(words).toBeVisible();
      await expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth + 1);
      await expectClear(map);
    }
  },
});

/** None known, and none in the report: what that doesn't mean. */
export const NoKnownHazards: Story = withNoneOnIt(
  { ...REPORT_PAT, hazards: [] },
  NO_KNOWN_HAZARDS_SHORT,
);

/** The report lists a ridge that the map doesn't have: it says so, and never that none is known. */
export const OnlyInTheReport: Story = withNoneOnIt(REPORT_PAT, NOT_ON_THE_MAP);

/** Someone went through there lately: the card says so at its head, and the key never says that none is known. */
export const SomeoneWentThrough: Story = {
  render: () => (
    <SkaterPair columns="one">
      {(mode) => (
        <ReportPage
          mode={mode}
          credit="Garmin fēnix 8"
          data={whereSomeoneWentThrough(REPORT_PAT)}
          onMap={[]}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = one(quad, '[data-slot="story-map"]');
      await expect(one(map, '[data-slot="track-key"]')).toBeVisible();
      await expect(map.querySelector('[data-slot="map-hazard-words"]')).toBeNull();
      await expect(within(quad).getByText(/^Someone went through the ice/)).toBeVisible();
      await expect(quad).not.toHaveTextContent(/No known hazards/);
      await expectClear(map);
    }
  },
};

/** A track from a phone or a GPX file: the key names the track alone. */
export const NoDevice: Story = {
  render: () => <SkaterPair columns="one">{(mode) => <ReportPage mode={mode} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const key = one(quad, '[data-slot="track-key"]');
      await expect(key).toHaveTextContent(/^Pat’s track$/);
      await expect(key.querySelector('[data-slot="device-credit"]')).toBeNull();
      await expectClear(one(quad, '[data-slot="story-map"]'));
    }
  },
};
