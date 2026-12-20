import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_CONSENT, PhoneSection, type PhoneSectionProps } from './PhoneSection';

const NUMBER = '+16125550123';

function renderBlock(over: Partial<PhoneSectionProps> = {}) {
  const props: PhoneSectionProps = {
    number: null,
    unconfirmed: null,
    step: 'idle',
    pending: null,
    busy: null,
    cooldown: 0,
    onStart: vi.fn(),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    onSend: vi.fn(),
    onResend: vi.fn(),
    onVerify: vi.fn(),
    onRemove: vi.fn(async () => true),
    ...over,
  };
  const view = render(<PhoneSection {...props} />);
  return { props, view };
}

describe('PhoneSection', () => {
  it('offers to add a number when the account has none', () => {
    const { props } = renderBlock();
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone number' }));
    expect(props.onStart).toHaveBeenCalled();
    expect(screen.getByText(/US and Canadian mobile numbers only/)).toBeInTheDocument();
  });

  it('takes a number however it is typed, with the consent line beside it, and sends E.164', async () => {
    const user = userEvent.setup();
    const { props } = renderBlock({ step: 'enter' });
    const field = screen.getByRole('textbox', { name: 'Your mobile number' });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('type', 'tel');
    expect(screen.getByText(PHONE_CONSENT)).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Text me a code' });
    await user.type(field, '612 555');
    expect(send).toBeDisabled();
    await user.type(field, '-0123{Enter}');
    expect(props.onSend).toHaveBeenCalledWith(NUMBER);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it('asks for the texted code, naming only the last four digits, and waits out the resend', async () => {
    const user = userEvent.setup();
    const { props } = renderBlock({ step: 'code', pending: NUMBER, cooldown: 24 });
    // True whether or not a code went out (D475: Strict sends nothing to a number already taken).
    expect(
      screen.getByText(
        'A code is on its way to the number ending in 0123, unless it’s already on another Gli account. It can take a minute.',
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/612|555/);
    expect(screen.getByRole('button', { name: 'Send a new code · 0:24' })).toBeDisabled();
    const confirm = screen.getByRole('button', { name: 'Confirm number' });
    expect(confirm).toBeDisabled();
    await user.keyboard('419207');
    await user.click(confirm);
    expect(props.onVerify).toHaveBeenCalledWith('419207');
  });

  it('resends once the clock has run out', () => {
    const { props } = renderBlock({ step: 'code', pending: NUMBER });
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(props.onResend).toHaveBeenCalled();
  });

  it('shows a confirmed number masked, and removes it behind a confirm', async () => {
    const { props } = renderBlock({ number: NUMBER });
    expect(screen.getByText('(•••) •••-0123')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a phone number' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/612|555/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove phone number' }));
    expect(await screen.findByText('Remove this number?')).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      /number ending in 0123 anymore. You can still sign in with a code sent to your email/,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove number' }));
    });
    expect(props.onRemove).toHaveBeenCalled();
  });

  it('shows a number never confirmed, with Confirm and Remove, so it is never left unseen', async () => {
    const { props } = renderBlock({ unconfirmed: NUMBER });
    expect(screen.getByText('(•••) •••-0123')).toBeInTheDocument();
    expect(screen.getByText(/Not confirmed yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a phone number' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(props.onConfirm).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove phone number' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'The number ending in 0123 comes off your account.',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove number' }));
    });
    expect(props.onRemove).toHaveBeenCalled();
  });

  it('says a number it can’t text once the person moves on, and not while they type', async () => {
    const user = userEvent.setup();
    const { props } = renderBlock({ step: 'enter' });
    const field = screen.getByRole('textbox', { name: 'Your mobile number' });
    await user.type(field, '+44 20 7946 0958');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter a US or Canadian number, like (612) 555-0123.',
    );
    expect(field).toHaveAttribute('aria-invalid', 'true');
    await user.clear(field);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.type(field, '555-0100{Enter}');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it('holds every control while something is under way', () => {
    renderBlock({ step: 'enter', busy: 'sending' });
    expect(screen.getByRole('textbox', { name: 'Your mobile number' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Text me a code' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('forgets what was typed when the form closes', async () => {
    const user = userEvent.setup();
    const { props, view } = renderBlock({ step: 'enter' });
    await user.type(screen.getByRole('textbox', { name: 'Your mobile number' }), '612');
    view.rerender(<PhoneSection {...props} step="idle" />);
    view.rerender(<PhoneSection {...props} step="enter" />);
    expect(screen.getByRole('textbox', { name: 'Your mobile number' })).toHaveValue('');
  });
});
