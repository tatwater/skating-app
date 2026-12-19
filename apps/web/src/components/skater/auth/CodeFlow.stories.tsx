import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { SkaterPair } from '../storySupport';
import { ChipLink } from './ChipLink';
import { CodeFlow } from './CodeFlow';
import { SystemStage } from './SystemStage';
import {
  AUTH_PAIR,
  expectBadgeInPlace,
  expectRingOverBadge,
  fakeAuthClient,
  fakeAuthMethods,
  fakePhoneClient,
  stageGlobals,
} from './storyFrame';

const meta = {
  title: 'Skater/Sign-in/Code flow',
  component: CodeFlow,
  parameters: { layout: 'fullscreen' },
  args: {
    mode: 'sign-in',
    client: fakeAuthClient(),
    otherLink: <ChipLink link={<a href="#story" />}>Create an account</ChipLink>,
  },
} satisfies Meta<typeof CodeFlow>;

export default meta;
type Story = StoryObj<typeof meta>;

const EMAIL = 'kate.donovan@gmail.com';
const about = <ChipLink link={<a href="#story" />}>About Gli</ChipLink>;

const emailBox = (c: HTMLElement) => within(c).getByRole('textbox', { name: 'Email address' });
const firstSlot = (c: HTMLElement) =>
  within(c)
    .getAllByRole('textbox')
    .find((el) => el.tabIndex === 0) as HTMLElement;

/** Email, then Enter, and the code step has focus in its first slot. */
async function toCodeStep(canvasElement: HTMLElement) {
  const c = within(canvasElement);
  await waitFor(() => expect(emailBox(canvasElement)).toHaveFocus());
  await userEvent.keyboard(EMAIL);
  await userEvent.keyboard('{Enter}');
  await c.findByText('Check your email');
  await waitFor(() => expect(c.getByRole('textbox', { name: 'Code' })).toHaveFocus());
}

/**
 * 8.1 — Sign in, email. The keyboard path: focus opens in the field, Tab reaches the one primary,
 * then the way to sign up; the primary stays off until the address could be one.
 */
export const SignInEmail: Story = {
  globals: stageGlobals('dark'),
  render: (args) => (
    <SystemStage corner={about}>
      <CodeFlow {...args} />
    </SystemStage>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const send = c.getByRole('button', { name: 'Email me a code' });
    await waitFor(() => expect(emailBox(canvasElement)).toHaveFocus());
    await expect(send).toBeDisabled();
    await userEvent.keyboard(EMAIL);
    await expect(send).toBeEnabled();
    await userEvent.tab();
    await expect(send).toHaveFocus();
    await userEvent.tab();
    await expect(c.getByRole('link', { name: /Create an account/ })).toHaveFocus();
    await userEvent.tab();
    await expect(c.getByRole('link', { name: /About Gli/ })).toHaveFocus();
  },
};

/** 8.15 — the same, light. */
export const SignInEmailLight: Story = {
  ...SignInEmail,
  globals: stageGlobals('light'),
};

/**
 * 8.2 — the code, half typed. Enter on the email moved focus into the first slot; the resend waits
 * out its clock. Tab runs slots → the primary is skipped while off → the two quiet actions.
 */
