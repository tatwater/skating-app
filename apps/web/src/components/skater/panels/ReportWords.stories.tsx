import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { StoryRouter } from './storyRouter';

/**
 * The words on an open report that say what they mean when pressed: by finger, mouse or keyboard, in one
 * plate that Esc or a press elsewhere puts away. A dotted rule marks them.
 */
const meta = {
  title: 'Skater/Panels/Words a report explains',
  component: ReportPanelView,
  args: { data: REPORT_PAT },
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ReportPanelView>;

export default meta;
type Story = StoryObj<typeof meta>;

const PAT: ReportPanelData = {
  ...REPORT_PAT,
  claims: { ...REPORT_PAT.claims, conflicting: true },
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

const plate = () => document.querySelector<HTMLElement>('[data-slot="info-tip-content"]');
const WHY = /Someone else rated this lake very differently.*has this mark too/;

/** *Conflicting reports*, pressed with a mouse: what conflicts, and never which to believe. */
export const Conflicting: Story = {
  render: () => <SkaterPair height="60rem">{() => <Card data={PAT} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const mark = await within(quad).findByRole('button', { name: 'Conflicting reports' });
      await userEvent.click(mark);
      await waitFor(() => expect(must(plate())).toHaveTextContent(WHY));
      await userEvent.click(mark);
      await waitFor(() => expect(plate()).toBeNull());
    }
  },
};

/** A tap on a small phone: the plate fits the screen, a tap elsewhere closes it, and the report stays. */
export const ConflictingOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <Card data={PAT} />
    </div>
  ),
  play: async () => {
    await phoneScreen(360, 640);
    await tap('Conflicting reports', WHY);
  },
};

/**
 * A finger on a report's word: what it says fits the screen, and a tap elsewhere puts it away. Tapped until
 * it answers: the page redraws as it becomes a phone's, and a card still rising takes no press
 * (`settled-presses`).
 */
async function tap(name: string, says: RegExp) {
  const word = () => within(document.body).getByRole('button', { name });
  await waitFor(
    async () => {
      if (plate() === null) {
        await userEvent.pointer([
          { keys: '[TouchA>]', target: word() },
          { keys: '[/TouchA]', target: word() },
        ]);
      }
      expect(must(plate())).toHaveTextContent(says);
    },
    { timeout: 5000, interval: 250 },
  );
  await waitFor(() => {
    const box = must(plate()).getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.top).toBeGreaterThanOrEqual(0);
  });
  await userEvent.click(must(document.querySelector<HTMLElement>('[data-slot="report-byline"]')));
  await waitFor(() => expect(plate()).toBeNull());
  await expect(word()).toBeVisible();
}
