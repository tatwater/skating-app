import { trackMarks, tracksCreditLine } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { type BandFeatureProperties, lakeBands } from '@/lib/depthBands';
import { OSM_ATTRIBUTION } from '@/lib/waterMap';
import { DEFAULT_MAP_LAYERS, useSkaterMapStore } from '@/stores/skaterMapStore';
import { SkaterPair } from '../storySupport';
import bandsStub from './fixtures/depthBands.stub.json';
import { LakeLabel } from './LakeLabel';
import { MapDockControls } from './MapDockControls';
import { MapMarksLayer } from './MapMarksLayer';
import type { HazardMarkModel, LakeLabelModel } from './mapDerive';
import { mapPalette } from './mapPalette';
import { DOCK_CONTROLS, type DockControls } from './mapSpec';
import { MapStill, STILL_PAIR, type StillView, stillBands } from './mapStill';
import { MapCredits } from './mapStillCredits';
import {
  MASCOMA_INTERIOR,
  MASCOMA_PUT_INS,
  MASCOMA_RINGS,
  NEARBY_RINGS,
  type Ring,
} from './mapStoryData';
import {
  MASCOMA_APPROACH,
  MASCOMA_BAYS,
  MASCOMA_CONTOURS,
  MASCOMA_DIVIDER,
  MASCOMA_HAZARDS,
  MASCOMA_LANDMARKS,
  MASCOMA_TRACK,
} from './mapStoryDepth';

/**
 * The region map's compositions (boards 1.1, 1.2, 3.16, 3.25), on the skater surface in both modes.
 * The water is a still drawn from the dev outlines; the labels, marks, legend and dock are the real
 * components, laid out by the same code the canvas runs. Real data: Mascoma 1,143 ac, Crystal Lake,
 * Smith Pond, George Pond (inactive on dev); the reports, bounties and the hazard are invented.
 */
const meta = {
  title: 'Skater/Map',
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The persistent region map: lake labels (a dot on the interior point, a fixed 45° leader, slug over name, mirrored near the right edge), put-ins and hazard marks with ground halos, the depth legend and the dock. MapLibre itself needs WebGL, so the water here is a still from the dev outlines.',
      },
    },
  },
  beforeEach: () => {
    localStorage.clear();
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS }, awayFromRegion: false });
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const AREA: StillView = { bounds: [-72.195, 43.565, -72.07, 43.655], width: 1000, height: 640 };
const LAKE: StillView = { bounds: [-72.19, 43.603, -72.115, 43.652], width: 1000, height: 640 };

const ALL_WATER = [
  { rings: MASCOMA_RINGS },
  { rings: NEARBY_RINGS['Crystal Lake'] ?? [] },
  { rings: NEARBY_RINGS['Smith Pond'] ?? [] },
  { rings: NEARBY_RINGS['George Pond'] ?? [], inactive: true },
];

