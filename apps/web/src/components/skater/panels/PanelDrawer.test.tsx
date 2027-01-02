import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { Dialog, DialogContent, DialogTitle } from '../../kit/dialog';
import { CardHead, useCardEscape } from './InsetCard';
import { PanelDrawer, PanelDrawerHost } from './PanelDrawer';
import { polyfillAnimate } from './panelTestMocks';

vi.mock('@tanstack/react-router', async () => (await import('./panelTestMocks')).panelRouter);

beforeAll(polyfillAnimate);
beforeEach(() => useChromeStore.setState({ overlay: null }));

/** An armed confirm inside the card: Esc disarms it before it closes anything. */
function Armed() {
  const [armed, setArmed] = useState(true);
  useCardEscape(armed, () => setArmed(false));
  return <p>{armed ? 'Armed' : 'Disarmed'}</p>;
}

function Page({
  title = 'Mascoma South',
  onClose = vi.fn(),
  backTo = 'Latest' as string | null,
  open = true,
  foot,
}: {
  title?: string;
  onClose?: () => void;
  backTo?: string | null;
  open?: boolean;
  foot?: React.ReactNode;
}) {
  return (
    <PanelDrawerHost
      drawer={
        open ? (
          <PanelDrawer
            backTo={backTo}
            onClose={onClose}
            returnKey="report:r1"
            label="Report"
            foot={foot}
          >
            <CardHead kind="Report" title={title} where="Today · off the ice 11:40 AM" />
            <Armed />
          </PanelDrawer>
        ) : undefined
      }
    >
      <a href="/latest?report=r1" data-panel-trigger="report:r1">
        Report on Mascoma South
      </a>
    </PanelDrawerHost>
  );
}

/** Base UI waits for the popup's own animations before it takes it away: these run until told. */
function holdAnimations(): () => void {
  let finish = () => {};
  const finished = new Promise<void>((done) => {
    finish = done;
  });
  const had = Element.prototype.getAnimations;
  Element.prototype.getAnimations = () => [
    { finished, pending: false, playState: 'running' } as never,
  ];
  onTestFinished(() => {
    Element.prototype.getAnimations = had;
  });
  return () => {
    Element.prototype.getAnimations = () => [];
    finish();
  };
}

