import { d3Banned } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { stillSurface } from '@/lib/mapSurface';
import { useChromeStore } from '@/stores/chromeStore';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { lakeMapSpec } from '../../map/mapSpec';
import { activeMapHandlers, publishMapInstance } from '../../map/useMapSpec';
import { panelRouter, polyfillAnimate, stubPhone } from '../../panels/panelTestMocks';
import { convexReact, fakes, resetFakes } from '../../testMocks';

const m = vi.hoisted(() => ({ toast: vi.fn(), check: vi.fn() }));
vi.mock('convex/react', () => ({ ...convexReact, useAction: () => m.check }));
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { forgetAccountScoped } from '@/lib/accountScoped';
import { PanelColumn } from '../../panels/InsetCard';
import { SuggestCam } from './SuggestCam';
import { NoCamsYet, SuggestCamButton } from './SuggestCamButton';
import { MASCOMA, stillMap } from './suggestMapStill';
import { type LinkCheck, linkWords, SUGGEST as W } from './suggestWords';
import { SEND_WAITS_MS, SETTLED_MS } from './useLinkCheck';

const LINK = 'youtube.com/watch?v=jB4Iwn2GJS4';
const have = (over: object = {}): LinkCheck => ({
  did: 'have_it',
  cameraId: 'cam1' as never,
  waterBodyId: 'mascoma' as never,
  otherLake: null,
  off: null,
  ...over,
});
const NEW = (looks: Extract<LinkCheck, { did: 'new' }>['looks']): LinkCheck => ({
  did: 'new',
  looks,
});
const onClose = vi.fn();
const onShow = vi.fn();
const suggest = vi.fn();
const said = () => m.toast.mock.calls.map(([t]) => t.title);

polyfillAnimate();
beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  vi.clearAllMocks();
  m.check.mockReset().mockResolvedValue(NEW('plays'));
  suggest.mockReset().mockResolvedValue({ did: 'sent' });
  fakes.mutations.set('lakeCamsAsks:suggest', suggest);
  fakes.queries.set('waterBodies:get', { available: true, body: MASCOMA });
});
afterEach(() => act(() => publishMapInstance(null, false)));

const show = (another = false) =>
  render(
    <PanelColumn>
      <SuggestCam
        waterBodyId={'mascoma' as never}
        another={another}
        onShow={onShow}
        onClose={onClose}
      />
    </PanelColumn>,
  );
const link = () => screen.findByLabelText(W.link);
const type = async (text: string) => fireEvent.change(await link(), { target: { value: text } });
const send = () => userEvent.click(screen.getByRole('button', { name: W.send }));