const centerOf = (ring: readonly (readonly [number, number])[]) => {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return {
    lng: (Math.min(...xs) + Math.max(...xs)) / 2,
    lat: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
};

const label = (
  over: Partial<LakeLabelModel> & Pick<LakeLabelModel, 'id' | 'name' | 'anchor'>,
): LakeLabelModel => ({
  slug: null,
  favorite: false,
  openBounties: 0,
  inactive: false,
  dim: false,
  priority: 1,
  ...over,
});

/** Board 1.1's labels: two favorites, two open bounties, an inactive pond. */
const AREA_LABELS: LakeLabelModel[] = [
  label({
    id: 'mascoma',
    name: 'Mascoma Lake',
    anchor: MASCOMA_INTERIOR,
    slug: '3 reports · today',
    favorite: true,
    priority: 5,
  }),
  label({
    id: 'crystal',
    name: 'Crystal Lake',
    anchor: centerOf(NEARBY_RINGS['Crystal Lake']?.[0] ?? []),
    slug: '1 report · Tuesday',
    openBounties: 3,
    priority: 4,
  }),
  label({
    id: 'smith',
    name: 'Smith Pond',
    anchor: centerOf(NEARBY_RINGS['Smith Pond']?.[0] ?? []),
    slug: 'No recent reports',
    favorite: true,
    openBounties: 1,
    priority: 3,
  }),
  label({
    id: 'george',
    name: 'George Pond',
    anchor: centerOf(NEARBY_RINGS['George Pond']?.[0] ?? []),
    slug: 'Inactive',
    inactive: true,
    priority: 0,
  }),
];

/** One mark per drawn footprint, as `hazardMarksFrom` makes them. */
const HAZARD_MARKS: HazardMarkModel[] = MASCOMA_HAZARDS.map((h) => ({
  id: h.id,
  hazardType: h.hazardType,
  lng: h.at.lng,
  lat: h.at.lat,
  tone: h.tone,
  provisional: h.provisional,
}));
/** The lead at the Narrows, by Shaker Bridge (board 1.2). */
const NARROWS = HAZARD_MARKS[0] as HazardMarkModel;
const PUT_INS = MASCOMA_PUT_INS.map((p, i) => ({ id: String(i), ...p }));

const dockFor = (on: readonly (typeof DOCK_CONTROLS)[number][]): DockControls =>
  Object.fromEntries(DOCK_CONTROLS.map((c) => [c, on.includes(c)])) as DockControls;

const dockProps = {
  onZoomIn: fn(),
  onZoomOut: fn(),
  onLocate: fn(),
  onReturnToRegion: fn(),
  lakeName: 'Mascoma Lake',
  contourCredit: 'NH GRANIT',
};

/** 1.1 — nothing chosen: the lakes in view, labeled. */
export const NothingChosen: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill mode={mode} view={AREA} water={ALL_WATER}>
          {(map) => (
            <>
              <MapMarksLayer
                map={map}
                labels={AREA_LABELS}
                putIns={[]}
                hazards={[]}
                onOpenHazard={fn()}
                onChooseHazard={fn()}
              />
              <MapDockControls
                {...dockProps}
                controls={dockFor(['zoom', 'layers', 'locate'])}
                depthShown={false}
                lakeName={null}
              />
            </>
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [dark] = canvasElement.querySelectorAll<HTMLElement>('section');
    const canvas = within(dark as HTMLElement);
    await waitFor(() => expect(canvas.getByText('Mascoma Lake')).toBeVisible());
    // Bounties are counted as bounties, in an outline badge — never points, never solid.
    const badge = canvas.getByRole('img', { name: '3 open bounties' });
    expect(getComputedStyle(badge).borderTopStyle).toBe('solid');
    expect(canvas.getByRole('img', { name: '1 open bounty' })).toBeVisible();
    // No two labels overlap.
    const boxes = [...(dark as HTMLElement).querySelectorAll('[data-slot="lake-label-lockup"]')]
      .filter((el) => getComputedStyle(el.parentElement as Element).visibility !== 'hidden')
      .map((el) => el.getBoundingClientRect());
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart =
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(apart).toBe(true);
      }
    }
    // The leader runs a fixed 16 px up and to the side from the dot.
    const mascoma = canvas
      .getByText('Mascoma Lake')
      .closest('[data-slot="lake-label"]') as HTMLElement;
    const lockup = mascoma.querySelector('[data-slot="lake-label-lockup"]') as HTMLElement;
    const anchor = mascoma.getBoundingClientRect();
    expect(lockup.getBoundingClientRect().bottom).toBeCloseTo(anchor.top - 16, 0);
    // The keyboard reaches the dock.
    await userEvent.tab();
    expect(canvas.getByRole('button', { name: 'Zoom in' })).toHaveFocus();
  },
};

/**
 * 1.2 — Mascoma chosen: its depth (the real isobaths over the shallowest band's fill), its
 * put-ins, the known hazard's footprint and mark, the legend and the imagery entry.
 */
