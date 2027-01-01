import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { expectNoSidewaysScroll } from '../../../kit/storyKit';
import { CodeFlow } from '../../../skater/auth/CodeFlow';
import {
  fakeAuthClient,
  fakeAuthMethods,
  fakePhoneClient,
  stageGlobals,
} from '../../../skater/auth/storyFrame';
import { StageLink } from './StageAuth';
import { OnThePicture, type StoryShape } from './storyPicture';

/** The flow, on the picture, at one of the shapes a visitor meets it at. */
function WayIn({ shape, ...flow }: ComponentProps<typeof CodeFlow> & { shape: StoryShape }) {
  return (
    <OnThePicture shape={shape}>
      <CodeFlow {...flow} />
    </OnThePicture>
  );
}

const SIGN_IN = {
  mode: 'sign-in',
  phone: fakePhoneClient(),
  methods: fakeAuthMethods(),
  otherLink: <StageLink link={<a href="#story" />}>Create an account</StageLink>,
} as const;
const SIGN_UP = {
  mode: 'sign-up',
  methods: { social: fakeAuthMethods().social },
  otherLink: <StageLink link={<a href="#story" />}>Sign in</StageLink>,
} as const;

/**
 * **The way in, on the signed-out picture** (D537): every step of `/sign-in` and `/sign-up`, wide and
 * on a phone. The root is in light mode throughout, since the form has to stay dark whatever the
 * theme says.
 */
const meta = {
  title: 'Public/Stage/Way in',
  component: WayIn,
  parameters: { layout: 'fullscreen' },
  globals: stageGlobals('light'),
  args: { shape: 'wide', client: fakeAuthClient(), ...SIGN_UP },
} satisfies Meta<typeof WayIn>;

export default meta;
type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story['play']>;

const onPhone = (story: Story, shape: StoryShape = 'phone'): Story => ({
  ...story,
  args: { ...story.args, shape },
});

const LONG_EMAIL = 'kate.donovan.skates.the.connecticut.river@example.com';
const field = (el: HTMLElement) => within(el).getByRole('textbox', { name: /^Email/ });
const code = (el: HTMLElement) => within(el).getByRole('textbox', { name: 'Code' });

/** Type into the first field and send it. */
async function send(canvas: HTMLElement, what: string) {
  await waitFor(() => expect(field(canvas)).toHaveFocus());
  await userEvent.paste(what);
  await userEvent.keyboard('{Enter}');
}
async function toCode(canvas: HTMLElement, what = LONG_EMAIL) {
  await send(canvas, what);
  await waitFor(() => expect(code(canvas)).toHaveFocus());
}

/** What the column measures, all at once, so no node is held across a wait. */
function measured(canvas: HTMLElement) {
  const box = (el: Element) => el.getBoundingClientRect();
  const column = canvas.querySelector('[data-slot="stage-auth"]') as HTMLElement;
  const card = column.querySelector('[data-slot="system-card"]') as HTMLElement;
  return {
    column: box(column),
    card: getComputedStyle(card),
    scheme: getComputedStyle(column).colorScheme,
    controls: [...column.querySelectorAll<HTMLElement>('button, input, a')]
      .filter((el) => box(el).height > 0 && el.getAttribute('aria-hidden') !== 'true')
      .map((el) => ({
        name: el.textContent || el.getAttribute('aria-label') || el.tagName,
        box: box(el),
        type: Number.parseFloat(getComputedStyle(el).fontSize),
        input: el.tagName === 'INPUT',
        clipped: el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1,
      })),
  };
}