export const SignInCode: Story = {
  globals: stageGlobals('dark'),
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCodeStep(canvasElement);
    await expect(c.getByText(EMAIL)).toBeVisible();
    await expect(c.getByRole('button', { name: /Send a new code · 0:\d\d/ })).toBeDisabled();
    await userEvent.keyboard('419');
    await expect(c.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await userEvent.tab();
    await expect(c.getByRole('button', { name: 'Use a different email' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(firstSlot(canvasElement)).toHaveFocus();
  },
};

/**
 * 8.3 — the wrong code. Enter submits a full code; the refusal is amber under the slots, focus
 * comes back to them, the primary stays off until the code changes, and a new code can be sent now.
 */
export const SignInWrongCode: Story = {
  globals: stageGlobals('dark'),
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCodeStep(canvasElement);
    await userEvent.keyboard('419207'.replace('207', '200'));
    await userEvent.keyboard('{Enter}');
    await expect(await c.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    await waitFor(() => expect(firstSlot(canvasElement)).toHaveFocus());
    await expect(c.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await expect(c.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
  },
};

/** 8.4 — Sign up, email: the placeholder, the primary off until there's an address. */
export const SignUpEmail: Story = {
  globals: stageGlobals('dark'),
  args: {
    mode: 'sign-up',
    otherLink: <ChipLink link={<a href="#story" />}>Sign in</ChipLink>,
  },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('Join Gli')).toBeVisible();
    await expect(emailBox(canvasElement)).toHaveAttribute('placeholder', 'you@example.com');
    await expect(c.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
  },
};

/** No account for that address: the field says so, in amber, and keeps focus. */
export const SignInUnknownEmail: Story = {
  globals: stageGlobals('dark'),
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(emailBox(canvasElement)).toHaveFocus());
    await userEvent.keyboard('nobody@example.com{Enter}');
    await expect(await c.findByRole('alert')).toHaveTextContent('There’s no Gli account');
    await waitFor(() => expect(emailBox(canvasElement)).toHaveFocus());
    await expect(emailBox(canvasElement)).toHaveAttribute('aria-invalid', 'true');
  },
};

/**
 * Sign up while sign-ups are closed: the refusal is about the sign-up, not the address, so it's said
 * on its own line above the action, the field stays unmarked, and the foot's way to sign in stays.
 */
export const SignUpClosed: Story = {
  globals: stageGlobals('dark'),
  args: SignUpEmail.args,
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(emailBox(canvasElement)).toHaveFocus());
    await userEvent.keyboard('closed@example.com{Enter}');
    await expect(await c.findByRole('alert')).toHaveTextContent(
      'Gli isn’t taking new accounts yet. If you already have one, sign in instead.',
    );
    await waitFor(() => expect(emailBox(canvasElement)).toBeEnabled());
    await expect(emailBox(canvasElement)).not.toHaveAttribute('aria-invalid', 'true');
    await expect(c.getByRole('link', { name: /Sign in/ })).toBeVisible();
  },
};

/** The card in skater dark and light, side by side: the code step, refused. */
export const Pair: Story = {
  render: (args) => <SkaterPair {...AUTH_PAIR}>{() => <CodeFlow {...args} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const [dark] = within(canvasElement).getAllByRole('region');
    await waitFor(() => expect(within(dark as HTMLElement).getByRole('textbox')).toBeVisible());
    await userEvent.click(within(dark as HTMLElement).getByRole('textbox'));
    await userEvent.keyboard(`${EMAIL}{Enter}`);
    await within(dark as HTMLElement).findByText('Check your email');
  },
};

/**
 * Sign in, with the other ways in under the email form: Google, and a passkey where the browser has
 * one. Closing the passkey sheet says nothing; a passkey Clerk refuses gets its own line.
 */
export const SignInOtherMethods: Story = {
  globals: stageGlobals('dark'),
  args: { methods: fakeAuthMethods() },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    // Every node is found again after each wait: one held across an await can be a stale copy.
    const passkey = () => c.getByRole('button', { name: /Sign in with a passkey/ });
    const google = () => c.getByRole('button', { name: 'Continue with Google' });
    await expect(c.getByText('or')).toBeVisible();
    await userEvent.click(passkey());
    // Busy is "disabled, but still focusable": wait for the spinner itself to go.
    await waitFor(() => expect(passkey()).toHaveAttribute('aria-busy', 'true'));
    await waitFor(() => expect(passkey()).not.toHaveAttribute('aria-busy'));
    await expect(c.queryByRole('alert')).toBeNull();
    await userEvent.click(passkey());
    await c.findByText(/That passkey sign-in didn’t go through/);
    await userEvent.click(google());
    await waitFor(() => expect(google()).toHaveAttribute('aria-busy'));
    await expect(passkey()).toBeDisabled();
  },
};

