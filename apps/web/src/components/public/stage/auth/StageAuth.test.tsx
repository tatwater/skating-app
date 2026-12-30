import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthOutcome } from '../../../skater/auth/authFlow';
import { useAuthLook } from '../../../skater/auth/authLook';
import { type AuthCodeClient, CodeFlow } from '../../../skater/auth/CodeFlow';
import { EARLY_MARK, EarlyPress } from '../../../skater/auth/earlyPress';
import { FormLine, SystemCard } from '../../../skater/auth/SystemStage';
import { StageAuth, StageLink } from './StageAuth';

vi.mock('../../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ to, ...rest }: { to: string }) => <a href={to} {...rest} />,
}));
/** Stand-ins for the Clerk bindings: which look reached them, and the way to the other page. */
const flow = (name: string) =>
  function Flow({ otherLink }: { otherLink: ReactNode }) {
    return (
      <p>
        {name} {useAuthLook() ? 'on the stage' : 'in the app'} {otherLink}
      </p>
    );
  };
vi.mock('../../../skater/auth/SignInFlow', () => ({ SignInFlow: flow('in') }));
vi.mock('../../../skater/auth/SignUpFlow', () => ({ SignUpFlow: flow('up') }));

/**
 * The flow's own behavior is held by its tests in `skater/auth`; these hold it through the stage's
 * parts, which stand in for the kit's button, field and card.
 */
const ok: AuthOutcome = { ok: true };
const client = (over: Partial<AuthCodeClient> = {}) =>
  ({
    sendCode: vi.fn(async () => ok),
    resendCode: vi.fn(async () => ok),
    verifyCode: vi.fn(async () => ok),
    reset: vi.fn(async () => undefined),
    ...over,
  }) satisfies AuthCodeClient;
const never = () => new Promise<AuthOutcome>(() => undefined);