/** Bare on the picture, dark, inside its column, and every control a thumb's size. */
async function expectOnThePicture(canvas: HTMLElement) {
  const m = measured(canvas);
  await expect(m.card.borderTopWidth).toBe('0px');
  await expect(m.card.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  await expect(m.scheme).toBe('dark');
  await expect(m.controls.length).toBeGreaterThan(1);
  for (const c of m.controls) {
    await expect(c.box.height, c.name).toBeGreaterThanOrEqual(44);
    await expect(c.box.width, c.name).toBeGreaterThanOrEqual(44);
    await expect(c.box.left, c.name).toBeGreaterThanOrEqual(m.column.left - 0.5);
    await expect(c.box.right, c.name).toBeLessThanOrEqual(m.column.right + 0.5);
    await expect(c.clipped, c.name).toBe(false);
    if (c.input) await expect(c.type, c.name).toBeGreaterThanOrEqual(16);
  }
  await expectNoSidewaysScroll(canvas.querySelector('[data-slot="stage-auth"]') as HTMLElement);
}

/** Create an account, as the board draws it. */
export const CreateAccount: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await expect(c.getByRole('heading', { level: 1, name: 'Join Gli' })).toBeVisible();
    await expect(c.getByRole('button', { name: 'Get a code by email' })).toBeDisabled();
    await expect(c.queryByRole('button', { name: /passkey/ })).toBeNull();
    await expectOnThePicture(canvasElement);
  },
};
export const CreateAccountPhone = onPhone(CreateAccount);
export const CreateAccountSmallPhone = onPhone(CreateAccount, 'small phone');
export const CreateAccountSideways = onPhone(CreateAccount, 'sideways phone');

/** An address typed: the button is ready. */
export const ReadyToSend: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await userEvent.keyboard('kate@example.com');
    const ready = within(canvasElement).getByRole('button', { name: 'Get a code by email' });
    await expect(ready).toBeEnabled();
    await userEvent.tab();
    await expect(ready).toHaveFocus();
  },
};
export const ReadyToSendPhone = onPhone(ReadyToSend);

/** Sign in: either field, every method, and a number offers the code by text. */
export const SignIn: Story = {
  args: SIGN_IN,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    for (const name of ['Continue with Google', 'Continue with Apple', 'Sign in with a passkey']) {
      await expect(c.getByRole('button', { name })).toBeEnabled();
    }
    await expectOnThePicture(canvasElement);
  },
};
export const SignInPhone = onPhone(SignIn);
export const SignInSmallPhone = onPhone(SignIn, 'small phone');

/** A number typed picks the text. */
export const SignInByText: Story = {
  args: SIGN_IN,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await userEvent.keyboard('(612) 555-0123');
    await userEvent.click(c.getByRole('button', { name: 'Get a code by text' }));
    await c.findByRole('heading', { name: 'Check your texts' });
    await waitFor(() => expect(code(canvasElement)).toHaveFocus());
    await expectOnThePicture(canvasElement);
  },
};
export const SignInByTextPhone = onPhone(SignInByText);