/** The same, light. */
export const SignInOtherMethodsLight: Story = {
  ...SignInOtherMethods,
  args: { methods: fakeAuthMethods() },
  globals: stageGlobals('light'),
};

/** Sign up: Google and Apple only (a passkey can't be made at sign-up). */
export const SignUpWithGoogle: Story = {
  globals: stageGlobals('dark'),
  args: {
    mode: 'sign-up',
    methods: { social: fakeAuthMethods().social },
    otherLink: <ChipLink link={<a href="#story" />}>Sign in</ChipLink>,
  },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await expect(c.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
    await expect(c.queryByRole('button', { name: /passkey/ })).toBeNull();
  },
};

/**
 * Sign in by phone: the one field takes a number, the button says it'll text, and the code step
 * names only the number's last four digits.
 */
export const SignInByPhone: Story = {
  globals: stageGlobals('dark'),
  args: { phone: fakePhoneClient() },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const box = c.getByRole('textbox', { name: 'Email or phone number' });
    await waitFor(() => expect(box).toHaveFocus());
    await userEvent.keyboard('(612) 555-0123');
    await userEvent.click(c.getByRole('button', { name: 'Text me a code' }));
    await c.findByText('Check your texts');
    await expect(c.getByText('0123')).toBeVisible();
    await expect(canvasElement.textContent).not.toMatch(/612|555/);
  },
};

/** A number no account has: its own line, pointing to the email. */
export const SignInUnknownPhone: Story = {
  globals: stageGlobals('dark'),
  args: { phone: fakePhoneClient() },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() =>
      expect(c.getByRole('textbox', { name: 'Email or phone number' })).toHaveFocus(),
    );
    await userEvent.keyboard('612 555 0100{Enter}');
    await expect(await c.findByText(/No Gli account has that number/)).toBeVisible();
  },
};

/**
 * The way in this device used last, marked on its button: here a texted code, so the empty field
 * offers one, marked, before anything is typed. Typing an address offers the email, unmarked.
 */
export const SignInLastUsed: Story = {
  globals: stageGlobals('dark'),
  args: { phone: fakePhoneClient(), methods: fakeAuthMethods(), lastUsed: 'phone_code' },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const text = c.getByRole('button', { name: /^Text me a code ?, last used$/ });
    await expect(text).toBeDisabled();
    await expectBadgeInPlace(text);
    await waitFor(() =>
      expect(c.getByRole('textbox', { name: 'Email or phone number' })).toHaveFocus(),
    );
    await userEvent.keyboard('kate@');
    await expect(c.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await expect(c.queryByText('Last used')).toBeNull();
  },
};

/**
 * The real card with its three other ways stacked, the middle one marked: Apple's badge sits in the
 * gap under Google, clear of Google's border and its focus ring, and Apple's own ring, lit from the
 * keyboard, is drawn over the badge.
 */
export const SignInLastUsedBetween: Story = {
  globals: stageGlobals('dark'),
  args: { methods: fakeAuthMethods(), lastUsed: 'apple' },
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const apple = c.getByRole('button', { name: /^Continue with Apple ?, last used$/ });
    await expect(c.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await expect(c.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
    await expectBadgeInPlace(apple);
    await expectRingOverBadge(apple);
    // Google focused instead: its ring stops short of Apple's badge (checked above), and Apple's
    // badge stays shown.
    await userEvent.tab({ shift: true });
    await expect(c.getByRole('button', { name: 'Continue with Google' })).toHaveFocus();
    await expectBadgeInPlace(apple);
  },
};

/** The same card, light. */
export const SignInLastUsedBetweenLight: Story = {
  ...SignInLastUsedBetween,
  globals: stageGlobals('light'),
};
