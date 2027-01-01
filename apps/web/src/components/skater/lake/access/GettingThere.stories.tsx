import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Section } from '../../../kit/section-slug';
import { must, phoneScreen } from '../../../kit/storyKit';
import { InsetCard, PanelColumn } from '../../panels/InsetCard';
import { REPORT_PAT } from '../../panels/panelFixtures';
import { ReportPanelView } from '../../panels/ReportPanelView';
import { StoryRouter } from '../../panels/storyRouter';
import { TabStack } from '../ReportsTab';
import { AccessAlertBox, AccessFindings, PutInCard } from './AccessViews';
import { ACCESS_NOW, MASCOMA_ACCESS } from './accessFixtures';
import { type AccessData, putInCards } from './accessModel';

/**
 * What one report found together says its line once, whoever's boxes it's under, and a report whose put-in
 * was placed by hand says its own line there and nowhere else.
 */
const meta = {
  title: 'Skater/Getting there, said once',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const LINE = 'Plank is by the big pine, and the lot was cleared this morning.';
const [SNOWED] = MASCOMA_ACCESS.alerts;
const found = (id: string, reason: string, over: object = {}) => ({
  ...SNOWED,
  id,
  reason,
  createdAt: ACCESS_NOW - 3 * 3_600_000,
  confirmCount: 0,
  ...over,
});
const AT_LAUNCH = { targetType: 'put_in', putInId: 'beach', parkingAreaId: undefined };
const ACCESS = {
  ...MASCOMA_ACCESS,
  alerts: [
    found('plank', 'plank_needed', { ...AT_LAUNCH, note: LINE }),
    found('walk', 'walk_in', { ...AT_LAUNCH, note: LINE }),
    found('plowed', 'lot_plowed', { note: LINE }),
    // Somebody else's, two days before. Nothing in the other answers it.
    SNOWED,
  ],
} as unknown as AccessData;
const vote = fn();

function Beach() {
  const card = must(putInCards(ACCESS, 'web', ACCESS_NOW).find((c) => c.name === 'Shakoma Beach'));
  return (
    <div className="min-h-dvh max-w-[30rem] bg-bg p-(--space-4)">
      <TabStack>
        <Section title="Put-ins" level={2} count={1}>
          <PutInCard
            card={card}
            nowMs={ACCESS_NOW}
            problem={null}
            alerts={
              <AccessFindings alerts={card.alerts}>
                {(alert, noteBelow) => (
                  <AccessAlertBox
                    key={alert.id}
                    alert={alert}
                    noteBelow={noteBelow}
                    busy={false}
                    error={null}
                    onVote={(verdict) => vote(alert.id, verdict)}
                    onRetract={null}
                  />
                )}
              </AccessFindings>
            }
            photos={null}
            onDirections={() => {}}
          />
        </Section>
      </TabStack>
    </div>
  );
}

const said: Story['play'] = async ({ canvasElement }) => {
  const c = within(canvasElement);
  await expect(c.getAllByText(LINE)).toHaveLength(1);
  const box = (words: string) =>
    must(c.getByText(words).closest<HTMLElement>('[data-slot="access-alert"]'));
  const line = c.getByText(LINE).getBoundingClientRect();
  // Under the last of the three it's about, and over the one it isn't.
  for (const words of ['Plank needed', 'Walk in', 'Lot plowed'])
    await expect(box(words).getBoundingClientRect().bottom).toBeLessThanOrEqual(line.top);
  await expect(box('Snowed in').getBoundingClientRect().top).toBeGreaterThan(line.bottom);
  // A lot's plowing is as plain a note as a walk, never the color of a warning or of a yes.
  const edge = (words: string) => getComputedStyle(box(words)).borderLeftColor;
  await expect(edge('Lot plowed')).toBe(edge('Walk in'));
  await expect(edge('Lot plowed')).not.toBe(edge('Snowed in'));
  await userEvent.click(within(box('Lot plowed')).getByRole('button', { name: 'Still true' }));
  await expect(vote).toHaveBeenCalledExactlyOnceWith('plowed', 'still_blocked');
};

export const OneLineADesk: Story = {
  render: () => <Beach />,
  play: async (ctx) => {
    vote.mockClear();
    await said?.(ctx);
  },
};

export const OneLineAPhone: Story = {
  render: () => <Beach />,
  play: async (ctx) => {
    vote.mockClear();
    await phoneScreen(390, 844);
    await said?.(ctx);
  },
};

/** A put-in placed by hand: their line on the report, under the same heading a launch's findings have. */
export const TheirLineOnTheReport: Story = {
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <StoryRouter>
        <PanelColumn>
          <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Report">
            <ReportPanelView
              data={{
                ...REPORT_PAT,
                access: {
                  found: [],
                  notes: ['I parked at the pull-off north of the bridge and walked down.'],
                },
              }}
            />
          </InsetCard>
        </PanelColumn>
      </StoryRouter>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const line = within(canvasElement).getByText(/^I parked at the pull-off/);
    line.scrollIntoView({ block: 'center' });
    await expect(line).toBeVisible();
  },
};
