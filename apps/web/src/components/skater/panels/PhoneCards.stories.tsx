import { NO_KNOWN_HAZARDS_SHORT } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties, ReactNode } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { OSM_ATTRIBUTION } from '@/lib/waterMap';
import type { Mode } from '../../../../.storybook/theme';
import { expectNotBySafe, must, phoneScreen } from '../../kit/storyKit';
import { MapDockControls } from '../map/MapDockControls';
import { fitPaddingFor, useMapCover } from '../map/mapCover';
import { MapStill } from '../map/mapStill';
import { MapCredits } from '../map/mapStillCredits';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { MASCOMA_RIDGE, MASCOMA_TRACK, type StoryHazard } from '../map/mapStoryDepth';
import { BountyAnswers } from './BountyPanel';
import { BountyPanelView } from './BountyPanelView';
import { FlagDialogView } from './FlagDialogView';
import { GroupShareView } from './GroupShare';
import { HazardPanelView } from './HazardPanelView';
import { InsetCard, PanelColumn } from './InsetCard';
import { BOUNTY_NORTH, HAZARD_THIN, REPORT_PAT } from './panelFixtures';
import { cardFit, overlaysBox } from './panelPhoneFit';
import { wordsOver } from './pictureFixtures';
import { NOT_ON_THE_MAP } from './pictureModel';
import { RatingsRowView } from './RatingsRow';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { trackOverlay } from './reportMap';
import { StoryRouter } from './storyRouter';

/**
 * A card on a phone: the lake's own sheet, open at half, with what the card is about framed on the
 * map above it. Sized by the browser, so these run under the story tests only.
 */
const meta = {
  title: 'Skater/Panels/Phone cards',
  component: InsetCard,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  tags: ['!dev'],
} satisfies Meta<typeof InsetCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const track = trackOverlay('r1', {
  path: { type: 'LineString', coordinates: MASCOMA_TRACK as never },
});
const fit = cardFit('report:r1', overlaysBox(null, track));

/**
 * The map as the card's own fit frames it. MapLibre centers a fit's bounds in what its padding
 * leaves, so the still is drawn in exactly that room, from the same bounds and the same padding.
 */
function TrackMap({
  mode,
  onMap = [MASCOMA_RIDGE],
}: {
  mode: Mode;
  onMap?: readonly StoryHazard[];
}) {
  const cover = useMapCover((s) => s.bottom);
  if (fit?.kind !== 'bounds') throw new Error('The track gave the card nothing to frame.');
  const [[west, south], [east, north]] = fit.bounds;
  const { top, right, bottom, left } = fitPaddingFor(cover);
  const width = window.innerWidth - left - right;
  const height = window.innerHeight - top - bottom;
  if (height <= 0) return null;
  return (
    <div className="absolute" style={{ top, left, width, height }}>
      <MapStill
        mode={mode}
        view={{ bounds: [west, south, east, north], width, height }}
        water={[{ rings: MASCOMA_RINGS, selected: true }]}
        overlays={{ track: MASCOMA_TRACK, hazards: onMap }}
      >
        {() => null}
      </MapStill>
    </div>
  );
}

function Phone({ map, children }: { map?: ReactNode; children: ReactNode }) {
  return (
    <StoryRouter>
      <div className="relative h-dvh w-full overflow-hidden">
        <div data-slot="story-map" className="absolute inset-0 bg-raise">
          {map}
        </div>
        <div className="pointer-events-none relative z-(--z-raised) h-full *:pointer-events-auto">
          <PanelColumn>{children}</PanelColumn>
        </div>
      </div>
    </StoryRouter>
  );
}

const thumbs = (
  <>
    <RatingsRowView helpful={128} mine={null} canRate onRate={fn()} />
    <span className="ml-auto">
      <FlagDialogView target="report" onSubmit={async () => {}} />
    </span>
  </>
);

/** The sheet, once it has come to rest at half. */
async function sheetAtRest(): Promise<HTMLElement> {
  let last = -1;
  await waitFor(
    () => {
      const top = must(
        document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]'),
      ).getBoundingClientRect().top;
      const still = top === last && top < window.innerHeight - 100;
      last = top;
      expect(still).toBe(true);
    },
    { interval: 100 },
  );
  return must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]'));
}

/** Every control in the foot is whole, on the screen, and the thing under a finger there. */
async function expectFootInReach(sheet: HTMLElement, names: readonly RegExp[]) {
  const foot = must(sheet.querySelector<HTMLElement>('[data-slot="inset-card-foot"]'));
  for (const name of names) {
    const button = within(foot).getByRole('button', { name });
    const box = button.getBoundingClientRect();
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    const under = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(button.contains(under)).toBe(true);
  }
}

/** A skate a watch recorded. The map has no key on a phone, so its credit is the card's to show. */
const WATCHED: ReportPanelData = { ...REPORT_PAT, credit: 'Garmin Forerunner 965' };

