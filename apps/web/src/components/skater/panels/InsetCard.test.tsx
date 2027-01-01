import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';

import { panelRouter, polyfillAnimate, stubPhone } from './panelTestMocks';

vi.mock('@tanstack/react-router', () => panelRouter);

import { Dialog, DialogContent, DialogTitle } from '../../kit/dialog';
import {
  CardHead,
  CardNote,
  CardRule,
  CardSection,
  InsetCard,
  PanelColumn,
  PanelLoading,
  PanelUnavailable,
  useCardEscape,
} from './InsetCard';

beforeAll(polyfillAnimate);
beforeEach(() => useChromeStore.setState({ overlay: null }));
afterEach(() => vi.restoreAllMocks());

function Card({
  onClose = vi.fn(),
  backTo = 'Mascoma Lake' as string | null,
  body = <CardHead kind="Report" title="Mascoma South" where="Today · off the ice 11:40 AM" />,
  foot,
}: {
  onClose?: () => void;
  backTo?: string | null;
  body?: React.ReactNode;
  foot?: React.ReactNode;
}) {
  return (
    <PanelColumn behind={<a href="/report/r1">behind</a>}>
      <InsetCard backTo={backTo} onClose={onClose} returnKey="report:r1" label="Report" foot={foot}>
        {body}
      </InsetCard>
    </PanelColumn>
  );
}

const card = () => document.querySelector<HTMLElement>('[data-slot="inset-card"]');

