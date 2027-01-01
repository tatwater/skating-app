import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Input } from '../../kit/input';
import { OrSplit } from '../settings/SettingsParts';
import { AuthField } from './AuthField';
import { ChipLink } from './ChipLink';
import { type AuthCodeClient, CodeFlow } from './CodeFlow';
import { CodeField, CodeStepActions, CodeSubmit, ResendButton } from './CodeStep';
import { MarkedWords, OtherMethods } from './MethodButtons';
import { FormLine, SystemCard, SystemCardHead } from './SystemStage';

vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));

/**
 * **With no look provided, every shared part of the sign-in cards draws what it drew before the
 * signed-out pages had one** (D537), markup and class names alike. The snapshots were written from
 * the code as it stood before the look existed, so a difference here is a signed-in screen that
 * changed: the settings, the profile dialogs, onboarding, the way back from a provider. Update one
 * only when that screen is meant to change.
 */
const nothing = () => undefined;
const html = (el: ReactElement) => renderToString(el).replaceAll('><', '>\n<');

const PARTS: Record<string, ReactElement> = {
  'the card and its head': (
    <SystemCard foot={<span data-slot="foot-words">Foot</span>}>
      <SystemCardHead kicker="Welcome" step="1 / 2" title="Title">
        The lede.
      </SystemCardHead>
      <FormLine>Something to fix</FormLine>
    </SystemCard>
  ),
  'the wide card, with no foot': <SystemCard wide>Body</SystemCard>,
  'a field that is fine': (
    <AuthField label="Email address">
      <Input type="email" />
    </AuthField>
  ),
  'a field that needs fixing': (
    <AuthField label="Email address" need="Not an address." after={<i>after</i>}>
      <Input type="email" />
    </AuthField>
  ),
  'the code field': (
    <CodeField
      value="41"
      onValueChange={nothing}
      disabled={false}
      need={null}
      refused={null}
      rootRef={null}
    />
  ),
  'the code field, refused': (
    <CodeField
      value="419200"
      onValueChange={nothing}
      disabled={false}
      need="That code doesn’t match."
      refused="419200"
      rootRef={null}
    />
  ),
  'the code step’s buttons': (
    <CodeStepActions>
      <CodeSubmit code="419207" refused={null} loading={false}>
        Sign in
      </CodeSubmit>
      <CodeSubmit code="419207" refused={null} loading>
        Sign in
      </CodeSubmit>
      <CodeSubmit code="4" refused={null} loading={false} data-attr="confirm">
        Sign in
      </CodeSubmit>
      <ResendButton cooldown={22} loading={false} onClick={nothing} />
      <ResendButton cooldown={0} loading onClick={nothing} words="Email a new code" />
      <ResendButton cooldown={0} loading={false} onClick={nothing} className="mt-2" />
    </CodeStepActions>
  ),
  'the other ways in, one last used': (
    <OtherMethods
      mode="sign-in"
      social={nothing}
      passkey={nothing}
      busy={null}
      lastUsed="passkey"
    />
  ),
  'the other ways in, one under way': (
    <OtherMethods mode="sign-up" social={nothing} busy="google" />
  ),
  'marked words': <MarkedWords lastUsed>Words</MarkedWords>,
  'the "or" rule': <OrSplit above={<i>a</i>} below={<i>b</i>} />,
  'the link chip': <ChipLink link={<a href="/x">x</a>}>Sign in</ChipLink>,
};

describe('with no look provided, today’s markup', () => {
  it.each(Object.keys(PARTS))('%s', (name) => {
    expect(html(PARTS[name] as ReactElement)).toMatchSnapshot();
  });

  const ok = { ok: true } as const;
  const client = (): AuthCodeClient => ({
    sendCode: async () => ok,
    resendCode: async () => ok,
    verifyCode: async () => ({ ok: false, failure: 'wrong_code' }),
    reset: async () => undefined,
  });
  // `data-touched` is left out: the field has it if it lost focus while the code was being checked,
  // which is a matter of timing, and nothing is drawn by it.
  const drawn = (el: HTMLElement) =>
    el.innerHTML.replaceAll(' data-touched=""', '').replaceAll('><', '>\n<');

  it('the sign-in card, with every way in', () => {
    const { container } = render(
      <CodeFlow
        mode="sign-in"
        client={client()}
        phone={client()}
        methods={{ social: async () => ok, passkey: async () => ok }}
        lastUsed="email_code"
        goingTo={{ kind: 'report' }}
        initialFailure="ticket"
        otherLink={<a href="/sign-up">Create an account</a>}
      />,
    );
    expect(drawn(container)).toMatchSnapshot();
  });

  it('the sign-up card, then its code step, refused', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <CodeFlow mode="sign-up" client={client()} otherLink={<a href="/sign-in">Sign in</a>} />,
    );
    expect(drawn(container)).toMatchSnapshot('email');
    await user.type(screen.getByRole('textbox', { name: 'Email address' }), 'k@example.com{Enter}');
    await screen.findByText('Check your email');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    await user.keyboard('419200');
    await screen.findByRole('alert');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus());
    expect(drawn(container)).toMatchSnapshot('refused');
  });
});
