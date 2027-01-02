import { NO_KNOWN_HAZARDS_SHORT } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { FIVE } from '../../kit/photoFixtures';
import {
  drawnLines,
  expectNotBySafe,
  faceLoaded,
  laptopScreen,
  must,
  phoneScreen,
  realKeyboard,
  realPointer,
  realTouch,
  settled,
} from '../../kit/storyKit';
import { LatestFrame } from '../latest/LatestFrame';
import { SkaterFrame } from '../SkaterFrame';
import { OfflinePlate } from '../SystemScreens';
import { pairQuads, SkaterPair } from '../storySupport';
import { FlagDialogView } from './FlagDialogView';
import { PanelDrawer, PanelDrawerHost } from './PanelDrawer';
import { REPORT_PAT, REPORT_THIN } from './panelFixtures';
import {
  CROWDED_LAKES,
  PICTURE_DRAWN,
  PICTURE_FEATURES,
  PICTURE_HAZARDS,
  PICTURE_READ,
  PICTURE_WATER,
  pictureHazard,
  spotAt,
  toldBy,
  whereSomeoneWentThrough,
} from './pictureFixtures';
import { LOADING_MAP, NOT_ON_THE_MAP, PART_OF_LAKE } from './pictureModel';
import { RatingsRowView } from './RatingsRow';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { HAZARDS_NOW, NO_SIGNAL, type PictureDrawn, ReportPictureView } from './ReportPicture';
import { photosOverlay } from './reportMap';
import { StoryRouter } from './storyRouter';

/**
 * A report open over Latest, with its map as a picture under the lake's row: the lake, every hazard known on
 * it, the report's track and its numbered photos. The whole of it is one link to the full map, and a wheel or
 * a finger over it scrolls the report.
 */
const meta = {
  title: 'Skater/Panels/A report’s map over Latest',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PAT: ReportPanelData = {
  ...REPORT_PAT,
  title: 'Mascoma South · Mascoma Lake',
  credit: 'Garmin fēnix 8',
  lake: {
    bodyId: 'w1',
    others: '3 more known hazards on Mascoma Lake',
    accident: null,
  },
};

type Picture = Parameters<typeof ReportPictureView>[0];
/** What the report tells of hazards is never a story's to say: it's the card's own list ({@link toldBy}). */
type Shown = Partial<Omit<Picture, 'drawn'>> & {
  drawn?:
    | (Omit<NonNullable<Picture['drawn']>, 'told' | 'features'> & {
        features?: PictureDrawn['features'];
      })
    | undefined;
};

const Foot = () => (
  <>
    <RatingsRowView helpful={2} mine={null} canRate pending={false} onRate={() => {}} />
    <span className="ml-auto">
      <FlagDialogView target="report" onSubmit={async () => {}} />
    </span>
  </>
);

function Sheet(props: Shown & { data?: ReportPanelData }) {
  const { data: report = PAT, drawn: given, ...over } = props;
  // A lake with no hazard has no more of them either: the page counts both by one rule.
  const data =
    over.hazards?.length === 0 && report.lake != null
      ? { ...report, lake: { ...report.lake, others: null } }
      : report;
  const drawn = 'drawn' in props ? given : PICTURE_DRAWN;
  return (
    <PanelDrawer
      backTo="Latest"
      onClose={() => {}}
      returnKey="story"
      label="Report"
      foot={<Foot />}
    >
      <ReportPanelView
        data={data}
        picture={
          <ReportPictureView
            reportId="r1"
            over="Latest"
            lake="Mascoma Lake"
            water={PICTURE_WATER}
            drawn={drawn && { features: [], ...drawn, told: toldBy(data) }}
            hazards={PICTURE_HAZARDS}
            {...over}
          />
        }
      />
    </PanelDrawer>
  );
}

function Open(props: Parameters<typeof Sheet>[0]) {
  return (
    <StoryRouter>
      <PanelDrawerHost
        className="h-full min-h-0 w-full overflow-hidden"
        drawer={<Sheet {...props} />}
      >
        <div />
      </PanelDrawerHost>
    </StoryRouter>
  );
}

const pictureIn = async (root: HTMLElement) => {
  await waitFor(() => expect(root.querySelector('[data-slot="picture-water"]')).not.toBeNull());
  return must(root.querySelector<HTMLElement>('[data-slot="report-picture"]'));
};

/** A skate a watch recorded: it's named once, beside whoever skated it, in view with the whole map. */
export const FromAWatch: Story = {
  render: () => <SkaterPair height="52rem">{() => <Open />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(picture).toHaveAccessibleName(
        'Map of Mascoma Lake: 4 hazards known now, 3 photos, Pat’s track. Open the full map',
      );
      await expect(picture).toHaveAttribute('href', '/report/r1');
      const credit = within(quad).getByText('Garmin fēnix 8');
      await expect(quad.querySelector('[data-slot="report-byline"]')).toContainElement(credit);
      const body = must(quad.querySelector('[data-slot="panel-drawer-body"]'));
      await expect(picture.getBoundingClientRect().bottom).toBeLessThan(
        body.getBoundingClientRect().bottom,
      );
      // Inside the card's edges, and every mark inside the map.
      const map = must(picture.querySelector('[data-slot="report-picture-map"]'));
      const box = map.getBoundingClientRect();
      for (const mark of picture.querySelectorAll(
        '[data-slot="hazard-mark"] > rect, [data-slot="photo-pin-mark"] > circle',
      )) {
        const { left, right, top, bottom } = mark.getBoundingClientRect();
        await expect(left >= box.left && right <= box.right).toBe(true);
        await expect(top >= box.top && bottom <= box.bottom).toBe(true);
      }
      await expect(body.scrollWidth).toBe(body.clientWidth);
    }
  },
};

