import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { forgetAccountScoped } from '@/lib/accountScoped';
import { hearBackFirst } from '@/lib/backStack';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';
import { useSkaterMapStore } from '@/stores/skaterMapStore';

import { convexReact, fakes, resetFakes } from '../testMocks';

const router = vi.hoisted(() => ({ history: { push: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router }));
vi.mock('convex/react', () => convexReact);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { RequestLakeHost, RequestLakePane, SkaterRequestLakeHost } from './RequestLakePane';
import { formatCoord, pinNear } from './RequestLakeView';

const CLICK = { lng: -72.0859, lat: 43.6317 };

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  toasts.toast.mockClear();
  useSkaterMapStore.setState({ pendingMapClick: null, camera: null });
  fakes.queries.set('waterBodies:resolveBodyForCoord', null);
});

function mount() {
  const onOpenLake = vi.fn();
  render(<RequestLakeHost onOpenLake={onOpenLake} />);
  return { onOpenLake };
}

describe('a click on water we don’t list (3.13)', () => {
  it('opens on the map’s pending click, files an admit, and clears the click', async () => {
    const create = vi.fn().mockResolvedValue('r1');
    fakes.mutations.set('corpusRequests:create', create);
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    expect(screen.getByRole('dialog', { name: 'Ask us to add it' })).toBeInTheDocument();
    expect(screen.getByText('43.6317° N, 72.0859° W')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your note to the moderators'), {
      target: { value: '  A pond behind the school  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send to the moderators' }));
    await waitFor(() => expect(useSkaterMapStore.getState().pendingMapClick).toBeNull());
    expect(create).toHaveBeenCalledWith({
      kind: 'admit',
      coord: CLICK,
      note: 'A pond behind the school',
    });
    // The kind only — never the note, never where.
    expect(fakes.capture).toHaveBeenCalledWith('water_body_request_submitted', {
      request_kind: 'admit',
    });
    expect(JSON.stringify(fakes.capture.mock.calls)).not.toContain('43.63');
  });

  it('a lake we already hold under the click opens that lake instead', () => {
    fakes.queries.set('waterBodies:resolveBodyForCoord', {
      waterBodyId: 'george',
      name: 'George Pond',
    });
    const { onOpenLake } = mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    expect(onOpenLake).toHaveBeenCalledWith('george');
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
  });

  it('waits on the lookup before showing anything', () => {
    fakes.queries.set('waterBodies:resolveBodyForCoord', undefined);
    mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the server finding known water hands off to it', async () => {
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn().mockRejectedValue(new ConvexError({ code: 'known_water', waterBodyId: 'smith' })),
    );
    const { onOpenLake } = mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    fireEvent.click(screen.getByRole('button', { name: 'Send to the moderators' }));
    await waitFor(() => expect(onOpenLake).toHaveBeenCalledWith('smith'));
  });

  it('any other refusal shows in amber and keeps the form', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError({ message: 'You asked about this already.' }))
      .mockRejectedValueOnce(new ConvexError('Slow down.'))
      .mockRejectedValueOnce(new Error('offline'));
    fakes.mutations.set('corpusRequests:create', create);
    mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    const send = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Send to the moderators' }));
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent('You asked about this already.');
    send();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Slow down.'));
    send();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/Check your connection/),
    );
  });

  it('Cancel clears the click', () => {
    mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the note, unsent', () => {
  const tap = (at: { lat: number; lng: number }) =>
    act(() => useSkaterMapStore.getState().setPendingMapClick(at));
  const close = () => act(() => useSkaterMapStore.getState().setPendingMapClick(null));
  const field = () => screen.getByLabelText('Your note to the moderators');
  const write = (value: string) => fireEvent.change(field(), { target: { value } });
  const send = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Send to the moderators' }));
  /** `m` meters north of the first tap. */
  const north = (m: number) => ({ ...CLICK, lat: CLICK.lat + m / 111_195 });

  it('is there for a tap back on that water, and different water starts empty', () => {
    mount();
    tap(CLICK);
    write('A pond behind the school');
    close();
    tap(north(30));
    expect(field()).toHaveValue('A pond behind the school');
    close();
    tap(north(300));
    expect(field()).toHaveValue('');
    write('The one past the dam');
    close();
    tap(CLICK);
    expect(field()).toHaveValue('A pond behind the school');
    // Emptied by hand, it's empty: never the neighbor's words.
    write('');
    expect(field()).toHaveValue('');
  });

  it('allows a fingertip’s aim with the map farther out', () => {
    useSkaterMapStore.setState({ camera: { center: [CLICK.lng, CLICK.lat], zoom: 11 } });
    mount();
    tap(CLICK);
    write('A pond behind the school');
    close();
    tap(north(300));
    expect(field()).toHaveValue('A pond behind the school');
    close();
    tap(north(2000));
    expect(field()).toHaveValue('');
  });

  it('is done with once it’s sent, and stays when it didn’t go', async () => {
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('r1'),
    );
    mount();
    tap(CLICK);
    write('A pond behind the school');
    send();
    await screen.findByRole('alert');
    close();
    tap(CLICK);
    expect(field()).toHaveValue('A pond behind the school');
    send();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    tap(CLICK);
    expect(field()).toHaveValue('');
  });

  it('is its writer’s alone, and forgotten at sign-out', () => {
    mount();
    tap(CLICK);
    write('A pond behind the school');
    close();
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_2' };
    tap(CLICK);
    expect(field()).toHaveValue('');
    close();
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
    tap(CLICK);
    expect(field()).toHaveValue('A pond behind the school');
    act(() => forgetAccountScoped());
    expect(field()).toHaveValue('');
  });

  it('answered after Back: the next box stays up, and a failure is a toast', async () => {
    const answers: Array<{ land: () => void; fail: (e: Error) => void }> = [];
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((land, fail) => answers.push({ land, fail }))),
    );
    mount();
    tap(CLICK);
    send();
    close();
    tap(north(300));
    write('The one past the dam');
    await act(async () => answers[0]?.land());
    expect(field()).toHaveValue('The one past the dam');
    send();
    close();
    await act(async () => answers[1]?.fail(new Error('offline')));
    expect(toasts.toast).toHaveBeenCalledWith({
      title: 'Couldn’t send that. Check your connection and try again.',
      tone: 'bad',
    });
  });

  it('words changed while an ask is out were never sent, so they stay', async () => {
    const answers: Array<{ land: () => void; fail: (e: Error) => void }> = [];
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((land, fail) => answers.push({ land, fail }))),
    );
    mount();
    tap(CLICK);
    write('A pond behind the school');
    send();
    close();
    tap(CLICK);
    // The ask is still out, so the box opened again can't send it twice.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    write('A pond behind the school, by the old mill');
    await act(async () => answers[0]?.land());
    expect(field()).toHaveValue('A pond behind the school, by the old mill');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it.each([
    ['filed', true],
    ['refused', false],
  ])('an ask %s reaches its note after a wider tap has moved it', async (_, filed) => {
    const answers: Array<{ land: () => void; fail: (e: Error) => void }> = [];
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((land, fail) => answers.push({ land, fail }))),
    );
    const zoom = (z: number) =>
      act(() =>
        useSkaterMapStore.setState({ camera: { center: [CLICK.lng, CLICK.lat], zoom: z } }),
      );
    zoom(16);
    mount();
    tap(CLICK);
    write('A pond behind the school');
    send();
    close();
    // Farther out, a tap well past the first box's reach is still this water.
    zoom(11);
    tap(north(300));
    write('A pond behind the school, by the old mill');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => (filed ? answers[0]?.land() : answers[0]?.fail(new Error('offline'))));
    expect(field()).toHaveValue('A pond behind the school, by the old mill');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('an ask answered after a sign-out leaves nothing behind', async () => {
    let land = () => {};
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((yes) => (land = yes))),
    );
    mount();
    tap(CLICK);
    write('A pond behind the school');
    send();
    close();
    act(() => forgetAccountScoped());
    await act(async () => land());
    tap(CLICK);
    expect(field()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('a box opened again on an ask still out closes when it’s filed, and stays if it isn’t', async () => {
    const answers: Array<{ land: () => void; fail: (e: Error) => void }> = [];
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((land, fail) => answers.push({ land, fail }))),
    );
    mount();
    tap(CLICK);
    send();
    close();
    tap(CLICK);
    await act(async () => answers[0]?.fail(new Error('offline')));
    expect(toasts.toast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    write('A pond behind the school');
    send();
    close();
    tap(CLICK);
    expect(field()).toHaveValue('A pond behind the school');
    await act(async () => answers[1]?.land());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('known water found after Back moves nobody', async () => {
    let fail = (_: Error) => {};
    fakes.mutations.set(
      'corpusRequests:create',
      vi.fn(() => new Promise<void>((_, no) => (fail = no))),
    );
    const { onOpenLake } = mount();
    tap(CLICK);
    send();
    close();
    await act(async () =>
      fail(
        new ConvexError({
          code: 'known_water',
          message: 'We already know this water — Smith Pond.',
          waterBodyId: 'smith',
        }),
      ),
    );
    expect(onOpenLake).not.toHaveBeenCalled();
    expect(toasts.toast).toHaveBeenCalledWith({
      title: 'We already know this water — Smith Pond.',
      tone: 'bad',
    });
  });
});

