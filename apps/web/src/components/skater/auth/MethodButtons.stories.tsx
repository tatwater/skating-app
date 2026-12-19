import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SkaterPair } from '../storySupport';
import { OtherMethods } from './MethodButtons';
import { SystemCard } from './SystemStage';
import { AUTH_PAIR } from './storyFrame';

/** The other ways in, as the cards draw them under the email form: a kit candidate. */
const meta = {
  title: 'Skater/Sign-in/Other methods',
  component: OtherMethods,
  parameters: { layout: 'fullscreen' },
  args: { mode: 'sign-in', google: fn(), passkey: fn(), busy: null },
} satisfies Meta<typeof OtherMethods>;

export default meta;
type Story = StoryObj<typeof meta>;

const inCard: Story['render'] = (args) => (
  <SkaterPair {...AUTH_PAIR}>
    {() => (
      <SystemCard>
        <OtherMethods {...args} />
      </SystemCard>
    )}
  </SkaterPair>
);

/** Both ways, at rest: Google's own four-color mark on either ground, the passkey's key. */
export const AtRest: Story = {
  render: inCard,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    const [google] = c.getAllByRole('button', { name: 'Sign in with Google' });
    await userEvent.click(google as HTMLElement);
    await expect(args.google).toHaveBeenCalled();
    await expect(canvasElement.querySelector('[data-slot="google-mark"]')).not.toBeNull();
  },
};

/** Google under way: it spins and the other waits. */
export const GoogleUnderWay: Story = {
  args: { busy: 'google' },
  render: inCard,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const [passkey] = c.getAllByRole('button', { name: /Sign in with a passkey/ });
    await expect(passkey).toBeDisabled();
  },
};

/** The sign-up card's: Google alone. */
export const SignUp: Story = {
  args: { mode: 'sign-up', passkey: undefined },
  render: inCard,
};
