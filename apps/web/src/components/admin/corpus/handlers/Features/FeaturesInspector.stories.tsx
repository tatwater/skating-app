import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { BOARD_PANE, pair, quads, STORY_ZONE, StoryPane } from '../CorpusInspectorStory';
import { type FeatureDecision, FeaturesInspector } from './FeaturesInspector';
import {
  FAIRLEE_DEMOTED,
  FAIRLEE_REFUSED,
  FEATURES_NOW,
  INLET,
  NORTH_COVE,
  SHAKER,
} from './featuresFixtures';
import type { FeatureItem } from './featuresModel';
import { StillFeatureMap } from './featuresStory';

/**
 * Board 4.10's inspector and the states a known feature can be in — on the map from a pattern with a
 * pin since, from a pin, drawn by hand, demoted (*Reactivate*), and refused — at the board's inspector
 * width in both modes, four-up. The real frame; the map band a still.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Known features',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const WIDTH = BOARD_PANE.width;

function Features({
  item,
  onDecide = async () => true,
}: {
  item: FeatureItem;
  onDecide?: (d: FeatureDecision) => Promise<boolean>;
}) {
  return (
    <StoryPane now={FEATURES_NOW} width={WIDTH}>
      {(pane) => (
        <FeaturesInspector
          item={item}
          locked={null}
          now={FEATURES_NOW}
          map={<StillFeatureMap item={item} width={WIDTH} />}
          bodyLink={<a href={`/admin/body/${item.body.id}?tab=hazards`}>Open in Body</a>}
          onDecide={onDecide}
          pending={null}
          pane={pane}
          timeZone={STORY_ZONE}
        />
      )}
    </StoryPane>
  );
}

const bar = (root: HTMLElement) =>
  must(
    [...root.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
  );

const decide = fn(async (_d: FeatureDecision) => true);

/** On the map from a pattern, a pin joined since: the chain, *Since then*, the note, *Demote*. */
export const FromAPattern: Story = {
  name: 'From a pattern, pins since',
  render: () => pair(() => <Features item={NORTH_COVE} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const pane = within(q);
      await expect(pane.getByText('5 pins from 4 people')).toBeVisible();
      await expect(pane.getByText(/1 more pin joined the pattern/)).toBeVisible();
      await expect(pane.getByText('Reported here in most late winters')).toBeVisible();
      await expect(within(bar(q)).getByRole('button', { name: /Demote/ })).toBeVisible();
      // Nothing runs sideways at the pane's width.
      const scroll = must(q.querySelector<HTMLElement>('[data-slot="features-handler"]'));
      await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
    }
    const first = must(quads(canvasElement)[0]);
    await userEvent.type(
      within(first).getByPlaceholderText('Why this should come off the map'),
      'A one-off',
    );
    await userEvent.click(within(bar(first)).getByRole('button', { name: /Demote/ }));
    await expect(decide).toHaveBeenCalledWith({ verb: 'demoteFeature', reason: 'A one-off' });
  },
};

/** From a pin, and one drawn by hand: what the chain says of each. */
export const FromAPinAndDrawn: Story = {
  name: 'From a pin; drawn by hand',
  render: () =>
    pair(() => (
      <div className="flex flex-col gap-(--space-5)">
        <Features item={INLET} />
        <Features item={SHAKER} />
      </div>
    )),
};

/** Demoted: who took it off and why, its optional reason and *Reactivate*. */
export const Demoted: Story = {
  render: () => pair(() => <Features item={FAIRLEE_DEMOTED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).getByText('Off the map')).toBeVisible();
      await expect(within(bar(q)).getByRole('button', { name: /Reactivate/ })).toBeVisible();
      await expect(within(q).queryByRole('button', { name: /Demote/ })).toBeNull();
    }
  },
};

/** Refused: its pattern promoted again since — no button, the reason said once. */
export const Refused: Story = {
  render: () => pair(() => <Features item={FAIRLEE_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).queryByRole('toolbar')).toBeNull();
      await expect(
        within(q).getAllByText(
          'This feature’s pattern has been promoted again since; demote that one first.',
        ),
      ).toHaveLength(1);
    }
  },
};

/** Every state, four-up. */
export const FourUp: Story = {
  name: 'Four-up',
  parameters: { fourUp: true },
  render: () => pair(() => <Features item={NORTH_COVE} />),
};
