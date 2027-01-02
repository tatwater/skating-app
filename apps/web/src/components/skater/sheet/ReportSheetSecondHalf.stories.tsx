import {
  type DraftPhoto,
  openPostSheet,
  type PostSheet,
  type SilhouetteData,
  sheetReducer,
  silhouetteRings,
  type Where,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProvider, ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import type { Polygon } from 'geojson';
import { type CSSProperties, useEffect, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { HazardBundlePromptView } from '@/components/HazardBundlePrompt';
import { Button } from '@/components/kit/button';
import { recordBodyOutline } from '@/lib/bodyOutlines';
import { addSheetPhoto, releaseSheetPhoto } from '@/lib/sheetPhotos';
import { setSheet, useSheet } from '@/lib/sheetStore';
import { must } from '../../kit/storyKit';
import { HazardFlowView } from '../actions/HazardFlowView';
import { chooseDrawKind, chooseType, startDraft } from '../actions/hazardFlowModel';
import { MASCOMA_INTERIOR, MASCOMA_PUT_INS, MASCOMA_RINGS } from '../map/mapStoryData';
import type { ReportHazard } from '../panels/reportHazards';
import { TakeBackHazardView } from '../panels/TakeBackHazard';
import { SkaterPair } from '../storySupport';
import { AnotherReport } from './AnotherReport';
import { type ConsoleMode, ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { DropLight } from './DropLight';
import { flatMap, LakeGround } from './flatMapStory';
import { GooglePhotosView } from './GooglePhotos';
import { GpxImportView } from './GpxImport';
import { HazardSheetChrome } from './HazardSheetFrame';
import { InstrumentTitle } from './InstrumentHead';
import { InstrumentOverlay } from './InstrumentOverlay';
import type { InstrumentHazard, InstrumentPin } from './instrumentFeatures';
import { MovedNote, TrackHomeWords } from './MovedNotes';
import { PhotoTileMenu } from './PhotoTileMenu';
import { SheetHazardsView } from './SheetHazards';
import { SheetWords } from './SheetWords';
import { SheetContainerProvider, SheetSlotsProvider } from './sheetSlots';
import type { SheetBody } from './useSheetBody';
import { WeatherCorrection } from './WeatherCorrection';
import { type WhereCard, WhereCards } from './WhereCards';

/**
 * The New report sheet's second half (row 5: 5.10.1, 5.13–5.22) on the skater surface, dark and
 * light: the where and put-in modes over the instrument, Another report, the photo tile menu,
 * Google Photos, the photo sort's line, the GPX drop zone, the weather correction, and Report a
 * hazard stacked in the sheet's frame. Convex-free views of the connected pieces; the instrument's
 * map stands in as a flat projection of Mascoma's real outline (no tiles in a story).
 */
const meta = {
  title: 'Skater/New report — second half',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A photo held over the sheet: all of it is lit, with what's under it still to be read. */
export const APhotoOverTheSheet: Story = {
  render: () => (
    <SkaterPair height="20rem">
      {() => (
        <div className="relative size-full bg-bg p-(--space-6)">
          <p className="m-0 text-row text-fg">The words and the map are under it.</p>
          <DropLight />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const light = must(canvasElement.querySelector<HTMLElement>('[data-slot="sheet-drop"]'));
    const sheet = must(light.parentElement);
    await expect(light.getBoundingClientRect().width).toBe(sheet.getBoundingClientRect().width);
    await expect(within(light).getByText('Drop to add to your photos')).toBeVisible();
    // It takes no pointer: the drop is the sheet's.
    const { left, top } = sheet.getBoundingClientRect();
    await expect(document.elementFromPoint(left + 40, top + 40)).not.toBe(light);
  },
};

// ── Fixtures: Mascoma, Saturday 16 January 2027 ───────────────────────────────────────────────

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const POLY: Polygon = {
  type: 'Polygon',
  coordinates: MASCOMA_RINGS.map((r) => r.map(([lng, lat]) => [lng, lat])),
};
const SILHOUETTE: SilhouetteData = { ...silhouetteRings(POLY), origin: MASCOMA_INTERIOR };
const PINS: InstrumentPin[] = MASCOMA_PUT_INS.flatMap((p, i) =>
  p.name ? [{ id: `p${i}`, coord: { lat: p.lat, lng: p.lng }, name: p.name, kind: 'putIn' }] : [],
);
const W = 560;
const H = 380;

function Instrument({
  chosenPinId,
  photos = [],
  hazards = [],
}: {
  chosenPinId?: string;
  hazards?: readonly InstrumentHazard[];
  photos?: { id: string; coord: { lat: number; lng: number } }[];
}) {
  const { mode } = useConsoleMode();
  const [map] = useState(() => flatMap(SILHOUETTE, W, H));
  return (
    <div
      data-slot="story-instrument"
      className="relative shrink-0 overflow-hidden bg-bg"
      // The marks' halo, in the pane's ground as the instrument's pane sets it.
      style={{ width: W, height: H, '--map-ground': 'var(--bg)' } as CSSProperties}
    >
      <LakeGround map={map} silhouette={SILHOUETTE} />
      <InstrumentOverlay
        map={map}
        mode={mode}
        silhouette={SILHOUETTE}
        marks={{
          pins: PINS,
          hazards,
          photos,
          ...(chosenPinId !== undefined ? { chosenPinId } : {}),
        }}
      />
    </div>
  );
}

const BODY: SheetBody = {
  waterBodyId: 'mascoma',
  name: 'Mascoma Lake',
  polygon: POLY,
  silhouette: SILHOUETTE,
  frame: null,
  bays: [
    { id: 'north', name: 'Mascoma North' },
    { id: 'south', name: 'Mascoma South' },
  ],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

const [upLng, upLat] = SILHOUETTE.rings[0]?.[0] ?? [0, 0];
const upAt = (id: string, dLat: number, tone: InstrumentHazard['tone']): InstrumentHazard => ({
  id,
  tone,
  bbox: { minLat: upLat + dLat, maxLat: upLat + dLat, minLng: upLng, maxLng: upLng },
});
/** One by itself, and two on the same ice. */
const UP_ALREADY = [
  upAt('ridge', 0.012, 'danger'),
  upAt('crossing', 0, 'passage'),
  upAt('lead', 0, 'danger'),
];

function WhereDemo() {
  const [where, setWhere] = useState<Where | undefined>({ extent: 'patches', sector: 'S' });
  const [open, setOpen] = useState(true);
  const cards: WhereCard[] = [
    {
      id: 'ice:snow',
      label: 'Snow covered',
      question: 'Where was it snow-covered?',
      where,
      onChange: setWhere,
    },
  ];
  return (
    <div className="flex gap-(--space-6) p-(--space-6)">
      <Instrument hazards={UP_ALREADY} />
      <div className="w-[25rem]">
        <WhereCards
          cards={cards}
          body={BODY}
          open={open}
          onClose={() => setOpen(false)}
          activeId="ice:snow"
          onActivate={() => {}}
        />
      </div>
    </div>
  );
}

/** The where mode: the ring around the lake, the chip's sector lit and washed, and the hazards already up. */
export const WhereMode: Story = {
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        <ConsoleModeProvider>
          <WhereDemo />
        </ConsoleModeProvider>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]'));
    const q = within(quad);
    await expect(q.getByText('Where was it snow-covered?')).toBeVisible();
    await waitFor(() =>
      expect(quad.querySelectorAll('[data-slot="instrument-ring"] [data-sector]')).toHaveLength(8),
    );
    await expect(quad.querySelector('[data-slot="instrument-wash"]')).not.toBeNull();
    // What's up already is at full strength, and two on the same ice say they're two.
    const up = [...quad.querySelectorAll<HTMLElement>('[data-pin] [data-tone]')];
    await expect(up.map((m) => m.dataset.count)).toEqual([undefined, '2']);
    for (const mark of up) await expect(mark).not.toHaveAttribute('data-dim');
    // The keyboard's way is the chips: East side by Tab and Enter lights the E arc.
    const east = q.getByRole('button', { name: 'East side' });
    east.focus();
    await userEvent.keyboard('{Enter}');
    await expect(east).toHaveAttribute('aria-pressed', 'true');
    await expect(q.getByRole('button', { name: 'South end' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  },
};

/** A hazard beside the put-in that's picked, where its name goes. */
const PICKED = must(PINS.find(({ id }) => id === 'p1')).coord;
const UNDER_THE_NAME: InstrumentHazard[] = [
  {
    id: 'under',
    tone: 'danger',
    bbox: {
      minLat: PICKED.lat - 0.0008,
      maxLat: PICKED.lat - 0.0008,
      minLng: PICKED.lng + 0.006,
      maxLng: PICKED.lng + 0.006,
    },
  },
];

function PutInDemo() {
  const { setMode } = useConsoleMode();
  useEffect(() => {
    const mode: ConsoleMode = { kind: 'putIn', onPickPin: fn(), onPickShore: fn() };
    setMode(mode);
  }, [setMode]);
  return (
    <div className="p-(--space-6)">
      <Instrument chosenPinId="p1" hazards={UNDER_THE_NAME} />
    </div>
  );
}

/** 5.15: the put-in mode — every launch lit, the chosen one solid and named. */
export const PutInMode: Story = {
  render: () => (
    <SkaterPair height="28rem">
      {() => (
        <ConsoleModeProvider>
          <PutInDemo />
        </ConsoleModeProvider>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="light"]'));
    await waitFor(() =>
      expect(quad.querySelector('[data-slot="instrument-marks"][data-lit]')).not.toBeNull(),
    );
    await expect(quad.querySelector('[data-pin="p1"]')).toHaveAttribute('data-chosen');
    // Its name is on solid ground, all of it, and nothing under that shows through.
    const words = must(quad.querySelector<SVGElement>('[data-slot="instrument-lockup"]'));
    const ground = must(quad.querySelector<SVGElement>('[data-slot="instrument-lockup-ground"]'));
    const [inner, outer] = [words.getBoundingClientRect(), ground.getBoundingClientRect()];
    await expect(outer.left).toBeLessThan(inner.left);
    await expect(outer.right).toBeGreaterThan(inner.right);
    await expect(outer.top).toBeLessThan(inner.top);
    await expect(outer.bottom).toBeGreaterThan(inner.bottom);
    await expect(quad.querySelector('[data-pin="p1"] [data-slot="put-in-mark"]')).toHaveAttribute(
      'data-highlight',
    );
    await expect(quad.textContent).toContain('PUT-IN · YOURS');
  },
};

// ── 5.16–5.20: the sheet's tabs and photos ───────────────────────────────────────────────────

let n = 0;
const mint = () => `story-${++n}`;
const photo = (id: string): DraftPhoto => ({
  id,
  fullUri: `${id}:full`,
  thumbUri: `${id}:thumb`,
  placeOnMap: false,
});

function twoLakes(): PostSheet {
  const post = openPostSheet(
    'body',
    { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
    NOW,
    mint,
  );
  const crystal = openPostSheet(
    'body',
    { waterBodyId: 'crystal', bodyName: 'Crystal Lake' },
    NOW,
    mint,
  ).reports[0];
  const timed = (ms: number, start: number) => (r: PostSheet['reports'][number]) => ({
    ...r,
    sheet: sheetReducer(
      sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms, precision: 'minute' },
      }),
      { type: 'setScalar', key: 'skateStartTime', value: start },
    ),
  });
  const first = post.reports[0];
  if (!first || !crystal) return post;
  return {
    ...post,
    reports: [
      { ...timed(NOW - 20 * 60_000, NOW - 140 * 60_000)(first), photos: [photo('a')] },
      timed(NOW + 140 * 60_000, NOW + 65 * 60_000)(crystal),
    ],
  };
}

/** One Post for both quads: the sheet store is the page's, and the pair shares the page. */
const TWO = twoLakes();

function TopStrip() {
  const [post] = useState(() => {
    setSheet(TWO);
    return TWO;
  });
  const [added, setAdded] = useState<string | null>(null);
  return (
    <div className="flex h-13 items-stretch border-0 border-b border-solid border-line pl-(--space-5_5)">
      <span className="mr-(--space-5_5) self-center text-kick leading-none font-medium tracking-head text-fg2 uppercase">
        New report
      </span>
      <AnotherReport activeReportId={post.reports[0]?.id ?? ''} onAdded={setAdded} />
      <span className="ml-auto self-center pr-(--space-4) text-assist text-fg3">
        {added ? 'Added a report' : ''}
      </span>
    </div>
  );
}

/** 5.16 / 5.17: Another report — the same lake another time, or a different lake. */
export const AnotherReportMenu: Story = {
  render: () => <SkaterPair height="16rem">{() => <TopStrip />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]'));
    const trigger = within(quad).getByRole('button', { name: /Another report/ });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const body = within(document.body);
    // The plate fades in: read it once it has.
    const same = await body.findByRole('menuitem', { name: /^Mascoma Lake, another time/ });
    await waitFor(() => expect(same).toBeVisible());
    await expect(body.getByRole('menuitem', { name: /^A different lake/ })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  },
};

function TileDemo({
  container,
  takenAt,
}: {
  container: HTMLElement | null;
  takenAt?: { lat: number; lng: number };
}) {
  const [post] = useState(() => {
    setSheet(TWO);
    return TWO;
  });
  const report = post.reports[0];
  const tile = report?.photos[0] ?? photo('a');
  return (
    <SheetContainerProvider value={container}>
      <ConsoleModeProvider>
        <div className="p-(--space-6)">
          <div className="relative size-15.5 rounded-control border border-solid border-line bg-raise">
            <PhotoTileMenu
              photo={takenAt === undefined ? tile : { ...tile, coord: takenAt, placeOnMap: false }}
              reportId={report?.id ?? null}
              trigger={
                <span className="absolute top-1 left-1 h-3.5 min-w-3.5 bg-fg1 px-0.5 text-center font-(family-name:--family-mono) text-[0.5625rem] leading-3.5 text-bg">
                  1
                </span>
              }
            />
          </div>
        </div>
      </ConsoleModeProvider>
    </SheetContainerProvider>
  );
}

/** 5.19 / 5.20: a tile's menu — which lake, place it, this is a hazard, leave it out. */
export const PhotoTile: Story = {
  render: () => (
    <SkaterPair height="22rem">
      {(_mode, container) => <TileDemo container={container} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="light"]'));
    const trigger = within(quad).getByRole('button', { name: 'This photo’s lake and options' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const menu = within(quad);
    const crystal = await menu.findByRole('menuitem', { name: /Crystal Lake/ });
    await waitFor(() => expect(crystal).toBeVisible());
    await expect(menu.getByText('This photo is from')).toBeInTheDocument();
    await expect(menu.getByRole('menuitem', { name: 'This is a hazard…' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
  },
};

/** A photo that says it was taken far from the lake: nothing to press, and the whole of why. */
export const PhotoTileTakenTooFar: Story = {
  render: () => {
    const lake = TWO.reports[0]?.sheet.waterBodyId as string;
    recordBodyOutline(lake, POLY);
    return (
      <SkaterPair height="22rem">
        {(_mode, container) => (
          <TileDemo container={container} takenAt={{ lat: 43.5, lng: -72.15 }} />
        )}
      </SkaterPair>
    );
  },
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="light"]'));
    within(quad).getByRole('button', { name: 'This photo’s lake and options' }).focus();
    await userEvent.keyboard('{Enter}');
    const why = await within(quad).findByRole('menuitem', { name: 'Taken too far from the lake' });
    await waitFor(() => expect(why).toBeVisible());
    await expect(why).toHaveAttribute('aria-disabled', 'true');
    const words = must(why.querySelector<HTMLElement>('[data-slot="dropdown-menu-text"]'));
    await expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
    await userEvent.keyboard('{Escape}');
  },
};

/** Nobody signed in, so the strip's one read (an edit's kept photos) never runs. */
const NO_BACKEND = new ConvexReactClient('https://no-backend.convex.cloud');
const signedOut = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

/** A plain gray picture, for a tile to show. */
async function picture(shade: number): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = must(canvas.getContext('2d'));
  ctx.fillStyle = `rgb(${shade} ${shade} ${shade})`;
  ctx.fillRect(0, 0, 64, 64);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg'));
  return new File([must(blob)], `${shade}.jpg`, { type: 'image/jpeg' });
}

function StripDemo() {
  const post = useSheet();
  const report = post?.reports[0];
  if (post === null || report === undefined) return null;
  return (
    <ConvexProviderWithAuth client={NO_BACKEND} useAuth={signedOut}>
      <SheetSlotsProvider
        value={{
          googlePhotos: () => (
            <GooglePhotosView phase="idle" error={null} onStart={fn()} onCancel={fn()} />
          ),
        }}
      >
        {/* The form's own width inside the sheet, where three tiles and the add button fill a row. */}
        <div className="w-[26.25rem] max-w-full p-(--space-6)">
          <SheetWords
            post={post}
            ordered={post.reports}
            editing={false}
            activeReport={report}
            timeZone="UTC"
          />
        </div>
      </SheetSlotsProvider>
    </ConvexProviderWithAuth>
  );
}

/** Three photos in the strip (board 5): From Google Photos is still there, on a row under them. */
export const PhotosAdded: Story = {
  beforeEach: async () => {
    const photos = await Promise.all(
      [60, 110, 160].map(async (s) => addSheetPhoto(await picture(s))),
    );
    const opened = openPostSheet(
      'body',
      { waterBodyId: 'b1', bodyName: 'Mascoma Lake' },
      NOW,
      () => 'r1',
    );
    setSheet({ ...opened, reports: opened.reports.map((r) => ({ ...r, photos })) });
    return () => {
      for (const p of photos) releaseSheetPhoto(p.id);
      setSheet(null);
    };
  },
  render: () => <SkaterPair>{() => <StripDemo />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-theme-pair] > section')) {
      const tiles = [...quad.querySelectorAll('[data-slot="photo-tile"]')];
      await expect(tiles).toHaveLength(3);
      const google = within(quad).getByRole('button', { name: 'From Google Photos' });
      await expect(google).toBeVisible();
      const top = google.getBoundingClientRect().top;
      for (const tile of tiles) {
        await expect(top).toBeGreaterThanOrEqual(tile.getBoundingClientRect().bottom);
      }
      await expect(google.getBoundingClientRect().left).toBeCloseTo(
        must(tiles[0]).getBoundingClientRect().left,
        0,
      );
    }
  },
};

// ── 5.21, 5.17.1, 5.2, 5.22 ──────────────────────────────────────────────────────────────────

/** 5.21: From Google Photos, idle, then waiting on Google's window with its Cancel. */
export const GooglePhotos: Story = {
  render: () => (
    <SkaterPair height="12rem">
      {() => (
        <div className="flex w-[29.25rem] flex-wrap items-center gap-(--space-1_5) p-(--space-6)">
          <GooglePhotosView phase="idle" error={null} onStart={fn()} onCancel={fn()} />
          <GooglePhotosView phase="waiting" error={null} onStart={fn()} onCancel={fn()} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]')));
    await expect(q.getByText('Waiting for Google Photos…')).toBeVisible();
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('google-photos');
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('google-photos-cancel');
  },
};

/** 5.17.1: photos from several lakes and days — the line over the tabs they started. */
export const SortedIntoTabs: Story = {
  render: () => (
    <SkaterPair height="10rem">
      {() => (
        <div className="w-[29.25rem] p-(--space-6)">
          <MovedNote
            words="Your 8 photos were taken on three lakes over two days, so they start three reports, one per tab. A photo’s number is its tab."
            onDismiss={fn()}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(canvasElement.querySelector<HTMLElement>('[data-mode="light"]')));
    const note = q.getByRole('status');
    await expect(getComputedStyle(note).borderRadius).toBe('0px');
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('aria-label')).toBe('Dismiss');
  },
};

/** A track that started its own report: what putting it where it was given would change, and the press. */
export const TrackOnItsOwnReport: Story = {
  render: () => (
    <SkaterPair height="16rem">
      {() => (
        <div className="w-[22rem] p-(--space-4)">
          <MovedNote
            quiet
            words="That track is on Crystal Lake, so it has its own report."
            onDismiss={fn()}
          >
            <TrackHomeWords
              to="report 1"
              changes={{ lake: 'Crystal Lake', times: true }}
              goes="What was about Mascoma Lake goes: where you got on and where you parked."
            />
            <span className="flex flex-wrap gap-(--space-2) pt-(--space-1)">
              <Button size="xs">Put it on report 1</Button>
              <Button size="xs">Go to report 2</Button>
            </span>
          </MovedNote>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]')));
    await expect(q.getByText(/it would move that report to Crystal Lake/)).toBeVisible();
    // Narrow as it is, neither button runs under the dismiss: they go one over the other.
    const [put, go, dismiss] = q.getAllByRole('button').map((b) => b.getBoundingClientRect());
    for (const button of [must(put ?? null), must(go ?? null)]) {
      await expect(button.right).toBeLessThanOrEqual(must(dismiss ?? null).left);
    }
  },
};

/** 5.2, GPX on: choose a file; reading. */
export const GpxDropZone: Story = {
  render: () => (
    <SkaterPair height="12rem">
      {() => (
        <div className="flex gap-(--space-8) p-(--space-6)">
          <GpxImportView busy={false} onFiles={fn()} />
          <GpxImportView busy onFiles={fn()} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]')));
    await expect(q.getByRole('button', { name: 'Reading the track…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('gpx-choose');
  },
};

const lookAt = fn();
/** The hazards a report has on the map: what each is, where, when it was seen, and the way to take it back. */
export const HazardsOnTheMap: Story = {
  render: () => (
    <ConvexProvider client={NO_BACKEND}>
      <SkaterPair height="20rem">
        {() => (
          <div className="w-[26rem] max-w-full p-(--space-6)">
            <SheetHazardsView
              editing
              now={NOW}
              hazards={[
                {
                  id: 'h1' as ReportHazard['id'],
                  type: 'pressure_ridge',
                  placeLine: 'In the Narrows, by Shaker Bridge',
                  coord: { lat: 43.61, lng: -72.15 },
                  geometryKind: 'line',
                  extentMeters: 366,
                  firstReportedAt: NOW - 86_400_000,
                  createdAt: NOW,
                  movedAt: NOW - 2 * 3_600_000,
                  retired: false,
                  expired: false,
                  mayTakeBack: true,
                },
                {
                  // The same kind in the same place: told apart by which way each lies.
                  id: 'h2' as ReportHazard['id'],
                  type: 'pressure_ridge',
                  placeLine: 'In the Narrows, by Shaker Bridge',
                  coord: { lat: 43.609, lng: -72.15 },
                  geometryKind: 'line',
                  extentMeters: 122,
                  firstReportedAt: NOW,
                  createdAt: NOW,
                  retired: false,
                  expired: false,
                  mayTakeBack: false,
                },
                {
                  id: 'h3' as ReportHazard['id'],
                  type: 'thin_ice',
                  placeLine: 'North Cove',
                  coord: { lat: 43.63, lng: -72.15 },
                  geometryKind: 'polygon',
                  extentMeters: 276,
                  shore: { alongMeters: 268, outMeters: 25 },
                  firstReportedAt: NOW,
                  createdAt: NOW,
                  retired: false,
                  expired: false,
                  mayTakeBack: true,
                },
              ]}
              onLook={lookAt}
              takeBack={({ id, type }, which, inSheet) => (
                <TakeBackHazardView
                  which={which}
                  inSheet={inSheet}
                  {...(id === 'h3'
                    ? {
                        staysUp: {
                          why: 'confirmed' as const,
                          type,
                          said: 'still_there' as const,
                        },
                      }
                    : {})}
                  onTakeBack={async () => 'answered'}
                />
              )}
            />
          </div>
        )}
      </SkaterPair>
    </ConvexProvider>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-mode]')) {
      const list = must(quad.querySelector<HTMLElement>('[data-slot="sheet-hazards"]'));
      await expect(list).toHaveTextContent(
        'In the Narrows, by Shaker Bridge, the north one · Seen yesterday, posted today · A line about 1,200 ft long',
      );
      // The one moved since is said where it is, and that it was moved.
      await expect(within(list).getByText('Moved by you, 2 hours ago')).toBeVisible();
      // One along the shore is said by how much of it and how far out.
      await expect(list).toHaveTextContent(
        'A stretch of shore about 880 ft long, reaching about 80 ft out',
      );
      await expect(list).toHaveTextContent('by Shaker Bridge, the south one · Reported today');
      // The one that's somebody else's now has no way back.
      const back = within(list).getAllByRole('button', { name: /^Take it back/ });
      await expect(back).toHaveLength(1);
      // Nor has the one someone else has confirmed, and it says so.
      await expect(within(list).getByText(/so it stays on the map/)).toBeVisible();
      await userEvent.click(
        within(list).getByRole('button', { name: /^See on map: .*the south one$/ }),
      );
      await expect(lookAt).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'h2' }));
      // The button keeps to its row: nothing runs under it or off the side.
      const box = must(back[0]).getBoundingClientRect();
      const words = within(list)
        .getByText(/the north one/)
        .getBoundingClientRect();
      await expect(words.bottom).toBeLessThanOrEqual(box.top);
      await expect(box.right).toBeLessThanOrEqual(list.getBoundingClientRect().right + 1);
    }
  },
};

/** The ones they flagged from the ice, offered into the report: each with what's been said of it since. */
export const YouFlaggedThese: Story = {
  render: () => (
    <ConvexProvider client={NO_BACKEND}>
      <SkaterPair height="16rem">
        {() => (
          <div className="w-[26rem] max-w-full p-(--space-6)">
            <HazardBundlePromptView
              candidates={[
                {
                  _id: 'c1',
                  type: 'ridge_crossing',
                  firstReportedAt: NOW,
                  createdAt: NOW,
                  subAreaName: 'The Narrows',
                  geometryKind: 'point_radius',
                  healingState: 'healing_unsafe',
                },
                {
                  _id: 'c2',
                  type: 'pressure_ridge',
                  firstReportedAt: NOW,
                  createdAt: NOW,
                  subAreaName: 'The Narrows',
                  geometryKind: 'line',
                  provisional: true,
                },
              ]}
              selectedIds={['c1', 'c2']}
              onToggle={fn()}
              onLook={fn()}
            />
          </div>
        )}
      </SkaterPair>
    </ConvexProvider>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-mode]')) {
      await expect(within(quad).getByText('Dicey')).toBeVisible();
      await expect(within(quad).getByText('Unconfirmed')).toBeVisible();
      await expect(quad).not.toHaveTextContent(/healing/i);
    }
  },
};

/** 5.22: the weather, corrected — the archive's hour as the start, the author's words over it. */
export const WeatherCorrect: Story = {
  render: () => (
    <SkaterPair height="16rem">
      {() => (
        <div className="w-[34rem] p-(--space-6)">
          <WeatherCorrection
            initial={{
              airTempC: -8.9,
              windSpeedKph: 22.5,
              windDir: 'NW',
              sky: 'partly_cloudy',
              precip: 'snow',
              source: 'user',
            }}
            onChange={fn()}
            onDone={fn()}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(canvasElement.querySelector<HTMLElement>('[data-mode="light"]')));
    await expect(q.getByLabelText('Air °F')).toHaveValue('16');
    await expect(q.getByRole('button', { name: 'Snow' })).toHaveAttribute('aria-pressed', 'true');
    const panel = must(
      canvasElement.querySelector<HTMLElement>('[data-slot="weather-correction"]'),
    );
    await expect(getComputedStyle(panel).borderRadius).toBe('0px');
    await userEvent.tab();
    await expect(document.activeElement).toBe(
      canvasElement.querySelector('[data-mode="dark"] input'),
    );
  },
};

// ── 5.10.1: Report a hazard, stacked in the report ───────────────────────────────────────────

/** 5.10.1 (and 3.1's frame): the hazard's sheet inset in the report, over the report's header. */
export const HazardStacked: Story = {
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <div className="relative size-full bg-bg">
          <div className="flex h-13 items-center border-0 border-b border-solid border-line pl-(--space-5_5) text-kick font-medium tracking-head text-fg2 uppercase">
            New report
          </div>
          <div className="absolute inset-0 bg-scrim" />
          <div
            data-slot="hazard-sheet"
            data-stacked=""
            className="absolute top-3.5 right-4.5 bottom-3.5 left-4.5 overflow-hidden border border-solid border-line2 bg-bg shadow-modal"
          >
            <HazardSheetChrome
              name="Mascoma Lake"
              onClose={fn()}
              map={<div className="absolute inset-0 bg-panel" />}
            >
              <HazardFlowView
                draft={chooseType(startDraft('mascoma', true), 'thin_ice')}
                photos={[]}
                googlePhotos={
                  <GooglePhotosView phase="idle" error={null} onStart={fn()} onCancel={fn()} />
                }
                lostPhotos={0}
                nudge={null}
                error={null}
                submitting={false}
                onChooseType={fn()}
                onClearType={fn()}
                onChooseDrawKind={fn()}
                onStopPlacing={fn()}
                undoable={false}
                redoable={false}
                onUndo={fn()}
                onRedo={fn()}
                onFlipShore={fn()}
                onResize={fn()}
                onNoteChange={fn()}
                onAddPhotos={fn()}
                onRemovePhoto={fn()}
                onConfirmNearby={fn()}
                onFileDistinct={fn()}
                onPost={fn()}
                onCancel={fn()}
              />
            </HazardSheetChrome>
          </div>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-mode="dark"]'));
    const q = within(quad);
    await expect(q.getByText('Report a hazard')).toBeVisible();
    // The lake is named once, over its map; the questions nobody has to answer are open beside it.
    await expect(q.getAllByText('Mascoma Lake')).toHaveLength(1);
    await expect(q.getByRole('button', { name: 'From Google Photos' })).toBeInTheDocument();
    await expect(q.getByRole('textbox', { name: 'Anything worth adding?' })).toBeInTheDocument();
    // The stacked sheet covers the report's header (Review 4).
    const top = must(quad.querySelector<HTMLElement>('[data-slot="hazard-sheet"]'));
    await expect(top.getBoundingClientRect().top).toBeLessThan(
      quad.getBoundingClientRect().top + 52,
    );
    await expect(getComputedStyle(top).borderRadius).toBe('0px');
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('hazard-sheet-close');
  },
};

// ── Row 9: Report a hazard at a phone's width ─────────────────────────────────────────────────

const flowHandlers = () => ({
  onChooseType: fn(),
  onClearType: fn(),
  onChooseDrawKind: fn(),
  onStopPlacing: fn(),
  undoable: false,
  redoable: false,
  onUndo: fn(),
  onRedo: fn(),
  onFlipShore: fn(),
  onResize: fn(),
  onNoteChange: fn(),
  onAddPhotos: fn(),
  onRemovePhoto: fn(),
  onConfirmNearby: fn(),
  onFileDistinct: fn(),
  onPost: fn(),
  onCancel: fn(),
});

/** The frame at 390 × 844, at rest and while a line is being drawn. */
function NarrowHazard({ placing }: { placing: boolean }) {
  const typed = chooseType(startDraft('mascoma', false), 'thin_ice');
  const draft = placing ? chooseDrawKind(typed, 'line') : typed;
  return (
    <div
      data-slot="narrow-frame"
      data-placing={placing ? '' : undefined}
      className="relative h-[52.75rem] w-[24.375rem] overflow-hidden border border-solid border-line bg-bg"
    >
      <HazardSheetChrome
        name="Mascoma Lake"
        placing={placing}
        onClose={fn()}
        map={<div data-slot="narrow-map" className="absolute inset-0 bg-panel" />}
      >
        <HazardFlowView
          draft={draft}
          photos={[]}
          lostPhotos={0}
          nudge={null}
          error={null}
          submitting={false}
          {...flowHandlers()}
        />
      </HazardSheetChrome>
    </div>
  );
}

/**
 * Row 9: the hazard's frame on a phone is one column — the lake on top, the questions full-width
 * under it — and gives the map more of it while placing, the line's Done still in reach below.
 */
export const HazardNarrow: Story = {
  render: () => (
    <SkaterPair height="54rem">
      {() => (
        <div className="flex gap-(--space-4) p-(--space-2)">
          <NarrowHazard placing={false} />
          <NarrowHazard placing />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const frame of canvasElement.querySelectorAll<HTMLElement>('[data-slot="narrow-frame"]')) {
      const box = frame.getBoundingClientRect();
      const lake = must(frame.querySelector<HTMLElement>('section[aria-label="The lake"]'));
      const pane = must(frame.querySelector<HTMLElement>('aside[aria-label="The hazard"]'));
      const map = must(frame.querySelector<HTMLElement>('[data-slot="narrow-map"]'));
      // One column: the question pane spans the frame (its border aside) and sits under the map.
      await expect(Math.abs(pane.getBoundingClientRect().width - (box.width - 2))).toBeLessThan(1);
      await expect(pane.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        lake.getBoundingClientRect().bottom - 1,
      );
      await expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth);
      // The map has real room, more of it while placing.
      const share = map.getBoundingClientRect().height / box.height;
      if (frame.hasAttribute('data-placing')) {
        await expect(share).toBeGreaterThan(0.5);
        await expect(within(pane).getByRole('button', { name: 'Done' })).toBeVisible();
      } else {
        await expect(share).toBeGreaterThan(0.3);
        await expect(share).toBeLessThan(0.5);
        await expect(within(pane).getByText('What did you see?')).toBeVisible();
      }
      // The top bar fits: Close stays inside the frame.
      const close = within(frame).getByRole('button', { name: /Close/ });
      await expect(close.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
    }
  },
};

// ── A report from a watch skate (the sheet pre-filled) ───────────────────────────────────────────

/** Three photos the sheet placed along the skate's own times (the server's per-point times). */
const PLACED = [
  { id: 'ph1', coord: { lat: 43.6262, lng: -72.15 } },
  { id: 'ph2', coord: { lat: 43.621, lng: -72.142 } },
  { id: 'ph3', coord: { lat: 43.6174, lng: -72.136 } },
];

/**
 * The sheet opened from a held skate: the lake, and the watch it came from beside it, by its own
 * name in its own case; no banner over the form. The photos sit where the track says the skater was
 * when each was taken. (The track's own line is the real map's layer, not drawn on this stand-in.)
 */
export const FromAWatchSkate: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        <ConsoleModeProvider>
          <div className="flex flex-col">
            <InstrumentTitle name="Mascoma Lake" credit="Garmin fēnix 8" />
            <div className="p-(--space-6) pt-(--space-2)">
              <Instrument photos={PLACED} />
            </div>
          </div>
        </ConsoleModeProvider>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-theme-pair] > section')) {
      const q = within(quad);
      const lake = q.getByRole('heading', { name: 'Mascoma Lake' });
      const credit = q.getByText('Garmin fēnix 8');
      await expect(getComputedStyle(lake).textTransform).toBe('uppercase');
      await expect(getComputedStyle(credit).textTransform).toBe('none');
      // Beside the title, on its line.
      const a = lake.getBoundingClientRect();
      const b = credit.getBoundingClientRect();
      await expect(b.left).toBeGreaterThan(a.right);
      await expect(Math.abs(a.top + a.height / 2 - (b.top + b.height / 2))).toBeLessThan(4);
      await waitFor(() => expect(quad.querySelectorAll('[data-pin^="ph"]').length).toBe(3));
    }
  },
};

/** A skate kept without a track (it only passed near a lake): the lake and the watch, nothing placed. */
export const FromAWatchSkateNoTrack: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        <ConsoleModeProvider>
          <div className="flex flex-col">
            <InstrumentTitle name="Mascoma Lake" credit="Garmin fēnix 8" />
            <div className="p-(--space-6) pt-(--space-2)">
              <Instrument />
            </div>
          </div>
        </ConsoleModeProvider>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    await expect(within(quad).getByText('Garmin fēnix 8')).toBeVisible();
    await expect(quad.querySelectorAll('[data-pin^="ph"]').length).toBe(0);
  },
};
