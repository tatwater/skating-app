import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  OtherSessionsSection,
  type OtherSessionsSectionProps,
  othersWords,
  SIGN_OUT_OTHERS_LABEL,
} from './OtherSessionsSection';

function renderBlock(over: Partial<OtherSessionsSectionProps> = {}) {
  const props: OtherSessionsSectionProps = {
    others: 2,
    busy: false,
    onSignOutOthers: vi.fn(async () => {}),
    ...over,
  };
  const view = render(<OtherSessionsSection {...props} />);
  const rerender = (next: Partial<OtherSessionsSectionProps>) =>
    view.rerender(<OtherSessionsSection {...props} {...next} />);
  return Object.assign(props, { rerender });
}

const button = () => screen.queryByRole('button', { name: SIGN_OUT_OTHERS_LABEL });

describe('othersWords', () => {
  it('counts the other places, one or many, and says when there are none', () => {
    expect(othersWords(0)).toBe('You’re only signed in here.');
    expect(othersWords(1)).toBe('You’re also signed in on 1 other device.');
    expect(othersWords(2)).toBe('You’re also signed in on 2 other devices.');
  });
});

describe('OtherSessionsSection', () => {
  it('says how many other places are signed in, under its heading, with the button', () => {
    renderBlock();
    expect(screen.getByRole('heading', { name: 'Other devices' })).toBeInTheDocument();
    expect(screen.getByText('You’re also signed in on 2 other devices.')).toBeInTheDocument();
    expect(button()).toBeEnabled();
  });

  it('offers no button when nothing else is signed in', () => {
    renderBlock({ others: 0 });
    expect(screen.getByText('You’re only signed in here.')).toBeInTheDocument();
    expect(button()).toBeNull();
  });

  it('says it’s checking while Clerk’s list loads, with nothing to press yet', () => {
    renderBlock({ others: 'checking' });
    expect(screen.getByText('Checking where else you’re signed in…')).toBeInTheDocument();
    expect(button()).toBeNull();
  });

  it('claims no count when the list couldn’t be read, and still offers the button', () => {
    renderBlock({ others: 'unknown' });
    expect(screen.queryByText(/^You’re (also|only) signed in/)).toBeNull();
    expect(button()).toBeEnabled();
  });

  it('signs the others out behind a confirm, closed before the work starts', async () => {
    const props = renderBlock();
    fireEvent.click(button() as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(
      'Every other device and browser, the Gli app on your phone included, will need a new sign-in. You’ll stay signed in here.',
    );
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: SIGN_OUT_OTHERS_LABEL })),
    );
    expect(props.onSignOutOthers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('lets a confirm left open go with the button, so it never comes back by itself', async () => {
    const props = renderBlock();
    fireEvent.click(button() as HTMLElement);
    await screen.findByRole('alertdialog');
    props.rerender({ others: 0 });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    props.rerender({ others: 1 });
    expect(button()).toBeEnabled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('takes no focus when the count changes by itself', () => {
    const props = renderBlock({ others: 'checking' });
    props.rerender({ others: 2 });
    expect(document.activeElement).toBe(document.body);
    // A read on the tab's focus finds nothing left: the button goes, and nothing moves.
    props.rerender({ others: 0 });
    expect(document.activeElement).toBe(document.body);
  });

  it('puts focus on the block when the person’s own press takes the button away', async () => {
    const props = renderBlock();
    const block = screen
      .getByText('You’re also signed in on 2 other devices.')
      .closest('[tabindex]');
    fireEvent.click(button() as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: SIGN_OUT_OTHERS_LABEL })),
    );
    props.rerender({ busy: true });
    // Focus is somewhere else on the page by the time it lands: it stays there.
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    props.rerender({ busy: false, others: 0 });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
    // Pressed again once there's someone to sign out, with focus left on nothing.
    props.rerender({ others: 1 });
    fireEvent.click(button() as HTMLElement);
    const again = await screen.findByRole('alertdialog');
    await act(async () =>
      fireEvent.click(within(again).getByRole('button', { name: SIGN_OUT_OTHERS_LABEL })),
    );
    props.rerender({ busy: true });
    (document.activeElement as HTMLElement | null)?.blur();
    props.rerender({ busy: false, others: 0 });
    expect(document.activeElement).toBe(block);
  });

  it('holds the button while it works', () => {
    renderBlock({ busy: true });
    expect(screen.getByRole('button', { name: SIGN_OUT_OTHERS_LABEL })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });
});
