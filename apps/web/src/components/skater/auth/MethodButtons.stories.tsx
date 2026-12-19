import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SkaterPair } from '../storySupport';
import { OtherMethods } from './MethodButtons';
import { SystemCard } from './SystemStage';
import { AUTH_PAIR, expectBadgeInPlace } from './storyFrame';

/** The other ways in, as the cards draw them under the email form: a kit candidate. */
const meta = {
  title: 'Skater/Sign-in/Other methods',
  component: OtherMethods,
  parameters: { layout: 'fullscreen' },
  args: { mode: 'sign-in', social: fn(), passkey: fn(), busy: null },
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

/**
 * Every way, at rest: Google's own four-color mark on either ground, Apple's logo in the button's
 * ink, the passkey's key.
 */
export const AtRest: Story = {
  render: inCard,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    const [google] = c.getAllByRole('button', { name: 'Continue with Google' });
    await userEvent.click(google as HTMLElement);
    await expect(args.social).toHaveBeenCalledWith('google');
    const [apple] = c.getAllByRole('button', { name: 'Continue with Apple' });
    await userEvent.click(apple as HTMLElement);
    await expect(args.social).toHaveBeenCalledWith('apple');
    await expect(canvasElement.querySelector('[data-slot="google-mark"]')).not.toBeNull();
    await expect(canvasElement.querySelector('[data-slot="apple-mark"]')).not.toBeNull();
  },
};

/** Google under way: it spins and the others wait. */
export const GoogleUnderWay: Story = {
  args: { busy: 'google' },
  render: inCard,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const [passkey] = c.getAllByRole('button', { name: /Sign in with a passkey/ });
    await expect(passkey).toBeDisabled();
    const [apple] = c.getAllByRole('button', { name: 'Continue with Apple' });
    await expect(apple).toBeDisabled();
  },
};

/** The sign-up card's: the social sign-ins alone. */
export const SignUp: Story = {
  args: { mode: 'sign-up', passkey: undefined },
  render: inCard,
};

/** The way in this device used last, on a card wide enough for the badge beside the words. */
export const LastUsed: Story = {
  args: { lastUsed: 'passkey' },
  render: (args) => (
    <SkaterPair {...AUTH_PAIR}>
      {() => (
        <div style={{ width: '32rem' }}>
          <OtherMethods {...args} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const [passkey] = c.getAllByRole('button', {
      name: /^Sign in with a passkey ?, last used$/,
    });
    await expectBadgeInPlace(passkey as HTMLElement);
    await expect(
      (passkey as HTMLElement).querySelector('[data-slot="last-used"]')?.getAttribute('data-fits'),
    ).toBe('true');
    const [apple] = c.getAllByRole('button', { name: 'Continue with Apple' });
    await expect(apple).toBeVisible();
  },
};

/**
 * In the card as it is drawn: the words are centered and never cut, so where both don't fit the
 * badge steps aside, and a reader still hears it in the button's name.
 */
export const LastUsedInTheCard: Story = {
  args: { lastUsed: 'google' },
  render: inCard,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    for (const google of c.getAllByRole('button', {
      name: /^Continue with Google ?, last used$/,
    })) {
      await expectBadgeInPlace(google);
    }
  },
};