/** The put-in was kept back, so the line isn't the whole skate. It says so in the room it already has. */
export const EndsHidden: Story = {
  render: () => (
    <SkaterPair height="52rem">
      {() => <Open drawn={{ ...PICTURE_DRAWN, trackClipped: true }} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const key = within(await pictureIn(quad)).getByText('Pat’s track · ends hidden');
      await expect(key.getBoundingClientRect().height).toBeLessThan(12);
      const row = must(key.closest<HTMLElement>('[data-slot="report-picture-key"]'));
      await expect(row.offsetHeight).toBe(parseFloat(getComputedStyle(row).minHeight));
    }
  },
};

/** Two photos at one end of the lake, and nothing else: it goes in to them, and counts what that leaves out. */
const CLOSE: Shown = {
  drawn: {
    track: null,
    photos: photosOverlay('r1', [
      { photoId: 'a', coord: { lat: 43.6435, lng: -72.1735 }, thumbUrl: 'a' },
      { photoId: 'b', coord: { lat: 43.6419, lng: -72.1703 }, thumbUrl: 'b' },
    ]),
    trackKey: null,
  },
};

export const GoneInClose: Story = {
  render: () => (
    <SkaterPair height="44rem">{() => <Open data={REPORT_PAT} {...CLOSE} />}</SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(
        within(picture).getByText('3 more known hazards are outside this picture'),
      ).toBeVisible();
      await expect(picture).toHaveAccessibleName(
        'Map of part of Mascoma Lake: 1 hazard known now, 2 photos. 3 more known hazards are outside this picture. Open the full map',
      );
    }
  },
};

