import { launchesHereWords, launchesNotOfferedWords } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Section } from '@/components/kit/section-slug';
import { laptopScreen, must, phoneScreen } from '@/components/kit/storyKit';
import { MapMarksLayer } from '../map/MapMarksLayer';
import { MapStill, type StillView } from '../map/mapStill';
import { StoryRouter } from '../panels/storyRouter';
import { ConsoleModeProvider } from '../sheet/ConsoleMode';
import { PinChoices } from '../sheet/PinChoices';
import { SheetHint } from '../sheet/SheetPanel';
import { PutInCard, PutInsOnMap } from './access/AccessViews';
import type { PutInCardModel } from './access/accessModel';
import { BIG_LAKE_LAUNCHES, BIG_LAKE_NAMES, BIG_LAKE_RING } from './access/bigLakeFixture';
import { LINED_LAKE_LAUNCHES, LINED_LAKE_NAMES, LINED_LAKE_RING } from './access/linedLakeFixture';

/**
 * **One name for a launch, wherever it's said** (D756): the lake's list, its map and the report's chips, on a
 * lake with thirty-seven of them, and on one lined with docks. Nobody named most of these, and no two are
 * called the same.
 */
const meta = {
  title: 'Skater/Launches on a big lake',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const BOUNDS = [-71.52, 43.45, -71.18, 43.76] as const;
type Launch = { id: string; coord: { lat: number; lng: number }; name: string; kind: 'putIn' };
const named = (
  launches: readonly { id: string; coord: Launch['coord'] }[],
  names: ReadonlyMap<string, string>,
): Launch[] =>
  launches.map(({ id, coord }) => ({ id, coord, name: names.get(id) ?? '', kind: 'putIn' }));
const launches = named(BIG_LAKE_LAUNCHES, BIG_LAKE_NAMES);
const LINED = named(LINED_LAKE_LAUNCHES, LINED_LAKE_NAMES);
/** One that stands for the two beside it as well. */
const TOGETHER = 'd4';
const MORE = 12;

const card = ({ id, name }: Launch, i: number): PutInCardModel => ({
  id,
  name,
  recommended: i === 0,
  sub:
    id === TOGETHER ? `Shore put-in · ${launchesHereWords({ launchesHere: 3 })}` : 'Shore put-in',
  lede: null,
  hikeIn: false,
  approach: null,
  posted: [],
  here: null,
  alerts: [],
  stored: true,
  directions: {
    href: 'https://maps.example.com',
    target: 'put_in',
    label: 'Directions to the put-in',
    tip: 'Opens the map app with this put-in as the destination',
  },
});

function BigLake({
  view,
  of = launches,
  ring = BIG_LAKE_RING,
  chosenId = 'l35',
  leftOut,
}: {
  view: StillView;
  of?: readonly Launch[];
  ring?: typeof BIG_LAKE_RING;
  chosenId?: string;
  leftOut?: number;
}) {
  const notOffered = launchesNotOfferedWords(leftOut);
  return (
    <StoryRouter>
      <ConsoleModeProvider instrument>
        <div className="flex flex-wrap items-start gap-(--space-5_5) bg-bg p-(--space-4)">
          <MapStill mode="light" view={view} water={[{ rings: [[...ring]], selected: true }]}>
            {(map) => (
              <MapMarksLayer
                map={map}
                labels={[]}
                putIns={of.map(({ id, coord, name }) => ({
                  id,
                  name,
                  ...coord,
                  opens: true,
                  // One only skaters' reports know of.
                  ...(id === 'l20' ? { fromReports: true } : {}),
                  ...(id === TOGETHER
                    ? { together: launchesHereWords({ launchesHere: 3 }) ?? '' }
                    : {}),
                }))}
                hazards={[]}
                onOpenHazard={fn()}
                onChooseHazard={fn()}
              />
            )}
          </MapStill>
          <div className="flex w-full max-w-[24rem] flex-col gap-(--space-5_5)">
            <Section title="Where did you get on?" level={2}>
              <PinChoices
                what="launch"
                pins={of}
                body={null}
                by={undefined}
                chosenId={chosenId}
                onChoose={fn()}
                pointable={false}
              />
              {notOffered !== undefined && <SheetHint>{notOffered}</SheetHint>}
            </Section>
            <Section title="Put-ins" level={2} count={of.length}>
              <PutInsOnMap leftOut={leftOut} />
              {of.map((launch, i) => (
                <PutInCard
                  key={launch.id}
                  card={card(launch, i)}
                  problem={null}
                  alerts={null}
                  photos={null}
                  onDirections={fn()}
                />
              ))}
            </Section>
          </div>
        </div>
      </ConsoleModeProvider>
    </StoryRouter>
  );
}

/** Each launch's name as the list, the map and the chips have it: the same, and nobody else's. */
async function expectOneName(root: HTMLElement, of = launches) {
  const q = within(root);
  const said = of.map(({ name }) => name);
  await expect(new Set(said).size).toBe(said.length);
  const cards = q.getAllByRole('article').map((el) => el.getAttribute('aria-label'));
  await expect(cards).toEqual(said);
  const marks = [...root.querySelectorAll('[data-slot="put-in"]')].map((el) =>
    el.getAttribute('aria-label')?.replace('Put-in: ', ''),
  );
  await expect(marks).toEqual(said);
  for (const chip of root.querySelectorAll<HTMLElement>('[data-attr="sheet-chip"]')) {
    await expect(said).toContain(chip.textContent);
    await expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth + 1);
  }
  // Never a count of them, or one way on another.
  for (const name of said) await expect(name).not.toMatch(/\d|side launch, (?!by )/);
}