export const LakeChosen: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill
          mode={mode}
          view={LAKE}
          water={[{ rings: MASCOMA_RINGS, selected: true, contours: MASCOMA_CONTOURS }]}
          overlays={{ hazards: [MASCOMA_HAZARDS[0] as (typeof MASCOMA_HAZARDS)[number]] }}
        >
          {(map) => (
            <>
              <MapMarksLayer
                map={map}
                labels={[]}
                putIns={PUT_INS}
                hazards={[NARROWS]}
                onOpenHazard={fn()}
                onChooseHazard={fn()}
              />
              <MapDockControls
                {...dockProps}
                controls={dockFor(['zoom', 'layers', 'imagery', 'legend'])}
                onOpenImagery={fn()}
                depthShown
              />
            </>
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    const hazard = await canvas.findByRole('button', { name: 'Hazard: Open water / lead' });
    // A mark is 16 px, on a 20 px halo in the map's ground.
    const squares = hazard.querySelectorAll('rect');
    expect(squares[1]?.getAttribute('width')).toBe('16');
    expect(squares[0]?.getAttribute('width')).toBe('20');
    expect(canvas.getAllByRole('img', { name: /^Put-in/ })).toHaveLength(6);
    expect(canvas.getByRole('img', { name: /Depth bands/ })).toBeVisible();
    // The legend and the imagery entry sit on the map's bottom edge.
    const pane = canvasElement.querySelector('[data-slot="map-pane"]') as HTMLElement;
    const imagery = canvas.getByRole('button', { name: 'Latest imagery' });
    expect(
      pane.getBoundingClientRect().bottom - imagery.getBoundingClientRect().bottom,
    ).toBeCloseTo(16, 0);
    // The hazard mark is a stop on the keyboard path.
    hazard.focus();
    expect(hazard).toHaveFocus();
  },
};

/** Some skates on Mascoma for the tracks layer: a busy corridor, a route a few share, one alone. */
const TRACKS_NOW = Date.UTC(2026, 0, 20, 18);
const HOUR = 60 * 60 * 1000;
const shifted = (ring: Ring, dLng: number, dLat: number): Ring =>
  ring.map(([lng, lat]) => [lng + dLng, lat + dLat] as const);
const skate = (ring: Ring, hoursAgo: number, dLng = 0, dLat = 0) => ({
  path: { type: 'LineString' as const, coordinates: shifted(ring, dLng, dLat).map((c) => [...c]) },
  startTime: TRACKS_NOW - hoursAgo * HOUR,
  opacity: 1,
  clipped: false,
});
const CROSSING: Ring = [
  [-72.1575, 43.6215],
  [-72.152, 43.6232],
  [-72.1465, 43.6252],
  [-72.141, 43.627],
  [-72.1365, 43.6292],
];
const RECENT_TRACKS = trackMarks(
  [
    // Skaters following one another out and back: the corridor.
    ...[0, 1, 3, 5, 8, 20].map((h, i) => skate(MASCOMA_TRACK, h, i * 0.00004, i * -0.00003)),
    // A route three took over the last few days.
    ...[30, 60, 90].map((h, i) => skate(CROSSING, h, 0, i * 0.00005)),
    // One skate, a week old, on its own.
    skate(shifted(CROSSING, 0.003, -0.006), 7 * 24),
  ],
  TRACKS_NOW,
  { water: { type: 'Polygon', coordinates: MASCOMA_RINGS.map((r) => r.map((c) => [...c])) } },
);

/** The community tracks (Tracks on), at the zoom a lake opens to and closer in. */
function TracksStill({ view }: { view: StillView }) {
  return (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill
          mode={mode}
          view={view}
          water={[{ rings: MASCOMA_RINGS, selected: true, contours: MASCOMA_CONTOURS }]}
          bands={MASCOMA_BANDS}
          overlays={{ trackMarks: RECENT_TRACKS }}
        >
          {(map) => (
            <MapMarksLayer
              map={map}
              labels={[]}
              putIns={PUT_INS}
              hazards={[]}
              onOpenHazard={fn()}
              onChooseHazard={fn()}
            />
          )}
        </MapStill>
      )}
    </SkaterPair>
  );
}

export const RecentTracks: Story = {
  render: () => (
    <TracksStill view={{ bounds: [-72.158, 43.612, -72.134, 43.634], width: 1000, height: 640 }} />
  ),
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector('[data-layer="track-marks"] path')).not.toBeNull();
  },
};

export const RecentTracksClose: Story = {
  render: () => (
    <TracksStill view={{ bounds: [-72.152, 43.618, -72.14, 43.628], width: 1000, height: 640 }} />
  ),
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelector('[data-layer="track-marks"] path')).not.toBeNull();
  },
};

/**
 * Over a satellite picture the hazard marks stay on at full strength; the one the mouse rests on fades
 * so the ice under it shows, and comes back on pointer-out (founder, 2026-11-07). The still has no
 * picture under it — the fade is the point.
 */
