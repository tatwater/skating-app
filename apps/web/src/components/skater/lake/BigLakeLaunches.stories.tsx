import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Section } from '@/components/kit/section-slug';
import { laptopScreen, must, phoneScreen } from '@/components/kit/storyKit';
import { MapMarksLayer } from '../map/MapMarksLayer';
import { MapStill, type StillView } from '../map/mapStill';
import { StoryRouter } from '../panels/storyRouter';
import { ConsoleModeProvider } from '../sheet/ConsoleMode';
import { PinChoices } from '../sheet/PinChoices';
import { PutInCard } from './access/AccessViews';
import type { PutInCardModel } from './access/accessModel';
import { BIG_LAKE_LAUNCHES, BIG_LAKE_NAMES, BIG_LAKE_RING } from './access/bigLakeFixture';

/**
 * **One name for a launch, wherever it's said** (D756): the lake's list, its map and the report's chips, on a
 * lake with thirty-seven of them. Nobody named most of these, and no two are called the same.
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
const launches = BIG_LAKE_LAUNCHES.map(({ id, coord }) => ({
  id,
  coord,
  name: BIG_LAKE_NAMES.get(id) ?? '',
  kind: 'putIn' as const,
}));

const card = ({ id, name }: (typeof launches)[number], i: number): PutInCardModel => ({
  id,
  name,
  recommended: i === 0,
  sub: 'Shore put-in',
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

function BigLake({ view }: { view: StillView }) {
  return (
    <StoryRouter>
      <ConsoleModeProvider instrument>
        <div className="flex flex-wrap items-start gap-(--space-5_5) bg-bg p-(--space-4)">
          <MapStill
            mode="light"
            view={view}
            water={[{ rings: [[...BIG_LAKE_RING]], selected: true }]}
          >
            {(map) => (
              <MapMarksLayer
                map={map}
                labels={[]}
                putIns={launches.map(({ id, coord, name }) => ({
                  id,
                  name,
                  ...coord,
                  opens: true,
                  // One only skaters' reports know of.
                  ...(id === 'l20' ? { fromReports: true } : {}),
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
                pins={launches}
                body={null}
                by={undefined}
                chosenId="l35"
                onChoose={fn()}
                pointable={false}
              />
            </Section>
            <Section title="Put-ins" level={2} count={launches.length}>
              {launches.map((launch, i) => (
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
async function expectOneName(root: HTMLElement) {
  const q = within(root);
  const said = launches.map(({ name }) => name);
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
  for (const { name } of launches) await expect(name).not.toMatch(/side launch|\d/);
}

/** The plate is on ground nothing shows through, in either mode: a hazard under it blurred its words. */
const expectSolid = async (plate: HTMLElement) => {
  const pen = must(document.createElement('canvas').getContext('2d'));
  pen.fillStyle = getComputedStyle(plate).backgroundColor;
  pen.fillRect(0, 0, 1, 1);
  await expect(pen.getImageData(0, 0, 1, 1).data[3]).toBe(255);
};
const plateOf = (root: HTMLElement) =>
  waitFor(() => must(root.querySelector<HTMLElement>('[data-slot="map-hover-plate"]')));

export const OnALaptop: Story = {
  render: () => <BigLake view={{ bounds: [...BOUNDS], width: 860, height: 820 }} />,
  play: async ({ canvasElement }) => {
    await laptopScreen();
    await expectOneName(canvasElement);
    await userEvent.hover(
      within(canvasElement).getByRole('img', { name: 'Put-in: Roberts Cove launch, northwest' }),
    );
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