/** The plate is on ground nothing shows through, in either mode: a hazard under it blurred its words. */
const expectSolid = async (plate: HTMLElement) => {
  const pen = must(document.createElement('canvas').getContext('2d'));
  pen.fillStyle = getComputedStyle(plate).backgroundColor;
  pen.fillRect(0, 0, 1, 1);
  await expect(pen.getImageData(0, 0, 1, 1).data[3]).toBe(255);
};
/** What's drawn of a put-in's mark, which is all of it a mouse is on. */
const drawn = (root: HTMLElement, name: string) =>
  must(
    within(root)
      .getByRole('img', { name: `Put-in: ${name}` })
      .querySelector('rect'),
  );
const plateOf = (root: HTMLElement) =>
  waitFor(() => must(root.querySelector<HTMLElement>('[data-slot="map-hover-plate"]')));

export const OnALaptop: Story = {
  render: () => <BigLake view={{ bounds: [...BOUNDS], width: 860, height: 820 }} />,
  play: async ({ canvasElement }) => {
    await laptopScreen();
    await expectOneName(canvasElement);
    await userEvent.hover(drawn(canvasElement, 'Roberts Cove launch, northwest'));
    const plate = await plateOf(canvasElement);
    await expect(plate).toHaveTextContent('From skaters’ reports');
    await expectSolid(plate);
  },
};

export const OnAPhone: Story = {
  render: () => <BigLake view={{ bounds: [...BOUNDS], width: 358, height: 420 }} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await expectOneName(canvasElement);
    const pin = await waitFor(() =>
      within(canvasElement).getByRole('button', {
        name: 'Put-in: Nineteenmile Bay launch, by Nineteenmile Brook',
      }),
    );
    pin.click();
    const plate = await plateOf(canvasElement);
    await expect(plate).toHaveTextContent('Nineteenmile Bay launch, by Nineteenmile Brook');
    await expectSolid(plate);
  },
};

const LINED_BOUNDS = [-71.205, 43.232, -71.147, 43.264] as const;
const Lined = ({ view }: { view: Omit<StillView, 'bounds'> }) => (
  <BigLake
    view={{ bounds: [...LINED_BOUNDS], ...view }}
    of={LINED}
    ring={LINED_LAKE_RING}
    chosenId="d17"
    leftOut={MORE}
  />
);

/** Nothing near tells most of these apart, so each is counted from a place that has a name. */
export const LinedWithDocks: Story = {
  render: () => <Lined view={{ width: 860, height: 640 }} />,
  play: async ({ canvasElement }) => {
    await laptopScreen();
    await expectOneName(canvasElement, LINED);
    const c = within(canvasElement);
    await expect(c.getByText('12 more launches are on the map.')).toBeVisible();
    await expect(c.getByText(/^12 more launches aren’t in this list\./)).toBeVisible();
    await expect(c.getByText('Shore put-in · 3 launches here')).toBeInTheDocument();
    await userEvent.hover(drawn(canvasElement, 'Town Dock'));
    await expect(await plateOf(canvasElement)).toHaveTextContent('3 launches here');
  },
};

export const LinedWithDocksAPhone: Story = {
  render: () => <Lined view={{ width: 358, height: 300 }} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await expectOneName(canvasElement, LINED);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    (
      await waitFor(() => within(canvasElement).getByRole('button', { name: 'Put-in: Town Dock' }))
    ).click();
    await expect(await plateOf(canvasElement)).toHaveTextContent('3 launches here');
  },
};

/** Where two put-ins overlap, a mouse on the middle of either names that one, whichever is drawn over it. */
export const TwoThatOverlap: Story = {
  render: () => {
    const [a, b] = LINED.slice(0, 2).map((launch, i) => ({
      ...launch,
      coord: { lat: 43.248, lng: -71.18 + i * 0.001 },
    })) as [Launch, Launch];
    return <Overlapping of={[a, b]} />;
  },
  play: async ({ canvasElement }) => {
    await laptopScreen();
    const marks = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="put-in"]')];
    const [first, second] = marks.map((mark) => mark.getBoundingClientRect()) as [DOMRect, DOMRect];
    await expect(second.left - first.left).toBeLessThan(first.width);
    await expect(second.left - first.left).toBeGreaterThan(10);
    for (const [i, box] of [first, second].entries()) {
      const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      await expect(at?.closest('[data-slot="put-in"]')).toBe(marks[i]);
    }
  },
};

const Overlapping = ({ of }: { of: readonly Launch[] }) => (
  <MapStill mode="light" view={{ bounds: [...LINED_BOUNDS], width: 860, height: 640 }} water={[]}>
    {(map) => (
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={of.map(({ id, coord, name }) => ({ id, name, ...coord }))}
        hazards={[]}
        onOpenHazard={fn()}
        onChooseHazard={fn()}
      />
    )}
  </MapStill>
);
