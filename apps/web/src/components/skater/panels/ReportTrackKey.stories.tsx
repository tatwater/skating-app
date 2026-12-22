import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, within } from 'storybook/test';
import type { Mode } from '../../../../.storybook/theme';
import { must } from '../../kit/storyKit';
import { MapFloatContext } from '../map/MapFloat';
import { MapStill, type StillView } from '../map/mapStill';
import { MASCOMA_RINGS, NEARBY_RINGS } from '../map/mapStoryData';
import { MASCOMA_CONTOURS, MASCOMA_TRACK } from '../map/mapStoryDepth';
import { pairQuads, SkaterPair } from '../storySupport';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { ReportPanelView } from './ReportPanelView';
import { ReportTrackKey } from './ReportTrackKey';
import { StoryRouter } from './storyRouter';

/**
 * The report page (board 6b): the report's card beside the region map, which draws the report's
 * track and keys it at its top left — the author's track, and the watch that recorded it. The map
 * is a still of the dev outlines; the card, the key and the float slot it lands in are the real
 * components, at a laptop's width.
 */
const meta = {
  title: 'Skater/Panels/Report map key',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LAKE: StillView = { bounds: [-72.19, 43.603, -72.115, 43.652], width: 1000, height: 640 };

function ReportPage({ mode, credit }: { mode: Mode; credit?: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <div className="grid h-[44rem] w-[90rem] max-w-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
      <div className="min-h-0 overflow-hidden">
        <StoryRouter>
          <PanelColumn>
            <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Report">
              <ReportPanelView
                data={{ ...REPORT_PAT, ...(credit !== undefined ? { credit } : {}) }}
              />
            </InsetCard>
          </PanelColumn>
        </StoryRouter>
      </div>
      <div data-slot="story-map" className="relative min-h-0 min-w-0 overflow-hidden">
        <MapStill
          mode={mode}
          view={LAKE}
          water={[
            { rings: MASCOMA_RINGS, selected: true, contours: MASCOMA_CONTOURS },
            { rings: NEARBY_RINGS['Crystal Lake'] ?? [] },
          ]}
          overlays={{ track: MASCOMA_TRACK }}
        >
          {() => null}
        </MapStill>
        <div
          ref={setSlot}
          className="pointer-events-none absolute inset-0 z-(--z-plate) overflow-hidden"
        />
        <MapFloatContext.Provider value={slot}>
          <ReportTrackKey
            hasTrack
            author={{ own: false, displayName: 'Pat Lacasse' }}
            credit={credit}
          />
        </MapFloatContext.Provider>
      </div>
    </div>
  );
}

/** A report from a watch's skate: *Pat's track*, *Recorded on Garmin fēnix 8* beneath it. */
export const FromAWatch: Story = {
  render: () => (
    <SkaterPair columns="one">
      {(mode) => <ReportPage mode={mode} credit="Garmin fēnix 8" />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const map = must(quad.querySelector<HTMLElement>('[data-slot="story-map"]'));
      const key = must(map.querySelector<HTMLElement>('[data-slot="track-key"]'));
      await expect(within(key).getByText('Pat’s track')).toBeVisible();
      const credit = must(key.querySelector<HTMLElement>('[data-slot="device-credit"]'));
      await expect(credit).toBeVisible();
      await expect(credit).toHaveTextContent('Recorded on Garmin fēnix 8');
      await expect(getComputedStyle(credit).textTransform).toBe('none');
      // Whole, at the page's width: nothing cut short, and inside the map, at its top left.
      await expect(credit.scrollWidth).toBeLessThanOrEqual(credit.clientWidth + 1);
      const box = key.getBoundingClientRect();
      const pane = map.getBoundingClientRect();
      await expect(box.right).toBeLessThanOrEqual(pane.right);
      await expect(box.left - pane.left).toBeLessThan(40);
      await expect(box.top - pane.top).toBeLessThan(40);
    }
  },
};

/** A track from a phone or a GPX file: the key names the track alone. */
export const NoDevice: Story = {
  render: () => <SkaterPair columns="one">{(mode) => <ReportPage mode={mode} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const key = must(quad.querySelector<HTMLElement>('[data-slot="track-key"]'));
      await expect(key).toHaveTextContent(/^Pat’s track$/);
      await expect(key.querySelector('[data-slot="device-credit"]')).toBeNull();
    }
  },
};
