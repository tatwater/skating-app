import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrSplit } from './SettingsParts';

const rule = () => screen.queryByText('or');

describe('OrSplit', () => {
  it('rules "or" between two ways, in order', () => {
    const { container } = render(<OrSplit above={<p>First</p>} below={<p>Second</p>} />);
    expect(container).toHaveTextContent('FirstorSecond');
  });

  it('draws one side alone, with nothing to divide', () => {
    const { rerender } = render(<OrSplit above={<p>First</p>} below={false} />);
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(rule()).toBeNull();
    rerender(<OrSplit above={null} below={<p>Second</p>} />);
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(rule()).toBeNull();
  });

  it('draws nothing with neither', () => {
    const { container } = render(<OrSplit above={null} below={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps what is typed above as the other way comes and goes', () => {
    const field = <input aria-label="Address" />;
    const { rerender } = render(<OrSplit above={field} below={<p>Second</p>} />);
    const typed = screen.getByRole('textbox');
    rerender(<OrSplit above={field} below={null} />);
    expect(screen.getByRole('textbox')).toBe(typed);
  });
});
