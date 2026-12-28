import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { InspectorFrame } from '../tabStoryFrame';
import { LotCard } from './LotCard';
import { BODY_ID, OFFICIAL_LOT, OSM_LOT } from './lotCardFixtures';
import { LOT_NAME_MAX, LOT_WORDS } from './lotCardModel';

/**
 * Boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot* and *| Lots | States*: the lot's inset card
 * over the Access tab, at the inspector's size. The lots and people are invented.
 */

const NOW = Date.UTC(2026, 10, 12, 12);

const meta = {
  title: 'Admin/Body/Access/Lot card',
  component: LotCard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    lot: OSM_LOT,
    bodyId: BODY_ID,
    now: NOW,
    timeZone: 'America/New_York',
    onBack: fn(),
    onSave: fn(async () => true),
    onRemove: fn(async () => true),
    onMove: fn(),
  },
  render: (args) => (
    <InspectorFrame>
      <LotCard {...args} />
    </InspectorFrame>
  ),
} satisfies Meta<typeof LotCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opened, nothing changed: Save rests until something does. */
export const Edit: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await expect(c.getByText('Edit a lot')).toBeVisible();
    await expect(c.getByText('At Mascoma Lake Boat Launch and Shakoma Beach')).toBeVisible();
    await expect(c.getByRole('button', { name: /Save/ })).toBeDisabled();
    await userEvent.click(c.getByRole('button', { name: 'Trail' }));
    await userEvent.click(c.getByRole('button', { name: /Save/ }));
    await expect(args.onSave).toHaveBeenCalled();
  },
};

/** Where it is, and *Move*, which hands the lot to the map; it rests while other changes wait. */
export const Move: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await expect(c.getByText('43.63073, -72.15730')).toBeVisible();
    await userEvent.click(c.getByRole('button', { name: 'Move' }));
    await expect(args.onMove).toHaveBeenCalledWith(OSM_LOT);
    await userEvent.click(c.getByRole('button', { name: 'Trail' }));
    await expect(c.getByRole('button', { name: 'Move' })).toBeDisabled();
    await expect(c.getByText(LOT_WORDS.moveFirst)).toBeVisible();
  },
};

/** An official lot serving three bodies: each can be taken out on its own. */
export const OfficialServingThree: Story = {
  args: { lot: OFFICIAL_LOT },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText(LOT_WORDS.manyServed)).toBeVisible();
    await expect(c.getByRole('button', { name: 'Stop serving Crystal Lake' })).toBeVisible();
  },
};

/**
 * A name past its length is said under the field as it's typed. The field holds the server's cap,
 * so the case is a lot whose stored name runs past it (an import's): kept through an edit around
 * it, and said once the edit changes it to another name still past the cap.
 */
export const NameTooLong: Story = {
  args: {
    lot: {
      ...OSM_LOT,
      name: 'x'.repeat(LOT_NAME_MAX + 4),
      expected: { ...OSM_LOT.expected, name: 'x'.repeat(LOT_NAME_MAX + 4) },
    },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.queryByText(/This one is/)).toBeNull();
    await userEvent.type(c.getByRole('textbox', { name: 'Name' }), '{Backspace}');
    await expect(c.getByText(`This one is ${LOT_NAME_MAX + 3}.`, { exact: false })).toBeVisible();
    await expect(c.getByRole('button', { name: /Save/ })).toBeDisabled();
  },
};

/** Removing: what it takes, the alert that leaves with it, and the reason it waits on. */
export const Remove: Story = {
  args: { lot: OFFICIAL_LOT },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Remove lot' }));
    await waitFor(() => expect(c.getByText('Remove a lot')).toBeVisible());
    await expect(c.getByText('It comes off the map on all 3 bodies it serves')).toBeVisible();
    await expect(c.getByText('Not plowed')).toBeVisible();
    await userEvent.type(c.getByRole('textbox'), 'Gated and posted no parking since September');
    await userEvent.click(c.getByRole('button', { name: /Remove lot/ }));
    await expect(args.onRemove).toHaveBeenCalled();
  },
};

/** A viewer who can't edit access: the same card, read-only. */
export const ReadOnly: Story = {
  args: { onSave: undefined, onRemove: undefined, onMove: undefined },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('A lot')).toBeVisible();
    await expect(c.queryByRole('button', { name: /Save/ })).toBeNull();
    await expect(c.getByRole('button', { name: 'Close' })).toBeVisible();
  },
};

/** The lot was taken off the map while the card was open. */
export const Hidden: Story = {
  args: { lot: { ...OSM_LOT, status: 'hidden' } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(LOT_WORDS.hidden)).toBeVisible();
  },
};
