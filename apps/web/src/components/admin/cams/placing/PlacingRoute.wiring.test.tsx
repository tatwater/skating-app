import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';
import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import {
  harness as h,
  installCorpusRouteMocks,
  type Mounted,
  resetHarness,
  writesTo,
} from '../../corpus/testing/routeHarness';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { camId, LAKE_ID, staffCam } from '../camFixtures';
import type { StaffCam } from '../camTypes';

/** The placing queue through the real route: its order, its keys, its writes, and leaving halfway. */

vi.doMock('./CamPlaceMap', async (orig) => {
  const { CamPlaceMapStill } = await orig<typeof import('./CamPlaceMap')>();
  return {
    CamPlaceMap: (props: Parameters<typeof CamPlaceMapStill>[0]) => (
      <CamPlaceMapStill {...props} width={500} height={400} />
    ),
  };
});
const { mount } = await installCorpusRouteMocks();
beforeAll(() => {
  stubJsdomAnimations();
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      cancel() {},
      pause() {},
      play() {},
      currentTime: 0,
      finished: Promise.resolve(),
    }),
  });
});

const CONFIRM = 'lakeCamsStaff:confirmPlacement';
const PLACE = 'lakeCamsStaff:place';
const CHECK = 'lakeCamsChecker:checkNow';
const [A, B, C] = [1, 2, 3].map((n) => staffCam({ _id: camId(n), name: `Camera ${n}` })) as [
  StaffCam,
  StaffCam,
  StaffCam,
];

let waiting: StaffCam[];
let cams: Map<string, StaffCam>;
let page: Mounted;

/** The route as the browser would run it: a navigation is the next page drawn. */
function open(search: Record<string, unknown> = {}) {
  h.search = { lane: 'camera-places', ...search };
  const lake = { available: true, body: { _id: LAKE_ID, polygon: MASCOMA_POLYGON } };
  h.answers['lakeCamsStaff:list'] = () => ({ cams: waiting });
  h.answers['lakeCamsStaff:get'] = ({ cameraId }) => cams.get(cameraId as string) ?? null;
  h.answers['waterBodies:get'] = () => lake;
  h.navigate = (opts) => {
    went.push(opts);
    if (opts.to === '/admin/corpus') {
      h.search = opts.search;
      queueMicrotask(() => act(() => page.refresh()));
    }
  };
  page = mount();
}
let went: { to?: string; search: Record<string, unknown> }[] = [];

const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const press = (key: string) => {
  const pane = document.querySelector('[data-pane=detail]') as HTMLElement;
  pane.focus();
  fireEvent.keyDown(pane, { key });
};
/** What the server does with a confirm: it leaves the queue. */
const settles = (args: Record<string, unknown>) => {
  waiting = waiting.filter((c) => c._id !== args.cameraId);
  return null;
};

beforeEach(() => {
  resetHarness();
  window.localStorage.clear();
  went = [];
  waiting = [A, B, C];
  cams = new Map([A, B, C].map((c) => [c._id, c]));
  h.writeAnswers[CONFIRM] = settles;
  h.writeAnswers[PLACE] = settles;
});