/** What's around the report couldn't be read: its page says there may be more hazards, and so does the picture. */
export const MayBeMore: Story = {
  render: () => (
    <SkaterPair height="52rem">
      {() => (
        <Open
          data={{
            ...PAT,
            lake: {
              bodyId: 'w1',
              others: 'There may be more known hazards on Mascoma Lake',
              accident: null,
            },
          }}
          drawn={{ ...PICTURE_DRAWN, unsure: true }}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(within(picture).getByText('There may be more known hazards')).toBeVisible();
    }
  },
};

const READ: ReportPanelData = {
  ...PAT,
  thinIce: { underTwo: true, throughout: false, found: '1.5″' },
  thickness: [
    { words: '4″ (measured), north end', mark: { letter: 'A', thin: false } },
    { words: '1.5″ (measured), near the inlet', mark: { letter: 'B', thin: true } },
    { words: '3″ (estimated), near the inlet', mark: { letter: 'C', thin: false } },
    { words: '5″+ (measured)', mark: { letter: 'D', thin: false } },
    { words: '6″ (told by someone else), the east side', mark: null },
  ],
  thicknessTested: '5 readings',
};

/** Where the ice was measured: a plate at each spot, two taken at one hole on one, the thin one in the warning's color. */
export const WhereItWasMeasured: Story = {
  render: () => (
    <SkaterPair height="76rem">{() => <Open data={READ} drawn={PICTURE_READ} />}</SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(picture).toHaveAccessibleName(/3 photos, 4 thickness readings,/);
      // The warning is over the picture, and a little apart from it: two things, not one.
      const warning = must(quad.querySelector('[data-attr="thin-ice-banner"]'));
      await expect(warning.nextElementSibling).toBe(picture);
      await expect(
        picture.getBoundingClientRect().top - warning.getBoundingClientRect().bottom,
      ).toBe(8);
      const box = must(
        picture.querySelector('[data-slot="report-picture-map"]'),
      ).getBoundingClientRect();
      // Whole, as they're drawn and not only as they were worked out.
      for (const plate of picture.querySelectorAll('[data-slot="reading-tag"] > span')) {
        const { left, right, top, bottom } = plate.getBoundingClientRect();
        await expect(left >= box.left && right <= box.right).toBe(true);
        await expect(top >= box.top && bottom <= box.bottom).toBe(true);
      }
      // A hazard is over a plate wherever they meet.
      const plates = must([...picture.querySelectorAll('[data-slot="reading-tag"]')].at(-1));
      const hazard = must(picture.querySelector('[data-slot="hazard-mark"]'));
      await expect(plates.compareDocumentPosition(hazard)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  },
};

const meet = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Every photo's number can be read: nothing drawn over the photos is over one, nor is another number. */
async function numbersShow(picture: Element) {
  const boxes = (selector: string) =>
    [...picture.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
  const numbers = boxes('[data-slot="photo-pin-mark"] > text');
  const over = boxes(
    '[data-slot="hazard-mark"] > rect, [data-slot="reading-tag"] > span, [data-slot="reading-letter-dot"] > b, [data-slot="reading-dot"]',
  );
  for (const number of numbers)
    for (const other of [...over, ...numbers])
      if (other !== number) await expect(meet(number, other)).toBe(false);
  return [...picture.querySelectorAll('[data-slot="photo-pin-mark"] > text')].map(
    (el) => el.textContent,
  );
}

/**
 * Photos where something else is: one under a hazard, two that would hide each other, and one on the spot where the
 * ice was measured. Each number can be read, and a stem goes back to where the photo was taken.
 */
export const PhotosUnderOtherMarks: Story = {
  render: () => (
    <SkaterPair height="48rem">
      {() => {
        const { water, hazards, ...drawn } = CROWDED_LAKES.photos;
        return (
          <Open
            data={{ ...READ, thinIce: null }}
            water={water}
            hazards={hazards}
            drawn={{ ...drawn, trackKey: null }}
          />
        );
      }}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      const numbers = await numbersShow(picture);
      await expect([...numbers].sort()).toEqual(['1', '2, 3', '4']);
      await expect(picture).toHaveAccessibleName(/4 photos/);
      await expect(picture.querySelectorAll('[data-slot="photo-stem"]').length).toBeGreaterThan(1);
    }
  },
};

/** Many marks close together: every figure is out from under the hazards, the thin one first. */
function crowdedLake(kind: keyof typeof CROWDED_LAKES): Story {
  const { water, hazards, readings = null, photos, listed = new Set() } = CROWDED_LAKES[kind];
  return {
    render: () => (
      <SkaterPair height="48rem">
        {() => (
          <Open
            data={{
              ...READ,
              thinIce:
                kind === 'narrow' || kind === 'full'
                  ? { underTwo: true, throughout: false, found: kind === 'full' ? '1.5″' : '1″' }
                  : null,
            }}
            water={water}
            hazards={hazards}
            drawn={{ track: null, photos, readings, listed, trackKey: null }}
          />
        )}
      </SkaterPair>
    ),
    play: async ({ canvasElement }) => {
      for (const quad of pairQuads(canvasElement)) {
        const picture = await pictureIn(quad);
        if (kind === 'narrow' || kind === 'broad')
          await expect(within(picture).getByText(PART_OF_LAKE)).toBeVisible();
        const boxes = (selector: string) =>
          [...picture.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
        const letters = boxes('[data-slot="reading-letter-dot"] > b');
        const plates = [...boxes('[data-slot="reading-tag"] > span'), ...letters];
        const marks = boxes('[data-slot="hazard-mark"] > rect');
        await expect(plates.length).toBeGreaterThan(kind === 'full' ? 1 : 3);
        await expect(letters.length > 0).toBe(kind === 'full');
        await expect(marks.length).toBeGreaterThan(2);
        for (const plate of plates)
          for (const other of [...marks, ...plates])
            if (other !== plate) await expect(meet(plate, other)).toBe(false);
        await numbersShow(picture);
      }
    },
  };
}
export const MarksClose: Story = crowdedLake('narrow');
export const MarksCloseOnABigLake: Story = crowdedLake('broad');
/** Small in a short strip: each figure is nearest the spot it was measured at. */
export const MarksCloseOnATallLake: Story = crowdedLake('tall');
/** Two readings between hazards have no room for a figure: their letters share a mark, and can be read. */
export const LettersAlone: Story = crowdedLake('full');

/** No hazard known, and none in the report: an empty map under *Good* could look clear, so it says what that doesn't mean. */
export const NoneKnown: Story = {
  render: () => (
    <SkaterPair height="48rem">
      {() => (
        <Open
          data={{ ...PAT, hazards: [] }}
          hazards={[]}
          drawn={{ ...PICTURE_DRAWN, trackClipped: true }}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      const line = must(picture.querySelector<HTMLElement>('[data-slot="report-picture-none"]'));
      await expect(line).toHaveTextContent(NO_KNOWN_HAZARDS_SHORT);
      await expect(line).toBeVisible();
      await expect(within(picture).queryByText(HAZARDS_NOW)).toBeNull();
      // In the room the row had from the start.
      const row = must(line.closest<HTMLElement>('[data-slot="report-picture-key"]'));
      await expect(row.offsetHeight).toBe(parseFloat(getComputedStyle(row).minHeight));
    }
  },
};

/** On a phone, and with the text at twice its size: no line of it says the ice is safe. */
export const NoneKnownOnAPhone: Story = {
  tags: ['!dev'],
  render: () => <Open data={{ ...PAT, hazards: [] }} hazards={[]} />,
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [390, 664],
    ] as const) {
      await phoneScreen(width, height);
      const picture = await pictureIn(canvasElement.ownerDocument.body);
      const line = must(picture.querySelector<HTMLElement>('[data-slot="report-picture-none"]'));
      await expect(drawnLines(line)).toEqual([
        'No known hazards on this lake.',
        'That does not mean the ice is safe.',
      ]);
      await expectNotBySafe(line, true);
    }
  },
};

/** The page's line on it is right over the map, and never with *No known hazards* under that. */
async function expectSaidOver(page: HTMLElement) {
  const picture = await pictureIn(page);
  const line = must(page.querySelector('[data-attr="accident-line"]')).getBoundingClientRect();
  await expect(line.height).toBeGreaterThan(0);
  const gap = picture.getBoundingClientRect().top - line.bottom;
  await expect(gap).toBeGreaterThanOrEqual(0);
  await expect(gap).toBeLessThanOrEqual(8);
  await expect(picture.querySelector('[data-slot="report-picture-none"]')).toBeNull();
  await expect(page).not.toHaveTextContent(/No known hazards/);
  return line;
}

/** No hazard is up, but someone went through there lately: what's said of it is over the map, and nothing under. */
export const SomeoneWentThrough: Story = {
  render: () => (
    <SkaterPair height="48rem">
      {() => <Open data={whereSomeoneWentThrough(PAT)} hazards={[]} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await expectSaidOver(quad);
  },
};

/** On a phone, before anybody scrolls, it's in view with as much of the map as is. */
export const SomeoneWentThroughOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="h-dvh w-full">
      <Open data={whereSomeoneWentThrough(PAT)} hazards={[]} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const page = canvasElement.ownerDocument.body;
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [390, 844],
    ] as const) {
      await phoneScreen(width, height);
      await settled(must(page.querySelector<HTMLElement>('[data-slot="panel-drawer"]')));
      const line = await expectSaidOver(page);
      const body = must(page.querySelector('[data-slot="panel-drawer-body"]'));
      const view = body.getBoundingClientRect();
      await expect(body.scrollTop).toBe(0);
      await expect(line.top).toBeGreaterThanOrEqual(view.top);
      await expect(line.bottom).toBeLessThanOrEqual(view.bottom);
    }
  },
};

