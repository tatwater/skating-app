import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { expectNoSidewaysScroll } from '../../kit/storyKit';
import { expectOrRuleSpacing } from '../settings/orSplitSpacing';
import { SkaterPair } from '../storySupport';
import { ChipLink } from './ChipLink';
import { CodeFlow } from './CodeFlow';
import { SystemStage } from './SystemStage';
import {
  AUTH_PAIR,
  expectBadgeInPlace,
  expectBadgeOverRing,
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
 * 8.3 — the wrong code. The sixth digit sends it; the refusal is amber under the slots, focus
 * comes back to the first of them, the primary stays off until the code changes, and a new code can be
 * sent now. Typing the next code there starts it afresh, and it goes by itself too.
 */
export const SignInWrongCode: Story = {
  globals: stageGlobals('dark'),
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCodeStep(canvasElement);
    await userEvent.keyboard('419200');
    await expect(await c.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    await expect(c.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await expect(c.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
  },
};

/** The next code typed over a refused one, in a real browser's slots: sent, and the card signing in. */
export const SignInSecondCode: Story = {
  globals: stageGlobals('dark'),
  render: SignInEmail.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCodeStep(canvasElement);
    await userEvent.keyboard('419200');
    await c.findByRole('alert');
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    await userEvent.keyboard('419207');
    await waitFor(() =>
      expect(c.getByRole('button', { name: 'Sign in' })).toHaveAttribute('aria-busy', 'true'),
    );
    await expect(c.queryByRole('alert')).toBeNull();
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
    await expectOrRuleSpacing(canvasElement);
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
    await expectOrRuleSpacing(canvasElement);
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
 * gap under Google, clear of Google's border and its focus ring, and lies over Apple's own ring,
 * lit from the keyboard.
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
    await expectBadgeOverRing(apple);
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

/** Someone a shared report sent here, on the narrowest phone: what's waiting for them, first. */
export const SignInFromALink: Story = {
  globals: stageGlobals('light'),
  args: { phone: fakePhoneClient(), methods: fakeAuthMethods(), goingTo: { kind: 'report' } },
  render: (args) => (
    <div data-slot="phone" className="w-[20rem]">
      <SystemStage corner={about} home={<a href="#story" />}>
        <CodeFlow {...args} />
      </SystemStage>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('Sign in or create an account to see this report.')).toBeVisible();
    // The logo, home, a thumb tall.
    const home = c.getByRole('link', { name: /^Gli/ }).getBoundingClientRect();
    await expect(home.height).toBeGreaterThanOrEqual(44);
    await expectNoSidewaysScroll(
      canvasElement.querySelector<HTMLElement>('[data-slot="phone"]') as HTMLElement,
    );
  },
};

/**
 * The same, once its lake is known (D672), at the longest name a lake has on the map: the line wraps and
 * nothing scrolls sideways.
 */
export const SignInFromAReportsLink: Story = {
  ...SignInFromALink,
  args: {
    ...SignInFromALink.args,
    goingTo: { kind: 'report', lake: 'Lake Chargoggagogmanchauggagogchaubunagungamaugg' },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(
      c.getByText(
        'Sign in or create an account to see this report about Lake Chargoggagogmanchauggagogchaubunagungamaugg.',
      ),
    ).toBeVisible();
    await expectNoSidewaysScroll(
      canvasElement.querySelector<HTMLElement>('[data-slot="phone"]') as HTMLElement,
    );
  },
};

/** The code step's variants, each at a narrow phone, a common phone, and a desktop's card. */
const VARIANTS = [
  ['email', 'Signing in by email'],
  ['phone', 'Signing in by text'],
  ['sign-up', 'Signing up'],
] as const;
const WIDTHS = [
  ['320', 'w-[20rem]'],
  ['360', 'w-[22.5rem]'],
  ['desktop', 'w-[40rem]'],
] as const;

/** What one card measures, taken at once so no node is held across an await. */
function measureCard(region: HTMLElement) {
  const card = region.querySelector('[data-slot="system-card"]') as HTMLElement;
  const box = card.getBoundingClientRect();
  const resend = within(region).getByRole('button', { name: /Send a new code · 0:\d\d/ });
  const other = within(region).getByRole('button', { name: /^Use a different (email|number)$/ });
  const r = (el: Element) => el.getBoundingClientRect();
  return {
    ...measureFoot(card),
    resend: r(resend),
    other: r(other),
    tabular: resend.querySelector('.tabular-nums') !== null,
    // Every button inside the card, and none clipping its own label (a pixel is sub-pixel rounding:
    // the faced button's corner dots sit on its edge, not a cut letter).
    buttons: within(card)
      .getAllByRole('button')
      .map((b) => ({
        name: b.textContent ?? '',
        inside: r(b).left >= box.left && r(b).right <= box.right,
        clipped: b.scrollWidth > b.clientWidth + 1,
      })),
  };
}

/** A card's foot: its words, its way out (none on the texted card), and the room between its pads. */
function measureFoot(card: HTMLElement) {
  const foot = card.lastElementChild as HTMLElement;
  const words = (foot.querySelector('[data-slot="foot-words"]') ??
    foot.firstElementChild) as HTMLElement;
  const link = within(foot).queryByRole('link');
  const style = getComputedStyle(foot);
  return {
    words: words.getBoundingClientRect(),
    link: link === null ? null : link.getBoundingClientRect(),
    footInner:
      foot.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight),
    measure: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 10,
    line: Number.parseFloat(style.lineHeight),
  };
}

const cardIn = (region: HTMLElement) =>
  region.querySelector('[data-slot="system-card"]') as HTMLElement;

/**
 * The code step in each of its variants (an emailed sign-in code, a texted one, sign-up's *Create
 * account*), at a 320 px and a 360 px phone and at a desktop's card. *Use a different email* (or
 * *number*) and *Send a new code* stack full width at one height under the main button, the
 * countdown in the button in tabular digits, and no button runs past the card or clips its label.
 * The foot keeps its words beside the way out at a desktop's card, never narrower than their
 * measure, and on a phone stacks them above it, whole, rather than squeezing them into a column;
 * step 1's short words stay on one line, beside it on a desktop's card.
 */
export const CodeStepNarrow: Story = {
  globals: stageGlobals('dark'),
  render: () => (
    <div
      data-surface="skater"
      className="flex flex-col gap-6 bg-bg py-4 font-(family-name:--family-sans) text-fg"
    >
      {WIDTHS.map(([width, className]) =>
        VARIANTS.map(([variant, label]) => (
          <section
            key={`${variant}-${width}`}
            aria-label={`${label}, ${width}`}
            className={`${className} px-4`}
          >
            <CodeFlow
              mode={variant === 'sign-up' ? 'sign-up' : 'sign-in'}
              client={fakeAuthClient()}
              {...(variant === 'phone' ? { phone: fakePhoneClient() } : {})}
              otherLink={
                <ChipLink link={<a href="#story" />}>
                  {variant === 'sign-up' ? 'Sign in' : 'Create an account'}
                </ChipLink>
              }
            />
          </section>
        )),
      )}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    for (const [width] of WIDTHS) {
      for (const [variant, label] of VARIANTS) {
        const name = `${label}, ${width}`;
        const field = variant === 'phone' ? 'Email or phone number' : 'Email address';
        const value = variant === 'phone' ? '(612) 555-0123' : 'kate.donovan.skates@example.com';
        // Step 1's short words ("New to Gli?") keep their own width, on one line: beside the way out
        // on a desktop's card, above it where the two don't fit.
        const first = measureFoot(cardIn(c.getByRole('region', { name })));
        await expect(first.words.height, `${name}, step 1`).toBeLessThan(first.line * 1.5);
        if (width === 'desktop' && first.link !== null) {
          await expect(first.link.left, `${name}, step 1`).toBeGreaterThan(first.words.right);
        }
        await userEvent.click(
          within(c.getByRole('region', { name })).getByRole('textbox', { name: field }),
        );
        await userEvent.paste(value);
        await userEvent.keyboard('{Enter}');
        await within(c.getByRole('region', { name })).findByRole('textbox', { name: 'Code' });
        const m = measureCard(c.getByRole('region', { name }));
        // Stacked: the other way first, the resend under it, at one width and one height.
        await expect(m.resend.top).toBeGreaterThan(m.other.bottom);
        await expect(Math.round(m.resend.width)).toBe(Math.round(m.other.width));
        await expect(Math.round(m.resend.height)).toBe(Math.round(m.other.height));
        await expect(m.tabular).toBe(true);
        for (const b of m.buttons) {
          await expect(b.inside, `${name}: ${b.name}`).toBe(true);
          await expect(b.clipped, `${name}: ${b.name}`).toBe(false);
        }
        const beside = m.link !== null && m.link.top < m.words.bottom;
        if (m.link === null) {
          // The texted card's foot is its words alone, across the foot.
          await expect(Math.round(m.words.width), name).toBe(Math.round(m.footInner));
        } else if (width === 'desktop') {
          // Side by side: the way out to the right of the words, on their line.
          await expect(beside, name).toBe(true);
          await expect(m.link.left, name).toBeGreaterThan(m.words.right);
        } else if (width === '320') {
          await expect(beside, name).toBe(false);
        }
        if (beside) {
          // Never squeezed: beside the way out, the words keep their measure.
          await expect(m.words.width, name).toBeGreaterThanOrEqual(m.measure - 1);
        } else if (m.link !== null) {
          // Stacked: the words whole across the foot, the way out under them.
          await expect(m.link.top, name).toBeGreaterThanOrEqual(m.words.bottom);
          await expect(Math.round(m.words.width), name).toBe(Math.round(m.footInner));
        }
      }
    }
  },
};
