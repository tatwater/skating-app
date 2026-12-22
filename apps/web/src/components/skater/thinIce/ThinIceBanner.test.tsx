import {
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_MORE,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_TITLE,
  thinIceLead,
} from '@skating/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';

import { polyfillAnimate } from '../panels/panelTestMocks';
import { THIN_ICE_LINKS_HEAD, ThinIceBanner } from './ThinIceBanner';

beforeAll(polyfillAnimate);

const THIN = { underTwo: true, throughout: true, found: '1.25″' } as const;

describe('ThinIceBanner', () => {
  it('says what was found and what it can do, with no way to dismiss it', () => {
    render(<ThinIceBanner thin={THIN} />);
    const banner = screen.getByRole('note');
    expect(banner).toHaveTextContent(`${thinIceLead(THIN)} ${THIN_ICE_LINE} ${THIN_ICE_MORE}`);
    expect(within(banner).getByText(thinIceLead(THIN)).tagName).toBe('STRONG');
    expect(within(banner).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the whole text from the keyboard at its start, and gives focus back on Escape', async () => {
    const user = userEvent.setup();
    render(<ThinIceBanner thin={THIN} />);
    await user.tab();
    const more = screen.getByRole('button', { name: THIN_ICE_MORE });
    expect(more).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: THIN_ICE_TITLE });
    for (const point of THIN_ICE_POINTS) {
      expect(within(dialog).getByRole('heading', { name: point.heading })).toBeInTheDocument();
      expect(within(dialog).getByText(point.body)).toBeInTheDocument();
    }
    expect(within(dialog).getByText(THIN_ICE_IF_SOMEONE_GOES_IN)).toHaveAttribute(
      'data-slot',
      'thin-ice-rescue',
    );
    expect(within(dialog).getByText(THIN_ICE_NOT_ALL_CLEAR)).toBeInTheDocument();
    // On the text, not on the links at the end of it.
    await waitFor(() => expect(dialog.querySelector('[data-slot="dialog-body"]')).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('sends its links to other people’s guides, in a new tab, and says both', async () => {
    const user = userEvent.setup();
    render(<ThinIceBanner thin={THIN} />);
    await user.click(screen.getByRole('button', { name: THIN_ICE_MORE }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: THIN_ICE_LINKS_HEAD })).toBeInTheDocument();
    for (const link of THIN_ICE_LINKS) {
      const a = within(dialog).getByRole('link', { name: `${link.label} (opens in a new tab)` });
      expect(a).toHaveAttribute('href', link.url);
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    }
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