/** The report lists a ridge that the lake's map doesn't have by now: that's what's said, never that none is known. */
export const OnlyInTheReport: Story = {
  render: () => <SkaterPair height="60rem">{() => <Open hazards={[]} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(within(quad).getByText('Pressure ridge')).toBeVisible();
      await expect(within(picture).getByText(NOT_ON_THE_MAP)).toBeVisible();
      await expect(quad).not.toHaveTextContent(/No known hazards|more known hazards/);
    }
  },
};

/** No hazard is up, but the lake has a spring: it's drawn, quietly, and said, and never that none is known. */
export const WeakEverySeason: Story = {
  render: () => (
    <SkaterPair height="48rem">
      {() => (
        <Open
          data={{ ...PAT, hazards: [] }}
          hazards={[]}
          drawn={{ ...PICTURE_DRAWN, features: PICTURE_FEATURES }}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(picture.querySelectorAll('[data-slot="picture-feature"]')).toHaveLength(2);
      await expect(
        within(picture).getByText('Weak every season: spring / current, bridge narrows'),
      ).toBeVisible();
      await expect(quad).not.toHaveTextContent(/No known hazards/);
    }
  },
};

/** Its hazards are still being read: it says so, in the room the picture will have. */
export const StillLoading: Story = {
  render: () => <SkaterPair height="44rem">{() => <Open hazards={undefined} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const words = await waitFor(() => within(quad).getByText(LOADING_MAP));
      await expect(words).toBeVisible();
      const picture = must(quad.querySelector('[data-slot="report-picture"]'));
      await expect(picture).toHaveAccessibleName(
        `Open the full map of Mascoma Lake. ${LOADING_MAP}`,
      );
      await expect(picture.querySelector('[data-slot="picture-water"]')).toBeNull();
    }
  },
};