describe('the placing queue', () => {
  it('opens on the shakiest guess, with its picture, its place and our reason', async () => {
    open();
    await title('Camera 1');
    expect(screen.getByText('3 to check')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'What Camera 1 shows' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Which way it looks, 250°' })).toBeInTheDocument();
    expect(screen.getByText(/beach house roof/)).toBeInTheDocument();
  });

  it('goes right through on the keys, sending what was seen each time', async () => {
    open();
    for (const n of [1, 2, 3]) {
      await title(`Camera ${n}`);
      press('t');
      await waitFor(() => expect(writesTo(CONFIRM)).toHaveLength(n));
    }
    expect(writesTo(CONFIRM)[0]?.args).toEqual({
      cameraId: A._id,
      saw: { point: A.camera.pin?.point, bearingDeg: 250, widthDeg: 70 },
    });
    expect(await screen.findByText('Every guess is checked')).toBeInTheDocument();
  });

  it('passes one over and comes back round to it, and Back goes back', async () => {
    open();
    await title('Camera 1');
    press('n');
    await title('Camera 2');
    press('b');
    await title('Camera 1');
    press('n');
    await title('Camera 2');
    press('t');
    await title('Camera 3');
    press('t');
    await title('Camera 1');
    expect(writesTo(CONFIRM)).toHaveLength(2);
  });

  it('keeps a wedge somebody turned when they go and come back, then saves it', async () => {
    open();
    await title('Camera 1');
    fireEvent.keyDown(screen.getByRole('button', { name: /Which way it looks/ }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    await screen.findByRole('button', { name: 'Which way it looks, 235°' });
    press('n');
    await title('Camera 2');
    page.unmount();
    open({ item: A._id });
    await title('Camera 1');
    expect(screen.getByRole('button', { name: 'Which way it looks, 235°' })).toBeInTheDocument();
    press('s');
    await title('Camera 2');
    expect(writesTo(PLACE)[0]?.args).toEqual({
      cameraId: A._id,
      point: A.camera.pin?.point,
      bearingDeg: 235,
      widthDeg: 70,
    });
  });

  it('puts back what was moved', async () => {
    open();
    await title('Camera 1');
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the direction' }));
    expect(screen.queryByRole('button', { name: /Which way it looks/ })).toBeNull();
    press('p');
    expect(
      await screen.findByRole('button', { name: 'Which way it looks, 250°' }),
    ).toBeInTheDocument();
  });

  it('turns and widens by the numbers, and adds a direction that was left out', async () => {
    open();
    await title('Camera 1');
    const [turn, widen] = ['Looks toward', 'How wide'].map((name) => screen.getByLabelText(name));
    fireEvent.keyDown(turn as HTMLElement, { key: 'ArrowUp' });
    await screen.findByRole('button', { name: 'Which way it looks, 251°' });
    fireEvent.keyDown(widen as HTMLElement, { key: 'ArrowUp' });
    await screen.findByRole('button', { name: 'How wide it sees, 75°' });
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the direction' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add which way it looks' }));
    await screen.findByRole('button', { name: 'Which way it looks, 0°' });
    fireEvent.keyDown(screen.getByLabelText('Looks toward'), { key: 'ArrowDown' });
    await screen.findByRole('button', { name: 'Which way it looks, 359°' });
  });

  it('says why one has no pin or no direction, and who checked the rest', async () => {
    const { pin: _pin, direction: _direction, width: _width, ...bare } = A.camera;
    const camera = {
      ...bare,
      noPin: 'Nothing says which shore.',
      noDirection: 'Nobody here has seen its picture.',
      toConfirm: 'Is it still up?',
    };
    cams.set(A._id, { ...A, camera });
    open({ item: A._id });
    await title('Camera 1');
    for (const words of ['Nothing says which shore.', /Nobody here has seen/, 'Is it still up?']) {
      expect(screen.getByText(words)).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /That’s right/ })).toBeNull();
  });

  it('stays put on a refusal, and says why in a toast', async () => {
    h.writeAnswers[CONFIRM] = () => {
      throw new ConvexError('Somebody moved this camera while you were looking. Check it again.');
    };
    open();
    await title('Camera 1');
    press('t');
    expect(await screen.findAllByText(/Somebody moved this camera/)).not.toHaveLength(0);
    expect(screen.getAllByText('Not saved · Camera 1')).not.toHaveLength(0);
    await title('Camera 1');
  });

  it('never pulls somebody off the camera they went on to', async () => {
    let land = () => {};
    h.writeAnswers[CONFIRM] = (args) =>
      new Promise((done) => {
        land = () => done(settles(args));
      });
    open();
    await title('Camera 1');
    press('t');
    await waitFor(() => expect(writesTo(CONFIRM)).toHaveLength(1));
    h.search = { lane: 'camera-places', item: C._id };
    act(() => page.refresh());
    await title('Camera 3');
    await act(async () => land());
    await title('Camera 3');
  });

  it('opens one camera from its lake’s page, and goes back there', async () => {
    const from = `/admin/body/${LAKE_ID}?tab=cams`;
    open({ item: B._id, from });
    await title('Camera 2');
    expect(screen.queryByText(/to check/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
    press('t');
    await waitFor(() =>
      expect(went.at(-1)).toEqual({ to: `/admin/body/${LAKE_ID}`, search: { tab: 'cams' } }),
    );
  });

  it('asks nothing of a viewer who can’t place cameras', async () => {
    h.can = (c) => c !== 'body.cameras';
    open();
    await title('Camera 1');
    expect(screen.queryByRole('button', { name: /That’s right/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Which way it looks/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Next/ })).toBeInTheDocument();
  });

  it('says so when a read fails, and when a camera is gone', async () => {
    cams.delete(A._id);
    open({ item: A._id });
    expect(await screen.findByText('That camera isn’t here any more')).toBeInTheDocument();
    page.unmount();
    open({ item: B._id });
    h.answers['lakeCamsStaff:get'] = () => FAILED_READ;
    act(() => page.refresh());
    expect(await screen.findByText('This camera couldn’t be read.')).toBeInTheDocument();
  });

  it('shows a lake that couldn’t be read as a failure, and one we don’t hold without a map', async () => {
    open();
    h.answers['waterBodies:get'] = () => FAILED_READ;
    act(() => page.refresh());
    expect(await screen.findByText('This camera couldn’t be read.')).toBeInTheDocument();
    page.unmount();
    const { pin: _pin, ...camera } = A.camera;
    cams.set(A._id, { ...A, waterBodyId: null, waterBodyName: null, camera });
    open();
    await title('Camera 1');
    expect(screen.getByText(/On no lake we know/)).toBeInTheDocument();
    expect(document.querySelector('[data-slot=cam-place-map]')).toBeNull();
  });

  it('opens from another lane’s sidebar', () => {
    open({ lane: 'name-conflicts' });
    fireEvent.click(screen.getByText('Camera places'));
    expect(went.at(-1)?.search).toEqual({ lane: 'camera-places' });
  });
});