const wayIn = (props: Partial<ComponentProps<typeof CodeFlow>> = {}) => (
  <StageAuth>
    <CodeFlow
      mode="sign-in"
      client={client()}
      otherLink={<StageLink link={<a href="/sign-up">x</a>}>Create an account</StageLink>}
      {...props}
    />
  </StageAuth>
);
const box = () => screen.getByRole('textbox', { name: /^Email/ });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('the way in, on the stage', () => {
  it('says what the board says, with no kicker and no step count', () => {
    render(wayIn({ mode: 'sign-up' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Join Gli');
    expect(
      screen.getByText(
        'Start with your email. We’ll send a six-digit code to confirm it. Gli doesn’t use passwords.',
      ),
    ).toBeInTheDocument();
    expect(button('Get a code by email')).toBeDisabled();
    expect(screen.queryByText('1 / 2')).toBeNull();
    expect(screen.queryByText('or')).toBeNull();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/sign-up',
    );
  });

  it('offers the code by text for a number, and sends to it', async () => {
    const user = userEvent.setup();
    const phone = client();
    render(wayIn({ phone }));
    await user.type(box(), '(612) 555-0123');
    await user.click(button('Get a code by text'));
    expect(phone.sendCode).toHaveBeenCalledWith('+16125550123');
    expect(await screen.findByText('0123')).toBeInTheDocument();
  });

  it('keeps everything in it out of a replay, and the slots the flow is found by', () => {
    const { container } = render(wayIn({ methods: { social: async () => ok } }));
    const card = container.querySelector('[data-slot="system-card"]');
    expect(card).toHaveClass('ph-no-capture');
    expect(
      card?.querySelectorAll('[data-slot="other-methods"] button[data-attr^="sign-in-"]'),
    ).toHaveLength(2);
  });

  it('busy: not pressable, still focused, its words kept for a reader', async () => {
    const user = userEvent.setup();
    render(wayIn({ client: client({ verifyCode: vi.fn(never) }) }));
    await user.type(box(), 'k@example.com{Enter}');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    await user.keyboard('41920');
    expect(button('Sign in')).toBeDisabled();
    await user.keyboard('7');
    await waitFor(() => expect(button('Sign in')).toHaveAttribute('aria-busy', 'true'));
    expect(button('Use a different email')).toBeDisabled();
  });

  it('a press on a provider keeps its button’s focus as it spins, and holds the rest', async () => {
    const user = userEvent.setup();
    const social = vi.fn(never);
    render(wayIn({ methods: { social, passkey: async () => ok } }));
    await user.click(button('Continue with Google'));
    expect(button('Continue with Google')).toHaveAttribute('aria-busy', 'true');
    expect(button('Continue with Google')).toHaveFocus();
    await user.click(button('Continue with Google'));
    expect(social).toHaveBeenCalledTimes(1);
    expect(button('Sign in with a passkey')).toBeDisabled();
    expect(box()).toBeDisabled();
  });

  it('a refused code is said on the field, which takes the focus back', async () => {
    const user = userEvent.setup();
    const verifyCode = vi.fn(
      async (): Promise<AuthOutcome> => ({ ok: false, failure: 'wrong_code' }),
    );
    render(wayIn({ client: client({ verifyCode }) }));
    await user.type(box(), 'k@example.com{Enter}');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    await user.keyboard('419200');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    const code = () => screen.getByRole('textbox', { name: 'Code' });
    await waitFor(() => expect(code()).toHaveFocus());
    // Base UI hangs the message on the slots as a group, as in the app.
    expect(code().closest('[role="group"]')).toHaveAccessibleDescription(/That code doesn’t match/);
    expect(code()).toHaveAttribute('aria-invalid', 'true');
  });

  it('opens on a held code, and says the last way in as part of its button', () => {
    const { unmount } = render(
      wayIn({ lastUsed: 'google', methods: { social: async () => ok }, goingTo: 'lake' }),
    );
    expect(button(/^Continue with Google ?, last used$/)).toBeInTheDocument();
    expect(screen.getByText('Sign in or create an account to see this lake.')).toBeInTheDocument();
    unmount();
    render(wayIn({ held: { to: 'k@example.com', channel: 'email' } }));
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  });

  it('a card with no foot draws none, and a line of its own is an alert', () => {
    const { container } = render(
      <StageAuth>
        <SystemCard>
          <FormLine>Something to fix</FormLine>
        </SystemCard>
      </StageAuth>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something to fix');
    expect(container.querySelector('[data-slot="system-card"]')?.children).toHaveLength(1);
  });
});

describe('before React arrives', () => {
  let root: Root | null = null;
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    host.remove();
  });

  it('keeps what was typed and takes over a press, on the same markup the server drew', async () => {
    const social = vi.fn(never);
    const page = (
      <>
        <EarlyPress />
        {wayIn({ methods: { social } })}
      </>
    );
    vi.stubGlobal('window', undefined);
    let html: string;
    try {
      html = renderToString(page);
    } finally {
      vi.unstubAllGlobals();
    }
    host.innerHTML = html;
    const inert = host.querySelector('script');
    const live = document.createElement('script');
    live.textContent = inert?.textContent ?? '';
    inert?.replaceWith(live);

    const google = within(host).getByRole('button', { name: 'Continue with Google' });
    (within(host).getByRole('textbox') as HTMLInputElement).value = 'k@example.com';
    google.click();
    expect(google).toHaveAttribute(EARLY_MARK);

    const complaints = vi.fn();
    await act(async () => {
      root = hydrateRoot(host, page, { onRecoverableError: complaints });
    });
    await waitFor(() => expect(social).toHaveBeenCalledWith('google'));
    expect(within(host).getByRole('textbox')).toHaveValue('k@example.com');
    expect(complaints).not.toHaveBeenCalled();
  });
});

describe('the two routes', () => {
  it.each([
    ['sign-in', 'in on the stage', 'Create an account', '/sign-up'],
    ['sign-up', 'up on the stage', 'Sign in', '/sign-in'],
  ])('/%s draws its flow on the stage, and leads to the other', async (name, says, link, to) => {
    const { Route } =
      name === 'sign-in'
        ? await import('../../../../routes/sign-in')
        : await import('../../../../routes/sign-up');
    const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;
    const { container } = render(<Page />);
    expect(container).toHaveTextContent(says);
    expect(screen.getByRole('link', { name: link })).toHaveAttribute('href', to);
    // The picture, the header, the footer and the landmark are the stage's.
    expect(container.querySelector('main, header, footer, img')).toBeNull();
  });
});
