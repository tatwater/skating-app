import { render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { CodeField, focusCodeField, ResendButton } from './CodeStep';

function Field({ value }: { value: string }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <>
      <CodeField
        rootRef={root}
        value={value}
        disabled={false}
        need={null}
        refused={null}
        onValueChange={() => {}}
      />
      <button type="button" onClick={() => focusCodeField(root.current)}>
        Focus
      </button>
    </>
  );
}

const slot = (n: number) => screen.getByRole('textbox', { name: `Digit ${n} of 6` });
/** Runs the handler without moving focus to the button, as an answer landing does. */
const refocus = () => screen.getByRole('button', { name: 'Focus' }).click();

describe('focusCodeField', () => {
  it('leaves a code being typed where it is: the slot typed into can be ahead of the one it roves to', () => {
    render(<Field value="419" />);
    slot(2).focus();
    const roves = document.querySelector('[data-slot="code-input"] input[tabindex="0"]');
    // Held apart, as a slow render leaves them for a beat.
    roves?.setAttribute('tabindex', '-1');
    slot(5).setAttribute('tabindex', '0');
    const at = document.activeElement;
    refocus();
    expect(document.activeElement).toBe(at);
  });

  it('starts an empty field at its first slot, wherever the last code left off', () => {
    const view = render(<Field value="419207" />);
    slot(6).focus();
    view.rerender(<Field value="" />);
    refocus();
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus();
  });

  it('takes focus from anywhere else, and does nothing with no field', () => {
    render(<Field value="" />);
    refocus();
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus();
    expect(() => focusCodeField(null)).not.toThrow();
  });
});

describe('ResendButton', () => {
  it('says its own words, or the screen’s, with the wait while the clock runs', () => {
    const view = render(<ResendButton cooldown={0} loading={false} onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    view.rerender(
      <ResendButton words="Text a new code" cooldown={27} loading={false} onClick={() => {}} />,
    );
    expect(screen.getByRole('button', { name: 'Text a new code · 0:27' })).toBeDisabled();
  });
});