describe('the layout’s one host', () => {
  it('a lake under the click opens its page', () => {
    router.history.push.mockClear();
    fakes.queries.set('waterBodies:resolveBodyForCoord', { waterBodyId: 'george', name: 'George' });
    render(<SkaterRequestLakeHost />);
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    expect(router.history.push).toHaveBeenCalledWith('/water/george');
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
  });
});

describe('Back, with the dialog up on a phone', () => {
  it('closes it, and stays on the map', async () => {
    const { createBrowserHistory, createRootRoute, createRouter } =
      await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
    hearBackFirst();
    const history = createBrowserHistory();
    await act(async () => history.push('/latest'));
    await act(async () => history.push('/'));
    const real = createRouter({ routeTree: createRootRoute(), history });
    const was = { ...router };
    Object.assign(router, { history, subscribe: real.subscribe });
    onTestFinished(() => {
      backStackOf(real as never).destroy();
      history.destroy();
      Object.assign(router, was);
    });
    render(
      <BackToCloseProvider overlays>
        <RequestLakeHost onOpenLake={vi.fn()} />
      </BackToCloseProvider>,
    );
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    // The person's own press: `history.back()` is the app's.
    act(() => History.prototype.back.call(window.history));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
    expect(window.location.pathname).toBe('/');
  });
});