/** Nothing drawn: the lake, and its hazards. */
export const TheLakeAlone: Story = {
  render: () => (
    <SkaterPair height="44rem">
      {() => <Open data={REPORT_THIN} drawn={{ track: null, photos: null, trackKey: null }} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement))
      await expect(await pictureIn(quad)).toHaveAccessibleName(
        'Map of Mascoma Lake: 4 hazards known now. Open the full map',
      );
  },
};

/** Several on one spot, somebody in the water at one of them, and a crossing called dicey. */
export const Crowded: Story = {
  render: () => (
    <SkaterPair height="44rem">
      {() => (
        <Open
          drawn={{ ...PICTURE_DRAWN, openHazardId: 'black-point' }}
          hazards={[
            ...PICTURE_HAZARDS,
            pictureHazard('n2', spotAt(-72.1568, 43.6321)),
            pictureHazard('n3', spotAt(-72.1561, 43.6325), { type: 'thin_ice' }),
            pictureHazard('dicey', spotAt(-72.1335, 43.6175), {
              type: 'ridge_crossing',
              healingState: 'healing_unsafe',
            }),
          ]}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const picture = await pictureIn(quad);
      await expect(picture.querySelector('[data-count="3"]')).not.toBeNull();
      await expect(picture).toHaveAccessibleName(/^Map of Mascoma Lake: 7 hazards known now,/);
    }
  },
};

/** Nothing to draw it from: the way to the full map, by itself. */
export const LinkAlone: Story = {
  render: () => <SkaterPair height="30rem">{() => <Open water={null} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement))
      await waitFor(() =>
        // By its slot: of the pair's two sheets, each is the whole page's, so one is out of reach.
        expect(must(quad.querySelector('[data-slot="report-picture"]'))).toHaveAccessibleName(
          'Open the full map of Mascoma Lake',
        ),
      );
  },
};

