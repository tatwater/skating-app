import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { panelRouter } from '../panels/panelTestMocks';
import { convexReact, fakes, resetFakes } from '../testMocks';

const photos = vi.hoisted(() => ({
  drafts: [] as { id: string; previewUrl: string; placeOnMap: boolean }[],
  addFiles: vi.fn(),
  uploadAll: vi.fn(),
  setCommitted: vi.fn(),
  removePhoto: vi.fn(),
  release: vi.fn(),
  error: null as string | null,
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@tanstack/react-router', () => panelRouter);
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({ ...(await load<object>()), toast }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('../../usePhotoDrafts', async () => {
  const { useState } = await import('react');
  return {
    usePhotoDrafts: () => {
      const [list, setList] = useState(photos.drafts);
      return {
        photos: list,
        error: photos.error,
        clearError: () => {},
        addFiles: async (files: File[]) => {
          const outcome = await photos.addFiles(files);
          if (outcome === 'none') return;
          setList(files.map((f, i) => ({ id: `d${i}`, previewUrl: f.name, placeOnMap: false })));
        },
        removePhoto: photos.removePhoto,
        setPlaceOnMap: () => {},
        uploadAll: photos.uploadAll,
        setCommitted: photos.setCommitted,
        release: photos.release,
      };
    },
  };
});

import { AccessTab } from './AccessTab';
import { ACCESS_NOW, ICY_CHURCH_LOT, MASCOMA_ACCESS } from './access/accessFixtures';
import { askForPutIn, usePutInAsked } from './access/putInAsked';

beforeAll(() => {
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
  Element.prototype.getAnimations ??= () => [];
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ACCESS_NOW);
  resetFakes();
  photos.drafts = [];
  photos.error = null;
  photos.addFiles = vi.fn().mockResolvedValue(undefined);
  photos.uploadAll = vi.fn().mockResolvedValue(['photo1']);
  photos.setCommitted = vi.fn();
  photos.removePhoto = vi.fn();
  photos.release = vi.fn();
  fakes.queries.set('accessPoints:accessForBody', MASCOMA_ACCESS);
  fakes.queries.set('accessPoints:listPhotos', []);
  fakes.queries.set('profiles:current', { role: 'user' });
  fakes.mutations.set('accessAlerts:vote', vi.fn().mockResolvedValue({ status: 'active' }));
  toast.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const report = vi.fn();
const tab = (props: Partial<Parameters<typeof AccessTab>[0]> = {}) =>
  render(<AccessTab waterBodyId="mascoma" onReportProblem={report} {...props} />);
const card = (name: string) => screen.getByRole('article', { name });

describe('AccessTab', () => {
  it('says what was found at a lot no launch names, on the lot’s own row', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: [...MASCOMA_ACCESS.alerts, ICY_CHURCH_LOT],
    });
    tab();
    const row = within(screen.getByRole('region', { name: 'Parking' }))
      .getByText('Church lot')
      .closest('[data-slot="parking-row"]') as HTMLElement;
    expect(within(row).getByText('Icy lot')).toBeInTheDocument();
    expect(within(row).getByText('Spikes help from the road down.')).toBeInTheDocument();
    // An icy lot is a warning, and it blocks nobody.
    expect(within(row).getByText('Icy lot').closest('[data-finding]')).toHaveAttribute(
      'data-finding',
      'caution',
    );
    expect(within(row).getByRole('button', { name: 'Not any more' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Still blocked' })).toBeNull();
    // The other lot's alert is on its launch's card, not here.
    expect(within(row).queryByText('Snowed in')).toBeNull();
  });

  it.each([
    ['walk_in', 'Walk in'],
    ['plowed_trail', 'Plowed trail'],
  ] as const)('says %s as a plain note, with answers that fit it', (reason, label) => {
    const found = MASCOMA_ACCESS.alerts[0];
    if (!found) throw new Error('the fixture has an alert');
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: [{ ...found, reason }],
    });
    tab();
    const note = screen.getByText(label).closest('[data-slot="access-alert"]') as HTMLElement;
    expect(note).toHaveAttribute('data-finding', 'note');
    expect(screen.getByText(label).className).not.toContain('text-warn');
    expect(within(note).queryByRole('button', { name: /blocked|open/ })).toBeNull();
    fireEvent.click(within(note).getByRole('button', { name: 'Still true' }));
    expect(fakes.mutations.get('accessAlerts:vote')).toHaveBeenCalledWith({
      accessAlertId: found.id,
      verdict: 'still_blocked',
    });
  });

  it('says how many launches are only on the map, over the cards, and nothing where there are none', () => {
    fakes.queries.set('accessPoints:accessForBody', { ...MASCOMA_ACCESS, leftOut: 75 });
    const { unmount } = tab();
    const said = screen.getByText('75 more launches are on the map.');
    expect(said.closest('[data-slot="put-ins"]')).not.toBeNull();
    unmount();
    fakes.queries.set('accessPoints:accessForBody', { ...MASCOMA_ACCESS, leftOut: 0 });
    tab();
    expect(screen.queryByText(/on the map\./)).toBeNull();
  });

  it('calls each launch and lot what the server does, and lists one of a row of docks', () => {
    const [first] = MASCOMA_ACCESS.putIns;
    const launch = (id: string, name: string, over: object = {}) => ({
      ...first,
      id,
      name,
      parkingAreaId: undefined,
      coord: { lat: 43.7, lng: -72.15 },
      ...over,
    });
    const [lot] = MASCOMA_ACCESS.parking;
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      putIns: [
        launch('a', 'Alton Bay launch, by Mount Major'),
        launch('b', 'Alton Bay launch, by Downing’s Landing', { parkingAreaId: lot?.id }),
        launch('dock', 'Alton Bay launch, by Downing’s Landing', { sameAs: 'b' }),
        launch('sign', 'Alton Bay launch, by Mount Major', { sameAs: 'a', ownThings: true }),
      ],
      parking: [
        { ...lot, name: 'Public Parking', called: 'Public Parking, by Downing’s Landing' },
        { ...lot, id: 'two', name: undefined, called: 'Alton Bay parking, north' },
      ],
      alerts: [],
    });
    tab();
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual([
      'Alton Bay launch, by Downing’s Landing',
      'Alton Bay launch, by Mount Major',
      'Alton Bay launch, by Mount Major',
    ]);
    expect(
      screen.getByText(
        'Park at Public Parking, by Downing’s Landing, then put in at Alton Bay launch, by Downing’s Landing.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Alton Bay parking, north')).toBeVisible();
    expect(fakes.calls.some((c) => c.name === 'landmarks:listForBody')).toBe(false);
  });

  it('says what a lot with no name is once', () => {
    const lot = MASCOMA_ACCESS.parking.find((l) => l.id === 'lot-church');
    const unnamed = {
      ...lot,
      name: undefined,
      called: 'Parking lot',
      amenities: undefined,
      capacity: undefined,
    };
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      parking: [{ ...unnamed, fee: undefined }],
    });
    tab();
    expect(screen.getAllByText(/Parking lot/)).toHaveLength(1);
  });

  it('draws the loading frame until the access answer arrives', () => {
    fakes.queries.set('accessPoints:accessForBody', undefined);
    const { container } = tab();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('lists the put-ins, the recommended way in first, and asks for the bay when one is in view', () => {
    tab({ subAreaId: 'north' });
    expect(fakes.calls.find((c) => c.name === 'accessPoints:accessForBody')?.args).toEqual({
      waterBodyId: 'mascoma',
      subAreaId: 'north',
    });
    const cards = screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    expect(cards[0]).toBe('Mascoma Lake Boat Launch');
    expect(cards).toHaveLength(6);
    expect(card('Mascoma Lake Boat Launch').getAttribute('data-recommended')).toBe('true');
    // No stored launch is missing, so the report-derived spots are never asked for.
    expect(fakes.calls.some((c) => c.name === 'putIns:listForBody')).toBe(false);
    // The lot no launch names gets its own section.
    expect(
      within(screen.getByRole('region', { name: 'Parking' })).getByText('Church lot'),
    ).toBeTruthy();
  });

  it('keeps the hike-in apart, with core’s sentence', () => {
    tab();
    const ramp = card('Mascoma Lakeside Park Boat Ramp');
    expect(within(ramp).getByText('Hike-in')).toBeTruthy();
    expect(
      within(ramp).getByText('Park here, then about 0.3 mi on foot, 39 ft of climb.'),
    ).toBeTruthy();
  });

  it('says what the signs say, in core’s words', () => {
    tab();
    const launch = card('Mascoma Lake Boat Launch');
    expect(within(launch).getByText(/December 1/)).toBeTruthy();
    expect(within(card('By the Knox River')).getByText('No posted rules on file')).toBeTruthy();
    expect(within(card('Shakoma Beach')).getByText(/permit/i)).toBeTruthy();
  });

  it('records directions_opened with the target the link goes to', () => {
    tab();
    fireEvent.click(
      within(card('Mascoma Lake Boat Launch')).getByRole('link', { name: /Directions to parking/ }),
    );
    expect(fakes.capture).toHaveBeenCalledWith('directions_opened', { target: 'parking' });
    const shore = within(card('By the Knox River')).getByRole('link', {
      name: /Directions to the put-in/,
    });
    expect(shore.getAttribute('target')).toBe('_blank');
    fireEvent.click(shore);
    expect(fakes.capture).toHaveBeenCalledWith('directions_opened', { target: 'put_in' });
    fireEvent.click(within(screen.getByRole('region', { name: 'Parking' })).getByRole('link'));
    expect(fakes.capture).toHaveBeenLastCalledWith('directions_opened', { target: 'parking' });
  });

  it('votes on a live alert, and says so when the vote fails', async () => {
    tab();
    const beach = card('Shakoma Beach');
    expect(within(beach).getByText('Snowed in')).toBeTruthy();
    expect(within(beach).queryByRole('button', { name: 'Retract' })).toBeNull();
    fireEvent.click(within(beach).getByRole('button', { name: 'Still blocked' }));
    const vote = fakes.mutations.get('accessAlerts:vote');
    expect(vote).toHaveBeenCalledWith({ accessAlertId: 'alert-snow', verdict: 'still_blocked' });
    vote?.mockRejectedValueOnce(new Error('minor'));
    // The first vote settles before the buttons take another press.
    await act(async () => {});
    fireEvent.click(within(beach).getByRole('button', { name: 'It’s open' }));
    expect(await within(beach).findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not send that. Try again.',
    );
  });

  /** Two things one report found at the beach, at one moment, in the order the lake has them. */
  const twoFound = (order: readonly ['alert-snow' | 'alert-mud', 'alert-snow' | 'alert-mud']) => {
    const snow = MASCOMA_ACCESS.alerts.find((a) => a.id === 'alert-snow');
    if (!snow) throw new Error('the fixture has it');
    const both = {
      'alert-snow': snow,
      'alert-mud': { ...snow, id: 'alert-mud' as typeof snow.id, reason: 'mud_at_launch' as const },
    };
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: order.map((id) => both[id]),
    });
  };
  const heads = () =>
    [...card('Shakoma Beach').querySelectorAll('[data-slot="access-alert"] p .font-semibold')].map(
      (el) => el.textContent,
    );

  it('leaves what was answered where it is, and the answer reads as pressed', async () => {
    twoFound(['alert-snow', 'alert-mud']);
    fakes.mutations.set('accessAlerts:vote', vi.fn().mockResolvedValue({ status: 'active' }));
    const { rerender } = tab();
    expect(heads()).toEqual(['Snowed in', 'Mud at the launch']);
    const button = (name: string) => within(card('Shakoma Beach')).getByRole('button', { name });
    expect(button('Still true').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button('Still true'));
    await act(async () => {});
    // What the lake says next has the one answered first.
    twoFound(['alert-mud', 'alert-snow']);
    rerender(<AccessTab waterBodyId="mascoma" onReportProblem={report} />);
    expect(heads()).toEqual(['Snowed in', 'Mud at the launch']);
    expect(button('Still true').getAttribute('aria-pressed')).toBe('true');
    expect(button('Still blocked').getAttribute('aria-pressed')).toBe('false');
    // The other answer changes it.
    fireEvent.click(button('Not any more'));
    await act(async () => {});
    expect(button('Still true').getAttribute('aria-pressed')).toBe('false');
    expect(button('Not any more').getAttribute('aria-pressed')).toBe('true');
    expect(toast).not.toHaveBeenCalled();
  });

  it('keeps a card in its place when an answer changes which way in is best', async () => {
    const { rerender } = tab();
    const names = () =>
      [...document.querySelectorAll('[data-put-in]')].map((el) => el.getAttribute('data-put-in'));
    const before = names();
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      blockedIds: [before[0]],
    });
    rerender(<AccessTab waterBodyId="mascoma" onReportProblem={report} />);
    expect(names()).toEqual(before);
  });

  it('says why a box goes when an answer takes it off the lake’s page', async () => {
    fakes.mutations.set('accessAlerts:vote', vi.fn().mockResolvedValue({ status: 'resolved' }));
    tab();
    fireEvent.click(within(card('Shakoma Beach')).getByRole('button', { name: 'It’s open' }));
    await act(async () => {});
    expect(toast).toHaveBeenCalledWith({ title: 'Thanks. That’s off the lake’s page now.' });
  });

  it('offers a pinned alert\'s author "It\'s open", and nobody else any vote', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: MASCOMA_ACCESS.alerts.map((a) => ({ ...a, status: 'official', official: true })),
    });
    fakes.queries.set('accessAlerts:myAlertIdsForBody', []);
    const { unmount } = tab();
    let beach = card('Shakoma Beach');
    expect(within(beach).getByText(/confirmed by a moderator/)).toBeTruthy();
    expect(within(beach).queryByRole('button', { name: 'It’s open' })).toBeNull();
    expect(within(beach).queryByRole('button', { name: 'Still blocked' })).toBeNull();
    unmount();

    fakes.queries.set('accessAlerts:myAlertIdsForBody', ['alert-snow']);
    fakes.calls.length = 0;
    tab({ subAreaId: 'north' });
    // Asked of the lake, not the bay: an alert of theirs is theirs wherever the drawer shows it.
    expect(fakes.calls.find((c) => c.name === 'accessAlerts:myAlertIdsForBody')?.args).toEqual({
      waterBodyId: 'mascoma',
    });
    beach = card('Shakoma Beach');
    expect(within(beach).queryByRole('button', { name: 'Still blocked' })).toBeNull();
    fireEvent.click(within(beach).getByRole('button', { name: 'It’s open' }));
    expect(fakes.mutations.get('accessAlerts:vote')).toHaveBeenCalledWith({
      accessAlertId: 'alert-snow',
      verdict: 'open',
    });
  });

  it('lets the author take theirs back without saying it’s open, asking first', async () => {
    fakes.queries.set('accessAlerts:myAlertIdsForBody', ['alert-snow']);
    fakes.queries.set('accessAlerts:mayTakeBack', true);
    // A moderator's own is theirs the same way: *Retract* is for somebody else's.
    fakes.queries.set('profiles:current', { role: 'moderator' });
    const retract = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('A moderator confirmed this alert.'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(null);
    fakes.mutations.set('accessAlerts:retract', retract);
    tab();
    const beach = card('Shakoma Beach');
    expect(within(beach).queryByRole('button', { name: 'Retract' })).toBeNull();
    fireEvent.click(within(beach).getByRole('button', { name: 'Take it back: Snowed in' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Take this off the lake’s page?');
    const press = async () => {
      // Two presses: the first arms it.
      fireEvent.click(within(dialog).getByRole('button', { name: /^Take it back/ }));
      fireEvent.click(within(dialog).getByRole('button', { name: /^Take it back/ }));
      await act(async () => {});
    };
    await press();
    // The server's reason, in a toast, and the question stays to be answered again.
    expect(toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'A moderator confirmed this alert.' }),
    );
    await press();
    expect(toast).toHaveBeenLastCalledWith({
      title: 'We couldn’t take that back. Check your connection and try again.',
      tone: 'bad',
    });
    await press();
    expect(retract).toHaveBeenCalledTimes(3);
    expect(retract).toHaveBeenLastCalledWith({ accessAlertId: 'alert-snow' });
    expect(toast).toHaveBeenLastCalledWith({ title: 'That’s off the lake’s page.' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('says what becomes of the line they wrote with it', async () => {
    fakes.queries.set('accessAlerts:myAlertIdsForBody', ['alert-snow', 'two']);
    fakes.queries.set('accessAlerts:mayTakeBack', true);
    const [snowed] = MASCOMA_ACCESS.alerts;
    const asked = async (alerts: unknown[]) => {
      fakes.queries.set('accessPoints:accessForBody', { ...MASCOMA_ACCESS, alerts });
      const { unmount } = tab();
      fireEvent.click(screen.getAllByRole('button', { name: /^Take it back/ })[0] as HTMLElement);
      const words = (await screen.findByRole('alertdialog')).textContent;
      unmount();
      return words;
    };
    const wrote = { ...snowed, note: 'Park by the hall' };
    expect(await asked([wrote])).toContain(
      'you can’t bring it back. What you wrote goes too, unless something else on your report still has it. If it was true',
    );
    expect(await asked([wrote, { ...wrote, id: 'two', reason: 'icy_lot' }])).toContain(
      'What you wrote stays with the other things you found, and goes with the last of them.',
    );
    expect(await asked([{ ...snowed, note: undefined }])).not.toContain('What you wrote');
  });

  it('offers no *Take it back* on somebody else’s, nor on one a moderator stands behind', () => {
    fakes.queries.set('accessAlerts:myAlertIdsForBody', []);
    const first = tab();
    expect(screen.queryByRole('button', { name: /^Take it back/ })).toBeNull();
    first.unmount();
    // Theirs, and pinned once: the pin is gone and the word stays.
    fakes.queries.set('accessAlerts:myAlertIdsForBody', ['alert-snow']);
    fakes.queries.set('accessAlerts:mayTakeBack', false);
    const { unmount } = tab();
    expect(screen.queryByRole('button', { name: /^Take it back/ })).toBeNull();
    unmount();
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: MASCOMA_ACCESS.alerts.map((a) => ({ ...a, status: 'official', official: true })),
    });
    fakes.queries.set('accessAlerts:myAlertIdsForBody', ['alert-snow']);
    tab();
    expect(screen.queryByRole('button', { name: /^Take it back/ })).toBeNull();
  });

  it('says one report’s line once, under what it found at the launch and its lot, each with its own votes (D742)', () => {
    const [snowed] = MASCOMA_ACCESS.alerts;
    const note = 'Plank is by the big pine.';
    const launch = { targetType: 'put_in', putInId: 'beach', parkingAreaId: undefined };
    fakes.queries.set('accessPoints:accessForBody', {
      ...MASCOMA_ACCESS,
      alerts: [
        { ...snowed, id: 'plank', reason: 'plank_needed', note, ...launch },
        { ...snowed, id: 'plowed', reason: 'lot_plowed', note },
        {
          ...snowed,
          id: 'else',
          reason: 'walk_in',
          note: 'A short walk.',
          createdAt: 1,
          ...launch,
        },
      ],
    });
    tab();
    const beach = card('Shakoma Beach');
    expect(within(beach).getAllByText(note)).toHaveLength(1);
    const together = beach.querySelector<HTMLElement>('[data-slot="access-findings"]');
    expect(together?.querySelectorAll('[data-slot="access-alert"]')).toHaveLength(2);
    expect(together).toHaveTextContent(new RegExp(`${note}$`));
    // Somebody else's stands by itself, with its own line in its own box.
    expect(together).not.toHaveTextContent('Walk in');
    expect(within(beach).getByText('A short walk.').closest('[data-slot="access-alert"]')).not.toBe(
      null,
    );
    const plowed = within(beach)
      .getByText('Lot plowed')
      .closest<HTMLElement>('[data-slot="access-alert"]');
    if (!plowed) throw new Error('no box');
    fireEvent.click(within(plowed).getByRole('button', { name: 'Not any more' }));
    expect(fakes.mutations.get('accessAlerts:vote')).toHaveBeenCalledExactlyOnceWith({
      accessAlertId: 'plowed',
      verdict: 'open',
    });
  });

  it('lets a moderator retract an alert', () => {
    fakes.queries.set('profiles:current', { role: 'moderator' });
    tab();
    fireEvent.click(within(card('Shakoma Beach')).getByRole('button', { name: 'Retract' }));
    expect(fakes.mutations.get('accessAlerts:retract')).toHaveBeenCalledWith({
      accessAlertId: 'alert-snow',
    });
  });

  /** Opens the reasons and picks one, as a pointer does. */
  async function pickProblem(dialog: HTMLElement, name: string) {
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('combobox', { name: 'What’s the problem?' }));
    await user.click(await screen.findByRole('option', { name }));
  }

  it('asks for the note with *Something else*, and picks no problem for them (D620)', async () => {
    tab();
    fireEvent.click(
      within(card('Shakoma Beach')).getByRole('button', {
        name: 'Report an access problem at Shakoma Beach',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Post' });
    const note = within(dialog).getByLabelText('Note');
    // A note alone is no problem of any kind yet.
    fireEvent.change(note, { target: { value: 'A tree is down.' } });
    expect(send).toBeDisabled();
    await pickProblem(dialog, 'Something else');
    expect(send).toBeEnabled();
    expect(note).toBeRequired();
    fireEvent.change(note, { target: { value: '  ' } });
    expect(send).toBeDisabled();
    fireEvent.change(note, { target: { value: 'A tree is down.' } });
    fireEvent.click(send);
    expect(fakes.mutations.get('accessAlerts:create')).toHaveBeenCalledWith({
      targetType: 'put_in',
      putInId: 'beach',
      reason: 'other',
      note: 'A tree is down.',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('reports an access problem from a card’s popover', async () => {
    tab();
    fireEvent.click(
      within(card('Mascoma Lake Boat Launch')).getByRole('button', {
        name: 'Report an access problem at Mascoma Lake Boat Launch',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Mascoma Lake Boat Launch')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Note'), {
      target: { value: '  drifted shut ' },
    });
    await pickProblem(dialog, 'Not plowed');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post' }));
    const create = fakes.mutations.get('accessAlerts:create');
    expect(create).toHaveBeenCalledWith({
      targetType: 'put_in',
      putInId: 'launch',
      reason: 'not_plowed',
      note: 'drifted shut',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the popover open with an error when the post fails', async () => {
    fakes.mutations.set('accessAlerts:create', vi.fn().mockRejectedValue(new Error('x')));
    tab();
    fireEvent.click(
      within(card('Shakoma Beach')).getByRole('button', {
        name: 'Report an access problem at Shakoma Beach',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await pickProblem(dialog, 'Not plowed');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(fakes.mutations.get('accessAlerts:create')).toHaveBeenCalledWith({
      targetType: 'put_in',
      putInId: 'beach',
      reason: 'not_plowed',
    });
  });

  it('falls back to the report-derived spots, with the act pane as the way to report', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      putIns: [],
      parking: [],
      blockedIds: [],
      alerts: [],
    });
    fakes.queries.set('putIns:listForBody', [
      {
        coord: { lat: 43.6, lng: -72.1 },
        source: 'derived',
        reportCount: 3,
        called: 'South side launch',
      },
    ]);
    tab();
    expect(screen.getByRole('article', { name: 'South side launch' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Report an access problem' }));
    expect(report).toHaveBeenCalled();
    // No alert to mark as the viewer's, so nobody is asked which are theirs.
    expect(fakes.calls.some((c) => c.name === 'accessAlerts:myAlertIdsForBody')).toBe(false);
  });

  it('brings a spot pressed on the map to its card where the lake has only those (D745)', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      putIns: [],
      parking: [],
      blockedIds: [],
      alerts: [],
    });
    const at = { lat: 43.6, lng: -72.1 };
    fakes.queries.set('putIns:listForBody', [
      { coord: { lat: 43.7, lng: -72.1 }, source: 'derived', cluster: true, reportCount: 1 },
      { coord: at, source: 'derived', cluster: true, reportCount: 3 },
    ]);
    const shown: (string | null)[] = [];
    Element.prototype.scrollIntoView = function () {
      shown.push(this.textContent);
    };
    askForPutIn(at);
    tab();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain('3 reports');
    expect(usePutInAsked.getState().at).toBeNull();
  });

  it('says so when nothing is on file', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      putIns: [],
      parking: [],
      blockedIds: [],
      alerts: [],
    });
    fakes.queries.set('putIns:listForBody', []);
    tab();
    expect(screen.getByText('No put-ins or parking are on file for this lake yet.')).toBeTruthy();
  });

  it('waits for the derived spots before saying nothing is on file', () => {
    fakes.queries.set('accessPoints:accessForBody', {
      putIns: [],
      parking: [],
      blockedIds: [],
      alerts: [],
    });
    tab();
    expect(screen.queryByText(/on file for this lake/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report an access problem' })).toBeNull();
  });

  it('draws six cards, then the rest as the list scrolls', () => {
    let reach: () => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
          reach = () => cb([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const many = {
      ...MASCOMA_ACCESS,
      putIns: Array.from({ length: 8 }, (_, i) => ({
        id: `p${i}`,
        coord: { lat: 43 + i / 100, lng: -72 },
        name: `Put-in ${i}`,
        source: 'derived',
      })),
      alerts: [],
    };
    fakes.queries.set('accessPoints:accessForBody', many);
    tab();
    expect(screen.getAllByRole('article')).toHaveLength(6);
    act(() => reach());
    expect(screen.getAllByRole('article')).toHaveLength(8);
  });

  it('shows photos, and adds them from the Add tile', async () => {
    fakes.queries.set('accessPoints:listPhotos', [
      {
        photoId: 'ph1',
        accessPhotoId: 'ap1',
        thumbUrl: 'https://x/1-t.jpg',
        url: 'https://x/1.jpg',
        canRemove: true,
      },
    ]);
    tab();
    const launch = card('Mascoma Lake Boat Launch');
    expect(
      within(launch).getByRole('button', { name: 'Open photo: Mascoma Lake Boat Launch' }),
    ).toBeTruthy();
    fireEvent.click(
      within(launch).getAllByRole('button', { name: 'Remove photo' })[0] as HTMLElement,
    );
    expect(fakes.mutations.get('accessPoints:detachPhoto')).toHaveBeenCalledWith({
      accessPhotoId: 'ap1',
    });

    const file = new File(['x'], 'lot.jpg', { type: 'image/jpeg' });
    fireEvent.change(within(launch).getByLabelText('Add photos of Mascoma Lake Boat Launch'), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(fakes.mutations.get('accessPoints:attachPhoto')).toHaveBeenCalledWith({
        targetType: 'put_in',
        putInId: 'launch',
        photoId: 'photo1',
      }),
    );
    expect(photos.setCommitted).toHaveBeenCalledWith(true);
    // The attached photo is handed to the launch, never removed: removing deletes its row and
    // blobs, leaving the attachment pointing at nothing.
    await waitFor(() => expect(photos.release).toHaveBeenCalledWith(['photo1']));
    expect(photos.removePhoto).not.toHaveBeenCalled();
    expect(photos.setCommitted).toHaveBeenLastCalledWith(false);
  });

  it('offers Remove only where the server allows it, and says so when it still refuses', async () => {
    fakes.queries.set('accessPoints:listPhotos', [
      {
        photoId: 'theirs',
        accessPhotoId: 'ap1',
        thumbUrl: 'https://x/1-t.jpg',
        url: null,
        canRemove: false,
      },
      {
        photoId: 'mine',
        accessPhotoId: 'ap2',
        thumbUrl: 'https://x/2-t.jpg',
        url: null,
        canRemove: true,
      },
    ]);
    const detach = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('A flag holds this photo'))
      .mockRejectedValueOnce(new Error('socket closed'));
    fakes.mutations.set('accessPoints:detachPhoto', detach);
    tab();
    const launch = within(card('Mascoma Lake Boat Launch'));
    expect(launch.getAllByRole('button', { name: /^Open photo/ })).toHaveLength(2);
    const remove = launch.getByRole('button', { name: 'Remove photo' });
    fireEvent.click(remove);
    expect(detach).toHaveBeenLastCalledWith({ accessPhotoId: 'ap2' });
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith({ title: 'A flag holds this photo', tone: 'bad' }),
    );
    fireEvent.click(remove);
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith({
        title: 'We couldn’t remove that photo. Try again.',
        tone: 'bad',
      }),
    );
  });

  it('offers a flag in the viewer on somebody else’s photo, and never on the reader’s own', async () => {
    const one = { thumbUrl: 'https://x/t.jpg', url: null, canRemove: false };
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active' });
    fakes.queries.set('accessPoints:listPhotos', [
      { ...one, photoId: 'theirs', accessPhotoId: 'ap1', canFlag: true },
      // Their own, which they can't take down while somebody's flag holds it.
      { ...one, photoId: 'mine', accessPhotoId: 'ap2', canFlag: false },
    ]);
    fakes.queries.set('contentFlags:mine', []);
    tab();
    const launch = within(card('Mascoma Lake Boat Launch'));
    fireEvent.click(launch.getByRole('button', { name: /^Open photo 1/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Flag this photo' }));
    await screen.findByRole('dialog', { name: 'Flag this photo' });
    expect(fakes.calls).toContainEqual({
      name: 'contentFlags:mine',
      args: { targetType: 'photo', targetId: 'theirs' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next photo' }));
    expect(screen.queryByRole('button', { name: 'Flag this photo' })).toBeNull();
  });

  it('opens a photo full size under the launch’s name, and never by its Remove', async () => {
    fakes.queries.set('accessPoints:listPhotos', [
      { photoId: 'ph0', accessPhotoId: 'ap0', thumbUrl: null, url: null, canRemove: true },
      {
        photoId: 'ph1',
        accessPhotoId: 'ap1',
        thumbUrl: 'https://x/1-t.jpg',
        url: 'https://x/1.jpg',
        canRemove: true,
        caption: 'IMG_2041',
      },
      {
        photoId: 'ph2',
        accessPhotoId: 'ap2',
        thumbUrl: 'https://x/2-t.jpg',
        url: null,
        canRemove: true,
      },
    ]);
    tab();
    const launch = within(card('Mascoma Lake Boat Launch'));
    // One has no file left: nothing to open, but still something to remove.
    const removes = launch.getAllByRole('button', { name: 'Remove photo' });
    expect(removes).toHaveLength(3);
    const thumb = launch.getByRole('button', {
      name: 'Open photo 2 of 2: Mascoma Lake Boat Launch',
    });
    for (const remove of removes) expect(remove.parentElement?.closest('button')).toBeNull();
    fireEvent.click(removes[2] as HTMLElement);
    expect(fakes.mutations.get('accessPoints:detachPhoto')).toHaveBeenCalledWith({
      accessPhotoId: 'ap2',
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(
      launch.getByRole('button', { name: 'Open photo 1 of 2: Mascoma Lake Boat Launch' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Photo 1 of 2' });
    const at = () =>
      [...dialog.querySelectorAll('[data-current] img')].map((img) => img.getAttribute('src'));
    expect(at()).toContain('https://x/1.jpg');
    // What it's of; the read sends no author, so none is said, nor the file's own caption.
    expect(within(dialog).getByText('Mascoma Lake Boat Launch')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Photo by|IMG_2041/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next photo' }));
    // Only the thumbnail is left of this one.
    expect(at()).toContain('https://x/2-t.jpg');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close photo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // To the one it was opened from, whichever it was closed on.
    expect(thumb).not.toHaveFocus();
    expect(
      launch.getByRole('button', { name: 'Open photo 1 of 2: Mascoma Lake Boat Launch' }),
    ).toHaveFocus();
  });

  it('hands over only the photos that attached when an attach fails part-way', async () => {
    photos.uploadAll = vi.fn().mockResolvedValue(['photo1', 'photo2']);
    const attach = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('Could not attach'));
    fakes.mutations.set('accessPoints:attachPhoto', attach);
    tab();
    const launch = card('Mascoma Lake Boat Launch');
    fireEvent.change(within(launch).getByLabelText('Add photos of Mascoma Lake Boat Launch'), {
      target: { files: [new File(['x'], 'a.jpg'), new File(['y'], 'b.jpg')] },
    });
    expect(await within(launch).findByText('Could not attach')).toBeTruthy();
    expect(photos.release.mock.calls).toEqual([[['photo1']]]);
    expect(photos.removePhoto).not.toHaveBeenCalled();
    // The unattached one is a draft again, which the sweep may reclaim.
    expect(photos.setCommitted).toHaveBeenLastCalledWith(false);
  });

  it('says why an upload failed, and frees the drafts for the sweep', async () => {
    photos.uploadAll = vi.fn().mockRejectedValue(new Error('Upload failed'));
    tab();
    const launch = card('Mascoma Lake Boat Launch');
    fireEvent.change(within(launch).getByLabelText('Add photos of Mascoma Lake Boat Launch'), {
      target: { files: [new File(['x'], 'a.jpg')] },
    });
    expect(await within(launch).findByText('Upload failed')).toBeTruthy();
    expect(photos.setCommitted).toHaveBeenLastCalledWith(false);
  });

  it('stops waiting when no picked file could be processed, or the pick fails', async () => {
    photos.addFiles = vi.fn().mockResolvedValue('none');
    tab();
    const launch = card('Mascoma Lake Boat Launch');
    const add = within(launch).getByRole('button', { name: /Add/ });
    const input = within(launch).getByLabelText('Add photos of Mascoma Lake Boat Launch');
    const click = vi.spyOn(input, 'click');
    fireEvent.click(add);
    expect(click).toHaveBeenCalled();
    // An empty pick is ignored outright.
    fireEvent.change(input, { target: { files: [] as File[] } });
    expect(photos.addFiles).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.heic')] } });
    await waitFor(() => expect(add.getAttribute('aria-busy')).toBeNull());
    expect(photos.uploadAll).not.toHaveBeenCalled();
    photos.addFiles = vi.fn().mockRejectedValue(new Error('decode'));
    fireEvent.change(input, { target: { files: [new File(['x'], 'b.heic')] } });
    await waitFor(() => expect(add.getAttribute('aria-busy')).toBeNull());
    expect(photos.uploadAll).not.toHaveBeenCalled();
  });

  it('hides the photo strip on a card with no photos unless it is the recommended one', () => {
    tab();
    expect(within(card('Mascoma Lake Boat Launch')).getByText(/^Photos — /)).toBeTruthy();
    expect(within(card('Shakoma Beach')).queryByText(/^Photos — /)).toBeNull();
  });
});

describe('a put-in tapped on the map', () => {
  const shown: Element[] = [];
  beforeEach(() => {
    shown.length = 0;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      shown.push(this);
    };
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
  const many = {
    ...MASCOMA_ACCESS,
    putIns: Array.from({ length: 30 }, (_, i) => ({
      ...(MASCOMA_ACCESS.putIns[0] as (typeof MASCOMA_ACCESS.putIns)[number]),
      id: `p${i}`,
      name: `Launch ${i}`,
      coord: { lat: 43.6 + i / 100, lng: -72.1 },
    })),
  };

  it('has its card brought into view, however far down the list, and is asked for once', () => {
    fakes.queries.set('accessPoints:accessForBody', many);
    const last = many.putIns.at(-1) as (typeof many.putIns)[number];
    askForPutIn(last.coord);
    render(<AccessTab waterBodyId="mascoma" onReportProblem={vi.fn()} />);
    expect(shown.at(-1)).toHaveAttribute('data-put-in', last.id);
    expect(usePutInAsked.getState().at).toBeNull();
  });

  it('stays in view while the cards over it fill in, until the skater takes over', () => {
    let grown = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(heard: () => void) {
          grown = heard;
        }
        observe() {}
        disconnect() {
          grown = () => {};
        }
      },
    );
    fakes.queries.set('accessPoints:accessForBody', many);
    askForPutIn((many.putIns[2] as (typeof many.putIns)[number]).coord);
    render(<AccessTab waterBodyId="mascoma" onReportProblem={vi.fn()} />);
    const before = shown.length;
    grown();
    expect(shown).toHaveLength(before + 1);
    fireEvent.pointerDown(document.body);
    grown();
    expect(shown).toHaveLength(before + 1);
  });

  it('is let go when the tab has no card for it', () => {
    askForPutIn({ lat: 10, lng: 10 });
    const { unmount } = render(<AccessTab waterBodyId="mascoma" onReportProblem={vi.fn()} />);
    expect(shown).toHaveLength(0);
    unmount();
    expect(usePutInAsked.getState().at).toBeNull();
  });
});
