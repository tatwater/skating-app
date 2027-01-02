import { CAMERA_FLAG_REASONS, d3Banned, limitRefusal, MAX_CAMERA_ASK_CHARS } from '@skating/core';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { panelRouter, polyfillAnimate, stubPhone } from '../../panels/panelTestMocks';
import { convexReact, fakes, resetFakes } from '../../testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
const m = vi.hoisted(() => ({ toast: vi.fn(), user: null as unknown }));
vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => fakes.auth,
  useUser: () => ({ user: m.user }),
}));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { forgetAccountScoped } from '@/lib/accountScoped';
import { PanelColumn } from '../../panels/InsetCard';
import { CamFlagForm } from './CamFlagForm';
import { CamOwnerForm } from './CamOwnerForm';
import { cam, LINK_OFF, LINK_ONLY, RESORT } from './camAskFixtures';
import {
  CAM_REASONS,
  FLAG_FORM,
  OWNER_FORM,
  ownerAsk,
  reasonsFor,
  whoseCamera,
} from './camAskWords';

const onDone = vi.fn();
const onClose = vi.fn();
const said = () => m.toast.mock.calls.map(([t]) => t.title);
const mutation = (name: string) => {
  const fn = vi.fn().mockResolvedValue('id');
  fakes.mutations.set(name, fn);
  return fn;
};

polyfillAnimate();

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  vi.clearAllMocks();
  m.user = { primaryEmailAddress: { emailAddress: 'me@example.org' } };
  fakes.queries.set('contentFlags:mine', []);
  fakes.queries.set('waterBodies:get', { available: true, body: { name: 'Lake Morey' } });
});

/**
 * A card gives the focus back a frame after it's gone, and a test that ends with one open leaves that frame
 * to the next: its sidebar had the focus before its own card could give it back. So each test sees its own
 * out, with the focus somewhere else, where a card going leaves it.
 */
afterEach(async () => {
  cleanup();
  const elsewhere = document.body.appendChild(document.createElement('button'));
  elsewhere.focus();
  await new Promise(requestAnimationFrame);
  elsewhere.remove();
});

type Form = typeof CamFlagForm;
const show = (Ask: Form, camera = RESORT) =>
  render(
    <PanelColumn>
      <Ask cam={camera} onDone={onDone} onClose={onClose} />
    </PanelColumn>,
  );

describe('the words', () => {
  it('has one for every reason core has but the owner’s, and none of them speaks of the ice', () => {
    expect([...Object.keys(CAM_REASONS), 'my_camera']).toEqual([...CAMERA_FLAG_REASONS]);
    const offers = [RESORT, LINK_ONLY, cam({ kind: 'youtube' }), cam({ pageUrl: null })];
    const all = [
      ...Object.values(CAM_REASONS),
      ...Object.values(FLAG_FORM),
      ...Object.values(OWNER_FORM),
      ...offers.flatMap((c) => Object.values(ownerAsk(c)).filter((w) => w !== null)),
    ];
    // “Skaters will still see…” is what we do with a camera, and “we should know” is a question; neither is about the ice.
    for (const words of all)
      expect(
        d3Banned(words.replace(/Skaters will still see|we should know/, '')),
        words,
      ).toBeNull();
  });

  it('offers what can be taken down: a picture, a video, only a link, or all there is', () => {
    expect(ownerAsk(RESORT)).toEqual({
      offer:
        'If you’d rather not have it here, tell us and we’ll take the picture down. Skaters will still see that there’s a camera, with a link to your site.',
      linkToo: 'Take the link down too',
    });
    expect(ownerAsk(cam({ kind: 'youtube' })).offer).toContain('take the video down');
    expect(ownerAsk(LINK_ONLY)).toMatchObject({
      offer: expect.stringContaining('All we show is a link'),
      linkToo: null,
    });
    // Its picture taken down already, and then said to be off: still nothing but a link.
    const down = cam({ onlyALink: true });
    expect(ownerAsk(down)).toEqual(ownerAsk(LINK_ONLY));
    // With no page there's no link to promise.
    const nowhere = ownerAsk(cam({ pageUrl: null }));
    expect(nowhere.offer).not.toMatch(/link/);
    expect(nowhere.linkToo).toBeNull();
  });

  it('says whose camera it is, and its site by its plain name', () => {
    expect(whoseCamera(RESORT)).toBe('Lake Morey Resort · lakemoreyresort.com');
    expect(whoseCamera(cam({ ownerName: null, name: 'Town beach', pageUrl: null }))).toBe(
      'Town beach',
    );
  });
});

