import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { SkaterPair } from '../storySupport';
import { DeviceCredit } from './DeviceCredit';

/**
 * The device a watch recorded a skate on, beside its author wherever the skate is shown: a feed
 * card's byline, a report row, the report panel, the console's drawn skate. Our own recordings and
 * imported files carry no credit, so it draws nothing for them.
 */
const meta = {
  title: 'Skater/Credit/Device credit',
  component: DeviceCredit,
  globals: { surface: 'skater', mode: 'light' },
} satisfies Meta<typeof DeviceCredit>;

export default meta;
type Story = StoryObj<typeof meta>;

/** After an author's name, as a byline ends: "Kate Donovan via Garmin fēnix 8". */
export const Byline: Story = {
  args: { credit: 'Garmin fēnix 8' },
  render: (args) => (
    <SkaterPair height="8rem">
      {() => (
        <p className="px-(--space-7) py-(--space-5) text-body text-fg1">
          <span className="font-medium">Kate Donovan</span> <DeviceCredit {...args} />
        </p>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const credits = canvas.getAllByText('Garmin fēnix 8');
    await expect(credits).toHaveLength(2);
    for (const credit of credits) await expect(credit.parentElement).toHaveTextContent(/^via /);
  },
};

/** Standing alone, under a map or a track: "Recorded on Garmin". A model left out reads as the brand. */
export const RecordedOn: Story = {
  args: { credit: 'Garmin', lead: 'recordedOn' },
  render: (args) => (
    <SkaterPair height="8rem">
      {() => (
        <p className="px-(--space-7) py-(--space-5) text-assist">
          <DeviceCredit {...args} />
        </p>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const credit of canvas.getAllByText('Garmin')) {
      await expect(credit.parentElement).toHaveTextContent('Recorded on Garmin');
    }
  },
};

/** Bare, the device alone where the mocks show it so: a watch card's row, beside the sheet's lake. */
export const Bare: Story = {
  args: { credit: 'Garmin fēnix 8', lead: 'none' },
  render: (args) => (
    <SkaterPair height="8rem">
      {() => (
        <p className="px-(--space-7) py-(--space-5) text-assist text-fg2">
          <DeviceCredit {...args} />
        </p>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const credits = canvasElement.querySelectorAll<HTMLElement>('[data-slot="device-credit"]');
    await expect(credits).toHaveLength(2);
    for (const credit of credits) await expect(credit.textContent).toBe('Garmin fēnix 8');
  },
};

/** A long model truncates inside a narrow row instead of pushing the row wider. */
export const LongModel: Story = {
  args: { credit: 'Garmin Forerunner 965 Music Edition with a very long name' },
  render: (args) => (
    <SkaterPair height="8rem">
      {() => (
        <p className="flex w-[16rem] min-w-0 gap-(--space-2) px-(--space-7) py-(--space-5) text-body">
          <span className="shrink-0 font-medium">Kate Donovan</span>
          <DeviceCredit {...args} />
        </p>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const credits = canvasElement.querySelectorAll<HTMLElement>('[data-slot="device-credit"]');
    await expect(credits).toHaveLength(2);
    for (const credit of credits) {
      await expect(credit.scrollWidth).toBeGreaterThan(credit.clientWidth);
    }
  },
};