describe('the pieces', () => {
  it('formats a coordinate in every quadrant', () => {
    expect(formatCoord({ lat: -33.86, lng: 151.2 })).toBe('33.8600° S, 151.2000° E');
  });

  it('the deep-linked pane says how to start', () => {
    render(<RequestLakePane />);
    expect(screen.getByText(/Click water we don’t list on the map/)).toBeInTheDocument();
  });
});

describe('the dialog opens by the click', () => {
  const size = { width: 400, height: 300 };
  const viewport = { width: 1280, height: 800 };

  it('sits to the right of the point and a little above it', () => {
    expect(pinNear({ x: 600, y: 400 }, size, viewport)).toEqual({ left: 616, top: 300 });
  });

  it('flips left when the right has no room, and clamps inside the viewport', () => {
    expect(pinNear({ x: 1100, y: 400 }, size, viewport).left).toBe(684);
    expect(pinNear({ x: 600, y: 790 }, size, viewport).top).toBe(484);
    expect(pinNear({ x: 600, y: 10 }, size, viewport).top).toBe(16);
    expect(pinNear({ x: 10, y: 400 }, size, { width: 300, height: 800 }).left).toBe(16);
  });

  it('pins the popup beside the pending click’s screen point', () => {
    mount();
    act(() =>
      useSkaterMapStore.getState().setPendingMapClick({ ...CLICK, screen: { x: 200, y: 300 } }),
    );
    const popup = document.querySelector<HTMLElement>('[data-slot="request-lake"]');
    // jsdom lays nothing out: a zero-sized popup sits the gap right of the point.
    expect(popup?.style.left).toBe('216px');
    expect(popup?.style.top).toBe('300px');
    expect(popup?.style.translate).toBe('none');
  });

  it('stays centered without one', () => {
    mount();
    act(() => useSkaterMapStore.getState().setPendingMapClick(CLICK));
    expect(document.querySelector<HTMLElement>('[data-slot="request-lake"]')?.style.left).toBe('');
  });
});