describe('“It’s back”', () => {
  const back = () => screen.queryByRole('radio', { name: 'It’s back' });

  it('is offered only of one that’s off and that we don’t check', () => {
    const offered = (camera: typeof RESORT) => reasonsFor(camera).includes('its_back');
    expect([RESORT, LINK_ONLY, LINK_OFF].map(offered)).toEqual([false, false, true]);
  });

  it('comes first, “It’s my camera” stays last, and it has a thank-you of its own', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    show(CamFlagForm, LINK_OFF);
    const radios = await screen.findAllByRole('radio');
    expect(radios).toHaveLength(5);
    expect(radios[0]).toBe(back());
    const mine = screen.getByRole('button', { name: 'It’s my camera' });
    for (const radio of radios)
      expect(radio.compareDocumentPosition(mine)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.click(radios[0] as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(flag).toHaveBeenCalledWith({ cameraId: LINK_OFF._id, reason: 'its_back' });
    await waitFor(() => expect(said()).toEqual([FLAG_FORM.sentBack]));
  });

  it('isn’t sent of one that came on while they were writing, and the note stays', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    const { rerender } = show(CamFlagForm, LINK_OFF);
    await userEvent.click(await screen.findByRole('radio', { name: 'It’s back' }));
    await userEvent.type(screen.getByRole('textbox'), 'Since noon');
    rerender(
      <PanelColumn>
        <CamFlagForm
          cam={{ ...LINK_OFF, shows: LINK_ONLY.shows }}
          onDone={onDone}
          onClose={onClose}
        />
      </PanelColumn>,
    );
    expect(back()).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByRole('textbox')).toHaveValue('Since noon');
    expect(flag).not.toHaveBeenCalled();
  });
});

describe('CamFlagForm', () => {
  it('sends a reason with its note, thanks them, and is done', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    show(CamFlagForm);
    const card = await screen.findByRole('dialog', { name: 'What’s wrong?' });
    expect(within(card).getByRole('button', { name: /Back to Lake Morey/ })).toBeInTheDocument();
    expect(within(card).getAllByRole('radio')).toHaveLength(4);
    const send = within(card).getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await userEvent.click(within(card).getByRole('radio', { name: 'It shows somebody’s home' }));
    await userEvent.type(within(card).getByRole('textbox'), '  A porch  ');
    await userEvent.click(send);
    expect(flag).toHaveBeenCalledWith({
      cameraId: RESORT._id,
      reason: 'shows_a_home',
      note: 'A porch',
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(said()).toEqual([FLAG_FORM.sent]);
  });

  it('a refusal is a toast, in the server’s words, and the form keeps theirs', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    flag.mockRejectedValueOnce(new ConvexError('That isn’t here any more.'));
    show(CamFlagForm);
    await userEvent.click(await screen.findByRole('radio', { name: 'It points another way' }));
    await userEvent.type(screen.getByRole('textbox'), 'North');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(said()).toEqual(['That isn’t here any more.']));
    expect(screen.getByRole('textbox')).toHaveValue('North');
    expect(onDone).not.toHaveBeenCalled();
    // Past the day's limit, its own words; no answer at all, ours.
    const limit = limitRefusal('flag', 60_000, 0);
    flag.mockRejectedValueOnce(new ConvexError(limit as never));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(m.toast).toHaveBeenCalledTimes(2));
    expect(said()[1]).toBe(limit.message);
    flag.mockRejectedValueOnce(new Error('lost'));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(said()[2]).toBe(FLAG_FORM.notSent));
  });

  it('shows what they’ve told us, takes it back, and only adds new words to it', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    const retract = mutation('contentFlags:retract');
    fakes.queries.set('contentFlags:mine', [
      { flagId: 'f1', reason: 'wrong_place', note: 'By the ramp', sentAt: Date.now() },
    ]);
    show(CamFlagForm);
    const told = (await screen.findByText('By the ramp')).closest('ul') as HTMLElement;
    expect(within(told).getByText('Sent just now')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /It’s in the wrong place/ }));
    expect(screen.getByText(FLAG_FORM.addsToIt)).toBeInTheDocument();
    // The same thing with nothing new to say is nothing to send.
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'More');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(flag).toHaveBeenCalledWith(expect.objectContaining({ note: 'More' }));
    await userEvent.click(within(told).getByRole('button', { name: /Take it back/ }));
    expect(retract).toHaveBeenCalledWith({ flagId: 'f1' });
    await waitFor(() => expect(said()).toContain(FLAG_FORM.tookBack));
    retract.mockRejectedValueOnce(new ConvexError('A moderator decided it.'));
    await userEvent.click(within(told).getByRole('button', { name: /Take it back/ }));
    await waitFor(() => expect(said()).toContain('A moderator decided it.'));
    retract.mockRejectedValueOnce(new Error('lost'));
    await userEvent.click(within(told).getByRole('button', { name: /Take it back/ }));
    await waitFor(() => expect(said()).toContain(FLAG_FORM.notTakenBack));
  });

  it('is whole when what they sent can’t be read', async () => {
    fakes.queries.set('contentFlags:mine', new Error('no such function'));
    show(CamFlagForm);
    expect(await screen.findAllByRole('radio')).toHaveLength(4);
  });

  it('“It’s my camera” turns into the owner’s form, and flags nothing', async () => {
    const flag = mutation('lakeCamsAsks:flag');
    show(CamFlagForm);
    await userEvent.click(await screen.findByRole('button', { name: 'It’s my camera' }));
    expect(await screen.findByRole('dialog', { name: 'Is this your camera?' })).toBeInTheDocument();
    expect(flag).not.toHaveBeenCalled();
  });
});

