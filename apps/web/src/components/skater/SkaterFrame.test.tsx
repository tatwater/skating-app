import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster, toast } from '../kit/toast';
import { usePageArea, usePagePlace } from './pageArea';
import { polyfillAnimate } from './panels/panelTestMocks';
import { SkaterFrame } from './SkaterFrame';

const mac = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/keys', async (load) => ({
  ...(await load<typeof import('@/lib/keys')>()),
  onMac: () => mac.value,
}));

function Place({ name }: { name: string }) {
  usePagePlace(name);
  return null;
}

const frame = (children: React.ReactNode = <p>the page</p>, page = '/latest') => (
  <SkaterFrame
    topBar={<p>the bar</p>}
    dock={<p>the dock</p>}
    overlay={<p>you’re offline</p>}
    page={page}
  >
    {children}
  </SkaterFrame>
);
const page = () => screen.getByRole('main');

beforeAll(polyfillAnimate);
beforeEach(() => {
  mac.value = false;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
});
afterEach(() => {
  // Back to jsdom's own, on `Element`.
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
});

describe('a wheel beside the page', () => {
  it('moves the page from the bar and the dock, in px, lines or pages', () => {
    render(frame());
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100 });
    expect(page().scrollTop).toBe(100);
    fireEvent.wheel(screen.getByText('the dock'), { deltaY: -40 });
    expect(page().scrollTop).toBe(60);
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 3, deltaMode: 1 });
    expect(page().scrollTop).toBe(120);
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 1, deltaMode: 2 });
    expect(page().scrollTop).toBe(720);
  });

  it('moves the page from a notice laid over it, from a toast, and from the bar while one is up', async () => {
    render(
      <>
        {frame()}
        <Toaster />
      </>,
    );
    fireEvent.wheel(screen.getByText('you’re offline'), { deltaY: 100 });
    expect(page().scrollTop).toBe(100);
    act(() => {
      toast({ title: 'Saved' });
    });
    fireEvent.wheel(await screen.findByText('Saved'), { deltaY: 100 });
    expect(page().scrollTop).toBe(200);
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100 });
    expect(page().scrollTop).toBe(300);
  });

  it('is the browser’s own over the page, and nothing when it zooms or goes sideways', () => {
    render(frame());
    fireEvent.wheel(screen.getByText('the page'), { deltaY: 100 });
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100, ctrlKey: true });
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100, shiftKey: true });
    fireEvent.wheel(screen.getByText('the bar'), { deltaX: 100 });
    expect(page().scrollTop).toBe(0);
  });

  it('moves nothing under something modal, and again once that has been closed', () => {
    const { rerender } = render(frame(<div role="dialog">a report</div>));
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100 });
    expect(page().scrollTop).toBe(0);
    rerender(
      frame(
        <div role="dialog" inert>
          a report
        </div>,
      ),
    );
    fireEvent.wheel(screen.getByText('the bar'), { deltaY: 100 });
    expect(page().scrollTop).toBe(100);
  });
});

describe('a key pressed while typing', () => {
  const field = () => screen.getByRole<HTMLInputElement>('searchbox');
  const caret = () => field().selectionStart;
  /** Whether the browser was left to do its own thing with it. */
  const left = (key: string, how = {}) => fireEvent.keyDown(field(), { key, ...how });

  it('never moves the page: Page Up and Down stay, and a Mac’s Home and End move the caret', () => {
    render(frame(<input type="search" defaultValue="narrows" />));
    field().setSelectionRange(3, 3);
    expect(left('PageDown')).toBe(false);
    expect(left('PageUp')).toBe(false);
    // Elsewhere the browser moves the caret itself.
    expect(left('End')).toBe(true);
    expect(caret()).toBe(3);
    mac.value = true;
    expect(left('End')).toBe(false);
    expect(caret()).toBe(7);
    expect(left('Home')).toBe(false);
    expect(caret()).toBe(0);
  });

  it('is the same in a field whose caret can’t be put anywhere from here', () => {
    mac.value = true;
    render(frame(<input type="email" aria-label="Email" />));
    const email = screen.getByLabelText('Email');
    expect(fireEvent.keyDown(email, { key: 'PageDown' })).toBe(false);
    expect(fireEvent.keyDown(email, { key: 'End' })).toBe(true);
  });

  it('leaves every other key, chord, field and place alone', () => {
    mac.value = true;
    render(
      <>
        {frame(
          <>
            <input type="search" />
            <input type="checkbox" />
          </>,
        )}
        <input type="text" aria-label="elsewhere" />
      </>,
    );
    expect(left('a')).toBe(true);
    expect(left('End', { shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'PageDown' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByLabelText('elsewhere'), { key: 'End' })).toBe(true);
  });
});

describe('the page’s place', () => {
  const named = () => page().getAttribute('data-scroll-restoration-id');

  it('is named for the page, and for the list it’s at while that one shows', () => {
    const { rerender } = render(frame());
    expect(named()).toBe('page:/latest');
    rerender(frame(<Place name="q=ice" />));
    expect(named()).toBe('page:/latest:q=ice');
    rerender(frame(<Place name="filters" />));
    expect(named()).toBe('page:/latest:filters');
    // Another page never takes the last one's.
    rerender(frame(undefined, '/about'));
    expect(named()).toBe('page:/about');
  });

  it('is nobody’s outside the frame', () => {
    function Alone() {
      usePagePlace('q=ice');
      return <p>{usePageArea() === null ? 'alone' : 'framed'}</p>;
    }
    render(<Alone />);
    expect(screen.getByText('alone')).toBeInTheDocument();
  });
});