/** Whole, over the sheet's foot, with the line the watch drew on the map above it. */
async function expectCredited(sheet: HTMLElement, words: string) {
  const credit = must(sheet.querySelector<HTMLElement>('[data-slot="device-credit"]'));
  await expect(credit).toHaveTextContent(words);
  const { left, right, bottom } = credit.getBoundingClientRect();
  await expect(left).toBeGreaterThanOrEqual(0);
  await expect(right).toBeLessThanOrEqual(window.innerWidth);
  const foot = sheet.querySelector('[data-slot="inset-card-foot"]')?.getBoundingClientRect().top;
  await expect(bottom).toBeLessThanOrEqual(foot ?? window.innerHeight);
  // An inline box is never cut short: a long one takes a second line.
  await expect(getComputedStyle(credit).display).toBe('inline');
}

const report = (width: number, height: number, data = WATCHED): Story => ({
  args: {} as never,
  render: (_args, { globals }) => (
    <Phone map={<TrackMap mode={globals.mode as Mode} />}>
      <InsetCard
        backTo="Mascoma Lake"
        onClose={fn()}
        returnKey="story"
        label="Report"
        foot={thumbs}
      >
        <ReportPanelView data={data} />
      </InsetCard>
    </Phone>
  ),
  play: async () => {
    await phoneScreen(width, height);
    const sheet = await sheetAtRest();
    await expectCredited(
      sheet,
      data.author === null ? 'Recorded on Garmin Forerunner 965' : 'via Garmin Forerunner 965',
    );
    // The whole track is on the map that shows: above the sheet, off every edge.
    const line = must(
      document.querySelector<SVGElement>(
        // The still's track: its one open, round-ended line.
        '[data-slot="story-map"] path[fill="none"][stroke-linecap="round"][stroke-width="2"]',
      ),
    ).getBoundingClientRect();
    await expect(line.width).toBeGreaterThan(40);
    await expect(line.top).toBeGreaterThanOrEqual(0);
    await expect(line.left).toBeGreaterThanOrEqual(0);
    await expect(line.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(line.bottom).toBeLessThan(sheet.getBoundingClientRect().top);
    // And the actions are at the foot of the sheet without pulling it up.
    await expectFootInReach(sheet, [/^Helpful, 128$/, /^Not helpful$/, /^Flag/]);
  },
});

/** A report with a track, at the phones people carry: the track above, the thumbs below. */
export const ReportTrack390: Story = report(390, 664);
export const ReportTrack360: Story = report(360, 640);
export const ReportTrack320: Story = report(320, 568);
/** With nobody to name it beside, the watch is named on its own. */
export const NobodyNamed390: Story = report(390, 664, { ...WATCHED, author: null });
export const NobodyNamed320: Story = report(320, 568, { ...WATCHED, author: null });

/** The map's controls over the sheet, where the app's frame has them (`MapFrame`). */
function Controls({ hazardWords }: { hazardWords: string | null }) {
  const cover = useMapCover((s) => s.bottom);
  return (
    <div className="absolute inset-0" style={{ '--map-foot-room': `${cover}px` } as CSSProperties}>
      <MapCredits credits={[OSM_ATTRIBUTION]} open={false} />
      <MapDockControls
        controls={{
          zoom: true,
          layers: true,
          locate: false,
          imagery: false,
          cams: false,
          legend: true,
        }}
        onZoomIn={fn()}
        onZoomOut={fn()}
        onLocate={fn()}
        onReturnToRegion={fn()}
        lakeName="Mascoma Lake"
        contourCredit={null}
        depthShown={false}
        trackKey={{ title: 'Pat’s track' }}
        hazardWords={hazardWords}
      />
    </div>
  );
}

/** With no hazard on the lake's map, which says so by the page's own rule for what the report lists. */
const noneOnIt = (width: number, height: number, data: ReportPanelData, said: string): Story => ({
  args: {} as never,
  render: (_args, { globals }) => (
    <Phone
      map={
        <>
          <TrackMap mode={globals.mode as Mode} onMap={[]} />
          <Controls hazardWords={wordsOver(data, 0)} />
        </>
      }
    >
      <InsetCard backTo="Mascoma Lake" onClose={fn()} returnKey="story" label="Report">
        <ReportPanelView data={data} />
      </InsetCard>
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(width, height);
    const sheet = await sheetAtRest();
    await expectCredited(sheet, 'via Garmin Forerunner 965');
    const words = must(canvasElement.querySelector<HTMLElement>('[data-slot="map-hazard-words"]'));
    await expect(words).toHaveTextContent(said);
    const plate = must(words.parentElement).getBoundingClientRect();
    const credits = must(
      canvasElement.querySelector('.maplibregl-ctrl-attrib'),
    ).getBoundingClientRect();
    await expect(plate.left).toBeGreaterThanOrEqual(0);
    await expect(plate.bottom).toBeLessThan(sheet.getBoundingClientRect().top);
    await expect(plate.right).toBeLessThan(credits.left);
    if (/safe/.test(said)) await expectNotBySafe(words, true);
  },
});

/** With no hazard known on the lake, its map says what that means over the sheet too. */
const NONE_TOLD: ReportPanelData = { ...WATCHED, hazards: [] };
export const NoKnownHazards390: Story = noneOnIt(390, 664, NONE_TOLD, NO_KNOWN_HAZARDS_SHORT);
export const NoKnownHazards360: Story = noneOnIt(360, 640, NONE_TOLD, NO_KNOWN_HAZARDS_SHORT);
export const NoKnownHazards320: Story = noneOnIt(320, 568, NONE_TOLD, NO_KNOWN_HAZARDS_SHORT);

/** Nor one that the report lists: it says that, and never that none is known. */
export const OnlyInTheReport390: Story = noneOnIt(390, 664, WATCHED, NOT_ON_THE_MAP);
export const OnlyInTheReport320: Story = noneOnIt(320, 568, WATCHED, NOT_ON_THE_MAP);

/** The narrowest phone keeps both of a bounty's answers on one line. */
export const Bounty320: Story = {
  args: {} as never,
  render: () => (
    <Phone>
      <InsetCard
        backTo="Mascoma North"
        onClose={fn()}
        returnKey="story"
        label="Bounty"
        foot={<BountyAnswers onAdd={fn()} onWant={fn()} />}
      >
        <BountyPanelView data={BOUNTY_NORTH} rateCandidate={() => null} />
      </InsetCard>
    </Phone>
  ),
  play: async () => {
    await phoneScreen(320, 568);
    const sheet = await sheetAtRest();
    await expectFootInReach(sheet, [/^Add a report$/, /^I want this too$/]);
    const top = (name: RegExp) =>
      within(sheet).getByRole('button', { name }).getBoundingClientRect().top;
    await expect(top(/^Add a report$/)).toBe(top(/^I want this too$/));
  },
};

/** A long reply address breaks where it must: a mono address has no spaces to wrap at. */
export const ReplyAddress320: Story = {
  args: {} as never,
  render: () => (
    <Phone>
      <InsetCard backTo="Mascoma Lake" onClose={fn()} returnKey="story" label="Report">
        <GroupShareView
          state={{
            share: null,
            offer: {
              groups: [{ id: 'g1', name: 'Vermont & New Hampshire Nordic Skating' }],
              states: ['NH'],
              left: 2,
              replyTo: 'a.skater.with.quite.a.long.address@example-department.example.edu',
              allowed: true,
            },
            lakes: 1,
          }}
          now={0}
          onShare={fn()}
          onCancel={fn()}
        />
      </InsetCard>
    </Phone>
  ),
  play: async () => {
    await phoneScreen(320, 568);
    const sheet = await sheetAtRest();
    const address = within(sheet).getByText(/^a\.skater/);
    const card = must(sheet.querySelector<HTMLElement>('[data-sheet-scroller]'));
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
    await expect(address.getBoundingClientRect().right).toBeLessThanOrEqual(320 - 16);
    await expect(within(sheet).getByRole('link', { name: 'Change' })).toBeVisible();
  },
};

const verdict = fn();
/**
 * *Fully healed* pressed at the foot of what can be seen: its question comes up whole, both answers clear of
 * the bar along the foot, and the second of two quick presses answers nothing.
 */
export const FullyHealed: Story = {
  args: {} as never,
  render: () => (
    <Phone>
      <InsetCard
        backTo="Mascoma Lake"
        onClose={fn()}
        returnKey="story"
        label="Hazard"
        foot={thumbs}
      >
        <HazardPanelView data={HAZARD_THIN} onVerdict={verdict} />
      </InsetCard>
    </Phone>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    verdict.mockClear();
    const sheet = await sheetAtRest();
    const q = within(sheet);
    const foot = must(sheet.querySelector<HTMLElement>('[data-slot="inset-card-foot"]'));
    const row = q.getByRole('button', { name: /^Fully healed/ });
    // All the way up, which is where a page this long is read: a press on it brings it there.
    await userEvent.click(q.getByText(/^Seen this recently/));
    await waitFor(() => expect(sheet.getBoundingClientRect().top).toBeLessThan(150));
    await sheetAtRest();
    await expect(foot.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    row.scrollIntoView({ block: 'end' });
    await expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      foot.getBoundingClientRect().top + 1,
    );
    await userEvent.dblClick(row);
    const yes = await q.findByRole('button', { name: 'Yes, I don’t see it anymore' });
    const no = q.getByRole('button', { name: 'Cancel' });
    await waitFor(() => {
      for (const answer of [yes, no]) {
        const box = answer.getBoundingClientRect();
        expect(box.bottom).toBeLessThanOrEqual(
          Math.min(foot.getBoundingClientRect().top, window.innerHeight),
        );
        const under = document.elementFromPoint(box.left + box.width / 2, box.top + 4);
        expect(answer.contains(under)).toBe(true);
      }
    });
    await expect(verdict).not.toHaveBeenCalled();
    await userEvent.click(yes);
    await expect(verdict).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await userEvent.click(yes);
    await expect(verdict).toHaveBeenCalledExactlyOnceWith('fully_healed');
  },
};