describe('CamOwnerForm', () => {
  const press = () =>
    userEvent.click(screen.getByRole('button', { name: 'Ask us to take it down' }));

  it('is one press for somebody with an account’s address: no reason, no proof', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    show(CamOwnerForm);
    expect(await screen.findByLabelText('How do we reach you?')).toHaveValue('me@example.org');
    expect(screen.getByText(OWNER_FORM.next)).toBeInTheDocument();
    await press();
    expect(ask).toHaveBeenCalledWith({
      cameraId: RESORT._id,
      message: '',
      wants: 'link_only',
      replyTo: 'me@example.org',
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(said()).toEqual([OWNER_FORM.sent]);
  });

  it('takes another address, a word, and the link down too', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    show(CamOwnerForm);
    const address = await screen.findByLabelText('How do we reach you?');
    await userEvent.clear(address);
    await userEvent.type(address, ' desk@resort.example ');
    await userEvent.type(screen.getByLabelText('Anything we should know?'), 'It’s private.');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Take the link down too' }));
    await press();
    expect(ask).toHaveBeenCalledWith({
      cameraId: RESORT._id,
      message: 'It’s private.',
      wants: 'nothing',
      replyTo: 'desk@resort.example',
    });
  });

  it('asks for everything where the link is all there is', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    show(CamOwnerForm, LINK_ONLY);
    await screen.findByLabelText('How do we reach you?');
    expect(screen.queryByRole('checkbox')).toBeNull();
    await press();
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ wants: 'nothing' }));
  });

  it('with no address says it needs one, and sends nothing', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    m.user = null;
    show(CamOwnerForm);
    expect(await screen.findByLabelText('How do we reach you?')).toHaveValue('');
    await press();
    expect(said()).toEqual([OWNER_FORM.noAddress]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('keeps every word through a refusal, and through being closed; forgets them once sent', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    ask.mockRejectedValueOnce(new ConvexError({ code: 'support_rate_limited', message: 'A few.' }));
    const first = show(CamOwnerForm);
    await userEvent.type(await screen.findByLabelText('Anything we should know?'), 'Please');
    await press();
    await waitFor(() => expect(said()).toEqual(['A few.']));
    first.unmount();
    const again = show(CamOwnerForm);
    expect(await screen.findByLabelText('Anything we should know?')).toHaveValue('Please');
    ask.mockRejectedValueOnce(new Error('lost'));
    await press();
    await waitFor(() => expect(said()[1]).toBe(OWNER_FORM.notSent));
    await press();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    again.unmount();
    show(CamOwnerForm);
    expect(await screen.findByLabelText('Anything we should know?')).toHaveValue('');
  });

  it('closed while it’s out, it still says it went, and closes nothing else', async () => {
    const ask = mutation('lakeCamsAsks:itsMyCamera');
    let answer = () => {};
    ask.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)));
    const view = show(CamOwnerForm);
    await screen.findByLabelText('How do we reach you?');
    await press();
    // Once, however often it's pressed.
    await press();
    expect(ask).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => answer());
    expect(said()).toEqual([OWNER_FORM.sent]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('the camera taken down under it changes nothing they’re reading', async () => {
    const view = show(CamOwnerForm);
    await screen.findByText(ownerAsk(RESORT).offer);
    view.rerender(
      <PanelColumn>
        <CamOwnerForm cam={cam({ shows: LINK_ONLY.shows })} onDone={onDone} onClose={onClose} />
      </PanelColumn>,
    );
    expect(screen.getByText(ownerAsk(RESORT).offer)).toBeInTheDocument();
  });

  it('stops at the most we keep', async () => {
    show(CamOwnerForm);
    expect(await screen.findByLabelText('Anything we should know?')).toHaveAttribute(
      'maxlength',
      String(MAX_CAMERA_ASK_CHARS),
    );
  });
});