/** The signal went before its hazards came: it says so, in the room the picture will have. */
export const NoSignal: Story = {
  render: () => (
    <SkaterPair height="44rem">{() => <Open hazards={undefined} offline />}</SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const words = await waitFor(() => within(quad).getByText(NO_SIGNAL));
      await expect(words).toBeVisible();
      await expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
      const picture = must(quad.querySelector('[data-slot="report-picture"]'));
      await expect(picture).toHaveAccessibleName(`Open the full map of Mascoma Lake. ${NO_SIGNAL}`);
      await expect(picture.querySelector('[data-slot="picture-water"]')).toBeNull();
    }
  },
};

const SIGNAL = 'story-signal';

/** In the app's own frame: its bars, its tabs' room on a phone, and the list behind. */
function InApp({ overlay = null, children }: { overlay?: ReactNode; children: ReactNode }) {
  return (
    <StoryRouter>
      <SkaterFrame
        page="/latest"
        topBar={<div className="h-(--size-top) bg-panel" />}
        phoneChrome={<div className="h-13 bg-panel" />}
        overlay={overlay}
      >
        <LatestFrame
          filters={<p>Filters</p>}
          feed={<div className="h-[200rem]">The feed</div>}
          aside={<p>Wanted</p>}
          report={children}
        />
      </SkaterFrame>
    </StoryRouter>
  );
}

/** With its notice at the page's head while there's no signal. */
function WithSignal() {
  const [offline, setOffline] = useState(true);
  const [read, setRead] = useState(false);
  useEffect(() => {
    const turn = () => {
      setOffline((was) => !was);
      setRead(true);
    };
    window.addEventListener(SIGNAL, turn);
    return () => window.removeEventListener(SIGNAL, turn);
  }, []);
  return (
    <InApp
      overlay={
        offline ? (
          <OfflinePlate since={new Date(2027, 0, 16, 6, 10).getTime()} onRetry={() => false} />
        ) : null
      }
    >
      <Sheet {...(read ? {} : { hazards: undefined })} offline={offline} />
    </InApp>
  );
}

/**
 * What's being read under it holds still as the signal comes, with the picture, and as it goes, which leaves
 * the picture. A wheel or a finger over it then moves the report, and never the list behind.
 */
