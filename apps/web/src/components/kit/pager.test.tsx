import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Pager } from './pager';

/** The pager: its page math (from 0, said from 1), its ends, and its words. */

const pager = (page: number, pages: number, onPage = vi.fn()) => {
  const view = render(
    <Pager aria-label="The list’s pages" page={page} pages={pages} onPage={onPage} />,
  );
  return { ...view, onPage };
};

const button = (name: string) => screen.getByRole('button', { name });

describe('Pager', () => {
  it('draws only Page 1 of 1 for one page or none — no buttons, no navigation', () => {
    for (const pages of [0, 1]) {
      const { container, unmount } = pager(0, pages);
      expect(container.textContent).toBe('Page 1 of 1');
      expect(screen.queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryByRole('navigation')).toBeNull();
      unmount();
    }
  });

  it('keeps a way back from a later page while the count still says one page or none', async () => {
    for (const pages of [0, 1]) {
      const { onPage, unmount } = pager(5, pages);
      expect(screen.getByText('Page 6 of 1')).toBeInTheDocument();
      expect(button('Next')).toBeDisabled();
      expect(button('Last')).toBeDisabled();
      await userEvent.click(button('First'));
      expect(onPage).toHaveBeenLastCalledWith(0);
      await userEvent.click(button('Previous'));
      expect(onPage).toHaveBeenLastCalledWith(4);
      unmount();
    }
  });

  it('says the page from 1 and the count with grouping', () => {
    const { container } = pager(1_233, 4_000);
    expect(container.querySelector('[data-slot="pager-page-of"]')?.textContent).toBe(
      'Page 1,234 of 4,000',
    );
  });

  it('is a named navigation whose page line is a polite live region', () => {
    const { container } = pager(2, 5);
    expect(screen.getByRole('navigation', { name: 'The list’s pages' })).toBeInTheDocument();
    expect(container.querySelector('[data-slot="pager-page-of"]')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('goes first, back one, on one and last from a middle page', async () => {
    const { onPage } = pager(2, 5);
    for (const [name, to] of [
      ['First', 0],
      ['Previous', 1],
      ['Next', 3],
      ['Last', 4],
    ] as const) {
      await userEvent.click(button(name));
      expect(onPage).toHaveBeenLastCalledWith(to);
    }
    expect(onPage).toHaveBeenCalledTimes(4);
  });

  it('disables First and Previous on the first page, never hiding them', () => {
    pager(0, 5);
    expect(button('First')).toBeDisabled();
    expect(button('Previous')).toBeDisabled();
    expect(button('Next')).toBeEnabled();
    expect(button('Last')).toBeEnabled();
  });

  it('disables Next and Last on the last page', () => {
    pager(4, 5);
    expect(button('First')).toBeEnabled();
    expect(button('Previous')).toBeEnabled();
    expect(button('Next')).toBeDisabled();
    expect(button('Last')).toBeDisabled();
  });

  it('keeps only the way back from a page past the known end', async () => {
    const { onPage } = pager(12, 5);
    expect(button('Next')).toBeDisabled();
    expect(button('Last')).toBeDisabled();
    expect(screen.getByText('Page 13 of 5')).toBeInTheDocument();
    await userEvent.click(button('First'));
    expect(onPage).toHaveBeenLastCalledWith(0);
    await userEvent.click(button('Previous'));
    expect(onPage).toHaveBeenLastCalledWith(11);
  });

  it('takes the caller’s words, keeping the defaults it doesn’t replace', () => {
    render(
      <Pager
        aria-label="Pages"
        page={0}
        pages={3}
        onPage={() => {}}
        words={{ first: 'Newest', pageOf: (p, n) => `${p} / ${n}` }}
      />,
    );
    expect(button('Newest')).toBeInTheDocument();
    expect(button('Last')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('keeps a default for a word the caller left undefined', () => {
    const words: { pageOf?: (p: number, n: number) => string; first?: string } = {};
    render(
      <Pager
        aria-label="Pages"
        page={0}
        pages={3}
        onPage={() => {}}
        words={{ pageOf: words.pageOf, first: words.first } as never}
      />,
    );
    expect(button('First')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('lets the caller name its slot', () => {
    const { container } = render(
      <Pager data-slot="list-pager" aria-label="Pages" page={0} pages={1} onPage={() => {}} />,
    );
    expect(container.querySelector('[data-slot="list-pager"]')).not.toBeNull();
  });
});
