import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CREDITS, FOOTER, HOME, STAGE } from '../publicWords';
import { SETTLE_MS, stillOf } from './cameraMove';
import { forgetEntrance, WAIT_MS } from './entrance';
import { SignedOutStage } from './SignedOutStage';
import { scrollStep } from './stageKeys';

const PAGES: Record<string, ReactNode> = {
  '/': (
    <>
      <h1>Find wild ice.</h1>
      <a href="/sign-up">Join</a>
    </>
  ),
  '/sign-in': (
    <form>
      <h1>Welcome back</h1>
      <input id="email" name="email" aria-label="Email" />
    </form>
  ),
  '/sign-up': <h1>Join Gli</h1>,
  '/support': <p id="help">Write to us.</p>,
  '/privacy': <p>What we keep.</p>,
};

type Props = Partial<Parameters<typeof SignedOutStage>[0]>;
const at = (path: string, props: Props = {}) => (
  <SignedOutStage path={path} signedIn={false} {...props}>
    {'children' in props ? props.children : PAGES[path]}
  </SignedOutStage>
);

const slot = (name: string) => {
  const el = document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (!el) throw new Error(`no ${name}`);
  return el;
};
const stage = () => slot('signed-out-stage');
const leaving = (side: string) => {
  const el = slot(side).querySelector<HTMLElement>('[data-slot="stage-leaving"]');
  if (!el) throw new Error(`no leaving host in ${side}`);
  return el;
};

/** jsdom lays nothing out: gives an element a scrolled-out height. */
function tall(el: HTMLElement, scrollHeight = 5000, clientHeight = 800) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
}

const reducedMotion = (reduce: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: reduce && query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );

beforeEach(() => {
  reducedMotion(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the stage at rest', () => {
  it.each([
    ['/', 'home'],
    ['/sign-in', 'auth'],
    ['/sign-up', 'auth'],
  ])('%s: the words are the page, and the reading side is out of reach', (path, state) => {
    render(at(path));
    expect(stage()).toHaveAttribute('data-state', state);
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(screen.getAllByRole('main')).toEqual([slot('stage-words')]);
    expect(slot('stage-words')).not.toHaveAttribute('inert');
    expect(slot('stage-reading')).toHaveAttribute('inert');
    expect(slot('stage-reading')).toHaveAttribute('aria-hidden', 'true');
    // The page's own heading, and no other.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('a reading page: the title and column are the page, and home’s side is out of reach', () => {
    render(at('/support'));
    expect(stage()).toHaveAttribute('data-state', 'reading');
    expect(screen.getAllByRole('main')).toEqual([slot('stage-reading')]);
    expect(slot('stage-words')).toHaveAttribute('inert');
    expect(slot('stage-words')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'Get help' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('Write to us.');
  });

  it('reads a title set on two lines as one', () => {
    render(at('/privacy'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Privacy notice');
  });

  it('is dark whatever the theme says, and changes neither the page’s mark nor its cookie', () => {
    document.documentElement.dataset.mode = 'light';
    const cookie = document.cookie;
    render(at('/'));
    expect(stage()).toHaveAttribute('data-mode', 'dark');
    expect(document.documentElement.dataset.mode).toBe('light');
    expect(document.cookie).toBe(cookie);
    delete document.documentElement.dataset.mode;
  });

  it('with no page is the ground alone: the frame, no heading, and what covers it', () => {
    render(at('/', { children: undefined, signedIn: undefined, cover: <p>offline</p> }));
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('link', { name: HOME.signIn })).toBeNull();
    expect(screen.getByText('offline')).toBeInTheDocument();
    expect(document.querySelector('picture')).not.toBeNull();
  });
});

describe('the header’s way on', () => {
  const header = () => within(screen.getByRole('banner'));

  it('offers a visitor Sign in, and someone signed in the map', () => {
    const onNavigate = vi.fn();
    const { rerender } = render(at('/support', { onNavigate }));
    fireEvent.click(header().getByRole('link', { name: HOME.signIn }));
    expect(onNavigate).toHaveBeenLastCalledWith('/sign-in');
    rerender(at('/support', { onNavigate, signedIn: true }));
    expect(header().queryByRole('link', { name: HOME.signIn })).toBeNull();
    fireEvent.click(header().getByRole('link', { name: FOOTER.openMap }));
    expect(onNavigate).toHaveBeenLastCalledWith('/');
  });

  it.each([
    ['while we don’t know who’s asking', '/support', undefined],
    ['on the form, which is the way in itself', '/sign-in', false],
  ])('is only the logo %s', (_, path, signedIn) => {
    render(at(path, { signedIn }));
    const links = header().getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(STAGE.home);
    expect(links[0]).toHaveAttribute('href', '/');
  });
});

describe('the footer', () => {
  it('has real links, the one you’re on marked', () => {
    render(at('/support'));
    const foot = within(screen.getByRole('contentinfo'));
    expect(foot.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/privacy',
      '/terms',
      '/support',
      '/about',
    ]);
    expect(foot.getByRole('link', { name: STAGE.support })).toHaveAttribute('aria-current', 'page');
    expect(foot.getByRole('link', { name: STAGE.terms })).not.toHaveAttribute('aria-current');
    // A phone's reading page has them again at its end, map credits too.
    const end = within(slot('stage-reading'));
    expect(end.getByRole('link', { name: STAGE.about })).toBeInTheDocument();
    expect(end.getByRole('button', { name: CREDITS.title })).toBeInTheDocument();
  });

  it('opens the map credits, which name each source and link OpenStreetMap’s own page', async () => {
    render(at('/'));
    const foot = within(screen.getByRole('contentinfo'));
    fireEvent.click(foot.getByRole('button', { name: CREDITS.title }));
    const card = within(await screen.findByRole('dialog', { name: CREDITS.title }));
    for (const { label, source } of [CREDITS.hills, CREDITS.depths, CREDITS.shores]) {
      expect(card.getByText(label)).toBeInTheDocument();
      expect(card.getByText(source)).toBeInTheDocument();
    }
    const osm = card.getByRole('link', { name: /OpenStreetMap/ });
    expect(osm).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    expect(osm).toHaveAttribute('target', '_blank');
  });
});

describe('the camera moving', () => {
  it('keeps the page that’s leaving until it has slid away, as nothing anyone can reach', () => {
    vi.useFakeTimers();
    const { rerender } = render(at('/'));
    const picture = document.querySelector('picture');
    rerender(at('/support'));
    expect(stage()).toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toHaveTextContent('Find wild ice.');
    expect(leaving('stage-words').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('main')).toHaveTextContent('Write to us.');
    // The same picture: it never loads twice.
    expect(document.querySelector('picture')).toBe(picture);

    act(() => vi.advanceTimersByTime(SETTLE_MS));
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toBeEmptyDOMElement();
  });

  it('turns around when it’s sent back early, one page leaving at a time', () => {
    vi.useFakeTimers();
    const { rerender } = render(at('/'));
    rerender(at('/support'));
    act(() => vi.advanceTimersByTime(400));
    rerender(at('/'));
    expect(stage()).toHaveAttribute('data-state', 'home');
    expect(stage()).toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toBeEmptyDOMElement();
    expect(leaving('stage-reading')).toHaveTextContent('Write to us.');
    // The title stays with its page on the way out, unread.
    expect(slot('stage-reading')).toHaveTextContent('Get help');
    // The first move's clock doesn't cut the second one short.
    act(() => vi.advanceTimersByTime(SETTLE_MS - 400));
    expect(stage()).toHaveAttribute('data-moving');
    act(() => vi.advanceTimersByTime(400));
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(leaving('stage-reading')).toBeEmptyDOMElement();
  });

  it('leaves a scrolled page where it was read, and starts the next at its top', () => {
    const { rerender } = render(at('/privacy'));
    const scroller = document.querySelector<HTMLElement>('[data-scroll-restoration-id]');
    if (!scroller) throw new Error('no scroller');
    scroller.scrollTop = 1200;
    rerender(at('/'));
    expect(scroller.scrollTop).toBe(0);
    expect(stage().style.getPropertyValue('--left-at')).toBe('-1200px');
  });

  it('stands still on the way back to a page left part way down, and starts there', () => {
    // The router puts a page's scroll back as it's drawn, before the first frame.
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rerender } = render(at('/'));
    const scroller = document.querySelector<HTMLElement>('[data-scroll-restoration-id]');
    if (!scroller) throw new Error('no scroller');
    rerender(at('/privacy'));
    scroller.scrollTop = 1200;
    for (const run of frames) run(0);
    expect(stage()).toHaveAttribute('data-state', 'reading');
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toBeEmptyDOMElement();
    expect(scroller.scrollTop).toBe(1200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('moves on the way back to a page left at its top, and to one whose own column is scrolled', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
    const { rerender } = render(at('/'));
    rerender(at('/privacy'));
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    column.scrollTop = 900;
    for (const run of frames) run(0);
    expect(stage()).toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toHaveTextContent('Find wild ice.');
  });

  it.each([
    ['one reading page to another', '/support', '/privacy'],
    ['sign in to create an account', '/sign-in', '/sign-up'],
    ['home to the form', '/', '/sign-in'],
  ])('stands still from %s', (_, from, to) => {
    const { rerender } = render(at(from));
    rerender(at(to));
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toBeEmptyDOMElement();
    expect(leaving('stage-reading')).toBeEmptyDOMElement();
  });

  it('doesn’t move for someone who asked for less motion', () => {
    reducedMotion(true);
    const { rerender } = render(at('/'));
    rerender(at('/support'));
    expect(stage()).toHaveAttribute('data-state', 'reading');
    expect(stage()).not.toHaveAttribute('data-moving');
    expect(leaving('stage-words')).toBeEmptyDOMElement();
  });

  it('forgets its clock when the stage itself goes', () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(at('/'));
    rerender(at('/support'));
    const running = vi.getTimerCount();
    unmount();
    expect(vi.getTimerCount()).toBeLessThan(running);
  });

  it('fades in words that arrive on a stage already up, and never a page opened by its address', () => {
    const { rerender } = render(at('/'));
    expect(stage()).not.toHaveAttribute('data-fresh');
    rerender(at('/sign-in'));
    expect(stage()).toHaveAttribute('data-fresh');
  });

  it('fades the page in over the ground it was held on', () => {
    const { rerender } = render(at('/', { children: undefined }));
    expect(stage()).not.toHaveAttribute('data-fresh');
    rerender(at('/'));
    expect(stage()).toHaveAttribute('data-fresh');
  });
});

describe('a copy of a page that’s leaving', () => {
  it('keeps what was typed, and nothing that acts or answers to a name', () => {
    const live = document.createElement('div');
    live.innerHTML =
      '<label for="e">Email</label><input id="e" name="email"><textarea name="t"></textarea><iframe></iframe>';
    const [input, area] = live.querySelectorAll<HTMLInputElement>('input, textarea');
    if (input) input.value = 'sam@example.org';
    if (area) area.value = 'hello';
    const host = document.createElement('div');
    host.append(stillOf(live));
    const copies = [...host.querySelectorAll<HTMLInputElement>('input, textarea')];
    expect(copies.map((field) => field.value)).toEqual(['sam@example.org', 'hello']);
    expect(host.querySelector('[id], [name], iframe')).toBeNull();
    expect(live.querySelector('#e')).toBe(input);
  });
});

describe('focus', () => {
  it('is left alone on the first load', () => {
    render(at('/support'));
    expect(document.body).toHaveFocus();
  });

  it('goes to the new page’s heading, there and back', () => {
    const { rerender } = render(at('/'));
    rerender(at('/support'));
    expect(screen.getByRole('heading', { level: 1, name: 'Get help' })).toHaveFocus();
    rerender(at('/privacy'));
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy notice' })).toHaveFocus();
    rerender(at('/'));
    expect(screen.getByRole('heading', { level: 1, name: 'Find wild ice.' })).toHaveFocus();
  });

  it('stays in a form that took it for itself', () => {
    const { rerender } = render(at('/'));
    // biome-ignore lint/a11y/noAutofocus: what the sign-in form may do
    rerender(at('/sign-in', { children: <input autoFocus aria-label="Email" /> }));
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();
  });

  it('is left where it was when a page has no heading to give it', () => {
    const { rerender } = render(at('/'));
    rerender(at('/sign-up', { children: <p>loading</p> }));
    expect(document.body).toHaveFocus();
  });
});

describe('Escape', () => {
  const press = (init: KeyboardEventInit = {}, on: Element = document.body) =>
    fireEvent.keyDown(on, { key: 'Escape', ...init });

  it('goes home from a reading page', () => {
    const onNavigate = vi.fn();
    render(at('/support', { onNavigate }));
    press();
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/');
  });

  it.each(['/', '/sign-in'])('does nothing at %s', (path) => {
    const onNavigate = vi.fn();
    render(at(path, { onNavigate }));
    press();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('is the map credits’ to answer while they’re open, then the page’s', async () => {
    const onNavigate = vi.fn();
    render(at('/support', { onNavigate }));
    const [button] = screen.getAllByRole('button', { name: CREDITS.title });
    fireEvent.click(button as HTMLElement);
    const card = await screen.findByRole('dialog', { name: CREDITS.title });
    press({}, card);
    expect(onNavigate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press();
    expect(onNavigate).toHaveBeenCalledWith('/');
  });

  it('is left to a field with focus, a key held with it, and an unfinished character', () => {
    const onNavigate = vi.fn();
    render(at('/support', { onNavigate, children: <input aria-label="Find" /> }));
    press({}, screen.getByRole('textbox', { name: 'Find' }));
    press({ ctrlKey: true });
    press({ metaKey: true });
    press({ altKey: true });
    press({ shiftKey: true });
    press({ isComposing: true });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('with a toast showing', () => {
  // As `AppToaster` draws one: a dialog by role, or an alert dialog for a refusal.
  const toast = (role: string) => (
    <div role={role} tabIndex={-1} data-slot="toast">
      <button type="button">Dismiss</button>
    </div>
  );

  it.each(['dialog', 'alertdialog'])('the page keeps its keys (%s)', (role) => {
    const onNavigate = vi.fn();
    render(
      <>
        {toast(role)}
        {at('/privacy', { onNavigate })}
      </>,
    );
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    tall(column);
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    expect(column.scrollTop).toBe(700);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/');
  });

  it('Escape pressed inside it is the toast’s', () => {
    const onNavigate = vi.fn();
    render(
      <>
        {toast('dialog')}
        {at('/privacy', { onNavigate })}
      </>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss' }), { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('something else open still has them, toast or no toast', () => {
    const onNavigate = vi.fn();
    render(
      <>
        {toast('dialog')}
        <div role="dialog" aria-label="Confirm it’s you" />
        {at('/privacy', { onNavigate })}
      </>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('the scrolling keys', () => {
  it.each([
    ['ArrowDown', false, 40],
    ['ArrowUp', false, -40],
    ['PageDown', false, 700],
    ['PageUp', false, -700],
    [' ', false, 700],
    [' ', true, -700],
    ['Home', false, Number.NEGATIVE_INFINITY],
    ['End', false, Number.POSITIVE_INFINITY],
    ['a', false, null],
  ])('%s (shift %s) moves an 800-tall page %s', (key, shift, step) => {
    expect(scrollStep(key, shift, 800)).toBe(step);
  });

  it('scroll the page before anything on it has been pressed, and never past its ends', () => {
    render(at('/privacy'));
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    tall(column);
    expect(fireEvent.keyDown(document.body, { key: 'PageDown' })).toBe(false);
    expect(column.scrollTop).toBe(700);
    fireEvent.keyDown(document.body, { key: 'End' });
    expect(column.scrollTop).toBe(5000);
    fireEvent.keyDown(document.body, { key: 'Home' });
    expect(column.scrollTop).toBe(0);
    // Not ours: a letter, and a space on something it presses.
    expect(fireEvent.keyDown(document.body, { key: 'a' })).toBe(true);
    const [link] = screen.getAllByRole('link', { name: STAGE.home });
    expect(fireEvent.keyDown(link as HTMLElement, { key: ' ' })).toBe(true);
    expect(column.scrollTop).toBe(0);
  });

  it('still scroll the page with focus on a link or a button, which only Space presses', () => {
    render(at('/privacy'));
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    tall(column);
    const foot = within(screen.getByRole('contentinfo'));
    for (const on of [
      screen.getByRole('link', { name: STAGE.home }),
      foot.getByRole('link', { name: STAGE.privacy }),
      foot.getByRole('button', { name: CREDITS.title }),
    ]) {
      column.scrollTop = 0;
      on.focus();
      expect(fireEvent.keyDown(on, { key: 'PageDown' })).toBe(false);
      expect(column.scrollTop).toBe(700);
      fireEvent.keyDown(on, { key: 'ArrowDown' });
      expect(column.scrollTop).toBe(740);
      fireEvent.keyDown(on, { key: 'Home' });
      expect(column.scrollTop).toBe(0);
      expect(fireEvent.keyDown(on, { key: ' ' })).toBe(true);
      expect(column.scrollTop).toBe(0);
    }
  });

  it.each([
    [
      'a tab',
      <div key="t" role="tablist">
        <button type="button">Uses arrows</button>
      </div>,
    ],
    [
      'a menu’s button',
      <button key="m" type="button" aria-haspopup="menu">
        Uses arrows
      </button>,
    ],
  ])('are left to %s, which moves by them itself', (_, control) => {
    render(
      <>
        {control}
        {at('/privacy')}
      </>,
    );
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    tall(column);
    const on = screen.getByRole('button', { name: 'Uses arrows' });
    for (const key of ['ArrowDown', 'End']) expect(fireEvent.keyDown(on, { key })).toBe(true);
    expect(column.scrollTop).toBe(0);
  });

  it('are the browser’s own inside the page, and with nothing to scroll', () => {
    render(at('/privacy'));
    expect(fireEvent.keyDown(document.body, { key: 'PageDown' })).toBe(true);
    const column = document.querySelector<HTMLElement>('[data-scroll-restoration-id$=":column"]');
    if (!column) throw new Error('no column');
    tall(column);
    expect(fireEvent.keyDown(screen.getByText('What we keep.'), { key: 'PageDown' })).toBe(true);
    expect(column.scrollTop).toBe(0);
  });
});

describe('without a router', () => {
  it('Escape loads the home page', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    render(at('/support'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(assign).toHaveBeenCalledWith('/');
    vi.unstubAllGlobals();
  });
});

describe('the entrance', () => {
  const picture = (complete: boolean) =>
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(complete);
  const land = () => stage().querySelector('picture img') as HTMLImageElement;

  /** The browser's animations, which jsdom has none of: one of the words', one that waits. */
  function animations() {
    const ends: (() => void)[] = [];
    const animation = (delay: number, currentTime: number) => ({
      currentTime,
      effect: { getTiming: () => ({ delay }) },
      finished: new Promise<void>((done) => ends.push(done)),
    });
    const words = animation(260, 40);
    const label = animation(WAIT_MS + 500, 40);
    HTMLElement.prototype.getAnimations = () => [words, label] as unknown as Animation[];
    return { words, label, end: () => act(async () => ends[1]?.()) };
  }

  beforeEach(forgetEntrance);
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  });

  it('waits for the picture, skips the rest of the wait when it’s here, and is gone when it’s done', async () => {
    const { words, label, end } = animations();
    picture(false);
    render(at('/'));
    expect(stage()).toHaveAttribute('data-entrance');
    expect(label.currentTime).toBe(40);
    fireEvent.load(land());
    expect(label.currentTime).toBe(WAIT_MS);
    // The words waited for nothing, and aren't hurried.
    expect(words.currentTime).toBe(40);
    expect(stage()).toHaveAttribute('data-entrance');
    await end();
    expect(stage()).not.toHaveAttribute('data-entrance');
  });

  it('never sends one that started without the picture back to its beginning', () => {
    const { label } = animations();
    picture(false);
    render(at('/'));
    label.currentTime = WAIT_MS + 900;
    fireEvent.load(land());
    expect(label.currentTime).toBe(WAIT_MS + 900);
  });

  it('goes at once when the picture got here before the code did', () => {
    const { label } = animations();
    picture(true);
    render(at('/sign-in'));
    expect(label.currentTime).toBe(WAIT_MS);
  });

  it('doesn’t keep the lake’s name back for a picture that never comes', () => {
    const { label } = animations();
    picture(false);
    render(at('/'));
    fireEvent.error(land());
    expect(label.currentTime).toBe(WAIT_MS);
  });

  it('is over when the wait has run out, though the picture neither came nor failed', async () => {
    const { end } = animations();
    picture(false);
    render(at('/'));
    expect(stage()).toHaveAttribute('data-entrance');
    await end();
    expect(stage()).not.toHaveAttribute('data-entrance');
  });

  it('is over at once where nothing moves', async () => {
    picture(true);
    render(at('/'));
    await waitFor(() => expect(stage()).not.toHaveAttribute('data-entrance'));
  });

  it('happens once: not for a stage that stands again later in the same load', async () => {
    picture(true);
    render(at('/')).unmount();
    render(at('/'));
    expect(stage()).not.toHaveAttribute('data-entrance');
  });

  it('is never a reading page’s, nor played on the way home from one', () => {
    picture(true);
    const { rerender } = render(at('/support'));
    expect(stage()).not.toHaveAttribute('data-entrance');
    rerender(at('/'));
    expect(stage()).not.toHaveAttribute('data-entrance');
  });

  it('isn’t taken along to a reading page by someone who left before the picture came', () => {
    animations();
    picture(false);
    const { rerender } = render(at('/'));
    rerender(at('/privacy'));
    expect(stage()).not.toHaveAttribute('data-entrance');
  });

  it('finishes as the camera moves when it was already under way', () => {
    animations();
    picture(true);
    const { rerender } = render(at('/'));
    rerender(at('/privacy'));
    expect(stage()).toHaveAttribute('data-entrance');
  });
});