function signalComes(screen: () => Promise<void>, by: 'wheel' | 'finger'): Story {
  return {
    tags: ['!dev'],
    render: () => <WithSignal />,
    play: async ({ canvasElement }) => {
      await screen();
      const page = canvasElement.ownerDocument.body;
      const words = await within(page).findByText(NO_SIGNAL);
      await settled(must(page.querySelector<HTMLElement>('[data-slot="panel-drawer"]')));
      const body = must(page.querySelector<HTMLElement>('[data-slot="panel-drawer-body"]'));
      const list = must(page.querySelector('[data-slot="skater-page"]'));
      const plate = () => page.querySelector('[data-slot="offline-plate"]');
      await expect(words).toBeVisible();
      await expect(plate()).not.toBeNull();

      body.scrollTop = 120;
      const below = must(page.querySelector('[data-slot="report-words"]'));
      // In its own face: lines over it wrap anew when that lands.
      await faceLoaded(below);
      const was = below.getBoundingClientRect().top;
      const still = () => expect(Math.abs(below.getBoundingClientRect().top - was)).toBeLessThan(1);
      window.dispatchEvent(new Event(SIGNAL));
      const picture = await pictureIn(page);
      await waitFor(() => expect(plate()).toBeNull());
      await still();
      window.dispatchEvent(new Event(SIGNAL));
      await waitFor(() => expect(plate()).not.toBeNull());
      await still();
      await expect(picture.querySelector('[data-slot="picture-water"]')).not.toBeNull();
      await expect(within(page).queryByText(NO_SIGNAL)).toBeNull();

      body.scrollTop = 0;
      const map = must(picture.querySelector('[data-slot="report-picture-map"]'));
      if (by === 'finger') await realTouch().swipe(map, -120);
      else {
        const { left, top } = map.getBoundingClientRect();
        await realPointer().wheel({ x: left + 60, y: top + 60 }, 120);
      }
      await waitFor(() => expect(body.scrollTop).toBeGreaterThan(40));
      await expect(list.scrollTop).toBe(0);
    },
  };
}
export const SignalComes: Story = signalComes(() => laptopScreen(1280, 640), 'wheel');
export const SignalComesOnAPhone: Story = signalComes(() => phoneScreen(390, 700), 'finger');

const ARRIVES = 'story-arrives';

/**
 * Everything it draws comes late, as on a slow phone: when the story says so. A timer here started with the
 * page, and on a busy machine ran out before the story had looked at the page without it.
 */
function Slow(props: Parameters<typeof Open>[0]) {
  const [known, setKnown] = useState(false);
  // Listening by the time any of it is on the page.
  useLayoutEffect(() => {
    const arrive = () => setKnown(true);
    window.addEventListener(ARRIVES, arrive);
    return () => window.removeEventListener(ARRIVES, arrive);
  }, []);
  return <Open {...props} {...(known ? {} : { drawn: undefined, hazards: undefined })} />;
}

/** What's under it is where it will stay from the first frame, and a phone's finger over it scrolls the report. */
function onPhone(width: number, height: number, props: Parameters<typeof Open>[0] = {}): Story {
  return {
    tags: ['!dev'],
    render: () => (
      <div className="h-dvh w-full">
        <Slow {...props} />
      </div>
    ),
    play: async ({ canvasElement }) => {
      await phoneScreen(width, height);
      const page = canvasElement.ownerDocument.body;
      const words = await waitFor(() =>
        must(page.querySelector<HTMLElement>('[data-slot="report-words"]')),
      );
      const body = must(page.querySelector<HTMLElement>('[data-slot="panel-drawer-body"]'));
      // Within the sheet: it may still be sliding in.
      const down = () => words.getBoundingClientRect().top - body.getBoundingClientRect().top;
      // In its own face: lines over it wrap anew when that lands.
      await faceLoaded(words);
      const before = down();
      await expect(page.querySelector('[data-slot="picture-water"]')).toBeNull();
      window.dispatchEvent(new Event(ARRIVES));
      const picture = await pictureIn(page);
      await expect(down()).toBe(before);
      await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      await realTouch().swipe(
        must(picture.querySelector('[data-slot="report-picture-map"]')),
        -120,
      );
      await waitFor(() => expect(body.scrollTop).toBeGreaterThan(40));
    },
  };
}
export const Phone390: Story = onPhone(390, 844);
export const Phone360: Story = onPhone(360, 640);
export const MeasuredPhone390: Story = onPhone(390, 844, { data: READ, drawn: PICTURE_READ });