export const HazardPeekOverImagery: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill mode={mode} view={LAKE} water={[{ rings: MASCOMA_RINGS, selected: true }]}>
          {(map) => (
            <MapMarksLayer
              map={map}
              labels={[]}
              putIns={[]}
              hazards={[NARROWS]}
              onOpenHazard={fn()}
              onChooseHazard={fn()}
              imagery
            />
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    const hazard = await canvas.findByRole('button', { name: 'Hazard: Open water / lead' });
    expect(hazard).not.toHaveAttribute('data-peek');
    // Keyboard focus inspects the mark: no fade.
    hazard.focus();
    expect(hazard).not.toHaveAttribute('data-peek');
    await userEvent.hover(hazard);
    await waitFor(() => expect(hazard).toHaveAttribute('data-peek'));
    await userEvent.unhover(hazard);
    await waitFor(() => expect(hazard).not.toHaveAttribute('data-peek'));
  },
};

/**
 * The stub band archive's Mascoma (the shape `BANDS.md` promises: `bodyId`, `bandIndex`,
 * `minDepthFt`, `maxDepthFt`, `lane`): four nested bands inset from the real dev outline, on the real
 * lake's 10 ft contours — so no band 1, and the deepest open-ended. The insets are invented, so this
 * shows how filled bands read, not where Mascoma is deep.
 */
const BANDS_FC = bandsStub as GeoJSON.FeatureCollection;
const MASCOMA_BANDS = stillBands(BANDS_FC, 'stub-mascoma');
const MASCOMA_LEGEND = lakeBands(
  BANDS_FC.features.map((f) => f.properties as Partial<BandFeatureProperties>),
);

/**
 * 1.2 with filled depth bands (B03 §2): the band polygons in the seven-band fills on the shallow
 * ground, each edge in its band's line, the hazard over all of it, and the legend reading the lake's
 * real band depths. Drawn from the stub archive, so it renders without the pipeline's tiles.
 */
export const Bands: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill
          mode={mode}
          view={LAKE}
          water={[{ rings: MASCOMA_RINGS, selected: true, depthGround: true }]}
          bands={MASCOMA_BANDS}
        >
          {(map) => (
            <>
              <MapMarksLayer
                map={map}
                labels={[]}
                putIns={MASCOMA_PUT_INS.map((p, i) => ({ id: String(i), ...p }))}
                hazards={[NARROWS]}
                onOpenHazard={fn()}
                onChooseHazard={fn()}
              />
              <MapDockControls
                {...dockProps}
                controls={dockFor(['zoom', 'layers', 'imagery', 'legend'])}
                onOpenImagery={fn()}
                depthShown
                depthBands={MASCOMA_LEGEND}
              />
            </>
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const sections = [...canvasElement.querySelectorAll('section')];
    expect(sections).toHaveLength(2);
    for (const [i, section] of sections.entries()) {
      const palette = mapPalette(i === 0 ? 'dark' : 'white');
      const bands = [...section.querySelectorAll<SVGPathElement>('path[data-band]')];
      // Every stub band, shallow first so the deeper one draws over it, in its own token fill —
      // keyed on `bandIndex`, so the missing band 1 leaves no gap in the colors.
      expect(bands.map((b) => b.dataset.band)).toEqual(['0', '2', '3', '4']);
      for (const b of bands) {
        expect(b.getAttribute('fill')).toBe(palette.depth.fills[Number(b.dataset.band)]);
      }
      // The lake under them is the shallowest band — which is now what plain water is too, so a
      // band edge can never show a seam of a different blue against the water it sits on.
      const ground = section.querySelector('svg path:not([data-band])');
      expect(ground?.getAttribute('fill')).toBe(palette.depth.fills[0]);
      expect(palette.water.fill).toBe(palette.depth.fills[0]);
      // Opaque by construction: the ramp is a reading, so there is no opacity left to dilute it.
      expect(ground?.getAttribute('fill-opacity')).toBeNull();
      const canvas = within(section);
      expect(
        canvas.getByRole('img', { name: 'Depth bands: 0–10 ft, 10–20 ft, 20–30 ft, 30+ ft' }),
      ).toBeVisible();
      // The hazard still draws over the depth: the marks layer sits above the still's SVG.
      expect(
        await canvas.findByRole('button', { name: 'Hazard: Open water / lead' }),
      ).toBeVisible();
    }
  },
};