describe('Check now', () => {
  const check = () => screen.getByRole('button', { name: /Check now/ });

  it('waits for the picture to come in', async () => {
    cams.set(A._id, { ...A, shows: { as: 'off', lastSeenAt: null }, visitedAt: null });
    h.writeAnswers[CHECK] = () => ({ started: true });
    open();
    await title('Camera 1');
    expect(screen.getByText('Nobody has checked it yet')).toBeInTheDocument();
    fireEvent.click(check());
    expect(check()).toHaveAttribute('aria-busy', 'true');
    await waitFor(() => expect(writesTo(CHECK)[0]?.args).toEqual({ cameraId: A._id }));
    cams.set(A._id, A);
    act(() => page.refresh());
    expect(await screen.findByRole('img', { name: 'What Camera 1 shows' })).toBeInTheDocument();
    expect(check()).not.toHaveAttribute('aria-busy');
  });

  it('says when it can look again, if it’s too soon', async () => {
    h.writeAnswers[CHECK] = () => ({ started: false, nextAt: null });
    open();
    await title('Camera 1');
    fireEvent.click(check());
    expect(await screen.findByText('Checked a moment ago · Camera 1')).toBeInTheDocument();
    expect(screen.getByText('Try again in a few minutes.')).toBeInTheDocument();
    expect(check()).not.toHaveAttribute('aria-busy');
  });

  it('says a refusal in a toast and comes back', async () => {
    h.writeAnswers[CHECK] = () => {
      throw new ConvexError('We can’t check this one.');
    };
    open();
    await title('Camera 1');
    fireEvent.click(check());
    expect(await screen.findAllByText('Not checked · Camera 1')).not.toHaveLength(0);
    expect(screen.getAllByText('We can’t check this one.')).not.toHaveLength(0);
    expect(check()).not.toHaveAttribute('aria-busy');
  });
});
