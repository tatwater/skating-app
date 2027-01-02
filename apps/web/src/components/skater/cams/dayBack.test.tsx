import { api } from '@skating/convex/api';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_NOON } from '@/test/boardNow';
import { convexReact, fakes, resetFakes } from '../testMocks';

/**
 * **A day back**, as somebody uses it: what's on screen always has its own time, nothing loads that was
 * only gone past, and every way it ends is on the newest picture.
 */

const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('convex/react', () => convexReact);
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { CamViewer } from './CamViewer';
import { camera, changed, HOUR, LIVE, MINUTE, OUTLINE, PICTURE, STILL } from './camFixtures';
import { agoWords, backWhen } from './camWords';
import { GIVE_UP_MS, PICTURE_GIVE_UP_MS, SETTLE_MS, useDayBack } from './useDayBack';
import type { LakeCamView } from './useLakeCams';

const LAKE = { lat: 43.62, lng: -72.13 };
/** 9 PM at the lake on the boards' day, whatever zone this runs in. */
const NIGHT = Date.UTC(2027, 0, 17, 2, 0);

/** The pictures the browser was asked for, each answered when a test says: also one already dropped, whose
 * answer can be on its way by then. */
const asked: { src: string; stopped: boolean; done: () => void; fail: () => void }[] = [];
class FakeImage {
  onload = () => {};
  onerror = () => {};
  #mine: (typeof asked)[number] | undefined;
  set src(to: string) {
    if (to === '') {
      if (this.#mine) this.#mine.stopped = true;
      return;
    }
    this.#mine = {
      src: to,
      stopped: false,
      done: () => this.onload(),
      fail: () => this.onerror(),
    };
    asked.push(this.#mine);
  }
}

beforeEach(() => {
  resetFakes();
  m.toast.mockReset();
  asked.length = 0;
  vi.useFakeTimers({ now: BOARD_NOON });
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.getAnimations ??= () => [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (hours: number, now = BOARD_NOON) => now - hours * HOUR;
const id = (hours: number) => `p${hours}`;
/** Pictures from this many hours ago, as the server lists them. */
const hold = (hours: number[], now = BOARD_NOON) =>
  fakes.queries.set(
    'lakeCams:listEarlier',
    hours.map((h) => ({ _id: id(h), changedAt: at(h, now), gotAt: at(h, now) })),
  );
const opens = () => convexReact.useMutation(api.lakeCams.openEarlier);

let set: (over: { cam?: LakeCamView; now?: number; large?: boolean; shown?: boolean }) => void;
function open(cam: LakeCamView = STILL, now = BOARD_NOON) {
  opens().mockImplementation(async ({ pictureId }: { pictureId: string }) => ({
    url: `https://files.example/${pictureId}`,
    changedAt: at(Number(pictureId.slice(1)), now),
  }));
  function Card() {
    const [s, setS] = useState({ cam, now, large: false, shown: true });
    set = (over) => act(() => setS((was) => ({ ...was, ...over })));
    const back = useDayBack(s.shown ? s.cam : undefined, LAKE, s.now);
    return s.shown ? (
      <CamViewer
        cam={s.cam}
        outline={OUTLINE}
        now={s.now}
        back={back}
        place={{
          cams: [s.cam, LIVE],
          index: 0,
          onStep: stepped,
          onPick: () => {},
          onList: () => {},
        }}
        large={s.large}
        onLarge={(large) => setS((was) => ({ ...was, large }))}
        onAsk={() => {}}
        onClose={() => {}}
      />
    ) : null;
  }
  return render(<Card />);
}
const stepped = vi.fn();

const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Look back' });
const age = () => document.querySelector('[data-slot="cam-age"]') as HTMLElement;
const onScreen = () => screen.getByRole('img', { name: /view from/ });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const loaded = () =>
  act(async () => {
    asked.at(-1)?.done();
  });
/** To the stop this many along, as the keyboard does it, and its picture in. */
async function goTo(stop: number) {
  fireEvent.change(slider(), { target: { value: String(stop) } });
  await wait(SETTLE_MS);
  await loaded();
}
const isNewest = () => {
  expect(onScreen()).toHaveAttribute('src', PICTURE);
  expect(age()).toHaveTextContent('Picture changed 11:56 AM4 min ago');
  expect(screen.queryByText(/looking back/i)).toBeNull();
};
const isBackTo = (hours: number) => {
  expect(onScreen()).toHaveAttribute('src', `https://files.example/${id(hours)}`);
  const when = at(hours);
  expect(age()).toHaveAttribute('data-age', 'earlier');
  expect(age()).toHaveTextContent(`${backWhen(when, BOARD_NOON)}${agoWords(when, BOARD_NOON)}`);
  expect(onScreen()).toHaveAccessibleName(
    new RegExp(`An earlier view .*${agoWords(when, BOARD_NOON)}`),
  );
};

describe('going back', () => {
  it('opens on the newest, and asks for no earlier picture', async () => {
    hold([5, 3, 2]);
    open();
    isNewest();
    expect(slider()).toHaveAttribute('aria-valuetext', 'Newest, 11:56 AM');
    await wait(MINUTE);
    expect(opens()).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it('says when an earlier one is from, that the lake may be different, and how to come back', async () => {
    hold([5, 3, 2]);
    open();
    await goTo(1);
    isBackTo(3);
    expect(age()).toHaveTextContent('Earlier today, 9:00 AM3 hours ago');
    expect(screen.getByText('You’re looking back. The lake may be different now.')).toBeVisible();
    expect(screen.getByText(/can’t show how thick the ice is/)).toBeVisible();
    press('Back to newest');
    isNewest();
    expect(slider().value).toBe('3');
  });

  it('keeps each picture under its own time while another is on its way', async () => {
    hold([5, 3, 2]);
    open();
    fireEvent.change(slider(), { target: { value: '1' } });
    isNewest();
    await wait(SETTLE_MS);
    isNewest();
    expect(screen.getByText('Getting 9:00 AM')).toBeInTheDocument();
    await loaded();
    isBackTo(3);
    fireEvent.change(slider(), { target: { value: '0' } });
    await wait(SETTLE_MS);
    isBackTo(3);
    expect(slider()).toHaveAttribute('aria-valuetext', '7:00 AM');
    await loaded();
    isBackTo(5);
  });

  it('loads only where it stops, and one gone past while it loaded never lands', async () => {
    hold([5, 4, 3, 2]);
    open();
    for (const stop of ['3', '2', '1']) {
      fireEvent.change(slider(), { target: { value: stop } });
      await wait(SETTLE_MS - 1);
    }
    expect(opens()).not.toHaveBeenCalled();
    await wait(1);
    expect(opens().mock.calls).toEqual([[{ pictureId: id(4) }]]);
    const late = asked[0];
    fireEvent.change(slider(), { target: { value: '0' } });
    expect(late?.stopped).toBe(true);
    await act(async () => late?.done());
    isNewest();
    await wait(SETTLE_MS);
    await loaded();
    isBackTo(5);
    expect(asked).toHaveLength(2);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('one gone past while it loaded can fail unheard', async () => {
    hold([5, 4]);
    open();
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    const late = asked[0];
    fireEvent.change(slider(), { target: { value: '0' } });
    await act(async () => late?.fail());
    expect(m.toast).not.toHaveBeenCalled();
    expect(slider().value).toBe('0');
    await wait(SETTLE_MS);
    await loaded();
    isBackTo(5);
  });

  it('one gone past before its address came is never downloaded', async () => {
    hold([5, 4]);
    open();
    let answer = (_: { url: string; changedAt: number }) => {};
    opens().mockImplementationOnce(() => new Promise((done) => (answer = done)));
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    fireEvent.change(slider(), { target: { value: '0' } });
    await act(async () => answer({ url: 'https://files.example/late', changedAt: at(4) }));
    expect(asked).toEqual([]);
    await wait(SETTLE_MS);
    await loaded();
    isBackTo(5);
    // It was given and counted all the same, so going back to it doesn't ask again.
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    expect(asked.at(-1)?.src).toBe('https://files.example/late');
    expect(opens()).toHaveBeenCalledTimes(2);
  });

  it('asks for a picture’s address once, however often it’s gone back to', async () => {
    hold([5, 3]);
    open();
    for (const stop of [0, 1, 0]) await goTo(stop);
    isBackTo(5);
    expect(opens()).toHaveBeenCalledTimes(2);
  });

  it('leaves the browser’s own keys alone', () => {
    hold([5, 3]);
    open();
    const button = screen.getByRole('button', { name: 'Earlier picture' });
    for (const held of ['altKey', 'metaKey', 'ctrlKey', 'shiftKey']) {
      fireEvent.keyDown(button, { key: 'ArrowLeft', [held]: true });
    }
    expect(slider().value).toBe('2');
    fireEvent.keyDown(button, { key: 'ArrowLeft' });
    expect(slider().value).toBe('1');
  });

  it('steps with the arrows beside it, which stop at the ends', async () => {
    hold([5, 3]);
    open();
    const earlier = screen.getByRole('button', { name: 'Earlier picture' });
    const later = screen.getByRole('button', { name: 'Later picture' });
    expect(later).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(earlier);
    fireEvent.click(earlier);
    expect(earlier).toHaveAttribute('aria-disabled', 'true');
    await wait(SETTLE_MS);
    await loaded();
    isBackTo(5);
    expect(opens()).toHaveBeenCalledTimes(1);
    fireEvent.click(later);
    await wait(SETTLE_MS);
    await loaded();
    isBackTo(3);
  });
});

describe('a finger on the line', () => {
  const track = () => document.querySelector('[data-slot="cam-day-track"]') as HTMLElement;
  /** A drag over the day, the line 240 wide: ten to the hour. */
  const touch = (type: 'Down' | 'Move' | 'Up' | 'Cancel', hours: number, pointerId = 1) =>
    fireEvent[`pointer${type}`](track(), { clientX: 240 - hours * 10, pointerId, button: 0 });
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 240,
    } as DOMRect);
  });
  afterEach(() => vi.restoreAllMocks());

  it('goes to the nearest picture, and loads it only once it’s let go', async () => {
    hold([20, 5, 3]);
    open();
    touch('Down', 1);
    touch('Move', 3.4);
    touch('Move', 5.5);
    await wait(MINUTE);
    expect(opens()).not.toHaveBeenCalled();
    isNewest();
    expect(screen.getByText('Go to 7:00 AM')).toBeInTheDocument();
    touch('Move', 0, 2);
    touch('Up', 14);
    await wait(0);
    expect(opens().mock.calls).toEqual([[{ pictureId: id(20) }]]);
    await loaded();
    isBackTo(20);
    expect(age()).toHaveTextContent('Yesterday, 4:00 PM20 hours ago');
    expect(slider()).toHaveFocus();
  });

  it('one taken from us leaves what was on screen', async () => {
    hold([5, 3]);
    open();
    touch('Down', 5);
    touch('Cancel', 5);
    await wait(MINUTE);
    isNewest();
    expect(slider().value).toBe('2');
    expect(opens()).not.toHaveBeenCalled();
  });

  it('a line that goes from under it goes nowhere: a phone turned mid-drag', async () => {
    hold([5, 3]);
    open();
    touch('Down', 5);
    expect(slider().value).toBe('0');
    set({ large: true });
    await wait(0);
    isNewest();
    expect(slider()).toHaveAttribute('aria-valuetext', 'Newest, 11:56 AM');
  });

  it('is the line’s own, and not the phone’s sheet’s', () => {
    hold([5]);
    open();
    expect(track()).toHaveClass('touch-none');
    expect(track().closest('[data-base-ui-swipe-ignore]')).not.toBeNull();
  });
});

describe('coming back to the newest', () => {
  beforeEach(() => hold([5, 3]));

  it.each<[string, Parameters<typeof set>[0], Parameters<typeof set>[0]]>([
    ['another camera', { cam: camera({ _id: 'other' }) }, { cam: STILL }],
    ['a closed card', { shown: false }, { shown: true }],
    [
      'the camera gone off',
      { cam: { ...STILL, shows: { as: 'off', lastSeenAt: 1 } } },
      { cam: STILL },
    ],
  ])('%s', async (_, leave, comeBack) => {
    open();
    await goTo(0);
    isBackTo(5);
    set(leave);
    set(comeBack);
    isNewest();
    expect(slider().value).toBe('2');
  });

  it('a picture erased while somebody looks at it, or past its 24 hours', async () => {
    open();
    await goTo(0);
    isBackTo(5);
    hold([3]);
    set({});
    isNewest();
    hold([5, 3]);
    set({});
    // By this page's own clock, whatever the server last said.
    set({ now: BOARD_NOON + 19 * HOUR });
    expect(screen.queryByText(/looking back/i)).toBeNull();
    expect(slider()).toHaveAttribute('max', '1');
  });

  it('with every one of them gone there’s no line', () => {
    open();
    expect(slider()).toBeInTheDocument();
    hold([]);
    set({});
    expect(screen.queryByRole('slider')).toBeNull();
    isNewest();
  });

  it('puts the focus on the line when the button that was pressed goes', async () => {
    open();
    await goTo(0);
    const button = screen.getByRole('button', { name: 'Back to newest' });
    button.focus();
    fireEvent.click(button);
    expect(slider()).toHaveFocus();
  });
});

describe('a picture that can’t be had', () => {
  beforeEach(() => hold([5, 3]));

  it('past the limit: the server’s words in a toast, and what was on screen stays', async () => {
    open();
    await goTo(0);
    opens().mockRejectedValueOnce(
      new ConvexError({ code: 'limited', limit: 'cameraEarlier', retryAt: 1, message: 'A lot.' }),
    );
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.toast.mock.calls[0])).toContain('A lot.');
    isBackTo(5);
    expect(slider().value).toBe('0');
  });

  it('gone, or not loaded', async () => {
    open();
    opens().mockResolvedValueOnce(null);
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    expect(m.toast).toHaveBeenLastCalledWith({ title: 'That picture is gone now.' });
    isNewest();
    fireEvent.change(slider(), { target: { value: '1' } });
    await wait(SETTLE_MS);
    await act(async () => asked.at(-1)?.fail());
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'That picture didn’t load. Try again.',
      tone: 'bad',
    });
    isNewest();
    expect(slider().value).toBe('2');
  });

  it.each(['its address', 'the picture'])(
    'no signal: %s never comes, and it says so',
    async (what) => {
      open();
      const ask = opens();
      if (what === 'its address') ask.mockImplementationOnce(() => new Promise(() => {}));
      fireEvent.change(slider(), { target: { value: '1' } });
      await wait(SETTLE_MS + (what === 'the picture' ? PICTURE_GIVE_UP_MS : GIVE_UP_MS) - 1);
      expect(screen.getByText(/^Getting/)).toBeInTheDocument();
      await wait(1);
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That picture didn’t load. Try again.',
        tone: 'bad',
      });
      expect(slider().value).toBe('2');
      await loaded();
      isNewest();
      // Nor does one that came have it said of it later.
      await goTo(0);
      await wait(2 * PICTURE_GIVE_UP_MS);
      isBackTo(5);
      expect(m.toast).toHaveBeenCalledTimes(1);
    },
  );

  it('erased while it came: what was on screen stays, and it says so', async () => {
    open();
    await goTo(1);
    isBackTo(3);
    fireEvent.change(slider(), { target: { value: '0' } });
    await wait(SETTLE_MS);
    hold([3]);
    set({});
    await loaded();
    isBackTo(3);
    expect(m.toast).toHaveBeenCalledWith({ title: 'That picture is gone now.' });
  });

  it('lost after it was up: back to the newest, and asked for afresh next time', async () => {
    open();
    await goTo(0);
    fireEvent.error(onScreen());
    isNewest();
    expect(m.toast).toHaveBeenCalledTimes(1);
    await goTo(0);
    expect(opens()).toHaveBeenCalledTimes(2);
  });
});