/** A mouse over it: the hand, the lit words, and a wheel that's the report's. */
export const Pointed: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="h-dvh w-full">
      <Open />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const page = canvasElement.ownerDocument.body;
    const picture = await pictureIn(page);
    await realPointer().hover(picture);
    await expect(getComputedStyle(picture).cursor).toBe('pointer');
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
    must(picture.querySelector('[data-slot="hazard-mark"]')).dispatchEvent(wheel);
    await expect(wheel.defaultPrevented).toBe(false);
    // By a key, its ring is whole: inside the card's edges.
    await realPointer().park();
    must(page.querySelector<HTMLElement>('[data-attr="report-author"]')).focus();
    await realKeyboard().press('{Tab}');
    await expect(picture).toHaveFocus();
    const ring = must(picture.lastElementChild).getBoundingClientRect();
    await expect(ring.width).toBe(picture.getBoundingClientRect().width);
    await expect(ring.height).toBeGreaterThan(100);
  },
};

const { postTitle: _untitled, ...UNTITLED } = REPORT_PAT;
const PLAIN: ReportPanelData = {
  ...UNTITLED,
  title: 'Mascoma Lake',
  photos: [],
  lake: PAT.lake ?? null,
};

/** The longest head: a lake and a title of two lines each, and the warning. */
const LONG: ReportPanelData = {
  ...READ,
  postTitle: 'Black ice from the launch to the islands, and soft by the inlet',
};

const inApp = (data: ReportPanelData, over: Shown = {}): Story => ({
  tags: ['!dev'],
  render: () => (
    <InApp>
      <Sheet data={data} {...over} />
    </InApp>
  ),
});

/** **What shows before anybody scrolls** (D693): who, their title, the warning, the map whole, and their words begun. */
export const FirstLook: Story = {
  ...inApp(LONG, { drawn: PICTURE_READ }),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const page = canvasElement.ownerDocument.body;
    await pictureIn(page);
    await settled(must(page.querySelector<HTMLElement>('[data-slot="panel-drawer"]')));
    const body = must(page.querySelector('[data-slot="panel-drawer-body"]'));
    const { top, bottom } = body.getBoundingClientRect();
    const words = must(page.querySelector('[data-slot="report-words"]'));
    const line = parseFloat(getComputedStyle(words).lineHeight);
    await expect(words.getBoundingClientRect().top + 2 * line).toBeLessThanOrEqual(bottom);
    await expect(
      must(page.querySelector('[data-slot="report-title"]')).getClientRects()[0]?.height,
    ).toBeGreaterThan(40);
    // The watch is named once, and in view with the map.
    const credits = within(page).getAllByText('Garmin fēnix 8');
    await expect(credits).toHaveLength(1);
    await expect(must(credits[0]).getBoundingClientRect().top).toBeGreaterThanOrEqual(top);
  },
};

/** A photo opened from the report covers its map, marks and all, and the report is there again after it. */
export const UnderAPhoto: Story = {
  ...inApp({
    ...REPORT_PAT,
    photos: FIVE.slice(0, 1).map(({ id, src, thumb }) => ({
      photoId: id,
      url: src ?? thumb,
      thumbUrl: thumb,
    })),
  }),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const page = canvasElement.ownerDocument.body;
    const picture = await pictureIn(page);
    await settled(must(page.querySelector<HTMLElement>('[data-slot="panel-drawer"]')));
    const { left, top, width, height } = picture.getBoundingClientRect();
    const onTop = () =>
      must(page.ownerDocument.elementFromPoint(left + width / 2, top + height / 2));
    await expect(picture).toContainElement(onTop() as HTMLElement);
    within(page)
      .getByRole('button', { name: /^Open photo/ })
      .click();
    await waitFor(() => expect(page.querySelector('[data-slot="photo-viewer"]')).not.toBeNull());
    await expect(must(page.querySelector('[data-slot="panel-drawer"]'))).not.toContainElement(
      onTop() as HTMLElement,
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.querySelector('[data-slot="photo-viewer"]')).toBeNull());
    await waitFor(() => expect(picture).toContainElement(onTop() as HTMLElement));
  },
};

/** With no title, no track and no warning. */
export const Plain: Story = inApp(PLAIN, { drawn: { track: null, photos: null, trackKey: null } });