/** Someone a shared report sent here, on the device they came in by Apple on. */
export const LastUsed: Story = {
  args: { ...SIGN_IN, lastUsed: 'apple', goingTo: { kind: 'report' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await expect(c.getByText('Sign in or create an account to see this report.')).toBeVisible();
    const google = c.getByRole('button', { name: 'Continue with Google' }).getBoundingClientRect();
    const apple = c.getByRole('button', { name: /^Continue with Apple ?, last used$/ });
    const button = apple.getBoundingClientRect();
    const words = apple.querySelector('[data-slot="label"] > span')?.getBoundingClientRect();
    const badge = apple.querySelector('[data-slot="last-used"]')?.getBoundingClientRect();
    if (!badge || !words) throw new Error('no badge');
    // Across the button's edge, clear of the button above and its 4px ring, and never on the words.
    await expect(badge.top).toBeLessThan(button.top);
    await expect(badge.top - google.bottom).toBeGreaterThanOrEqual(4);
    await expect(badge.bottom <= words.top || badge.left >= words.right).toBe(true);
    await expectOnThePicture(canvasElement);
  },
};
export const LastUsedPhone = onPhone(LastUsed);
export const LastUsedSmallPhone = onPhone(LastUsed, 'small phone');

/** Last in by text: the empty field offers one, marked, on the white button. */
export const LastUsedText: Story = {
  args: { ...SIGN_IN, lastUsed: 'phone_code' },
  play: async ({ canvasElement }) => {
    const text = within(canvasElement).getByRole('button', {
      name: /^Get a code by text ?, last used$/,
    });
    await expect(text).toBeDisabled();
  },
};

/** The code step: a long address breaks inside the column, and the resend waits out its clock. */
export const Code: Story = {
  args: SIGN_IN,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCode(canvasElement);
    await expect(c.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect(c.getByText(LONG_EMAIL)).toBeVisible();
    await expect(c.getByRole('button', { name: /Send a new code · 0:\d\d/ })).toBeDisabled();
    await userEvent.keyboard('419');
    await expect(c.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await expectOnThePicture(canvasElement);
  },
};
export const CodePhone = onPhone(Code);
export const CodeSmallPhone = onPhone(Code, 'small phone');

/** A code that doesn't match: amber, said under the slots, with a new one a press away. */
export const CodeRefused: Story = {
  args: SIGN_UP,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await toCode(canvasElement, 'kate@example.com');
    await userEvent.keyboard('419200');
    await expect(await c.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    await waitFor(() => expect(code(canvasElement)).toHaveFocus());
    await expect(c.getByRole('button', { name: 'Create account' })).toBeDisabled();
    await expect(c.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    await expectOnThePicture(canvasElement);
  },
};
export const CodeRefusedPhone = onPhone(CodeRefused);

/** The right one: on the way in, spinning, its words kept for a reader. */
export const CodeChecking: Story = {
  args: SIGN_IN,
  play: async ({ canvasElement }) => {
    await toCode(canvasElement, 'kate@example.com');
    await userEvent.keyboard('419207');
    await waitFor(() =>
      expect(within(canvasElement).getByRole('button', { name: 'Sign in' })).toHaveAttribute(
        'aria-busy',
        'true',
      ),
    );
  },
};
export const CodeCheckingPhone = onPhone(CodeChecking);

/** An address no account has: the field says so and keeps focus. */
export const FieldError: Story = {
  args: SIGN_IN,
  play: async ({ canvasElement }) => {
    await send(canvasElement, 'nobody@example.com');
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent(
      'There’s no Gli account',
    );
    await waitFor(() => expect(field(canvasElement)).toHaveFocus());
    await expect(field(canvasElement)).toHaveAttribute('aria-invalid', 'true');
    await expectOnThePicture(canvasElement);
  },
};
export const FieldErrorPhone = onPhone(FieldError);

/** Something that isn't the field's fault: its own line, and the field stays unmarked. */
export const FormError: Story = {
  args: SIGN_UP,
  play: async ({ canvasElement }) => {
    await send(canvasElement, 'closed@example.com');
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent(
      'Gli isn’t taking new accounts yet.',
    );
    await waitFor(() => expect(field(canvasElement)).toBeEnabled());
    await expect(field(canvasElement)).not.toHaveAttribute('aria-invalid', 'true');
    await expectOnThePicture(canvasElement);
  },
};
export const FormErrorPhone = onPhone(FormError);

const leaving: Play = async ({ canvasElement }) => {
  const c = within(canvasElement);
  await userEvent.click(c.getByRole('button', { name: 'Continue with Google' }));
  await waitFor(() =>
    expect(c.getByRole('button', { name: 'Continue with Google' })).toHaveAttribute('aria-busy'),
  );
  await expect(c.getByRole('button', { name: 'Continue with Apple' })).toBeDisabled();
  await expect(field(canvasElement)).toBeDisabled();
};
/** Off to Google: its button spins, everything else waits. */
export const LeavingForGoogle: Story = { args: SIGN_IN, play: leaving };
export const LeavingForGooglePhone = onPhone(LeavingForGoogle);