describe('after dark', () => {
  const night = (ago = 10 * MINUTE) =>
    camera({ shows: { ...changed(0), changedAt: NIGHT - ago } as LakeCamView['shows'] });

  it('one press goes to the last picture from before sunset', async () => {
    hold([8, 6, 5, 4, 2], NIGHT);
    open(night(), NIGHT);
    expect(screen.getByText('It’s dark there now.')).toBeVisible();
    press('See it before sunset');
    await wait(0);
    // Sunset there is about 4:40, so 4 PM and not 5.
    expect(opens().mock.calls).toEqual([[{ pictureId: id(5) }]]);
    await loaded();
    expect(screen.queryByText('It’s dark there now.')).toBeNull();
    expect(screen.getByText(/The lake may be different/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'See it before sunset' })).toBeNull();
  });

  it('is offered where the newest changed by day and reached us only after dark', () => {
    hold([8, 6], NIGHT);
    const late = (gotAt: number | null) => camera({ ...night(5 * HOUR), gotAt });
    open(late(NIGHT - MINUTE), NIGHT);
    expect(screen.getByRole('button', { name: 'See it before sunset' })).toBeVisible();
    // Got while it was light, it's a picture from before sunset itself.
    set({ cam: late(NIGHT - 5 * HOUR + MINUTE), now: NIGHT });
    expect(screen.queryByRole('button', { name: 'See it before sunset' })).toBeNull();
  });

  it('by day, or with none from before sunset, nothing of it', () => {
    const noon = NIGHT - 9 * HOUR;
    hold([5, 3, 1], noon);
    open(night(9 * HOUR), noon);
    expect(screen.queryByText('It’s dark there now.')).toBeNull();
    hold([2, 1], NIGHT);
    set({ cam: night(), now: NIGHT });
    expect(screen.queryByText('It’s dark there now.')).toBeNull();
  });
});

describe('full screen', () => {
  it('stays where the card was, and its arrow keys move the day and never the camera', async () => {
    hold([5, 3]);
    stepped.mockClear();
    open();
    await goTo(1);
    press('Full screen');
    const full = within(screen.getByRole('dialog'));
    expect(full.getByText('Earlier today, 9:00 AM')).toBeVisible();
    fireEvent.keyDown(full.getByRole('slider'), { key: 'ArrowLeft' });
    fireEvent.keyDown(full.getByRole('button', { name: 'Earlier picture' }), { key: 'ArrowLeft' });
    expect(stepped).not.toHaveBeenCalled();
    await wait(SETTLE_MS);
    await loaded();
    expect(full.getByText('Earlier today, 7:00 AM')).toBeVisible();
    fireEvent.keyDown(full.getByRole('button', { name: 'Close full screen' }), {
      key: 'ArrowLeft',
    });
    expect(stepped).toHaveBeenCalledTimes(1);
  });
});

it('a camera with no picture of ours has no day, and nothing is asked for it', () => {
  hold([5, 3]);
  open(LIVE);
  expect(screen.queryByRole('slider')).toBeNull();
  expect(fakes.calls.map(({ name }) => name)).not.toContain('lakeCams:listEarlier');
});