/** A map 800 by 600 with the lake's middle in the middle of it. */
function mapUp() {
  const box = document.createElement('div');
  Object.defineProperties(box, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  document.body.append(box);
  const surface = stillSurface(800, 600, { center: MASCOMA.interiorPoint, zoom: 13 });
  act(() => publishMapInstance(stillMap(box, surface) as never, true));
  return surface;
}
const handle = (name: RegExp | string) => screen.getByRole('button', { name });
function drag(el: HTMLElement, from: [number, number], to: [number, number]) {
  const at = ([clientX, clientY]: [number, number]) => ({
    clientX,
    clientY,
    pointerId: 1,
    isPrimary: true,
    button: 0,
  });
  fireEvent.pointerDown(el, at(from));
  fireEvent.pointerMove(el, at(to));
  fireEvent.pointerUp(el, at(to));
}

describe('the words', () => {
  const told: LinkCheck[] = [
    { did: 'not_a_link' },
    { did: 'known' },
    have(),
    have({ off: 'comes_back' }),
    have({ off: 'said_off' }),
    have({ otherLake: 'Lake Placid' }),
    have({ otherLake: 'Lake Placid', off: 'comes_back' }),
    ...(['plays', 'link_only', 'not_live', 'youtube', 'page'] as const).map(NEW),
  ];
  it('say something for every answer, and nothing of the ice', () => {
    const all = [...Object.values(W), ...told.map(linkWords)];
    for (const words of all)
      expect(d3Banned(words.replace('we should know', '')), words).toBeNull();
    expect(linkWords(have({ otherLake: 'Lake Placid', off: 'comes_back' }))).toBe(
      'We have this one on Lake Placid. It’s off right now, and it comes back by itself.',
    );
    // Nobody checks one we only link to, so nothing is promised of it.
    expect(linkWords(have({ off: 'said_off' }))).toBe('We have this one. It’s off right now.');
  });
  it('a hidden camera is one we know about, and no more', () => {
    expect(linkWords({ did: 'known' })).toBe('Thanks, we already know about this one.');
  });
});

describe('the way in', () => {
  it('asks for a camera, or another one', async () => {
    const onOpen = vi.fn();
    render(
      <>
        <NoCamsYet onOpen={onOpen} />
        <SuggestCamButton another onOpen={onOpen} />
      </>,
    );
    expect(screen.getByRole('heading', { name: W.section })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: W.first }));
    await userEvent.click(screen.getByRole('button', { name: W.another }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});

describe('the link', () => {
  it('is asked about once it settles, and once however it’s typed', async () => {
    show();
    await type('youtube.com/wat');
    await type(LINK);
    expect(await screen.findByText(linkWords(NEW('plays')))).toBeInTheDocument();
    expect(m.check).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'mascoma', address: LINK });
    await type('');
    expect(screen.queryByText(linkWords(NEW('plays')))).toBeNull();
    await type(`https://www.${LINK}&feature=share`);
    expect(await screen.findByText(linkWords(NEW('plays')))).toBeInTheDocument();
    expect(m.check).toHaveBeenCalledOnce();
  });

  it('one that isn’t a link is never sent to be looked at', async () => {
    show();
    await type('the one on the roof');
    expect(await screen.findByText(linkWords({ did: 'not_a_link' }))).toBeInTheDocument();
    expect(m.check).not.toHaveBeenCalled();
  });

  it('an answer about the last one doesn’t speak for this one', async () => {
    let answer: (told: LinkCheck) => void = () => {};
    m.check.mockReturnValueOnce(new Promise((done) => (answer = done)));
    show();
    await type(LINK);
    expect(await screen.findByText(W.looking)).toBeInTheDocument();
    await type('camera.example/beach');
    await act(async () => answer(have()));
    expect(screen.queryByText(linkWords(have()))).toBeNull();
    expect(await screen.findByText(linkWords(NEW('plays')))).toBeInTheDocument();
  });

  it('typed another way while it’s being looked at, it waits for that answer', async () => {
    let answer: (told: LinkCheck) => void = () => {};
    m.check.mockReturnValueOnce(new Promise((done) => (answer = done)));
    show();
    await type(`${LINK}&si=abc`);
    expect(await screen.findByText(W.looking)).toBeInTheDocument();
    await type(LINK);
    await act(() => new Promise((done) => setTimeout(done, SETTLED_MS + 50)));
    await act(async () => answer(NEW('plays')));
    expect(await screen.findByText(linkWords(NEW('plays')))).toBeInTheDocument();
    expect(m.check).toHaveBeenCalledOnce();
  });

  it('answered between two ways of typing it, it isn’t asked about again', async () => {
    let answer: (told: LinkCheck) => void = () => {};
    m.check.mockReturnValueOnce(new Promise((done) => (answer = done)));
    show();
    await type(`${LINK}&si=abc`);
    expect(await screen.findByText(W.looking)).toBeInTheDocument();
    await type(LINK);
    await act(async () => answer(NEW('plays')));
    await act(() => new Promise((done) => setTimeout(done, SETTLED_MS + 50)));
    expect(screen.getByText(linkWords(NEW('plays')))).toBeInTheDocument();
    expect(m.check).toHaveBeenCalledOnce();
  });

  it('a look that fails says nothing, and it can still be sent', async () => {
    m.check.mockRejectedValue(new Error('down'));
    show();
    await type(LINK);
    await waitFor(() => expect(m.check).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(W.looking)).toBeNull());
    await send();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('one we have', () => {
  it('has nothing to send, only the way to it', async () => {
    m.check.mockResolvedValue(have({ off: 'comes_back' }));
    const { unmount } = show(true);
    await type(LINK);
    await screen.findByText(/^We have this one/);
    expect(screen.getByRole('dialog', { name: W.another })).toBeInTheDocument();
    expect(screen.queryByLabelText(W.know)).toBeNull();
    expect(screen.queryByRole('button', { name: W.send })).toBeNull();
    fireEvent.submit((await link()).closest('form') as HTMLFormElement);
    expect(suggest).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: W.show }));
    expect(onShow).toHaveBeenCalledWith(have({ off: 'comes_back' }));
    // Opened again, it starts blank.
    unmount();
    show(true);
    expect(await link()).toHaveValue('');
  });

  it('is found before it’s sent, however soon that’s pressed', async () => {
    let answer: (told: LinkCheck) => void = () => {};
    m.check.mockReturnValueOnce(new Promise((done) => (answer = done)));
    show();
    await type(LINK);
    await send();
    await act(async () => answer(have()));
    expect(await screen.findByText(linkWords(have()))).toBeInTheDocument();
    expect(suggest).not.toHaveBeenCalled();
    expect(m.check).toHaveBeenCalledOnce();
  });

  it('is waited for only so long', async () => {
    m.check.mockReturnValue(new Promise(() => {}));
    show();
    await type(LINK);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    fireEvent.click(screen.getByRole('button', { name: W.send }));
    await act(() => vi.advanceTimersByTimeAsync(SEND_WAITS_MS - 500));
    expect(suggest).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(suggest).toHaveBeenCalledOnce();
  });

  it('is found as it’s sent, too', async () => {
    suggest.mockResolvedValue({ did: 'known' });
    show();
    await type(LINK);
    await send();
    expect(await screen.findByText(linkWords({ did: 'known' }))).toBeInTheDocument();
    expect(said()).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    const foot = screen.getByRole('button', { name: W.close });
    await userEvent.click(foot);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('sending it', () => {
  it('a link alone is enough', async () => {
    show();
    await type(`  ${LINK} `);
    await send();
    await waitFor(() => expect(said()).toEqual([W.sent]));
    expect(suggest).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'mascoma', address: LINK });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks for a link, and keeps everything when it’s refused or fails', async () => {
    const { unmount } = show();
    await link();
    await send();
    expect(said()).toEqual([W.noLink]);
    await type(LINK);
    fireEvent.change(screen.getByLabelText(W.know), { target: { value: 'On the roof' } });
    suggest.mockRejectedValueOnce(new ConvexError('You’ve sent this one in already.'));
    await send();
    await waitFor(() => expect(said()).toContain('You’ve sent this one in already.'));
    suggest.mockRejectedValueOnce(new Error('down'));
    await send();
    await waitFor(() => expect(said()).toContain(W.notSent));
    unmount();
    show();
    expect(await link()).toHaveValue(LINK);
    await send();
    await waitFor(() =>
      expect(suggest).toHaveBeenLastCalledWith({
        waterBodyId: 'mascoma',
        address: LINK,
        note: 'On the roof',
      }),
    );
  });
});

describe('where it is', () => {
  it('isn’t asked with no map to show it on', async () => {
    show();
    await link();
    expect(screen.queryByText(W.whereHelp)).toBeNull();
    expect(screen.queryByRole('button', { name: W.pin })).toBeNull();
  });

  it('from a bay, the pin waits in the bay, where the map is', async () => {
    const surface = mapUp();
    const near = surface.unproject({ x: 250, y: 180 });
    render(
      <PanelColumn>
        <SuggestCam
          waterBodyId={'mascoma' as never}
          another={false}
          near={{ lat: near.lat, lng: near.lng }}
          onShow={onShow}
          onClose={onClose}
        />
      </PanelColumn>,
    );
    await link();
    drag(handle(W.pin), [250, 180], [260, 190]);
    await type(LINK);
    await send();
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    const { point } = suggest.mock.calls[0]?.[0] ?? {};
    const at = surface.project([point.lng, point.lat]);
    expect([Math.round(at.x), Math.round(at.y)]).toEqual([260, 190]);
  });

  it('dragged and turned, it goes with the link', async () => {
    const surface = mapUp();
    show();
    await type(LINK);
    expect(screen.getByText(W.turnTip)).toBeInTheDocument();
    drag(handle(W.pin), [400, 300], [500, 340]);
    // The handle stands straight up from the pin; taken due east of it, it looks east.
    drag(handle(/^Which way it looks/), [500, 222], [640, 340]);
    expect(handle('Which way it looks, 90°')).toBeInTheDocument();
    expect(screen.queryByText(W.turnTip)).toBeNull();
    await send();
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    const { point, bearingDeg } = suggest.mock.calls[0]?.[0] ?? {};
    const at = surface.project([point.lng, point.lat]);
    expect([Math.round(at.x), Math.round(at.y), bearingDeg]).toEqual([500, 340, 90]);
  });

  it('a drag is the map’s alone: a phone’s sheet would take it as a swipe', async () => {
    mapUp();
    const swiped = vi.fn();
    render(
      <div onPointerDown={swiped} onPointerMove={swiped} onPointerUp={swiped} onTouchMove={swiped}>
        <PanelColumn>
          <SuggestCam
            waterBodyId={'mascoma' as never}
            another={false}
            onShow={onShow}
            onClose={onClose}
          />
        </PanelColumn>
      </div>,
    );
    await link();
    drag(handle(W.pin), [400, 300], [500, 340]);
    fireEvent.touchMove(handle(W.pin));
    expect(swiped).not.toHaveBeenCalled();
  });

  it('the arrow keys move it and turn it', async () => {
    mapUp();
    show();
    await type(LINK);
    fireEvent.keyDown(handle(W.pin), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(handle(/^Which way/), { key: 'ArrowLeft' });
    fireEvent.keyDown(handle(/^Which way/), { key: 'ArrowUp', shiftKey: true });
    expect(handle('Which way it looks, 14°')).toBeInTheDocument();
  });

  it('a press on the map puts it there, and the lake’s own view comes back after', async () => {
    mapUp();
    act(() => useSkaterMapStore.getState().declareMapSpec('view', lakeMapSpec('mascoma')));
    const { unmount } = show();
    await type(LINK);
    const { flow } = useSkaterMapStore.getState().specs;
    expect(flow).toMatchObject({
      focus: { bodyId: 'mascoma' },
      interactions: { click: 'capture', select: false, requestLake: false },
    });
    const there = { lat: 43.63, lng: -72.15 };
    act(() => activeMapHandlers().onCapture?.(there));
    await send();
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    expect(suggest.mock.calls[0]?.[0]).toMatchObject({ point: there });
    unmount();
    expect(useSkaterMapStore.getState().specs.flow).toBeNull();
  });

  it('turned and never moved, it’s left to us', async () => {
    mapUp();
    show();
    await type(LINK);
    fireEvent.keyDown(handle(/^Which way/), { key: 'ArrowRight' });
    await send();
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    expect(suggest).toHaveBeenCalledWith({ waterBodyId: 'mascoma', address: LINK });
  });

  it('a phone’s sheet over the map has a way back to it', async () => {
    onTestFinished(stubPhone());
    mapUp();
    show();
    await type(LINK);
    act(() => useChromeStore.getState().setPhoneDrawerSnap('full'));
    await userEvent.click(screen.getByRole('button', { name: W.showMap }));
    expect(useChromeStore.getState().phoneDrawerSnap).toBe('half');
    expect(screen.queryByRole('button', { name: W.showMap })).toBeNull();
  });

  it('goes with the camera we have', async () => {
    mapUp();
    m.check.mockResolvedValue(have());
    show();
    await type(LINK);
    await screen.findByText('We have this one.');
    expect(screen.queryByRole('button', { name: W.pin })).toBeNull();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(W.whereHelp)).toBeNull();
  });
});