describe('PanelDrawer', () => {
  it('opens in the page it covers, names its kind once, and moves focus in', async () => {
    render(<Page foot={<button type="button">Flag</button>} />);
    const drawer = await screen.findByRole('dialog', { name: 'Mascoma South' });
    expect(drawer).toHaveAttribute('data-slot', 'panel-drawer');
    expect(drawer).toHaveAttribute('data-size', 'md');
    expect(drawer.closest('[data-slot="panel-drawer-host"]')).not.toBeNull();
    expect(within(drawer).getAllByText('Report')).toHaveLength(1);
    expect(within(drawer).getByRole('button', { name: /Back to Latest/ })).toBeInTheDocument();
    expect(drawer.querySelector('[data-slot="panel-drawer-foot"]')).toHaveTextContent('Flag');
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
  });

  it('says only "Back" while the host is unknown, and has no foot without one', async () => {
    render(<Page backTo={null} />);
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByRole('button', { name: /^Back/ })).not.toHaveTextContent('to');
    expect(drawer.querySelector('[data-slot="panel-drawer-foot"]')).toBeNull();
  });

  it('disarms an armed confirm on the first Esc, closes on the next, and on the head', async () => {
    const onClose = vi.fn();
    render(<Page onClose={onClose} />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('Disarmed')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: /Back to Latest/ }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('puts focus back on the row that opens it when it goes', async () => {
    const { rerender } = render(<Page />);
    await screen.findByRole('dialog');
    rerender(<Page open={false} />);
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Report on Mascoma South' })).toHaveFocus(),
    );
  });

  it('gives the page back as it starts to go, keeps its words while it does, and then is gone', async () => {
    const onClose = vi.fn();
    const finish = holdAnimations();
    const { rerender } = render(<Page onClose={onClose} />);
    const drawer = await screen.findByRole('dialog');
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    rerender(<Page open={false} title="No longer there" />);
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Report on Mascoma South' })).toHaveFocus(),
    );
    expect(drawer).toBeInTheDocument();
    expect(drawer).toHaveAttribute('inert');
    expect(drawer).toHaveTextContent('Mascoma South');
    // It's closed already: another Esc is the page's own.
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(document.querySelector('[data-slot="panel-drawer"]')).toBeNull());
    expect(screen.getByRole('link', { name: 'Report on Mascoma South' })).toHaveFocus();
  });

  it('says what it said as it was closed, whatever comes of its report, and takes no focus once gone', async () => {
    const finish = holdAnimations();
    let remove = () => {};
    function Live() {
      const [there, setThere] = useState(true);
      remove = () => setThere(false);
      return (
        <PanelDrawer backTo="Latest" onClose={vi.fn()} returnKey="report:r1" label="Report">
          <p>{there ? 'Gray ice by the bridge' : 'This report isn’t here any more'}</p>
        </PanelDrawer>
      );
    }
    const page = (drawer?: React.ReactNode) => (
      <PanelDrawerHost drawer={drawer}>
        <button type="button" data-panel-trigger="report:r1">
          The card
        </button>
      </PanelDrawerHost>
    );
    const { rerender } = render(page(<Live />));
    const drawer = await screen.findByRole('dialog');
    rerender(page());
    const card = screen.getByRole('button', { name: 'The card' });
    await waitFor(() => expect(card).toHaveFocus());
    act(() => remove());
    expect(drawer).toHaveTextContent('Gray ice by the bridge');
    // The reader has pressed somewhere else on the page by then.
    act(() => card.blur());
    finish();
    await waitFor(() => expect(document.querySelector('[data-slot="panel-drawer"]')).toBeNull());
    await new Promise((done) => setTimeout(done, 100));
    expect(document.body).toHaveFocus();
  });

  it('goes at once with a question open over it, which goes too, and the focus is back at the card', async () => {
    holdAnimations();
    const page = (open: boolean) => (
      <PanelDrawerHost
        drawer={
          open ? (
            <PanelDrawer backTo="Latest" onClose={vi.fn()} returnKey="report:r1" label="Report">
              <p>The report</p>
              <Dialog open>
                <DialogContent>
                  <DialogTitle>Flag this report</DialogTitle>
                  <input aria-label="Note" />
                </DialogContent>
              </Dialog>
            </PanelDrawer>
          ) : undefined
        }
      >
        <button type="button" data-panel-trigger="report:r1">
          The card
        </button>
      </PanelDrawerHost>
    );
    const { rerender } = render(page(true));
    const note = await screen.findByLabelText('Note');
    act(() => note.focus());
    // The browser's Back, which asks nobody.
    rerender(page(false));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'The card' })).toHaveFocus());
  });

  it('opened again on its way out, it stays, live, with the focus in it', async () => {
    const finish = holdAnimations();
    const { rerender } = render(<Page />);
    const drawer = await screen.findByRole('dialog');
    rerender(<Page open={false} />);
    await waitFor(() => expect(drawer).toHaveAttribute('inert'));
    rerender(<Page title="Mascoma North" />);
    await waitFor(() => expect(drawer).not.toHaveAttribute('inert'));
    expect(screen.getAllByRole('dialog')).toEqual([drawer]);
    expect(drawer).toHaveTextContent('Mascoma North');
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    finish();
    await act(async () => {});
    expect(drawer).toBeInTheDocument();
  });

  it('shows one report opened from another where the last one stood', async () => {
    const { rerender } = render(<Page key="r1" open={false} />);
    const report = (key: string, title: string) => (
      <PanelDrawerHost
        drawer={
          <PanelDrawer
            key={key}
            backTo="Latest"
            onClose={vi.fn()}
            returnKey="report:r1"
            label="Report"
          >
            <CardHead kind="Report" title={title} where="Today" />
          </PanelDrawer>
        }
      >
        page
      </PanelDrawerHost>
    );
    rerender(report('r1', 'Mascoma South'));
    await screen.findByRole('dialog', { name: 'Mascoma South' });
    rerender(report('r2', 'Mascoma North'));
    const next = screen.getByRole('dialog');
    expect(next).toHaveTextContent('Mascoma North');
    expect(next).not.toHaveAttribute('data-starting-style');
  });

  it('keeps nothing of a page whose drawer never drew', () => {
    const { rerender } = render(
      <PanelDrawerHost drawer={<p>nothing yet</p>}>page</PanelDrawerHost>,
    );
    expect(screen.getByText('nothing yet')).toBeInTheDocument();
    rerender(<PanelDrawerHost>page</PanelDrawerHost>);
    expect(screen.queryByText('nothing yet')).toBeNull();
  });

  it('portals where it is told to instead, when a container is given', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    render(
      <PanelDrawer
        backTo="Latest"
        onClose={vi.fn()}
        returnKey="report:r1"
        label="Report"
        container={target}
      >
        <p>the card</p>
      </PanelDrawer>,
    );
    await waitFor(() => expect(target).toHaveTextContent('the card'));
    target.remove();
  });
});