describe('where the card goes', () => {
  const esc = () => userEvent.keyboard('{Escape}');

  it('over the lake’s own sidebar, and one Esc is its alone', async () => {
    const under = vi.fn();
    window.addEventListener('keydown', under);
    render(
      <>
        <aside data-slot="lake-sidebar" data-testid="lake" />
        <CamOwnerForm cam={RESORT} onDone={onDone} onClose={onClose} />
      </>,
    );
    const card = await screen.findByRole('dialog');
    expect(screen.getByTestId('lake')).toContainElement(card);
    await esc();
    expect(onClose).toHaveBeenCalledOnce();
    expect(under).not.toHaveBeenCalled();
    window.removeEventListener('keydown', under);
  });

  it('shuts the lake under it while it’s open, and lets the focus back to where it came from', async () => {
    const page = (asking: boolean, more = false) => (
      <>
        <aside data-slot="lake-sidebar">
          <div data-testid="lake">
            <button type="button">Weather</button>
          </div>
          {more && <div data-testid="late" />}
          <div data-testid="shut" inert />
        </aside>
        {asking && <CamOwnerForm cam={RESORT} onDone={onDone} onClose={onClose} />}
      </>
    );
    const { rerender } = render(page(false));
    screen.getByRole('button', { name: 'Weather' }).focus();
    rerender(page(true));
    const card = await screen.findByRole('dialog');
    expect(screen.getByTestId('lake')).toHaveAttribute('inert');
    expect(card.closest('[inert]')).toBeNull();
    // What the lake draws later is under the card too.
    rerender(page(true, true));
    await waitFor(() => expect(screen.getByTestId('late')).toHaveAttribute('inert'));
    rerender(page(false, true));
    expect(screen.getByTestId('lake')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('late')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('shut')).toHaveAttribute('inert');
    await waitFor(() => expect(screen.getByText('Weather')).toHaveFocus());
  });

  it('on a phone, over the page’s view: Esc takes it from full to half, then closes it', async () => {
    onTestFinished(stubPhone());
    render(
      <>
        <div data-slot="map-frame-view" data-testid="page" />
        <CamOwnerForm cam={RESORT} onDone={onDone} onClose={onClose} />
      </>,
    );
    const card = await screen.findByRole('dialog', { name: 'Is this your camera?' });
    expect(screen.getByTestId('page')).toContainElement(card);
    act(() => useChromeStore.getState().setPhoneDrawerSnap('full'));
    await esc();
    expect(useChromeStore.getState().phoneDrawerSnap).toBe('half');
    expect(onClose).not.toHaveBeenCalled();
    await esc();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
