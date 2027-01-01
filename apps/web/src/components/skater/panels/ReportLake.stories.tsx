import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { must, phoneScreen } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { StoryRouter } from './storyRouter';

/**
 * The lake under an open report: its name leads there, and so does the row below the head, one link for
 * each thing a reader wants next. Someone who went through the ice there, and the lake's other hazards,
 * are said above it.
 */
const meta = {
  title: 'Skater/Panels/The lake under a report',
  component: ReportPanelView,
  args: { data: REPORT_PAT },
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ReportPanelView>;

export default meta;
type Story = StoryObj<typeof meta>;

const PAT: ReportPanelData = {
  ...REPORT_PAT,
  title: 'Mascoma South · Mascoma Lake',
  lake: { bodyId: 'w1', subAreaId: 's1', others: null, accident: null },
};

/** Everything a lake can have to say at once. */
const PAT_BUSY: ReportPanelData = {
  ...PAT,
  lake: {
    bodyId: 'w1',
    subAreaId: 's1',
    others: '4 more known hazards on Mascoma Lake',
    accident: {
      reportId: 'r8',
      line: 'Someone went through the ice on Mascoma Lake on Dec 22.',
    },
  },
  thinIce: { markedBy: { name: 'Pat Lacasse' } },
  alsoMarked: 'Also marked by Pat Lacasse',
  hazards: [
    ...REPORT_PAT.hazards,
    {
      id: 'h2',
      label: 'Thin ice',
      detail: 'By the inlet · Reported today',
      called: 'Thin ice · By the inlet',
      also: true,
      too: 'Noreen marked it too',
    },
  ],
};

function Card({ data }: { data: ReportPanelData }) {
  return (
    <StoryRouter>
      <PanelColumn>
        <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Report">
          <ReportPanelView data={data} />
        </InsetCard>
      </PanelColumn>
    </StoryRouter>
  );
}

/** Where each of a card's links to its lake goes. */
async function checkLinks(card: HTMLElement) {
  const name = await within(card).findByRole('link', { name: 'Mascoma South · Mascoma Lake' });
  await expect(name).toHaveAttribute('href', '/water/w1?sub=s1');
  const row = within(card).getByRole('navigation', { name: 'More about this lake' });
  await expect(
    within(row)
      .getAllByRole('link')
      .map((a) => [a.textContent, a.getAttribute('href')]),
  ).toEqual([
    ['More reports', '/water/w1?tab=reports&sub=s1'],
    ['Weather', '/water/w1?tab=weather&sub=s1'],
    ['Getting there', '/water/w1?tab=access&sub=s1'],
  ]);
  return { name, row };
}

/** Nothing else to tell: the row alone, under the head and over whoever wrote it. */
export const TheWayOn: Story = {
  render: () => <SkaterPair height="60rem">{() => <Card data={PAT} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const { row } = await checkLinks(quad);
      const head = must(quad.querySelector<HTMLElement>('[data-slot="card-head"]'));
      const byline = must(quad.querySelector<HTMLElement>('[data-slot="report-byline"]'));
      const box = row.getBoundingClientRect();
      await expect(box.top).toBeGreaterThanOrEqual(head.getBoundingClientRect().bottom);
      await expect(box.bottom).toBeLessThan(byline.getBoundingClientRect().top);
      // It names no hazard, and says of none that there is none.
      await expect(quad.querySelector('[data-slot="report-lake"]')).not.toHaveTextContent(
        /hazard/i,
      );
    }
  },
};

/** An accident there, other people's hazards, and the author's own marks made apart from the report. */
export const WithMoreThere: Story = {
  render: () => <SkaterPair height="84rem">{() => <Card data={PAT_BUSY} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await checkLinks(quad);
      const lake = within(must(quad.querySelector<HTMLElement>('[data-slot="report-lake"]')));
      await expect(
        lake.getByRole('link', { name: '4 more known hazards on Mascoma Lake' }),
      ).toHaveAttribute('href', '/water/w1');
      await expect(lake.getByRole('link', { name: 'Read what happened' })).toHaveAttribute(
        'href',
        '/report/r8',
      );
      await expect(
        within(quad).getByRole('heading', { name: 'Also marked by Pat Lacasse' }),
      ).toBeVisible();
    }
  },
};

/** One line of links a thumb can hit, and nothing wider than the phone. */
async function checkPhone(canvasElement: HTMLElement) {
  const { row } = await checkLinks(canvasElement.ownerDocument.body);
  const links = [...row.querySelectorAll('a')].map((a) => a.getBoundingClientRect());
  for (const link of links) {
    // Measured on a card still rising, 44 can read 43.99997.
    await expect(link.height).toBeGreaterThanOrEqual(44 - 0.5);
    await expect(link.top).toBe(must(links[0]).top);
    await expect(link.right).toBeLessThanOrEqual(window.innerWidth);
  }
  await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
}

export const OnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <Card data={PAT_BUSY} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await checkPhone(canvasElement);
  },
};

export const OnASmallPhone: Story = {
  ...OnAPhone,
  play: async ({ canvasElement }) => {
    await phoneScreen(360, 640);
    await checkPhone(canvasElement);
  },
};
