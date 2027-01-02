import { Dialog } from '@base-ui/react/dialog';
import { ACCESS_KEPT_BACK_STAFF, ACCESS_KEPT_BACK_WITH_LINE } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { must, phoneScreen } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { REPORT_PAT } from './panelFixtures';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { StoryRouter } from './storyRouter';

/** What a report says of getting on, after its author's own words and never over them. */
const meta = {
  title: 'Skater/Panels/A report’s Getting there',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LINE = 'The pull-off past the bridge, on the left. Room for two cars.';
const KINDS: Record<string, Pick<ReportPanelData, 'access' | 'accessKeptBack'>> = {
  'A listed launch': { access: REPORT_PAT.access },
  'A put-in from reports': {
    access: { found: [], notes: [], gotOn: 'Got on at North side launch' },
  },
  'A spot placed by hand': { access: { found: [], notes: [LINE] } },
  'Kept back, to its author': {
    access: { found: [], notes: [LINE] },
    accessKeptBack: true,
  },
  'Kept back, to staff': { access: { found: [], notes: [LINE], hidden: ACCESS_KEPT_BACK_STAFF } },
  'Kept back, to anybody else': { access: null },
};

const Reports = () => (
  <StoryRouter>
    <div className="flex flex-wrap items-start gap-(--space-5_5) p-(--space-4)">
      {Object.entries(KINDS).map(([name, access]) => (
        <section
          key={name}
          aria-label={name}
          className="flex w-full max-w-[22rem] flex-col gap-(--space-4_5)"
        >
          <Dialog.Root open modal={false}>
            <ReportPanelView
              data={{
                ...REPORT_PAT,
                iceTypes: [],
                surfaceTags: [],
                hazards: [],
                photos: [],
                thickness: [],
                snow: null,
                notes: 'We were four, and nobody else was out.',
                ...access,
              }}
            />
          </Dialog.Root>
        </section>
      ))}
    </div>
  </StoryRouter>
);

async function expectPlaced(root: HTMLElement) {
  const at = (name: string) => within(root).getByRole('region', { name });
  for (const name of Object.keys(KINDS)) {
    const report = at(name);
    const heading = within(report).queryByRole('heading', { name: 'Getting there' });
    if (name === 'Kept back, to anybody else') {
      await expect(heading).toBeNull();
      continue;
    }
    const top = must(heading).getBoundingClientRect().top;
    for (const words of [
      must(report.querySelector('[data-slot="report-words"]')),
      within(report).getByText('We were four, and nobody else was out.'),
    ])
      await expect(words.getBoundingClientRect().bottom).toBeLessThan(top);
    await expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth + 1);
  }
  await expect(within(at('A spot placed by hand')).getByText(LINE)).toBeVisible();
  await expect(
    within(at('Kept back, to its author')).getByText(ACCESS_KEPT_BACK_WITH_LINE),
  ).toBeVisible();
  await expect(within(at('Kept back, to staff')).getByText(ACCESS_KEPT_BACK_STAFF)).toBeVisible();
}

export const EachWay: Story = {
  render: () => <SkaterPair>{() => <Reports />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await expectPlaced(quad);
  },
};

export const EachWayOnAPhone: Story = {
  tags: ['!dev'],
  render: () => <Reports />,
  play: async ({ canvasElement }) => {
    await phoneScreen(360, 640);
    await expectPlaced(canvasElement);
  },
};