/**
 * Every layer the canvas draws, on one lake, so each color can be judged next to the others: a bay
 * framed (the rest of the lake under the scrim, the bay's edge lit), the bay names and the real
 * landmarks, the walk in from the lot, a skated track, a confirmed hazard and a provisional one
 * (dashed, softer, never gone), a neighbor under the pointer and an inactive pond. Not a board —
 * the review surface for the map's palette.
 */
export const EveryLayer: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill
          mode={mode}
          view={LAKE}
          water={[
            { rings: MASCOMA_RINGS, selected: true, contours: MASCOMA_CONTOURS },
            { rings: NEARBY_RINGS['Crystal Lake'] ?? [], hovered: true },
            { rings: NEARBY_RINGS['Smith Pond'] ?? [] },
            { rings: NEARBY_RINGS['George Pond'] ?? [], inactive: true },
          ]}
          bands={MASCOMA_BANDS}
          overlays={{
            hazards: MASCOMA_HAZARDS,
            bay: { chord: MASCOMA_DIVIDER, inside: [-72.17, 43.641], names: MASCOMA_BAYS },
            landmarks: MASCOMA_LANDMARKS,
            approach: MASCOMA_APPROACH,
            track: MASCOMA_TRACK,
          }}
        >
          {(map) => (
            <>
              <MapMarksLayer
                map={map}
                labels={[]}
                putIns={PUT_INS}
                hazards={HAZARD_MARKS}
                selectedHazardId="narrows"
                onOpenHazard={fn()}
                onChooseHazard={fn()}
              />
              <MapDockControls
                {...dockProps}
                controls={dockFor(['zoom', 'layers', 'legend'])}
                depthShown
              />
            </>
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    // Both hazards draw: the provisional one is dashed and softer, never hidden (D3, D54).
    expect(
      await canvas.findByRole('button', { name: /Thin ice, not yet confirmed/ }),
    ).toBeVisible();
    const chosen = canvas.getByRole('button', { name: 'Hazard: Open water / lead' });
    expect(chosen).toHaveAttribute('aria-current', 'true');
    expect(canvas.getAllByRole('img', { name: /^Put-in/ })).toHaveLength(6);
    // The marks are judged over the whole ramp, not just its shallow end: the bands draw under
    // them, so a hazard, a track and a put-in each have to hold against the deepest fill too.
    const section = canvasElement.querySelector('section') as HTMLElement;
    const bands = [...section.querySelectorAll<SVGPathElement>('path[data-band]')];
    expect(bands.map((b) => b.dataset.band)).toEqual(['0', '2', '3', '4']);
  },
};

/** 3.16 — the layers menu, opened on a press. */
export const MapLayers: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill mode={mode} view={LAKE} water={[{ rings: MASCOMA_RINGS, selected: true }]}>
          {() => (
            <MapDockControls {...dockProps} controls={dockFor(['zoom', 'layers'])} depthShown />
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    const trigger = canvas.getByRole('button', { name: 'Map layers' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const body = within(document.body);
    const tracks = await body.findByRole('switch', { name: /Tracks/ });
    expect(tracks).not.toBeChecked();
    // Hazards are locked on.
    const hazards = body.getByRole('switch', { name: /Hazards/ });
    expect(hazards).toBeChecked();
    await userEvent.click(hazards);
    expect(hazards).toBeChecked();
    await userEvent.click(tracks);
    expect(useSkaterMapStore.getState().layers.tracks).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('switch', { name: /Tracks/ })).toBeNull());
    expect(trigger).toHaveFocus();
  },
};

/** 3.25 — far out of the five states: the way back. */
export const ReturnToTheRegion: Story = {
  beforeEach: () => {
    useSkaterMapStore.setState({ awayFromRegion: true });
  },
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <MapStill mode={mode} view={AREA} water={[]}>
          {() => (
            <MapDockControls {...dockProps} controls={dockFor(['locate'])} depthShown={false} />
          )}
        </MapStill>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    const back = canvas.getByRole('button', { name: /Back to the Northeast/ });
    expect(back.closest('[role="status"]')).toHaveAttribute('aria-live', 'polite');
    await userEvent.click(back);
    expect(dockProps.onReturnToRegion).toHaveBeenCalled();
  },
};

