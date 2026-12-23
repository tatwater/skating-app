import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { WarningLine, WarningLineAction } from './warning-line';

describe('WarningLine', () => {
  it('is a note a reader comes to, never an alert that interrupts, with its action inside it', () => {
    const more = vi.fn();
    render(
      <WarningLine
        className="-mx-2"
        lead="Lead."
        action={<WarningLineAction onClick={more}>More</WarningLineAction>}
      >
        The rest of it.
      </WarningLine>,
    );
    const line = screen.getByRole('note');
    expect(line).toHaveTextContent('Lead. The rest of it. More');
    expect(line).toHaveClass('-mx-2');
    expect(line).not.toHaveAttribute('aria-live');
    expect(screen.queryByRole('alert')).toBeNull();
    // The sign is for the eye; the words say it.
    expect(line.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(more).toHaveBeenCalledOnce();
  });

  it('stands without an action', () => {
    render(<WarningLine lead="Lead.">The rest.</WarningLine>);
    expect(screen.getByRole('note')).toHaveTextContent('Lead. The rest.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