describe('InsetCard', () => {
  it('heads back to the lake, names itself by its title, and moves focus in', async () => {
    render(<Card />);
    const dialog = await screen.findByRole('dialog', { name: 'Mascoma South' });
    expect(screen.getByRole('button', { name: /Back to Mascoma Lake/ })).toBeInTheDocument();
    expect(screen.getByText('Esc')).toBeInTheDocument();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    // It portals into the column it covers, over what's behind.
    expect(dialog.closest('[data-slot="panel-column"]')).not.toBeNull();
    expect(screen.getByText('behind')).toBeInTheDocument();
  });

  it('is dimmed with the whole window under a map opened from it, which is wider than the card', async () => {
    render(
      <Card
        body={
          <Dialog open>
            <DialogContent size="viewer">
              <DialogTitle>Move it</DialogTitle>
            </DialogContent>
          </Dialog>
        }
      />,
    );
    await screen.findByRole('dialog', { name: 'Move it' });
    expect(document.querySelector('[data-slot="dialog-scrim"].bg-scrim-deep')).not.toBeNull();
  });

  it('paints its own opaque ground, so the map never shows through', () => {
    render(<Card />);
    const column = document.querySelector('[data-slot="panel-column"]') as HTMLElement;
    // `bg-bg` is the page ground, an opaque token in every theme. Below `md` there's no column: the
    // class hides it for the moment before the browser says it's a phone.
    expect(column.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-bg', 'max-w-full', 'h-full', 'max-md:hidden']),
    );
  });

  it('says only "Back" while the lake is unknown', async () => {
    render(<Card backTo={null} body={<PanelLoading />} />);
    expect(await screen.findByRole('button', { name: /^Back/ })).toHaveTextContent(/^Back/);
    expect(screen.queryByText(/Back to/)).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Report' })).toBeInTheDocument();
  });

  it('closes on Esc and on the head', async () => {
    const onClose = vi.fn();
    render(<Card onClose={onClose} />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: /Back to Mascoma Lake/ }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('never closes on a press outside it — the map beside it stays live', async () => {
    const onClose = vi.fn();
    render(
      <>
        <button type="button">map</button>
        <Card onClose={onClose} />
      </>,
    );
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'map' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves Esc to an open top-bar plate', async () => {
    const onClose = vi.fn();
    render(<Card onClose={onClose} />);
    await screen.findByRole('dialog');
    act(() => useChromeStore.setState({ overlay: 'notifications' }));
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets an armed confirm inside take Esc first: one Esc per screen', async () => {
    const onClose = vi.fn();
    function Armed() {
      const [armed, setArmed] = useState(true);
      useCardEscape(armed, () => setArmed(false));
      return <p>{armed ? 'armed' : 'at rest'}</p>;
    }
    render(<Card onClose={onClose} body={<Armed />} />);
    await screen.findByText('armed');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('at rest')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('puts focus back on the row that opened it when it goes', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
      fn(0);
      return 0;
    });
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          {!open && (
            <a href="/report/r1" data-panel-trigger="report:r1">
              Pat’s report
            </a>
          )}
          {open && <Card onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Page />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(card()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Pat’s report' }));
  });

  it('rules off a foot for its actions', async () => {
    render(<Card foot={<button type="button">Helpful</button>} />);
    const foot = await waitFor(() => {
      const el = document.querySelector('[data-slot="inset-card-foot"]');
      if (el === null) throw new Error('no foot');
      return el;
    });
    expect(foot).toHaveTextContent('Helpful');
    // Report text and names never reach autocapture (D240).
    expect(document.querySelector('[data-slot="inset-card-body"]')).toHaveClass('ph-no-capture');
  });

  it('portals into a given container outside a column', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    render(
      <InsetCard
        backTo="Mascoma Lake"
        onClose={vi.fn()}
        returnKey="x"
        label="Report"
        container={host}
      >
        <p>inside</p>
      </InsetCard>,
    );
    await waitFor(() => expect(host).toHaveTextContent('inside'));
    host.remove();
  });
});

describe('InsetCard on a phone', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = stubPhone();
  });
  afterEach(() => restore());

  const snap = () => useChromeStore.getState().phoneDrawerSnap;

  it('opens in the lake’s sheet at half, named by its title, with focus on the card', async () => {
    const onClose = vi.fn();
    render(<Card onClose={onClose} foot={<button type="button">Rate</button>} />);
    const sheet = await screen.findByRole('dialog', { name: 'Mascoma South' });
    expect(sheet).toHaveAttribute('data-slot', 'phone-lake-drawer');
    expect(card()).toBeNull();
    expect(snap()).toBe('half');
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-slot', 'phone-card'));
    // Nothing of the column is left between the sheet and the map.
    expect(document.querySelector('[data-slot="panel-column"]')).toHaveClass('contents');
    // The sheet scrolls the body and leaves the foot where it is.
    const scroller = sheet.querySelector('[data-sheet-scroller]') as HTMLElement;
    expect(scroller).toHaveTextContent('Mascoma South');
    expect(scroller).toHaveClass('ph-no-capture');
    expect(scroller).not.toContainElement(screen.getByRole('button', { name: 'Rate' }));

    await userEvent.click(screen.getByRole('button', { name: 'Back to Mascoma Lake' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close Report' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('says only "Back" while the lake is unknown, and rules off no empty foot', async () => {
    render(<Card backTo={null} body={<PanelLoading />} />);
    expect(await screen.findByRole('button', { name: 'Back' })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="inset-card-foot"]')).toBeNull();
  });

  it('steps down on Esc: full, half, closed', async () => {
    const onClose = vi.fn();
    render(<Card onClose={onClose} />);
    await screen.findByRole('dialog');
    act(() => useChromeStore.getState().setPhoneDrawerSnap('full'));
    await userEvent.keyboard('{Escape}');
    expect(snap()).toBe('half');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('lets an armed confirm take Esc first, unless a plate over the page has it', async () => {
    const onClose = vi.fn();
    function Armed() {
      const [armed, setArmed] = useState(true);
      useCardEscape(armed, () => setArmed(false));
      return <p>{armed ? 'armed' : 'at rest'}</p>;
    }
    render(<Card onClose={onClose} body={<Armed />} />);
    await screen.findByText('armed');
    act(() => useChromeStore.setState({ overlay: 'notifications' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('armed')).toBeInTheDocument();
    act(() => useChromeStore.setState({ overlay: null }));
    await userEvent.keyboard('a{Escape}');
    expect(screen.getByText('at rest')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('opens up for typing, not for a press on a button', async () => {
    render(
      <Card
        body={
          <>
            <button type="button">Still here</button>
            <textarea aria-label="Add a comment" />
          </>
        }
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Still here' }));
    expect(snap()).toBe('half');
    await userEvent.click(screen.getByRole('textbox', { name: 'Add a comment' }));
    expect(snap()).toBe('full');
  });
});

describe('card parts', () => {
  it('draws the sections, notes, rule, loading and unavailable states', async () => {
    render(
      <Card
        body={
          <>
            <CardSection label="Ice types">
              <span>Black ice</span>
            </CardSection>
            <CardNote>May have thickened or reopened since.</CardNote>
            <CardRule />
            <PanelUnavailable title="Hazard not found">
              This marker isn’t available.
            </PanelUnavailable>
          </>
        }
      />,
    );
    expect(await screen.findByRole('heading', { name: 'Ice types' })).toBeInTheDocument();
    expect(screen.getByText('May have thickened or reopened since.')).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Hazard not found' })).toBeInTheDocument();
  });

  it('marks loading busy', async () => {
    render(<Card body={<PanelLoading />} />);
    const loading = await waitFor(() => {
      const el = document.querySelector('[data-slot="panel-loading"]');
      if (el === null) throw new Error('no loading');
      return el;
    });
    expect(loading).toHaveAttribute('aria-busy', 'true');
  });
});