/** The map as it opens on somebody in Enfield: zoom 11, the whole window. */
const openedOn = (width: number, height: number): StillView => {
  const across = (width * 360) / (512 * 2 ** 11);
  const { lng, lat } = MASCOMA_INTERIOR;
  // Shorter than it's wide, so the width sets the scale.
  return { bounds: [lng - across / 2, lat - 0.01, lng + across / 2, lat + 0.01], width, height };
};
const crystalAt = centerOf(NEARBY_RINGS['Crystal Lake']?.[0] ?? []);
/** Mascoma's own two, and one made up on Crystal's water: each where the lake's name would stand. */
const ON_TWO_LAKES: HazardMarkModel[] = [
  ...HAZARD_MARKS,
  { ...NARROWS, id: 'crystal-ridge', lng: crystalAt.lng + 0.0042, lat: crystalAt.lat + 0.0062 },
];

/**
 * Hazards' marks where the names would be (D714): a name goes to the other side of its dot, then
 * below, the leader as long as ever, and is never over a mark.
 */
const namesBesideHazards = (
  width: number,
  height: number,
  places: Record<string, string>,
): Story => ({
  globals: { surface: 'skater', mode: 'light' },
  render: () => (
    <MapStill mode="light" view={openedOn(width, height)} water={ALL_WATER}>
      {(map) => (
        <MapMarksLayer
          map={map}
          labels={AREA_LABELS}
          putIns={[]}
          hazards={ON_TWO_LAKES}
          onOpenHazard={fn()}
          onChooseHazard={fn()}
        />
      )}
    </MapStill>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const mascoma = await canvas.findByText('Mascoma Lake');
    const of = (name: string) =>
      canvas.getByText(name).closest('[data-slot="lake-label"]') as HTMLElement;
    const place = (name: string) => {
      const { mirrored, below } = of(name).dataset;
      return `${below === undefined ? 'above' : 'below'} ${mirrored === undefined ? 'right' : 'left'}`;
    };
    await waitFor(() => expect(mascoma).toBeVisible());
    for (const [name, where] of Object.entries(places)) expect(place(name), name).toBe(where);
    // The map's own marks, drawn: none under a name, and each leader on its dot.
    const marks = canvas.getAllByRole('button', { name: /^Hazard/ });
    for (const name of Object.keys(places)) {
      await expect(canvas.getByText(name)).toBeVisible();
      const words = (
        of(name).querySelector('[data-slot="lake-label-lockup"]') as HTMLElement
      ).getBoundingClientRect();
      for (const mark of marks) {
        const face = (mark.querySelector('svg') as SVGElement).getBoundingClientRect();
        const apart =
          words.right <= face.left ||
          face.right <= words.left ||
          words.bottom <= face.top ||
          face.bottom <= words.top;
        expect(apart, `${name} and ${mark.getAttribute('aria-label')}`).toBe(true);
      }
      const at = of(name).getBoundingClientRect();
      const dot = (of(name).querySelector('circle') as SVGElement).getBoundingClientRect();
      expect(dot.left + dot.width / 2).toBeCloseTo(at.left, 0);
      expect(dot.top + dot.height / 2).toBeCloseTo(at.top, 0);
      const line = (of(name).querySelector('line') as SVGElement).getBoundingClientRect();
      const [side, height] = [words.left > at.left, words.top > at.top];
      expect(side ? line.right : line.left).toBeCloseTo(at.left + (side ? 16 : -16), 0);
      expect(height ? line.bottom : line.top).toBeCloseTo(at.top + (height ? 16 : -16), 0);
    }
  },
});
export const NamesBesideHazards = namesBesideHazards(1440, 900, {
  'Mascoma Lake': 'below left',
  'Crystal Lake': 'below right',
  // Crystal's name is in the place Smith's had.
  'Smith Pond': 'above left',
});
export const NamesBesideHazardsOnAPhone = namesBesideHazards(390, 844, {
  'Mascoma Lake': 'below left',
  'Crystal Lake': 'below left',
});

