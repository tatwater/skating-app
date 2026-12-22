import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button } from '../../kit/button';
import { OrSplit } from '../settings/SettingsParts';
import { SkaterPair } from '../storySupport';
import { OtherMethods } from './MethodButtons';
import { SystemCard } from './SystemStage';
import { AUTH_PAIR, expectBadgeInPlace, expectBadgeOverRing } from './storyFrame';

/** The other ways in, as the cards draw them under the email form: a kit candidate. */
const meta = {
  title: 'Skater/Sign-in/Other methods',
  component: OtherMethods,
  parameters: { layout: 'fullscreen' },
  args: { mode: 'sign-in', social: fn(), passkey: fn(), busy: null },
} satisfies Meta<typeof OtherMethods>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The card's own button above, and its "or" rule: what the first way in has to keep clear of. */
const UnderTheForm = (args: ComponentProps<typeof OtherMethods>) => (
  <SystemCard>
    <OrSplit above={<Button>Email me a code</Button>} below={<OtherMethods {...args} />} />
  </SystemCard>
);

const inCard: Story['render'] = (args) => (
  <SkaterPair {...AUTH_PAIR}>{() => <UnderTheForm {...args} />}</SkaterPair>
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

/** The ways the cards mark, and the widths a card is drawn at: its widest, and a phone's. */
const MARKED = ['google', 'apple', 'passkey'] as const;
const WIDTHS = ['27.5rem', '20rem'] as const;

/**
 * The way in this device used last, marked on each of the three method buttons at the card's widest
 * and at a phone's width: the badge on the top-right corner, straddling the top edge, always shown,
 * clear of the button above and of its focus ring, and over the marked button's own ring.
 */
export const LastUsed: Story = {
  render: (args) => (
    <SkaterPair {...AUTH_PAIR}>
      {() => (
        <div className="flex flex-col gap-[1.5rem]">
          {WIDTHS.flatMap((width) =>
            MARKED.map((way) => (
              <div key={`${width}-${way}`} style={{ width }} data-marked={way}>
                <UnderTheForm {...args} lastUsed={way} />
              </div>
            )),
          )}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const marked = c.getAllByRole('button', { name: /, last used$/ });
    // Each way, at each width, in both quads.
    await expect(marked).toHaveLength(MARKED.length * WIDTHS.length * 2);
    // Google, the first, sits right under the rule: its badge is measured against that.
    await expect(canvasElement.querySelectorAll('[data-slot="or-rule"]')).toHaveLength(
      marked.length,
    );
    for (const button of marked) await expectBadgeInPlace(button);
    await expect(canvasElement.querySelectorAll('[data-slot="last-used"]')).toHaveLength(
      marked.length,
    );
    // Apple, the middle of the three: its ring lit, and its badge over it.
    const [apple] = c.getAllByRole('button', { name: /^Continue with Apple ?, last used$/ });
    await expectBadgeOverRing(apple as HTMLElement);
  },
};
