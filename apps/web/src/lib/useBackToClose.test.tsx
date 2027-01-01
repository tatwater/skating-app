import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  type RouterHistory,
  RouterProvider,
  useBlocker,
} from '@tanstack/react-router';
import { act, render, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hearBackFirst } from './backStack';
import { BackLayerScope, BackToCloseProvider, backStackOf, useBackToClose } from './useBackToClose';

/**
 * Against the browser's own history (jsdom's) and the real router over it. jsdom drops a step that's
 * still on its way when another is asked for, which a browser never does: so what's counted is how
 * many steps were asked for (`steps`), not only where it ended up.
 */
let history: RouterHistory;
let destroy = () => {};
const { go } = History.prototype;
let steps: { mock: { calls: unknown[][] } };
const heard = vi.fn();
let set: Record<string, (open: boolean) => void> = {};
let shown: Record<string, boolean> = {};

const LAKE = '/water/mascoma?tab=reports';

function Overlay({
  as,
  enabled = true,
  starts = false,
  onBack,
  children,
}: {
  as: string;
  enabled?: boolean;
  starts?: boolean;
  /** What it does when it's asked to close, if that isn't closing. */
  onBack?: () => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(starts);
  set[as] = setOpen;
  shown[as] = open;
  const layer = useBackToClose({ open, onClose: onBack ?? (() => setOpen(false)), enabled });
  return <BackLayerScope layer={layer}>{children}</BackLayerScope>;
}

/** The pages before the lake, the lake, and what's drawn on it. */
async function onLake(page: ReactNode, { reloaded = false } = {}) {
  await act(async () => history.push('/first'));
  await act(async () => history.push('/second'));
  await act(async () => history.push(LAKE, { panelSource: 'feed' } as never));
  if (reloaded) {
    // As a reload with something open finds it: the held entry on top, and nothing open.
    const state = { ...window.history.state, overlayEntry: true };
    window.history.pushState(state, '', LAKE);
    history.destroy();
    history = createBrowserHistory();
  }
  const component = () => <BackToCloseProvider overlays>{page}</BackToCloseProvider>;
  const router = createRouter({ routeTree: createRootRoute({ component }), history });
  render(<RouterProvider router={router as never} />);
  await waitFor(() => expect(Object.keys(shown).length).toBeGreaterThan(0));
  const stack = backStackOf(router as never);
  destroy = () => stack.destroy();
  history.subscribe(heard);
  await settled();
}

const at = () => ({
  path: `${window.location.pathname}${window.location.search}`,
  held: (window.history.state as { overlayEntry?: boolean }).overlayEntry === true,
});
/** Real, whatever clock a test is on. */
const wait = globalThis.setTimeout;
const settled = () => act(async () => new Promise((r) => wait(r, 40)));
const open = async (...names: string[]) => {
  await act(async () => {
    for (const name of names) set[name]?.(true);
  });
  await settled();
};
const close = async (name: string) => {
  await act(async () => set[name]?.(false));
  await settled();
};
/** The person's own: past the app's `history`, whose steps are counted. */
const press = async (delta: number) => {
  await act(async () => go.call(window.history, delta));
  await settled();
};
const back = () => press(-1);
const forward = () => press(1);
const asked = () => steps.mock.calls.map(([delta]) => delta);

beforeEach(() => {
  set = {};
  shown = {};
  heard.mockClear();
  hearBackFirst();
  history = createBrowserHistory();
  steps = vi.spyOn(History.prototype, 'go');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(async () => {
  // A step still on its way would land in the next test.
  await settled();
  destroy();
  destroy = () => {};
  history.destroy();
  // Put back on `history` itself, where it's this test's counter that the next one would go through.
  Reflect.deleteProperty(window.history, 'go');
  Reflect.deleteProperty(window.history, 'back');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useBackToClose', () => {
  it('closes on Back and leaves the page, its address and the router alone', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    expect(at()).toEqual({ path: LAKE, held: true });
    // The page's own state rides along: what it knew of how it was opened is still so.
    expect(window.history.state).toMatchObject({ panelSource: 'feed' });
    await back();
    expect(shown.menu).toBe(false);
    expect(at()).toEqual({ path: LAKE, held: false });
    expect(asked()).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
    await back();
    expect(at().path).toBe('/second');
  });

  it('closed any other way, takes its entry with it: the next Back leaves the page', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    await close('menu');
    expect(asked()).toEqual([-1]);
    expect(at()).toEqual({ path: LAKE, held: false });
    expect(heard).not.toHaveBeenCalled();
    await back();
    expect(at().path).toBe('/second');
  });

  it('does nothing where Back leaves the page', async () => {
    await onLake(<Overlay as="menu" enabled={false} />);
    await open('menu');
    expect(at()).toEqual({ path: LAKE, held: false });
    await back();
    expect(at().path).toBe('/second');
  });

  describe.each([1, 2, 3])('with %i on the page', (count) => {
    const strips = ['one', 'two', 'three']
      .slice(0, count)
      .map((name) => <Overlay key={name} as={name} />);

    it('steps off an entry a reload left behind, once', async () => {
      await onLake(strips, { reloaded: true });
      expect(asked()).toEqual([-1]);
      expect(at()).toEqual({ path: LAKE, held: false });
      await back();
      expect(at().path).toBe('/second');
    });

    it('steps off one that Forward comes back to, once', async () => {
      await onLake(strips);
      await open('one');
      await back();
      await forward();
      expect(asked()).toEqual([-1]);
      expect(at()).toEqual({ path: LAKE, held: false });
      expect(shown.one).toBe(false);
      expect(heard).not.toHaveBeenCalled();
    });
  });

  it('tells the router when stepping off lands it on another page', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    await back();
    await back();
    expect(history.location.pathname).toBe('/second');
    // Picked from the browser's own list, two on.
    await press(2);
    expect(at()).toEqual({ path: LAKE, held: false });
    expect(history.location.pathname).toBe('/water/mascoma');
  });

  describe('one over another', () => {
    it('closes the top one only, then the one under it', async () => {
      await onLake(
        <Overlay as="dialog">
          <Overlay as="list" />
        </Overlay>,
      );
      await open('dialog');
      await open('list');
      await back();
      expect(shown).toEqual({ dialog: true, list: false });
      expect(at()).toEqual({ path: LAKE, held: true });
      await back();
      expect(shown).toEqual({ dialog: false, list: false });
      expect(at()).toEqual({ path: LAKE, held: false });
      expect(heard).not.toHaveBeenCalled();
    });

    it('knows which is on top when both open at once', async () => {
      // An effect runs in the one inside first.
      await onLake(
        <Overlay as="dialog">
          <Overlay as="list" />
        </Overlay>,
      );
      await open('dialog', 'list');
      await back();
      expect(shown).toEqual({ dialog: true, list: false });
    });

    it('keeps the entry when the one under it goes', async () => {
      await onLake([<Overlay key="a" as="a" />, <Overlay key="b" as="b" />]);
      await open('a');
      await open('b');
      await close('a');
      expect(at().held).toBe(true);
      expect(asked()).toEqual([]);
      await back();
      expect(shown.b).toBe(false);
      expect(at()).toEqual({ path: LAKE, held: false });
    });
  });

  it('hands over from a menu to the dialog it opens, one entry between them', async () => {
    await onLake([<Overlay key="m" as="menu" />, <Overlay key="d" as="dialog" />]);
    await open('menu');
    await act(async () => {
      set.menu?.(false);
      set.dialog?.(true);
    });
    await settled();
    expect(asked()).toEqual([]);
    await back();
    expect(shown.dialog).toBe(false);
    expect(at()).toEqual({ path: LAKE, held: false });
  });

  it('takes a dialog that opens while the menu before it is still stepping off', async () => {
    await onLake([<Overlay key="m" as="menu" />, <Overlay key="d" as="dialog" />]);
    await open('menu');
    await act(async () => set.menu?.(false));
    await open('dialog');
    expect(at()).toEqual({ path: LAKE, held: true });
    await back();
    expect(shown.dialog).toBe(false);
    expect(at()).toEqual({ path: LAKE, held: false });
  });

  it('stays, with the page, when it asks before it closes; Back then answers the question', async () => {
    await onLake(
      <Overlay as="form" onBack={() => set.question?.(true)}>
        <Overlay as="question" />
      </Overlay>,
    );
    await open('form');
    await back();
    expect(shown).toEqual({ form: true, question: true });
    expect(at()).toEqual({ path: LAKE, held: true });
    await back();
    expect(shown).toEqual({ form: true, question: false });
    expect(at()).toEqual({ path: LAKE, held: true });
    expect(heard).not.toHaveBeenCalled();
  });

  describe('the page moves on while something is open', () => {
    it('puts a page opened from inside in the entry’s place', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      const { length } = window.history;
      await act(async () => {
        set.menu?.(false);
        history.push('/u/kate');
      });
      await settled();
      expect(at()).toEqual({ path: '/u/kate', held: false });
      expect(window.history.length).toBe(length);
      expect(asked()).toEqual([]);
      await back();
      expect(at()).toEqual({ path: LAKE, held: false });
      expect(history.location.pathname).toBe('/water/mascoma');
      await forward();
      expect(at()).toEqual({ path: '/u/kate', held: false });
    });

    it('waits for the step when the page opens after the menu has closed', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      await act(async () => set.menu?.(false));
      await act(async () => history.push('/u/kate'));
      await settled();
      expect(at()).toEqual({ path: '/u/kate', held: false });
      expect(history.location.pathname).toBe('/u/kate');
      await back();
      expect(at()).toEqual({ path: LAKE, held: false });
    });

    it('keeps an address changed under it, closed by Back or not', async () => {
      await onLake(<Overlay as="menu" />);
      for (const [tab, away] of [
        ['weather', back],
        ['access', () => close('menu')],
      ] as const) {
        await open('menu');
        await act(async () => history.replace(`/water/mascoma?tab=${tab}`));
        await settled();
        expect(shown.menu).toBe(true);
        await away();
        expect(shown.menu).toBe(false);
        expect(at()).toEqual({ path: `/water/mascoma?tab=${tab}`, held: false });
      }
      await back();
      expect(at().path).toBe('/second');
    });

    it('leaves the changed address, and nothing else, behind a page opened after', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      await act(async () => history.replace('/water/mascoma'));
      await settled();
      await act(async () => history.push('/u/kate'));
      await settled();
      expect(at()).toEqual({ path: '/u/kate', held: false });
      await close('menu');
      await back();
      expect(at()).toEqual({ path: '/water/mascoma', held: false });
      await back();
      expect(at().path).toBe('/second');
    });

    it('goes past the entry when the app itself goes back', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      await act(async () => history.back());
      await settled();
      expect(at().path).toBe('/second');
      expect(history.location.pathname).toBe('/second');
      // This page draws it on /second as well, where it's closed like any other.
      await back();
      expect(shown.menu).toBe(false);
      expect(at()).toEqual({ path: '/second', held: false });
    });
  });

  describe('something that closes as the app itself goes back', () => {
    it('takes no step of its own: a page back is one page', async () => {
      await onLake(<Overlay as="question" />);
      await open('question');
      await act(async () => {
        history.back();
        // A beat after, as a question answered *Delete* does.
        await Promise.resolve();
        set.question?.(false);
      });
      await settled();
      expect(asked()).toEqual([-2]);
      expect(at()).toEqual({ path: '/second', held: false });
      expect(history.location.pathname).toBe('/second');
    });

    it('nor does it when it closed first', async () => {
      await onLake(<Overlay as="question" />);
      await open('question');
      await act(async () => {
        set.question?.(false);
        history.back();
      });
      await settled();
      expect(asked()).toEqual([-2]);
      expect(at()).toEqual({ path: '/second', held: false });
    });

    it('is one step back once its entry is already on the way off', async () => {
      await onLake(<Overlay as="question" />);
      await open('question');
      await act(async () => set.question?.(false));
      await act(async () => history.back());
      await settled();
      expect(asked()).toEqual([-1, -1]);
      expect(at()).toEqual({ path: '/second', held: false });
    });

    it('steps off its entry after all when the way back was never answered', async () => {
      await onLake(<Overlay as="question" />);
      await open('question');
      vi.mocked(History.prototype.go).mockImplementationOnce(() => {});
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      await act(async () => {
        history.back();
        await Promise.resolve();
        set.question?.(false);
      });
      expect(asked()).toEqual([-2]);
      await act(async () => void vi.advanceTimersByTime(3000));
      vi.useRealTimers();
      await settled();
      expect(asked()).toEqual([-2, -1]);
      expect(at()).toEqual({ path: LAKE, held: false });
      // And the next Back is the person's own again.
      await open('question');
      await back();
      expect(shown.question).toBe(false);
      expect(at()).toEqual({ path: LAKE, held: false });
    });
  });

  it('comes back when the browser skips the page: Android passes over one not touched since', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    await press(-2);
    expect(shown.menu).toBe(false);
    expect(at()).toEqual({ path: LAKE, held: false });
    expect(heard).not.toHaveBeenCalled();
  });

  it('answers the question a page asks before it’s left, and stays', async () => {
    function Draft() {
      const { status, reset } = useBlocker({ shouldBlockFn: () => true, withResolver: true });
      useBackToClose({ open: status === 'blocked', onClose: () => reset?.(), enabled: true });
      shown.question = status === 'blocked';
      return null;
    }
    await onLake(<Draft />);
    await back();
    expect(shown.question).toBe(true);
    await back();
    expect(shown.question).toBe(false);
    expect(at()).toEqual({ path: LAKE, held: false });
    expect(history.location.pathname).toBe('/water/mascoma');
    // And it's asked again the next time.
    await back();
    expect(shown.question).toBe(true);
    await back();
    expect(shown.question).toBe(false);
  });

  it('asks no page whether it may be left, for something open over it', async () => {
    const shouldBlockFn = vi.fn(() => true);
    function Draft() {
      useBlocker({ shouldBlockFn, enableBeforeUnload: false });
      return <Overlay as="remove" />;
    }
    await onLake(<Draft />);
    await open('remove');
    await back();
    expect(shown.remove).toBe(false);
    await open('remove');
    await close('remove');
    expect(shouldBlockFn).not.toHaveBeenCalled();
    expect(at()).toEqual({ path: LAKE, held: false });
  });

  it('goes ahead when the browser never answers a step', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    vi.mocked(History.prototype.go).mockImplementationOnce(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await act(async () => set.menu?.(false));
    await act(async () => history.push('/u/kate'));
    expect(at().path).toBe(LAKE);
    act(() => void vi.advanceTimersByTime(3000));
    vi.useRealTimers();
    await settled();
    expect(at()).toEqual({ path: '/u/kate', held: false });
    // Asked for once: a second would leave the page, had the first only been slow.
    expect(asked()).toEqual([-1]);
    // The entry it never left is stepped off on the way back.
    await back();
    expect(at()).toEqual({ path: LAKE, held: false });
  });

  describe('a second Back before the first has been answered', () => {
    /** Two pressed together: the browser goes on before our step back on to the entry is made. */
    const backTwice = async () => {
      vi.mocked(History.prototype.go).mockImplementationOnce(() => {});
      await back();
      await back();
    };

    it('closes the next one down, and stays on the page', async () => {
      await onLake(
        <Overlay as="sheet">
          <Overlay as="dialog">
            <Overlay as="list" />
          </Overlay>
        </Overlay>,
      );
      await open('sheet', 'dialog', 'list');
      await backTwice();
      expect(shown).toEqual({ sheet: true, dialog: false, list: false });
      expect(at()).toEqual({ path: LAKE, held: true });
      expect(heard).not.toHaveBeenCalled();
      await back();
      expect(shown.sheet).toBe(false);
      expect(at()).toEqual({ path: LAKE, held: false });
    });

    it('answers the question the first one asked, and keeps the words', async () => {
      await onLake(
        <Overlay as="form" onBack={() => set.question?.(true)}>
          <Overlay as="question" />
        </Overlay>,
      );
      await open('form');
      await backTwice();
      expect(shown).toEqual({ form: true, question: false });
      expect(at()).toEqual({ path: LAKE, held: true });
      expect(heard).not.toHaveBeenCalled();
    });
  });

  describe('the whole document on its way out', () => {
    const leave = () => window.dispatchEvent(new Event('beforeunload'));

    it('takes no step for what closes, which would call it off', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      leave();
      await close('menu');
      expect(asked()).toEqual([]);
      // Back from there, to the page as it was kept.
      window.dispatchEvent(new Event('pageshow'));
      await settled();
      expect(asked()).toEqual([-1]);
      expect(at()).toEqual({ path: LAKE, held: false });
    });

    it('takes it after all when the document never went', async () => {
      await onLake(<Overlay as="menu" />);
      await open('menu');
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      leave();
      await act(async () => set.menu?.(false));
      expect(asked()).toEqual([]);
      await act(async () => void vi.advanceTimersByTime(20_000));
      vi.useRealTimers();
      await settled();
      expect(asked()).toEqual([-1]);
      expect(at()).toEqual({ path: LAKE, held: false });
    });

    it('still closes on Back what opens meanwhile', async () => {
      await onLake(<Overlay as="menu" />);
      leave();
      await open('menu');
      expect(at()).toEqual({ path: LAKE, held: true });
      await back();
      expect(shown.menu).toBe(false);
      expect(at()).toEqual({ path: LAKE, held: false });
    });
  });

  it('goes back after all when the Back came first and left no entry to return to', async () => {
    await onLake(<Overlay as="menu" />);
    await open('menu');
    // The entry was never made: nothing answers the step on to it.
    vi.mocked(History.prototype.go).mockImplementationOnce(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await press(-2);
    expect(at().path).toBe('/second');
    expect(history.location.pathname).toBe('/water/mascoma');
    await act(async () => void vi.advanceTimersByTime(3000));
    vi.useRealTimers();
    await settled();
    expect(at().path).toBe('/second');
    expect(history.location.pathname).toBe('/second');
  });
});