/** The label lockups on their own, every state, with each place it can take. */
export const Labels: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {() => (
        <div
          className="relative h-[160px] w-[1380px]"
          style={{ ['--lab-sh' as string]: 'var(--bg)' }}
        >
          {[
            { name: 'Mascoma Lake', slug: '3 reports · today', favorite: true },
            { name: 'Crystal Lake', slug: '1 report · Tuesday', openBounties: 3 },
            { name: 'George Pond', slug: 'Inactive', inactive: true },
            { name: 'Smith Pond', slug: null, dim: true },
            { name: 'Halfmile Pond', slug: 'No recent reports', mirrored: true },
            { name: 'Lake Morey', slug: '2 reports · today', below: true },
            { name: 'Spofford Lake', slug: null, below: true, mirrored: true },
          ].map((props, i) => (
            <LakeLabel
              key={props.name}
              {...props}
              style={{
                transform: `translate(${40 + i * 190 + (props.mirrored ? 150 : 0)}px, 90px)`,
              }}
            />
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.querySelector('section') as HTMLElement);
    const halfmile = canvas
      .getByText('Halfmile Pond')
      .closest('[data-slot="lake-label"]') as HTMLElement;
    const anchor = halfmile.getBoundingClientRect();
    const lockup = (
      halfmile.querySelector('[data-slot="lake-label-lockup"]') as HTMLElement
    ).getBoundingClientRect();
    // Mirrored: the lockup ends 18 px left of the anchor.
    expect(lockup.right).toBeCloseTo(anchor.left - 18, 0);
    // Review 4: the dot has no border.
    expect(halfmile.querySelector('circle')?.getAttribute('stroke')).toBeNull();
  },
};

const CREDITS = [OSM_ATTRIBUTION, 'Copernicus Sentinel data 2025–2026'] as const;
const CREDITS_VIEW: StillView = {
  bounds: [-72.19, 43.6, -72.12, 43.64],
  width: 480,
  height: 200,
};

/**
 * The map's credits, folded (how every map opens) and open, in both modes: the ⓘ takes the dock's
 * plate, line and control corner; the open credits sit on a square plate in the theme's text.
 */
export const Credits: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <div className="flex flex-wrap gap-3">
          {[false, true].map((open) => (
            <div key={String(open)} data-credits={open ? 'open' : 'folded'}>
              <MapStill mode={mode} view={CREDITS_VIEW} water={[{ rings: MASCOMA_RINGS }]}>
                {() => <MapCredits credits={CREDITS} open={open} />}
              </MapStill>
            </div>
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [dark, light] = [...canvasElement.querySelectorAll<HTMLElement>('section')];
    const part = (section: HTMLElement | undefined, state: string) =>
      section?.querySelector(`[data-credits="${state}"] .maplibregl-ctrl-attrib`) as HTMLElement;
    const button = (attrib: HTMLElement) =>
      attrib.querySelector('.maplibregl-ctrl-attrib-button') as HTMLElement;
    const inner = (attrib: HTMLElement) =>
      attrib.querySelector('.maplibregl-ctrl-attrib-inner') as HTMLElement;

    const folded = part(dark, 'folded');
    const open = part(dark, 'open');
    await waitFor(() => expect(inner(open)).toBeVisible());
    // Folded: the ⓘ alone, the credits one press behind it — and the credit wording exact.
    expect(inner(folded)).not.toBeVisible();
    // In the map's bottom corner, folded or open.
    for (const attrib of [folded, open]) {
      const pane = attrib.closest('[data-slot="map-pane"]') as HTMLElement;
      expect(
        pane.getBoundingClientRect().bottom - attrib.getBoundingClientRect().bottom,
      ).toBeLessThan(20);
    }
    // One credit a line, OpenStreetMap's first (2026-12-21), each on its own row of the plate.
    const lines = (attrib: HTMLElement) => [
      ...inner(attrib).querySelectorAll<HTMLElement>('.map-credit-line'),
    ];
    expect(lines(folded).map((l) => l.textContent)).toEqual([...CREDITS]);
    expect(lines(open).map((l) => l.textContent)).toEqual([...CREDITS]);
    const [first, second] = lines(open) as [HTMLElement, HTMLElement];
    expect(getComputedStyle(first).display).toBe('block');
    expect(second.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      first.getBoundingClientRect().bottom - 0.5,
    );
    // A long credit wraps inside the plate, never across the map.
    expect(open.getBoundingClientRect().width).toBeLessThanOrEqual(22 * 16 + 0.5);
    // The ⓘ is a pressable (the control corner); the open credits are a plate (square).
    expect(getComputedStyle(button(folded)).borderTopLeftRadius).toBe('2px');
    expect(getComputedStyle(open).borderTopLeftRadius).toBe('0px');
    // On the theme, not MapLibre's white: the two modes draw the ⓘ and the plate differently,
    // and neither in white.
    const lightFolded = part(light, 'folded');
    const lightOpen = part(light, 'open');
    for (const [d, l] of [
      [button(folded), button(lightFolded)],
      [open, lightOpen],
    ] as const) {
      expect(getComputedStyle(d).backgroundColor).not.toBe('rgb(255, 255, 255)');
      expect(getComputedStyle(d).backgroundColor).not.toBe(getComputedStyle(l).backgroundColor);
    }
    expect(getComputedStyle(open).color).not.toBe(getComputedStyle(lightOpen).color);
    // A labeled disclosure on a native `<summary>`: focusable with no tabindex, so Tab reaches it,
    // and Enter/Space activate it as a click — the browser's own behavior, which a synthetic key
    // can't trigger here, so the press below is the click those keys become.
    const toggle = button(folded);
    expect(toggle.tagName).toBe('SUMMARY');
    expect(toggle).toHaveAccessibleName('Toggle attribution');
    toggle.focus();
    expect(toggle).toHaveFocus();
    await userEvent.click(toggle);
    await waitFor(() => expect(inner(folded)).toBeVisible());
    expect(folded).toHaveAttribute('open');
    await userEvent.click(toggle);
    await waitFor(() => expect(inner(folded)).not.toBeVisible());
    expect(folded).not.toHaveAttribute('open');
  },
};

const TRACKS_CREDIT = tracksCreditLine(['garmin']) ?? '';
const CONTOURS_CREDIT = 'Depth contours, surveyed by NH Department of Environmental Services';
const TRACK_CREDITS_VIEW: StillView = { ...CREDITS_VIEW, width: 560, height: 260 };

/**
 * The credits opened over a lake whose Tracks layer holds a watch's skate: the layer's own line,
 * *Some tracks recorded on Garmin devices*, on a line of its own between OpenStreetMap's and the contours'.
 */
export const CreditsWithTracks: Story = {
  render: () => (
    <SkaterPair {...STILL_PAIR}>
      {(mode) => (
        <div data-credits="open">
          <MapStill mode={mode} view={TRACK_CREDITS_VIEW} water={[{ rings: MASCOMA_RINGS }]}>
            {() => (
              <MapCredits
                credits={[OSM_ATTRIBUTION]}
                extra={[CONTOURS_CREDIT, TRACKS_CREDIT]}
                open
              />
            )}
          </MapStill>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const section of canvasElement.querySelectorAll<HTMLElement>('section')) {
      const open = section.querySelector('.maplibregl-ctrl-attrib') as HTMLElement;
      const inner = open.querySelector('.maplibregl-ctrl-attrib-inner') as HTMLElement;
      await waitFor(() => expect(inner).toBeVisible());
      const lines = [...inner.querySelectorAll<HTMLElement>('.map-credit-line')];
      expect(TRACKS_CREDIT).toBe('Some tracks recorded on Garmin devices');
      expect(lines.map((l) => l.textContent)).toEqual([
        OSM_ATTRIBUTION,
        TRACKS_CREDIT,
        CONTOURS_CREDIT,
      ]);
      // Each credit on its own row: the Tracks line starts below OpenStreetMap's and ends above the
      // contours'.
      const [osm, tracks, contours] = lines.map((l) => l.getBoundingClientRect()) as [
        DOMRect,
        DOMRect,
        DOMRect,
      ];
      expect(tracks.top).toBeGreaterThanOrEqual(osm.bottom - 0.5);
      expect(contours.top).toBeGreaterThanOrEqual(tracks.bottom - 0.5);
      // The long contours' credit wraps inside the plate's 22rem, never across the map.
      expect(inner.getBoundingClientRect().width).toBeLessThanOrEqual(22 * 16 + 0.5);
      expect(contours.height).toBeGreaterThan(tracks.height);
    }
  },
};
